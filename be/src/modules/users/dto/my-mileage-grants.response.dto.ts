import { ApiProperty } from '@nestjs/swagger';

/**
 * 내 마일리지 적립 한 건 (S15P21A503-205).
 *
 * ## 적립은 **베팅 한 건에 한 줄**이다
 *
 * `mileage_grants.betId` 가 UNIQUE 라 같은 베팅으로 두 번 쌓이지 않는다. 인덱서가 로그를
 * 다시 읽어도 중복이 생기지 않는 구조이고, 그래서 이 목록에는 취소·정정 줄이 없다.
 *
 * **금액은 적립 시점 스냅샷이다.** 적립률이 바뀌어도 지난 줄이 따라 변하지 않는다.
 */
export class MyMileageGrantItemDto {
  @ApiProperty({
    description:
      '적립 줄의 ID. **문자열이다** — BIGINT 라 정밀도를 잃지 않게 한다.',
    example: '42',
  })
  id!: string;

  @ApiProperty({
    description:
      '적립된 마일리지. 정수 문자열이다. **베팅액의 10% 를 적립 시점에 계산해 둔 값**이라 ' +
      '적립률이 바뀌어도 지난 줄은 그대로다.',
    example: '100',
  })
  amount!: string;

  @ApiProperty({
    description:
      '적립을 만든 베팅의 ID. **베팅 한 건에 적립 한 줄**이다(UNIQUE).',
    example: '17',
  })
  betId!: string;

  @ApiProperty({
    description:
      '그 베팅이 걸린 경기의 제목. 화면이 "무엇으로 쌓였나" 를 그린다.',
    example: '9/5 두산 vs LG',
  })
  eventTitle!: string;

  @ApiProperty({
    description: '적립된 시각 (ISO 8601). 목록은 이 값의 내림차순이다.',
    example: '2026-09-08T01:41:12.482Z',
  })
  createdAt!: string;
}

/**
 * 내 마일리지 적립 내역 페이지 (S15P21A503-205).
 *
 * 페이지 정보는 `data` 안에 들어간다 — 봉투의 형제가 아니다(`api_convention` §7).
 *
 * **잔액이 없다.** 정본은 `GET /api/v1/users/{userId}` 의 `mileageBalance` 다. 그리고 이 목록의 합이
 * 잔액과 같지 않다 — **쓴 만큼이 빠져 있기 때문이다.** 나간 쪽은 둘이다 — 응모는
 * `GET /users/{userId}/entries`, NFT 발행은 `nft_mints.spentMileage` (ADR-0016).
 */
export class MyMileageGrantsPageDto {
  @ApiProperty({ type: [MyMileageGrantItemDto], description: '적립 최신순' })
  items!: MyMileageGrantItemDto[];

  @ApiProperty({ description: '요청한 페이지 번호 (1-indexed).', example: 1 })
  page!: number;

  @ApiProperty({ description: '요청한 페이지 크기.', example: 20 })
  size!: number;

  @ApiProperty({ description: '내 적립 줄 전체 건수.', example: 37 })
  totalElements!: number;

  @ApiProperty({
    description:
      '전체 페이지 수. **0건이면 0 이다** — 1 로 두면 화면이 "1페이지 중 1페이지" 라면서 ' +
      '목록은 비게 되고, 쪽 버튼을 감출 근거가 사라진다.',
    example: 2,
  })
  totalPages!: number;
}
