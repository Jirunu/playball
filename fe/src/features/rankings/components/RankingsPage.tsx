import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'

import { formatDateTime, kstYear } from '@/app/datetime'
import { useAuth } from '@/features/auth'

import { rankingsAdapter } from '../adapters/rankingsAdapter'
import { makeFormatter } from '../lib/formatMetric'
import { useLiveRankings } from '../lib/useLiveRankings'
import type {
  RankingPeriod,
  RankingRow,
  RankingStats,
  RankingsBoard,
  TeamRankingsBoard,
  UiTabType,
} from '../model/types'
import { MemberDetailDialog } from './MemberDetailDialog'
import { MyStandingCard } from './MyStandingCard'
import { PersonalRankingList } from './PersonalRankingList'
import { Podium } from './Podium'
import { TeamBattleBoard } from './TeamBattleBoard'

/**
 * 개인 지표 탭.
 *
 * 구단은 여기 없다 — **탭 줄부터 나눠 놓는다.** 같은 줄에 두면 "지표 하나 더" 로 읽히는데,
 * 구단 랭킹은 행의 의미(사람 ↔ 팀)와 화면 생김새가 다른 별개의 판이다.
 */
const PERSONAL_TABS: { value: Exclude<UiTabType, 'TEAM'>; label: string }[] = [
  { value: 'HIT_RATE', label: '적중률' },
  { value: 'ROI', label: '수익률' },
  { value: 'NET_PROFIT', label: '순수익' },
  { value: 'STREAK', label: '연속 적중' },
]

const PERIOD_TABS: { value: RankingPeriod; label: ReactNode }[] = [
  { value: 'DAILY', label: '일간' },
  { value: 'WEEKLY', label: '주간' },
  { value: 'SEASON', label: <SeasonLabel /> },
]

/** 처음 받아 오는 인원. 서버 기본값과 같다. */
const DEFAULT_SIZE = 20

/** `더 보기` 한 번에 늘어나는 폭. 서버 상한이 100 이라 그 이상은 받지 못한다. */
const MAX_SIZE = 100

const METRIC_LABELS: Record<UiTabType, string> = {
  HIT_RATE: '적중률',
  ROI: '수익률',
  NET_PROFIT: '순수익',
  STREAK: '연속 적중',
  TEAM: '구단 적중률',
}

export default function RankingsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const { status, user } = useAuth()

  const metric = readTab(searchParams.get('metric'))
  const period = readPeriod(searchParams.get('period'))
  const isTeam = metric === 'TEAM'
  const isStreak = metric === 'STREAK'

  /**
   * 한 번에 받아 올 인원.
   *
   * **페이지 번호가 아니라 크기를 키운다.** 30초마다 갱신되는 화면에서 페이지를 넘기면,
   * 갱신될 때마다 "내가 보던 2페이지" 의 내용이 통째로 바뀐다 — 순위가 움직이는 화면이라
   * 2페이지의 구성원 자체가 달라지기 때문이다. 크기만 키우면 그 문제가 없고 순위 이동
   * 모션도 그대로 이어진다.
   */
  const [size, setSize] = useState(DEFAULT_SIZE)

  const load = useCallback(
    (signal: AbortSignal): Promise<RankingsBoard | TeamRankingsBoard> => {
      if (metric === 'TEAM') return rankingsAdapter.getTeamRankings(period, signal)
      if (metric === 'STREAK') return rankingsAdapter.getStreaks({ size }, signal)
      return rankingsAdapter.getRankings(metric, period, { size }, signal)
    },
    [metric, period, size],
  )

  // 🔴 연속 적중은 기간을 타지 않는다. 열쇠에 기간을 넣으면 기간 탭을 눌러도(감춰져
  // 있지만 URL 로는 올 수 있다) 같은 데이터를 다시 불러오게 된다.
  const tabKey = isStreak ? 'STREAK' : `${metric}|${period}`

  const {
    data,
    view: dataTab,
    error,
    retry,
  } = useLiveRankings({
    key: tabKey,
    /*
      받아 온 데이터에 **어느 조건의 것인지** 딱지를 붙여 되돌려받는다.

      🔴 딱지에 **기간도 싣는다.** 한때 지표만 실었다 — 화면 생김새가 기간으로 갈리는 곳이
      없다는 이유였는데, 시상대가 들고 나는 모션을 갖고 나니 그 모션이 *"판이 갈렸다"* 를
      말하게 됐고, 판은 지표뿐 아니라 **기간으로도 갈린다.** 딱지가 지표만 알면 일간↔주간에
      숫자만 툭 바뀐다.

      딱지가 곧 조회 열쇠라 둘을 같은 문자열로 둔다 — 갈라 두면 한쪽만 고치는 사고가 난다.
    */
    view: tabKey,
    load,
  })

  /*
    누른 회원의 간략 프로필. **행이 들고 있는 값을 그대로 넘긴다** — 상세 조회 API 를 따로
    부르지 않는다. 서버가 순위표 한 행에 이미 16개 필드를 실어 주므로, 여기서 더 물으면
    같은 값을 두 번 받는 셈이고 화면에 로딩 상태가 하나 더 생긴다.
  */
  const [selected, setSelected] = useState<RankingRow | null>(null)

  const setTab = (next: Partial<{ metric: UiTabType; period: RankingPeriod }>) => {
    /*
      🔴 **열려 있던 상세를 닫는다.** 모달은 누른 순간의 행을 복사해 들고 있어서, 탭만
      바뀌면 *적중률 기준으로 뽑힌 사람*의 카드가 수익률 탭 위에 그대로 떠 있게 된다.
      화면과 모달이 다른 조건을 말하는 상태라, 닫는 편이 정직하다.
    */
    setSelected(null)

    setSearchParams(
      (prev) => {
        if (next.metric !== undefined) prev.set('metric', next.metric)
        if (next.period !== undefined) prev.set('period', next.period)
        return prev
      },
      { replace: true },
    )
  }

  /*
    🔴 **본문은 지금 탭이 아니라 `dataTab` — 들고 있는 데이터의 조건 — 으로 그린다.**

    탭을 누른 순간부터 새 응답이 올 때까지는 이전 탭의 데이터가 그대로 화면에 남아 있다
    (비우면 보드가 언마운트돼 높이가 무너지고 스크롤이 튄다). 그 데이터를 **새 탭의 기준**
    으로 그리면 구단 행을 개인 표에 밀어 넣는 꼴이 되므로, 라벨·포맷·분기 전부 데이터가
    들고 온 조건을 따른다. 탭 버튼의 선택 표시만 즉시 `metric` 을 따라가 반응을 남긴다.
  */
  // 딱지가 `지표|기간` 문자열이라 지표만 떼어 쓴다. 검증기를 거치므로 형변환이 필요 없다.
  const shownTab = dataTab ?? tabKey
  const shownMetric = readTab(shownTab.split('|')[0] ?? null)
  const shownIsTeam = shownMetric === 'TEAM'
  const shownIsStreak = shownMetric === 'STREAK'
  const metricLabel = METRIC_LABELS[shownMetric]
  const formatMetric = makeFormatter(shownMetric)

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-h1 text-navy">랭킹</h1>
          <p className="mt-1 text-body text-n-400">
            KBO 예측 성적으로 줄 세웁니다. 경기가 정산될 때마다 순위가 바뀝니다.
          </p>
        </div>
        {data !== null && <LiveBadge asOf={data.asOf} />}
      </header>

      {/*
        🔴 **구단 탭을 멀리 떼어 놓지 않는다.** 처음에는 줄 맞은편 끝에 뒀는데 화면이
        1200px 이라 **눈에 안 들어왔다.** 거리로 "다른 성격" 을 말하려다 존재 자체를 잃는
        셈이었다.

        붙여 두되 **모양으로 가른다** — 개인 지표는 한 덩어리 세그먼트 안의 글자 버튼이고,
        구단은 그 밖에 선 어두운 알약이다. 구분선 하나를 사이에 두어 "같은 줄의 다른 것"
        임을 한 번 더 말한다.

        기간은 **같은 줄 오른쪽 끝**이다. 무엇을 볼지(지표)와 언제 것을 볼지(기간)는 성격이
        다르니 줄을 나눌 수도 있었지만, 그러면 조작 줄이 두 겹이 되고 그 아래 본문이 그만큼
        밀린다. 한 줄에 두되 **양 끝으로 갈라** 역할이 다름을 자리로 말한다.
      */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div
            aria-label="개인 랭킹 지표"
            className="flex flex-wrap items-center gap-1 rounded-md bg-n-50 p-1"
            role="tablist"
          >
            {PERSONAL_TABS.map((tab) => (
              <TabButton
                key={tab.value}
                label={tab.label}
                onClick={() => setTab({ metric: tab.value })}
                selected={metric === tab.value}
                tone="light"
              />
            ))}
          </div>

          <span aria-hidden="true" className="h-8 w-px bg-n-200" />

          <TabButton
            label="구단 대결"
            onClick={() => setTab({ metric: 'TEAM' })}
            selected={isTeam}
            tone="dark"
          />
        </div>

        {/*
          연속 적중은 기간 개념이 없어 기간 버튼을 감춘다. 이때 **자리는 비워 둔다**
          (`invisible`) — 지우면 줄 높이가 흔들려 탭을 옮길 때마다 아래 본문이 들썩인다.
        */}
        <div
          aria-hidden={isStreak}
          aria-label="집계 기간"
          className={`flex flex-wrap items-center gap-2 ${isStreak ? 'invisible' : ''}`}
          role="tablist"
        >
          {PERIOD_TABS.map((tab) => (
            <TabButton
              disabled={isStreak}
              key={tab.value}
              label={tab.label}
              onClick={() => setTab({ period: tab.value })}
              selected={period === tab.value}
              tone="outline"
            />
          ))}
        </div>
      </div>

      {/*
        🔴 `key` 는 **표의 생김새**만 센다 (개인/구단/그 밖). 지표를 옮길 때까지 remount
        시키면 행이 새로 생겨 순위 이동 모션(`useRankMotion`)이 끊긴다. 생김새가 실제로
        바뀌는 전환에서만 다시 자리를 잡는다.
      */}
      <main
        className="board-swap space-y-6"
        key={data === null ? 'PENDING' : shownIsTeam ? 'TEAM' : 'PERSONAL'}
      >
        {error !== null && data === null ? (
          <ErrorPanel message={error.message} onRetry={retry} />
        ) : data === null ? (
          <LoadingPanel />
        ) : shownIsTeam ? (
          <TeamSection board={data as TeamRankingsBoard} />
        ) : (
          <PersonalSection
            board={data as RankingsBoard}
            formatMetric={formatMetric}
            isAuthenticated={status === 'authenticated'}
            isStreak={shownIsStreak}
            metric={shownMetric}
            metricLabel={metricLabel}
            myUserId={user?.userId}
            onSelect={setSelected}
            onShowMore={() => setSize(MAX_SIZE)}
            swapKey={shownTab}
          />
        )}
      </main>

      {selected !== null && <MemberDetailDialog onClose={() => setSelected(null)} row={selected} />}
    </div>
  )
}

function PersonalSection({
  board,
  metric,
  metricLabel,
  formatMetric,
  myUserId,
  isAuthenticated,
  isStreak,
  onSelect,
  onShowMore,
  swapKey,
}: {
  board: RankingsBoard
  metric: UiTabType
  metricLabel: string
  formatMetric: (row: RankingStats) => string
  myUserId?: string
  isAuthenticated: boolean
  isStreak: boolean
  onSelect: (row: RankingRow) => void
  onShowMore: () => void
  /** 지금 그리는 판의 딱지(`지표|기간`). 바뀌면 시상대가 들고 난다 */
  swapKey: string
}) {
  /*
    🔴 **시상대에 넘길 배열은 memo 해야 한다.** `Podium` 이 "내용이 바뀌었는가" 를 배열
    동일성으로 판단하는데, 렌더마다 새로 자르면 늘 바뀐 것이 되어 갱신이 무한히 돈다.
    `board` 는 내용이 실제로 달라질 때만 새 객체가 되므로(`useLiveRankings` 참고) 그것을
    의존성으로 삼는다.
  */
  const top3 = useMemo(() => board.items.slice(0, 3), [board])
  const rest = board.items.slice(3)
  const hasMore = board.items.length < board.totalElements
  const rule = isStreak ? `${board.minSettledBets}연속 이상` : `정산 ${board.minSettledBets}건 이상`

  return (
    <>
      {board.items.length > 0 && (
        <Podium
          formatMetric={formatMetric}
          items={top3}
          metric={metric}
          metricLabel={metricLabel}
          onSelect={onSelect}
          swapKey={swapKey}
        />
      )}

      <MyStandingCard
        formatMetric={formatMetric}
        isAuthenticated={isAuthenticated}
        isStreak={isStreak}
        me={board.me}
        metric={metric}
        metricLabel={metricLabel}
        minSettledBets={board.minSettledBets}
        rankedParticipants={board.summary.rankedParticipants}
      />

      {/*
        🔴 **제목과 목록은 한 몸이다.** 전에는 제목을 먼저 그리고 목록만 `rest.length > 0`
        으로 감쌌다. 그래서 순위권이 1~3명일 때 — 셋 다 시상대가 가져간다 — `전체 순위 3명`
        이라는 제목 아래가 **텅 빈 채로** 남았다. 참여 초기에 쉽게 일어나는 상태다.
      */}
      {board.items.length === 0 ? (
        <>
          <SectionHeading count={0} rule={rule} unit="명" />
          <EmptyPanel
            message={
              board.summary.totalParticipants > 0
                ? `${board.summary.totalParticipants}명이 참여했지만 아직 ${
                    isStreak
                      ? `${board.minSettledBets}연속 적중을 달성한`
                      : `정산 ${board.minSettledBets}건을 채운`
                  } 회원이 없습니다.`
                : '아직 정산이 끝난 참여가 없습니다.'
            }
          />
        </>
      ) : rest.length === 0 ? (
        // 순위권 전원이 시상대에 올라가 있다. 목록을 그릴 것이 없으니 그 사실만 한 줄로 말한다.
        <p className="text-center text-body-sm text-n-400">
          현재 순위에 든 회원은 {board.totalElements}명뿐입니다.
        </p>
      ) : (
        <>
          <SectionHeading count={board.totalElements} rule={rule} unit="명" />
          <PersonalRankingList
            formatMetric={formatMetric}
            metric={metric}
            metricLabel={metricLabel}
            myUserId={myUserId}
            onSelect={onSelect}
            rows={rest}
          />
          {hasMore && (
            <button
              className="w-full rounded-md border border-n-200 bg-n-0 py-3 text-body-sm font-medium text-n-500 outline-none hover:bg-n-25 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              onClick={onShowMore}
              type="button"
            >
              {board.totalElements - board.items.length}명 더 보기
            </button>
          )}
        </>
      )}
    </>
  )
}

/*
  🔴 **`회원 N명 이상` 의 숫자는 여기서 적는다.** 정산 건수 하한은 봉투(`minSettledBets`)로
  오지만 **회원 수 하한은 안 온다** — 서버의 `ranking-board.ts` 에 있는 `MIN_TEAM_MEMBERS` 가
  정본이고, 이 줄은 그 값을 손으로 옮겨 적은 사본이다. 한쪽만 고치면 서버는 1명 구단을
  내보내는데 화면은 "2명 이상 집계" 라고 적는, **조용히 거짓말하는 조합**이 된다.

  봉투에 실어 사본을 없애는 것이 옳지만, 이 값은 유저테스트가 끝나면 되돌릴 값이라
  (S15P21A503-855) DTO·파서·타입을 함께 되감는 위험을 지지 않았다.
*/
function TeamSection({ board }: { board: TeamRankingsBoard }) {
  return (
    <>
      <SectionHeading
        count={board.items.length}
        rule={`회원 1명 이상 · 정산 ${board.minSettledBets}건 이상`}
        unit="개 구단"
      />
      {board.items.length === 0 ? (
        <EmptyPanel message="아직 순위에 들 만큼 참여한 구단이 없습니다." />
      ) : (
        <TeamBattleBoard myTeam={board.myTeam} rows={board.items} />
      )}
    </>
  )
}

function SectionHeading({ count, unit, rule }: { count: number; unit: string; rule: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-h3 text-navy">
        전체 순위{' '}
        <span className="text-body-sm font-normal text-n-400 tabular-nums">
          {count}
          {unit}
        </span>
      </h2>
      <p className="text-body-sm text-n-400">{rule} 집계</p>
    </div>
  )
}

/**
 * 살아 있는 화면이라는 표시.
 *
 * 새로고침 없이 바뀌므로, **지금 보고 있는 것이 언제 기준인지**를 말해 주지 않으면
 * 숫자가 저절로 바뀌는 것이 오히려 불안해 보인다. `asOf` 는 서버 스냅샷 시각이다.
 *
 * ## 🔴 상태에 따라 **모습**이 바뀌지는 않는다
 *
 * 전에는 점 색이 바뀌고 글자가 `불러오는 중…` 으로 통째로 갈렸다. 그런데 갱신은 보통 수십
 * ms 만에 끝난다 — **켜졌다 꺼지는 그 찰나가 곧 깜빡임**이었고, 글자 길이까지 달라 배지
 * 폭이 흔들렸다. 30초마다 한 번씩 이유 없이 눈이 끌렸다.
 *
 * ## 🔴 대신 **경과 시간**을 센다
 *
 * 깜빡임을 걷어내고 나니 배지에 움직이는 것이 하나도 남지 않았고, 그래서 **멈춘 것처럼**
 * 보였다. 절대 시각(`오후 1:27`)으로는 고칠 수 없는 문제다 — 표시 단위가 분이라 갱신이
 * 돌아도 한 글자도 안 변하는 구간이 길다.
 *
 * ## ⚠️ 이 배지는 **`asOf` 의 경과**지 마지막 조회 시각의 경과가 아니다
 *
 * 그래서 서버 스냅샷이 안 바뀌면 자동 갱신이 돌아도 숫자가 안 줄어든다. 한때 서버 캐시
 * 수명(60초)이 폴링 주기(30초)의 두 배라 **두 번에 한 번은 그랬고**, 사용자에게는 *"타이머가
 * 계속 올라가기만 한다"* 로 보였다. 서버 수명을 주기보다 짧게(20초) 내려 고쳤다
 * (S15P21A503-856) — **배지 쪽은 건드리지 않았다.**
 *
 * 🔴 **fetch 시각으로 바꾸지 않는다.** 그러면 무조건 매 주기 `방금` 이 되지만, 데이터가
 * 실제로 얼마나 묵었는지를 **과장한다.** 이 배지가 답하려던 질문이 정확히 그것이다.
 *
 * 경과 시간은 매초 움직인다. "자동 갱신" 이라는 말을 **글자가 아니라 동작으로** 증명하고,
 * 마침 사용자가 알고 싶은 것("지금 보는 게 얼마나 최신인가")에 직접 답한다. 요청이
 * 늘어나지도 않는다 — 브라우저 시계만 본다.
 *
 * 절대 시각은 `title` 로 남긴다. 정확한 기준 시각이 필요한 순간은 드물지만 없으면 안 된다.
 */
const TICK_MS = 1_000

function LiveBadge({ asOf }: { asOf: string }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [])

  const snapshot = Date.parse(asOf)

  /*
    `aria-live` 를 걸지 않는다. 그대로 두면 스크린리더가 **매초 읽어 준다** — 눈에 보이던
    깜빡임을 귀로 옮기는 셈이다. 필요한 사람은 이 줄을 읽으러 오면 된다.
  */
  return (
    <p
      className="flex items-center gap-2 rounded-md border border-n-100 bg-n-0 px-3 py-1.5 text-body-sm text-n-400 shadow-raised"
      title={`${formatDateTime(asOf)} 기준`}
    >
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-success" />
      자동 갱신 ·
      {/*
        🔴 자리를 고정한다. 매초 바뀌는 글자라 `9초 전` → `10초 전` 에서 폭이 늘면 **배지가
        초마다 들썩인다.** 오른쪽 정렬이라 숫자가 제자리에서 굴러간다.
      */}
      <span className="inline-block w-16 text-right tabular-nums">
        {Number.isNaN(snapshot) ? '확인 필요' : formatAgo(now - snapshot)}
      </span>
    </p>
  )
}

/** 경과 시간을 짧게. `방금` · `27초 전` · `3분 전` 꼴이다. */
function formatAgo(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000))
  if (seconds < 5) return '방금'
  if (seconds < 60) return `${seconds}초 전`

  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}분 전`

  return `${Math.floor(minutes / 60)}시간 전`
}

/**
 * 탭 버튼.
 *
 * `tone` 이 **모양까지** 바꾼다 — 색만 다르면 "같은 종류의 버튼 중 하나" 로 읽힌다.
 *
 * | tone | 모양 | 쓰임 |
 * |---|---|---|
 * | `light` | 세그먼트 안의 사각 글자 버튼 | 개인 지표 (한 덩어리) |
 * | `dark` | **어두운 알약 + 대결 표식** | 구단 — 눌리면 화면이 어두운 무대로 바뀐다 |
 * | `outline` | 테두리 사각 | 기간 |
 */
function TabButton({
  label,
  selected,
  onClick,
  tone,
  disabled = false,
}: {
  label: ReactNode
  selected: boolean
  onClick: () => void
  tone: 'light' | 'dark' | 'outline'
  /** 자리는 지키되 누를 수는 없는 상태. 감춰 둔 버튼이 탭 이동으로 잡히지 않게 한다 */
  disabled?: boolean
}) {
  const base =
    'inline-flex items-center gap-1.5 px-4 py-2 text-body-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

  const look =
    tone === 'dark'
      ? // 알약 모양이라 옆의 사각 세그먼트와 실루엣부터 다르다. 선택되면 그 탭이 데려갈
        // 화면(어두운 무대 + 라임)을 버튼이 미리 보여 준다.
        selected
        ? 'rounded-full bg-navy-d2 text-lime shadow-raised'
        : 'rounded-full border-2 border-navy-d2 text-navy-d2 hover:bg-navy-d2 hover:text-lime'
      : tone === 'outline'
        ? selected
          ? 'rounded-md bg-navy text-n-0'
          : 'rounded-md border border-n-200 text-n-500 hover:bg-n-50'
        : selected
          ? 'rounded-md bg-n-0 text-navy shadow-raised'
          : 'rounded-md text-n-400 hover:text-navy'

  return (
    <button
      aria-selected={selected}
      className={`${base} ${look}`}
      disabled={disabled}
      onClick={onClick}
      role="tab"
      type="button"
    >
      {tone === 'dark' && <ClashMark />}
      {label}
    </button>
  )
}

/**
 * 시즌 탭 이름 — `2026 [KBO 엠블럼] KBO 시즌`.
 *
 * 🔴 **`시즌` 을 빼지 않는다.** 옆의 두 버튼(일간·주간)과 같은 질문 — *어느 기간인가* —
 * 에 답해야 하는 자리인데, `2026 KBO` 만으로는 *어느 리그의 어느 해* 까지만 답하고
 * "그러니 시즌 전체" 는 읽는 사람이 한 단계 더 추론해야 한다. 기간 세 짝을
 * 시즌·주간·일간으로 부르기로 했으니 **찾는 단어가 그 자리에 있어야** 한다.
 *
 * `KBO 시즌` 은 한 낱말처럼 붙여 둔다. 사이를 flex gap 으로 벌리면 별개의 표식 두 개로
 * 읽힌다 — 이건 그 대상을 부르는 이름 하나다.
 *
 * 연도는 **KST 기준**으로 매 렌더 계산한다. 상수로 박아 두면 해가 바뀐 뒤에도 지난 시즌을
 * 가리키고, 서버가 세는 시즌(1월 1일부터)과 화면이 어긋난다.
 */
function SeasonLabel() {
  return (
    <>
      <span className="tabular-nums">{kstYear()}</span>
      <KboMark />
      <span>KBO 시즌</span>
    </>
  )
}

/**
 * KBO 엠블럼.
 *
 * 🔴 **`<img>` 가 아니라 마스크다.** 원본은 단색(`#002461`) 한 가지라, 이미지로 붙이면
 * 선택돼 남색 배경이 깔렸을 때 로고가 배경에 묻혀 사라진다. 마스크로 모양만 오려내고
 * 색은 `currentColor` 로 받으면 **버튼 글자색을 그대로 따라간다** — 흰 글자 위에서는
 * 흰 로고가 된다.
 *
 * 가로세로비는 파일의 viewBox(86.07 : 91)를 그대로 따른다. 눌러 담으면 독수리가 찌그러진다.
 *
 * ⚠️ **KBO 엠블럼은 상표다.** 학습용 프로젝트 화면에 쓰는 것이고, 배포 전에는 사용 조건을
 * 확인해야 한다 (구단 엠블럼과 같은 조건 — `features/betting-events/lib/teamLogo.ts`).
 */
const KBO_MARK_HEIGHT = 18

function KboMark() {
  const mask = {
    maskImage: 'url(/logo/kbo-mark.svg)',
    WebkitMaskImage: 'url(/logo/kbo-mark.svg)',
    maskSize: 'contain',
    WebkitMaskSize: 'contain',
    maskRepeat: 'no-repeat',
    WebkitMaskRepeat: 'no-repeat',
    maskPosition: 'center',
    WebkitMaskPosition: 'center',
  } as const

  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 bg-current"
      style={{
        height: KBO_MARK_HEIGHT,
        width: Math.round(KBO_MARK_HEIGHT * (86.07398 / 91)),
        ...mask,
      }}
    />
  )
}

/** 구단 탭의 대결 표식. 마주 보는 두 꺾쇠 — 글자를 읽기 전에 "붙는 판" 이 보인다. */
function ClashMark() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2.5"
      viewBox="0 0 24 24"
    >
      <path d="M4 5l6 7-6 7M20 5l-6 7 6 7" />
    </svg>
  )
}

function LoadingPanel() {
  return (
    <div className="rounded-lg border border-n-100 bg-n-0 p-16 text-center shadow-raised">
      <p className="text-body-sm text-n-400">랭킹을 불러오는 중입니다…</p>
    </div>
  )
}

function EmptyPanel({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-n-100 bg-n-0 p-16 text-center shadow-raised">
      <p className="text-body text-n-400">{message}</p>
    </div>
  )
}

/**
 * 🔴 **오류 번호를 적지 않는다** (S15P21A503-821).
 *
 * `ErrorView.requestId` 는 필드째 없앴다. 그 값은 서버 `code` 가 아니라 예외 필터가
 * 오류마다 새로 발급하는 UUID 라, 사용자가 "아까 그 번호" 를 다시 말할 수도 없고 그 번호를
 * 받아 주는 문의 창구도 없다. 렌더만 지우면 다음 사람이 옆 화면을 복사하며 되살아나서,
 * **타입으로 막아 36곳을 전수 처리**한 결정이다.
 */
function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-lg border border-failed/20 bg-failed-bg p-12 text-center shadow-raised">
      <p className="text-body text-failed">{message}</p>
      <button
        className="mt-4 rounded-md border border-failed bg-n-0 px-4 py-2 text-body-sm font-medium text-failed outline-none hover:bg-failed-bg focus-visible:ring-3 focus-visible:ring-failed focus-visible:ring-offset-2"
        onClick={onRetry}
        type="button"
      >
        다시 시도
      </button>
    </div>
  )
}

/** URL 은 사용자가 고칠 수 있다. 아는 값이 아니면 기본값으로 떨어뜨린다. */
function readTab(raw: string | null): UiTabType {
  if (raw === 'TEAM') return 'TEAM'
  const found = PERSONAL_TABS.find((tab) => tab.value === raw)
  return found?.value ?? 'HIT_RATE'
}

function readPeriod(raw: string | null): RankingPeriod {
  const found = PERIOD_TABS.find((tab) => tab.value === raw)
  return found?.value ?? 'WEEKLY'
}
