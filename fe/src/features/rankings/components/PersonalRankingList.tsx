import { formatBalance } from '@/features/auth'

import { getTeamFullName, getTeamLogo } from '../lib/teamInfo'
import { useRankMotion } from '../lib/useRankMotion'
import type { RankingRow, RankingStats, UiTabType } from '../model/types'
import { MemberCard } from './MemberCard'
import { RecentForm } from './RecentForm'

/**
 * 열 너비. **머리글과 행이 같은 상수를 본다** — 한쪽만 고치면 칸이 어긋난다.
 *
 * 마지막 열에 `pr-6`(카드 안쪽 여백)이 따로 붙지 않도록, 줄 전체에 `px-6` 을 주고 열은
 * 너비만 갖는다.
 */
const COLUMN = {
  rank: 'w-12 shrink-0 text-center',
  member: 'min-w-0 flex-1',
  form: 'w-28 shrink-0',
  metric: 'w-28 shrink-0 text-right',
  staked: 'w-28 shrink-0 text-right',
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
  onSelect,
}: {
  rows: RankingRow[]
  metric: UiTabType
  metricLabel: string
  formatMetric: (row: RankingStats) => string
  myUserId?: string
  /** 행을 누르면 그 회원을 넘긴다 — 화면이 간략 프로필을 띄운다 */
  onSelect: (row: RankingRow) => void
}) {
  const bindRow = useRankMotion(rows.map((row) => row.userId))

  /*
    🔴 **순수익은 순수익 탭에서만 보여 준다.**

    전에는 모든 탭에 순수익 열이 붙어 있었다. 적중률을 보러 온 사람에게 순수익을 들이대면
    **지금 무엇으로 줄 세운 것인지가 흐려진다** — 옆 칸 숫자가 더 커 보이면 그게 순위 기준인
    줄 안다. 지표마다 탭이 따로 있는데 다른 지표를 곁들일 이유가 없다.

    순수익 탭에서는 순수익이 곧 주 지표이므로, 그 자리에 대신 **투입**을 둔다. 순수익만으로는
    "크게 걸어서 번 것" 과 "적게 걸고 잘 번 것" 이 구분되지 않아서다.
  */
  const showStaked = metric === 'NET_PROFIT'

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
        {/*
          🔴 **여기가 최근 폼의 설명이다.** 전에는 회원 칸 안에 막대만 있어서, 그게 무엇을
          센 것인지 알 방법이 없었다. 열을 따로 떼고 머리글에 이름을 붙이면 한 번만 말하고
          모든 행이 그 뜻을 갖는다 — 행마다 라벨을 붙이지 않는 것과 같은 이유다.
        */}
        <span className={COLUMN.form}>최근 5경기</span>
        <span className={COLUMN.metric}>{metricLabel}</span>
        {showStaked && <span className={COLUMN.staked}>투입</span>}
        <span className={COLUMN.hits}>적중 / 정산</span>
      </div>

      <ul className="divide-y divide-n-100">
        {rows.map((row) => {
          const isMe = row.userId === myUserId
          const teamLogo = getTeamLogo(row.supportedTeam)
          const teamFullName = getTeamFullName(row.supportedTeam)

          return (
            <li key={row.userId} ref={bindRow(row.userId)} className={isMe ? 'bg-lime-l2' : ''}>
              {/*
                🔴 **행 전체가 버튼이다.** 이름에만 링크를 걸면 표적이 100px 남짓이라 마우스로
                집기 어렵고, 무엇보다 **눌러 볼 수 있다는 것 자체가 안 보인다.** 행을 통째로
                버튼으로 만들면 어디를 눌러도 열리고 hover 가 줄 전체에 걸려 단서가 된다.

                `<li>` 는 FLIP 이 위치를 재는 자리라 그대로 두고, 버튼을 그 안에 편다.
              */}
              <button
                className="flex w-full items-center gap-4 px-6 py-3.5 text-left outline-none hover:bg-n-25 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-inset"
                onClick={() => onSelect(row)}
                type="button"
              >
                <span className="sr-only">{row.nickname} 상세 보기</span>
                <span className={`${COLUMN.rank} text-h4 tabular-nums text-n-400`}>
                  <span className="sr-only">순위 </span>
                  {row.rank}
                </span>

                <span className={`${COLUMN.member} flex items-center gap-3`}>
                  <MemberCard
                    cardImageCid={row.cardImageCid}
                    nickname={row.nickname}
                    size="sm"
                    team={row.supportedTeam}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-h5 text-navy">{row.nickname}</span>
                      {/*
                        🔴 **구단 로고가 여기로 왔다** (S15P21A503-858). 아바타 원은 카드
                        사진이 쓰고, 구단은 이름 옆에서 말한다 — 시상대와 같은 배치다.

                        `object-contain` 을 빼면 로고가 눌린다. 10개 구단 중 정사각은 두산
                        하나뿐이고 SSG 는 1.69:1 이라 정사각 칸에 욱여넣으면 **41% 찌그러진다.**
                        아바타 사진의 `object-cover` 와 **규칙이 다르다** — 사진은 잘라서
                        채우는 것이 맞고 로고는 절대 잘리면 안 된다.
                      */}
                      {teamLogo !== undefined && (
                        <img
                          alt={teamFullName}
                          className="h-4 w-4 shrink-0 object-contain"
                          src={teamLogo}
                          title={teamFullName}
                        />
                      )}
                      {isMe && (
                        <span className="shrink-0 rounded-sm bg-navy px-2 py-0.5 text-body-sm text-n-0">
                          나
                        </span>
                      )}
                    </span>
                    {/*
                      🔴 **원값을 그대로 적지 않는다.** `supportedTeam` 은 `'KIA'` 로도
                      `'KIA 타이거즈'` 로도 저장돼 있어서, 그대로 찍으면 같은 목록 안에서
                      행마다 표기가 갈린다. 시상대·상세 모달이 쓰는 것과 같은 변환을 거친다.
                    */}
                    <span className="block truncate text-body-sm text-n-400">
                      {row.supportedTeam === null ? '구단 미선택' : teamFullName}
                    </span>
                  </span>
                </span>

                <span className={COLUMN.form}>
                  <RecentForm form={row.recentForm} />
                </span>

                <span className={`${COLUMN.metric} text-metric-sm tabular-nums text-navy`}>
                  <span className="sr-only">{metricLabel} </span>
                  {formatMetric(row)}
                </span>

                {showStaked && (
                  <span className={`${COLUMN.staked} text-body tabular-nums text-n-500`}>
                    <span className="sr-only">투입 </span>
                    {formatBalance(row.stakedPoint)}P
                  </span>
                )}

                <span className={`${COLUMN.hits} text-body tabular-nums text-n-500`}>
                  <span className="sr-only">적중 / 정산 </span>
                  {row.hitBets} / {row.settledBets}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
