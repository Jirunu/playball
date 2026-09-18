import { apiRequest } from '@/app/api/client'
import type {
  GameRelay,
  RelayBases,
  RelayBatterStats,
  RelayGameStatus,
  RelayInningLine,
  RelayInningPlay,
  RelayLineups,
  RelayLineupSlot,
  RelayPitch,
  RelayPitcherStats,
  RelayRheb,
  RelayWinner,
} from '@/features/game-info/model/relayTypes'

const BETTING_EVENTS = '/api/v1/betting-events'

/* ── 응답 검증 ── */
// 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
//
// 🔴 **응답에 있지만 여기서 읽지 않는 필드가 20개가 넘는다.** 의도한 것이다 —
// `model/relayTypes.ts` 가 왜 줄였는지 적어 두었고, 그중 `winRate` 는 **읽지 않는 것 자체가
// 요구사항**이다.

const STATUSES: readonly RelayGameStatus[] = [
  'READY',
  'BEFORE',
  'STARTED',
  'RESULT',
  'CANCEL',
  'SUSPENDED',
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)
  }
  return value
}

/**
 * 문자열이거나 `null` 인 칸.
 *
 * 🔴 **`null` 을 문구로 바꾸지 않는다.** 사전 정보 파서와 같은 규칙이다 — 여기서 채워 넣으면
 * 화면이 "값이 없다" 를 알 방법이 사라진다.
 */
function nullableString(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value
  throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)
}

/** 점수·카운트는 전부 number 다. 이벤트의 금액·id 와 달리 체인 값이 아니라 범위 문제가 없다. */
function requiredNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)
  }
  return value
}

function requiredBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)
  }
  return value
}

function stringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)
  }
  return value.map((item, index) => requiredString(item, `${field}[${index}]`))
}

/**
 * 경기 상태.
 *
 * **모르는 값을 통과시키지 않는다.** 이 값 하나가 폴링 주기를 정하므로(`lib/relayPolling.ts`),
 * 오타나 새 상태가 그대로 흘러들면 *"끝난 경기를 3초마다 부르는"* 쪽으로 조용히 떨어진다.
 */
function parseStatus(value: unknown): RelayGameStatus {
  const status = STATUSES.find((candidate) => candidate === value)
  if (status === undefined) {
    throw new TypeError('중계 정보의 status 형식이 올바르지 않습니다.')
  }
  return status
}

function parseTopBottom(value: unknown, field: string): 'top' | 'bottom' {
  if (value !== 'top' && value !== 'bottom') {
    throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)
  }
  return value
}

function parseBases(value: unknown): RelayBases {
  if (!isRecord(value)) throw new TypeError('중계 정보의 bases 형식이 올바르지 않습니다.')

  return {
    first: requiredBoolean(value.first, 'bases.first'),
    second: requiredBoolean(value.second, 'bases.second'),
    third: requiredBoolean(value.third, 'bases.third'),
  }
}

function parseInningLine(value: unknown): RelayInningLine {
  if (!isRecord(value)) throw new TypeError('중계 정보의 inningLine 형식이 올바르지 않습니다.')

  return {
    home: stringArray(value.home, 'inningLine.home'),
    away: stringArray(value.away, 'inningLine.away'),
  }
}

/* ── S15P21A503-774 에서 올린 필드들 ── */

/** 숫자이거나 `null` 인 칸. `speedKmh` · 투구 좌표처럼 자주 비는 값에 쓴다. */
function nullableNumber(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)
}

function array<T>(
  value: unknown,
  field: string,
  parseItem: (item: unknown, itemField: string) => T,
): T[] {
  if (!Array.isArray(value)) throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)
  return value.map((item, index) => parseItem(item, `${field}[${index}]`))
}

function parseBatterStats(value: unknown, field: string): RelayBatterStats | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value)) throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    name: requiredString(value.name, `${field}.name`),
    pcode: requiredString(value.pcode, `${field}.pcode`),
    // ".312" 그대로 둔다 — 앞의 0 을 되살리는 것도 우리가 정한 표기가 된다.
    seasonAvg: nullableString(value.seasonAvg, `${field}.seasonAvg`),
    todayLine: nullableString(value.todayLine, `${field}.todayLine`),
  }
}

function parsePitcherStats(value: unknown, field: string): RelayPitcherStats | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value)) throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    name: requiredString(value.name, `${field}.name`),
    pcode: requiredString(value.pcode, `${field}.pcode`),
    seasonEra: nullableString(value.seasonEra, `${field}.seasonEra`),
    todayLine: nullableString(value.todayLine, `${field}.todayLine`),
  }
}

function parseInningPlay(value: unknown, field: string): RelayInningPlay {
  if (!isRecord(value)) throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    inning: requiredNumber(value.inning, `${field}.inning`),
    topBottom: parseTopBottom(value.topBottom, `${field}.topBottom`),
    texts: stringArray(value.texts, `${field}.texts`),
  }
}

function parsePitch(value: unknown, field: string): RelayPitch {
  if (!isRecord(value)) throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    num: requiredNumber(value.num, `${field}.num`),
    result: requiredString(value.result, `${field}.result`),
    resultText: requiredString(value.resultText, `${field}.resultText`),
    stuff: nullableString(value.stuff, `${field}.stuff`),
    speedKmh: nullableNumber(value.speedKmh, `${field}.speedKmh`),
    // PTS 가 없는 구장이 있어 자주 null 이다. 여기서 0 으로 채우면 존 한가운데에 찍힌다.
    x: nullableNumber(value.x, `${field}.x`),
    z: nullableNumber(value.z, `${field}.z`),
    // 존 경계는 PTS 가 없어도 기본값이 들어와 필수다.
    topSz: requiredNumber(value.topSz, `${field}.topSz`),
    bottomSz: requiredNumber(value.bottomSz, `${field}.bottomSz`),
    stance: nullableString(value.stance, `${field}.stance`),
  }
}

function parseLineupSlot(value: unknown, field: string): RelayLineupSlot {
  if (!isRecord(value)) throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    batOrder: requiredNumber(value.batOrder, `${field}.batOrder`),
    pos: requiredString(value.pos, `${field}.pos`),
    name: requiredString(value.name, `${field}.name`),
    pcode: requiredString(value.pcode, `${field}.pcode`),
    // 타석에 서기 전 null 이다. 0 으로 채우지 않는다.
    todayAvg: nullableString(value.todayAvg, `${field}.todayAvg`),
    hitAb: nullableString(value.hitAb, `${field}.hitAb`),
  }
}

function parseLineups(value: unknown, field: string): RelayLineups | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value)) throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    home: array(value.home, `${field}.home`, parseLineupSlot),
    away: array(value.away, `${field}.away`, parseLineupSlot),
  }
}

function parseRheb(value: unknown, field: string): RelayRheb | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value)) throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    r: requiredNumber(value.r, `${field}.r`),
    h: requiredNumber(value.h, `${field}.h`),
    e: requiredNumber(value.e, `${field}.e`),
    b: requiredNumber(value.b, `${field}.b`),
  }
}

const WINNERS: readonly RelayWinner[] = ['HOME', 'AWAY', 'DRAW']

/** 승패. **모르는 값은 통과시키지 않는다** — 화면이 이긴 쪽을 표시하는 근거다. */
function parseWinner(value: unknown, field: string): RelayWinner | null {
  if (value === null || value === undefined) return null
  const winner = WINNERS.find((candidate) => candidate === value)
  if (winner === undefined) throw new TypeError(`중계 정보의 ${field} 형식이 올바르지 않습니다.`)
  return winner
}

export function parseGameRelay(value: unknown): GameRelay {
  if (!isRecord(value)) throw new TypeError('중계 정보 응답 형식이 올바르지 않습니다.')

  return {
    status: parseStatus(value.status),
    fetchedAt: requiredString(value.fetchedAt, 'fetchedAt'),
    awayTeamName: requiredString(value.awayTeamName, 'awayTeamName'),
    homeTeamName: requiredString(value.homeTeamName, 'homeTeamName'),
    awayScore: requiredNumber(value.awayScore, 'awayScore'),
    homeScore: requiredNumber(value.homeScore, 'homeScore'),
    inning: requiredNumber(value.inning, 'inning'),
    topBottom: parseTopBottom(value.topBottom, 'topBottom'),
    ball: requiredNumber(value.ball, 'ball'),
    strike: requiredNumber(value.strike, 'strike'),
    out: requiredNumber(value.out, 'out'),
    bases: parseBases(value.bases),
    inningLine: parseInningLine(value.inningLine),
    recentPlays: stringArray(value.recentPlays, 'recentPlays'),
    stadium: nullableString(value.stadium, 'stadium'),
    weather: nullableString(value.weather, 'weather'),
    broadChannel: nullableString(value.broadChannel, 'broadChannel'),
    // 아래는 S15P21A503-774. winRate 는 여전히 읽지 않는다 — 읽지 않는 것이 요구사항이다.
    batterStats: parseBatterStats(value.batterStats, 'batterStats'),
    pitcherStats: parsePitcherStats(value.pitcherStats, 'pitcherStats'),
    currentBatterPcode: nullableString(value.currentBatterPcode, 'currentBatterPcode'),
    inningPlays: array(value.inningPlays, 'inningPlays', parseInningPlay),
    currentAtBatPitches: array(value.currentAtBatPitches, 'currentAtBatPitches', parsePitch),
    lineups: parseLineups(value.lineups, 'lineups'),
    homeRheb: parseRheb(value.homeRheb, 'homeRheb'),
    awayRheb: parseRheb(value.awayRheb, 'awayRheb'),
    homeStarter: nullableString(value.homeStarter, 'homeStarter'),
    awayStarter: nullableString(value.awayStarter, 'awayStarter'),
    winPitcher: nullableString(value.winPitcher, 'winPitcher'),
    losePitcher: nullableString(value.losePitcher, 'losePitcher'),
    winner: parseWinner(value.winner, 'winner'),
  }
}

/* ── 호출 ── */

/**
 * 실시간 중계. **조회라서 `AbortSignal` 을 받는다.**
 *
 * 🔴 **로그인한 방문자에게만 부른다.** 상세 화면 자체는 공개지만 이 경로만 인증이다 —
 * 3초 폴링이라 남용 표면이 가장 크고 지금 레이트리밋 수단이 없다(컨트롤러 주석).
 *
 * 비로그인으로 부르면 401 이 `notifyUnauthorized()` 로 가서 **멀쩡한 방문자의 세션이
 * 내려간다**(`client.ts`). 호출 조건은 `components/LiveRelayPanel.tsx` 가 지킨다.
 *
 * 🔴 **`anonymousFallback` 을 켜지 않는다** (기본값 꺼짐 그대로). 그 옵션은 *"비로그인으로도
 * 볼 수 있는 조회"* 를 위한 것인데 이 경로는 아니다 — 토큰을 떼고 다시 물어도 401 이라
 * 헛요청만 한 번 더 나간다.
 */
export async function fetchGameRelay(eventId: string, signal?: AbortSignal): Promise<GameRelay> {
  const response = await apiRequest<unknown>(
    `${BETTING_EVENTS}/${encodeURIComponent(eventId)}/relay`,
    { signal },
  )
  return parseGameRelay(response)
}
