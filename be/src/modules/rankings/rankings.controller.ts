/**
 * @file rankings.controller.ts
 * @description 랭킹 조회 API 컨트롤러. 개인·연속 적중·구단 세 경로를 연다.
 *
 * 세 경로 모두 **비로그인 200** 이고, 토큰이 실려 오면 개인 필드(`me` · `myTeam`)를 채운다.
 * 도메인 계산은 `ranking-board.ts`, 질의·캐시는 `rankings.service.ts` 가 하고 여기서는
 * **도메인 모델을 응답 DTO 로 옮기는 일만** 한다.
 */

import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { MaybeCurrentUser } from '../../common/auth/maybe-current-user.decorator';
import { OptionalAuth } from '../../common/auth/optional-auth.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { canonicalTeam } from './ranking-board';
import type { Board, MeEntry, RankedEntry, TeamBoard } from './ranking-board';
import type { BoardResult } from './rankings.service';
import {
  ListRankingsQueryDto,
  ListStreaksQueryDto,
  ListTeamRankingsQueryDto,
} from './dto/list-rankings.query.dto';
import {
  RankingItemDto,
  RankingMeDto,
  RankingsPageDto,
  TeamRankingsDto,
} from './dto/rankings.response.dto';
import { RankingsService } from './rankings.service';

/**
 * 순위표 한 줄을 응답 DTO 로 옮긴다.
 *
 * 🔴 **금액은 여기서 문자열이 된다.** `ResponseInterceptor` 가 `bigint` 를 직렬화해 주긴
 * 하지만, DTO 타입이 `string` 이라 변환을 여기서 해야 타입이 정직해진다 — 저장소의 다른
 * 모듈(`claims.service.ts` 등)과 같은 방식이다.
 */
function toItemDto(entry: RankedEntry): RankingItemDto {
  return {
    rank: entry.rank,
    userId: entry.userId.toString(),
    nickname: entry.nickname,
    // 🔴 구단 순위의 `teamCode` 와 같은 표기로 맞춘다 (`canonicalTeam` 참고).
    supportedTeam: canonicalTeam(entry.supportedTeam),
    joinedAt: entry.joinedAt.toISOString(),
    cardImageCid: entry.cardImageCid,
    settledBets: entry.settledBets,
    hitBets: entry.hitBets,
    missBets: entry.missBets,
    hitRate: entry.hitRate,
    stakedPoint: entry.staked.toString(),
    payoutPoint: entry.payout.toString(),
    netProfitPoint: entry.netProfit.toString(),
    avgStakePoint: entry.avgStake.toString(),
    hitStakedPoint: entry.hitStaked.toString(),
    bestPayoutPoint: entry.bestPayout.toString(),
    roi: entry.roi,
    streak: entry.streak ?? 0,
    recentForm: entry.recentForm ?? [],
    firstSettledAt: entry.firstSettledAt.toISOString(),
    lastSettledAt: entry.lastSettledAt.toISOString(),
  };
}

/**
 * 조회자 본인의 자리.
 *
 * `rank` 가 `null` 일 수 있다는 점만 다르고 나머지 칸은 순위표와 같아서, 그 부분을
 * `toItemDto` 에 맡기고 `rank` 를 덮어쓴다 — 스무 줄짜리 매핑을 네 번 적지 않는다.
 */
function toMeDto(me: MeEntry): RankingMeDto {
  return {
    ...toItemDto({ ...me, rank: me.rank ?? 0 }),
    rank: me.rank,
    percentile: me.percentile,
    toRankedBets: me.toRankedBets,
    nextRank: me.nextRank === null ? null : toItemDto(me.nextRank),
  };
}

/** 개인·연속 적중 랭킹이 공유하는 봉투 조립. 둘의 응답 모양이 같다. */
function toPageDto(result: BoardResult<Board>): RankingsPageDto {
  const { board } = result;

  return {
    items: board.items.map(toItemDto),
    page: board.page,
    size: board.size,
    totalElements: board.totalElements,
    totalPages: board.totalPages,
    me: board.me === null ? null : toMeDto(board.me),
    minSettledBets: board.minSettledBets,
    summary: {
      totalParticipants: board.summary.totalParticipants,
      rankedParticipants: board.summary.rankedParticipants,
      averageHitRate: board.summary.averageHitRate,
      medianHitRate: board.summary.medianHitRate,
      topHitRate: board.summary.topHitRate,
      totalSettledBets: board.summary.totalSettledBets,
      totalStakedPoint: board.summary.totalStaked.toString(),
      totalPayoutPoint: board.summary.totalPayout.toString(),
    },
    periodStart: result.periodStart.toISOString(),
    periodEnd: result.periodEnd.toISOString(),
    asOf: result.asOf.toISOString(),
  };
}

function toTeamsDto(result: BoardResult<TeamBoard>): TeamRankingsDto {
  const { board } = result;

  return {
    items: board.items.map((team) => ({
      rank: team.rank,
      teamCode: team.teamCode,
      memberCount: team.memberCount,
      settledBets: team.settledBets,
      hitBets: team.hitBets,
      poolHitRate: team.poolHitRate,
      memberAvgHitRate: team.memberAvgHitRate,
      stakedPoint: team.staked.toString(),
      payoutPoint: team.payout.toString(),
      netProfitPoint: team.netProfit.toString(),
      roi: team.roi,
    })),
    myTeam: board.myTeam,
    minSettledBets: board.minSettledBets,
    periodStart: result.periodStart.toISOString(),
    periodEnd: result.periodEnd.toISOString(),
    asOf: result.asOf.toISOString(),
  };
}

/**
 * 랭킹 조회 컨트롤러.
 *
 * 클래스 단위 `@OptionalAuth()` 로 비로그인 조회를 허용하되 토큰이 실려 오면 검증한다.
 * 잘못된 토큰은 익명이 아니라 401 이다 — `BettingEventsController` 와 같은 배선이다.
 *
 * `@ApiBearerAuth()` 가 함께 붙은 것은 **모순이 아니다.** 인증 강제는 가드가 하고, 이 데코레이터는
 * Swagger UI 가 이 경로에 `Authorization` 헤더를 싣게 한다. 없으면 Authorize 를 채워도
 * `me` 가 늘 `null` 로 보인다 (S15P21A503-634 가 같은 함정을 기록해 뒀다).
 */
@ApiTags('rankings')
@ApiBearerAuth()
@Controller('rankings')
@OptionalAuth()
export class RankingsController {
  constructor(private readonly rankingsService: RankingsService) {}

  /**
   * 개인 랭킹 조회.
   *
   * @param query 지표·기간·페이지
   * @param user 조회자. 비로그인이면 `null` 이고 `me` 가 채워지지 않는다
   * @returns 순위표 페이지
   */
  @Get()
  @ApiOperation({
    summary: '개인 랭킹 조회 (공개)',
    description:
      '적중률·수익률·순수익을 일간·주간·시즌으로 줄 세운다. **로그인 없이 부를 수 있고**, ' +
      '토큰이 실려 오면 봉투의 `me` 에 내 자리가 실린다.\n\n' +
      '🔴 `me` 는 **세 갈래**다 — `null`(비로그인 또는 그 기간 참여 0건) / `rank: null` 인 ' +
      '객체(참여는 했으나 하한 미달, **통계는 살아 있다**) / 순위 있음. 앞의 둘을 같은 ' +
      '문구로 묶으면 "N건 더 참여하면 순위에 들어갑니다" 를 만들 수 없다.\n\n' +
      '⚠️ 응답은 최대 60초 묵은 캐시다. `periodEnd` 가 아니라 **`asOf`** 가 스냅샷 시각이니 ' +
      '화면은 그것을 적는다.',
  })
  @ApiEnvelope(RankingsPageDto, { description: '조회 성공' })
  @ApiErrorEnvelope(
    400,
    '`metric`·`period` 가 정의되지 않은 값이거나 `size` 가 100 을 넘었다',
  )
  @ApiErrorEnvelope(401, '토큰을 실어 보냈는데 만료됐거나 위조됐다')
  async listRankings(
    @Query() query: ListRankingsQueryDto,
    @MaybeCurrentUser() user: AuthenticatedUser | null,
  ): Promise<RankingsPageDto> {
    return toPageDto(
      await this.rankingsService.getRankings(
        query.metric,
        query.period,
        query.page,
        query.size,
        viewerIdOf(user),
      ),
    );
  }

  /**
   * 연속 적중 랭킹 조회.
   *
   * @param query 페이지
   * @param user 조회자. 비로그인이면 `null`
   * @returns 순위표 페이지
   */
  @Get('streaks')
  @ApiOperation({
    summary: '연속 적중 랭킹 조회 (공개)',
    description:
      '현재 몇 연승 중인지로 줄 세운다. **기간 파라미터가 없다** — "현재 연속" 은 기간을 ' +
      '자르는 순간 뜻이 사라진다.\n\n' +
      '봉투의 `minSettledBets` 는 여기서 **연속 길이의 하한**이다 (1연승은 연속이 아니다).\n\n' +
      '🔴 통계 칸(적중률·투입·회수)도 **전 기간**으로 집계한다 — 시즌으로 자르면 해가 바뀌는 ' +
      '순간 지난해 연승자의 줄이 사라져, 연속은 살아 있는데 표에서 없어진다. 그래서 ' +
      '`periodStart` 가 `1970-01-01` 이다.',
  })
  @ApiEnvelope(RankingsPageDto, { description: '조회 성공' })
  @ApiErrorEnvelope(
    400,
    '`size` 가 100 을 넘었거나 정의되지 않은 파라미터가 실렸다',
  )
  @ApiErrorEnvelope(401, '토큰을 실어 보냈는데 만료됐거나 위조됐다')
  async listStreaks(
    @Query() query: ListStreaksQueryDto,
    @MaybeCurrentUser() user: AuthenticatedUser | null,
  ): Promise<RankingsPageDto> {
    return toPageDto(
      await this.rankingsService.getStreaks(
        query.page,
        query.size,
        viewerIdOf(user),
      ),
    );
  }

  /**
   * 구단 랭킹 조회.
   *
   * @param query 기간
   * @param user 조회자. 비로그인이면 `null` 이고 `myTeam` 이 채워지지 않는다
   * @returns 구단 순위
   */
  @Get('teams')
  @ApiOperation({
    summary: '구단 랭킹 조회 (공개)',
    description:
      '응원 구단별로 줄 세운다. **행의 의미가 개인 랭킹과 다르다** (사람이 아니라 팀).\n\n' +
      '🔴 적중률이 **두 가지**로 온다 — `poolHitRate`(건수 가중, 기본 정렬)와 ' +
      '`memberAvgHitRate`(회원 1인 1표). 한 회원이 많이 베팅한 팀에서 두 값이 크게 갈리며 ' +
      '어느 하나가 옳지 않아 둘 다 내려준다. **화면은 어느 쪽을 보여주는지 열 제목에 ' +
      '드러내야 한다.**\n\n' +
      '`me` 가 없고 `myTeam` 이 그 자리를 대신한다 — 화면이 내 구단 행을 강조한다. ' +
      '페이지네이션도 없다 (구단이 10개뿐이다).',
  })
  @ApiEnvelope(TeamRankingsDto, { description: '조회 성공' })
  @ApiErrorEnvelope(400, '`period` 가 정의되지 않은 값이다')
  @ApiErrorEnvelope(401, '토큰을 실어 보냈는데 만료됐거나 위조됐다')
  async listTeamRankings(
    @Query() query: ListTeamRankingsQueryDto,
    @MaybeCurrentUser() user: AuthenticatedUser | null,
  ): Promise<TeamRankingsDto> {
    return toTeamsDto(
      await this.rankingsService.getTeamRankings(
        query.period,
        viewerIdOf(user),
      ),
    );
  }
}

function viewerIdOf(user: AuthenticatedUser | null): bigint | null {
  return user === null ? null : BigInt(user.userId);
}
