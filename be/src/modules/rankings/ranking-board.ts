/**
 * @file 랭킹 보드 조립 (Ranking Board Assembly)
 * @description 집계 배열 하나를 받아 정렬·순위·페이지·`me`·요약으로 바꾸는 **순수 계산**.
 *
 * DB 도 Nest 도 모른다. 질의는 `rankings.query.ts`, 캐시와 조회는 `rankings.service.ts` 가
 * 맡고 여기에는 **"무엇이 몇 위인가"** 만 있다. 랭킹에서 사람이 이의를 제기하는 부분은
 * 전부 이 파일의 규칙이라, 질의를 타지 않고 단위 스펙으로 고정할 수 있어야 한다.
 */

import { KBO_TEAMS } from '@app/shared';

/** 개인 랭킹이 공개하는 지표 (`GET /rankings` 의 `metric`). */
export const RANKING_METRICS = ['HIT_RATE', 'ROI', 'NET_PROFIT'] as const;
export type RankingMetric = (typeof RANKING_METRICS)[number];

/** 집계 기간 (`GET /rankings` 의 `period`). */
export const RANKING_PERIODS = ['DAILY', 'WEEKLY', 'SEASON'] as const;
export type RankingPeriod = (typeof RANKING_PERIODS)[number];

/**
 * 순위 조립이 다룰 수 있는 정렬 축.
 *
 * `STREAK` 은 `metric` 파라미터로 받지 않는다 — 기간을 자르면 "현재 연속" 의 뜻이 사라져
 * 별도 경로(`GET /rankings/streaks`)로 뺐다. 다만 **정렬·순위·페이지·`me` 를 만드는 기계는
 * 완전히 같아서** 여기서만 한 축 더 안다.
 */
export type BoardMetric = RankingMetric | 'STREAK';

/** 최근 폼 한 칸. */
export type FormResult = 'HIT' | 'MISS';

/**
 * 집계 질의가 돌려준 한 줄 (`rankings.query.ts` §3-3).
 *
 * 🔴 금액 칸은 전부 `bigint` 여야 한다. Postgres 의 `SUM(bigint)` 은 `numeric` 이라
 * `::bigint` 캐스팅 없이 받으면 `Decimal` 이 오고, **예외 없이 조용히** 산술이 틀어진다.
 */
export type RankingAggregate = {
  userId: bigint;
  /**
   * 신원 세 칸은 집계 질의가 `users` 를 조인해 함께 가져온다 — 구단 랭킹이 **전체
   * 참여자의** `supportedTeam` 을 필요로 해서, 페이지 단위로 따로 읽으면 질의가 하나 는다.
   *
   * 🔴 여기 있는 것이 전부다. `walletAddress` · 이메일 · 전화 · 잔액 · `role` 은 공개 화면에
   * 나가면 안 된다 — 특히 지갑은 닉네임과 온체인 이력을 영구히 묶어 되돌릴 수 없다.
   */
  nickname: string;
  /** `NULL` = 구단 미선택. 구단 칸이 생기기 전 가입자가 그렇다 (ADR-0013) */
  supportedTeam: string | null;
  joinedAt: Date;
  /**
   * 발행 완료된 카드 NFT 의 이미지 CID. 발행하지 않았으면 `null` (S15P21A503-858).
   *
   * **위 🔴 규칙의 예외가 아니다 — 애초에 감출 것이 아니다.** 이 값은 `PlayerCard.tokenURI()`
   * 가 온체인에 공개하고 이미지도 IPFS 공개망에 있다. 지갑 주소처럼 신원을 묶는 값이 아니라
   * *"이 사람이 발행한 그림"* 이고, 그 그림을 넘겨주는 엔드포인트(`GET /nft-images/{cid}`)도
   * 같은 이유로 `@Public` 이다.
   *
   * ⚠️ **URL 이 아니라 CID 다.** 화면이 `nftImageUrl(cid)` 로 주소를 만든다 — 게이트웨이를
   * 갈아끼울 때 번들을 다시 배포하지 않기 위해서다 (S15P21A503-854).
   */
  cardImageCid: string | null;
  settledBets: number;
  hitBets: number;
  /** 정산된 참여의 투입 합 */
  staked: bigint;
  /** 정산된 참여의 지급 합. 미적중은 0 이 기록돼 있다 */
  payout: bigint;
  /** 적중한 참여만의 투입 합 */
  hitStaked: bigint;
  /** 단건 최고 지급액 */
  bestPayout: bigint;
  firstSettledAt: Date;
  lastSettledAt: Date;
  /** 현재 연속 적중. 폼 질의가 채운다 (기간 무관) */
  streak?: number;
  /** 최근 5경기, 최신순. 폼 질의가 채운다 (기간 무관) */
  recentForm?: FormResult[];
};

/** 지표까지 파생된 한 줄. */
export type RankingEntry = RankingAggregate & {
  missBets: number;
  /** `null` = 판정할 것이 없다. `0` = 다 틀렸다 */
  hitRate: number | null;
  /** `null` = 투입이 없다 */
  roi: number | null;
  netProfit: bigint;
  avgStake: bigint;
};

/** 순위가 매겨진 한 줄. */
export type RankedEntry = RankingEntry & { rank: number };

/** 봉투의 `me`. `rank` 가 `null` 이어도 통계는 살아 있다. */
export type MeEntry = RankingEntry & {
  /** `null` = 최소 참여 건수 미달 */
  rank: number | null;
  /** `rank / 순위 대상 수`. 0.12 = 상위 12%. 순위가 없으면 `null` */
  percentile: number | null;
  /** 순위에 들기까지 남은 정산 건수. 이미 순위가 있으면 0 */
  toRankedBets: number;
  /** 바로 위 순위의 행. 1위이거나 순위가 없으면 `null` */
  nextRank: RankedEntry | null;
};

/** 기간 전체 통계. 캐시된 배열에서 계산하므로 DB 접근이 없다. */
export type BoardSummary = {
  /** 하한 적용 **전** 참여자 수 */
  totalParticipants: number;
  /** 하한을 넘어 순위에 든 수 (= `totalElements`) */
  rankedParticipants: number;
  /** 아래 셋은 순위 대상이 없으면 `null` */
  averageHitRate: number | null;
  medianHitRate: number | null;
  topHitRate: number | null;
  /** 아래 셋은 미달자를 **포함한** 전체 합이다 */
  totalSettledBets: number;
  totalStaked: bigint;
  totalPayout: bigint;
};

export type Board = {
  items: RankedEntry[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  me: MeEntry | null;
  minSettledBets: number;
  summary: BoardSummary;
};

export type BuildBoardParams = {
  /** 하한을 적용하기 **전** 전체 집계. `summary` 와 `me` 가 이 전체를 본다 */
  rows: RankingAggregate[];
  metric: BoardMetric;
  minSettledBets: number;
  /** 비로그인이면 `null` */
  viewerId: bigint | null;
  page: number;
  size: number;
};

/**
 * 적중률·수익률의 반올림 자릿수.
 *
 * 🔴 **`claims.service.ts` 의 `HIT_RATE_DIGITS` 와 같은 값이어야 한다.** 모듈 경계
 * (`no-cross-module-import`)가 그 상수를 가져오는 것을 막아 복제했다. 여기가 달라지면
 * `/account` 의 적중률과 랭킹의 적중률이 **소수점 아래에서 갈린다.**
 */
const RATE_DIGITS = 4;

/**
 * 연속 적중 랭킹의 하한.
 *
 * **내보내는 이유** — 연속 적중 랭킹의 봉투에 실리는 `minSettledBets` 가 이 값이다.
 * 서비스가 이것을 못 읽으면 `0` 을 싣게 되고, 화면이 *"0건 이상 집계"* 라고 적는다.
 *
 * ## ⚠️ 지금 값(1)은 **유저테스트용 완화**다 (S15P21A503-855)
 *
 * 원래는 2 였다 — *"1은 직전 한 번 맞혔다 일 뿐이라 연속이 아니다"*. 그 말은 지금도 맞고,
 * 그래서 이 탭은 당분간 사실상 *"직전 경기 적중자"* 목록이다. 참가자가 몇 경기밖에 못 하는
 * 기간에 2 를 걸면 탭이 통째로 빈다.
 *
 * 🔴 **`0` 으로 내리지 않는다.** 0 이면 직전 경기를 틀린 사람까지 들어와 "연속 적중" 이라는
 * 이름이 아무것도 뜻하지 않게 된다. 1 은 *"지금 연속 중인 사람"* 이라는 성질을 지키는 최솟값이다.
 */
export const MIN_STREAK = 1;

function round(value: number): number {
  return Number(value.toFixed(RATE_DIGITS));
}

/**
 * 집계 한 줄에서 화면이 쓰는 지표를 뽑는다.
 *
 * `avgStake` 만 `bigint` 나눗셈이라 내림이 된다 — 표시용이므로 정밀도보다 타입 일관성이
 * 중요하다. `roi` 는 비율이라 `number` 로 내린다.
 *
 * @param row 집계 질의가 돌려준 한 줄
 * @returns 지표가 채워진 한 줄
 */
export function deriveEntry(row: RankingAggregate): RankingEntry {
  const { settledBets, hitBets, staked, payout } = row;

  return {
    ...row,
    missBets: settledBets - hitBets,
    hitRate: settledBets === 0 ? null : round(hitBets / settledBets),
    roi: staked === 0n ? null : round(Number(payout - staked) / Number(staked)),
    netProfit: payout - staked,
    avgStake: settledBets === 0 ? 0n : staked / BigInt(settledBets),
  };
}

/** 정렬 축의 값. 순위 동점 판정도 이 값으로 한다. */
function metricValue(
  entry: RankingEntry,
  metric: BoardMetric,
): number | bigint {
  switch (metric) {
    case 'HIT_RATE':
      return entry.hitRate ?? -1;
    case 'ROI':
      return entry.roi ?? -1;
    case 'NET_PROFIT':
      return entry.netProfit;
    case 'STREAK':
      return entry.streak ?? 0;
  }
}

/** `bigint` 와 `number` 를 섞어 비교하기 위한 부호 함수. 큰 쪽이 앞이다. */
function compareDesc(a: number | bigint, b: number | bigint): number {
  if (a === b) return 0;
  return a > b ? -1 : 1;
}

/**
 * 표시 순서를 정한다. **마지막이 `userId` 인 것이 핵심이다.**
 *
 * 그것이 없으면 모든 지표가 같은 두 사람의 순서가 실행마다 달라질 수 있고, 같은 요청이
 * 다른 화면을 준다.
 */
function compareEntries(
  a: RankingEntry,
  b: RankingEntry,
  metric: BoardMetric,
): number {
  return (
    compareDesc(metricValue(a, metric), metricValue(b, metric)) ||
    // 표본이 큰 쪽이 위다 — 같은 적중률이면 20전 10승이 4전 2승보다 믿을 만하다
    compareDesc(a.settledBets, b.settledBets) ||
    compareDesc(a.netProfit, b.netProfit) ||
    compareDesc(b.userId, a.userId) // userId 는 오름차순이라 뒤집는다
  );
}

/**
 * 순위 번호를 매긴다 — **표준 경쟁 순위**(1, 2, 2, 4).
 *
 * 🔴 동점 판정은 **지표 값만** 본다. 위 `compareEntries` 의 tiebreak 까지 순위에 반영하면
 * 두 줄이 같은 순위를 받는 일이 영원히 생기지 않아, 동점자가 억울하게 갈린다.
 * tiebreak 는 *"누구를 먼저 그리는가"* 만 정한다.
 */
function assignRanks(
  sorted: RankingEntry[],
  metric: BoardMetric,
): RankedEntry[] {
  let lastValue: number | bigint | null = null;
  let lastRank = 0;

  return sorted.map((entry, index) => {
    const value = metricValue(entry, metric);
    const rank =
      lastValue !== null && value === lastValue ? lastRank : index + 1;

    lastValue = value;
    lastRank = rank;

    return { ...entry, rank };
  });
}

/** 지표별 순위 진입 하한. 연속 적중만 건수가 아니라 연속 길이로 자른다. */
function isRankable(
  entry: RankingEntry,
  metric: BoardMetric,
  minSettledBets: number,
): boolean {
  if (metric === 'STREAK') return (entry.streak ?? 0) >= MIN_STREAK;
  return entry.settledBets >= minSettledBets;
}

function buildSummary(
  all: RankingEntry[],
  ranked: RankedEntry[],
): BoardSummary {
  const rates = ranked
    .map((entry) => entry.hitRate)
    .filter((rate): rate is number => rate !== null)
    .sort((a, b) => a - b);

  const middle = Math.floor(rates.length / 2);

  return {
    totalParticipants: all.length,
    rankedParticipants: ranked.length,
    averageHitRate:
      rates.length === 0
        ? null
        : round(rates.reduce((sum, rate) => sum + rate, 0) / rates.length),
    medianHitRate:
      rates.length === 0
        ? null
        : rates.length % 2 === 1
          ? (rates[middle] ?? null)
          : round(((rates[middle - 1] ?? 0) + (rates[middle] ?? 0)) / 2),
    topHitRate: rates.length === 0 ? null : (rates[rates.length - 1] ?? null),
    totalSettledBets: all.reduce((sum, entry) => sum + entry.settledBets, 0),
    totalStaked: all.reduce((sum, entry) => sum + entry.staked, 0n),
    totalPayout: all.reduce((sum, entry) => sum + entry.payout, 0n),
  };
}

/**
 * 🔴 `me` 는 세 갈래다 — `null` 하나로 뭉개지 않는다.
 *
 * | 상황 | 결과 |
 * |---|---|
 * | 비로그인 · 그 기간 참여 0건 | `null` |
 * | 참여는 했으나 하한 미달 | `rank: null` 이고 **통계는 살아 있다** |
 * | 순위 있음 | `rank` · `percentile` · `nextRank` |
 *
 * 가운데 갈래가 필요한 이유는 화면이 *"1건 더 참여하면 순위에 들어갑니다"* 를 만들어야
 * 하기 때문이다. 통째로 `null` 이면 남은 건수를 계산할 재료가 없다.
 */
function buildMe(
  all: RankingEntry[],
  ranked: RankedEntry[],
  viewerId: bigint | null,
  metric: BoardMetric,
  minSettledBets: number,
): MeEntry | null {
  if (viewerId === null) return null;

  const mine = all.find((entry) => entry.userId === viewerId);
  if (mine === undefined) return null;

  const rankedIndex = ranked.findIndex((entry) => entry.userId === viewerId);

  if (rankedIndex === -1) {
    const remaining =
      metric === 'STREAK'
        ? MIN_STREAK - (mine.streak ?? 0)
        : minSettledBets - mine.settledBets;

    return {
      ...mine,
      rank: null,
      percentile: null,
      toRankedBets: Math.max(remaining, 0),
      nextRank: null,
    };
  }

  const me = ranked[rankedIndex];
  /* istanbul ignore next — findIndex 가 찾은 자리라 항상 있다 */
  if (me === undefined) return null;

  return {
    ...me,
    percentile: round(me.rank / ranked.length),
    toRankedBets: 0,
    nextRank: ranked[rankedIndex - 1] ?? null,
  };
}

// ─────────────────────────────────────────────────────────────
// 구단 랭킹 — 행의 의미가 다르다 (사람이 아니라 팀)
// ─────────────────────────────────────────────────────────────

/** 구단 랭킹 한 줄. */
export type TeamEntry = {
  rank: number;
  /** `users.supportedTeam` 의 값. 한글 축약명이다 ('한화' · 'LG') */
  teamCode: string;
  /** 그 기간에 참여한 회원 수 */
  memberCount: number;
  settledBets: number;
  hitBets: number;
  /** 팀 전체 건수 기준 적중률 — **많이 베팅한 회원의 비중이 크다.** 기본 정렬 축 */
  poolHitRate: number | null;
  /** 회원별 적중률의 평균 — **회원 1인 1표** */
  memberAvgHitRate: number | null;
  staked: bigint;
  payout: bigint;
  netProfit: bigint;
  roi: number | null;
};

export type TeamBoard = {
  items: TeamEntry[];
  /** 내 응원 구단. 비로그인·미선택이면 `null`. 화면이 그 행을 강조한다 */
  myTeam: string | null;
  minSettledBets: number;
};

export type BuildTeamBoardParams = {
  rows: RankingAggregate[];
  minSettledBets: number;
  viewerTeam: string | null;
};

/**
 * 참여 회원이 이 수에 못 미치는 팀은 순위에 넣지 않는다.
 *
 * ## ⚠️ 지금 값(1)은 **유저테스트용 완화**다 (S15P21A503-855)
 *
 * 원래는 2 였고 그 근거(`buildTeamBoard` 의 *"하한이 둘인 이유"*)는 여전히 맞다 — 1 이면
 * **한 사람이 운 좋은 팀이 1위**가 될 수 있고, 그건 구단 랭킹이 아니라 그 사람 랭킹이다.
 * 참가자가 열 구단으로 흩어지면 2 에서 표가 통째로 비므로 그 대가를 감수한다.
 *
 * 🔴 **이 값은 응답 봉투에 실리지 않는다.** 화면([`RankingsPage.tsx`](../../../../fe/src/features/rankings/components/RankingsPage.tsx) 의
 * `회원 N명 이상`)과 Swagger(`rankings.response.dto.ts`)가 숫자를 따로 적어 두었으므로,
 * 여기를 고칠 때 그 둘을 함께 고치지 않으면 화면이 조용히 거짓말을 한다.
 */
const MIN_TEAM_MEMBERS = 1;

/**
 * `users.supportedTeam` 값을 정본 코드로 맞춘다.
 *
 * 🔴 **그 칸의 표기가 실제로 흔들린다.** 정본은 `@app/shared` 의 `KBO_TEAMS` 코드
 * (`'KIA'`)이고 가입 DTO 가 그것을 검증하지만, 컬럼이 `VarChar` 라 DB 에는 CHECK 가 없다
 * (schema.prisma 의 주석이 *"DB 는 아무 문자열이나 받는다"* 라고 적어 뒀다). 실제로 시드·수동
 * 삽입으로 정식명(`'KIA 타이거즈'`)이 들어가 있었다.
 *
 * 문자열 그대로 묶으면 **같은 구단이 두 줄로 갈라진다** — 각자 회원 수 하한에 걸려 둘 다
 * 사라지거나, 순위표에 같은 팀이 두 번 나온다. 둘 다 조용히 틀린다.
 *
 * @param value 사용자에 저장된 값
 * @returns KBO 구단 코드. 어느 구단도 아니면 `null`
 */
export function normalizeTeamCode(value: string | null): string | null {
  if (value === null) return null;

  const trimmed = value.trim();
  const matched = KBO_TEAMS.find(
    (team) => team.code === trimmed || team.name === trimmed,
  );

  return matched?.code ?? null;
}

/**
 * 개인 랭킹 한 줄이 내보낼 구단 값.
 *
 * ## 🔴 구단 랭킹만 정규화하고 개인 랭킹은 원값을 내보내고 있었다
 *
 * 그래서 같은 응답 안에서 표기가 갈렸다 — 팀 순위의 `teamCode` 는 `'KIA'` 인데 개인 순위의
 * `supportedTeam` 은 DB 에 저장된 그대로라 `'KIA 타이거즈'` 일 수 있었다. 화면이 두 값을
 * 비교하거나 나란히 그리는 순간 어긋난다.
 *
 * 🔴 **알아보지 못한 값은 버리지 않고 그대로 돌려준다.** `normalizeTeamCode` 는 모르는
 * 문자열에 `null` 을 주는데, 그건 구단 순위에서 *"없는 구단을 순위에 올리지 않기"* 위한
 * 규칙이다. 개인 줄에서 같은 일을 하면 **구단을 고른 사람이 미선택으로 바뀐다** — 집계에서
 * 빼는 것과 표시를 지우는 것은 다른 문제다.
 */
export function canonicalTeam(value: string | null): string | null {
  return value === null ? null : (normalizeTeamCode(value) ?? value);
}

/**
 * 구단 랭킹을 만든다. **DB 를 다시 읽지 않는다** — 같은 집계 배열을 팀으로 재집계할 뿐이다.
 *
 * ## 🔴 "팀 적중률" 에 정의가 둘 있다
 *
 * ```text
 * poolHitRate      Σ적중건 / Σ정산건    많이 베팅한 회원의 비중이 크다
 * memberAvgHitRate 회원별 적중률의 평균   회원 1인 1표
 * ```
 *
 * 한 회원이 100건, 나머지 아홉이 1건씩인 팀에서 두 값은 크게 갈린다. **어느 하나가 옳지
 * 않아서 둘 다 내려준다.** 기본 정렬만 `poolHitRate` 로 잡는다 — 표본이 커서 덜 흔들린다.
 *
 * ## 하한이 둘인 이유
 *
 * 건수만 보면 **한 사람이 운 좋은 팀**이 1위가 될 수 있다. 그건 구단 랭킹이 아니라 그 사람
 * 랭킹이다. 그래서 참여 회원 수 하한을 함께 건다.
 *
 * @param params 집계 배열과 조회 조건
 * @returns 팀 순위와 내 구단
 */
export function buildTeamBoard(params: BuildTeamBoardParams): TeamBoard {
  const { rows, minSettledBets, viewerTeam } = params;

  const byTeam = new Map<string, RankingEntry[]>();

  for (const row of rows) {
    // 미선택과 알 수 없는 값을 하나의 팀처럼 세우면 **없는 구단이 순위에 오른다.**
    const teamCode = normalizeTeamCode(row.supportedTeam);
    if (teamCode === null) continue;

    const bucket = byTeam.get(teamCode) ?? [];
    bucket.push(deriveEntry(row));
    byTeam.set(teamCode, bucket);
  }

  const teams = [...byTeam.entries()]
    .map(([teamCode, members]) => {
      const settledBets = members.reduce((sum, m) => sum + m.settledBets, 0);
      const hitBets = members.reduce((sum, m) => sum + m.hitBets, 0);
      const staked = members.reduce((sum, m) => sum + m.staked, 0n);
      const payout = members.reduce((sum, m) => sum + m.payout, 0n);
      const rates = members
        .map((m) => m.hitRate)
        .filter((rate): rate is number => rate !== null);

      return {
        teamCode,
        memberCount: members.length,
        settledBets,
        hitBets,
        poolHitRate: settledBets === 0 ? null : round(hitBets / settledBets),
        memberAvgHitRate:
          rates.length === 0
            ? null
            : round(rates.reduce((sum, rate) => sum + rate, 0) / rates.length),
        staked,
        payout,
        netProfit: payout - staked,
        roi:
          staked === 0n
            ? null
            : round(Number(payout - staked) / Number(staked)),
      };
    })
    .filter(
      (team) =>
        team.memberCount >= MIN_TEAM_MEMBERS &&
        team.settledBets >= minSettledBets,
    )
    .sort(
      (a, b) =>
        compareDesc(a.poolHitRate ?? -1, b.poolHitRate ?? -1) ||
        compareDesc(a.settledBets, b.settledBets) ||
        // 팀 코드는 오름차순 — 개인 랭킹의 userId 와 같은 자리다 (결정성)
        (a.teamCode < b.teamCode ? -1 : a.teamCode > b.teamCode ? 1 : 0),
    );

  let lastRate: number | null = null;
  let lastRank = 0;

  return {
    items: teams.map((team, index) => {
      const rank =
        lastRate !== null && team.poolHitRate === lastRate
          ? lastRank
          : index + 1;

      lastRate = team.poolHitRate;
      lastRank = rank;

      return { ...team, rank };
    }),
    // 조회자의 구단도 같은 규칙으로 맞춘다 — 화면이 `myTeam` 과 `teamCode` 를 비교해 내 구단
    // 행을 강조하는데, 한쪽만 정규화하면 정식명으로 저장된 사용자에게서 영영 안 맞는다.
    myTeam: normalizeTeamCode(viewerTeam),
    minSettledBets,
  };
}

/**
 * 집계 배열 하나를 화면이 받을 봉투로 바꾼다.
 *
 * 순서가 중요하다 — **하한 필터는 `summary` 와 `me` 를 만들기 전에 걸지 않는다.**
 * 걸러낸 배열만 들고 있으면 미달 사용자의 참여 건수가 사라져 `me` 의 가운데 갈래를
 * 만들 수 없다(계획서 §3-3).
 *
 * @param params 집계 배열과 조회 조건
 * @returns 페이지·`me`·요약이 채워진 봉투
 */
export function buildBoard(params: BuildBoardParams): Board {
  const { rows, metric, minSettledBets, viewerId, page, size } = params;

  const all = rows.map(deriveEntry);
  const ranked = assignRanks(
    all
      .filter((entry) => isRankable(entry, metric, minSettledBets))
      .sort((a, b) => compareEntries(a, b, metric)),
    metric,
  );

  const offset = (page - 1) * size;

  return {
    items: ranked.slice(offset, offset + size),
    page,
    size,
    totalElements: ranked.length,
    totalPages: Math.ceil(ranked.length / size),
    me: buildMe(all, ranked, viewerId, metric, minSettledBets),
    minSettledBets,
    summary: buildSummary(all, ranked),
  };
}
