/**
 * @file stale-pending-events.query.dto.ts
 * @description 장기 미채굴 생성 대기 이벤트 조회 쿼리 DTO.
 * 채굴 지연 판단 기준 시간(staleMinutes)을 검증한다.
 */

import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** 기본 지연 판단 임계 시간 (분 단위). */
export const DEFAULT_STALE_MINUTES = 10;

/**
 * 장기 미체결 대기 이벤트 조회 쿼리 DTO.
 */
export class StalePendingEventsQueryDto {
  @ApiPropertyOptional({
    description:
      '이 분(minute) 수보다 오래된 대기 줄만 본다. 방금 만들어 아직 채굴되지 않은 정상 건을 걸러낸다.',
    default: DEFAULT_STALE_MINUTES,
    minimum: 1,
    maximum: 10080,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  // 상한 7일. 그보다 오래된 것을 걸러낼 이유가 없고, 뒤집힌 값이 들어오면 아무것도 안 나와
  // "문제가 없다" 로 오해하게 된다.
  @Max(10080)
  staleMinutes?: number;
}
