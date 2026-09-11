import { apiRequest } from '@/app/api/client'
import type { PregameBrief, PregameTeamBrief } from '@/features/game-info/model/types'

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
