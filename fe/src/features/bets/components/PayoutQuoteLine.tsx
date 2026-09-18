import { formatPoint } from '@/features/bets/lib/betAmount'
import type { PayoutQuoteState } from '@/features/bets/hooks/usePayoutQuote'
// 배럴(`@/features/betting-events`)이 아니라 말단 모듈을 직접 가리킨다. `odds.ts` 는 아무것도
// import 하지 않지만 배럴은 화면들을 끌고 오고, 그중 `PublicEventDetail` 이 이 컴포넌트를
// 쓰므로 고리가 생긴다 — `useBetSubmission` 이 타입을 깊게 가져오는 것과 같은 이유다.
import { formatOdds } from '@/features/betting-events/lib/odds'

/**
 * 베팅 전 예상 수령액 (S15P21A503-419).
 *
 * ## 왜 파일로 빠져 있나
 *
 * 만들 때는 화면이 둘이었다 — 전용 베팅 화면과 이벤트 상세의 인라인 베팅. **상태 분기 넷과
 * 서식과 주의 문구를 통째로 공유하는 블록**이라, 복제하면 문장이 아니라 로직이 갈라진다고 보고
 * 뺐다.
 *
 * 전용 베팅 화면은 S15P21A503-728 에서 지웠고 지금은 상세 하나가 쓴다. **파일은 그대로 둔다** —
 * 되돌릴 이유가 없고, 이 블록만 따로 읽히는 편이 낫다.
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
        지금은 예상 수령액을 낼 수 없어요. 베팅은 그대로 하실 수 있어요.
      </p>
    )
  }

  if (state.kind === 'failed') {
    return (
      <>
        <p className="text-body-sm break-words text-n-500">
          예상 수령액을 불러오지 못했어요. 베팅은 그대로 하실 수 있어요.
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
        풀에서 **수수료 5% 를 뺀 값**이다 — `expectedPayout = amount × (풀 − 5%) / 내 선택지 풀`
        (`mockBetsAdapter` 의 `mockQuotePayout`, 컨트랙트 `_rake` 의 `95 / 100`).

        ⚠️ **이 값은 원금도 포함한다** (S15P21A503-802). 전에는 그 사실을 이 자리에서 알렸는데
        (`원금 포함 금액이에요.`) 수수료 쪽으로 바꿨다 — 둘 다 사실이지만 한 줄에 하나만 넣는다.
        그래서 1만 P 를 걸고 9,500 P 가 보일 때(혼자 건 하한) **원금이 포함된 값인지는 화면에서
        알 수 없다.** 알고 한 교체다.
      */}
      <p className="mt-1 text-body-sm text-n-400">수수료를 제외한 금액이에요.</p>
      {/*
        🔴 확정값이 아니다. 뒤에 들어오는 남의 베팅이 풀을 바꾸므로 실제 지급액은 마감 시점
        풀로 정해진다.

        🔴 **양쪽으로 움직인다** (S15P21A503-802). 전에는 `내려가요` 라고만 했는데 위 식에
        남의 베팅을 넣어 보면 방향이 갈린다 — **반대편**에 걸리면 분자(풀)만 커져 수령액이
        **오르고**, **내 쪽**에 걸리면 분모가 함께 커져 내려간다. 내려가는 쪽만 알리면 베팅을
        정하는 자리에서 한쪽 사실만 보여주는 셈이다.

        ⚠️ **`내 베팅을 반영한` 이 `현재 판` 으로 줄었다.** 이 값은 내 베팅을 이미 더한 판
        기준이라 같은 화면 배당 패널의 배당률로 곱한 값보다 작은데, 그 차이를 짚어 주던 말이
        빠졌다. 두 숫자가 다른 이유를 묻는 사람이 나오면 이 자리로 돌아온다.
      */}
      <p className="mt-1 text-body-sm break-words text-n-500">
        현재 판 기준이며, 다른 참여가 들어오면 수령액이 올라가거나 내려가요.
      </p>
    </>
  )
}
