/**
 * @file list-kbo-games.query.dto.ts
 * @description 관리자 경기 목록 조회 쿼리 DTO.
 */

import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';

/**
 * 달력 날짜 **모양**만 본다. `list-betting-events.query.dto.ts` 와 같은 정규식이다.
 *
 * ⚠️ `2026-02-31` 처럼 없는 날짜는 여기서 못 거른다 — `new Date()` 가 3월로 굴려 버려
 * **엉뚱한 날의 목록이 조용히 나간다.** 실존 여부는 서비스가 본다.
 */
export const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 관리자 경기 목록 조회 쿼리 (S15P21A503-862). */
export class ListKboGamesQueryDto {
  @ApiPropertyOptional({
    description:
      '조회할 **KST 달력 날짜**(`YYYY-MM-DD`). 생략하면 오늘이다.\n\n' +
      '⚠️ **열람용이다.** 일정 수집 잡이 하루치만 받으므로 오늘이 아닌 날짜는 대개 빈 ' +
      '목록이고, 있더라도 미래 날짜는 전부 `TOO_EARLY` 로 나온다. 임의 날짜를 채우는 것은 ' +
      'S15P21A503-863 의 수동 수집 API 다.',
    example: '2026-09-22',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE, {
    message: 'date 는 YYYY-MM-DD 형식이어야 합니다.',
  })
  date?: string;
}
