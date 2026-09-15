/**
 * @file list-betting-events.query.dto.ts
 * @description 베팅 이벤트 목록 조회 쿼리 파라미터 DTO.
 * 페이지 번호, 페이지 크기, 상태 · 키워드 · 경기일 범위 필터링 조건을 검증한다.
 */

import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared';

/** 기본 페이지 번호 (1-indexed). */
export const DEFAULT_PAGE = 1;
/** 기본 페이지 크기. */
export const DEFAULT_SIZE = 20;
/** 페이지당 최대 조회 가능 건수. */
export const MAX_SIZE = 100;
/** 키워드 길이 상한. title 이 VarChar(200) 이라 그보다 긴 검색어는 어차피 0건이다. */
export const MAX_QUERY_LENGTH = 200;

/**
 * 달력 날짜 **모양**만 본다 (S15P21A503-583).
 *
 * ⚠️ `2026-02-31` 처럼 **없는 날짜는 여기서 못 거른다.** 실존 여부와 `from ≤ to` 는
 * 두 필드를 함께 봐야 하는 판정이라 서비스가 본다 (`buildStartsAtRange`).
 */
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 이벤트 목록 조회 쿼리 DTO.
 * 정렬은 createdAt 내림차순으로 고정된다.
 *
 * `status` · `q` · `from` · `to` 는 전부 선택이고 **서로 AND 로 묶인다.**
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

  @ApiPropertyOptional({
    description:
      '제목(`title`) 부분 일치. **대소문자를 가리지 않는다.** 생략하면 걸지 않는다. ' +
      '설명·팀명은 보지 않는다 — 자동 생성 이벤트는 제목에 팀명이 들어 있다.',
    maxLength: MAX_QUERY_LENGTH,
    example: '한화',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_QUERY_LENGTH)
  q?: string;

  @ApiPropertyOptional({
    description:
      '경기 시작일 하한. **KST 달력 날짜**이고 그날 00:00:00 KST 부터 포함한다. ' +
      '`to` 없이 단독으로 쓸 수 있다.',
    example: '2026-09-14',
    format: 'date',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE, { message: 'from must be formatted as YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({
    description:
      '경기 시작일 상한. **KST 달력 날짜**이고 그날 23:59:59.999 KST 까지 포함한다. ' +
      '`from` 없이 단독으로 쓸 수 있다.',
    example: '2026-09-14',
    format: 'date',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE, { message: 'to must be formatted as YYYY-MM-DD' })
  to?: string;
}
