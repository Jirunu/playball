import { useId, useState } from 'react'
import { useNavigate } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { ConnectedWalletCard, useAuth, useWalletBinding } from '@/features/auth'
import { checkAmount, formatAmount } from '@/features/point-charge/lib/chargeAmount'
import {
  CHARGE_AMOUNT_MAX,
  CHARGE_AMOUNT_MIN,
  CHARGE_AMOUNT_PRESETS,
} from '@/features/point-charge/model/types'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const PRESET_BUTTON =
  'rounded-md border px-3 py-2 text-body-sm font-medium tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'
const PRESET_BUTTON_STYLE = `${PRESET_BUTTON} border-n-400 bg-n-0 hover:bg-n-50`

/**
 * 프리셋을 현재 입력값에 더한다.
 *
 * 숫자로 읽을 수 없는 입력(빈 값, `abc`)은 0 으로 보고 프리셋 값으로 시작한다 — 어차피
 * 충전할 수 없는 값이라 지켜 줄 것이 없다.
 *
 * **상한에서 멈춘다.** 버튼이 스스로 검증에 걸리는 값을 만들면, 사용자는 안내대로 눌렀는데
 * 빨간 문구를 보게 된다. 상한은 입력창 아래에 늘 적혀 있다.
 */
function addPreset(current: string, preset: string): string {
  const trimmed = current.trim()
  const base = /^\d+$/.test(trimmed) ? BigInt(trimmed) : 0n
  const max = BigInt(CHARGE_AMOUNT_MAX)
  const next = base + BigInt(preset)

  return (next > max ? max : next).toString()
}

const START_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

const AMOUNT_INPUT =
  'w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed'

export default function ChargePage() {
  const { user } = useAuth()

  // AuthRouteGuard 가 authenticated 만 통과시키므로 user 는 항상 있다. 아래 화면이 훅을
  // 여러 개 쓰는데 훅은 조건부로 부를 수 없어서, 지갑 주소가 확정된 뒤를 분리했다.
  if (user === null) return null

  return <ChargeForm boundAddress={user.walletAddress} />
}

function ChargeForm({ boundAddress }: { boundAddress: string }) {
  const navigate = useNavigate()
  const inputId = useId()
  const errorId = useId()

  const [input, setInput] = useState('')
  // 검증 사유를 처음부터 띄우지 않는다. 화면에 들어서자마자 "금액을 입력해 주세요" 가
  // 빨갛게 떠 있으면 사용자가 뭔가 잘못한 것처럼 보인다.
  const [isDirty, setIsDirty] = useState(false)

  // 옆 지갑 카드(ConnectedWalletCard)와 같은 훅을 쓴다. 인스턴스는 여럿이지만 같은
  // accountsChanged 이벤트에서 파생되므로 두 표시가 갈라지지 않는다.
  const { binding } = useWalletBinding(boundAddress)

  const check = checkAmount(input)
  const reason = check.kind === 'INVALID' && isDirty ? check.reason : null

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
        <p className="mt-2 text-body text-n-400">코인으로 포인트를 충전합니다. 1코인 = 1P</p>
        <p className="mt-1 text-body-sm text-n-400">※ 가상 결제입니다. 실제로 청구되지 않습니다.</p>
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
            프리셋은 입력창을 채운다. 값을 두 곳에 따로 담으면 어느 쪽이 충전되는지 모호해진다.

            누르면 **현재 값에 더한다** — 같은 버튼을 세 번 누르면 그 단위로 세 번 커진다.
            골라 놓은 값을 덮어쓰는 것보다 금액을 쌓아 올리는 편이 실제 사용에 맞다.
            그래서 라벨에 `+` 를 붙이고 선택 표시(`aria-pressed`)를 두지 않는다 — 이제
            프리셋은 상태가 아니라 동작이다.
          */}
          <div className="mt-3 flex flex-wrap gap-2">
            {CHARGE_AMOUNT_PRESETS.map((preset) => (
              <button
                className={PRESET_BUTTON_STYLE}
                key={preset}
                onClick={() => {
                  // 함수형 갱신이어야 한다. `addPreset(input, preset)` 로 쓰면 한 프레임에 두 번
                  // 누른 클릭이 **같은 `input` 을 보고** 계산해 한 번으로 먹힌다.
                  setInput((current) => addPreset(current, preset))
                  setIsDirty(true)
                }}
                type="button"
              >
                + {formatAmount(preset)} P
              </button>
            ))}
          </div>

          <div className="mt-4">
            <label className="block text-body-sm font-medium" htmlFor={inputId}>
              직접 입력 (P)
            </label>
            <div className="mt-1">
              <input
                aria-describedby={reason === null ? undefined : errorId}
                aria-invalid={reason === null ? undefined : true}
                className={AMOUNT_INPUT}
                id={inputId}
                // type="number" 를 쓰지 않는다. 스피너와 지수 표기(1e5)가 붙고, 브라우저가
                // 잘못된 값을 빈 문자열로 바꿔 버려 사용자가 무엇을 입력했는지 알 수 없다.
                inputMode="numeric"
                onChange={(event) => {
                  setInput(event.target.value)
                  setIsDirty(true)
                }}
                type="text"
                value={input}
              />
            </div>
            {/* 색만으로 알리지 않는다 — 문구가 사유를 말한다. */}
            {reason === null ? (
              <p className="mt-1 text-body-sm text-n-400">
                {formatAmount(CHARGE_AMOUNT_MIN)} ~ {formatAmount(CHARGE_AMOUNT_MAX)} P
              </p>
            ) : (
              <p className="mt-1 text-body-sm break-words text-failed" id={errorId} role="alert">
                {reason}
              </p>
            )}
          </div>

          {/*
            버튼을 누르기 직전에 알린다. 옆 카드에도 같은 사실이 있지만, 금액을 채우고 나면
            시선이 버튼에 가 있다.
          */}
          {isMismatched ? (
            <div className="mt-4 rounded-md border border-failed bg-failed-bg p-3" role="alert">
              <p className="text-body-sm font-medium break-words text-failed">
                등록한 지갑과 다른 지갑이 연결되어 있어 충전할 수 없습니다.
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
