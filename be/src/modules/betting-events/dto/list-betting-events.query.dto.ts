/**
 * @file list-betting-events.query.dto.ts
 * @description 베팅 이벤트 목록 조회 쿼리 파라미터 DTO.
 * 페이지 번호, 페이지 크기 및 상태 필터링 조건을 검증한다.
 */

import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared';

/** 기본 페이지 번호 (1-indexed). */
export const DEFAULT_PAGE = 1;
/** 기본 페이지 크기. */
export const DEFAULT_SIZE = 20;
/** 페이지당 최대 조회 가능 건수. */
export const MAX_SIZE = 100;

/**
 * 이벤트 목록 조회 쿼리 DTO.
 * 정렬은 createdAt 내림차순으로 고정된다.
 */
export class ListBettingEventsQueryDto {
  @ApiPropertyOptional({
    description: '1부터 시작한다. 0 이나 음수는 400 이다.',
    default: DEFAULT_PAGE,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description: '한 페이지 건수.',
    default: DEFAULT_SIZE,
    minimum: 1,
    maximum: MAX_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_SIZE)
  size?: number;

  @ApiPropertyOptional({
    description:
      '생략하면 전 상태를 돌려준다. **판정은 파생 상태 기준**이다 — 화면 마감이 지난 ' +
      '`OPEN` 행은 `CLOSED` 로 조회된다. 그래야 필터와 응답의 `status` 가 어긋나지 않는다.',
    enum: BETTING_EVENT_STATUSES,
  })
  @IsOptional()
  @IsIn(BETTING_EVENT_STATUSES)
  status?: BettingEventStatus;
}
