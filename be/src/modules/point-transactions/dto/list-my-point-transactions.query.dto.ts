import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { POINT_DIRECTIONS, POINT_TRANSACTION_STATUSES } from '@app/shared';
import type { PointDirection, PointTransactionStatus } from '@app/shared';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
  MAX_SIZE,
} from './list-my-withdrawals.query.dto';

/**
 * 화면의 자산 축.
 *
 * **`@app/shared` 에 두지 않는다.** 저 패키지는 원장·체인이 실제로 저장하는 값의 정본인데,
 * 이 축은 저장되는 값이 아니라 **화면이 표를 나누는 방식**이다(`fe` 의 `HISTORY_ASSETS`).
 * 서버는 호환을 위해 받아 줄 뿐 원장에 `asset` 컬럼이 없다.
 */
export const ASSETS = ['POINT', 'MILEAGE'] as const;
export type Asset = (typeof ASSETS)[number];

/** 검색어 길이 상한. `txHash` 가 66자라 그보다 긴 입력은 어차피 아무것도 못 맞춘다. */
export const MAX_KEYWORD_LENGTH = 66;

/**
 * 내 포인트 원장 조회 쿼리 (S15P21A503-205).
 *
 * **다섯 축이 전부 선택이고, 빠진 축은 "전체" 다.** 조건을 값으로 만들지 않는다 — 프론트가
 * 조건 없는 축을 아예 보내지 않는 계약이라(`fe/docs/api/my-point-transactions.md` §2-1)
 * `ALL` 같은 특수값을 둘 이유가 없다.
 *
 * ## `asset` 과 `q` 가 여기 있는 이유
 *
 * 이 티켓의 완료 기준은 방향·상태까지다. 그런데 **안 받으면 무시되는 것이 아니라 400 이 된다** —
 * `bootstrap.ts` 의 전역 `ValidationPipe` 가 `forbidNonWhitelisted: true` 라서, 화면이 그 둘을
 * 실어 보내는 순간 `VALIDATION_FAILED` 가 나간다.
 *
 * ⚠️ **그 시점은 지금이 아니다.** 프론트가 두 소스를 합치는 임시 코드(`historySource.ts`)를
 * 쓰는 동안에는 이 경로를 `page`·`size`·`direction` 으로만 부르고 나머지 축은 로컬에서
 * 거른다. 400 은 **그 파일을 지우고 어댑터를 직접 부르는 순간**의 문제다 — 미리 받아 두어야
 * 그 전환이 서버 수정 없이 끝난다.
 *
 * 페이지 상수는 {@link ListMyWithdrawalsQueryDto} 것을 그대로 쓴다. 같은 원장을 같은 모양으로
 * 페이지 나누는 자리라 값이 갈라지면 안 된다.
 */
export class ListMyPointTransactionsQueryDto {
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
      '원장의 방향. **빠지면 충전·인출이 함께 온다.**\n\n' +
      '`GET /users/{userId}/withdrawals` 는 `WITHDRAW` 로 고정된 목록이라 같은 줄을 두 경로에서 볼 수 ' +
      '있다. 의도된 중복이다 — 인출 화면은 인출만 보고, 지갑 내역 표는 통합을 본다.',
    enum: POINT_DIRECTIONS,
  })
  @IsOptional()
  @IsIn(POINT_DIRECTIONS)
  direction?: PointDirection;

  @ApiPropertyOptional({
    description:
      '원장에 저장된 상태. 빠지면 전 상태가 온다.\n\n' +
      '**값 하나가 방향에 종속된다** — `PAID` 는 충전에만, `BURNED` 는 인출에만 나온다. ' +
      '그래서 `?status=PAID&direction=WITHDRAW` 처럼 겹칠 수 없는 조합은 **400 이 아니라 ' +
      '빈 목록**이다. 두 파라미터는 필터 축이고, 교집합이 비는 것은 오류가 아니다.',
    enum: POINT_TRANSACTION_STATUSES,
  })
  @IsOptional()
  @IsIn(POINT_TRANSACTION_STATUSES)
  status?: PointTransactionStatus;

  @ApiPropertyOptional({
    description:
      '자산 축. **`MILEAGE` 는 빈 목록이다.**\n\n' +
      '이 표의 줄은 전부 포인트다 — 마일리지는 원장을 두지 않기로 했고(ADR-0008) 적립은 ' +
      '`mileage_grants` 라는 다른 표에 있다. 그러므로 0건은 오답이 아니라 사실이다. ' +
      '마일리지 적립 내역은 별도 경로로 낸다.',
    enum: ASSETS,
  })
  @IsOptional()
  @IsIn(ASSETS)
  asset?: Asset;

  @ApiPropertyOptional({
    description:
      '금액 또는 트랜잭션 해시로 좁힌다. 빠지면 좁히지 않는다.\n\n' +
      '- 트랜잭션 해시는 **부분 일치**다(대소문자 무시). `0xab` 로 앞자리만 넣어도 걸린다\n' +
      '- 숫자만 넣으면 **금액 완전 일치**를 함께 본다 — `10000` 은 10,000P 짜리 줄을 찾는다\n\n' +
      '⚠️ **금액은 부분 일치가 아니다.** `100` 으로 `10000` 을 찾을 수 없다. `amount` 가 ' +
      'BIGINT 컬럼이라 문자열 부분 일치를 걸려면 캐스팅이 필요한데, 이 목록의 조회·집계·' +
      '페이지네이션이 전부 Prisma 위에 있어 그 한 조건 때문에 raw SQL 을 들이지 않았다.',
    maxLength: MAX_KEYWORD_LENGTH,
    example: '10000',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_KEYWORD_LENGTH)
  q?: string;
}
