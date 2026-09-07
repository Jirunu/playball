/**
 * @file settle-betting-event.request.dto.ts
 * @description 관리자 결과 확정 요청 DTO (S15P21A503-191).
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';

/**
 * 결과 확정 요청 본문 (S15P21A503-191).
 *
 * ## 상한을 여기서 검사하지 않는 이유
 *
 * 선택지 개수는 **이벤트마다 다르다.** DTO 는 어느 이벤트에 대한 요청인지 모르므로 상한을
 * 알 수 없다. 그래서 여기서는 "0 이상의 정수" 까지만 보고, 그 이벤트에 실제로 있는
 * 번호인지는 서비스가 `betting_options` 로 판정한다(`EVENT_INVALID_OPTION`).
 *
 * 취소 요청에는 본문이 없다 — 승리 선택지가 없는 것이 취소다.
 */
export class SettleBettingEventRequestDto {
  @ApiProperty({
    description:
      '승리 선택지 번호. 상세·목록 응답의 `options[].optionIndex` 를 그대로 쓴다. ' +
      '**0 부터 시작한다.** 그 이벤트에 없는 번호면 422 `EVENT_INVALID_OPTION` 이다.',
    example: 0,
    minimum: 0,
  })
  @IsInt()
  @Min(0)
  winningOptionIndex!: number;
}
