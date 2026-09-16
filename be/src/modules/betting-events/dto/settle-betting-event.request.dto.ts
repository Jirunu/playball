/**
 * @file settle-betting-event.request.dto.ts
 * @description 관리자 결과 확정 요청 DTO (S15P21A503-191).
 */

import { NO_WINNER_OPTION_INDEX } from '@app/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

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
 *
 * ## `255` 는 무승부다 (S15P21A503-557)
 *
 * **취소와 다르다.** 취소는 경기가 열리지 않아 전액 환불하는 것이고, 무승부는 경기가
 * 끝났는데 **양쪽 다 틀린** 것이다. 판돈 전체가 회수 대상이 되고 참가자는 전원 미지급이다.
 *
 * 필드 모양은 그대로 `number` 다 — 승리 선택지를 0·1 로 보내던 자리에 예약 번호를
 * 보낸다. **보낸 값이 온체인·DB·응답까지 같은 값으로 간다.** 그 번호가 왜 안전한지는
 * {@link NO_WINNER_OPTION_INDEX} 에 있다.
 */
export class SettleBettingEventRequestDto {
  @ApiProperty({
    description:
      '승리 선택지 번호. 상세·목록 응답의 `options[].optionIndex` 를 그대로 쓴다. ' +
      '**0 부터 시작한다.** 그 이벤트에 없는 번호면 422 `EVENT_INVALID_OPTION` 이다.\n\n' +
      `**${NO_WINNER_OPTION_INDEX} 는 무승부다** — 양쪽 다 틀린 정산이라 참가자 전원이 ` +
      '미지급이 된다. 경기가 열리지 않은 취소(`/cancellation`)와 다르다.',
    example: 0,
    minimum: 0,
    maximum: NO_WINNER_OPTION_INDEX,
  })
  @IsInt()
  @Min(0)
  // 온체인 타입이 uint8 이라 256 이상은 애초에 실을 수 없다. 상한을 여기서 막지 않으면
  // 어댑터가 ethers 에서 던지고, 그 예외는 422 가 아니라 502 로 나간다.
  @Max(NO_WINNER_OPTION_INDEX)
  winningOptionIndex!: number;
}
