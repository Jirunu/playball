import { apiRequest } from '@/app/api/client'

import type {
  FormResult,
  RankingMe,
  RankingMetric,
  RankingPeriod,
  RankingRow,
  RankingSummary,
  RankingsBoard,
  TeamRankingRow,
  TeamRankingsBoard,
} from '../model/types'

/**
 * 랭킹 조회 경계.
 *
 * 🔴 **응답을 그대로 믿지 않는다.** `fe/AGENTS.md` 가 API 경계에서 예기치 않은 응답을
 * 처리하라고 요구하고, 저장소의 다른 feature 도 전부 `apiRequest<unknown>` 으로 받아
 * 파서를 통과시킨다. 여기서 `apiRequest<RankingsBoard>` 로 바로 받으면 **타입은 맞는데
 * 런타임에 `undefined.toFixed()` 가 나는** 종류의 오류가 화면 깊은 곳에서 터진다.
 *
 * 특히 이 응답은 `null` 이 될 수 있는 칸이 많다 — `hitRate` · `roi` · `me` · `me.rank` ·
 * `poolHitRate` · `supportedTeam`. 그중 `null` 과 `0` 의 뜻이 다른 것이 둘이라(적중률·수익률)
 * 폴백으로 `0` 을 만들어 내면 **틀린 값을 조용히 보여주게 된다.**
 */

const RANKINGS = '/api/v1/rankings'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function reject(what: string): never {
  throw new TypeError(`${what} 응답 형식이 올바르지 않습니다.`)
}

function asString(value: unknown, what: string): string {
  if (typeof value !== 'string') reject(what)
  return value
}

function asNumber(value: unknown, what: string): number {
  if (typeof value !== 'number') reject(what)
  return value
}

/** `null` 을 **살려서** 돌려준다. `0` 으로 메우지 않는 것이 이 함수의 존재 이유다. */
function asNullableNumber(value: unknown, what: string): number | null {
  if (value === null) return null
  return asNumber(value, what)
}

function asNullableString(value: unknown, what: string): string | null {
  if (value === null) return null
  return asString(value, what)
}

function asFormResults(value: unknown, what: string): FormResult[] {
  if (!Array.isArray(value)) reject(what)
  return value.map((entry) => {
    if (entry !== 'HIT' && entry !== 'MISS') reject(what)
    return entry
  })
}

function parseRow(value: unknown): RankingRow {
  if (!isRecord(value)) reject('랭킹 항목')

  return {
    rank: asNumber(value.rank, '랭킹 항목'),
    userId: asString(value.userId, '랭킹 항목'),
    nickname: asString(value.nickname, '랭킹 항목'),
    supportedTeam: asNullableString(value.supportedTeam, '랭킹 항목'),
    cardImageCid: asNullableString(value.cardImageCid, '랭킹 항목'),
    joinedAt: asString(value.joinedAt, '랭킹 항목'),
    settledBets: asNumber(value.settledBets, '랭킹 항목'),
    hitBets: asNumber(value.hitBets, '랭킹 항목'),
    missBets: asNumber(value.missBets, '랭킹 항목'),
    hitRate: asNullableNumber(value.hitRate, '랭킹 항목'),
    stakedPoint: asString(value.stakedPoint, '랭킹 항목'),
    payoutPoint: asString(value.payoutPoint, '랭킹 항목'),
    netProfitPoint: asString(value.netProfitPoint, '랭킹 항목'),
    avgStakePoint: asString(value.avgStakePoint, '랭킹 항목'),
    hitStakedPoint: asString(value.hitStakedPoint, '랭킹 항목'),
    bestPayoutPoint: asString(value.bestPayoutPoint, '랭킹 항목'),
    roi: asNullableNumber(value.roi, '랭킹 항목'),
    streak: asNumber(value.streak, '랭킹 항목'),
    recentForm: asFormResults(value.recentForm, '랭킹 항목'),
    firstSettledAt: asString(value.firstSettledAt, '랭킹 항목'),
    lastSettledAt: asString(value.lastSettledAt, '랭킹 항목'),
  }
}

function parseMe(value: unknown): RankingMe {
  if (!isRecord(value)) reject('내 랭킹')

  // 순위가 없는 조회자는 `rank` 만 null 이고 나머지 칸은 순위표와 같다. 그 부분은
  // `parseRow` 에 맡기고 rank 를 덮어쓴다 — 스무 줄짜리 검사를 두 번 적지 않는다.
  const base = parseRow({ ...value, rank: value.rank ?? 0 })

  return {
    ...base,
    rank: asNullableNumber(value.rank, '내 랭킹'),
    percentile: asNullableNumber(value.percentile, '내 랭킹'),
    toRankedBets: asNumber(value.toRankedBets, '내 랭킹'),
    nextRank: value.nextRank === null ? null : parseRow(value.nextRank),
  }
}

function parseSummary(value: unknown): RankingSummary {
  if (!isRecord(value)) reject('랭킹 요약')

  return {
    totalParticipants: asNumber(value.totalParticipants, '랭킹 요약'),
    rankedParticipants: asNumber(value.rankedParticipants, '랭킹 요약'),
    averageHitRate: asNullableNumber(value.averageHitRate, '랭킹 요약'),
    medianHitRate: asNullableNumber(value.medianHitRate, '랭킹 요약'),
    topHitRate: asNullableNumber(value.topHitRate, '랭킹 요약'),
    totalSettledBets: asNumber(value.totalSettledBets, '랭킹 요약'),
    totalStakedPoint: asString(value.totalStakedPoint, '랭킹 요약'),
    totalPayoutPoint: asString(value.totalPayoutPoint, '랭킹 요약'),
  }
}

export function parseRankingsBoard(value: unknown): RankingsBoard {
  if (!isRecord(value) || !Array.isArray(value.items)) reject('랭킹')

  return {
    items: value.items.map(parseRow),
    page: asNumber(value.page, '랭킹'),
    size: asNumber(value.size, '랭킹'),
    totalElements: asNumber(value.totalElements, '랭킹'),
    totalPages: asNumber(value.totalPages, '랭킹'),
    me: value.me === null || value.me === undefined ? null : parseMe(value.me),
    minSettledBets: asNumber(value.minSettledBets, '랭킹'),
    summary: parseSummary(value.summary),
    periodStart: asString(value.periodStart, '랭킹'),
    periodEnd: asString(value.periodEnd, '랭킹'),
    asOf: asString(value.asOf, '랭킹'),
  }
}

function parseTeamRow(value: unknown): TeamRankingRow {
  if (!isRecord(value)) reject('구단 랭킹 항목')

  return {
    rank: asNumber(value.rank, '구단 랭킹 항목'),
    teamCode: asString(value.teamCode, '구단 랭킹 항목'),
    memberCount: asNumber(value.memberCount, '구단 랭킹 항목'),
    settledBets: asNumber(value.settledBets, '구단 랭킹 항목'),
    hitBets: asNumber(value.hitBets, '구단 랭킹 항목'),
    poolHitRate: asNullableNumber(value.poolHitRate, '구단 랭킹 항목'),
    memberAvgHitRate: asNullableNumber(value.memberAvgHitRate, '구단 랭킹 항목'),
    stakedPoint: asString(value.stakedPoint, '구단 랭킹 항목'),
    payoutPoint: asString(value.payoutPoint, '구단 랭킹 항목'),
    netProfitPoint: asString(value.netProfitPoint, '구단 랭킹 항목'),
    roi: asNullableNumber(value.roi, '구단 랭킹 항목'),
  }
}

export function parseTeamRankingsBoard(value: unknown): TeamRankingsBoard {
  if (!isRecord(value) || !Array.isArray(value.items)) reject('구단 랭킹')

  return {
    items: value.items.map(parseTeamRow),
    myTeam: asNullableString(value.myTeam, '구단 랭킹'),
    minSettledBets: asNumber(value.minSettledBets, '구단 랭킹'),
    periodStart: asString(value.periodStart, '구단 랭킹'),
    periodEnd: asString(value.periodEnd, '구단 랭킹'),
    asOf: asString(value.asOf, '구단 랭킹'),
  }
}

/** 페이지 파라미터. 서버 기본값(1 / 20)과 같은 값을 화면이 따로 들지 않게 선택형으로 둔다. */
export interface RankingsPageQuery {
  page?: number
  size?: number
}

function withPaging(search: URLSearchParams, query: RankingsPageQuery): void {
  if (query.page !== undefined) search.set('page', String(query.page))
  if (query.size !== undefined) search.set('size', String(query.size))
}

export async function fetchRankings(
  metric: RankingMetric,
  period: RankingPeriod,
  query: RankingsPageQuery = {},
  signal?: AbortSignal,
): Promise<RankingsBoard> {
  const search = new URLSearchParams({ metric, period })
  withPaging(search, query)

  const data = await apiRequest<unknown>(`${RANKINGS}?${search.toString()}`, {
    signal,
    // 만료된 토큰을 들고 온 사람에게도 공개 순위표는 보여 준다.
    anonymousFallback: true,
  })

  return parseRankingsBoard(data)
}

export async function fetchStreaks(
  query: RankingsPageQuery = {},
  signal?: AbortSignal,
): Promise<RankingsBoard> {
  const search = new URLSearchParams()
  withPaging(search, query)
  const suffix = search.toString()

  const data = await apiRequest<unknown>(
    `${RANKINGS}/streaks${suffix === '' ? '' : `?${suffix}`}`,
    { signal, anonymousFallback: true },
  )

  return parseRankingsBoard(data)
}

export async function fetchTeamRankings(
  period: RankingPeriod,
  signal?: AbortSignal,
): Promise<TeamRankingsBoard> {
  const search = new URLSearchParams({ period })

  const data = await apiRequest<unknown>(`${RANKINGS}/teams?${search.toString()}`, {
    signal,
    anonymousFallback: true,
  })

  return parseTeamRankingsBoard(data)
}
