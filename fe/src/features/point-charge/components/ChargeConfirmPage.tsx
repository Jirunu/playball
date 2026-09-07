import { useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { MOCK_PAYMENT_RESULTS, type MockPaymentResult } from '@app/shared'

import { ApiError } from '@/app/api/client'
import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'
import { chargeAdapter } from '@/features/point-charge/adapters/chargeAdapter'
import { checkAmount, formatAmount } from '@/features/point-charge/lib/chargeAmount'
import type { ChargeResult } from '@/features/point-charge/model/types'
import { toChecksumAddress } from '@/features/wallet'

const [SUCCESS, REJECTED] = MOCK_PAYMENT_RESULTS

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const BASE_BUTTON =
  'rounded-md px-4 py-3 font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60'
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

  // 화면 진입 시 한 번만 만든다. 재시도는 **같은 값**으로 보낸다 — 서버에 이미 들어갔다면
  // 409 로 막히므로 중복 지급이 없다. 새 값은 사용자가 화면을 다시 열 때만 생긴다.
  const [paymentId] = useState(() => crypto.randomUUID())

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [result, setResult] = useState<ChargeResult | null>(null)
  const [error, setError] = useState<SubmitError | null>(null)

  const submit = async (paymentResult: MockPaymentResult) => {
    // 버튼 disabled 만으로는 부족하다. state 갱신 전에 두 번 눌릴 수 있다.
    if (isSubmitting) return

    setIsSubmitting(true)
    setError(null)
    try {
      const value = await chargeAdapter.charge({ paymentId, amount, paymentResult })
      // 거절도 201 이다. status 로 갈리며, 여기서 catch 되지 않는다.
      setResult(value)
    } catch (cause) {
      setError(toSubmitError(cause))
    } finally {
      setIsSubmitting(false)
    }
  }

  if (result !== null) return <ChargeResultView result={result} />

  // 결과를 모르는 실패에서는 다시 보낼 수단을 주지 않는다. 같은 paymentId 라 409 로 막히긴
  // 하지만 "다시 눌러도 된다" 는 신호 자체가 틀렸다 — 민팅이 이미 나갔을 수 있다.
  const canSubmit = error === null || error.kind === 'RETRYABLE'

  return (
    <section className="max-w-read space-y-6" aria-labelledby="charge-confirm-heading">
      <div>
        <h1 className="text-h1" id="charge-confirm-heading">
          충전 확인
        </h1>
        <p className="mt-2 text-body text-n-400">
          <span className="text-metric-sm tabular-nums">{formatAmount(amount)}</span> P 를
          충전합니다.
        </p>
        {/*
          사용자에게 알려야 할 사실이라 항상 보인다. 아래 개발 전용 블록과는 성격이 다르다 —
          그쪽은 실서비스에 없어야 할 도구이고, 이 문장은 실제로 돈이 안 나간다는 고지다.
        */}
        <p className="mt-1 text-body-sm text-n-400">※ 가상 결제입니다. 실제로 청구되지 않습니다.</p>
      </div>

      <div className={CARD}>
        <h2 className="text-h4">지급받을 지갑</h2>
        <p className="mt-2 font-mono text-body-sm break-all">{toChecksumAddress(boundAddress)}</p>
      </div>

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
            거절 흐름을 확인하는 도구입니다. 프로덕션 빌드에는 포함되지 않습니다.
          </p>
          <button
            className={`${SECONDARY_BUTTON} mt-2`}
            disabled={isSubmitting || !canSubmit}
            onClick={() => {
              void submit(REJECTED)
            }}
            type="button"
          >
            거절 응답 만들기
          </button>
        </div>
      ) : null}
    </section>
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

function ChargeResultView({ result }: { result: ChargeResult }) {
  const failed = result.status === 'FAILED'

  return (
    <section className="max-w-read space-y-6" aria-labelledby="charge-result-heading">
      <h1 className="text-h1" id="charge-result-heading">
        {failed ? '충전이 거절되었습니다' : '충전을 접수했습니다'}
      </h1>

      <div className={CARD} role="status">
        <dl>
          <div className="border-b border-n-100 py-3">
            <dt className="text-body-sm text-n-400">금액</dt>
            <dd className="mt-1">
              <span className="text-metric-md tabular-nums">{formatAmount(result.amount)}</span> P
            </dd>
          </div>
          <div className="py-3">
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
              ) : (
                <span className="text-pending">처리 중 — 지갑에 반영되기까지 잠시 걸립니다.</span>
              )}
            </dd>
          </div>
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
    </section>
  )
}
