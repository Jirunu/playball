import { fetchRankings, fetchStreaks, fetchTeamRankings } from '../api/rankingsApi'

import type { RankingsAdapterPort } from './rankingsAdapterPort'

/**
 * 랭킹 조회 어댑터.
 *
 * 파싱은 `api/rankingsApi.ts` 가 끝내고 화면 모델을 돌려주므로 여기서 할 일이 없다.
 * **캐스팅(`as`)을 하지 않는다** — 이전 구현은 `res as RankingsBoard` 로 응답을 그대로
 * 넘겼는데, 두 타입의 칸이 실제로 달라서(`page`·`totalElements`) 타입 검사만 통과하고
 * 화면은 없는 값을 읽고 있었다.
 */
export const rankingsAdapter: RankingsAdapterPort = {
  getRankings: (metric, period, query, signal) =>
    fetchRankings(metric, period, query, signal),
  getStreaks: (query, signal) => fetchStreaks(query, signal),
  getTeamRankings: (period, signal) => fetchTeamRankings(period, signal),
}
