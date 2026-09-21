import { getTeamColor, getTeamFullName, getTeamLogo } from '../lib/teamInfo'
import type { RankingRow, RankingStats, UiTabType } from '../model/types'

/**
 * 상위 3인 시상대.
 *
 * ## 배치
 *
 * **2등 – 1등 – 3등** 순으로 놓고 단의 높이를 다르게 준다. 숫자를 읽지 않아도 누가 위인지
 * 형태로 먼저 보이게 하는 배치다.
 *
 * ## 🔴 세 자리의 **속 구조를 똑같이** 만든다
 *
 * 전에는 1등에만 왕관이 붙고 아바타가 크고 숫자가 한 단계 컸다. 그래서 세 자리의 이름·숫자·
 * 라벨이 **전부 다른 높이**에 섰고, 단 높이 차이와 뒤섞여 그냥 어긋난 것처럼 보였다
 * (맞대결에서 한 번 겪은 것과 같은 문제다).
 *
 * 지금은 왕관 자리·아바타 자리·글자 줄을 **고정 높이 칸**으로 잡는다. 1등에 왕관이 없어도
 * 그 칸은 자리를 지키고, 아바타가 작아도 칸 크기는 같다. 그래서 세 덩어리가 완전히 같은
 * 모양이 되고, 눈에 보이는 높이 차이는 **오직 단(壇) 하나**에서만 온다 — 그게 시상대다.
 *
 * ## 색
 *
 * 금·은·동을 쓰지 않는다. 그 색들은 디자인 시스템에 없고, 만들면 화면 하나를 위해 팔레트를
 * 늘리는 일이 된다.
 *
 * 🔴 **라임은 단 하나에만** 쓴다. 전에는 1등 아바타 배경에도 라임을 깔아 화면에 라임 면이
 * 둘이었다 — *화면당 accent 1개* 와 어긋나고, 구단 로고가 라임 위에 얹혀 **라임 바탕 +
 * 구단색 링 + 로고**로 색이 세 겹이 됐다. 아바타는 중립으로 두고 1등은 왕관과 단으로 말한다.
 */
export function Podium({
  items,
  metric,
  formatMetric,
  metricLabel,
}: {
  items: RankingRow[]
  metric: UiTabType
  formatMetric: (row: RankingStats) => string
  metricLabel: string
}) {
  const [first, second, third] = items

  if (first === undefined) return null

  return (
    <section
      aria-label={`상위 ${items.length}명`}
      className="overflow-hidden rounded-lg border border-n-100 bg-n-0 px-6 pt-8 shadow-raised"
    >
      {/*
        🔴 자리를 `flex-1` 로 늘린다. 전에는 `w-52` 고정이라 셋을 합쳐도 624px 이었고,
        1200px 컨테이너 한가운데 **좁은 섬**처럼 떠 있었다. 늘리면 단이 카드 폭을 채워
        계단 하나로 읽힌다 — 시상대의 모양이 그제서야 나온다.
      */}
      <div className="flex items-end gap-2">
        {second !== undefined && (
          <PodiumSeat
            height="h-28"
            metric={metric}
            metricLabel={metricLabel}
            place={2}
            row={second}
            value={formatMetric(second)}
          />
        )}
        <PodiumSeat
          height="h-40"
          metric={metric}
          metricLabel={metricLabel}
          place={1}
          row={first}
          value={formatMetric(first)}
        />
        {third !== undefined && (
          <PodiumSeat
            height="h-20"
            metric={metric}
            metricLabel={metricLabel}
            place={3}
            row={third}
            value={formatMetric(third)}
          />
        )}
      </div>
    </section>
  )
}

/**
 * 시상대 한 자리 — 왕관 · 아바타 · 이름 · 지표 · 단.
 *
 * 모든 칸이 고정 높이다. 값이 비거나 작아도 칸은 자리를 지켜 세 자리가 같은 모양이 된다.
 */
function PodiumSeat({
  row,
  place,
  value,
  metricLabel,
  metric,
  height,
}: {
  row: RankingRow
  place: 1 | 2 | 3
  value: string
  metricLabel: string
  metric: UiTabType
  height: string
}) {
  const isFirst = place === 1

  return (
    <div className="flex min-w-0 flex-1 flex-col items-center">
      {/*
        왕관 칸. 1등이 아니어도 **칸은 남긴다** — 지우면 아래 전부가 28px 씩 올라와
        세 자리의 글자 높이가 어긋난다. 장식이라 스크린리더에서는 감춘다 (순위는 단에
        글자로 있다).
      */}
      <span className="flex h-7 items-center justify-center">{isFirst && <CrownMark />}</span>

      <Avatar isFirst={isFirst} nickname={row.nickname} team={row.supportedTeam} />

      <p className="mt-3 flex h-6 w-full items-center justify-center truncate text-h5 text-navy">
        {row.nickname}
      </p>
      <p className="flex h-6 w-full items-center justify-center truncate text-body-sm text-n-400">
        {row.supportedTeam === null ? '구단 미선택' : getTeamFullName(row.supportedTeam)}
      </p>

      {/*
        숫자 칸. 1등만 한 단계 크지만 **칸 높이는 같다** — 큰 글자가 칸을 밀지 않으므로
        아래 라벨이 세 자리에서 같은 줄에 선다.
      */}
      <p
        className={`mt-1 flex h-10 items-center tabular-nums text-navy ${
          isFirst ? 'text-metric-lg' : 'text-metric-md'
        }`}
      >
        {value}
      </p>
      <p className="flex h-6 items-center text-body-sm text-n-400">{metricLabel}</p>

      {/* 보조 지표 — 지표 탭이 무엇이든 "얼마나 많이 했는가" 는 늘 궁금하다. */}
      <p className="mt-1 flex h-6 items-center text-body-sm tabular-nums text-n-400">
        {metric === 'STREAK'
          ? `최근 ${row.recentForm.length}경기`
          : `${row.hitBets} / ${row.settledBets}건 적중`}
      </p>

      {/*
        단(壇). 1등만 라임으로 채워 시선을 모으고, 높이로 순위를 한 번 더 말한다.
        순위 숫자를 여기 크게 박아 색에만 기대지 않는다.
      */}
      <div
        className={`mt-4 flex ${height} w-full items-start justify-center rounded-t-md pt-3 ${
          isFirst ? 'bg-lime' : 'bg-n-50'
        }`}
      >
        <span className={`text-metric-md tabular-nums ${isFirst ? 'text-lime-tx' : 'text-n-400'}`}>
          {place}
        </span>
      </div>
    </div>
  )
}

/**
 * 아바타 — **사람이 주인공이고 구단은 배지다.**
 *
 * 🔴 전에는 원 안에 구단 로고만 있었다. 그러면 한화 팬 셋이 1·2·3등일 때 **세 자리에
 * 똑같은 로고**가 뜬다 — 개인 랭킹인데 개인이 안 보인다. 닉네임 첫 글자를 원 안에 크게 두고
 * 구단은 어깨에 작은 배지로 붙인다. 응원 구단은 여전히 한눈에 보이면서 자리마다 다른 것이
 * 생긴다.
 *
 * 구단색은 배지 테두리로만 쓴다. 원 전체를 구단색으로 칠하면 붉은 팀끼리 나란히 섰을 때
 * 다시 구분이 안 되고, 그건 이 화면이 이미 한 번 겪은 문제다.
 */
function Avatar({
  nickname,
  team,
  isFirst,
}: {
  nickname: string
  team: string | null
  isFirst: boolean
}) {
  const logo = getTeamLogo(team)
  const teamColor = getTeamColor(team)

  return (
    // 칸 높이는 1등 기준으로 고정한다. 2·3등 아바타가 작아도 아래 글자가 올라오지 않는다.
    <span aria-hidden="true" className="flex h-24 items-center justify-center">
      <span className="relative">
        <span
          className={`flex items-center justify-center rounded-full bg-n-50 text-navy ${
            isFirst ? 'h-24 w-24 text-metric-lg' : 'h-20 w-20 text-metric-md'
          }`}
        >
          {nickname.slice(0, 1)}
        </span>

        {logo !== undefined && (
          <span
            className={`absolute right-0 bottom-0 flex items-center justify-center rounded-full bg-n-0 ${
              isFirst ? 'h-9 w-9' : 'h-8 w-8'
            }`}
            // 테두리를 구단색으로. `ring` 유틸리티는 색이 토큰이어야 해서 인라인으로 준다.
            style={teamColor === undefined ? undefined : { boxShadow: `0 0 0 2px ${teamColor}` }}
          >
            {/*
              🔴 `object-contain` 을 빼면 로고가 눌린다. 10개 구단 중 정사각은 두산 하나뿐
              이고, SSG 는 1.69:1 이라 정사각 칸에 욱여넣으면 41% 찌그러진다.
            */}
            <img alt="" className={`object-contain ${isFirst ? 'h-6 w-6' : 'h-5 w-5'}`} src={logo} />
          </span>
        )}
      </span>
    </span>
  )
}

/** 1등 표식. 아이콘 세트가 미확정이라 인라인 SVG 로 둔다 (styling.md). */
function CrownMark() {
  return (
    <svg aria-hidden="true" className="h-6 w-6 text-lime-d1" fill="currentColor" viewBox="0 0 24 24">
      <path d="M3 8l4.5 3.5L12 5l4.5 6.5L21 8l-1.8 10H4.8L3 8z" />
    </svg>
  )
}
