import { useId, useState } from 'react'
import { useNavigate } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth, useWalletBinding, WalletBindingStatus } from '@/features/auth'
import { checkAmount, formatAmount } from '@/features/point-charge/lib/chargeAmount'
import {
  CHARGE_AMOUNT_MAX,
  CHARGE_AMOUNT_MIN,
  CHARGE_AMOUNT_PRESETS,
} from '@/features/point-charge/model/types'
import { toChecksumAddress } from '@/features/wallet'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const PRESET_BUTTON =
  'rounded-md border px-3 py-2 text-body-sm font-medium tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'
const PRESET_SELECTED = `${PRESET_BUTTON} border-navy bg-navy text-n-0`
const PRESET_IDLE = `${PRESET_BUTTON} border-n-400 bg-n-0 hover:bg-n-50`

const START_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60'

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

  // 아래 지갑 카드(WalletBindingStatus)와 같은 훅을 쓴다. 인스턴스는 둘이지만 같은
  // accountsChanged 이벤트에서 파생되므로 두 표시가 갈라지지 않는다.
  const { binding } = useWalletBinding(boundAddress)

  const check = checkAmount(input)
  const reason = check.kind === 'INVALID' && isDirty ? check.reason : null
  const boundLabel = toChecksumAddress(boundAddress)

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    setIsDirty(true)

    // 버튼이 disabled 라도 Enter 로 submit 될 수 있어 여기서 한 번 더 본다.
    if (check.kind !== 'VALID') return

    // 금액을 쿼리로 넘긴다. 라우터 state 는 새로고침에서 사라져 확인 화면이 금액을
    // 모르는 상태가 된다. 금액은 비밀이 아니고, 확인 화면과 서버가 다시 검증한다.
    //
    void navigate(`${ROUTE_PATHS.chargeConfirm}?amount=${check.amount}`)
  }

  return (
    <section className="max-w-read space-y-6" aria-labelledby="charge-heading">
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

      <form className={CARD} onSubmit={handleSubmit}>
        <h2 className="text-h4">충전 금액</h2>

        {/* 프리셋은 입력창을 채운다. 값을 두 곳에 따로 담으면 어느 쪽이 충전되는지 모호해진다. */}
        <div className="mt-3 flex flex-wrap gap-2">
          {CHARGE_AMOUNT_PRESETS.map((preset) => (
            <button
              aria-pressed={input.trim() === preset}
              className={input.trim() === preset ? PRESET_SELECTED : PRESET_IDLE}
              key={preset}
              onClick={() => {
                setInput(preset)
                setIsDirty(true)
              }}
              type="button"
            >
              {formatAmount(preset)} P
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
          지급 지갑을 누르기 직전에 알린다. 아래 지갑 카드에도 같은 사실이 있지만, 버튼과
          떨어져 있어 사용자가 안 보고 충전할 수 있다.

          불일치여도 버튼을 막지 않는다 — 민팅은 서버가 등록 지갑으로 보내므로 브라우저
          연결 상태와 무관하다. 막으면 "연결을 끊으면 통과되는" 앞뒤 안 맞는 규칙이 된다
          (계획서 §3).
        */}
        {binding?.kind === 'MISMATCHED' ? (
          <div className="mt-4 rounded-md border border-failed bg-failed-bg p-3" role="alert">
            <p className="text-body-sm font-medium break-words text-failed">
              지금 연결된 지갑이 아니라 등록 지갑으로 지급됩니다.
            </p>
            <p className="mt-1 font-mono text-body-sm break-all text-failed">{boundLabel}</p>
            <p className="mt-2 text-body-sm break-words text-failed">
              충전은 그대로 진행됩니다. 다만 지급된 포인트는 위 등록 지갑에서 확인해야 합니다.
            </p>
          </div>
        ) : (
          <p className="mt-4 text-body-sm break-words text-n-400">
            포인트는 등록 지갑으로 지급됩니다.{' '}
            <span className="font-mono break-all">{boundLabel}</span>
          </p>
        )}

        <button className={`${START_BUTTON} mt-4`} disabled={check.kind !== 'VALID'} type="submit">
          {check.kind === 'VALID' ? `${formatAmount(check.amount)} P 충전하기` : '충전하기'}
        </button>
      </form>

      <div className={CARD}>
        <h2 className="text-h4">지급받을 지갑</h2>
        <p className="mt-2 font-mono text-body-sm break-all">{boundLabel}</p>
        <WalletBindingStatus boundAddress={boundAddress} />
        {/* 지급 지갑 안내는 충전 버튼 위에 있다. 여기서는 연결에 관한 사실만 말한다. */}
        <p className="mt-3 text-body-sm text-n-400">
          지갑 주소는 가입할 때 확인된 값이며 변경할 수 없습니다. 지금 브라우저에 지갑을 연결하지
          않아도 충전은 진행됩니다.
        </p>
      </div>
    </section>
  )
}
