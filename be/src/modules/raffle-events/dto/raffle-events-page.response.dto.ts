/**
 * @file 응모 이벤트 목록 응답 DTO
 * @description 페이지 메타데이터와 조회자의 마일리지 잔액을 함께 담는다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { RaffleEventDetailDto } from './raffle-event-detail.response.dto';

/**
 * 응모 이벤트 목록 페이지네이션 응답 DTO.
 */
export class RaffleEventsPageDto {
  @ApiProperty({ type: [RaffleEventDetailDto], description: '최신순' })
  items!: RaffleEventDetailDto[];

  @ApiProperty({ description: '요청한 페이지. 1부터', example: 1 })
  page!: number;

  @ApiProperty({ description: '요청한 페이지 크기', example: 20 })
  size!: number;

  @ApiProperty({ description: '조건에 맞는 전체 건수', example: 2 })
  totalElements!: number;

  @ApiProperty({
    description:
      '`ceil(totalElements / size)`. **0건이면 0이다** — 1로 두면 화면이 ' +
      '"1페이지 중 1페이지" 라면서 목록은 비어 있는 상태가 된다.',
    example: 1,
  })
  totalPages!: number;

  @ApiProperty({
    description:
      '조회자의 마일리지 잔액. 정수 **문자열**이고 **비로그인이면 `null`** 이다. ' +
      '이벤트마다 같은 값이라 항목이 아니라 페이지 수준에 둔다 — 화면이 목록과 잔액을 ' +
      '한 번에 그릴 수 있다.',
    nullable: true,
    example: '1200',
  })
  myMileageBalance!: string | null;
}
