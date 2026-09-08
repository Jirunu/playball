/**
 * @file payout-quote.query.dto.ts
 * @description 예상 수령액 견적 조회 쿼리 파라미터 DTO.
 * 접수 API 와 같은 형식 규칙을 쓴다 — 견적과 접수의 판정이 갈라지지 않아야 한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Matches, Max, Min } from 'class-validator';

/**
 * 견적 조회 쿼리 DTO (S15P21A503-319).
 *
 * 필드 셋은 `CreateBetIntentRequestDto` 와 같다. **의도적으로 같게 둔다** — 견적은 바로
 * 다음에 이어질 접수의 예고편이고, 입력이 같아야 "견적은 나오는데 접수는 거절되는" 조합이
 * 생기지 않는다.
 */
export class PayoutQuoteQueryDto {
  @ApiProperty({
    description:
      '견적을 낼 이벤트의 **DB 기본키**. 공개 이벤트 목록 응답의 `id` 를 그대로 쓴다. ' +
      '앞자리 0 이 없는 양의 정수 문자열이다.',
    example: '12',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'eventId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  eventId!: string;

  @ApiProperty({
    description:
      '적중을 가정할 선택지 번호(0부터). 이벤트의 `options[].optionIndex` 중 하나여야 한다.',
    example: 0,
    minimum: 0,
  })
  // 쿼리스트링은 전부 문자열로 도착한다. 접수 API 는 JSON 본문이라 이 변환이 필요 없었다.
  @Type(() => Number)
  @IsInt()
  @Min(0)
  // 컨트랙트의 optionIndex 가 uint8 이다. 실제 상한(optionCount)은 서버가 DB 로 다시 좁힌다.
  @Max(255)
  optionIndex!: number;

  @ApiProperty({
    description:
      '걸려는 금액. **정수 문자열이다** — 포인트 토큰은 decimals 0 이라 값이 곧 포인트 수이고, ' +
      'number 로 다루면 정밀도를 잃는다. 허용 범위는 이벤트가 정한 `minBet`~`maxBet` 이다.',
    example: '5000',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'amount 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  amount!: string;
}
