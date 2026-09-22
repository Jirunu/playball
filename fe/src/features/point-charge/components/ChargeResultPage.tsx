import { useEffect, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { CHARGE_STATUSES } from '@app/shared'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, useCurrentUserId } from '@/features/auth'
import { chargeAdapter } from '@/features/point-charge/adapters/chargeAdapter'
import { formatAmount } from '@/features/point-charge/lib/chargeAmount'
import type { ChargeResult } from '@/features/point-charge/model/types'
import { TxHashLink, txHashNotice } from '@/features/wallet'

// CHARGE_STATUSES = ['REQUESTED', 'PAID', 'COMPLETED', 'FAILED'].
// REQUESTED 는 모킹 PG 흐름에 나타나지 않아 쓰지 않는다.
const [, PAID, COMPLETED, FAILED] = CHARGE_STATUSES

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const BASE_BUTTON =
  'rounded-md px-4 py-3 font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'
const SECONDARY_BUTTON = `${BASE_BUTTON} border border-n-400 bg-n-0 hover:bg-n-50`

/**
 * 충전 결과 화면 — `/charge/result?id=…` (S15P21A503-436, 감사 `PT-06`).
 *
 * **결과가 컴포넌트 state 가 아니라 URL 에 있어야 하는 이유가 있다.** 전에는 확인 화면
 * (`/charge/confirm?amount=…`)이 성공을 자기 state 로만 표시했다. 거기서 새로고침하면
 * state 는 사라지고 `?amount=` 만 살아남아 **충전 폼이 그대로 다시 떴다.** `paymentId` 는
 * 마운트마다 새로 만들어지므로 서버의 `paymentId` UNIQUE 멱등 방어도 새 키에는 걸리지
 * 않는다 — 한 번 더 누르면 진짜 두 번째 충전이 나갔다. "혹시 안 됐나" 하고 새로고침하는
 * 것은 결제 화면에서 흔한 행동이다.
 *
 * 결과를 경로로 옮기면 새로고침이 **결과를 다시 그린다.** 확인 화면이 `replace` 로 이 경로에
 * 자리를 내주므로 뒤로가기도 충전 폼으로 되돌아오지 않는다.
 */
export default function ChargeResultPage() {
  const [params] = useSearchParams()
  const id = params.get('id') ?? ''

  // 그릴 대상이 없다. 오류 화면을 띄우는 것보다 충전 시작점으로 되돌리는 편이 낫다.
  // replace 라 뒤로가기가 이 화면으로 되돌아오지 않는다.
  if (id === '') return <Navigate replace to={ROUTE_PATHS.charge} />

  return <ChargeResultLoader id={id} />
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView }
  | { kind: 'ready'; result: ChargeResult }

/**
 * 원장에서 한 건을 읽는다.
 *
 * 신청 응답과 조회 응답이 **같은 모양**이라(`ChargeResult`) 아래 뷰는 어느 쪽에서 온 값인지
 * 알 필요가 없다.
 *
 * ⚠️ 목업 어댑터의 저장소는 메모리다. 그래서 **목업으로 이 화면을 새로고침하면 404** 가 뜬다 —
 * 실서버에서는 같은 건이 그대로 다시 읽힌다. 개발 환경의 성질이지 이 화면의 결함이 아니다.
 */
function ChargeResultLoader({ id }: { id: string }) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  // 재시도 트리거. 같은 값으로 setState 하면 effect 가 다시 돌지 않는다 (WalletHistory 와 같은 방식).
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void retryCount

    void chargeAdapter.getCharge(id, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setState({ kind: 'ready', result: value })
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return
        setState({ kind: 'error', error: toErrorView(cause, '충전 결과를 불러오지 못했어요.') })
      },
    )

    return () => controller.abort()
  }, [id, retryCount])

  if (state.kind === 'loading') {
    return <p className="text-body text-n-400">불러오는 중이에요…</p>
  }

  if (state.kind === 'error') {
    return (
      <section className="max-w-read space-y-4" aria-labelledby="charge-result-heading">
        <h1 className="text-h1" id="charge-result-heading">
          충전 결과
        </h1>
        <div className={CARD} role="alert">
          <p className="text-body break-words text-failed">{state.error.message}</p>
          {/*
            **다시 충전하라고 권하지 않는다.** 실패한 것은 조회지 충전이 아니다. 여기서 "다시
            충전" 을 내밀면 이미 끝난 충전을 한 번 더 하게 만든다 — 이 화면이 막으려는 바로 그
            사고다. 누를 수 있는 것은 같은 건을 다시 읽는 것과 내역으로 가는 것뿐이다.
          */}
          <button
            className={`${SECONDARY_BUTTON} mt-3`}
            onClick={() => {
              setState({ kind: 'loading' })
              setRetryCount((value) => value + 1)
            }}
            type="button"
          >
            다시 시도
          </button>
        </div>
        <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.me}>
          내 정보로
        </Link>
      </section>
    )
  }

  return <ChargeResultView result={state.result} />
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
        {failed ? '충전이 거절됐어요' : completed ? '충전이 완료됐어요' : '충전을 처리하고 있어요'}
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
                  실패 — {result.failReason ?? '사유가 전달되지 않았어요.'}
                </span>
              ) : completed ? (
                <span className="text-success">완료 — 지갑에 반영됐어요.</span>
              ) : isDelayed ? (
                // 실패가 아니다. 상한은 "우리가 그만 물어본다" 는 뜻일 뿐이다.
                <span className="text-pending">
                  블록체인 반영이 예상보다 오래 걸리고 있어요. 충전은 취소되지 않았으니 잠시 후 내
                  정보에서 확인해 주세요.
                </span>
              ) : (
                <span className="text-pending">
                  블록체인에 기록되는 중이에요. 보통 몇 초면 끝나요.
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
          <>
            <p className="mt-1 font-mono text-body-sm break-all text-n-400">
              트랜잭션 <TxHashLink chainId={result.chainId} txHash={result.txHash} />
            </p>
            {/* 글꼴은 위 줄만 mono 다. 안내는 읽는 문장이라 본문 글꼴을 쓴다. */}
            <p className="mt-2 text-body-sm break-words text-n-400">
              {txHashNotice(result.chainId)}
            </p>
          </>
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
