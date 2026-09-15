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
 * 목록 정렬 키 (S15P21A503-584).
 *
 * `closesAt` 은 단순 오름차순이 아니라 **복합 정렬**이다 — 참여 가능한 것 먼저(마감 임박순),
 * 그다음 나머지(마감 내림차순). 단순 오름차순이면 가장 오래전에 끝난 경기가 1번째로 온다.
 */
export const EVENT_SORTS = ['closesAt', 'createdAt'] as const;
export type EventSort = (typeof EVENT_SORTS)[number];

/**
 * 달력 날짜 **모양**만 본다 (S15P21A503-583).
 *
 * ⚠️ `2026-02-31` 처럼 **없는 날짜는 여기서 못 거른다.** 실존 여부와 `from ≤ to` 는
 * 두 필드를 함께 봐야 하는 판정이라 서비스가 본다 (`buildStartsAtRange`).
 */
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 이벤트 목록 조회 쿼리 DTO.
 *
 * `status` · `q` · `from` · `to` 는 전부 선택이고 **서로 AND 로 묶인다.**
 *
 * 정렬 기본값은 **경로마다 다르다** — 공개 목록은 `closesAt`, 관리자 목록은 `createdAt` 이다
 * (S15P21A503-584). 그래서 여기에 `default` 를 적지 않는다. 적으면 DTO 가 값을 채워 버려
 * 호출자가 자기 기본값을 정할 수 없다.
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
      '**기본값은 경로마다 다르다** — 공개 목록은 `closesAt`, 관리자 목록은 `createdAt` 이다.\n\n' +
      '`closesAt` 은 단순 오름차순이 아니다. **참여 가능한 것이 먼저 오고**(마감 임박순), ' +
      '그다음 나머지가 마감 내림차순(최근에 끝난 것 먼저)으로 붙는다. 마감 시각이 같으면 ' +
      '**참여자가 많은 쪽**이 위다.',
    enum: EVENT_SORTS,
  })
  @IsOptional()
  @IsIn(EVENT_SORTS)
  sort?: EventSort;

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
