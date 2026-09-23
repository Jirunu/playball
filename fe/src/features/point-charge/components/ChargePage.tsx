import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import {
  authAdapter,
  ConnectedWalletCard,
  useAuth,
  useCurrentUserId,
  useWalletBinding,
} from '@/features/auth'
import { checkAmount, formatAmount } from '@/features/point-charge/lib/chargeAmount'
import {
  CHARGE_AMOUNT_MAX,
  CHARGE_AMOUNT_MIN,
  CHARGE_AMOUNT_PRESETS,
  CHARGE_AMOUNT_STEP,
} from '@/features/point-charge/model/types'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const PRESET_BUTTON =
  'rounded-md border px-3 py-2 text-body-sm font-medium tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'
const PRESET_BUTTON_STYLE = `${PRESET_BUTTON} border-n-400 bg-n-0 hover:bg-n-50`
const RESET_BUTTON_STYLE = `${PRESET_BUTTON} border-transparent text-n-400 underline hover:bg-n-50`

const START_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

/**
 * 오늘 더 올릴 수 있는 천장 — `min(정적 상한, 잔여를 만 단위로 내림)`.
 *
 * **내림인 이유**: 넘는 값을 못 만들게 하는 것이 목적이다. 잔여가 45,000 이면 천장은
 * 40,000 이고, 남는 5,000 은 만 단위 규칙 때문에 어차피 충전할 수 없다.
 *
 * 🔴 **잔여를 모르면(`null`) 막지 않는다** — 정적 상한만 남는다. 서버가 아직 그 칸을 안
 * 주는 배포이거나 조회가 실패한 경우인데, 그때 0 으로 취급하면 **충전 자체가 불가능해진다.**
 * 최종 판정은 서버가 한다 (S15P21A503-647 과 같은 판단).
 */
function ceilingOf(remaining: string | null): bigint {
  const staticMax = BigInt(CHARGE_AMOUNT_MAX)
  if (remaining === null) return staticMax

  let parsed: bigint
  try {
    parsed = BigInt(remaining)
  } catch {
    // 서버 값이 숫자가 아니면 정적 상한만 남긴다. 파서는 문자열인지만 본다.
    return staticMax
  }
  if (parsed <= 0n) return 0n

  const step = BigInt(CHARGE_AMOUNT_STEP)
  const floored = (parsed / step) * step
  return floored < staticMax ? floored : staticMax
}

/**
 * 프리셋을 현재 금액에 더하고 **천장에서 자른다.**
 *
 * 버튼을 잠그는 대신 자른다 — 잠그면 "왜 안 눌리지" 가 되고, 자르면 **눌린 결과가 눈에
 * 보인다.** 천장이 얼마인지는 금액 아래 안내가 늘 말하고 있다.
 *
 * `current` 는 이 화면이 만든 값이라 항상 숫자 문자열이다 (입력칸이 없다).
 */
function addPreset(current: string, preset: string, ceiling: bigint): string {
  const next = BigInt(current) + BigInt(preset)
  return (next > ceiling ? ceiling : next).toString()
}

/** `10000` → `+1만`. 프리셋이 전부 만 단위라 나눗셈이 딱 떨어진다. */
function presetLabel(preset: string): string {
  return `+${BigInt(preset) / BigInt(CHARGE_AMOUNT_STEP)}만`
}

export default function ChargePage() {
  const { user } = useAuth()

  // AuthRouteGuard 가 authenticated 만 통과시키므로 user 는 항상 있다. 아래 화면이 훅을
  // 여러 개 쓰는데 훅은 조건부로 부를 수 없어서, 지갑 주소가 확정된 뒤를 분리했다.
  if (user === null) return null

  return <ChargeForm boundAddress={user.walletAddress} />
}

/** 서버가 알려준 오늘의 한도 현황. 못 받았으면 통째로 `null` 이다. */
type DailyLimit = { remaining: string; resetAt: string | null }

function ChargeForm({ boundAddress }: { boundAddress: string }) {
  const navigate = useNavigate()
  const userId = useCurrentUserId()

  // 입력칸이 없다. 이 값은 프리셋 버튼 누적으로만 만들어진다 (S15P21A503-666).
  const [amount, setAmount] = useState('0')
  // 검증 사유를 처음부터 띄우지 않는다. 화면에 들어서자마자 "금액을 입력해 주세요" 가
  // 빨갛게 떠 있으면 사용자가 뭔가 잘못한 것처럼 보인다.
  const [isDirty, setIsDirty] = useState(false)
  const [daily, setDaily] = useState<DailyLimit | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    /*
      일일 충전 한도 현황을 읽는다 (S15P21A503-666).

      🔴 **실패를 삼킨다.** 인출 화면은 조회에 실패하면 폼 대신 오류를 보여주는데, 이 화면은
      그러면 안 된다 — 전에는 조회 자체를 하지 않았으므로, 조회 실패로 충전을 막으면
      **없던 장애를 새로 만드는 것**이다. 못 읽으면 정적 상한만 남고 서버가 최종 판정한다.
    */
    void authAdapter.getMyBalance(userId, controller.signal).then(
      (balance) => {
        if (controller.signal.aborted) return
        // 서버가 이 칸을 안 주는 배포일 수 있다. 그때는 세우지 않는다 — `null` 로 둔다.
        if (balance.dailyChargeRemaining === null) return
        setDaily({
          remaining: balance.dailyChargeRemaining,
          resetAt: balance.dailyChargeResetAt,
        })
      },
      () => {
        // 조회 실패·취소·401 을 전부 삼킨다. 위 주석의 이유다.
      },
    )

    return () => controller.abort()
  }, [userId])

  // 옆 지갑 카드(ConnectedWalletCard)와 같은 훅을 쓴다. 인스턴스는 여럿이지만 같은
  // accountsChanged 이벤트에서 파생되므로 두 표시가 갈라지지 않는다.
  const { binding } = useWalletBinding(boundAddress)

  const ceiling = ceilingOf(daily?.remaining ?? null)
  // 천장이 0 이면 눌러도 값이 안 변한다. 이때만 버튼을 잠근다 — 계획서 §3-3 의 예외다.
  // 자르기가 통하려면 **눌린 결과가 달라져야** 하는데, 여기서는 달라질 수 없다.
  //
  // ⚠️ 일일 한도가 사실상 무제한인 동안(S15P21A503-908, 기본 1조)에는 잔여가 0 에 닿을 수
  // 없어 **죽은 분기처럼 보이지만, 의도적으로 남긴 것이다.** 한도를 다시 쓰기로 하면
  // 환경변수 하나로 이 잠금과 아래 소진 안내가 그대로 살아나야 한다.
  const isExhausted = ceiling === 0n

  const check = checkAmount(amount)
  const reason = check.kind === 'INVALID' && isDirty ? check.reason : null
  const hint = describeCeiling(daily, ceiling)

  /*
    다른 지갑이 물려 있으면 진행시키지 않는다. 남의 지갑 코인으로 내 포인트를 채우는 것을
    막는 것이 이 확인의 목적이라, 경고만 띄우고 통과시키면 확인하는 시늉만 하는 셈이다.

    연결이 아예 없는 상태(DISCONNECTED)는 막지 않는다 — 지갑을 안 연 사람과 남의 지갑을 연
    사람은 다르다. 확인 화면이 제출 직전에 MATCHED 를 한 번 더 요구한다.
  */
  const isMismatched = binding?.kind === 'MISMATCHED'

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    setIsDirty(true)

    // 버튼이 disabled 라도 Enter 로 submit 될 수 있어 여기서 한 번 더 본다.
    if (check.kind !== 'VALID' || isMismatched) return

    // 금액을 쿼리로 넘긴다. 라우터 state 는 새로고침에서 사라져 확인 화면이 금액을
    // 모르는 상태가 된다. 금액은 비밀이 아니고, 확인 화면과 서버가 다시 검증한다.
    //
    void navigate(`${ROUTE_PATHS.chargeConfirm}?amount=${check.amount}`)
  }

  return (
    // 읽는 글 폭(720)이 아니라 콘텐츠 폭(1200)이다 — 카드 두 장을 나란히 놓는다.
    <section className="max-w-content space-y-6" aria-labelledby="charge-heading">
      <div>
        <h1 className="text-h1" id="charge-heading">
          포인트 충전
        </h1>
        {/*
          제품 개념은 **코인을 서비스 포인트로 충전하는 것**이다. 다만 지금 단계에서는
          컨트랙트에 `deposit()` 이 없어 지갑에서 코인이 빠져나가지 않는다 — 백엔드가
          등록 지갑으로 발행(mint)한다. 각주가 그 차이를 덮지 않고 드러낸다.
          각주를 빼면 시연에서 사용자가 오지 않을 지갑 팝업을 기다린다.
        */}
        <p className="mt-2 text-body text-n-400">코인으로 포인트를 충전해요. 1코인 = 1P</p>
        <p className="mt-1 text-body-sm text-n-400">※ 가상 결제예요. 실제로 청구되지 않아요.</p>
      </div>

      {/*
        금액이 주 작업이라 넓은 쪽(2칸)에 두고, 지갑 확인은 옆(1칸)에 붙인다. 아래에 있으면
        충전 버튼을 누르는 동안 시야에서 벗어난다 — 확인해야 할 값이 확인할 시점에 안 보인다.

        🔴 **좁은 화면에서는 한 칸으로 떨어뜨린다** (S15P21A503-394). 브레이크포인트가 없어서
        375px 에서 지갑 카드가 **98px** 이 됐다 — 그 폭에서는 주소도 버튼도 카드를 넘어간다.
        인출·내 정보 화면은 이미 `md:` 를 쓰고 있다.
      */}
      <div className="grid gap-6 md:grid-cols-3">
        <form className={`${CARD} md:col-span-2`} onSubmit={handleSubmit}>
          <h2 className="text-h4">충전 금액</h2>

          {/*
            🔴 **직접 입력칸을 없앴다** (S15P21A503-666). 금액은 버튼 누적으로만 만들어지고,
            그래서 **만 단위가 아닌 값·오타·붙여넣기·지수 표기가 구조적으로 생기지 않는다.**
            모바일에서 키보드가 올라오지 않는 것은 덤이다.

            대신 값이 바뀌었다는 사실을 **읽어 줘야 한다** — 입력칸이 없으면 스크린 리더에
            변화를 알릴 자리가 없다. `aria-live` 가 그 자리다.
          */}
          <p aria-live="polite" className="mt-3 text-h2 tabular-nums">
            {formatAmount(amount)} P
          </p>

          {/* 색만으로 알리지 않는다 — 문구가 사유를 말한다. 사유도 안내도 없으면 빈 줄을
              그리지 않는다 (`describeCeiling` 이 침묵하는 경우). */}
          {reason !== null ? (
            <p className="mt-1 text-body-sm break-words text-failed" role="alert">
              {reason}
            </p>
          ) : hint !== null ? (
            <p className="mt-1 text-body-sm text-n-400">{hint}</p>
          ) : null}

          {/*
            누르면 **현재 금액에 더한다** — 같은 버튼을 세 번 누르면 그 단위로 세 번 커진다.
            그래서 라벨이 `+` 로 시작하고 선택 표시(`aria-pressed`)를 두지 않는다. 프리셋은
            상태가 아니라 동작이다.

            🔴 **초기화가 같이 있어야 한다.** 입력칸이 없어지면서 잘못 누른 것을 되돌릴
            수단이 이것뿐이 됐다.
          */}
          <div className="mt-4 flex flex-wrap gap-2">
            {CHARGE_AMOUNT_PRESETS.map((preset) => (
              <button
                className={PRESET_BUTTON_STYLE}
                disabled={isExhausted}
                key={preset}
                onClick={() => {
                  // 함수형 갱신이어야 한다. `addPreset(amount, …)` 로 쓰면 한 프레임에 두 번
                  // 누른 클릭이 **같은 `amount` 를 보고** 계산해 한 번으로 먹힌다.
                  setAmount((current) => addPreset(current, preset, ceiling))
                  setIsDirty(true)
                }}
                type="button"
              >
                {presetLabel(preset)}
              </button>
            ))}
            <button
              className={RESET_BUTTON_STYLE}
              onClick={() => {
                setAmount('0')
                // 사유 표시도 같이 거둔다. 0 으로 되돌린 것은 사용자의 의도이지 오류가 아니다.
                setIsDirty(false)
              }}
              type="button"
            >
              초기화
            </button>
          </div>

          {/*
            🔴 **"잠시 후" 라고 쓰지 않는다.** 일일 한도는 자정까지 유지되므로 다른 실패
            사유와 같은 문구로 묶으면 "조금 기다리면 된다" 는 틀린 기대를 준다.
          */}
          {isExhausted ? (
            <div className="mt-4 rounded-md border border-n-400 bg-n-50 p-3" role="status">
              <p className="text-body-sm break-words">
                오늘 더 충전할 수 있는 금액이 없어요. 내일 0시에 초기화돼요.
              </p>
            </div>
          ) : null}

          {/*
            버튼을 누르기 직전에 알린다. 옆 카드에도 같은 사실이 있지만, 금액을 채우고 나면
            시선이 버튼에 가 있다.
          */}
          {isMismatched ? (
            <div className="mt-4 rounded-md border border-failed bg-failed-bg p-3" role="alert">
              <p className="text-body-sm font-medium break-words text-failed">
                등록한 지갑과 다른 지갑이 연결되어 있어 충전할 수 없어요.
              </p>
            </div>
          ) : null}

          <button
            className={`${START_BUTTON} mt-4`}
            disabled={check.kind !== 'VALID' || isMismatched}
            type="submit"
          >
            {check.kind === 'VALID' ? `${formatAmount(check.amount)} P 충전하기` : '충전하기'}
          </button>
        </form>

        {/* 내 정보 화면과 같은 카드다. 두 화면이 확인시키는 것이 똑같다. */}
        <ConnectedWalletCard boundAddress={boundAddress} switchAsAccent />
      </div>
    </section>
  )
}

/**
 * 금액 아래 한 줄. **말해 줄 것이 있을 때만 말한다** — `null` 이면 그 줄을 그리지 않는다.
 *
 * 판정은 `ceiling` 하나로 한다. 잔여 문자열을 여기서 다시 파싱하지 않는다 — `ceilingOf`
 * 가 이미 안전하게 했고, 두 벌로 파싱하면 판정이 갈릴 수 있다.
 *
 * | `ceiling` | 문구 |
 * |---|---|
 * | `0` — 오늘 소진 | **없음.** 바로 아래 소진 박스가 같은 사실을 초기화 시점까지 말한다 |
 * | 1회 상한 그대로 | 정적 범위. 일일 한도가 천장을 못 낮췄으니 말할 것이 없다 — 한도가 사실상 무제한이라(S15P21A503-908) 평상시가 이 갈래다 |
 * | 그 사이 | 오늘 잔여 — 일일 한도가 실제로 이번 충전을 줄이고 있다 |
 *
 * 🔴 **소진에서 침묵하는 것은 모순을 막는 것이기도 하다.** `ceilingOf` 가 만 단위로
 * 내림하므로 잔여 5,000 이면 천장이 0 인데, 예전에는 *"오늘 남은 충전 가능액 5,000 P"* 와
 * 소진 박스의 *"충전할 수 있는 금액이 없어요"* 가 **동시에** 떴다.
 *
 * 한도를 못 읽었으면(`daily === null`) `ceiling` 이 1회 상한이라 정적 범위가 된다 —
 * 아무것도 안 적으면 상한이 어디인지 알 수 없다.
 *
 * 🔴 **`resetAt` 의 시각을 그대로 쓰지 않는다.** 서버가 KST 자정으로 계산한 값이라 브라우저
 * 시간대로 다시 그리면 자정이 아닌 시각이 나온다. 값이 있다는 사실만 쓰고 문구는 고정이다.
 */
function describeCeiling(daily: DailyLimit | null, ceiling: bigint): string | null {
  if (ceiling === 0n) return null

  if (daily === null || ceiling >= BigInt(CHARGE_AMOUNT_MAX)) {
    return `${formatAmount(CHARGE_AMOUNT_MIN)} ~ ${formatAmount(CHARGE_AMOUNT_MAX)} P`
  }

  const remaining = `오늘 남은 충전 가능액 ${formatAmount(daily.remaining)} P`
  return daily.resetAt === null ? remaining : `${remaining} · 내일 0시 초기화`
}
