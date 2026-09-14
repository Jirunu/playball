import { useEffect, useState } from 'react'

import { toErrorView } from '@/app/api/errorView'
import type { ErrorView } from '@/app/api/errorView'
import { betsAdapter } from '@/features/bets/adapters/betsAdapter'
import type { PayoutQuote } from '@/features/bets/model/types'

/**
 * 타자가 멈춘 뒤 이만큼 지나야 요청이 나간다.
 *
 * **저장소의 첫 디바운스라 근거로 삼을 선례가 없다.** 관행값이고, 쓰면서 조정한다
 * (S15P21A503-419 계획서 §7-4).
 */
const DEBOUNCE_MS = 300

/**
 * 견적 표시 상태.
 *
 * `isLoading` 불리언 + 값 조합으로 두지 않는다. **네 상태의 화면이 서로 다르고**, 특히
 * `unavailable`(견적을 못 냄)과 `failed`(조회가 실패함)를 합치면 화면이 *"서버가 이상하다"*
 * 와 *"지금은 낼 수 없다"* 를 구분해 말할 수 없다.
 */
export type PayoutQuoteState =
  /** 물어볼 조건이 안 됐다. 선택지가 없거나 금액이 유효하지 않다. */
  | { kind: 'idle' }
  | { kind: 'loading' }
  /** 값이 있다. `expectedPayout` 과 `oddsBp` 가 둘 다 채워진 경우만 여기로 온다. */
  | { kind: 'ready'; expectedPayout: string; oddsBp: string }
  /** 서버가 견적을 낼 수 없다고 답했다. **숫자를 지어내지 않는다.** */
  | { kind: 'unavailable' }
  | { kind: 'failed'; error: ErrorView }

/** 돌아온 답과 **그것이 어느 질문에 대한 답인지**. 둘을 붙여 두는 것이 이 훅의 핵심이다. */
type Answered = {
  key: string
  state: Exclude<PayoutQuoteState, { kind: 'idle' } | { kind: 'loading' }>
}

export type UsePayoutQuoteInput = {
  eventId: string
  /** 고른 선택지. 아직 안 골랐으면 `null` 이고, 그때는 묻지 않는다. */
  optionIndex: number | null
  /**
   * 걸 금액. **`checkBetAmount` 가 `VALID` 로 정규화한 값만 넘긴다.**
   * 유효하지 않으면 `null` 이고, 그때는 묻지 않는다 — 서버의 422 를 미리 피한다.
   */
  amount: string | null
  /** 베팅을 받는 판인가. `false` 면 묻지 않는다 — 서버의 409 를 미리 피한다. */
  isOpen: boolean
}

/**
 * 이 금액을 걸면 얼마 받는지 물어 온다 (S15P21A503-419).
 *
 * ## 늦게 온 응답을 버리는 법
 *
 * 이 훅은 **금액을 고칠 때마다** 불린다. 응답이 타자 속도보다 느리면 순서가 뒤집혀, 화면이
 * *"방금 지운 금액의 견적"* 을 표시하게 된다. 네 장치를 쓰는데 **역할이 각각 다르다.**
 *
 * | 장치 | 막는 것 |
 * |---|---|
 * | **질문 키(`key`)** | 늦게 온 응답이 화면에 남는 것. 답과 질문을 붙여 두고 **렌더 중에** 대조한다 |
 * | 되울림 대조 | 서버가 **다른 질문에 답한 경우**. 백엔드가 요청값 세 칸을 되울려 주는 이유다 |
 * | `AbortController` | 버려질 응답의 클라이언트 처리 |
 * | 디바운스 | 요청 수와 **화면 떨림** |
 *
 * 앞의 둘은 겹쳐 보이지만 겨냥하는 것이 다르다. 키는 **우리가 질문을 바꾼** 경우를, 되울림은
 * **서버가 엉뚱한 답을 준** 경우를 잡는다. `abort` 로는 둘 다 못 막는다 — 이미 날아오고 있는
 * 응답을 되돌리지 못한다.
 *
 * ## `idle` · `loading` 을 상태로 두지 않는다
 *
 * 둘 다 **렌더 중에 파생한다.** effect 안에서 `setState` 로 만들면 렌더가 연쇄되고(린터의
 * `react(set-state-in-effect)`), 조건이 바뀐 순간과 상태가 바뀌는 순간 사이에 **지난 답이
 * 잠깐 남는 틈**이 생긴다. 금액을 지웠는데 이전 견적이 한 프레임 더 보이는 종류의 틈이다.
 *
 * ## 계산하지 않는다
 *
 * 수령액 산식은 백엔드가 정본이다(규칙 1). 이 훅은 서버가 준 값을 그대로 나른다 —
 * 상세 화면의 `oddsBp` 로 곱해 만들지 않는다. 그 값은 **내 베팅이 반영되기 전** 배당률이라
 * 곱하면 항상 실제보다 후하다.
 */
export function usePayoutQuote({
  eventId,
  optionIndex,
  amount,
  isOpen,
}: UsePayoutQuoteInput): PayoutQuoteState {
  const [answered, setAnswered] = useState<Answered | null>(null)

  // 물어볼 수 있으면 질문 키, 아니면 null. 이 한 값이 effect 의 의존성이자 표시 판단 기준이다.
  const key =
    isOpen && optionIndex !== null && amount !== null ? toKey(eventId, optionIndex, amount) : null

  useEffect(() => {
    if (key === null || optionIndex === null || amount === null) return

    const controller = new AbortController()
    const timer = setTimeout(() => {
      betsAdapter
        .getPayoutQuote({ eventId, optionIndex, amount }, controller.signal)
        .then((quote) => {
          // 되울림 대조. 서버가 **우리가 물은 것에** 답했는지 본다.
          if (toKey(quote.eventId, quote.optionIndex, quote.amount) !== key) return
          setAnswered({ key, state: toAnswerState(quote) })
        })
        .catch((cause: unknown) => {
          // 우리가 끊은 요청이다. 사용자에게 알릴 실패가 아니다.
          if (controller.signal.aborted) return
          setAnswered({
            key,
            state: {
              kind: 'failed',
              error: toErrorView(cause, '예상 수령액을 불러오지 못했습니다.'),
            },
          })
        })
    }, DEBOUNCE_MS)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [key, eventId, optionIndex, amount])

  if (key === null) return { kind: 'idle' }
  // 지금 질문에 대한 답이 아직 없다. 지난 질문의 답이 남아 있어도 보여주지 않는다.
  if (answered === null || answered.key !== key) return { kind: 'loading' }
  return answered.state
}

/** 질문 하나를 한 문자열로. `|` 는 세 값 어디에도 나올 수 없다(정수 문자열과 숫자다). */
function toKey(eventId: string, optionIndex: number, amount: string): string {
  return `${eventId}|${optionIndex}|${amount}`
}

/**
 * 응답을 화면 상태로 옮긴다.
 *
 * **`available` 을 먼저 보고, 금액 칸이 비었는지도 본다.** 백엔드는 *"`available=false` 면
 * 금액 필드가 모두 `null`"* 이라고 하지만 그 약속을 여기서 다시 확인한다 — 어긋난 응답에서
 * 숫자를 지어내는 것보다 산정 불가로 떨어지는 편이 안전하다. 돈에 관한 숫자다.
 */
function toAnswerState(quote: PayoutQuote): Answered['state'] {
  if (!quote.available || quote.expectedPayout === null || quote.oddsBp === null) {
    return { kind: 'unavailable' }
  }

  return { kind: 'ready', expectedPayout: quote.expectedPayout, oddsBp: quote.oddsBp }
}
