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
 * ## 대화는 이 탭에만 있다
 *
 * 서버는 아무것도 저장하지 않는다. `sessionId` 는 **우리가 지어낸 이름표**일 뿐이고, AI 가
 * 그 키로 최근 6턴을 기억해 줄 뿐이다. 새로고침하면 새 키가 발급되어 맥락이 초기화된다 —
 * 대화가 사라지는 것이 고장이 아니라 설계다.
 *
 * ## `crypto.randomUUID()` 를 직접 부르지 않는다
 *
 * 그 메서드는 **보안 컨텍스트 전용**이라 평문 `http` 배포 주소에서 존재하지 않는다.
 * 로컬은 `localhost` 라 예외에 걸려 **개발 중에는 절대 재현되지 않는다**
 * (S15P21A503-551). `randomUuid()` 가 그 함정을 이미 처리한다.
 */
export function useChatSession(eventId: string | undefined): ChatSession {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [isAsking, setIsAsking] = useState(false)
  const [error, setError] = useState<ErrorView | null>(null)
  const [canRetry, setCanRetry] = useState(false)

  // 창을 닫았다 열어도 이어진다. 새 맥락은 새로고침으로만 시작된다.
  const sessionIdRef = useRef<string>(randomUuid())
  const lastQuestionRef = useRef<string | null>(null)

  /*
    🔴 **state 와 별도로 ref 로 한 번 더 막는다** (`coding.md` 규칙 8). `setIsAsking(true)`
    는 즉시 반영되지 않아서, 엔터를 연타하면 같은 질문이 두 번 나간다. 질의 하나가 곧 LLM
    호출 하나이고 요금이 붙으므로 두 번 나가면 두 배로 청구된다.
  */
  const inFlightRef = useRef(false)

  const send = useCallback(
    (question: string) => {
      if (inFlightRef.current) return
      inFlightRef.current = true

      setIsAsking(true)
      setError(null)
      setCanRetry(false)

      void gameInfoAdapter
        .askQuestion({ question, sessionId: sessionIdRef.current, eventId })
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
