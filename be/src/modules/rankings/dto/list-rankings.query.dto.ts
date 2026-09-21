import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  RANKING_METRICS,
  RANKING_PERIODS,
  RankingMetric,
  RankingPeriod,
} from '../ranking-board';

/**
 * 개인 랭킹 목록 조회 쿼리.
 *
 * 기본값은 적중률(`HIT_RATE`) × 주간(`WEEKLY`)이다. 수익률은 소수의 적중자가 크게
 * 가져가는 도메인 특성상 기본 지표로 적합하지 않고, 일간은 참여자가 적어 빈 표가
 * 자주 나온다 (계획서 §3-3).
 */
export class ListRankingsQueryDto {
  @ApiPropertyOptional({
    description: '랭킹 산정 지표',
    enum: RANKING_METRICS,
    default: 'HIT_RATE',
  })
  @IsOptional()
  @IsIn(RANKING_METRICS)
  metric: RankingMetric = 'HIT_RATE';

  @ApiPropertyOptional({
    description: '집계 기간',
    enum: RANKING_PERIODS,
    default: 'WEEKLY',
  })
  @IsOptional()
  @IsIn(RANKING_PERIODS)
  period: RankingPeriod = 'WEEKLY';

  @ApiPropertyOptional({
    description: '페이지 번호 (1부터)',
    default: 1,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    description: '페이지 크기',
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  size: number = 20;
}

/**
 * 연속 적중 랭킹 조회 쿼리.
 *
 * `period` (기간) 파라미터가 없다. "현재 연속" 은 기간을 자르는 순간 의미가
 * 사라지기 때문이다.
 */
export class ListStreaksQueryDto {
  @ApiPropertyOptional({
    description: '페이지 번호 (1부터)',
    default: 1,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    description: '페이지 크기',
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  size: number = 20;
}

/**
 * 구단 랭킹 조회 쿼리.
 *
 * 사람(userId)이 아니라 구단이 한 줄이라 페이지네이션(`page`, `size`)이 없다.
 * 10개 구단 전체를 한 번에 내려준다.
 */
export class ListTeamRankingsQueryDto {
  @ApiPropertyOptional({
    description: '집계 기간',
    enum: RANKING_PERIODS,
    default: 'WEEKLY',
  })
  @IsOptional()
  @IsIn(RANKING_PERIODS)
  period: RankingPeriod = 'WEEKLY';
}
