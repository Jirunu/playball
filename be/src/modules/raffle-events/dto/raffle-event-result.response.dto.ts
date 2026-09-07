/**
 * @file 추첨 결과 조회 응답 DTO
 * @description 종료된 응모 이벤트의 공개 당첨자 명단과 감사 로그, 조회자의 개인 당첨 결과를 정의한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { RafflePrizeResponseDto } from './create-raffle-event.response.dto';

/**
 * 공개 당첨자 항목 DTO.
 * 개인 식별자(userId, 지갑주소 등)를 은닉하고 닉네임만 공개한다.
 */
export class RaffleWinnerPublicDto {
  @ApiProperty({
    description: '상품 등급. 프로토타입은 단일 상품이라 항상 1 이다.',
    example: 1,
  })
  rank!: number;

  @ApiProperty({
    description: '당첨자 닉네임',
    example: '잠실홈런왕',
  })
  nickname!: string;
}

/**
 * 당첨자 전용 당첨 확정 상품 정보.
 * 낙첨자 및 미참여자에게는 null 로 은닉된다.
 */
export class MyRafflePrizeDto {
  @ApiProperty({
    description: '당첨 등급',
    example: 1,
  })
  rank!: number;

  @ApiProperty({
    description: '당첨 상품명',
    example: '잠실 야구장 시즌권',
  })
  name!: string;
}

/**
 * 조회자의 개인 응모 및 당첨 결과 DTO.
 */
export class MyRaffleResultDto {
  @ApiProperty({
    description: '응모 참여 여부 (1엔트리 이상 투입 여부)',
    example: true,
  })
  isEntered!: boolean;

  @ApiProperty({
    description: '조회자가 투입한 총 엔트리 수',
    example: 5,
  })
  myEntries!: number;

  @ApiProperty({
    description: '당첨 여부',
    example: true,
  })
  isWinner!: boolean;

  @ApiProperty({
    type: MyRafflePrizeDto,
    nullable: true,
    description:
      '당첨 확정 상품 정보. 당첨자에게만 제공되며 낙첨자 및 미참여자에게는 null 이다.',
  })
  prize!: MyRafflePrizeDto | null;
}

/**
 * 추첨 결과 응답 DTO.
 */
export class RaffleEventResultResponseDto {
  @ApiProperty({
    description: '응모 이벤트 ID. **문자열**이다.',
    example: '12',
  })
  id!: string;

  @ApiProperty({
    description: '이벤트 제목',
    example: '8월 잠실 시즌권 응모',
  })
  title!: string;

  @ApiProperty({
    description: '추첨 완료 상태 (`DRAWN`)',
    example: 'DRAWN',
  })
  status!: 'DRAWN';

  @ApiProperty({
    description: '응모 시작 시각 (ISO 8601)',
    example: '2026-08-10T00:00:00.000Z',
  })
  opensAt!: string;

  @ApiProperty({
    description: '응모 마감 시각 (ISO 8601)',
    example: '2026-08-20T00:00:00.000Z',
  })
  closesAt!: string;

  @ApiProperty({
    description: '추첨 확정 일시 (ISO 8601)',
    example: '2026-08-21T09:00:00.000Z',
  })
  drawnAt!: string;

  @ApiProperty({
    description: '추첨 난수 시드 (66자 hex)',
    example:
      '0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1',
  })
  randomValue!: string;

  @ApiProperty({
    description: '사후 재현 검증을 위한 추첨 계산식 및 알고리즘 설명',
    example:
      '가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)',
  })
  formula!: string;

  @ApiProperty({
    type: RafflePrizeResponseDto,
    description: '전체 상품 정보',
  })
  prize!: RafflePrizeResponseDto;

  @ApiProperty({
    description: '총 투입 엔트리 수',
    example: 45,
  })
  totalEntries!: number;

  @ApiProperty({
    description: '총 당첨자 수',
    example: 2,
  })
  totalWinners!: number;

  @ApiProperty({
    type: [RaffleWinnerPublicDto],
    description: '공개 당첨자 명단. 식별자를 제외하고 닉네임만 노출한다.',
  })
  winners!: RaffleWinnerPublicDto[];

  @ApiProperty({
    type: MyRaffleResultDto,
    nullable: true,
    description:
      '조회자 개인의 당첨 결과. 로그인 시에만 제공되며 비로그인 시 null 이다.',
  })
  myResult!: MyRaffleResultDto | null;
}
