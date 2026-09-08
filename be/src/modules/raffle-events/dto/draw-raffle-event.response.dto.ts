/**
 * @file 추첨 실행 응답 DTO
 * @description 관리자가 추첨을 실행한 뒤 확정된 당첨자 명단과 추첨 감사 로그를 정의한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { RafflePrizeResponseDto } from './create-raffle-event.response.dto';

/**
 * 추첨 당첨자 항목 DTO.
 */
export class RaffleWinnerItemDto {
  @ApiProperty({
    description: '당첨자 사용자 ID. **문자열**이다.',
    example: '3',
  })
  userId!: string;

  @ApiProperty({
    description: '당첨자 닉네임',
    example: '잠실홈런왕',
  })
  nickname!: string;

  @ApiProperty({
    description: '상품 등급. 프로토타입은 단일 상품이라 항상 1 이다.',
    example: 1,
  })
  rank!: number;
}

/**
 * 추첨 실행 결과 응답 DTO.
 */
export class DrawRaffleEventResponseDto {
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
    description:
      '추첨 난수 시드. `0x` 접두사가 붙은 66자 hex 문자열이다. 명단 고정 직후 채번된다.',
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
    description: '추첨 확정 일시 (ISO 8601)',
    example: '2026-08-21T09:00:00.000Z',
  })
  drawnAt!: string;

  @ApiProperty({
    type: RafflePrizeResponseDto,
    description: '이벤트 상품 정보',
  })
  prize!: RafflePrizeResponseDto;

  @ApiProperty({
    description: '고유 참여자 수',
    example: 45,
  })
  totalParticipants!: number;

  @ApiProperty({
    description: '총 투입 엔트리 수',
    example: 120,
  })
  totalEntries!: number;

  @ApiProperty({
    description: '실제 선발된 당첨자 수',
    example: 2,
  })
  totalWinners!: number;

  @ApiProperty({
    type: [RaffleWinnerItemDto],
    description: '당첨자 명단. 1인 1당첨 원칙에 따라 중복 사용자가 없다.',
  })
  winners!: RaffleWinnerItemDto[];
}
