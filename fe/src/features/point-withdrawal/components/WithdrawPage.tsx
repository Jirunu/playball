import { useEffect, useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import {
  authAdapter,
  ConnectedWalletCard,
  useAuth,
  useCurrentUserId,
  useWalletBinding,
} from '@/features/auth'
import {
  canWithdrawAtAll,
  checkWithdrawAmount,
  formatPoint,
  WITHDRAW_AMOUNT_MIN,
} from '@/features/point-withdrawal/lib/withdrawAmount'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const PRESET_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium tabular-nums outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const SUBMIT_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

const LINK_BUTTON =
  'inline-block rounded-md border border-navy px-4 py-3 font-medium text-navy outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const AMOUNT_INPUT =
  'w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView; retryable: boolean }
  | { kind: 'ready'; withdrawable: string }

export default function WithdrawPage() {
  const { user } = useAuth()

  // AuthRouteGuard 가 authenticated 만 통과시키므로 user 는 항상 있다. 아래 화면이 훅을
  // 여러 개 쓰는데 훅은 조건부로 부를 수 없어서, 지갑 주소가 확정된 뒤를 분리했다.
  if (user === null) return null

  return <WithdrawContent boundAddress={user.walletAddress} />
}

function WithdrawContent({ boundAddress }: { boundAddress: string }) {
  const userId = useCurrentUserId()
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  // 재시도 트리거. 같은 값으로 setState 하면 effect 가 다시 돌지 않는다 (WalletHistory 와 같은 방식).
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void retryCount

    /*
      잔액은 세션(`useAuth`)에 없다 — `AuthUser` 에는 잔액이 없다.

      🔴 **프로필이 아니라 잔액 자원을 읽는다** (S15P21A503-434). 가용 인출액은
      `GET /users/{userId}/balance` 에만 있고 본인 조회 응답에는 없다. 이 화면은 잔액 외에
      프로필 필드를 쓰지 않으므로 요청도 하나로 줄어든다.
    */
    void authAdapter.getMyBalance(userId, controller.signal).then(
      (balance) => {
        if (!controller.signal.aborted) {
          setState({ kind: 'ready', withdrawable: balance.availableForWithdraw })
        }
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return
        setState({
          kind: 'error',
          error: toErrorView(cause, '인출 가능액을 불러오지 못했습니다.'),
          retryable: true,
        })
      },
    )

    return () => controller.abort()
  }, [userId, retryCount])

  return (
    // 읽는 글 폭(720)이 아니라 콘텐츠 폭(1200)이다 — 카드 두 장을 나란히 놓는다.
    <section aria-labelledby="withdraw-heading" className="max-w-content space-y-6">
      <div>
        <h1 className="text-h1" id="withdraw-heading">
          포인트 인출
        </h1>
        {/* 충전(1코인 = 1P)의 반대 방향이다. 환율은 같은 고정값이다. */}
        <p className="mt-2 text-body text-n-400">포인트를 코인으로 인출합니다. 1P = 1코인</p>
        {/*
          실제 송금이 없다는 사실을 덮지 않는다. 포인트는 체인에서 실제로 소각되지만
          지급은 모킹이다 — 이 문구가 없으면 시연에서 오지 않을 입금을 기다린다.
        */}
        <p className="mt-1 text-body-sm text-n-400">
          ※ 포인트는 실제로 소각되고, 코인 지급은 모킹 처리됩니다.
        </p>
      </div>

      {state.kind === 'loading' ? <p className="text-body text-n-400">불러오는 중입니다…</p> : null}

      {state.kind === 'error' ? (
        <div className={CARD} role="alert">
          <p className="text-body break-words text-failed">{state.error.message}</p>
          {state.error.requestId === undefined ? null : (
            <p className="mt-1 text-body-sm text-n-400">오류 번호 {state.error.requestId}</p>
          )}
          {state.retryable ? (
            <>
              <p className="mt-1 text-body-sm text-n-400">잠시 후 다시 시도해 주세요.</p>
              {/*
                누를 것을 함께 준다 (S15P21A503-436, 감사 `PT-05`). 전에는 이 문구만 있고
                버튼이 없어서, 조회가 한 번 실패하면 effect 를 다시 돌릴 방법이 없었다 —
                안내는 다시 시도하라는데 수단이 새로고침뿐이었다.
              */}
              <button
                className={`${LINK_BUTTON} mt-3`}
                onClick={() => {
                  setState({ kind: 'loading' })
                  setRetryCount((value) => value + 1)
                }}
                type="button"
              >
                다시 시도
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {/*
        좁은 화면에서는 한 칸으로 떨어뜨린다 (베팅 화면과 같은 규칙). 3열을 유지하면
        375px 에서 옆 카드의 글자가 한 글자씩 끊긴다.
      */}
      {state.kind === 'ready' ? (
        <div className="grid gap-6 md:grid-cols-3">
          <div className={`${CARD} md:col-span-2`}>
            <AvailableBalance withdrawable={state.withdrawable} />
            {canWithdrawAtAll(state.withdrawable) ? (
              <WithdrawForm available={state.withdrawable} boundAddress={boundAddress} />
            ) : (
              <NotEnoughBalance />
            )}
          </div>

          {/*
            내 정보·충전 화면과 같은 카드다. 각주만 바꾼다 — 기본 문구("충전할 코인은 이
            지갑에서 나갑니다")는 인출에서 방향이 반대라 틀린 말이 된다.
          */}
          <ConnectedWalletCard
            boundAddress={boundAddress}
            note="인출은 이 지갑으로 서명합니다."
            switchAsAccent
          />
        </div>
      ) : null}
    </section>
  )
}

/**
 * 인출 가능액.
 *
 * 🔴 **본인 조회가 아니라 잔액 자원을 읽는다** (S15P21A503-434).
 *
 * `GET /users/{userId}` 의 `pointBalance` 는 가용 **베팅**액이고, 서버가 인출을 판정하는 것은
 * 가용 **인출**액(`hardBalance − hardReserved`)이다 — 체인에 실재하는 토큰만 소각할 수 있어
 * Soft 를 쓸 수 없다. 그리고 **가용 인출액은 본인 조회 응답에 없다.**
 * `GET /users/{userId}/balance` 의 `availableForWithdraw` 가 그 값이다.
 *
 * 베팅액으로 검증하면 **화면에는 충분해 보이는데 서버가 거절**한다. 실서버에서 확인한 예 —
 * 7,000 P 를 충전한 직후 가용 베팅액 57,000 / 가용 인출액 50,000 으로 갈라졌다.
 *
 * 진행 중인 베팅·인출로 묶인 금액은 **이 값에서 이미 빠져 있다**(`hardReserved`).
 * 프론트가 따로 조회해 빼면 같은 금액을 두 번 뺀다.
 */
function AvailableBalance({ withdrawable }: { withdrawable: string }) {
  return (
    <div>
      <p className="text-body-sm text-n-400">인출 가능액</p>
      <p className="mt-1">
        <span className="text-h2 tabular-nums">{formatPoint(withdrawable)}</span>{' '}
        <span className="text-body">P</span>
      </p>
      <p className="mt-1 text-body-sm text-n-400">
        베팅에 걸어 둔 포인트와 처리 중인 인출은 이 금액에서 이미 빠져 있습니다.
      </p>
    </div>
  )
}

function NotEnoughBalance() {
  return (
    <div className="mt-5">
      <p className="text-body break-words">
        인출 가능액이 최소 인출 금액({formatPoint(WITHDRAW_AMOUNT_MIN)} P)보다 적습니다.
      </p>
      <Link className={`${LINK_BUTTON} mt-4`} to={ROUTE_PATHS.charge}>
        포인트 충전하기
      </Link>
    </div>
  )
}

function WithdrawForm({ available, boundAddress }: { available: string; boundAddress: string }) {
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

  const check = checkWithdrawAmount(input, available)
  const reason = check.kind === 'INVALID' && isDirty ? check.reason : null

  /*
    다른 지갑이 물려 있으면 진행시키지 않는다. 인출은 **서명해야 성립하는 흐름**이고
    (S15P21A503-349), 서명자가 바인딩 지갑과 다르면 백엔드가 400 으로 거절한다.
    여기서 막지 않으면 사용자가 금액을 정하고 서명까지 한 뒤에 거절을 본다.

    연결이 아예 없는 상태(DISCONNECTED)는 막지 않는다 — 지갑을 안 연 사람과 남의 지갑을 연
    사람은 다르다. 확인 화면이 서명 직전에 MATCHED 를 한 번 더 요구한다.
  */
  const isMismatched = binding?.kind === 'MISMATCHED'

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    setIsDirty(true)

    // 버튼이 disabled 라도 Enter 로 submit 될 수 있어 여기서 한 번 더 본다.
    if (check.kind !== 'VALID' || isMismatched) return

    // 금액을 쿼리로 넘긴다. 라우터 state 는 새로고침에서 사라져 확인 화면이 금액을 모르는
    // 상태가 된다. 금액은 비밀이 아니고, 확인 화면과 서버가 다시 검증한다(충전과 같은 방식).
    void navigate(`${ROUTE_PATHS.withdrawConfirm}?amount=${check.amount}`)
  }

  return (
    <form className="mt-5" onSubmit={handleSubmit}>
      <h2 className="text-h4">인출 금액</h2>

      {/* 전액 버튼은 입력창을 채운다. 값을 두 곳에 담으면 어느 쪽이 인출되는지 모호해진다. */}
      <div className="mt-3">
        <button
          className={PRESET_BUTTON}
          onClick={() => {
            setInput(available)
            setIsDirty(true)
          }}
          type="button"
        >
          전액 {formatPoint(available)} P
        </button>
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
            {formatPoint(WITHDRAW_AMOUNT_MIN)} ~ {formatPoint(available)} P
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
            등록한 지갑과 다른 지갑이 연결되어 있어 인출할 수 없습니다.
          </p>
        </div>
      ) : null}

      <button
        className={`${SUBMIT_BUTTON} mt-4`}
        disabled={check.kind !== 'VALID' || isMismatched}
        type="submit"
      >
        {check.kind === 'VALID' ? `${formatPoint(check.amount)} P 인출하기` : '인출하기'}
      </button>
    </form>
  )
}
