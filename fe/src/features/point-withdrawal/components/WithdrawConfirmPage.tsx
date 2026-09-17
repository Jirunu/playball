import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import {
  authAdapter,
  ConnectedWalletCard,
  useAuth,
  useCurrentUserId,
  useWalletBinding,
} from '@/features/auth'
import { withdrawalAdapter } from '@/features/point-withdrawal/adapters/withdrawalAdapter'
import { recoverNotice } from '@/features/point-withdrawal/lib/recoverNotice'
import { toSubmitRequest } from '@/features/point-withdrawal/lib/toSubmitRequest'
import { checkWithdrawAmount, formatPoint } from '@/features/point-withdrawal/lib/withdrawAmount'
import type { WithdrawalReceipt } from '@/features/point-withdrawal/model/types'
import {
  recoverTypedDataSigner,
  signTypedData,
  WALLET_ERROR_CODES,
  WALLET_ERROR_MESSAGES,
  WalletError,
} from '@/features/wallet'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const PRIMARY_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

const SECONDARY_BUTTON =
  'inline-block rounded-md border border-navy px-4 py-3 font-medium text-navy outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'

const DEV_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy'

/**
 * 주 버튼을 잠그는 코드. 이유가 두 갈래다.
 *
 * - 앞의 둘은 **다시 눌러도 결과가 같아서** 막는다. 잔액·금액이 바뀌기 전에는 같은 답이 온다
 * - 🔴 `WITHDRAW_NONCE_DUPLICATED` 는 반대로 **다시 누르면 성공해서** 막는다
 *   (S15P21A503-526). 이 409 는 *그 논스를 쓴 접수가 이미 성립했다* 는 뜻이라, 재시도는
 *   발급부터 다시 하면서 **새 논스로 두 번째 인출**을 만든다 — 5,000 을 빼려던 사람이
 *   10,000 을 잃는다. 502 에 `canRetry = false` 를 거는 것과 같은 규칙이고, 앞 건의 성패를
 *   아는 만큼 더 확실한 자리다
 *
 * 티켓 본문은 *"`TERMINAL_CODES` 에 넣지 않는다"* 였다. 그 지시가 **"재시도가 성공한다"** 와
 * **"재시도해도 된다"** 를 같은 것으로 본 것이라 판단해 뒤집었다 (계획서 §6-1).
 */
const TERMINAL_CODES = [
  'WITHDRAW_INSUFFICIENT_BALANCE',
  'WITHDRAW_AMOUNT_INVALID',
  'WITHDRAW_NONCE_DUPLICATED',
]

type Submit =
  | { kind: 'idle' }
  | { kind: 'issuing' }
  | { kind: 'signing' }
  | { kind: 'requesting' }
  | { kind: 'failed'; failure: SubmitFailure }
  | { kind: 'accepted'; receipt: WithdrawalReceipt }

/**
 * 실패의 성격.
 *
 * 🔴 **`deductionUnknown` 이 이 화면의 핵심이다.** 완료 기준은 *"실패 시 포인트 미차감으로
 * 안내"* 이지만, 502(전송 성패 불명)에서는 **차감이 유지될 수 있다**. 거기서 "차감되지
 * 않았습니다" 라고 쓰면 사용자가 없는 사실을 믿고 다시 인출을 시도한다.
 *
 * 백엔드 분류(S15P21A503-199 결과 문서 §2-3):
 *
 * | 실패 | 차감 |
 * |---|---|
 * | 서명 거부·서명자 불일치 (요청을 보내지 않음) | 없음 |
 * | 400 서명 무효·만료 (검증이 차감보다 먼저) | 없음 |
 * | 422 잔액 부족·금액 오류 (조건부 갱신 0건 → 롤백) | 없음 |
 * | 409 체인 거절 (revert 는 전송 전에 확정) | 되돌아감 |
 * | **502 전송 실패** | **모른다** |
 */
type SubmitFailure = {
  message: string
  requestId?: string
  /** 원인·행동을 덧붙이는 한 줄. 서버 메시지로 부족한 코드에만 붙는다 (`FAILURE_COPY`). */
  hint?: string
  /** 같은 흐름을 다시 시도할 만한가. 발급부터 새로 시작하므로 논스도 새로 받는다. */
  canRetry: boolean
  /** 참이면 "차감되지 않았다" 고 말하지 않는다. */
  deductionUnknown: boolean
  /**
   * 잔액이 어떻게 됐는지 덧붙이는 마지막 줄. `null` 이면 그리지 않는다.
   *
   * 🔴 **`WITHDRAW_NONCE_DUPLICATED` 에서는 `null` 이어야 한다** (S15P21A503-526). 그 코드는
   * 접수가 이미 성립했다는 뜻이라 *"포인트는 차감되지 않았습니다"* 와 정면으로 부딪힌다 —
   * 한 블록 안에서 정반대 사실을 두 줄로 말하게 된다. 갈 곳은 `hint` 가 말한다.
   */
  balanceNote: string | null
  /**
   * 재시도 대신 내밀 다음 행동 (`FAILURE_COPY`).
   *
   * 있으면 주 버튼 자리를 이 링크가 대신한다. 잠긴 버튼만 남기면 **화면에서 가장 큰 것이
   * 누를 수 없는 것**이 되고, 정작 할 일은 작은 회색 글씨로만 남는다.
   */
  action?: { label: string; to: string }
}

/**
 * 코드별 보완 문구. **서버 메시지만으로는 사용자가 다음 행동을 못 고르는 코드**에만 둔다.
 *
 * - **잔액 부족**: 이 화면이 보여주는 잔액은 가용 **베팅**액(`availableForBet`)이고, 서버가
 *   인출에서 보는 것은 가용 **인출**액(`hardBalance − hardReserved`)이다. 체인에 실재하는
 *   토큰만 소각할 수 있어 Soft 를 쓸 수 없다(`be/src/balance/ledger.ts`). 두 값이 다를 수
 *   있으므로 "부족하다" 만 쓰면 사용자는 자기 화면의 숫자와 모순을 느낀다
 * - **서명 무효**: 원인이 셋이다 — 서명자가 등록 지갑과 다름 · 발급값(`amount`·`nonce`·
 *   `deadline`)이 바뀌어 전송됨 · 서명 형식 오류. 사용자가 손댈 수 있는 것은 지갑뿐이라
 *   **단정하지 않고 확인만 권한다**
 *
 * - **논스 중복**: 서버 문구(*"이미 사용된 서명입니다. 서명 재료를 다시 받아 주세요"*)가
 *   **사용자가 모르는 장치와 화면이 할 절차**를 말한다. 사용자에게 중요한 사실은 하나다 —
 *   인출이 이미 들어가 있다. 그래서 `headline` 으로 덮고 갈 곳을 준다 (S15P21A503-526)
 *
 * 원인을 하나로 단정하지 않는 것이 이 화면의 규칙이다 (S15P21A503-391).
 */
const FAILURE_COPY: Record<
  string,
  {
    headline?: string
    hint: string
    /** 주 버튼 자리를 대신할 링크. */
    action?: { label: string; to: string }
    /** 마지막 잔액 줄을 덮는다. `null` 은 "그리지 않는다" 다. 없으면 기본 판정을 따른다. */
    balanceNote?: string | null
  }
> = {
  WITHDRAW_INSUFFICIENT_BALANCE: {
    headline: '지금 인출할 수 있는 포인트가 부족합니다.',
    hint: '처리 중인 베팅·인출이 있거나, 충전이 아직 블록체인에 반영되지 않았을 수 있습니다. 잔액을 다시 확인해 주세요.',
  },
  SIGNATURE_INVALID: {
    hint: '연결된 지갑이 등록된 지갑과 같은지 확인한 뒤 다시 시도해 주세요.',
  },
  /*
    베팅 쪽 `BET_NONCE_DUPLICATED` 는 "다시 시도해 주세요" 인데 여기는 아니다. 같은 이름의
    코드지만 **베팅은 다시 걸어도 손해가 없고 인출은 돈이 두 번 나간다.** 문구가 잠긴 버튼과
    어긋나면(버튼은 죽어 있는데 다시 시도하라고 하면) 사용자가 할 일을 못 찾는다.
  */
  WITHDRAW_NONCE_DUPLICATED: {
    headline: '이미 접수된 인출입니다.',
    hint: '내 정보 > 내역 > 인출 내역을 확인해 주세요.',
    action: { label: '내 정보로', to: ROUTE_PATHS.me },
    balanceNote: null,
  },
}

function toSubmitFailure(cause: unknown): SubmitFailure {
  const view = toErrorView(cause, '인출을 접수하지 못했습니다.')
  const code = cause instanceof ApiError ? cause.code : undefined
  const status = cause instanceof ApiError ? cause.status : undefined
  const copy = code === undefined ? undefined : FAILURE_COPY[code]

  const failure: SubmitFailure = {
    // 서버 문구를 덮는 것은 `headline` 을 둔 코드뿐이다. 나머지는 서버가 말한 그대로 보여준다.
    message: copy?.headline ?? view.message,
    canRetry: code === undefined ? true : !TERMINAL_CODES.includes(code),
    deductionUnknown: status === 502 || code === 'CHAIN_SEND_FAILED',
    balanceNote: null,
  }
  if (view.requestId !== undefined) failure.requestId = view.requestId
  if (copy !== undefined) {
    failure.hint = copy.hint
    if (copy.action !== undefined) failure.action = copy.action
  }

  // 결과를 모르는 실패에서는 다시 보낼 수단을 주지 않는다. 소각이 이미 나갔을 수 있어서,
  // "다시 눌러도 된다" 는 신호 자체가 틀렸다 (충전 화면과 같은 판단).
  if (failure.deductionUnknown) failure.canRetry = false

  /*
    마지막 잔액 줄. 코드별 문구가 `balanceNote` 를 명시했으면 그것이 이긴다 —
    `null` 로 "그리지 않는다" 를 고를 수 있어야 해서 `undefined` 와 구분한다.
  */
  failure.balanceNote =
    copy?.balanceNote !== undefined
      ? copy.balanceNote
      : failure.deductionUnknown
        ? '처리 결과를 확인하지 못했습니다. 내 정보에서 잔액과 인출 내역을 확인해 주세요.'
        : '포인트는 차감되지 않았습니다.'

  return failure
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView }
  | { kind: 'ready'; withdrawable: string }

export default function WithdrawConfirmPage() {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const amount = params.get('amount') ?? ''

  // AuthRouteGuard 가 authenticated 만 통과시키므로 user 는 항상 있다.
  if (user === null) return null

  return <WithdrawConfirmLoader amount={amount} boundAddress={user.walletAddress} />
}

/**
 * 잔액을 읽어 쿼리 금액을 다시 검증한다.
 *
 * 금액 화면에서 이미 검증했지만 **쿼리는 사용자가 고칠 수 있고**(`?amount=999999`), 그 사이
 * 베팅으로 잔액이 줄었을 수도 있다. 잘못된 값으로 발급을 요청해 422 를 받는 것보다 보내기
 * 전에 되돌린다.
 */
function WithdrawConfirmLoader({ amount, boundAddress }: { amount: string; boundAddress: string }) {
  const userId = useCurrentUserId()
  const [state, setState] = useState<LoadState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()

    // 가용 인출액은 잔액 자원에만 있다 (S15P21A503-434).
    void authAdapter.getMyBalance(userId, controller.signal).then(
      (balance) => {
        if (!controller.signal.aborted) {
          setState({ kind: 'ready', withdrawable: balance.availableForWithdraw })
        }
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return
        setState({ kind: 'error', error: toErrorView(cause, '잔액을 불러오지 못했습니다.') })
      },
    )

    return () => controller.abort()
  }, [userId])

  if (state.kind === 'loading') {
    return <p className="text-body text-n-400">불러오는 중입니다…</p>
  }

  if (state.kind === 'error') {
    return (
      <section className="max-w-read space-y-4">
        <div className={CARD} role="alert">
          <p className="text-body break-words text-failed">{state.error.message}</p>
          {state.error.requestId === undefined ? null : (
            <p className="mt-1 text-body-sm text-n-400">오류 번호 {state.error.requestId}</p>
          )}
        </div>
        <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.withdraw}>
          이전으로 돌아가기
        </Link>
      </section>
    )
  }

  // 인출 가용액으로 다시 본다 (S15P21A503-418). 신청 화면과 같은 기준이어야 한다.
  const check = checkWithdrawAmount(amount, state.withdrawable)
  // replace 라 뒤로가기가 이 화면으로 되돌아오지 않는다.
  if (check.kind !== 'VALID') return <Navigate replace to={ROUTE_PATHS.withdraw} />

  return (
    <WithdrawConfirmForm
      amount={check.amount}
      boundAddress={boundAddress}
      withdrawable={state.withdrawable}
    />
  )
}

function WithdrawConfirmForm({
  amount,
  boundAddress,
  withdrawable,
}: {
  amount: string
  boundAddress: string
  /** 가용 인출액. `pointBalance`(가용 베팅액)가 아니다 — S15P21A503-418. */
  withdrawable: string
}) {
  const navigate = useNavigate()
  const { binding } = useWalletBinding(boundAddress)
  const [submit, setSubmit] = useState<Submit>({ kind: 'idle' })
  const inFlight = useRef(false)

  /**
   * 이 컴포넌트가 아직 화면에 있는가 (S15P21A503-436, 감사 `PT-02`).
   *
   * 진행 중 이탈은 아래 "이전으로 돌아가기" 를 잠가 막지만, **브라우저 뒤로가기·로그아웃·
   * 세션 만료는 그 버튼이 막지 못한다.** 사라진 컴포넌트에 `setSubmit` 을 하면 접수 결과가
   * 어디에도 그려지지 않고, 사용자는 인출이 안 된 줄 알지만 실제로는 포인트가 묶여 있다.
   *
   * ⚠️ **그렇다고 요청을 취소하지 않는다.** 발급·접수는 쓰기라서 `AbortSignal` 을 물리면
   * 끊긴 뒤 접수가 됐는지 모르게 된다 — 이 화면에서 가장 위험한 상태다. 요청은 끝까지 가게
   * 두고, **그리는 것만** 멈춘다.
   *
   * mount 마다 다시 참으로 되돌린다. StrictMode 는 개발에서 effect 를 정리했다가 다시 걸어서,
   * 되돌리지 않으면 첫 정리 이후 영영 거짓으로 남는다.
   */
  const isMounted = useRef(true)
  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])

  /** 사라진 뒤에는 그리지 않는다 (위 주석). 요청 자체는 그대로 끝난다. */
  const showSubmit = (next: Submit) => {
    if (!isMounted.current) return
    setSubmit(next)
  }

  /**
   * 개발 전용 — 지갑 서명 건너뛰기.
   *
   * **목업 계정의 지갑 주소는 실제 MetaMask 에 존재할 수 없다**(`mockAuthAdapter` 의
   * `0x1111…1111`). 그래서 우회 수단이 없으면 목업 어댑터가 재현하는 실패 분기(422·409·502·
   * 폴링 상한)를 개발자가 한 번도 눌러볼 수 없다 — 그 분기의 문구가 틀리면 사용자가 없는
   * 사실을 믿는 흐름이라 검증을 포기할 자리가 아니다.
   *
   * `import.meta.env.DEV` 는 Vite 가 빌드 시점에 상수로 치환하므로 **프로덕션 번들에는 이
   * 상태와 버튼이 코드째 들어가지 않는다.** 실서버(`http`)에 이 서명을 보내면 400 으로
   * 거절되므로 우회로도 쓰이지 않는다.
   */
  const [skipSigning, setSkipSigning] = useState(false)
  const canSkipSigning = import.meta.env.DEV && skipSigning

  const walletReady = binding?.kind === 'MATCHED' || canSkipSigning
  const isBusy =
    submit.kind === 'issuing' || submit.kind === 'signing' || submit.kind === 'requesting'

  const handleSubmit = async () => {
    /*
      진입 시 상태를 한 번 더 확인한다(코드 규칙 8). 버튼 disabled 만으로는 부족하다 —
      React state 갱신 전에 두 번째 클릭이 들어오면 발급·접수가 두 번 나가고, 논스가 달라
      **두 건이 접수된다.** 돈이 두 번 빠지는 종류의 사고다.
    */
    if (inFlight.current || isBusy || submit.kind === 'accepted' || !walletReady) return
    inFlight.current = true

    showSubmit({ kind: 'issuing' })
    try {
      // ① 서명할 문서를 받는다. 아무것도 저장되지 않고 잔액도 그대로다.
      //    **재시도할 때마다 여기부터 다시 시작한다** — 논스를 재사용하면 컨트랙트가
      //    NonceAlreadyUsed 로 되돌린다.
      const document = await withdrawalAdapter.createIntent({ amount })

      // ② 지갑 서명. MATCHED 라 연결 주소가 바인딩 주소와 같다.
      showSubmit({ kind: 'signing' })
      const signature = canSkipSigning
        ? `0x${'0'.repeat(130)}`
        : await signTypedData(boundAddress, document)

      /*
        서명자가 바인딩 지갑과 다르면 서버가 400 SIGNATURE_INVALID 로 막는다. 접수까지 갔다가
        거절당하는 것보다 여기서 끝내는 편이 낫다 — 예약이 잡히지 않는 경로로 남긴다.

        ⚠️ 전에는 *"서명 창이 열린 사이 계정을 바꾸면 그 계정으로 서명된다"* 고 적어 두었는데
        **틀린 전제였다** (S15P21A503-391 에서 실제 MetaMask 로 확인). 계정을 바꿔도
        `eth_signTypedData_v4` 는 `params[0]` 의 주소로 서명한다. 검사를 남기는 이유는
        `recoverTypedDataSigner` 주석에 있다 — 지갑이 MetaMask 하나가 아니다.
      */
      if (
        !canSkipSigning &&
        recoverTypedDataSigner(document, signature) !== boundAddress.toLowerCase()
      ) {
        showSubmit({
          kind: 'failed',
          failure: {
            message: WALLET_ERROR_MESSAGES.SIGNATURE_ADDRESS_MISMATCH,
            canRetry: true,
            deductionUnknown: false,
            // 요청을 보내기도 전에 멈춘 자리라 잔액은 확실히 그대로다.
            balanceNote: '포인트는 차감되지 않았습니다.',
          },
        })
        return
      }

      // ③ 접수. 이 호출이 성공하면 금액이 묶인다 — 차감이 아니라 **예약**이고, 실제로 잔액이
      //    주는 것은 소각 확정 하나뿐이다 (S15P21A503-355·-391).
      showSubmit({ kind: 'requesting' })
      const receipt = await withdrawalAdapter.requestWithdrawal(
        toSubmitRequest(document, signature),
      )
      showSubmit({ kind: 'accepted', receipt })
    } catch (cause) {
      // 서명 취소는 오류가 아니라 선택이다. 빨간 문구 없이 원래 자리로 되돌린다.
      if (cause instanceof WalletError && cause.code === WALLET_ERROR_CODES.SIGNATURE_REJECTED) {
        showSubmit({ kind: 'idle' })
        return
      }
      showSubmit({ kind: 'failed', failure: toSubmitFailure(cause) })
    } finally {
      // 성공했어도 푼다. 그 뒤는 submit.kind === 'accepted' 가 막는다.
      inFlight.current = false
    }
  }

  if (submit.kind === 'accepted') {
    return <WithdrawResultView receipt={submit.receipt} />
  }

  const failure = submit.kind === 'failed' ? submit.failure : null
  // 이 금액을 인출하고 나면 **더 인출할 수 있는 금액**이다. 지갑 총 잔액이 아니다.
  const remaining = (BigInt(withdrawable) - BigInt(amount)).toString()

  const busyLabel =
    submit.kind === 'issuing'
      ? '서명 준비 중…'
      : submit.kind === 'signing'
        ? '지갑에서 서명해 주세요…'
        : '접수 중…'

  return (
    <section aria-labelledby="withdraw-confirm-heading" className="max-w-content space-y-6">
      <div>
        <h1 className="text-h1" id="withdraw-confirm-heading">
          인출 확인
        </h1>
        <p className="mt-2 text-body text-n-400">
          아래 금액만큼 PlayBall 포인트를 연결된 지갑에 넣어드릴게요.
        </p>
        {/*
          ⚠️ **모킹 고지("코인 지급은 모킹")는 이 화면에 없다.** 금액 화면(`WithdrawPage`)이
          하고, 여기서는 사용자 지시로 뺐다 (S15P21A503-529). 소각은 체인에서 실제로 일어나지만
          코인 지급은 일어나지 않으므로, **앞 화면의 그 줄을 지우면 오지 않을 입금을 기다리게
          된다.** 충전 확인과 같은 구성이다.
        */}
        <p className="mt-1 text-body-sm text-n-400">※ 1P = 1코인</p>
      </div>

      {/* 좁은 화면에서는 한 칸으로 떨어뜨린다 (베팅 화면과 같은 규칙). */}
      <div className="grid gap-6 md:grid-cols-3">
        <div className={`${CARD} md:col-span-2`}>
          <dl>
            <div className="border-b border-n-100 py-3">
              <dt className="text-body-sm text-n-400">인출 금액</dt>
              <dd className="mt-1">
                <span className="text-metric-md tabular-nums">{formatPoint(amount)}</span> P
              </dd>
            </div>
            <div className="border-b border-n-100 py-3">
              <dt className="text-body-sm text-n-400">남는 인출 가능액</dt>
              <dd className="mt-1 tabular-nums">{formatPoint(remaining)} P</dd>
            </div>
            <div className="py-3">
              <dt className="text-body-sm text-n-400">받는 코인</dt>
              <dd className="mt-1 tabular-nums">{formatPoint(amount)} 코인 (모킹)</dd>
            </div>
          </dl>

          {/* 서명이 필요한 흐름이라 등록 지갑이 연결돼 있어야 문장이 성립한다. */}
          {walletReady ? null : (
            <div className="mt-4 rounded-md border border-n-400 bg-n-50 p-3">
              <p className="text-body-sm break-words">
                인출은 등록한 지갑의 서명이 필요합니다. 옆 카드에서 지갑을 연결해 주세요.
              </p>
            </div>
          )}

          {failure === null ? null : (
            <div className="mt-4 rounded-md border border-failed bg-failed-bg p-3" role="alert">
              <p className="text-body-sm font-medium break-words text-failed">{failure.message}</p>
              {failure.requestId === undefined ? null : (
                <p className="mt-1 text-body-sm text-n-400">오류 번호 {failure.requestId}</p>
              )}
              {failure.hint === undefined ? null : (
                <p className="mt-1 text-body-sm break-words text-n-400">{failure.hint}</p>
              )}
              {/* 힌트가 이미 상황과 갈 곳을 말한 실패에는 붙이지 않는다 (`balanceNote`). */}
              {failure.balanceNote === null ? null : (
                <p className="mt-1 text-body-sm break-words text-n-400">{failure.balanceNote}</p>
              )}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            {/*
              다음 행동이 정해진 실패에서는 **주 버튼 자리를 그것에 내준다** (S15P21A503-526).
              잠긴 인출 버튼을 그대로 두면 화면에서 가장 큰 요소가 누를 수 없는 것이 되고,
              정작 해야 할 일은 힌트 줄의 작은 회색 글씨로만 남는다.
            */}
            {failure?.action === undefined ? (
              <button
                className={PRIMARY_BUTTON}
                disabled={!walletReady || isBusy || (failure !== null && !failure.canRetry)}
                onClick={() => void handleSubmit()}
                type="button"
              >
                {isBusy
                  ? busyLabel
                  : failure === null
                    ? `${formatPoint(amount)} P 인출하기`
                    : '다시 시도'}
              </button>
            ) : (
              <Link className={`inline-block ${PRIMARY_BUTTON}`} to={failure.action.to}>
                {failure.action.label}
              </Link>
            )}
            {/*
              진행 중에는 잠근다 (S15P21A503-436, 감사 `PT-02`). 전에는 평범한 `Link` 라
              **지갑 서명 대기 중에도 빠져나갈 수 있었다** — 발급·서명·접수 체인은 그대로
              진행되므로 접수가 성공해도 화면에 남지 않는다. 충전 확인 화면과 같은 모양으로
              맞춘다.
            */}
            <button
              className={SECONDARY_BUTTON}
              disabled={isBusy}
              onClick={() => {
                void navigate(ROUTE_PATHS.withdraw)
              }}
              type="button"
            >
              이전으로 돌아가기
            </button>
          </div>

          {/*
            개발 전용. import.meta.env.DEV 는 Vite 가 빌드 시점에 상수로 치환하므로
            프로덕션 번들에는 이 블록이 들어가지 않는다.
          */}
          {import.meta.env.DEV ? (
            <div className="mt-6 border-t border-n-100 pt-4">
              <p className="text-body-sm font-medium text-n-400">개발 전용</p>
              <button
                aria-pressed={skipSigning}
                className={`${DEV_BUTTON} mt-2`}
                onClick={() => setSkipSigning((value) => !value)}
                type="button"
              >
                {skipSigning ? '지갑 서명 다시 켜기' : '지갑 서명 건너뛰기'}
              </button>
              {skipSigning ? (
                <p className="mt-2 text-body-sm break-words text-n-400">
                  가짜 서명으로 접수합니다. 목업 어댑터에서만 통과하며, 실서버는 400 으로
                  거절합니다.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <ConnectedWalletCard
          boundAddress={boundAddress}
          note="인출은 이 지갑으로 서명합니다."
          switchAsAccent
        />
      </div>
    </section>
  )
}

/**
 * 소각 확정 폴링.
 *
 * 간격·상한은 백엔드가 정해준 값이다(`-199` 결과 문서 §4). 확정 반영이 인덱서 주기에
 * 묶여 있어 더 빨리 물어봐도 일찍 알 수 없다.
 *
 * **상한이 필요한 이유**는 전송 성패가 불명한 건의 `REQUESTED` 가 영영 풀리지 않기
 * 때문이다. 상한에 닿아도 **실패로 단정하지 않는다** — 백엔드 복구 루틴이 나중에
 * `FAILED` 로 정리하거나, 인덱서가 밀렸던 것이면 확정된다.
 */
const POLL_INTERVAL_MS = 3000

/**
 * 회수 예정 문구를 다시 세는 간격 (S15P21A503-709). 문구가 분 단위라 더 자주 그릴 이유가
 * 없다. 화면만 다시 그리고 **조회를 부르지 않는다.**
 */
const RECOVER_TICK_MS = 30_000

/**
 * 상한을 **횟수가 아니라 경과 시간**으로 잰다. 브라우저가 숨겨진 탭의 타이머를 조여서,
 * 횟수로 세면 다른 탭을 보는 동안 상한이 몇 배로 늘어난다 (충전 화면과 같은 판단).
 */
const POLL_TIMEOUT_MS = 60_000

function WithdrawResultView({ receipt: initial }: { receipt: WithdrawalReceipt }) {
  const userId = useCurrentUserId()
  const [receipt, setReceipt] = useState(initial)
  const [isDelayed, setIsDelayed] = useState(false)
  /*
    회수 예정 문구가 세는 기준 시각. **렌더 중에 `Date.now()` 를 부르지 않는다** — 렌더가
    순수하지 않아진다. 폴링(3초)은 60초에서 멈추지만 남은 시간은 그 뒤에도 줄어야 한다.
  */
  const [now, setNow] = useState(() => Date.now())
  const [balance, setBalance] = useState<string | null>(null)

  const isPending = receipt.status === 'REQUESTED'

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
    }, RECOVER_TICK_MS)

    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!isPending || isDelayed) return

    const controller = new AbortController()
    const startedAt = Date.now()

    const poll = () => {
      if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
        setIsDelayed(true)
        return
      }

      void withdrawalAdapter
        .getWithdrawal(userId, receipt.id, controller.signal)
        .then((value) => {
          if (controller.signal.aborted) return
          setReceipt(value)
        })
        .catch(() => {
          // 조회 실패는 조용히 넘긴다. 다음 주기가 다시 묻고, 상한이 결국 막는다.
          // 여기서 오류를 띄우면 잠깐의 네트워크 끊김이 "인출 실패" 처럼 보인다.
        })
    }

    const timer = setInterval(poll, POLL_INTERVAL_MS)

    // 탭으로 돌아오면 다음 주기를 기다리지 않고 바로 확인한다.
    const onVisible = () => {
      if (document.visibilityState === 'visible') poll()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId, isPending, isDelayed, receipt.id])

  /**
   * 결말이 정해진 뒤에 잔액을 다시 읽는다.
   *
   * 정본은 `GET /users/{userId}` 하나라 여기서 읽는다 — 접수 응답에 잔액이 없는 것도
   * 그 때문이다 (두 곳이 잔액을 말하면 어긋난 값이 나간다).
   *
   * **실패도 읽는다** (S15P21A503-391). 전에는 완료만 읽어서, 실패 화면이 *"묶여 있던
   * 포인트는 다시 쓸 수 있습니다"* 라고 말하면서 **정작 얼마가 됐는지는 안 보여줬다.**
   * 되돌아온 것을 그 자리에서 확인시키는 편이 안심시킨다.
   *
   * 대기(`REQUESTED`)에는 읽지 않는다 — 아직 결말이 없어 보여줄 숫자가 흔들린다.
   */
  useEffect(() => {
    if (receipt.status !== 'COMPLETED' && receipt.status !== 'FAILED') return

    const controller = new AbortController()
    void authAdapter
      .getMyProfile(userId, controller.signal)
      .then((profile) => {
        if (controller.signal.aborted) return
        setBalance(profile.pointBalance)
      })
      .catch(() => {
        // 잔액을 못 읽어도 인출은 성공했다. 잔액 줄만 감춘다.
      })

    return () => controller.abort()
  }, [userId, receipt.status])

  const failed = receipt.status === 'FAILED'
  const completed = receipt.status === 'COMPLETED'
  /*
    회수 예정 (S15P21A503-709). **접수 응답에는 이 칸이 없어** 처음에는 비어 있고, 첫 폴링이
    값을 가져오면 그때 나타난다. 접수와 전송 사이에만 값이 있으므로 전송이 나가면 다시
    사라진다 — 그때는 "언제 풀리는지" 를 말할 수 없는 구간이다.
  */
  const notice = isPending ? recoverNotice(receipt.recoverBy, now) : null

  return (
    <section aria-labelledby="withdraw-result-heading" className="max-w-read space-y-6">
      <h1 className="text-h1" id="withdraw-result-heading">
        {failed
          ? '인출이 실패했습니다'
          : completed
            ? '인출이 완료되었습니다'
            : '인출을 처리하고 있습니다'}
      </h1>

      <div className={CARD} role="status">
        <dl>
          <div className="border-b border-n-100 py-3">
            <dt className="text-body-sm text-n-400">인출 금액</dt>
            <dd className="mt-1">
              <span className="text-metric-md tabular-nums">{formatPoint(receipt.amount)}</span> P
            </dd>
          </div>
          {balance === null ? null : (
            <div className="border-b border-n-100 py-3">
              {/* 실패에는 "남은" 이라고 쓰지 않는다 — 빠져나간 것이 없다. */}
              <dt className="text-body-sm text-n-400">{failed ? '현재 포인트' : '남은 포인트'}</dt>
              <dd className="mt-1 tabular-nums">{formatPoint(balance)} P</dd>
            </div>
          )}
          {receipt.txHash === null ? null : (
            <div className="py-3">
              <dt className="text-body-sm text-n-400">소각 트랜잭션</dt>
              <dd className="mt-1 font-mono text-body-sm break-all">{receipt.txHash}</dd>
            </div>
          )}
        </dl>

        {completed ? (
          <p className="mt-4 text-body break-words">
            포인트를 소각했습니다. 코인 지급은 모킹 처리되어 실제 송금은 일어나지 않습니다.
          </p>
        ) : null}

        {/*
          **접수한 뒤의 실패다.** 접수 전 실패(위 `SubmitFailure`)와 성격이 다르다 — 그쪽은
          예약 자체가 없었지만, 여기는 예약을 잡았다가 푼 것이다. 백엔드의 `restore()` 가
          `FAILED` 로 바꾸면서 같은 트랜잭션에서 예약을 해제한다.

          그래서 "차감되지 않았습니다" 라고 쓰지 않는다 (S15P21A503-391). 틀린 말은 아니지만
          **바로 앞 화면에서 금액이 묶였다고 읽은 사용자**에게는 묶인 것이 어떻게 됐는지가
          궁금한 것이지, 차감이 없었다는 사실이 궁금한 것이 아니다.
        */}
        {failed ? (
          <p className="mt-4 text-body break-words text-failed">
            {receipt.failReason ?? '인출이 처리되지 않았습니다.'} 묶여 있던 포인트는 다시 쓸 수
            있습니다.
          </p>
        ) : null}

        {/*
          🔴 **"이미 차감되었습니다" 라고 쓰지 않는다** (S15P21A503-391).

          접수는 차감이 아니라 **예약**이다 — 백엔드가 그렇게 적어 두었다:
          *"접수는 차감하지 않는다. 잔액이 실제로 주는 것은 소각 확정 하나뿐이고, 실패는
          예약을 해제한다"* (`withdrawals.service.ts:501`, S15P21A503-355).

          여기서 차감됐다고 쓰면 **바로 다음 화면과 어긋난다.** 실패로 넘어갔을 때
          "차감되지 않았습니다" 가 뜨는데, 사용자는 몇 초 사이에 정반대 문장을 두 번 읽는다.
        */}
        {isPending && !isDelayed ? (
          <p className="mt-4 text-body break-words text-n-400">
            소각이 확정되면 이 화면이 바뀝니다. 인출 금액은 그때까지 쓸 수 없도록 묶여 있습니다.
          </p>
        ) : null}

        {/*
          묶인 금액이 언제 풀리는지 (S15P21A503-709). 지연 문구와 **함께** 나올 수 있게 조건을
          나눠 둔다 — 60초가 지나 지연으로 넘어간 뒤에도 회수 예정은 여전히 유효한 정보다.
        */}
        {notice === null ? null : (
          <p className="mt-2 text-body break-words text-n-400">
            보내지 못한 채로 남으면 묶인 포인트는 {notice}.
          </p>
        )}

        {/* 상한에 닿았다. 실패로 단정하지 않는다 — 나중에 확정되거나 복구된다. */}
        {isPending && isDelayed ? (
          <p className="mt-4 text-body break-words text-n-400">
            처리가 지연되고 있습니다. 실패한 것은 아니며, 결과는 내 정보의 인출 내역에서 확인할 수
            있습니다.
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-3">
        <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.me}>
          내 정보로
        </Link>
        {failed ? (
          <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.withdraw}>
            다시 인출하기
          </Link>
        ) : null}
      </div>
    </section>
  )
}
