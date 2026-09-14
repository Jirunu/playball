/**
 * @file 응모 이벤트 등록 응답 DTO
 * @description 생성된 이벤트와 상품을 그대로 돌려주는 응답 규격을 정의한다.
 * 체인을 거치지 않아 접수증이 아니라 완성된 자원을 담는다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { RAFFLE_EVENT_STATUSES } from '@app/shared';

/**
 * 생성된 응모 상품 DTO.
 */
export class RafflePrizeResponseDto {
  @ApiProperty({
    description:
      'DB 기본키. **문자열이다** — BigInt 라 number 범위를 넘을 수 있다.',
    example: '4',
  })
  id!: string;

  @ApiProperty({
    description: '상품 등급. 프로토타입은 이벤트당 한 줄이라 항상 1 이다.',
    example: 1,
  })
  rank!: number;

  @ApiProperty({ description: '상품명', example: 'KBO 구단 굿즈 세트' })
  name!: string;

  @ApiProperty({ description: '당첨 인원', example: 3 })
  quantity!: number;

  @ApiProperty({
    description: '상품 설명. 입력하지 않으면 `null` 이다.',
    nullable: true,
    example: '구단 모자와 유니폼이 들어 있습니다.',
  })
  description!: string | null;

  @ApiProperty({
    description: '상품 이미지 URL. 입력하지 않으면 `null` 이다.',
    nullable: true,
    example: 'https://cdn.example.com/prizes/kbo-goods.png',
  })
  imageUrl!: string | null;
}

/**
 * 응모 이벤트 등록 응답 DTO.
 */
export class CreateRaffleEventResponseDto {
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
      '생성 직후라 항상 `OPEN` 이다. **마감은 저장하지 않는다** — 조회 시점에 ' +
      '`closesAt` 을 넘겼는지로 판정한다.',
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
    description: '응모 마감 시각 (ISO 8601). 시작보다 뒤다.',
    example: '2026-09-11T15:00:00.000Z',
  })
  closesAt!: string;

  @ApiProperty({
    description: '1엔트리당 차감 마일리지. 정수 **문자열**',
    example: '100',
  })
  entryPrice!: string;

  @ApiProperty({
    type: RafflePrizeResponseDto,
    description: '이벤트와 함께 생성된 상품',
  })
  prize!: RafflePrizeResponseDto;

  @ApiProperty({
    description: '생성 시각 (ISO 8601)',
    example: '2026-09-04T05:12:00.000Z',
  })
  createdAt!: string;
}
