/**
 * @file rankings.response.dto.ts
 * @description 랭킹 조회 응답 DTO. 개인·연속적중·구단 세 경로가 이 파일을 나눠 쓴다.
 *
 * 🔴 **금액은 전부 문자열이다** (api_convention §5). `bigint` 를 `number` 로 내리면 uint256 이
 * 조용히 정밀도를 잃는다. 변환은 서비스가 하고 여기서는 타입만 선언한다.
 */

import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';

/** 순위표 한 줄. 개인 랭킹과 연속 적중 랭킹이 같은 모양을 쓴다. */
export class RankingItemDto {
  @ApiProperty({
    description:
      '표준 경쟁 순위다 — 동점이면 같은 번호를 받고 그다음이 건너뛴다 (1, 2, 2, 4). ' +
      '**화면이 배열 인덱스로 다시 매기면 안 된다.** 2페이지의 첫 행이 1위가 되고 동점 ' +
      '처리도 사라진다.',
    example: 1,
  })
  rank!: number;

  @ApiProperty({ description: '사용자 ID (문자열)', example: '12' })
  userId!: string;

  @ApiProperty({ description: '닉네임', example: '야구왕' })
  nickname!: string;

  @ApiPropertyOptional({
    description:
      '응원 구단 코드. **한글 축약명이다** (`한화` · `LG`). `null` 은 미선택이며, 구단 칸이 ' +
      '생기기 전 가입자가 그렇다 (ADR-0013).',
    example: '한화',
    nullable: true,
  })
  supportedTeam!: string | null;

  @ApiProperty({ description: '가입 시각 (ISO 8601 UTC)' })
  joinedAt!: string;

  @ApiPropertyOptional({
    description:
      '발행 완료된 카드 NFT 의 이미지 **CID**. 발행하지 않았으면 `null` 이고, 화면은 그때 ' +
      '닉네임 첫 글자를 띄운다.\n\n' +
      '🔴 **URL 이 아니다.** `GET /api/v1/nft-images/{cid}` 에 그대로 넣어 쓴다 — 게이트웨이 ' +
      '주소를 화면이 알면 게이트웨이를 갈아끼울 때 번들을 다시 배포해야 한다 ' +
      '(S15P21A503-854).\n\n' +
      '⚠️ 발행 **완료(`MINTED`)** 한 것만 실린다. 결정 대기 중인 이미지는 IPFS 에 핀되지 않아 ' +
      'CID 자체가 없다.',
    example: 'bafkreigectgq4icn5f2pon2ty7ri25ry46zwsg5ywgrlvnvslo375v6oo4',
    nullable: true,
  })
  cardImageCid!: string | null;

  @ApiProperty({
    description:
      '이 기간에 **판정이 끝난** 참여 수. 접수·거절 중인 건과 취소된 경기는 빠진다.',
    example: 14,
  })
  settledBets!: number;

  @ApiProperty({ description: '적중 수', example: 9 })
  hitBets!: number;

  @ApiProperty({
    description: '미적중 수 (`settledBets - hitBets`)',
    example: 5,
  })
  missBets!: number;

  @ApiPropertyOptional({
    description:
      '적중률. 🔴 **`null` 과 `0` 이 다르다** — `null` 은 "판정할 것이 없다", `0` 은 "다 ' +
      '틀렸다" 다. 화면이 둘을 같게 그리면 신규 회원에게 0% 를 보여주게 된다. ' +
      '`/users/{userId}/claims` 의 `hitRate` 와 **같은 규칙·같은 자릿수**다.',
    example: 0.6429,
    nullable: true,
  })
  hitRate!: number | null;

  @ApiProperty({ description: '투입 포인트 합', example: '140000' })
  stakedPoint!: string;

  @ApiProperty({
    description:
      '지급 포인트 합. 미적중 건은 0 이 기록돼 있어 **수령 여부와 무관**하다.',
    example: '191000',
  })
  payoutPoint!: string;

  @ApiProperty({
    description: '순수익 (`payoutPoint - stakedPoint`). **음수가 될 수 있다.**',
    example: '51000',
  })
  netProfitPoint!: string;

  @ApiProperty({
    description: '평균 베팅액. BigInt 나눗셈이라 **내림**이다.',
    example: '10000',
  })
  avgStakePoint!: string;

  @ApiProperty({ description: '적중한 참여만의 투입 합', example: '90000' })
  hitStakedPoint!: string;

  @ApiProperty({ description: '단건 최고 지급액', example: '62000' })
  bestPayoutPoint!: string;

  @ApiPropertyOptional({
    description: '수익률. `null` 은 투입이 없다는 뜻이다.',
    example: 0.3643,
    nullable: true,
  })
  roi!: number | null;

  @ApiProperty({
    description:
      '현재 연속 적중 수. ⚠️ **기간을 타지 않는다** — "현재 연속" 은 기간을 자르는 순간 ' +
      '뜻이 사라진다.',
    example: 3,
  })
  streak!: number;

  @ApiProperty({
    description:
      '최근 5경기 결과, **최신순**. 길이는 0~5 로 가변이라 5개를 가정하면 안 된다. ' +
      '⚠️ `streak` 과 같은 이유로 **기간을 타지 않는다** — 일간 랭킹에도 어제 경기가 섞인다. ' +
      '화면 라벨에 기간명을 붙이지 않는다.',
    example: ['HIT', 'HIT', 'MISS', 'HIT', 'MISS'],
    isArray: true,
  })
  recentForm!: string[];

  @ApiProperty({ description: '이 기간 첫 정산 시각 (ISO 8601 UTC)' })
  firstSettledAt!: string;

  @ApiProperty({ description: '이 기간 마지막 정산 시각 (ISO 8601 UTC)' })
  lastSettledAt!: string;
}

/**
 * 조회자 본인의 자리.
 *
 * 🔴 **`rank` 가 `null` 이어도 통계는 살아 있다.** 그래야 화면이 "N건 더 참여하면 순위에
 * 들어갑니다" 를 만들 수 있다 — 통째로 `null` 이면 남은 건수를 계산할 재료가 없다.
 */
export class RankingMeDto extends OmitType(RankingItemDto, ['rank'] as const) {
  @ApiPropertyOptional({
    description: '`null` = 최소 참여 건수 미달. 통계 칸은 그대로 채워져 있다.',
    example: 41,
    nullable: true,
  })
  declare rank: number | null;

  @ApiPropertyOptional({
    description:
      '`rank / 순위 대상 수`. `0.12` 는 상위 12% 다. 순위가 없으면 `null`.',
    example: 0.34,
    nullable: true,
  })
  percentile!: number | null;

  @ApiProperty({
    description: '순위에 들기까지 남은 정산 건수. 이미 순위가 있으면 `0`.',
    example: 8,
  })
  toRankedBets!: number;

  @ApiPropertyOptional({
    description:
      '바로 위 순위의 행. **`items` 와 같은 스키마**라 화면이 지표별 비교 코드를 한 벌만 ' +
      '쓴다. 1위이거나 순위가 없으면 `null`.',
    type: RankingItemDto,
    nullable: true,
  })
  nextRank!: RankingItemDto | null;
}

/** 기간 전체 통계. 캐시된 배열에서 계산하므로 DB 를 다시 읽지 않는다. */
export class RankingSummaryDto {
  @ApiProperty({
    description: '최소 참여 건수를 적용하기 **전** 참여자 수',
    example: 122,
  })
  totalParticipants!: number;

  @ApiProperty({
    description: '순위에 든 참여자 수 (= `totalElements`)',
    example: 37,
  })
  rankedParticipants!: number;

  @ApiPropertyOptional({ description: '순위 대상 평균 적중률', nullable: true })
  averageHitRate!: number | null;

  @ApiPropertyOptional({
    description: '순위 대상 적중률 중앙값',
    nullable: true,
  })
  medianHitRate!: number | null;

  @ApiPropertyOptional({ description: '1위의 적중률', nullable: true })
  topHitRate!: number | null;

  @ApiProperty({
    description: '미달자를 **포함한** 전체 정산 건수',
    example: 1841,
  })
  totalSettledBets!: number;

  @ApiProperty({
    description: '미달자를 포함한 전체 투입',
    example: '18410000',
  })
  totalStakedPoint!: string;

  @ApiProperty({
    description: '미달자를 포함한 전체 지급',
    example: '17489500',
  })
  totalPayoutPoint!: string;
}

/** 개인 랭킹 · 연속 적중 랭킹의 페이지 응답. */
export class RankingsPageDto {
  @ApiProperty({ type: RankingItemDto, isArray: true })
  items!: RankingItemDto[];

  @ApiProperty({ description: '현재 페이지 (1부터)', example: 1 })
  page!: number;

  @ApiProperty({ description: '페이지 크기', example: 20 })
  size!: number;

  @ApiProperty({ description: '순위에 든 전체 건수', example: 37 })
  totalElements!: number;

  @ApiProperty({ description: '전체 페이지 수', example: 2 })
  totalPages!: number;

  @ApiPropertyOptional({
    description:
      '조회자 본인. **비로그인이거나 그 기간 참여가 0건이면 `null`** 이다. 참여는 했지만 ' +
      '하한에 못 미치면 `null` 이 아니라 `rank: null` 인 객체가 온다 — 두 상황을 같은 ' +
      '문구로 묶지 않는다.',
    type: RankingMeDto,
    nullable: true,
  })
  me!: RankingMeDto | null;

  @ApiProperty({
    description:
      '순위에 들기 위한 최소 정산 건수. **화면이 이 값을 그대로 문구에 적는다** — 안 적으면 ' +
      '"왜 내가 없지" 가 문의로 온다. 연속 적중 랭킹에서는 연속 길이의 하한이다.',
    example: 1,
  })
  minSettledBets!: number;

  @ApiProperty({ type: RankingSummaryDto })
  summary!: RankingSummaryDto;

  @ApiProperty({
    description:
      '집계 구간 시작 (포함, ISO 8601 UTC). 연속 적중 랭킹에서는 전 기간이다.',
  })
  periodStart!: string;

  @ApiProperty({ description: '집계 구간 끝 (제외, ISO 8601 UTC)' })
  periodEnd!: string;

  @ApiProperty({
    description:
      '이 응답을 만든 **스냅샷 시각**. `periodEnd` 와 다르다 — 캐시가 최대 20초 묵을 수 ' +
      '있어 화면이 "19:42 기준" 을 적을 수 있게 싣는다.',
  })
  asOf!: string;
}

/** 구단 랭킹 한 줄. 개인 랭킹과 **행의 의미가 다르다** (사람이 아니라 팀). */
export class TeamRankingItemDto {
  @ApiProperty({ example: 1 })
  rank!: number;

  @ApiProperty({ description: '구단 코드 (한글 축약명)', example: '한화' })
  teamCode!: string;

  @ApiProperty({ description: '이 기간에 참여한 회원 수', example: 7 })
  memberCount!: number;

  @ApiProperty({ example: 84 })
  settledBets!: number;

  @ApiProperty({ example: 51 })
  hitBets!: number;

  @ApiPropertyOptional({
    description:
      '**건수 가중** 적중률 (`Σ적중 / Σ정산`). 많이 베팅한 회원의 비중이 크다. ' +
      '기본 정렬 축이다.',
    example: 0.6071,
    nullable: true,
  })
  poolHitRate!: number | null;

  @ApiPropertyOptional({
    description:
      '**회원 1인 1표** 적중률 (회원별 적중률의 평균).\n\n' +
      '🔴 **팀원이 모두 같은 횟수를 참여하면 `poolHitRate` 와 수학적으로 같은 값이다** — ' +
      '`pool = Σ적중/(m·n)` 이고 `memberAvg = (h₁/n + … + hₘ/n)/m` 도 같은 식이 된다. ' +
      '둘이 갈리는 것은 **회원마다 참여 횟수가 다를 때뿐**이고, 그 편차가 작으면 차이도 ' +
      '반올림 수준이다.\n\n' +
      '그래서 현재 화면(S15P21A503-797)은 `poolHitRate` 하나만 그린다 — 같은 숫자를 두 번 ' +
      '보여 주면 어느 쪽을 믿어야 할지 멈칫하게 된다. 이 값은 계산 비용이 0 이라 계속 ' +
      '내려주며, 참여 편차가 커지면 화면이 되살려 쓰면 된다.',
    example: 0.5482,
    nullable: true,
  })
  memberAvgHitRate!: number | null;

  @ApiProperty({ example: '840000' })
  stakedPoint!: string;

  @ApiProperty({ example: '902000' })
  payoutPoint!: string;

  @ApiProperty({ example: '62000' })
  netProfitPoint!: string;

  @ApiPropertyOptional({ example: 0.0738, nullable: true })
  roi!: number | null;
}

/** 구단 랭킹 응답. `me` 가 없고 `myTeam` 이 그 자리를 대신한다. */
export class TeamRankingsDto {
  @ApiProperty({ type: TeamRankingItemDto, isArray: true })
  items!: TeamRankingItemDto[];

  @ApiPropertyOptional({
    description:
      '조회자의 응원 구단 코드. 화면이 그 행을 강조한다. 비로그인·미선택이면 `null`.',
    example: 'LG',
    nullable: true,
  })
  myTeam!: string | null;

  @ApiProperty({
    description:
      '팀이 순위에 들기 위한 최소 정산 건수. **참여 회원 1명 이상**이라는 조건이 함께 걸린다.\n\n' +
      '⚠️ 회원 하한은 원래 2 였다 — 한 사람이 운 좋은 팀이 1위가 되면 구단 랭킹이 아니라 그 ' +
      '사람 랭킹이기 때문이다. 유저테스트 기간 동안만 1 로 완화했다 (S15P21A503-855).',
    example: 1,
  })
  minSettledBets!: number;

  @ApiProperty({ description: '집계 구간 시작 (포함, ISO 8601 UTC)' })
  periodStart!: string;

  @ApiProperty({ description: '집계 구간 끝 (제외, ISO 8601 UTC)' })
  periodEnd!: string;

  @ApiProperty({ description: '스냅샷 시각 (ISO 8601 UTC)' })
  asOf!: string;
}
