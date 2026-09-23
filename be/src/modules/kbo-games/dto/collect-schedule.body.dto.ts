/**
 * @file collect-schedule.body.dto.ts
 * @description 관리자 수동 일정 수집 요청 DTO.
 */

import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';
import { CALENDAR_DATE } from './list-kbo-games.query.dto';

/**
 * 수동 일정 수집 요청 (S15P21A503-863).
 *
 * **쿼리가 아니라 바디다.** 목록 조회(`ListKboGamesQueryDto`)는 읽기라 쿼리였지만 이쪽은
 * 동작을 일으키는 경로다.
 *
 * 정규식은 `list-kbo-games.query.dto.ts` 의 것을 **가져다 쓴다.** 같은 모듈 안에 세 번째
 * 복제본을 만들면 형식 규칙이 바뀔 때 한 곳만 고쳐지고 그 한 곳은 아무도 안 본다.
 */
export class CollectScheduleBodyDto {
  @ApiPropertyOptional({
    description:
      '수집할 **KST 달력 날짜**(`YYYY-MM-DD`). 생략하면 오늘이다.\n\n' +
      '⚠️ **미래 날짜를 채워도 베팅 이벤트를 만들 수 있게 되지는 않는다** — ' +
      '`GET /admin/kbo-games` 가 그 경기들을 `TOO_EARLY` 로 막는다(S15P21A503-862). ' +
      '이 API 는 **줄을 채울 뿐**이다.',
    example: '2026-09-23',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE, {
    message: 'date 는 YYYY-MM-DD 형식이어야 합니다.',
  })
  date?: string;
}
