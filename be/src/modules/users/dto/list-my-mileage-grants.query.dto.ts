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
 * 내 마일리지 적립 내역 조회 쿼리 (S15P21A503-205).
 *
 * **상태 필터를 두지 않는다.** 적립은 상태가 없다 — 인덱서가 `MileageGranted` 로그를 읽어
 * 한 줄 쓰면 그것으로 끝이고, 되돌리는 경로가 없다.
 *
 * **차감 내역이 여기 없다.** ADR-0008 이 마일리지 차감 원장을 두지 않기로 확정했다.
 * 나가는 경로는 **둘**이다 — 응모는 `GET /users/{userId}/entries` 가 수량과 단가로 역산하고,
 * NFT 발행은 `nft_mints.spentMileage` 에 스냅샷으로 남는다 (S15P21A503-760, ADR-0016).
 *
 * 정렬은 적립 최신순 고정이다. 페이지 상수를 다른 모듈에서 가져오지 않는다 —
 * `no-cross-module-import` 가 막고, 값이 같더라도 각 모듈이 자기 것을 갖는다.
 */
export class ListMyMileageGrantsQueryDto {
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
