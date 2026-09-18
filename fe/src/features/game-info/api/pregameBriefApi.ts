import { apiRequest } from '@/app/api/client'
import type {
  PregameBrief,
  PregameKeyPlayer,
  PregameLineupEntry,
  PregamePitchKind,
  PregamePitcherRecord,
  PregameStarterAnalysis,
  PregameTeamBrief,
  PregameTeamRecord,
} from '@/features/game-info/model/types'

const BETTING_EVENTS = '/api/v1/betting-events'

/* ── 응답 검증 ── */
// 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * 문자열이거나 `null` 인 칸.
 *
 * 🔴 **`null` 을 문구로 바꾸지 않는다.** "정보 없음" 이라고 쓸지 "-" 로 둘지는 화면이 정할
 * 문구지 API 계층이 정할 것이 아니다 (S15P21A503-522 가 BE 에서 내린 것과 같은 판단).
 * 여기서 채워 넣으면 화면이 "값이 없다" 를 알 방법이 사라진다.
 */
function nullableString(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value
  throw new TypeError(`사전 정보의 ${field} 형식이 올바르지 않습니다.`)
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`사전 정보의 ${field} 형식이 올바르지 않습니다.`)
  }
  return value
}

/**
 * 숫자이거나 `null` 인 칸 (S15P21A503-773).
 *
 * WAR·평균자책점·팀타율처럼 **AI 가 JSON number 로 주는** 값에만 쓴다. 순위·승률 같은 문자열
 * 칸에는 쓰지 않는다 — 그쪽은 표기를 그대로 흘려야 한다.
 *
 * 🔴 `NaN`·`Infinity` 를 거른다. JSON 에는 못 실리지만 목업이 계산식으로 만들면 들어올 수
 * 있고, 그대로 화면에 가면 `"NaN"` 이 값인 척 뜬다.
 */
function nullableNumber(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  throw new TypeError(`사전 정보의 ${field} 형식이 올바르지 않습니다.`)
}

/**
 * 배열이거나 `null` 인 칸.
 *
 * 🔴 **빈 배열을 `null` 로 바꾸지 않는다.** `starterAnalysis.pitches` 에서 둘의 뜻이 다르고
 * (`[]` = 구종만 없음 / 바깥 `null` = 선발 정보 자체가 없음), 여기서 합치면 화면이 그 둘을
 * 구분할 근거를 잃는다.
 */
function nullableArray<T>(
  value: unknown,
  field: string,
  parseItem: (item: unknown, itemField: string) => T,
): T[] | null {
  if (value === null || value === undefined) return null
  if (!Array.isArray(value)) throw new TypeError(`사전 정보의 ${field} 형식이 올바르지 않습니다.`)
  return value.map((item, index) => parseItem(item, `${field}[${index}]`))
}

function parseLineupEntry(value: unknown, field: string): PregameLineupEntry {
  if (!isRecord(value)) throw new TypeError(`사전 정보의 ${field} 형식이 올바르지 않습니다.`)

  const order = nullableNumber(value.order, `${field}.order`)
  if (order === null) throw new TypeError(`사전 정보의 ${field}.order 형식이 올바르지 않습니다.`)

  return {
    order,
    position: requiredString(value.position, `${field}.position`),
    player: requiredString(value.player, `${field}.player`),
    war: nullableNumber(value.war, `${field}.war`),
  }
}

function parseKeyPlayer(value: unknown, field: string): PregameKeyPlayer {
  if (!isRecord(value)) throw new TypeError(`사전 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    // 모르는 범주가 와도 거르지 않는다 — 화면이 원문을 라벨로 쓴다.
    category: requiredString(value.category, `${field}.category`),
    rank: requiredString(value.rank, `${field}.rank`),
    player: requiredString(value.player, `${field}.player`),
    value: nullableString(value.value, `${field}.value`),
    detail: nullableString(value.detail, `${field}.detail`),
  }
}

function parseTeamRecord(value: unknown, field: string): PregameTeamRecord | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value)) throw new TypeError(`사전 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    era: nullableNumber(value.era, `${field}.era`),
    avg: nullableNumber(value.avg, `${field}.avg`),
    avgRunsScored: nullableNumber(value.avgRunsScored, `${field}.avgRunsScored`),
    avgRunsAllowed: nullableNumber(value.avgRunsAllowed, `${field}.avgRunsAllowed`),
  }
}

function parsePitcherRecord(value: unknown, field: string): PregamePitcherRecord {
  if (!isRecord(value)) throw new TypeError(`사전 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    player: nullableString(value.player, `${field}.player`),
    style: nullableString(value.style, `${field}.style`),
    // 한 문자열 그대로 둔다. BE 가 안 쪼갠 것을 여기서 쪼개지 않는다.
    record: nullableString(value.record, `${field}.record`),
    era: nullableNumber(value.era, `${field}.era`),
    war: nullableNumber(value.war, `${field}.war`),
    games: nullableNumber(value.games, `${field}.games`),
    avgInnings: nullableNumber(value.avgInnings, `${field}.avgInnings`),
    qs: nullableNumber(value.qs, `${field}.qs`),
    whip: nullableNumber(value.whip, `${field}.whip`),
  }
}

function parsePitchKind(value: unknown, field: string): PregamePitchKind {
  if (!isRecord(value)) throw new TypeError(`사전 정보의 ${field} 형식이 올바르지 않습니다.`)

  return {
    type: requiredString(value.type, `${field}.type`),
    // 단위가 붙은 문자열이다. 숫자를 뜯어내지 않는다.
    usageRate: requiredString(value.usageRate, `${field}.usageRate`),
    avgSpeed: requiredString(value.avgSpeed, `${field}.avgSpeed`),
  }
}

function parseStarterAnalysis(value: unknown, field: string): PregameStarterAnalysis | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value)) throw new TypeError(`사전 정보의 ${field} 형식이 올바르지 않습니다.`)

  const pitches = nullableArray(value.pitches, `${field}.pitches`, parsePitchKind)

  return {
    pitcher: parsePitcherRecord(value.pitcher, `${field}.pitcher`),
    // 칸 자체가 없으면 빈 배열로 본다 — 바깥이 살아 있으므로 "선발 정보 없음" 은 아니다.
    pitches: pitches ?? [],
  }
}

function parseTeamBrief(value: unknown, side: string): PregameTeamBrief {
  if (!isRecord(value)) throw new TypeError(`사전 정보의 ${side} 형식이 올바르지 않습니다.`)

  return {
    team: requiredString(value.team, `${side}.team`),
    rank: nullableString(value.rank, `${side}.rank`),
    wins: nullableString(value.wins, `${side}.wins`),
    losses: nullableString(value.losses, `${side}.losses`),
    draws: nullableString(value.draws, `${side}.draws`),
    winRate: nullableString(value.winRate, `${side}.winRate`),
    gamesBehind: nullableString(value.gamesBehind, `${side}.gamesBehind`),
    // 이 칸만 필수다 — 없으면 "관련 뉴스 없음" 문자열이 온다 (계약서 §2-1).
    newsSummary: requiredString(value.newsSummary, `${side}.newsSummary`),
    recentForm: nullableString(value.recentForm, `${side}.recentForm`),
    headToHead: nullableString(value.headToHead, `${side}.headToHead`),
    // 아래 넷은 S15P21A503-773. keyPlayers 를 뺀 셋은 서로 독립으로 null 이다.
    recentLineup: nullableArray(value.recentLineup, `${side}.recentLineup`, parseLineupEntry),
    keyPlayers: nullableArray(value.keyPlayers, `${side}.keyPlayers`, parseKeyPlayer),
    teamRecord: parseTeamRecord(value.teamRecord, `${side}.teamRecord`),
    starterAnalysis: parseStarterAnalysis(value.starterAnalysis, `${side}.starterAnalysis`),
  }
}

export function parsePregameBrief(value: unknown): PregameBrief {
  if (!isRecord(value)) throw new TypeError('사전 정보 응답 형식이 올바르지 않습니다.')

  return {
    gameId: requiredString(value.gameId, 'gameId'),
    generatedAt: requiredString(value.generatedAt, 'generatedAt'),
    away: parseTeamBrief(value.away, 'away'),
    home: parseTeamBrief(value.home, 'home'),
  }
}

/* ── 호출 ── */

/** 조회라서 `AbortSignal` 을 받는다. */
export async function fetchPregameBrief(
  eventId: string,
  signal?: AbortSignal,
): Promise<PregameBrief> {
  const response = await apiRequest<unknown>(
    `${BETTING_EVENTS}/${encodeURIComponent(eventId)}/pregame-brief`,
    { signal },
  )
  return parsePregameBrief(response)
}
