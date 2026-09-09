import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** 기본 페이지 번호 (1-indexed). */
export const DEFAULT_PAGE = 1;
/** 기본 페이지 크기. */
export const DEFAULT_SIZE = 20;
/** 페이지당 최대 조회 가능 건수. */
export const MAX_SIZE = 100;

/**
 * 내 인출 내역 조회 쿼리 (S15P21A503-199).
 *
 * **상태 필터를 두지 않는다.** 이 목록은 "내 인출 내역" 화면 하나를 채우는 것이 목적이라
 * 전 상태가 함께 보여야 한다. 그리고 `?status=REQUESTED` 로 폴링하면 **확정되는 순간 그 행이
 * 응답에서 사라져** 프론트가 "사라졌으니 성공" 이라고 추측해야 한다 — 폴링은 단건 조회
 * (`GET /users/{userId}/withdrawals/{id}`)가 맡는다.
 *
 * 정렬은 신청 최신순 고정이다.
 */
export class ListMyWithdrawalsQueryDto {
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
}
