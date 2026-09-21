import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { formatBalance } from '@/features/auth'

import type { RankingMe, RankingRow, RankingStats, UiTabType } from '../model/types'
import { formatSignedPoint } from '../lib/formatMetric'

/**
 * 조회자 본인의 자리.
 *
 * 🔴 **순위표가 비어도 이 카드는 그린다.** 최소 참여 건수 때문에 목록이 비는 일은 흔한데,
 * 그때 빈 상태만 그리고 끝내면 *"N건 더 참여하면 순위에 들어갑니다"* 가 영영 보이지 않는다.
 * 이 화면에서 다시 들어올 이유를 만드는 문구가 정확히 그것이다.
 */
export function MyStandingCard({
  me,
  minSettledBets,
  rankedParticipants,
  metric,
  metricLabel,
  formatMetric,
  isAuthenticated,
  isStreak,
}: {
  me: RankingMe | null
  minSettledBets: number
  rankedParticipants: number
  metric: UiTabType
  metricLabel: string
  formatMetric: (row: RankingStats) => string
  isAuthenticated: boolean
  isStreak: boolean
}) {
  if (!isAuthenticated) {
    return (
      <Shell>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-h5 text-navy">내 순위가 궁금하신가요?</p>
            <p className="text-body-sm text-n-400">
              로그인하면 순위표에서 내 자리와 바로 위 경쟁자를 함께 보여드립니다.
            </p>
          </div>
          <Link
            className="shrink-0 rounded-md bg-navy px-4 py-2 text-body-sm font-medium text-n-0 outline-none hover:bg-navy-l1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            to={ROUTE_PATHS.login}
          >
            로그인
          </Link>
        </div>
      </Shell>
    )
  }

  if (me === null) {
    return (
      <Shell>
        <p className="text-h5 text-navy">아직 이 기간에 판정된 참여가 없습니다</p>
        <p className="mt-1 text-body-sm text-n-400">
          경기 결과가 확정되면 순위에 반영됩니다.
        </p>
      </Shell>
    )
  }

  // 순위 미진입 — **통계는 살아 있다.** 남은 건수를 서버가 `toRankedBets` 로 준다.
  if (me.rank === null) {
    return (
      <Shell>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-h5 text-navy">
              {isStreak
                ? `${me.streak}연속 적중 중입니다`
                : `${me.settledBets} / ${minSettledBets}건 참여했습니다`}
            </p>
            <p className="mt-1 text-body">
              <strong className="text-navy">{me.toRankedBets}</strong>
              {isStreak ? '번 더 맞히면' : '건 더 참여하면'} 순위에 들어갑니다.
            </p>
          </div>
          <Progress current={isStreak ? me.streak : me.settledBets} target={minSettledBets} />
        </div>
      </Shell>
    )
  }

  return (
    <Shell highlight>
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-baseline gap-3">
          <span className="text-metric-xl tabular-nums text-navy">{me.rank}</span>
          <span className="text-body text-n-400">위</span>
          {me.percentile !== null && (
            <span className="rounded-sm bg-navy px-2 py-0.5 text-body-sm text-n-0 tabular-nums">
              상위 {Math.max(1, Math.round(me.percentile * 100))}%
            </span>
          )}
          <span className="text-body-sm text-n-400 tabular-nums">
            {rankedParticipants}명 중
          </span>
        </div>

        <dl className="flex flex-wrap items-center gap-8">
          <Stat label={metricLabel} value={formatMetric(me)} />
          <Stat label="적중 / 정산" value={`${me.hitBets} / ${me.settledBets}`} />
          <Stat label="순수익" value={formatSignedPoint(me.netProfitPoint)} />
          <Stat label="투입" value={`${formatBalance(me.stakedPoint)}P`} />
        </dl>
      </div>

      {/* 바로 위 경쟁자 — 이 화면을 다시 보게 만드는 한 줄이다. */}
      {me.nextRank !== null && (
        <p className="mt-4 border-t border-n-100 pt-4 text-body text-n-500">
          {me.nextRank.rank}위{' '}
          <strong className="text-navy">{me.nextRank.nickname}</strong>님까지{' '}
          <strong className="text-navy tabular-nums">{gap(metric, me, me.nextRank)}</strong>{' '}
          남았습니다.
        </p>
      )}
      {me.rank === 1 && (
        <p className="mt-4 border-t border-n-100 pt-4 text-body text-n-500">
          현재 1위입니다.
        </p>
      )}
    </Shell>
  )
}

function Shell({ children, highlight }: { children: React.ReactNode; highlight?: boolean }) {
  return (
    <section
      aria-label="내 순위"
      className={`rounded-lg border bg-n-0 px-6 py-5 shadow-raised ${
        highlight === true ? 'border-lime-d1' : 'border-n-100'
      }`}
    >
      {children}
    </section>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-body-sm text-n-400">{label}</dt>
      <dd className="text-metric-sm tabular-nums text-navy">{value}</dd>
    </div>
  )
}

/** 순위 진입까지의 진행. 숫자를 함께 적어 색·길이에만 기대지 않는다. */
function Progress({ current, target }: { current: number; target: number }) {
  const ratio = target === 0 ? 1 : Math.min(1, current / target)

  return (
    <div className="w-56">
      <span aria-hidden="true" className="block h-2 rounded-sm bg-n-50">
        <span
          className="block h-2 rounded-sm bg-lime-d1"
          style={{ width: `${Math.round(ratio * 100)}%` }}
        />
      </span>
      <span className="mt-1 block text-right text-body-sm text-n-400 tabular-nums">
        {current} / {target}
      </span>
    </div>
  )
}

/** 지표 단위에 맞춘 격차 문자열. 금액은 `BigInt` 로 빼야 정밀도를 잃지 않는다. */
function gap(metric: UiTabType, me: RankingMe, next: RankingRow): string {
  if (metric === 'NET_PROFIT') {
    return `${formatBalance((BigInt(next.netProfitPoint) - BigInt(me.netProfitPoint)).toString())}P`
  }
  if (metric === 'STREAK') return `${next.streak - me.streak}연속`

  const nextValue = metric === 'ROI' ? next.roi : next.hitRate
  const myValue = metric === 'ROI' ? me.roi : me.hitRate

  return `${(((nextValue ?? 0) - (myValue ?? 0)) * 100).toFixed(1)}%p`
}
