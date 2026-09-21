import { formatBalance } from '@/features/auth'

import { formatSignedPoint } from '../lib/formatMetric'
import { getTeamColor, getTeamLogo } from '../lib/teamInfo'
import { useRankMotion } from '../lib/useRankMotion'
import type { RankingRow, RankingStats, UiTabType } from '../model/types'

/**
 * 열 너비. **머리글과 행이 같은 상수를 본다** — 한쪽만 고치면 칸이 어긋난다.
 *
 * 마지막 열에 `pr-6`(카드 안쪽 여백)이 따로 붙지 않도록, 줄 전체에 `px-6` 을 주고 열은
 * 너비만 갖는다.
 */
const COLUMN = {
  rank: 'w-12 shrink-0 text-center',
  member: 'min-w-0 flex-1',
  metric: 'w-28 shrink-0 text-right',
  profit: 'w-28 shrink-0 text-right',
  hits: 'w-24 shrink-0 text-right',
} as const

/**
 * 시상대 아래의 순위 목록.
 *
 * ## 🔴 라벨을 행마다 반복하지 않는다
 *
 * 전에는 값 아래마다 `적중률`·`순수익`·`적중/정산` 이 붙어 있었다. 20행이면 **라벨만 60개**
 * 이고 `더 보기`로 100행이 되면 300개다. 값보다 라벨이 더 많이 보이는 화면이었다.
 *
 * 머리글 한 줄로 옮겼다. 원래 근거였던 *"지표가 바뀌면 열 제목이 흔들린다"* 는 약하다 —
 * 탭을 눌렀을 때 제목이 바뀌는 것은 흔들림이 아니라 **바뀐 것을 알려 주는 일**이다.
 *
 * 대신 값마다 `sr-only` 라벨을 남긴다. 머리글과 값을 잇는 것은 `<table>` 의 일인데 여기는
 * 목록이라(행이 FLIP 으로 움직인다) 그 연결이 없다 — 스크린리더에서 숫자만 줄줄이 읽히지
 * 않게 각 값이 제 이름을 갖고 있게 한다.
 *
 * ## 머리글을 `sticky` 로 붙이지 않는 이유
 *
 * 화면 위에 이미 `sticky` 인 앱 헤더가 있어 `top` 을 그 높이만큼 내려야 하는데, **그 높이가
 * 상수가 아니다** — 로그인하면 자산 띠가 한 줄 더 붙고 좁은 폭에서는 줄바꿈도 한다. 손으로
 * 맞춘 오프셋은 로그아웃 상태에서 바로 어긋난다. 공유 토큰을 만들면 붙일 수 있다.
 */
export function PersonalRankingList({
  rows,
  metric,
  metricLabel,
  formatMetric,
  myUserId,
}: {
  rows: RankingRow[]
  metric: UiTabType
  metricLabel: string
  formatMetric: (row: RankingStats) => string
  myUserId?: string
}) {
  const bindRow = useRankMotion(rows.map((row) => row.userId))

  // 순수익 탭에서는 순수익이 주 지표라, 곁들이는 값을 투입으로 바꾼다.
  const profitLabel = metric === 'NET_PROFIT' ? '투입' : '순수익'

  return (
    <div className="overflow-hidden rounded-lg border border-n-100 bg-n-0 shadow-raised">
      {/*
        머리글. `aria-hidden` 이다 — 값마다 `sr-only` 이름이 붙어 있어 여기까지 읽으면
        스크린리더에서 제목이 두 번 들린다.
      */}
      <div
        aria-hidden="true"
        className="flex items-center gap-4 border-b border-n-100 bg-n-25 px-6 py-2.5 text-body-sm text-n-400"
      >
        <span className={COLUMN.rank}>순위</span>
        <span className={COLUMN.member}>회원</span>
        <span className={COLUMN.metric}>{metricLabel}</span>
        <span className={COLUMN.profit}>{profitLabel}</span>
        <span className={COLUMN.hits}>적중 / 정산</span>
      </div>

      <ul className="divide-y divide-n-100">
        {rows.map((row) => {
          const isMe = row.userId === myUserId

          return (
            <li
              key={row.userId}
              ref={bindRow(row.userId)}
              className={`flex items-center gap-4 px-6 py-3.5 ${isMe ? 'bg-lime-l2' : ''}`}
            >
              <span className={`${COLUMN.rank} text-h4 tabular-nums text-n-400`}>
                <span className="sr-only">순위 </span>
                {row.rank}
              </span>

              <span className={`${COLUMN.member} flex items-center gap-3`}>
                <Avatar nickname={row.nickname} team={row.supportedTeam} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-h5 text-navy">{row.nickname}</span>
                    {isMe && (
                      <span className="shrink-0 rounded-sm bg-navy px-2 py-0.5 text-body-sm text-n-0">
                        나
                      </span>
                    )}
                  </span>
                  <RecentForm form={row.recentForm} />
                </span>
              </span>

              <span className={`${COLUMN.metric} text-metric-sm tabular-nums text-navy`}>
                <span className="sr-only">{metricLabel} </span>
                {formatMetric(row)}
              </span>

              <span className={`${COLUMN.profit} text-body tabular-nums text-n-500`}>
                <span className="sr-only">{profitLabel} </span>
                {metric === 'NET_PROFIT'
                  ? `${formatBalance(row.stakedPoint)}P`
                  : formatSignedPoint(row.netProfitPoint)}
              </span>

              <span className={`${COLUMN.hits} text-body tabular-nums text-n-500`}>
                <span className="sr-only">적중 / 정산 </span>
                {row.hitBets} / {row.settledBets}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/**
 * 행 아바타 — 시상대와 같은 말을 한다. **닉네임 첫 글자가 사람이고 구단은 테두리다.**
 *
 * 시상대처럼 배지를 달기에는 40px 이 너무 작아, 여기서는 테두리 색만으로 구단을 말한다.
 * 로고는 원 안에 둔다.
 */
function Avatar({ nickname, team }: { nickname: string; team: string | null }) {
  const logo = getTeamLogo(team)
  const teamColor = getTeamColor(team)

  return (
    <span
      aria-hidden="true"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-n-50"
      style={teamColor === undefined ? undefined : { boxShadow: `0 0 0 2px ${teamColor}` }}
    >
      {/*
        🔴 아래 `object-contain` 을 빼면 로고가 눌린다. 10개 구단 중 정사각은 두산 하나뿐
        이고, SSG 는 1.69:1 이라 정사각 칸에 욱여넣으면 **41% 찌그러진다.**
      */}
      {logo === undefined ? (
        <span className="text-body-sm text-n-400">{nickname.slice(0, 1)}</span>
      ) : (
        <img alt="" className="h-6 w-6 object-contain" src={logo} />
      )}
    </span>
  )
}

/**
 * 최근 폼.
 *
 * 🔴 **색만으로 전달하지 않는다.** 점은 장식으로 감추고 같은 내용을 글자로 한 번 더 둔다 —
 * `title` 은 마우스를 올려야 보이고 스크린리더가 읽는다는 보장도 없다.
 */
function RecentForm({ form }: { form: ('HIT' | 'MISS')[] }) {
  if (form.length === 0) return <span className="text-body-sm text-n-300">최근 기록 없음</span>

  const hits = form.filter((result) => result === 'HIT').length

  return (
    <span className="mt-1 flex items-center gap-1">
      <span aria-hidden="true" className="flex items-center gap-1">
        {form.map((result, index) => (
          <span
            key={index}
            className={`h-1.5 w-4 rounded-sm ${result === 'HIT' ? 'bg-success' : 'bg-n-200'}`}
          />
        ))}
      </span>
      <span className="sr-only">
        최근 {form.length}경기 {hits}적중 {form.length - hits}미적중
      </span>
    </span>
  )
}
