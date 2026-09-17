import { useCallback, useRef, useState } from 'react'

import { isRetryableError, toErrorView, type ErrorView } from '@/app/api/errorView'
import { randomUuid } from '@/app/uuid'
import { ASK_FAILED_FALLBACK } from '@/features/chatbot/lib/copy'
import type { ChatMessage } from '@/features/chatbot/model/types'
import { gameInfoAdapter } from '@/features/game-info'

export type ChatSession = {
  messages: ChatMessage[]
  isAsking: boolean
  /** 마지막 질의가 실패했을 때만 채워진다. 가드레일 응답은 **오류가 아니다.** */
  error: ErrorView | null
  /**
   * 같은 요청을 다시 보내 볼 만한 실패인가.
   *
   * 502 `AI_UNAVAILABLE` 은 재시도 가능이고, 400 `VALIDATION_FAILED` 는 몇 번을 눌러도
   * 같은 답이다. 구분하지 않으면 사용자가 되지 않을 버튼을 계속 누른다.
   */
  canRetry: boolean
  ask: (question: string) => void
  /** 같은 질문을 다시 보낸다. `error` 가 있을 때만 의미가 있다. */
  retry: () => void
}

/**
 * 대화창 하나의 상태.
 *
 * ## 말풍선은 이 탭에 있고, 맥락은 서버가 쥐고 있다
 *
 * **둘이 따로 논다.** 화면에 쌓이는 말풍선은 여기 `messages` 뿐이라 새로고침하면 사라진다.
 * 반면 AI 가 기억하는 **맥락은 우리 손에 없다** — 세션 키를 BE 가 `사용자`+`경기` 로 만들고
 * (S15P21A503-674), AI 가 그 키로 최근 6턴을 들고 있다. **그래서 이 훅이 보낼 것은 질문뿐이다**
 * — `eventId` 는 경로에 실려 가고 요청 본문에 들어가지 않는다.
 *
 * 헷갈리기 쉬운 지점을 그대로 적어 둔다.
 *
 * | 한 일 | 화면의 말풍선 | AI 의 맥락 |
 * |---|---|---|
 * | 창을 닫았다 연다 | 남는다 | 이어진다 |
 * | 새로고침한다 | **사라진다** | 이어진다 (초기화가 아니다) |
 * | 다른 경기로 간다 | **남는다** | **갈린다** (키가 다르다) |
 *
 * 마지막 줄이 어긋나 있다 — 화면에는 이전 경기 대화가 떠 있는데 AI 는 그것을 모른다.
 * **아직 맞추지 않았다** (S15P21A503-682 에서 범위 밖으로 뺐고, S15P21A503-731 이 가져갔다).
 * 맞추려면 `eventId` 가 바뀔 때 이 훅의 상태를 비우면 된다.
 *
 * 맥락을 끊는 유일한 수단은 **AI 의 유휴 TTL**(S15P21A503-616)이다. 화면에서 지우는 버튼이
 * 있어도 AI 는 기억하므로, 그런 버튼은 만들지 않았다.
 *
 * ## `crypto.randomUUID()` 를 직접 부르지 않는다
 *
 * 그 메서드는 **보안 컨텍스트 전용**이라 평문 `http` 배포 주소에서 존재하지 않는다.
 * 로컬은 `localhost` 라 예외에 걸려 **개발 중에는 절대 재현되지 않는다**
 * (S15P21A503-551). `randomUuid()` 가 그 함정을 이미 처리한다.
 */
/**
 * @param eventId 경기 상세가 아니면 `undefined` 다. 훅은 조건부로 부를 수 없어 전역에 떠 있는
 *   `ChatbotDock` 이 화면을 가리지 않고 부르기 때문이다. **그 화면에서는 질문을 보낼 수 없다**
 *   (S15P21A503-683 — `ChatPanel` 이 입력창을 잠근다).
 */
export function useChatSession(eventId: string | undefined): ChatSession {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [isAsking, setIsAsking] = useState(false)
  const [error, setError] = useState<ErrorView | null>(null)
  const [canRetry, setCanRetry] = useState(false)

  const lastQuestionRef = useRef<string | null>(null)

  /*
    🔴 **state 와 별도로 ref 로 한 번 더 막는다** (`coding.md` 규칙 8). `setIsAsking(true)`
    는 즉시 반영되지 않아서, 엔터를 연타하면 같은 질문이 두 번 나간다. 질의 하나가 곧 LLM
    호출 하나이고 요금이 붙으므로 두 번 나가면 두 배로 청구된다.
  */
  const inFlightRef = useRef(false)

  const send = useCallback(
    (question: string) => {
      /*
        `eventId` 를 `string` 으로 좁히는 줄이다 — `askQuestion` 이 필수로 요구한다
        (S15P21A503-683). **방어가 아니다**: 화면이 이미 입력창을 잠가서 여기까지 오지 않는다.
      */
      if (eventId === undefined) return
      if (inFlightRef.current) return
      inFlightRef.current = true

      setIsAsking(true)
      setError(null)
      setCanRetry(false)

      void gameInfoAdapter
        .askQuestion({ question, eventId })
        .then((answer) => {
          setMessages((current) => [
            ...current,
            {
              id: randomUuid(),
              author: 'myball',
              text: answer.answer,
              isGuardrailTriggered: answer.isGuardrailTriggered,
            },
          ])
          // 성공했으니 재시도 대상이 아니다.
          lastQuestionRef.current = null
        })
        .catch((cause: unknown) => {
          setError(toErrorView(cause, ASK_FAILED_FALLBACK))
          setCanRetry(isRetryableError(cause))
        })
        .finally(() => {
          inFlightRef.current = false
          setIsAsking(false)
        })
    },
    [eventId],
  )

  const ask = useCallback(
    (question: string) => {
      const trimmed = question.trim()
      // 빈 질문은 400 이다. 부를 이유가 없다.
      if (trimmed === '' || inFlightRef.current) return

      lastQuestionRef.current = trimmed
      setMessages((current) => [...current, { id: randomUuid(), author: 'user', text: trimmed }])
      send(trimmed)
    },
    [send],
  )

  /*
    재시도는 **말풍선을 새로 만들지 않는다.** 질문 줄은 이미 목록에 있으므로 다시 넣으면
    같은 질문이 두 줄로 쌓인다 — 사용자가 두 번 물어본 것처럼 보인다.
  */
  const retry = useCallback(() => {
    const question = lastQuestionRef.current
    if (question === null) return
    send(question)
  }, [send])

  return { messages, isAsking, error, canRetry, ask, retry }
}
