import { useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { MOCK_PAYMENT_RESULTS, type MockPaymentResult } from '@app/shared'

import { ApiError } from '@/app/api/client'
import { ROUTE_PATHS } from '@/app/routePaths'
import { randomUuid } from '@/app/uuid'
import { ConnectedWalletCard, useAuth, useWalletBinding } from '@/features/auth'
import { chargeAdapter } from '@/features/point-charge/adapters/chargeAdapter'
import { checkAmount, formatAmount } from '@/features/point-charge/lib/chargeAmount'

const [SUCCESS, REJECTED] = MOCK_PAYMENT_RESULTS

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const BASE_BUTTON =
  'rounded-md px-4 py-3 font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'
const ACCENT_BUTTON = `${BASE_BUTTON} bg-lime text-navy hover:bg-lime-d1`
const SECONDARY_BUTTON = `${BASE_BUTTON} border border-n-400 bg-n-0 hover:bg-n-50`

const DEV_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy'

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
   *
   * 🔴 **상태별 안내와 연결 버튼은 여기서 그리지 않는다** (S15P21A503-529). 옆 칸의
   * `ConnectedWalletCard` 가 같은 판정(`useWalletBinding`)으로 네 상태를 모두 그린다 —
   * 전에는 이 파일이 그것을 한 벌 더 갖고 있어서, 같은 상태를 두 곳이 다르게 말할 수 있었다.
   * 인출 확인 화면과 같은 구성이다.
   */
  const { binding } = useWalletBinding(boundAddress)

  // 화면 진입 시 한 번만 만든다. 재시도는 **같은 값**으로 보낸다 — 서버에 이미 들어갔다면
  // 409 로 막히므로 중복 지급이 없다. 새 값은 사용자가 화면을 다시 열 때만 생긴다.
  const [paymentId] = useState(() => randomUuid())

  const [isSubmitting, setIsSubmitting] = useState(false)
  /**
   * 즉시 닫히는 래치. **`isSubmitting` 만으로는 부족하다** — React state 갱신은 다음 렌더에
   * 반영되므로 같은 클릭 묶음 안에서 두 번째 클릭이 옛 `false` 를 보고 통과한다.
   * ref 는 대입 즉시 보이므로 그 창을 닫는다 (인출 확인 화면과 같은 방식).
   */
  const inFlight = useRef(false)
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
      /*
        거절도 201 이다. status 로 갈리며, 여기서 catch 되지 않는다.

        🔴 **결과를 이 컴포넌트 state 에 담지 않는다** (S15P21A503-436, 감사 `PT-06`).
        그러면 URL 이 `/charge/confirm?amount=…` 그대로라, 완료 화면에서 새로고침하는 순간
        같은 폼이 **새 `paymentId` 로** 다시 떠서 두 번째 충전이 나갈 수 있었다.
        결과는 자기 경로를 갖는다. `replace` 라 뒤로가기도 이 폼으로 돌아오지 않는다.

        `setIsSubmitting(false)` 를 하지 않는다 — 이 컴포넌트는 곧 사라지고, 그 사이 버튼은
        잠겨 있어야 한다.
      */
      void navigate(`${ROUTE_PATHS.chargeResult}?id=${encodeURIComponent(value.id)}`, {
        replace: true,
      })
    } catch (cause) {
      setError(toSubmitError(cause))
      setIsSubmitting(false)
    } finally {
      inFlight.current = false
    }
  }

  // 결과를 모르는 실패에서는 다시 보낼 수단을 주지 않는다. 같은 paymentId 라 409 로 막히긴
  // 하지만 "다시 눌러도 된다" 는 신호 자체가 틀렸다 — 민팅이 이미 나갔을 수 있다.
  const errorAllowsSubmit = error === null || error.kind === 'RETRYABLE'

  // 등록 지갑이 연결돼 있을 때만 문장이 성립한다 (§ 위 주석).
  const walletReady = binding?.kind === 'MATCHED' || (import.meta.env.DEV && skipWalletCheck)
  const canSubmit = errorAllowsSubmit && walletReady

  return (
    <section aria-labelledby="charge-confirm-heading" className="max-w-content space-y-6">
      <div>
        <h1 className="text-h1" id="charge-confirm-heading">
          충전 확인
        </h1>
        {/*
          제품 개념은 **코인을 서비스 포인트로 전환하는 것**이다. 확인해야 하는 값(금액·지갑)은
          아래 카드가 맡는다 — 전에는 이 문단이 지갑 주소와 금액을 줄글로 풀어 놓아서, 같은
          값을 옆 지갑 카드가 한 번 더 말하는 구조였다 (S15P21A503-529).

          ⚠️ **목업 고지("가상 결제입니다")는 이 화면에 없다.** 금액 화면(`ChargePage`)이 하고,
          여기서는 사용자 지시로 뺐다 (S15P21A503-529). 지금 단계에서는 코인이 실제로
          빠져나가지 않고 백엔드가 등록 지갑으로 발행(mint)하므로, **앞 화면의 그 줄을 지우면
          흐름 전체에서 그 사실을 말하는 자리가 없어진다.**
        */}
        <p className="mt-2 text-body text-n-400">
          아래 금액만큼 연결된 지갑에서 PlayBall 포인트를 충전할게요.
        </p>
        <p className="mt-1 text-body-sm text-n-400">※ 1코인 = 1P</p>
      </div>

      {/* 좁은 화면에서는 한 칸으로 떨어뜨린다 (인출·베팅 화면과 같은 규칙). */}
      <div className="grid gap-6 md:grid-cols-3">
        <div className={`${CARD} md:col-span-2`}>
          {/*
            "충전 후 잔액" 줄은 두지 않는다. 인출 확인에는 `남는 인출 가능액` 이 있지만 그것은
            잔액 자원을 읽어서 나온 값이고, 이 화면은 조회를 하나도 하지 않는다 — 줄 하나를
            위해 API 호출과 로딩·오류 상태가 통째로 들어온다. 잔액은 결과 화면이 보여준다.
          */}
          <dl>
            <div className="border-b border-n-100 py-3">
              <dt className="text-body-sm text-n-400">충전 금액</dt>
              <dd className="mt-1">
                <span className="text-metric-md tabular-nums">{formatAmount(amount)}</span> P
              </dd>
            </div>
            <div className="py-3">
              <dt className="text-body-sm text-n-400">차감 코인</dt>
              <dd className="mt-1 tabular-nums">{formatAmount(amount)} 코인 (모킹)</dd>
            </div>
          </dl>

          {/* 이 지갑에서 코인이 나간다고 말하는 화면이라, 등록 지갑이 물려 있어야 문장이 성립한다. */}
          {walletReady ? null : (
            <div className="mt-4 rounded-md border border-n-400 bg-n-50 p-3">
              <p className="text-body-sm break-words">
                충전은 등록한 지갑이 연결되어 있어야 합니다. 옆 카드에서 지갑을 연결해 주세요.
              </p>
            </div>
          )}

          {error === null ? null : <SubmitErrorView error={error} />}

          <div className="mt-4 flex flex-wrap items-center gap-3">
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
            {/* 진행 중에는 함께 잠근다 — 요청이 나간 뒤 빠져나가면 결과가 화면에 남지 않는다. */}
            <button
              className={SECONDARY_BUTTON}
              disabled={isSubmitting}
              onClick={() => {
                void navigate(ROUTE_PATHS.charge)
              }}
              type="button"
            >
              이전으로 돌아가기
            </button>
          </div>

          {/*
            개발 전용. import.meta.env.DEV 는 Vite 가 빌드 시점에 상수로 치환하므로 프로덕션
            번들에는 **이 블록의 코드 자체가 들어가지 않는다**. 시연 화면은 실서비스처럼 보여야
            하고, 거절을 만들어내는 버튼은 실제 PG 라면 존재하지 않는다 (계획서 §3-1-1).
          */}
          {import.meta.env.DEV ? (
            <div className="mt-6 border-t border-n-100 pt-4">
              <p className="text-body-sm font-medium text-n-400">개발 전용</p>
              <p className="mt-1 text-body-sm text-n-400">
                거절 흐름과 지갑 검사를 확인하는 도구입니다. 프로덕션 빌드에는 포함되지 않습니다.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  className={DEV_BUTTON}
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
                  className={DEV_BUTTON}
                  onClick={() => {
                    setSkipWalletCheck((value) => !value)
                  }}
                  type="button"
                >
                  {skipWalletCheck ? '지갑 검사 다시 켜기' : '지갑 검사 건너뛰기'}
                </button>
              </div>
              {skipWalletCheck ? (
                <p className="mt-2 text-body-sm break-words text-pending">
                  지갑 검사를 건너뛰는 중입니다. 실제 사용자에게는 이 상태가 존재하지 않습니다.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {/*
          내 정보·인출 화면과 같은 카드다. 각주 기본값("충전할 코인은 이 지갑에서 나갑니다")이
          이 화면의 문장이라 넘기지 않는다. `switchAsAccent` 는 불일치인 동안 충전 버튼이
          잠겨서 이 버튼이 화면의 유일한 주 액션이 되기 때문이다.
        */}
        <ConnectedWalletCard boundAddress={boundAddress} switchAsAccent />
      </div>
    </section>
  )
}

/**
 * 제출 실패 안내. 카드 안에 들어가므로 인출 확인과 같은 `p-3` 블록이다.
 *
 * **세 갈래의 색 배정은 바꾸지 않는다** (S15P21A503-529). `UNCERTAIN` 을 실패색으로 옮기면
 * 민팅이 나갔을 수 있는 건을 "실패" 로 읽게 만들어 이중 지급을 부른다.
 */
function SubmitErrorView({ error }: { error: SubmitError }) {
  if (error.kind === 'DUPLICATE') {
    return (
      <div className="mt-4 rounded-md border border-pending bg-pending-bg p-3" role="alert">
        <p className="text-body-sm font-medium break-words text-pending">이미 처리된 요청입니다.</p>
        <p className="mt-1 text-body-sm break-words text-pending">
          같은 충전이 두 번 처리되지 않도록 서버가 막았습니다. 처리 결과는 잠시 후 내 정보에서
          확인할 수 있습니다.
        </p>
      </div>
    )
  }

  if (error.kind === 'UNCERTAIN') {
    return (
      // 실패로 쓰지 않는다. 민팅이 나갔을 수 있어서, 사용자가 다시 시도하면 이중 지급이 된다.
      <div className="mt-4 rounded-md border border-pending bg-pending-bg p-3" role="alert">
        <p className="text-body-sm font-medium break-words text-pending">처리 중일 수 있습니다.</p>
        <p className="mt-1 text-body-sm break-words text-pending">
          요청은 보냈지만 결과를 확인하지 못했습니다. <strong>다시 시도하지 마시고</strong> 잠시 후
          내 정보에서 충전 결과를 확인해 주세요.
        </p>
      </div>
    )
  }

  return (
    <div className="mt-4 rounded-md border border-failed bg-failed-bg p-3" role="alert">
      <p className="text-body-sm font-medium break-words text-failed">{error.message}</p>
      {error.requestId === undefined ? null : (
        <p className="mt-1 text-body-sm text-n-400">오류 번호 {error.requestId}</p>
      )}
      <p className="mt-1 text-body-sm break-words text-n-400">
        위 버튼으로 다시 시도할 수 있습니다. 같은 요청 번호로 보내므로 두 번 충전되지 않습니다.
      </p>
    </div>
  )
}
