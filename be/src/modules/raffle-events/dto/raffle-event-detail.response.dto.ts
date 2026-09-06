/**
 * @file 응모 이벤트 조회 응답 DTO
 * @description 목록 항목과 상세가 공유하는 이벤트 표현을 정의한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { RAFFLE_EVENT_STATUSES } from '@app/shared';
// 등록 응답이 쓰는 상품 DTO 를 그대로 쓴다. 같은 모양을 두 벌 두면 한쪽만 고쳐지는 날이 온다.
import { RafflePrizeResponseDto } from './create-raffle-event.response.dto';

/**
 * 응모 이벤트 단건 표현.
 * 목록 항목과 상세가 같은 모양이다 — 상세에만 필요한 필드가 없어 타입을 둘로 두지 않는다.
 */
export class RaffleEventDetailDto {
  @ApiProperty({
    description:
      'DB 기본키. **문자열이다** — BigInt 라 number 범위를 넘을 수 있다.',
    example: '12',
  })
  id!: string;

  @ApiProperty({ description: '이벤트 제목', example: '9월 KBO 굿즈 응모' })
  title!: string;

  @ApiProperty({
    description:
      '**저장된 값이 아니라 조회 시점에 판정한 값이다.** `closesAt` 이 지난 `OPEN` 행은 ' +
      '`CLOSED` 로 나온다 — 마감 잡을 두지 않아 저장되는 값은 `OPEN` 과 `DRAWN` 뿐이다.',
    enum: RAFFLE_EVENT_STATUSES,
    example: 'OPEN',
  })
  status!: string;

  @ApiProperty({
    description: '응모 시작 시각 (ISO 8601)',
    example: '2026-09-04T15:00:00.000Z',
  })
  opensAt!: string;

  @ApiProperty({
    description: '응모 마감 시각 (ISO 8601). 상태 판정의 기준이다.',
    example: '2026-09-11T15:00:00.000Z',
  })
  closesAt!: string;

  @ApiProperty({
    description: '1엔트리당 차감 마일리지. 정수 **문자열**',
    example: '100',
  })
  entryPrice!: string;

  @ApiProperty({ type: RafflePrizeResponseDto, description: '응모 상품' })
  prize!: RafflePrizeResponseDto;

  @ApiProperty({
    description:
      '총 엔트리 수. **줄 수가 아니라 `quantity` 의 합**이다 — 한 줄이 여러 엔트리를 담고 ' +
      '같은 사람이 여러 번 투입할 수 있다.',
    example: 7,
  })
  totalEntries!: number;

  @ApiProperty({
    description:
      '내가 넣은 엔트리 수. **비로그인이면 `null` 이다** — `0`(로그인했고 안 넣음)과 ' +
      '`null`(모름)은 화면에서 다르게 보여야 한다.',
    nullable: true,
    example: 3,
  })
  myEntries!: number | null;

  @ApiProperty({
    description: '생성 시각 (ISO 8601). 목록 정렬 기준이며 최신순 고정이다.',
    example: '2026-09-01T05:12:00.000Z',
  })
  createdAt!: string;
}
