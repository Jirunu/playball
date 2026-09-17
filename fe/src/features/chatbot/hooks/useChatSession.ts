import { useCallback, useLayoutEffect, useRef, useState } from 'react'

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
 * | 다른 경기로 간다 | **사라진다** | **갈린다** (키가 다르다) |
 *
 * 마지막 줄은 **맞춰 두었다** (S15P21A503-731) — `eventId` 가 바뀌면 이 훅의 상태를 비운다.
 * 그전에는 화면에 이전 경기 대화가 떠 있는데 AI 는 그것을 몰랐다.
 *
 * ⚠️ **둘째 줄은 여전히 어긋나 있고 FE 가 고칠 수 없다.** 새로고침하면 말풍선은 사라지는데
 * 세션 키가 그대로라 AI 는 기억한다. 맥락을 끊는 유일한 수단은 **AI 의 유휴 TTL**
 * (S15P21A503-616)이다. 화면에서 지우는 버튼이 있어도 AI 는 기억하므로 만들지 않았다.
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

  /**
   * 대화를 비운 횟수. **값의 크기는 쓰지 않고 보낼 때와 받을 때가 같은지만 본다.**
   *
   * 질의 하나가 5초 안팎이라 **답을 기다리는 중에 화면을 옮기는 일이 실제로 일어난다.**
   * 그때 도착한 답은 떠난 화면의 것이므로 버린다.
   *
   * 🔴 `eventId` 비교로는 모자란다 — A → 목록 → **다시 A** 로 5초 안에 돌아오면 값이 같아서
   * 통과하고, 질문 말풍선은 비워졌는데 답변만 혼자 뜬다.
   */
  const generationRef = useRef(0)

  /*
    🔴 **화면이 바뀌면 대화를 비운다** (S15P21A503-731). 다른 경기로 바뀌거나 `undefined`
    (경기 상세 밖)가 되는 순간이다.

    🔴 **`useEffect` 가 아니라 `useLayoutEffect` 다.** passive effect 는 페인트 뒤에 도는데,
    그 틈으로 둘이 샌다.

    1. 창을 열어 둔 채 경기를 옮기면 옛 말풍선이 새 화면에서 **한 프레임 깜빡인다**
    2. 🔴 **promise 콜백은 마이크로태스크라 그 틈에 끼어든다.** 세대를 늦게 올리면 그 사이에
       도착한 답이 **방금 비운 대화창에 혼자 붙는다**

    레이아웃 effect 는 커밋 직후 **동기로** 돌아서 그 틈 자체가 없다. 페인트 전이라 깜빡임도
    없다.

    ⚠️ 마운트 때도 한 번 돈다. 이미 빈 상태라 아무 일도 하지 않는다.

    ⚠️ **`react/set-state-in-effect` 를 한 줄 끈다.** 규칙이 권하는 셋이 여기서는 다 막힌다 —
    **렌더 중 파생**은 세대 번호를 렌더에서 올리게 되어 같은 플러그인의 `react/refs` 가
    경고하고(규칙 둘이 서로 반대로 민다), **state 초기화**는 훅이 리마운트되지 않아 불가능하며
    (`ChatbotDock` 은 전역에 상시로 떠 있다), **변화를 일으킨 이벤트에서 갱신**은 그 이벤트가
    라우터 이동이라 이 훅이 잡을 수 없다. `key` 로 리마운트하는 안은 S15P21A503-682 계획서
    §3-5 에서 기각됐다 — 창이 닫혀 있을 때도 세션이 살아 있어야 해서 `ChatbotDock` 의 dialog
    JSX 를 통째로 옮겨야 한다.
  */
  useLayoutEffect(() => {
    generationRef.current += 1
    // 떠난 화면의 질의가 새 화면의 전송을 막지 않게 푼다. 늦게 온 답은 세대가 거른다.
    inFlightRef.current = false
    // 안 비우면 새 화면의 `다시 시도` 가 **이전 화면의 질문**을 보낸다.
    lastQuestionRef.current = null
    // oxlint-disable-next-line react/set-state-in-effect -- 위 주석 참고
    setMessages([])
    // 안 끄면 "답변을 쓰는 중이에요…" 가 새 화면에 영영 남는다.
    setIsAsking(false)
    setError(null)
    setCanRetry(false)
  }, [eventId])

  const send = useCallback(
    (question: string) => {
      /*
        `eventId` 를 `string` 으로 좁히는 줄이다 — `askQuestion` 이 필수로 요구한다
        (S15P21A503-683). **방어가 아니다**: 화면이 이미 입력창을 잠가서 여기까지 오지 않는다.
      */
      if (eventId === undefined) return
      if (inFlightRef.current) return
      inFlightRef.current = true

      /*
        떠난 화면의 답을 버리려고 **보낸 시점의 세대**를 잡아 둔다. 세 갈래 모두에서 본다 —
        `finally` 를 빼면 낡은 응답이 **새 화면의 `inFlightRef` 를 풀어** 진행 중인 질문이
        중복으로 나가고, 질의 하나가 LLM 호출 하나라 **요금이 두 번 붙는다.**
      */
      const generation = generationRef.current

      setIsAsking(true)
      setError(null)
      setCanRetry(false)

      void gameInfoAdapter
        .askQuestion({ question, eventId })
        .then((answer) => {
          if (generation !== generationRef.current) return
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
          if (generation !== generationRef.current) return
          setError(toErrorView(cause, ASK_FAILED_FALLBACK))
          setCanRetry(isRetryableError(cause))
        })
        .finally(() => {
          if (generation !== generationRef.current) return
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
