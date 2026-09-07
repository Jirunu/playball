import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/**
 * 인출 서명 재료 발급 요청 (Slice 1.8.1).
 *
 * ## 금액만 받는다
 *
 * 지갑 주소를 받지 않는다 — 대상은 토큰 주인의 바인딩 지갑뿐이라, 주소를 받았다면 매번
 * 필요했을 소유권 검사가 아예 없어진다(충전·베팅·수령과 같은 판단).
 *
 * ## 금액이 서명 대상이다
 *
 * 수령(`Claim`)에는 금액이 없었다 — 지급액을 컨트랙트가 풀에서 계산하기 때문이다. 인출은
 * 반대로 **사용자가 정하는 값**이라 서명 안에 들어간다. 빼면 릴레이어가 금액을 고쳐 제출해
 * 남의 잔액을 통째로 태울 수 있다.
 */
export class CreateWithdrawalIntentRequestDto {
  @ApiProperty({
    description:
      '인출할 포인트. **정수 문자열이다** — 포인트 토큰은 decimals 0 이라 값이 곧 포인트 수이고, ' +
      'number 로 다루면 정밀도를 잃는다. 0 은 컨트랙트가 `InvalidAmount` 로 되돌리므로 여기서 막는다. ' +
      '원장 컬럼이 `BIGINT` 라 `9223372036854775807` 을 넘으면 422 다(S15P21A503-306).',
    example: '5000',
  })
  @Matches(/^[1-9][0-9]*$/, {
    message: 'amount 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  amount!: string;
}
