import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { REJECT_REASON_MESSAGES, type BetStatus } from '@app/shared'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { claimPath, eventDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import { useCurrentUserId } from '@/features/auth'
import { betsAdapter } from '@/features/bets/adapters/betsAdapter'
import { formatPoint } from '@/features/bets/lib/betAmount'
// ClaimStatus 의 정의는 features/claims 에 있고, model/types 가 재수출한다.
import type {
  ClaimStatus,
  MyBet,
  MyBetsPage as MyBetsPageData,
  SettlementType,
} from '@/features/bets/model/types'
import { describeChain, targetChain } from '@/features/wallet'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const BACK_LINK =
  'rounded-md text-body-sm text-navy-l1 underline outline-none focus-visible:ring-3 focus-visible:ring-navy'

const PAGE_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'

const PAGE_SIZE = 20

const CREATED_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Seoul',
})

const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  PENDING_SETTLEMENT: '결과 대기 중',
  CLAIMABLE: '수령 가능',
  CLAIMING: '수령 처리 중',
  CLAIMED: '수령 완료',
  NOTHING_TO_CLAIM: '수령할 금액 없음',
}

const CLAIM_STATUS_STYLES: Record<ClaimStatus, string> = {
  PENDING_SETTLEMENT: 'bg-pending-bg text-pending',
  CLAIMABLE: 'bg-info-bg text-info',
  CLAIMING: 'bg-pending-bg text-pending',
  CLAIMED: 'bg-success-bg text-success',
  NOTHING_TO_CLAIM: 'bg-n-50 text-n-500',
}

/**
 * 상태 배지.
 *
 * `BettingEventStatusChip` 을 재사용하지 않는다 — 그쪽은 **이벤트 상태**(OPEN/CLOSED/…)라
 * 축이 다르다. 색 규칙만 같게 둔다: 대기는 pending(황토), 확정은 success, 거절은 failed.
 * **접수됨에 success 를 쓰지 않는 것이 요점**이다(S15P21A503-334 와 같은 판단).
 */
const STATUS_LABELS: Record<BetStatus, string> = {
  QUEUED: '접수됨',
  CONFIRMED: '확정',
  REJECTED: '거절',
}

const STATUS_STYLES: Record<BetStatus, string> = {
  QUEUED: 'bg-pending-bg text-pending',
  CONFIRMED: 'bg-success-bg text-success',
  REJECTED: 'bg-failed-bg text-failed',
}

const SETTLEMENT_LABELS: Record<SettlementType, string> = {
  UNSETTLED: '미정산',
  PAYOUT: '일반 배당',
  NO_WINNER: '적중자 0명 · 미지급',
  NO_PAYOUT: '미적중 · 미지급',
  CANCELLED_REFUND: '이벤트 취소 · 전액 환불',
}

type ListState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView }
  | { kind: 'ready'; page: MyBetsPageData }

/**
 * 거절 사유 코드를 문구로 옮긴다.
 *
 * `@app/shared` 의 맵을 쓰고, **모르는 코드는 일반 문구로 떨어진다** — 컨트랙트가 사유를
 * 먼저 늘리고 백엔드·프론트가 나중에 따라가는 것이 정상 순서라, 모르는 값에 화면이 깨지면
 * 그 순서를 지킬 수 없다.
 */
function describeRejectReason(code: string | null): string {
  const known = (REJECT_REASON_MESSAGES as Record<string, string | undefined>)[code ?? '']
  const reason = known ?? '온체인 반영에 실패했습니다'
  // 접수는 차감이 아니라 예약이었다(S15P21A503-355). 거절되면 백엔드가 그 예약을 풀므로
  // "차감되지 않았다" 가 아니라 "묶여 있던 것이 풀렸다" 가 실제로 일어난 일이다. 인출 실패
  // 화면(`WithdrawConfirmPage`)이 -391 에서 같은 문장으로 정리했다.
  return `${reason}. 묶여 있던 포인트는 다시 쓸 수 있습니다.`
}

function formatSettlementAmount(value: string | null): string {
  return value === null ? '확인할 수 없음' : `${formatPoint(value)} P`
}

function settlementAmountLabel(bet: MyBet): string {
  const amount = formatSettlementAmount(bet.payoutAmount)

  if (bet.settlementType === 'CANCELLED_REFUND') {
    return bet.payoutAmount === null ? '환불 금액을 확인할 수 없음' : `원금 ${amount} 전액 환불`
  }

  if (bet.settlementType === 'NO_WINNER' || bet.settlementType === 'NO_PAYOUT') {
    return `수령액 ${amount}`
  }

  return `수령 가능액 ${amount}`
}

function settlementMessage(type: SettlementType): string {
  if (type === 'PAYOUT') return '수수료 5%가 반영된 서버 정산 결과입니다.'
  if (type === 'NO_WINNER') return '수령액 0 P · 적중자가 없어 전원 미지급됩니다.'
  if (type === 'NO_PAYOUT') return '수령액 0 P · 미적중으로 지급되지 않습니다.'
  return '이벤트가 취소되어 베팅액이 수수료 없이 전액 환불됩니다.'
}

function settlementFeeLabel(type: SettlementType): string {
  if (type === 'NO_WINNER') return '수수료 (적중자 0명)'
  if (type === 'CANCELLED_REFUND') return '수수료'
  return '수수료 (5%)'
}

export default function MyBetsPage() {
  const userId = useCurrentUserId()
  const [page, setPage] = useState(1)
  const [state, setState] = useState<ListState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()

    // 상태 필터를 보내지 않는다 — 전체를 받아 한 화면에서 보여준다(필터는 이 티켓 범위가 아니다).
    void betsAdapter.getMyBets(userId, { page, size: PAGE_SIZE }, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setState({ kind: 'ready', page: result })
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return
        setState({ kind: 'error', error: toErrorView(cause, '참가 내역을 불러오지 못했습니다.') })
      },
    )

    return () => controller.abort()
  }, [userId, page])

  const totalPages = state.kind === 'ready' ? state.page.totalPages : 0

  return (
    <section aria-labelledby="my-bets-heading" className="max-w-content space-y-6">
      <div>
        <Link className={BACK_LINK} to={ROUTE_PATHS.events}>
          이벤트 목록으로
        </Link>
        <h1 className="mt-4 text-h1" id="my-bets-heading">
          내 참가 내역
        </h1>
        {/*
          취소·변경 수단을 두지 않는다(Slice 1.4.7 완료 조건). 규칙을 화면에 적어 두는 것이
          버튼을 찾다 포기하게 두는 것보다 낫다.
        */}
        <p className="mt-2 text-body text-n-400">
          한 경기에 한 번만 걸 수 있고, 접수된 베팅은 취소하거나 바꿀 수 없습니다.
        </p>
      </div>

      {state.kind === 'loading' ? <p className="text-body text-n-400">불러오는 중입니다…</p> : null}

      {state.kind === 'error' ? (
        <div className={CARD} role="alert">
          <p className="text-body break-words text-failed">{state.error.message}</p>
          {state.error.requestId === undefined ? null : (
            <p className="mt-1 text-body-sm text-n-400">오류 번호 {state.error.requestId}</p>
          )}
        </div>
      ) : null}

      {state.kind === 'ready' && state.page.items.length === 0 ? (
        <div className={CARD}>
          <p className="text-body text-n-400">아직 참가한 경기가 없습니다.</p>
          <Link className={`${BACK_LINK} mt-2 inline-block`} to={ROUTE_PATHS.events}>
            참가할 경기 보기
          </Link>
        </div>
      ) : null}

      {state.kind === 'ready' && state.page.items.length > 0 ? (
        <>
          <ul className="space-y-3">
            {/* 한 사람이 한 경기에 한 번만 걸 수 있어 eventId 가 유일 키다(응답에 베팅 id 가 없다). */}
            {state.page.items.map((bet) => (
              <li className={CARD} key={bet.eventId}>
                <MyBetRow bet={bet} />
              </li>
            ))}
          </ul>

          <div className="flex items-center justify-center gap-3">
            <button
              className={PAGE_BUTTON}
              disabled={page <= 1}
              onClick={() => setPage((current) => current - 1)}
              type="button"
            >
              이전
            </button>
            <p className="text-body-sm tabular-nums text-n-500">
              {page} / {totalPages} 쪽
            </p>
            <button
              className={PAGE_BUTTON}
              disabled={page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
              type="button"
            >
              다음
            </button>
          </div>
        </>
      ) : null}
    </section>
  )
}

/**
 * 수령 화면으로 보내는 링크 문구. **여기 없는 상태에는 링크를 걸지 않는다.**
 *
 * `PENDING_SETTLEMENT` 는 결과가 안 나와 들어가도 할 일이 없고, `NOTHING_TO_CLAIM` 은
 * 종결된 판정이라 들어가게 하면 받을 것이 있다는 기대를 준다. `null`(확정 안 된 베팅)도 같다.
 */
const CLAIM_LINK_LABELS: Partial<Record<ClaimStatus | 'NONE', string>> = {
  CLAIMABLE: '배당 수령하기',
  CLAIMING: '수령 처리 확인',
  CLAIMED: '수령 내역 보기',
}

function MyBetRow({ bet }: { bet: MyBet }) {
  // 체인은 줄마다 다를 수 있다 (S15P21A503-399). 서버가 준 값을 먼저 쓰고, 없으면 설정된
  // 체인으로 떨어진다 — 로컬처럼 탐색기가 없는 체인이면 링크 없이 해시만 보여준다(충전 내역과
  // 같은 판단).
  const explorerUrl = describeChain(bet.chainId ?? targetChain.chainId)?.explorerUrl ?? null
  const claimLabel = CLAIM_LINK_LABELS[bet.claimStatus ?? 'NONE']

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full px-3 py-1 text-body-sm font-medium ${STATUS_STYLES[bet.betStatus]}`}
          >
            {STATUS_LABELS[bet.betStatus]}
          </span>
          <Link className={BACK_LINK} to={eventDetailPath(bet.eventId)}>
            {bet.eventTitle}
          </Link>
        </div>
        <p className="text-body font-medium tabular-nums">{formatPoint(bet.amount)} P</p>
      </div>

      <p className="text-body-sm break-words text-n-500">
        {bet.optionLabel} · {CREATED_FORMATTER.format(new Date(bet.createdAt))}
      </p>

      {bet.betStatus === 'QUEUED' ? (
        <p className="text-body-sm text-n-400">
          온체인 확정을 기다리는 중입니다. 금액은 그때까지 묶여 있습니다.
        </p>
      ) : null}

      {bet.betStatus === 'REJECTED' ? (
        <p className="text-body-sm break-words text-failed">
          {describeRejectReason(bet.rejectReason)}
        </p>
      ) : null}

      <SettlementBreakdown bet={bet} />
      {bet.claimStatus === null ? null : <ClaimStatusSummary bet={bet} />}

      {/*
        수령 진입 (S15P21A503-337·-339).

        **금액도 배지도 여기서 만들지 않는다** — 그것은 S15P21A503-343~-347 이 이 행에 붙인다.
        여기 있는 것은 링크 한 줄뿐이고, 판단 근거인 `claimStatus` 도 서버가 준 값을 그대로
        읽는다. 정산 전(`PENDING_SETTLEMENT`)·미적중(`NOTHING_TO_CLAIM`)에는 들어갈 이유가
        없어 링크를 걸지 않는다.
      */}
      {claimLabel === undefined ? null : (
        <Link className={`${BACK_LINK} block`} to={claimPath(bet.eventId)}>
          {/* 취소 환불에 "배당" 이라고 쓰지 않는다. 받는 것이 원금이라 뜻이 다르다. */}
          {bet.settlementType === 'CANCELLED_REFUND' ? claimLabel.replace('배당', '환불') : claimLabel}
        </Link>
      )}

      {/*
        확정 건의 기록. 해시는 항상 글자로 보여주고 링크는 탐색기가 있을 때만 건다 —
        로컬 체인에는 열어 볼 곳이 없다.
      */}
      {bet.betTxHash === null ? null : (
        <p className="text-body-sm break-all text-n-400">
          기록{' '}
          {explorerUrl === null ? (
            <span className="tabular-nums">{bet.betTxHash}</span>
          ) : (
            <a
              className={BACK_LINK}
              href={`${explorerUrl}/tx/${bet.betTxHash}`}
              rel="noreferrer"
              target="_blank"
            >
              {bet.betTxHash}
            </a>
          )}
        </p>
      )}
    </div>
  )
}

function SettlementBreakdown({ bet }: { bet: MyBet }) {
  if (bet.betStatus !== 'CONFIRMED') return null

  if (bet.settlementType === 'UNSETTLED') {
    return (
      <p className="text-body-sm text-n-400" role="status">
        정산 전입니다. 결과가 확정되면 수령 가능 포인트와 산정 근거가 표시됩니다.
      </p>
    )
  }

  return (
    <section aria-label="정산 정보" className="rounded-md bg-n-25 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-h5">정산 결과</h3>
          <p className="mt-1 text-body-sm text-n-400">{SETTLEMENT_LABELS[bet.settlementType]}</p>
        </div>
        <p className="text-metric-sm text-right tabular-nums">{settlementAmountLabel(bet)}</p>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-body-sm">
        <div>
          <dt className="text-n-400">총 풀</dt>
          <dd className="mt-1 tabular-nums">{formatSettlementAmount(bet.totalPool)}</dd>
        </div>
        <div>
          <dt className="text-n-400">승자 측 풀</dt>
          <dd className="mt-1 tabular-nums">{formatSettlementAmount(bet.winnerPool)}</dd>
        </div>
        <div>
          <dt className="text-n-400">{settlementFeeLabel(bet.settlementType)}</dt>
          <dd className="mt-1 tabular-nums">{formatSettlementAmount(bet.rake)}</dd>
        </div>
        <div>
          <dt className="text-n-400">내 베팅액</dt>
          <dd className="mt-1 tabular-nums">{formatPoint(bet.amount)} P</dd>
        </div>
        {/*
          적립 마일리지 (S15P21A503-338).

          **`null` 이면 칸을 그리지 않는다.** 적중자 0명·경기 취소는 원금이 전액 환불되어
          적립 자체가 없다(S15P21A503-291). `0 M` 로 쓰면 "적립됐는데 0" 으로 읽힌다.
          미적중(`NO_PAYOUT`)에는 값이 있다 — 그게 이 칸이 있는 이유다.
        */}
        {bet.mileageAmount === null ? null : (
          <div>
            <dt className="text-n-400">적립 마일리지</dt>
            <dd className="mt-1 tabular-nums">{formatPoint(bet.mileageAmount)} M</dd>
          </div>
        )}
      </dl>

      <p className="mt-4 text-body-sm text-n-500">{settlementMessage(bet.settlementType)}</p>
      <p className="mt-1 text-body-sm text-n-400">
        정수 나눗셈으로 생긴 잔여분은 분배되지 않습니다.
      </p>
    </section>
  )
}

function ClaimStatusSummary({ bet }: { bet: MyBet }) {
  if (bet.claimStatus === null) return null

  return (
    <div className="space-y-2" aria-label="수령 상태">
      <span
        className={`inline-flex rounded-full px-3 py-1 text-body-sm font-medium ${CLAIM_STATUS_STYLES[bet.claimStatus]}`}
      >
        {CLAIM_STATUS_LABELS[bet.claimStatus]}
      </span>

      {bet.claimStatus === 'PENDING_SETTLEMENT' ? (
        <p className="text-body-sm text-n-400">경기 결과가 확정되면 수령 가능 금액이 정해집니다.</p>
      ) : null}

      {bet.claimStatus === 'CLAIMABLE' && bet.payoutAmount !== null ? (
        <p className="text-body-sm tabular-nums text-info">
          수령 가능액 {formatPoint(bet.payoutAmount)} P
        </p>
      ) : null}

      {bet.claimStatus === 'CLAIMING' ? (
        <p className="text-body-sm text-pending">
          수령 요청을 처리하고 있습니다. 온체인 반영을 기다려 주세요.
        </p>
      ) : null}

      {bet.claimStatus === 'CLAIMED' ? (
        <div className="space-y-1 text-body-sm text-success">
          <p>
            수령 시각{' '}
            {bet.claimedAt === null
              ? '확인할 수 없습니다'
              : CREATED_FORMATTER.format(new Date(bet.claimedAt))}
          </p>
          {bet.payoutAmount === null ? null : (
            <p className="tabular-nums">수령 완료액 {formatPoint(bet.payoutAmount)} P</p>
          )}
        </div>
      ) : null}

      {bet.claimStatus === 'NOTHING_TO_CLAIM' ? (
        <p className="text-body-sm text-n-500">미적중 또는 받을 금액이 없는 정산입니다.</p>
      ) : null}
    </div>
  )
}
