import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { BET_STATUSES } from '@app/shared';
import type { BetStatus } from '@app/shared';

/** 기본 페이지 번호 (1-indexed). */
export const DEFAULT_PAGE = 1;
/** 기본 페이지 크기. */
export const DEFAULT_SIZE = 20;
/** 페이지당 최대 조회 가능 건수. */
export const MAX_SIZE = 100;

/**
 * 내 참여·수령 목록 조회 쿼리 (S15P21A503-196, S15P21A503-205 가 `status` 를 열었다).
 *
 * ## `status` 는 **베팅 상태**이지 수령 상태가 아니다
 *
 * `-196` 은 이 목록을 `CONFIRMED` 로 고정했다. 수령할 수 있는 것만 따로 보려는 목적이었고,
 * 그 목적은 **`?status=CONFIRMED` 로 그대로 남는다.** `-205` 가 필터를 연 이유는 완료 기준 ④
 * (참여 이력 전체)가 `QUEUED`·`REJECTED` 까지 요구하기 때문이다 — 그 둘이 안 보이면 사용자는
 * 포인트가 빠진 채 기록이 없는 구간을 만난다.
 *
 * ⚠️ **수령 상태(`claimStatus`)로는 거를 수 없다.** 그것은 저장값이 아니라 응답 시점 파생값이고,
 * `?claimStatus=CLAIMING` 같은 폴링을 허용하면 **확정되는 순간 그 행이 응답에서 사라져**
 * 프론트가 "사라졌으니 성공" 이라고 추측해야 한다. 폴링은 단건 조회
 * (`GET /users/{userId}/claims/{eventId}`)가 맡는다.
 *
 * 정렬은 베팅 최신순 고정이다.
 */
export class ListMyClaimsQueryDto {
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
      '베팅의 처리 상태. **빠지면 세 상태가 함께 온다.**\n\n' +
      '- `QUEUED` — 접수됐고 아직 체인에서 결말이 안 났다. **포인트가 예약으로 잠겨 있다** ' +
      '(총액은 그대로이고 가용액만 줄어 있다)\n' +
      '- `CONFIRMED` — 체결됐다. `-196` 이 보던 범위가 이것이다\n' +
      '- `REJECTED` — 안 들어갔고 **예약이 풀렸다** — 가용액이 되돌아온다. **만료도 여기에 들어간다**\n\n' +
      '운송 중간 상태(편성·제출·채굴)는 이 축에 없다 — 세 종뿐이다.',
    enum: BET_STATUSES,
  })
  @IsOptional()
  @IsIn(BET_STATUSES)
  status?: BetStatus;
}
