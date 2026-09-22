export type RankingMetric = 'HIT_RATE' | 'ROI' | 'NET_PROFIT'
export type RankingPeriod = 'DAILY' | 'WEEKLY' | 'SEASON'

/**
 * 화면의 지표 탭. 서버의 `metric` 보다 넓다.
 *
 * `STREAK` 과 `TEAM` 은 `GET /rankings` 의 `metric` 이 아니라 **각자 다른 경로**라
 * (`/rankings/streaks` · `/rankings/teams`) 서버 열거에 넣지 않고 화면에서만 합친다.
 */
export type UiTabType = RankingMetric | 'STREAK' | 'TEAM'

/** 최근 폼 한 칸. 서버가 문자열로 준다. */
export type FormResult = 'HIT' | 'MISS'

/** 순위표 한 줄. */
export interface RankingRow {
  rank: number
  userId: string
  nickname: string
  /** `null` = 구단 미선택 */
  supportedTeam: string | null
  /**
   * 발행 완료된 카드 NFT 의 이미지 **CID**. 발행하지 않았으면 `null`.
   *
   * 🔴 **URL 이 아니다.** `nftImageUrl(cid)` 로 주소를 만든다 — 화면이 IPFS 게이트웨이를
   * 몰라야 게이트웨이를 갈아끼울 때 번들을 다시 배포하지 않는다 (S15P21A503-854).
   */
  cardImageCid: string | null
  joinedAt: string
  settledBets: number
  hitBets: number
  missBets: number
  /** 🔴 `null`("판정할 것이 없다")과 `0`("다 틀렸다")은 다르다 */
  hitRate: number | null
  stakedPoint: string
  payoutPoint: string
  /** 음수가 될 수 있다 */
  netProfitPoint: string
  avgStakePoint: string
  hitStakedPoint: string
  bestPayoutPoint: string
  /** 🔴 `null` = 투입이 없다. 곱하기 전에 반드시 검사한다 */
  roi: number | null
  streak: number
  /** 최신순, 길이 0~5 가변. **5개를 가정하지 않는다** */
  recentForm: FormResult[]
  firstSettledAt: string
  lastSettledAt: string
}

/**
 * 순위를 뺀 성적 부분.
 *
 * 지표를 문자열로 바꾸는 함수들이 이것만 받는다 — `me` 는 `rank` 가 `null` 일 수 있어
 * `RankingRow` 로는 못 넘기는데, 포매터가 읽는 칸은 전부 여기 있다.
 */
export type RankingStats = Omit<RankingRow, 'rank'>

/**
 * 조회자 본인의 자리.
 *
 * 🔴 **`rank` 가 `null` 이어도 통계는 살아 있다.** `toRankedBets` 로 "몇 건 더" 를 만든다.
 */
export interface RankingMe extends RankingStats {
  rank: number | null
  percentile: number | null
  toRankedBets: number
  nextRank: RankingRow | null
}

export interface RankingSummary {
  /** 하한 적용 **전** 참여자 수. 순위표가 비었을 때 "아무도 없다" 와 "아직 아무도 하한을 못 넘었다" 를 가른다 */
  totalParticipants: number
  rankedParticipants: number
  averageHitRate: number | null
  medianHitRate: number | null
  topHitRate: number | null
  totalSettledBets: number
  totalStakedPoint: string
  totalPayoutPoint: string
}

export interface RankingsBoard {
  items: RankingRow[]
  page: number
  size: number
  /** 🔴 순위에 든 **전체** 수. 화면의 "총 N명" 은 `items.length`(현재 페이지)가 아니라 이 값이다 */
  totalElements: number
  totalPages: number
  me: RankingMe | null
  minSettledBets: number
  summary: RankingSummary
  periodStart: string
  periodEnd: string
  /** 스냅샷 시각. 최대 60초 묵을 수 있어 화면이 "19:42 기준" 을 적는다 */
  asOf: string
}

/** 구단 순위 한 줄. 사람이 아니라 팀이라 열 구성이 다르다. */
export interface TeamRankingRow {
  rank: number
  teamCode: string
  memberCount: number
  settledBets: number
  hitBets: number
  /** 건수 가중 적중률 (기본 정렬 축). `null` 가능 */
  poolHitRate: number | null
  /** 회원 1인 1표 적중률. `poolHitRate` 와 다른 값이다. `null` 가능 */
  memberAvgHitRate: number | null
  stakedPoint: string
  payoutPoint: string
  netProfitPoint: string
  roi: number | null
}

export interface TeamRankingsBoard {
  items: TeamRankingRow[]
  /** 내 응원 구단. 화면이 그 행을 강조한다. 비로그인·미선택이면 `null` */
  myTeam: string | null
  minSettledBets: number
  periodStart: string
  periodEnd: string
  asOf: string
}
