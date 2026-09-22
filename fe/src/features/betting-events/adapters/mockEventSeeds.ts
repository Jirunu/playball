/**
 * 지난 경기 씨앗 — **목업들이 공유하는 유일한 출처** (S15P21A503-384).
 *
 * 경기 제목을 참가 내역 목업과 수령 목업이 각자 적어 두면, 한쪽만 고쳐지는 날 같은 경기가
 * 화면마다 다른 이름으로 나온다. 실제로 그 일이 있었다 — 참가 내역은 `지난 경기 #38`,
 * 수령 화면도 `지난 경기 #38`, 그런데 이벤트 상세에는 그 경기가 아예 없었다.
 *
 * **번호 하나가 확인할 경우 하나**다. 어느 번호가 무엇을 재현하는지는 쓰는 쪽 표에 있다 —
 * `mockBetsAdapter`(참가 상태·정산 종류)와 `mockClaimsAdapter`(수령 분기).
 *
 * 🔴 **팀 이름은 축약명으로 적는다** (S15P21A503-684). `kbo_games` 의 팀 칸이 스크래퍼가 준
 * 축약명이고, 제목·선택지 라벨·구단 색 조회가 전부 그 값을 그대로 쓴다 (ADR-0013).
 *
 * 전에는 정식명으로 적고 **쓰는 자리마다 깎았다.** 깎는 자리가 흩어져 있어 라벨만 안 깎인
 * 채로 남았고, 그래서 구단색이 목업에서만 칠해졌다 — 실서버에서 안 칠해지는 것을 로컬에서
 * 볼 방법이 없었다.
 */
import { NO_WINNER_OPTION_INDEX } from '@app/shared'

export type MockPastEvent = { id: string; home: string; away: string }

/**
 * 52 부터 42 까지. 번호마다 재현하는 분기가 따로 있다.
 *
 * ⚠️ 표의 열 이름(`home`·`away`)은 **경기의 사실**이지 화면 순서가 아니다. 제목과 선택지는
 * BE 규칙대로 `원정 → 홈` 순서로 만든다 (S15P21A503-590) — `mockEventTitle`·`mockOptionLabel`.
 */
const MOCK_BRANCH_EVENTS: MockPastEvent[] = [
  { id: '52', home: '한화', away: '두산' },
  { id: '51', home: 'LG', away: '삼성' },
  { id: '50', home: 'KT', away: '롯데' },
  { id: '49', home: 'SSG', away: 'NC' },
  { id: '48', home: 'KIA', away: '키움' },
  { id: '47', home: '두산', away: 'KT' },
  { id: '46', home: '삼성', away: 'SSG' },
  { id: '45', home: '롯데', away: 'LG' },
  { id: '44', home: 'NC', away: '한화' },
  { id: '43', home: '키움', away: 'KIA' },
  { id: '42', home: 'LG', away: 'NC' },
]

const KBO_TEAMS = ['LG', '한화', '삼성', 'KIA', '두산', 'SSG', '롯데', 'KT', 'NC', '키움']

/**
 * 41 부터 18 까지 — **분기가 아니라 분량이다** (S15P21A503-511).
 *
 * 위 11경기는 번호 하나가 확인할 경우 하나지만, 이 24경기는 적중률 카드를 눈으로 보려고
 * 채운 것이다. 지난 기록이 16건뿐이면 공이 한 줄을 넘지 못하고 퍼센트도 90% 에 붙어 있어,
 * 여러 줄로 접히는 모습과 중간대 퍼센트를 한 번도 못 본다.
 *
 * 대진은 `(i, 3i+1)` 로 고른다 — 두 값은 10 으로 나눈 나머지가 절대 같아지지 않아
 * 자기 팀끼리 붙는 경기가 나오지 않는다.
 */
const MOCK_FILLER_EVENTS: MockPastEvent[] = Array.from({ length: 24 }, (_, index) => ({
  id: String(41 - index),
  home: KBO_TEAMS[index % KBO_TEAMS.length] ?? 'LG',
  away: KBO_TEAMS[(index * 3 + 1) % KBO_TEAMS.length] ?? 'NC',
}))

/** 52 부터 18 까지. 열 이름이 경기의 사실이고, 화면 순서는 `원정 → 홈` 이다. */
export const MOCK_PAST_EVENTS: MockPastEvent[] = [...MOCK_BRANCH_EVENTS, ...MOCK_FILLER_EVENTS]

/** 취소된 경기. 참가 내역이 이 경기를 취소 환불로 말한다. */
export const MOCK_CANCELLED_EVENT_ID = '52'

/**
 * 무승부로 끝난 경기 (S15P21A503-824).
 *
 * 🔴 **이 씨앗이 없으면 `255` 경로를 로컬에서 한 번도 볼 수 없다.** 서버는 무승부에
 * `null` 이 아니라 예약 번호(`NO_WINNER_OPTION_INDEX`)를 번역 없이 싣는데
 * (`betting-events-page.response.dto.ts`), 목업이 그 값을 한 번도 안 내보내면 화면이
 * `255번 선택지 승리` 같은 것을 그리는지 **실서버에서만** 드러난다. 목업이 서버보다
 * 좁으면 버그를 가린다는 것이 S15P21A503-659 의 교훈이다.
 *
 * 🔴 **`54` 를 고른 이유**는 다른 목업이 이 경기의 정산 결과를 주장하지 않는 **유일한
 * 정산 이벤트**이기 때문이다 — `features/bets` 의 `54` 행은 거절된 베팅(정산 칸 없음)이고
 * 수령 목업은 `54` 를 404 로 둔다. `51`~`18` 을 쓰면 참가 내역이 그 경기에 이미 배정한
 * 적중/미적중과 어긋나고, 새 번호를 만들면 목업 세계가 하나 늘어난다.
 *
 * ⚠️ **`53` 이 아니다.** 참가·수령 목업은 `53` 을 무승부로 쓰지만, 이벤트 목업의 `53` 은
 * `CANCELED` 오탈자 회귀 씨앗이고 사전 정보 목업이 그 번호를 *취소된 경기* 규칙 확인용으로
 * 쓴다. 세 목업의 `53` 을 맞추는 일은 이 파일 밖(다른 feature)까지 건드려야 한다.
 */
export const MOCK_NO_WINNER_EVENT_ID = '54'

/**
 * 그 경기의 승리 선택지 번호. **정산된 경기에만 의미가 있다** (S15P21A503-824).
 *
 * 홀짝으로 가르는 이유는 **원정 승(`0`)과 홈 승(`1`)이 목록에 둘 다 나와야** 하기 때문이다 —
 * 목록 카드는 이긴 쪽에 표시를 붙이므로 한쪽만 있으면 좌·우 배치를 눈으로 확인할 수 없다.
 *
 * ⚠️ **참가 내역·수령 목업은 자기 행에서 승자를 따로 만든다.** 그래서 목업 모드에서는 같은
 * 경기의 적중 여부와 이 값이 어긋날 수 있다. 실서버에서는 둘 다 같은 응답 칸을 보므로
 * 갈라지지 않는다. 맞추려면 그쪽 목업이 이 함수를 읽어야 하는데, 두 파일은 이 티켓의 범위
 * 밖이다.
 */
export function mockWinningOptionIndex(eventId: string): number {
  if (eventId === MOCK_NO_WINNER_EVENT_ID) return NO_WINNER_OPTION_INDEX

  const id = Number(eventId)
  return Number.isInteger(id) && id % 2 === 0 ? 0 : 1
}

/**
 * 진행 중 경기의 목업 풀. **선택지 순서대로** 쓴다 (S15P21A503-419 에서 이리로 옮겼다).
 *
 * 상세의 배당률(`publicBettingEventsAdapter`)과 예상 수령액(`mockBetsAdapter`)이 **같은
 * 풀을 봐야 한다.** 두 곳이 각자 숫자를 들고 있으면 화면에 뜬 배당률로 계산한 값과 견적이
 * 어긋나고, 그건 실서버에서는 일어날 수 없는 모습이다.
 *
 * 번호 하나가 확인할 경우 하나다.
 *
 * | 번호 | 재현하는 것 |
 * |---|---|
 * | `57` | 양쪽에 베팅이 있는 보통 경기 |
 * | `56` | 아무도 걸지 않은 판. 배당률이 센티널(`'0'`)로 오고, 견적은 `9500`(원금 미만)이다 |
 * | `58` | 온체인 경기가 아니다 — 견적을 낼 수 없다(`available: false`) |
 */
const MOCK_EVENT_POOLS: Record<string, [bigint, bigint]> = {
  '57': [20_000n, 10_000n],
  '56': [0n, 0n],
  '58': [8_000n, 4_000n],
}

const DEFAULT_MOCK_POOL: [bigint, bigint] = [5_000n, 5_000n]

/**
 * 온체인에 없는 경기. **견적을 낼 수 없는 경우를 재현한다.**
 *
 * 백엔드의 `available: false` 는 경기 상태 때문이 아니라 *"체인을 읽지 못했거나 온체인
 * 경기가 아닐 때"* 다. 이 번호가 없으면 화면의 산정 불가 분기를 연동 전까지 한 번도
 * 눌러보지 못한다.
 */
export const MOCK_OFFCHAIN_EVENT_ID = '58'

/**
 * 시간이 지나면 풀이 조금씩 움직이는 경기 (S15P21A503-813).
 *
 * 🔴 **폴링이 값 변화를 그리는지 볼 유일한 방법이다.** 목업은 늘 같은 값을 주므로, 10초·30초
 * 마다 다시 불러도 화면이 한 번도 안 움직인다 — *"변경됐을 때만 움직인다"* 가 지켜지는지
 * 안 지켜지는지 구분할 수 없다.
 *
 * **두 건만 흔든다.** 나머지 고정값은 다른 화면(베팅 견적·참가 내역)이 기대는 값이라
 * 움직이면 그쪽 판정이 흔들린다. 고른 둘은 **지금 베팅 중인 경기**라 실제로도 변하는 값이다.
 *
 * | 번호 | 무엇 |
 * |---|---|
 * | `57` | 양쪽에 베팅이 있는 보통 경기. 목록·상세 모두에 뜬다 |
 * | `59` | 관리자가 만든 이벤트(기본 풀). 목록 맨 위의 `HOT` 카드다 |
 *
 * ⚠️ **참여 없음(`56`)은 건드리지 않는다.** `[0n, 0n]` 은 "아직 참여가 없어요" 화면을
 * 재현하려고 둔 값이라, 흔들면 그 분기를 영영 못 본다.
 */
const DRIFTING_EVENT_IDS = new Set(['57', '59'])

/** 값이 바뀌는 주기(ms). 목록 폴링(30초)보다 짧아야 눈에 띈다. */
const DRIFT_PERIOD_MS = 20_000

/** 한 칸이 한 번에 움직이는 폭. 전체 풀 대비 눈에 보일 만큼이되 비율이 뒤집히지는 않는다. */
const DRIFT_STEP = 500n

/** 어느 칸도 이 아래로는 안 내려간다. 0 이 되면 `oneSided` 분기로 빠져 그림이 통째로 바뀐다. */
const DRIFT_FLOOR = 1_000n

/**
 * 그 경기의 선택지별 풀. 모르는 번호는 기본값이다 — 목업에 없는 경기도 화면은 살아야 한다.
 *
 * {@link DRIFTING_EVENT_IDS} 에 든 번호만 시간에 따라 조금씩 움직인다. 같은 20초 구간
 * 안에서는 **몇 번을 불러도 같은 값**이라, 목록과 상세가 서로 다른 숫자를 말하지 않는다.
 */
export function readMockEventPools(eventId: string): [bigint, bigint] {
  const base = MOCK_EVENT_POOLS[eventId] ?? DEFAULT_MOCK_POOL
  if (!DRIFTING_EVENT_IDS.has(eventId)) return base

  // `-5` ~ `+5` 를 오가는 톱니. 번호를 섞어 두 경기가 같은 박자로 움직이지 않게 한다.
  const tick = Math.floor(Date.now() / DRIFT_PERIOD_MS) + Number(eventId)
  const wobble = BigInt(((tick % 11) + 11) % 11) - 5n

  const first = base[0] + wobble * DRIFT_STEP
  const second = base[1] - wobble * DRIFT_STEP

  return [first < DRIFT_FLOOR ? DRIFT_FLOOR : first, second < DRIFT_FLOOR ? DRIFT_FLOOR : second]
}

/** 수수료 5%. 배당률은 수수료를 뺀 풀을 나눈다. */
const NET_POOL_BP = 9_500n
const BASIS_POINT_SCALE = 10_000n

/**
 * 풀에서 배당률과 지분을 뽑는다 (S15P21A503-528).
 *
 * **목록 목업과 상세 목업이 같은 식을 쓴다.** 따로 계산하면 같은 경기가 목록에서 1.9배,
 * 상세에서 다른 값으로 보인다. 실서버에서는 둘 다 서버가 계산한 값을 받으므로 어긋날 수 없고,
 * 목업도 그래야 한다.
 *
 * 식은 백엔드와 같다 — `oddsBp = (전체풀 × 0.95) ÷ 그 선택지 풀`, `poolShareBp = 풀 ÷ 전체풀`.
 */
export function mockOptionOdds(
  eventId: string,
  optionIndex: number,
): { oddsBp: string; poolShareBp: number } {
  const pools = readMockEventPools(eventId)
  const pool = pools[optionIndex] ?? 0n
  const totalPool = pools[0] + pools[1]
  const netPool = (totalPool * NET_POOL_BP) / BASIS_POINT_SCALE

  return {
    // 분모가 0 이면 계산할 수 없다. 백엔드가 정한 센티널('0')을 그대로 쓴다.
    oddsBp: pool === 0n ? '0' : ((netPool * BASIS_POINT_SCALE) / pool).toString(),
    poolShareBp: totalPool === 0n ? 0 : Number((pool * BASIS_POINT_SCALE) / totalPool),
  }
}

/** 그 경기의 전체 풀. 상세 응답의 `totalPool` 자리다. */
export function mockTotalPool(eventId: string): string {
  const pools = readMockEventPools(eventId)
  return (pools[0] + pools[1]).toString()
}

/**
 * 홈 팀의 홈 구장 (S15P21A503-528).
 *
 * 서버에는 이 값이 `game.stadium` 으로 온다. 목업에는 경기 행이 없으므로 홈 팀에서
 * 파생시킨다 — `mockGame` 이 이 표로 `stadium` 을 채운다 (S15P21A503-590).
 *
 * ## 🔴 아홉 값을 실서버 정식명으로 맞췄다 (S15P21A503-645)
 *
 * 구장 필터가 붙으면서 **이 값들이 실서버와 같은 규칙으로 걸리는지**가 중요해졌다. 정본은 AI 의
 * `_STADIUM_ABBR_TO_FULL` 이고, 옛 목업은 거기에 **지역 접두어를 덧붙이고 띄어쓰기를 넣은** 값이었다.
 *
 * 처음에는 `대전`·`부산` 접두어 둘만 떼면 된다고 봤다 — 나머지는 띄어쓰기 차이뿐이고 BE 의
 * **토큰 AND** 가 흡수하니까. **틀렸다.** 붙여 보니 `문학` 이 0건이었다.
 *
 * 토큰 AND 는 *검색어* 쪽을 쪼개지 저장값 쪽을 건드리지 않는다. 그런데 **별칭은 저장값을 통째로
 * 찾는다** — `문학` → `인천SSG랜더스필드` 를 `contains` 로 보는데, 목업 값이
 * `인천 SSG 랜더스필드`(공백 있음)라 안 걸렸다. **경로마다 의존하는 글자가 다르다.**
 *
 * 그래서 *"같은 규칙으로 걸리면 된다"* 를 버리고 **글자를 같게** 뒀다. 목업과 실서버가 갈릴 여지
 * 자체가 없어진다.
 *
 * ⚠️ 카드에 뜨는 글자가 바뀐다 (`대전 한화생명 볼파크` → `한화생명 볼파크`,
 * `잠실 야구장` → `잠실야구장`). **실서버가 그렇게 준다** — `-590` 이후 카드는 `game.stadium` 을
 * 그대로 그린다.
 *
 * ⚠️ **`부산` 은 목업에서도 실서버에서도 0건이다.** 저장값이 `사직야구장` 이고 BE 별칭은
 * `대전`·`문학` 둘뿐이다. `사직` 으로 쳐야 한다 — 한 줄 추가를 BE 에 물어봐야 할 자리다
 * (S15P21A503-645 티켓 §2).
 */
const HOME_VENUES: Record<string, string> = {
  LG: '잠실야구장',
  두산: '잠실야구장',
  한화: '한화생명 볼파크',
  삼성: '대구삼성라이온즈파크',
  KIA: '광주-기아 챔피언스필드',
  SSG: '인천SSG랜더스필드',
  롯데: '사직야구장',
  KT: '수원KT위즈파크',
  NC: '창원NC파크',
  키움: '고척스카이돔',
}

/**
 * 경기장. **홈 팀 이름으로 찾는다** — 목업의 제목은 `원정 vs 홈` 이고 `options[1]` 이
 * 홈이라, 그 라벨에서 팀 이름을 얻는다 (S15P21A503-590).
 */
export function mockVenue(homeTeam: string): string | undefined {
  return HOME_VENUES[homeTeam]
}

/**
 * 참여 인원 (S15P21A503-528).
 *
 * 🔴 **서버에 없어 목업이 만든다.** 아무 숫자나 넣지 않고 **풀에서 뽑는다** — 화면에
 * `전체 10,000 P` 와 `참여 1,792명` 이 같이 뜨면 1인당 5 P 를 건 셈이 되어 서로 모순된다.
 * 1인당 평균 1,000 P 를 걸었다고 보고 나눈다.
 */
/**
 * 댓글 수 (S15P21A503-810). **서버에 없어 목업이 만든다.**
 *
 * 🔴 **댓글 목업(`features/event-comments`)을 건너다보지 않는다.** feature 경계를 넘는
 * 의존이고, 그쪽은 어댑터 인스턴스 안에 댓글을 들고 있어 목록 조회 시점에 꺼낼 방법도
 * 없다. 번호에서 만든다 — `mockParticipantCount` 가 풀에서 뽑는 것과 같은 방식이다.
 *
 * ⚠️ **그래서 카드의 수와 댓글창을 열었을 때의 개수가 목업에서는 안 맞는다** (2026-09-21
 * 확인하고 그대로 두기로 했다). 댓글 목업은 몇 초마다 남의 댓글을 붙이므로 애초에 맞출 수
 * 없다. 실서버에서는 둘 다 `deletedAt IS NULL` 기준이라 갈라지지 않는다.
 *
 * `% 7` 이라 **0 이 나오는 번호가 있다** — `댓글 0개` 가 어떻게 보이는지 볼 자리가 없으면
 * 그 분기를 영영 확인하지 못한다.
 */
export function mockCommentCount(eventId: string): number {
  const id = Number(eventId)
  return Number.isInteger(id) ? Math.abs(id) % 7 : 0
}

export function mockParticipantCount(eventId: string): number {
  const pools = readMockEventPools(eventId)
  const totalPool = pools[0] + pools[1]
  if (totalPool === 0n) return 0

  return Math.max(1, Number(totalPool / 1_000n))
}

const BY_ID = new Map(MOCK_PAST_EVENTS.map((event, index) => [event.id, { event, index }]))

/**
 * 지난 경기의 KST 달력 날짜(`YYYY-MM-DD`). `2026-08-20` 에서 하루씩 거슬러 올라간다.
 *
 * **목록 씨앗과 제목이 같은 값을 봐야 한다** — 제목에 날짜가 들어가기 때문이다. 날짜 칸만
 * 쓰므로 UTC 로 계산해도 표시가 흔들리지 않는다.
 *
 * `20 - index` 로 날짜 칸만 깎지 않는다. 씨앗이 20건을 넘기면 **0 과 음수 날짜**가 나와
 * `2026-08--3` 같은 문자열이 된다. 달을 넘기도록 날짜로 센다.
 */
export function mockPastGameDate(index: number): string {
  return new Date(Date.UTC(2026, 7, 20) - index * 86_400_000).toISOString().slice(0, 10)
}

/**
 * BE 제목 형식 `M/D {원정} vs {홈}` (S15P21A503-590).
 *
 * 🔴 **BE 가 실제로 만드는 문자열이다** — `event-creation.worker.ts:327` 의
 * `${month}/${day} ${game.awayTeam} vs ${game.homeTeam}`. 목업이 다른 형식을 쓰면
 * **목록의 팀 필터가 목업에서만 걸린다** — 그 조건은 `q` 로 `SSG vs` 같은 조각을
 * 보내는 것이라 제목 형식에 그대로 달려 있다.
 *
 * 월·일에 앞자리 0 을 붙이지 않는다. BE 가 `getUTCMonth() + 1` 을 그대로 넣는다.
 */
export function buildMockEventTitle(gameDate: string, away: string, home: string): string {
  const [, month, day] = gameDate.split('-')

  return `${Number(month)}/${Number(day)} ${away} vs ${home}`
}

/**
 * 목록·상세와 같은 제목. 모르는 번호면 `null` 이다 — 부르는 쪽이 자기 씨앗을 쓴다.
 *
 * `mockBettingEventsAdapter.pastEvents` 가 **같은 두 함수**로 만든다 — 갈라지면 같은
 * 경기가 목록과 참가 내역에서 다른 이름으로 나온다.
 */
export function mockEventTitle(eventId: string): string | null {
  const found = BY_ID.get(eventId)
  if (found === undefined) return null

  return buildMockEventTitle(mockPastGameDate(found.index), found.event.away, found.event.home)
}

/*
  조회자가 이미 건 경기의 번호 범위 (S15P21A503-579).

  **`features/bets` 목업이 베팅 기록을 들고 있는 경기와 같은 범위다.** 그쪽은 52~57 을
  직접 적고 51~18 을 `pastBets` 로 만든다 — 합쳐서 18~57 이다.

  범위를 맞추는 이유: 두 목업이 다른 세계를 들면 "목록엔 스티커가 없는데 내 베팅엔 있네"
  가 목업 탓으로 넘어가 **진짜 버그를 덮는다.** 전에 참가 내역이 목록에 없는 번호를 써서
  제목을 누르면 `이벤트를 찾을 수 없습니다` 가 뜨던 일이 있었다.

  ⚠️ **bets 목업의 범위가 바뀌면 여기도 같이 고쳐야 한다.** 그 파일을 import 하지 않는
  이유는 의존 방향이 반대이기 때문이다 — bets 가 이 파일에서 제목·풀을 읽어 간다.

  ⚠️ **로그인 여부를 흉내 내지 못한다.** 실서버는 비로그인이면 `null` 을 주는데 목업
  어댑터는 로그인 상태를 모른다(화면만 `useAuth()` 를 안다). 목업 모드에서는 로그아웃해도
  스티커가 남는다 — 포트에 인증 개념을 넣지 않으려고 감수한 괴리다.
*/
const PLACED_EVENT_ID_MIN = 18
const PLACED_EVENT_ID_MAX = 57

/** 목업 조회자가 이 경기에 이미 걸었는가. 알 수 없는 번호면 `false` 다. */
export function mockBetPlaced(eventId: string): boolean {
  const id = Number(eventId)
  return Number.isInteger(id) && id >= PLACED_EVENT_ID_MIN && id <= PLACED_EVENT_ID_MAX
}

/**
 * 그 경기의 선택지 라벨. **`optionIndex` 는 0 이 원정, 1 이 홈이다** (S15P21A503-590).
 *
 * BE 생성 워커가 `labels = [game.awayTeam, game.homeTeam]` 로 만드는 규칙을 따른다.
 *
 * 🔴 **글자까지 BE 와 같다** (S15P21A503-684). 전에는 `키움 히어로즈 승` 이었다 — 화면이
 * `teamNameOf` 로 `승` 을 떼므로 견디긴 했고, 그때는 *"이 형식에 달린 조건이 없다"* 가
 * 이유였다. **조건이 생겼다.** 구단 색 조회가 이 글자에 달려 있고, 열쇠는 축약명이다
 * (`lib/teamColor.ts`, ADR-0013). 목업만 정식명이면 **실서버에서만 색이 빠지는 것을
 * 로컬에서 영영 못 본다** — 646 이 실제로 그렇게 통과했다.
 */
export function mockOptionLabel(eventId: string, optionIndex: number): string | null {
  const found = BY_ID.get(eventId)
  if (found === undefined) return null
  return optionIndex === 0 ? found.event.away : found.event.home
}
