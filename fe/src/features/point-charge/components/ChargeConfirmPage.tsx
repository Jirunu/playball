import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { CHARGE_STATUSES, MOCK_PAYMENT_RESULTS, type MockPaymentResult } from '@app/shared'

import { ApiError } from '@/app/api/client'
import { ROUTE_PATHS } from '@/app/routePaths'
import {
  authAdapter,
  useAuth,
  useCurrentUserId,
  useWalletBinding,
  type WalletBindingState,
} from '@/features/auth'
import { chargeAdapter } from '@/features/point-charge/adapters/chargeAdapter'
import { checkAmount, formatAmount } from '@/features/point-charge/lib/chargeAmount'
import type { ChargeResult } from '@/features/point-charge/model/types'
import { toChecksumAddress } from '@/features/wallet'

const [SUCCESS, REJECTED] = MOCK_PAYMENT_RESULTS
// CHARGE_STATUSES = ['REQUESTED', 'PAID', 'COMPLETED', 'FAILED'].
// REQUESTED 는 모킹 PG 흐름에 나타나지 않아 쓰지 않는다.
const [, PAID, COMPLETED, FAILED] = CHARGE_STATUSES

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const BASE_BUTTON =
  'rounded-md px-4 py-3 font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'
const ACCENT_BUTTON = `${BASE_BUTTON} bg-lime text-navy hover:bg-lime-d1`
const SECONDARY_BUTTON = `${BASE_BUTTON} border border-n-400 bg-n-0 hover:bg-n-50`

/**
 * 제출 실패의 갈래.
 *
 * **`UNCERTAIN` 을 다른 실패와 뭉치면 이중 지급이 난다.** 백엔드는 nonce 충돌·체인 연결
 * 불가에서 원장 줄을 `PAID` 로 남긴다 — 민팅이 나갔는지 알 수 없기 때문이다. 여기서
 * "실패했습니다" 라고 쓰면 사용자가 새 요청을 만들고, 첫 민팅이 성사됐다면 두 번 지급된다.
 */
type SubmitError =
  | { kind: 'DUPLICATE' }
  | { kind: 'UNCERTAIN' }
  | { kind: 'RETRYABLE'; message: string; requestId?: string }

function toSubmitError(cause: unknown): SubmitError {
  if (cause instanceof ApiError) {
    if (cause.status === 409) return { kind: 'DUPLICATE' }
    if (cause.status === 502 || cause.code === 'CHAIN_SEND_FAILED') return { kind: 'UNCERTAIN' }
    return { kind: 'RETRYABLE', message: cause.message, requestId: cause.requestId }
  }

  return {
    kind: 'RETRYABLE',
    message: cause instanceof Error ? cause.message : '충전 요청을 보내지 못했습니다.',
  }
}

export default function ChargeConfirmPage() {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const check = checkAmount(params.get('amount') ?? '')

  // 쿼리는 사용자가 고칠 수 있다. 잘못된 값으로 POST 를 보내 400 을 받는 것보다 보내기 전에
  // 되돌린다. replace 라 뒤로가기가 이 화면으로 되돌아오지 않는다.
  if (check.kind !== 'VALID') return <Navigate replace to={ROUTE_PATHS.charge} />

  // AuthRouteGuard 가 authenticated 만 통과시키므로 여기서 user 는 항상 있다.
  if (user === null) return null

  return <ChargeConfirmForm amount={check.amount} boundAddress={user.walletAddress} />
}

function ChargeConfirmForm({ amount, boundAddress }: { amount: string; boundAddress: string }) {
  const navigate = useNavigate()

  /**
   * 이 화면은 **"이 지갑에서 코인이 나간다"** 고 말한다. 그래서 등록 지갑이 연결돼 있어야
   * 문장이 성립하고, 아니면 진행을 막는다.
   *
   * 금액 화면도 같은 규칙이다 — 거기서는 불일치만 막고 미연결은 통과시킨다. 지갑을 안 연
   * 사람과 남의 지갑을 연 사람이 다르기 때문이고, 미연결의 최종 차단은 이 화면이 한다.
   */
  const { binding, connect, switchAccount, isConnecting } = useWalletBinding(boundAddress)

  // 화면 진입 시 한 번만 만든다. 재시도는 **같은 값**으로 보낸다 — 서버에 이미 들어갔다면
  // 409 로 막히므로 중복 지급이 없다. 새 값은 사용자가 화면을 다시 열 때만 생긴다.
  const [paymentId] = useState(() => crypto.randomUUID())

  const [isSubmitting, setIsSubmitting] = useState(false)
  /**
   * 즉시 닫히는 래치. **`isSubmitting` 만으로는 부족하다** — React state 갱신은 다음 렌더에
   * 반영되므로 같은 클릭 묶음 안에서 두 번째 클릭이 옛 `false` 를 보고 통과한다.
   * ref 는 대입 즉시 보이므로 그 창을 닫는다 (인출 확인 화면과 같은 방식).
   */
  const inFlight = useRef(false)
  const [result, setResult] = useState<ChargeResult | null>(null)
  const [error, setError] = useState<SubmitError | null>(null)

  /**
   * 개발 전용 — 지갑 검사 우회.
   *
   * **목업 계정의 지갑 주소는 실제 MetaMask 에 존재할 수 없다**(`mockAuthAdapter` 의
   * `0x9999…9999`). 그래서 우회 수단이 없으면 FE 개발자가 목업으로 이 화면을 통과하지
   * 못한다. 프로덕션 번들에는 이 상태와 토글이 **코드째 들어가지 않는다**.
   *
   * `VITE_POINT_CHARGE_ADAPTER === 'mock'` 을 조건으로 쓰지 않는다 — 백엔드 없이 목업으로
   * 시연할 수도 있어서, 그때 검사가 통째로 사라진다. 판단 기준은 빌드 모드다.
   */
  const [skipWalletCheck, setSkipWalletCheck] = useState(false)

  const submit = async (paymentResult: MockPaymentResult) => {
    // 버튼 disabled 만으로는 부족하다. state 갱신 전에 두 번 눌릴 수 있다.
    if (inFlight.current || isSubmitting) return
    inFlight.current = true

    setIsSubmitting(true)
    setError(null)
    try {
      const value = await chargeAdapter.charge({ paymentId, amount, paymentResult })
      // 거절도 201 이다. status 로 갈리며, 여기서 catch 되지 않는다.
      setResult(value)
    } catch (cause) {
      setError(toSubmitError(cause))
    } finally {
      inFlight.current = false
      setIsSubmitting(false)
    }
  }

  if (result !== null) return <ChargeResultView result={result} />

  // 결과를 모르는 실패에서는 다시 보낼 수단을 주지 않는다. 같은 paymentId 라 409 로 막히긴
  // 하지만 "다시 눌러도 된다" 는 신호 자체가 틀렸다 — 민팅이 이미 나갔을 수 있다.
  const errorAllowsSubmit = error === null || error.kind === 'RETRYABLE'

  // 등록 지갑이 연결돼 있을 때만 문장이 성립한다 (§ 위 주석).
  const walletReady = binding?.kind === 'MATCHED'
  const canSubmit = errorAllowsSubmit && (walletReady || (import.meta.env.DEV && skipWalletCheck))

  const connectedAddress = walletReady ? toChecksumAddress(boundAddress) : null
  // 우회 중에는 안내를 감춘다. 막지 않으면서 경고만 띄우면 무슨 상태인지 헷갈린다.
  const walletBlock = skipWalletCheck
    ? null
    : renderWalletBlock(binding, connect, switchAccount, isConnecting)

  return (
    <section className="max-w-read space-y-6" aria-labelledby="charge-confirm-heading">
      <div>
        <h1 className="text-h1" id="charge-confirm-heading">
          충전 확인
        </h1>
        {/*
          제품 개념(코인 → 포인트 전환)을 기준으로 쓴 문구다. 사용자가 확인해야 하는 것은
          **어느 지갑에서 얼마가 나가는가** 이고, 그래서 연결된 MetaMask 주소를 함께 보여준다.
          등록 지갑(PlayBall 지갑) 주소는 늘 같은 값이라 여기서 반복하지 않는다.

          ⚠️ 지금 단계에서는 코인이 실제로 빠져나가지 않는다 — 백엔드가 등록 지갑으로
          발행(mint)한다. 각주가 그 사실을 덮지 않는다.
        */}
        {connectedAddress === null ? (
          <p className="mt-2 text-body text-n-400">
            <span className="text-metric-sm tabular-nums">{formatAmount(amount)}</span> 코인을
            PlayBall 포인트로 전환합니다.
          </p>
        ) : (
          <p className="mt-2 text-body text-n-400">
            MetaMask 지갑 <span className="font-mono break-all">{connectedAddress}</span> 에서{' '}
            <span className="text-metric-sm tabular-nums">{formatAmount(amount)}</span> 코인을
            PlayBall 포인트 <span className="tabular-nums">{formatAmount(amount)}</span> P 로
            전환합니다. 지갑 주소와 금액을 확인해 주세요.
          </p>
        )}
        <p className="mt-1 text-body-sm text-n-400">
          ※ 목업 단계입니다. 실제 코인은 차감되지 않습니다.
        </p>
      </div>

      {walletBlock === null ? null : walletBlock}

      {error === null ? null : <SubmitErrorView error={error} />}

      <div className="flex flex-wrap gap-2">
        <button
          className={ACCENT_BUTTON}
          disabled={isSubmitting || !canSubmit}
          onClick={() => {
            void submit(SUCCESS)
          }}
          type="button"
        >
          {isSubmitting ? '처리 중…' : `${formatAmount(amount)} P 충전하기`}
        </button>
        <button
          className={SECONDARY_BUTTON}
          disabled={isSubmitting}
          onClick={() => {
            void navigate(ROUTE_PATHS.charge)
          }}
          type="button"
        >
          이전으로
        </button>
      </div>

      {/*
        개발 전용. import.meta.env.DEV 는 Vite 가 빌드 시점에 상수로 치환하므로 프로덕션
        번들에는 **이 블록의 코드 자체가 들어가지 않는다**. 시연 화면은 실서비스처럼 보여야
        하고, 거절을 만들어내는 버튼은 실제 PG 라면 존재하지 않는다 (계획서 §3-1-1).
      */}
      {import.meta.env.DEV ? (
        <div className="rounded-md border border-dashed border-n-400 p-4">
          <p className="text-body-sm font-medium text-n-400">개발 전용</p>
          <p className="mt-1 text-body-sm text-n-400">
            거절 흐름과 지갑 검사를 확인하는 도구입니다. 프로덕션 빌드에는 포함되지 않습니다.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              className={SECONDARY_BUTTON}
              disabled={isSubmitting || !canSubmit}
              onClick={() => {
                void submit(REJECTED)
              }}
              type="button"
            >
              거절 응답 만들기
            </button>
            {/*
              목업 계정의 지갑 주소(0x9999…9999)는 실제 MetaMask 에 없다. 우회가 없으면
              목업으로 이 화면을 통과할 수 없다.
            */}
            <button
              aria-pressed={skipWalletCheck}
              className={SECONDARY_BUTTON}
              onClick={() => {
                setSkipWalletCheck((value) => !value)
              }}
              type="button"
            >
              {skipWalletCheck ? '지갑 검사 다시 켜기' : '지갑 검사 건너뛰기'}
            </button>
          </div>
          {skipWalletCheck ? (
            <p className="mt-2 text-body-sm text-pending">
              지갑 검사를 건너뛰는 중입니다. 실제 사용자에게는 이 상태가 존재하지 않습니다.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

/**
 * 지갑 상태별 안내. **`MATCHED` 가 아니면 충전을 진행할 수 없다.**
 *
 * 문구가 "이 지갑에서 코인이 나간다" 라고 말하므로, 연결이 없거나 다른 계정이면 그 문장이
 * 거짓이 된다. 그래서 안내만 하지 않고 버튼까지 잠근다.
 */
function renderWalletBlock(
  binding: WalletBindingState | null,
  connect: () => Promise<void>,
  switchAccount: () => Promise<void>,
  isConnecting: boolean,
) {
  // 조회 중에는 아무것도 그리지 않는다. "연결 안 됨" 을 먼저 보여줬다가 바뀌면 사용자가
  // 없는 문제를 걱정한다 (S15P21A503-126 과 같은 판단).
  if (binding === null || binding.kind === 'MATCHED') return null

  if (binding.kind === 'MISMATCHED') {
    return (
      <div className="rounded-md border border-failed bg-failed-bg p-4" role="alert">
        <p className="text-body-sm font-medium text-failed">
          등록한 지갑과 다른 지갑이 연결되어 있습니다.
        </p>
        <p className="mt-1 font-mono text-body-sm break-all text-failed">
          지금 연결된 지갑: {toChecksumAddress(binding.connectedAddress)}
        </p>
        {/*
          connect 를 부르지 않는다. eth_requestAccounts 는 이미 연결된 상태에서 창도 없이
          지금 지갑을 그대로 돌려준다 (S15P21A503-126 에서 실측). 선택 창을 여는 것은
          switchAccount 다.
        */}
        {/* 불일치인 동안 충전 버튼이 잠기므로, 눌러야 할 단 하나가 이것이다. */}
        <button
          className={`${ACCENT_BUTTON} mt-2`}
          disabled={isConnecting}
          onClick={() => {
            void switchAccount()
          }}
          type="button"
        >
          {isConnecting ? 'MetaMask 여는 중…' : 'MetaMask 지갑 열기'}
        </button>
        <p className="mt-2 flex gap-1 text-body-sm text-failed">
          <span aria-hidden="true">*</span>
          <span>MetaMask 에서 가입시 등록한 지갑으로 재연결해 주세요.</span>
        </p>
      </div>
    )
  }

  if (binding.kind === 'DISCONNECTED') {
    return (
      <div className="rounded-md border border-pending bg-pending-bg p-4" role="alert">
        <p className="text-body-sm font-medium text-pending">지갑이 연결되어 있지 않습니다.</p>
        <p className="mt-1 text-body-sm text-pending">
          코인을 포인트로 전환하려면 등록한 MetaMask 지갑을 연결해 주세요.
        </p>
        <button
          className={`${SECONDARY_BUTTON} mt-2`}
          disabled={isConnecting}
          onClick={() => {
            void connect()
          }}
          type="button"
        >
          {isConnecting ? '연결 요청 중…' : '지갑 연결하기'}
        </button>
      </div>
    )
  }

  return (
    <div className="rounded-md border border-pending bg-pending-bg p-4" role="alert">
      <p className="text-body-sm font-medium text-pending">
        이 브라우저에 MetaMask 가 설치되어 있지 않습니다.
      </p>
      <p className="mt-1 text-body-sm text-pending">
        설치한 뒤 가입할 때 등록한 지갑을 연결하면 충전할 수 있습니다.
      </p>
    </div>
  )
}

function SubmitErrorView({ error }: { error: SubmitError }) {
  if (error.kind === 'DUPLICATE') {
    return (
      <div className="rounded-md border border-pending bg-pending-bg p-4" role="alert">
        <p className="text-body-sm font-medium text-pending">이미 처리된 요청입니다.</p>
        <p className="mt-1 text-body-sm text-pending">
          같은 충전이 두 번 처리되지 않도록 서버가 막았습니다. 처리 결과는 잠시 후 내 정보에서
          확인할 수 있습니다.
        </p>
      </div>
    )
  }

  if (error.kind === 'UNCERTAIN') {
    return (
      // 실패로 쓰지 않는다. 민팅이 나갔을 수 있어서, 사용자가 다시 시도하면 이중 지급이 된다.
      <div className="rounded-md border border-pending bg-pending-bg p-4" role="alert">
        <p className="text-body-sm font-medium text-pending">처리 중일 수 있습니다.</p>
        <p className="mt-1 text-body-sm text-pending">
          요청은 보냈지만 결과를 확인하지 못했습니다. <strong>다시 시도하지 마시고</strong> 잠시 후
          내 정보에서 충전 결과를 확인해 주세요.
        </p>
      </div>
    )
  }

  return (
    <div className="rounded-md border border-failed bg-failed-bg p-4" role="alert">
      <p className="text-body-sm break-words text-failed">{error.message}</p>
      {error.requestId === undefined ? null : (
        <p className="mt-1 text-body-sm break-all text-failed">오류 번호: {error.requestId}</p>
      )}
      <p className="mt-1 text-body-sm text-failed">
        위 버튼으로 다시 시도할 수 있습니다. 같은 요청 번호로 보내므로 두 번 충전되지 않습니다.
      </p>
    </div>
  )
}

/**
 * 확정 폴링 (S15P21A503-288).
 *
 * 간격·상한은 백엔드가 정해준 값이다. 확정 반영이 인덱서 주기(`INDEXER_POLL_MS`, 기본
 * 3000ms)에 묶여 있어 더 빨리 물어봐도 일찍 알 수 없다.
 *
 * **상한이 필요한 이유**는 민팅 전송이 실제로 나가지 않은 경우 `PAID` 가 영영 풀리지 않기
 * 때문이다. 상한에 닿아도 **실패로 단정하지 않는다** — 복구 루틴이 나중에 살려낼 수 있다.
 */
const POLL_INTERVAL_MS = 3000

/**
 * 상한을 **횟수가 아니라 경과 시간**으로 잰다.
 *
 * 브라우저는 숨겨진 탭의 타이머를 조인다 — 실측으로 12초에 1회까지 느려졌다(3초 간격이
 * 정상). 횟수로 세면 사용자가 다른 탭을 보는 동안 "20회" 가 60초가 아니라 20분이 되고,
 * 돌아왔을 때 여전히 "처리 중" 이 떠 있다. 시간으로 재면 조여진 만큼 덜 물어보되 판정
 * 시점은 의도한 대로 유지된다.
 */
const POLL_TIMEOUT_MS = 60_000

function ChargeResultView({ result: initial }: { result: ChargeResult }) {
  const userId = useCurrentUserId()
  const [result, setResult] = useState(initial)
  const [isDelayed, setIsDelayed] = useState(false)
  const [balance, setBalance] = useState<string | null>(null)

  const isPending = result.status === PAID

  useEffect(() => {
    // 거절이나 확정으로 끝난 건은 물어볼 것이 없다.
    if (!isPending || isDelayed) return

    const controller = new AbortController()
    const startedAt = Date.now()

    const poll = () => {
      if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
        setIsDelayed(true)
        return
      }

      void chargeAdapter
        .getCharge(result.id, controller.signal)
        .then((value) => {
          if (controller.signal.aborted) return
          setResult(value)
        })
        .catch(() => {
          // 조회 실패는 조용히 넘긴다. 다음 주기가 다시 묻고, 상한이 결국 막는다.
          // 여기서 오류를 띄우면 잠깐의 네트워크 끊김이 "충전 실패" 처럼 보인다.
        })
    }

    const timer = setInterval(poll, POLL_INTERVAL_MS)

    /**
     * 탭으로 돌아오면 다음 주기를 기다리지 않고 바로 확인한다.
     *
     * 숨겨진 탭에서는 타이머가 조여져 실측 12초에 1회까지 느려졌다. 그대로 두면 사용자가
     * 돌아왔을 때 이미 확정된 충전이 한동안 "처리 중" 으로 남아 있는다.
     */
    const onVisible = () => {
      if (document.visibilityState === 'visible') poll()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [isPending, isDelayed, result.id])

  // 확정된 뒤에만 잔액을 읽는다. 그 전에는 아직 늘지 않아서, 읽어봐야 옛 값이다.
  useEffect(() => {
    if (result.status !== COMPLETED) return

    const controller = new AbortController()
    void authAdapter
      .getMyProfile(userId, controller.signal)
      .then((profile) => {
        if (controller.signal.aborted) return
        setBalance(profile.pointBalance)
      })
      .catch(() => {
        // 잔액을 못 읽어도 충전은 성공했다. 잔액 줄만 감춘다.
      })

    return () => controller.abort()
  }, [userId, result.status])

  const failed = result.status === FAILED
  const completed = result.status === COMPLETED

  return (
    <section className="max-w-read space-y-6" aria-labelledby="charge-result-heading">
      <h1 className="text-h1" id="charge-result-heading">
        {failed
          ? '충전이 거절되었습니다'
          : completed
            ? '충전이 완료되었습니다'
            : '충전을 처리하고 있습니다'}
      </h1>

      <div className={CARD} role="status">
        <dl>
          <div className="border-b border-n-100 py-3">
            <dt className="text-body-sm text-n-400">금액</dt>
            <dd className="mt-1">
              <span className="text-metric-md tabular-nums">{formatAmount(result.amount)}</span> P
            </dd>
          </div>
          <div className={balance === null ? 'py-3' : 'border-b border-n-100 py-3'}>
            <dt className="text-body-sm text-n-400">상태</dt>
            <dd className="mt-1 text-body-sm">
              {/*
                PAID 에 "완료" 라고 쓰지 않는다. 잔액이 느는 시점은 민팅 확정 하나뿐이고
                (S15P21A503-175), 그 전까지 지갑에는 아무것도 없다.
              */}
              {failed ? (
                <span className="text-failed">
                  실패 — {result.failReason ?? '사유가 전달되지 않았습니다.'}
                </span>
              ) : completed ? (
                <span className="text-success">완료 — 지갑에 반영되었습니다.</span>
              ) : isDelayed ? (
                // 실패가 아니다. 상한은 "우리가 그만 물어본다" 는 뜻일 뿐이다.
                <span className="text-pending">
                  블록체인 반영이 예상보다 오래 걸리고 있습니다. 충전은 취소되지 않았으니 잠시 후 내
                  정보에서 확인해 주세요.
                </span>
              ) : (
                <span className="text-pending">
                  블록체인에 기록되는 중입니다. 보통 몇 초면 끝납니다.
                </span>
              )}
            </dd>
          </div>
          {balance === null ? null : (
            <div className="py-3">
              <dt className="text-body-sm text-n-400">현재 잔액</dt>
              <dd className="mt-1">
                <span className="text-metric-md tabular-nums">{formatAmount(balance)}</span> P
              </dd>
            </div>
          )}
        </dl>

        {/*
          txHash 가 null 이어도 실패로 읽지 않는다. "안 보냈다" 가 아니라 "보냈는지 모른다"
          이며(백엔드 DTO), 상태 판정은 status 로만 한다. 그래서 없으면 줄을 감춘다.
        */}
        {result.txHash === null ? null : (
          <p className="mt-1 font-mono text-body-sm break-all text-n-400">
            트랜잭션 {result.txHash}
          </p>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.me}>
          내 정보로
        </Link>
        <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.charge}>
          계속 충전하기
        </Link>
      </div>
    </section>
  )
}
