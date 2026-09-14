import { formatPoint } from '@/features/bets/lib/betAmount'
import type { PayoutQuoteState } from '@/features/bets/hooks/usePayoutQuote'
// 배럴(`@/features/betting-events`)이 아니라 말단 모듈을 직접 가리킨다. `odds.ts` 는 아무것도
// import 하지 않지만 배럴은 화면들을 끌고 오고, 그중 `PublicEventDetail` 이 이 컴포넌트를
// 쓰므로 고리가 생긴다 — `useBetSubmission` 이 타입을 깊게 가져오는 것과 같은 이유다.
import { formatOdds } from '@/features/betting-events/lib/odds'

/**
 * 베팅 전 예상 수령액 (S15P21A503-419).
 *
 * ## 두 화면이 이것 하나를 쓴다
 *
 * 전용 베팅 화면(`PlaceBetPage`)과 이벤트 상세의 인라인 베팅(`PublicEventDetail`)이 같은
 * 컴포넌트를 그린다. 직전 티켓(-417)에서는 접수됨 카드를 공용화하지 않았는데 **판단이 갈린
 * 이유가 있다** — 그쪽은 문자열만 같고 마크업이 실제로 달랐고, 이쪽은 상태 분기 넷과 서식과
 * 주의 문구를 통째로 공유하는 **새 블록**이다. 갈라지면 문장이 아니라 로직이 갈라진다.
 *
 * ## 넘지 않는 선
 *
 * **이것은 풀 계산 결과이지 승패 예상이 아니다.** `이길 확률` · `추천` · `유리` 같은 말을
 * 쓰지 않는다 (루트 `CLAUDE.md` §7). 옆의 `formatPoolShare` 도 같은 경고를 달고 있다 —
 * *"승리 확률이 아니라 돈이 몰린 비율"*.
 */
export default function PayoutQuoteLine({ state }: { state: PayoutQuoteState }) {
  if (state.kind === 'idle') return null

  return (
    <div className="rounded-md border border-n-200 bg-n-50 p-3" role="status" aria-live="polite">
      {renderBody(state)}
    </div>
  )
}

/** `idle` 은 위에서 이미 걸러진다. 인자 타입으로 빼 두면 아래 분기가 전부 좁혀진다. */
function renderBody(state: Exclude<PayoutQuoteState, { kind: 'idle' }>) {
  if (state.kind === 'loading') {
    return <p className="text-body-sm text-n-500">예상 수령액 계산 중…</p>
  }

  /*
    서버가 견적을 못 냈다. **숫자를 지어내지 않는다** — 상세에 떠 있는 배당률로 곱해서
    채우고 싶어지는 자리인데, 그 값은 내 베팅이 반영되기 전이라 항상 실제보다 후하다.
    없는 숫자를 보여주느니 없다고 말한다.
  */
  if (state.kind === 'unavailable') {
    return (
      <p className="text-body-sm text-n-500">
        지금은 예상 수령액을 낼 수 없습니다. 베팅은 그대로 하실 수 있습니다.
      </p>
    )
  }

  if (state.kind === 'failed') {
    return (
      <>
        <p className="text-body-sm break-words text-n-500">
          예상 수령액을 불러오지 못했습니다. 베팅은 그대로 하실 수 있습니다.
        </p>
        {state.error.requestId === undefined ? null : (
          <p className="mt-1 text-body-sm text-n-400">오류 번호 {state.error.requestId}</p>
        )}
      </>
    )
  }

  // 배율은 `formatOdds` 를 그대로 쓴다. 견적의 산정 불가는 `null` 이라 여기 오기 전에
  // 걸러졌으므로(`usePayoutQuote`), 여기 도착한 값은 읽히는 숫자다.
  const odds = formatOdds(state.oddsBp)

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <span className="text-body-sm text-n-500">예상 수령액</span>
        <span className="text-body font-medium tabular-nums">
          {formatPoint(state.expectedPayout)} P
          {odds.kind === 'value' ? (
            <span className="ml-1 text-body-sm font-normal text-n-500">({odds.text})</span>
          ) : null}
        </span>
      </div>
      {/*
        `expectedPayout` 은 원금을 포함한다 — 5,000 을 걸어 6,650 이면 순이익은 1,650 이다.
        이 말이 없으면 수익으로 읽힌다.
      */}
      <p className="mt-1 text-body-sm text-n-400">원금 포함 금액입니다.</p>
      {/*
        🔴 확정값이 아니다. 뒤에 들어오는 남의 베팅이 풀을 바꾸므로 실제 지급액은 마감 시점
        풀로 정해진다. 그리고 이 값은 **내 베팅을 이미 더한** 판 기준이라, 같은 화면 배당
        패널의 배당률로 곱한 값보다 작다 — 그 차이를 설명하는 것이 이 문장이다.
      */}
      <p className="mt-1 text-body-sm break-words text-n-500">
        내 베팅을 반영한 현재 판 기준입니다. 마감까지 다른 참여가 들어오면 내려갑니다.
      </p>
    </>
  )
}
