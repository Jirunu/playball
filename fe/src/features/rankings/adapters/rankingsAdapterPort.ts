import type { RankingsPageQuery } from '../api/rankingsApi'
import type {
  RankingMetric,
  RankingPeriod,
  RankingsBoard,
  TeamRankingsBoard,
} from '../model/types'

/** 화면이 의존하는 경계. 목업으로 갈아 끼울 수 있게 인터페이스로 둔다. */
export interface RankingsAdapterPort {
  getRankings(
    metric: RankingMetric,
    period: RankingPeriod,
    query?: RankingsPageQuery,
    signal?: AbortSignal,
  ): Promise<RankingsBoard>
  getStreaks(query?: RankingsPageQuery, signal?: AbortSignal): Promise<RankingsBoard>
  /** 구단은 10개뿐이라 페이지네이션이 없다. */
  getTeamRankings(
    period: RankingPeriod,
    signal?: AbortSignal,
  ): Promise<TeamRankingsBoard>
}
