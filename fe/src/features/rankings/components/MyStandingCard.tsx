import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { formatBalance } from '@/features/auth'

import type { RankingMe, RankingRow, RankingStats, UiTabType } from '../model/types'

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
        <p className="mt-1 text-body-sm text-n-400">경기 결과가 확정되면 순위에 반영됩니다.</p>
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
    <Shell>
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-baseline gap-3">
          <span className="text-metric-xl tabular-nums text-navy">{me.rank}</span>
          <span className="text-body text-n-400">위</span>
          {me.percentile !== null && (
            <span className="rounded-sm bg-navy px-2 py-0.5 text-body-sm text-n-0 tabular-nums">
              상위 {Math.max(1, Math.round(me.percentile * 100))}%
            </span>
          )}
          <span className="text-body-sm text-n-400 tabular-nums">{rankedParticipants}명 중</span>
        </div>

        {/*
          🔴 **목록과 같은 칸을 같은 순서로** 보여 준다. 이 카드는 바로 아래 목록에서 제
          행을 찾아 비교하라고 있는 것이라, 칸이 다르면 비교가 안 되고 순서가 어긋나면 눈이
          매번 라벨을 다시 읽어야 한다.

          그래서 **순수익도 순수익 탭에서만** 나온다 — 적중률을 보러 온 사람에게 순수익을
          들이대면 지금 무엇으로 줄 세운 것인지가 흐려진다.
        */}
        <dl className="flex flex-wrap items-center gap-8">
          <Stat label={metricLabel} value={formatMetric(me)} />
          {metric === 'NET_PROFIT' && (
            <Stat label="투입" value={`${formatBalance(me.stakedPoint)}P`} />
          )}
          <Stat label="적중 / 정산" value={`${me.hitBets} / ${me.settledBets}`} />
        </dl>
      </div>

      {/*
        바로 위 경쟁자 — 이 화면을 다시 보게 만드는 한 줄이다.

        🔴 **공동 순위를 따로 말한다.** 같은 값이면 표준 경쟁 순위법상 등수가 같은데,
        그대로 두면 *"3위 유저11님까지 0.0%p 남았습니다"* 가 나온다. 0 을 남았다고 말하는
        문장이라 읽는 사람이 "그럼 뭘 더 해야 하지" 에서 멈춘다. 같은 자리에 있다는 것은
        **격차가 아니라 상태**라, 아예 다른 문장이어야 한다.
      */}
      {me.nextRank !== null &&
        (me.nextRank.rank === me.rank ? (
          <p className="mt-4 border-t border-n-100 pt-4 text-body text-n-500">
            <strong className="text-navy">{me.nextRank.nickname}</strong>님과{' '}
            <strong className="text-navy tabular-nums">공동 {me.rank}위</strong>입니다.
          </p>
        ) : (
          <p className="mt-4 border-t border-n-100 pt-4 text-body text-n-500">
            {me.nextRank.rank}위 <strong className="text-navy">{me.nextRank.nickname}</strong>님까지{' '}
            <strong className="text-navy tabular-nums">{gap(metric, me, me.nextRank)}</strong>{' '}
            남았습니다.
          </p>
        ))}
      {/*
        🔴 **위 문장이 있으면 이 줄은 나오지 않는다.** 공동 1위일 때 둘 다 참이라, 전에는
        *"…님과 공동 1위입니다"* 바로 아래 *"현재 1위입니다"* 가 한 번 더 붙었다 — 같은 말을
        두 문단으로 하면서 구분선까지 두 줄이 그어졌다.
      */}
      {me.rank === 1 && me.nextRank === null && (
        <p className="mt-4 border-t border-n-100 pt-4 text-body text-n-500">현재 1위입니다.</p>
      )}
    </Shell>
  )
}

/**
 * 카드 껍데기.
 *
 * ## 🔴 이 화면의 **라임 면은 여기 하나**다
 *
 * 디자인 시스템이 *라임 면적 5~8% · 화면당 라임 면 1개* 로 못박았다. 그 한 장을 **"나"** 에
 * 쓴다 — 1등은 위치·왕관·단 높이·가장 큰 숫자로 네 번 말하지만, 100행 중 내 자리는 다른
 * 단서가 없다. 제 순위를 모르니 위치로도 못 찾는다.
 *
 * 전에는 순위에 든 상태에서만 테두리를 `border-lime-d1` 로 바꿨다. 두 가지가 틀렸다.
 *
 * 1. `lime-d1` 은 흰 바탕에서 대비 **1.49** 라 같은 문서가 *"장식용 구분선으로만 유효"*
 *    라고 적어 둔 값이다. 신호로 쓰기에는 안 보인다
 * 2. 순위에 못 든 상태 — **이 카드가 가장 할 말이 많은 때** — 에는 아무 표시도 없었다
 *
 * 지금은 상태와 무관하게 **작은 라임 알약**이 카드 이름을 달고 선다. 면적이 작아 5~8% 안에
 * 들고, 라임 위 글자는 규칙대로 `navy` 다 (흰 글씨는 1.17 로 안 읽힌다).
 */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    // 제목이 이름을 대신하므로 `aria-label` 을 따로 걸지 않는다 — 걸면 두 번 읽힌다.
    <section
      aria-labelledby="my-standing-heading"
      className="rounded-lg border border-n-100 bg-n-0 px-6 py-5 shadow-raised"
    >
      <h2
        className="mb-3 inline-flex rounded-sm bg-lime px-2.5 py-1 text-body-sm font-medium text-navy"
        id="my-standing-heading"
      >
        내 순위
      </h2>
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

/**
 * 순위 진입까지의 진행. 숫자를 함께 적어 색·길이에만 기대지 않는다.
 *
 * 🔴 막대는 **네이비**다. 라임으로 채우면 카드 안에 라임 면이 둘이 되고(제목 알약과 함께),
 * 무엇보다 이 막대가 뜻하는 것은 "나" 가 아니라 **진행**이다 — 라임을 "나" 한 뜻으로 쓰기로
 * 한 이상 여기 쓰면 그 약속이 흐려진다. 채워진 면은 잉크색이 맡는다.
 */
function Progress({ current, target }: { current: number; target: number }) {
  const ratio = target === 0 ? 1 : Math.min(1, current / target)

  return (
    <div className="w-56">
      <span aria-hidden="true" className="block h-2 rounded-sm bg-n-50">
        <span
          className="block h-2 rounded-sm bg-navy"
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
