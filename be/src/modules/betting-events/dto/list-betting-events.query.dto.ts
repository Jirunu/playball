import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared';

/** `docs/api_convention.md` §7. 페이지는 **1부터**다 — 0-based 로 착각하면 400 이 난다. */
export const DEFAULT_PAGE = 1;
export const DEFAULT_SIZE = 20;

/**
 * 한 번에 가져갈 수 있는 최대 건수.
 *
 * 컨벤션 문서가 *"최대 100 은 백엔드에 목록 DTO 가 생길 때 들어간다"* 로 미뤄 둔 값이고,
 * 이 파일이 그 자리다. 상한이 없으면 `?size=100000` 한 번에 목록 전체가 딸려 나온다.
 */
export const MAX_SIZE = 100;

/**
 * 이벤트 목록 조회 조건.
 *
 * `@Type(() => Number)` 이 필요한 이유 — 쿼리스트링은 전부 문자열로 도착한다. 전역
 * `ValidationPipe` 의 `transform: true` 가 이 데코레이터를 보고 숫자로 바꾼다.
 *
 * `sort` 파라미터는 두지 않는다. 정렬은 `createdAt` 내림차순 고정이다(컨벤션 §7).
 *
 * > 여기 **없는** 파라미터를 보내면 무시되는 게 아니라 400 이다 — `bootstrap.ts` 의
 * > `forbidNonWhitelisted: true`. `pageSize` 처럼 이름을 잘못 안 클라이언트가 조용히
 * > 기본값으로 동작하는 대신 즉시 드러난다.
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
