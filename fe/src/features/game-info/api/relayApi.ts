import { apiRequest } from '@/app/api/client'
import type {
  GameRelay,
  RelayBases,
  RelayGameStatus,
  RelayInningLine,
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
