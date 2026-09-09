/**
 * @file 응모 투입 응답 DTO
 * @description 만들어진 엔트리와 차감 직후의 잔액·누적 수량을 담는다.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 응모 투입 응답 DTO.
 */
export class CreateRaffleEntryResponseDto {
  @ApiProperty({
    description:
      '엔트리 줄의 ID. **문자열이다** — BigInt 라 number 범위를 넘을 수 있다.',
    example: '31',
  })
  id!: string;

  @ApiProperty({ description: '투입한 이벤트 ID. 문자열', example: '12' })
  raffleEventId!: string;

  @ApiProperty({ description: '이번 투입으로 넣은 엔트리 수', example: 3 })
  quantity!: number;

  @ApiProperty({
    description: '이번 투입으로 차감된 마일리지. 정수 **문자열**',
    example: '300',
  })
  spentMileage!: string;

  @ApiProperty({
    description:
      '차감 직후의 마일리지 잔액. 정수 **문자열**. ' +
      '**투입은 즉시 확정이라 이 값이 곧 최신 잔액이다** — 화면이 `GET /users/{userId}` 를 다시 부를 필요가 없다.',
    example: '900',
  })
  myMileageBalance!: string;

  @ApiProperty({
    description:
      '이 이벤트에 내가 넣은 **누적** 엔트리 수. 이번 투입까지 포함한 값이다.',
    example: 5,
  })
  myEntries!: number;

  @ApiProperty({
    description: '투입 시각 (ISO 8601)',
    example: '2026-09-04T05:12:00.000Z',
  })
  createdAt!: string;
}
