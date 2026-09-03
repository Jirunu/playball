import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** 기본 임계. 인덱서 폴링 주기와 확정 블록 대기(기본 5블록)를 넉넉히 넘긴 값이다. */
export const DEFAULT_STALE_MINUTES = 10;

/**
 * 장기 잔류 대기 건 조회 조건.
 *
 * `@Type(() => Number)` 이 필요한 이유 — 쿼리스트링은 전부 문자열로 도착한다.
 * 전역 `ValidationPipe` 의 `transform: true` 가 이 데코레이터를 보고 숫자로 바꾼다.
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
