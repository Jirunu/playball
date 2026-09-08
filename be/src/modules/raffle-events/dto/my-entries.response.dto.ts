import { ApiProperty } from '@nestjs/swagger';
import { RAFFLE_EVENT_STATUSES } from '@app/shared';
import type { RaffleEventStatus } from '@app/shared';

/**
 * 내 응모 한 건 (S15P21A503-205, 완료 기준 ⑥).
 *
 * ## 여기가 마일리지의 **나간 쪽**이다
 *
 * ADR-0008 이 마일리지 차감 원장을 두지 않기로 확정해서, 얼마를 썼는지는 저장돼 있지 않다.
 * `quantity × entryPrice` 로 역산하고, 그 계산이 성립하는 것은 **`entryPrice` 가 불변**이기
 * 때문이다. 응모 이벤트가 만들어진 뒤 단가를 고치는 경로가 없다.
 */
export class MyRaffleEntryItemDto {
  @ApiProperty({
    description:
      '응모 줄의 ID. **문자열이다** — BIGINT 라 정밀도를 잃지 않게 한다.',
    example: '42',
  })
  id!: string;

  @ApiProperty({ description: '응모한 이벤트의 ID.', example: '7' })
  raffleEventId!: string;

  @ApiProperty({
    description: '응모한 이벤트의 제목.',
    example: '9월 프로야구 굿즈 응모',
  })
  raffleEventTitle!: string;

  @ApiProperty({
    description:
      '이번 응모에 넣은 엔트리 수. **`Int` 컬럼이라 number 다** — 금액이 아니라 개수다.',
    example: 3,
  })
  quantity!: number;

  @ApiProperty({
    description:
      '이 응모로 나간 마일리지. 정수 문자열이다.\\n\\n' +
      '⚠️ **저장된 값이 아니라 `quantity × entryPrice` 역산이다.** 마일리지 차감 원장을 두지 ' +
      '않기로 했고(ADR-0008), 단가가 불변이라 이 계산이 성립한다.',
    example: '300',
  })
  mileageSpent!: string;

  @ApiProperty({
    description: '응모 이벤트의 상태. 추첨은 `DRAWN` 에서만 끝나 있다.',
    enum: RAFFLE_EVENT_STATUSES,
    example: 'DRAWN',
  })
  raffleStatus!: RaffleEventStatus;

  @ApiProperty({
    description:
      '당첨됐나. **`null` 이 세 번째 값이다.**\\n\\n' +
      '- `true` / `false` — 추첨이 끝났고 결과가 났다\\n' +
      '- `null` — 아직 추첨 전이다 (`OPEN` · `CLOSED`)\\n\\n' +
      '`false` 는 "떨어졌다" 이지 "아직 모른다" 가 아니다. 둘을 같은 값으로 만들면 화면이 ' +
      '추첨 전 응모를 낙첨으로 그린다.',
    example: true,
    nullable: true,
  })
  isWinner!: boolean | null;

  @ApiProperty({
    description:
      '당첨된 상품 이름. 당첨이 아니거나 추첨 전이면 `null` 이다. 당첨 등수에 대응하는 ' +
      '`raffle_prizes` 줄에서 온다.',
    example: '두산 베어스 유니폼',
    nullable: true,
  })
  prizeName!: string | null;

  @ApiProperty({
    description: '응모한 시각 (ISO 8601). 목록은 이 값의 내림차순이다.',
    example: '2026-09-08T01:41:12.482Z',
  })
  createdAt!: string;
}

/**
 * 내 응모 이력 페이지 (S15P21A503-205).
 *
 * 페이지 정보는 `data` 안에 들어간다 — 봉투의 형제가 아니다(`api_convention` §7).
 *
 * **한 이벤트에 여러 줄이 있을 수 있다.** 응모는 나눠 넣을 수 있고 그때마다 줄이 하나씩
 * 생긴다. 당첨은 이벤트당 1인 1회라(`raffle_winners` UNIQUE) 같은 이벤트의 여러 줄이 같은
 * `isWinner` 를 갖는다.
 */
export class MyRaffleEntriesPageDto {
  @ApiProperty({ type: [MyRaffleEntryItemDto], description: '응모 최신순' })
  items!: MyRaffleEntryItemDto[];

  @ApiProperty({ description: '요청한 페이지 번호 (1-indexed).', example: 1 })
  page!: number;

  @ApiProperty({ description: '요청한 페이지 크기.', example: 20 })
  size!: number;

  @ApiProperty({ description: '내 응모 줄 전체 건수.', example: 37 })
  totalElements!: number;

  @ApiProperty({
    description:
      '전체 페이지 수. **0건이면 0 이다** — 1 로 두면 화면이 "1페이지 중 1페이지" 라면서 ' +
      '목록은 비게 되고, 쪽 버튼을 감출 근거가 사라진다.',
    example: 2,
  })
  totalPages!: number;
}
