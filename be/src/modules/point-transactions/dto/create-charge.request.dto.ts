import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import {
  CHARGE_AMOUNT_MAX,
  CHARGE_AMOUNT_MIN,
  MOCK_PAYMENT_RESULTS,
  type MockPaymentResult,
} from '@app/shared';

/**
 * 포인트 충전 요청 (Slice 1.0.1 ~ 1.0.3).
 *
 * ## 신청과 결제 결과를 한 번에 받는다
 *
 * 실제 PG 라면 "신청 → PG 리다이렉트 → 결과 콜백" 으로 왕복이 나뉘지만, **모킹 PG 에서는
 * 서버가 기다릴 대상이 없다.** 프론트가 결제 화면에서 성공/거절을 정하고 그 결과까지
 * 실어 보낸다 — S15P21A503-287 이 경로를 하나로 전제하고 목업을 만들고 있다.
 *
 * 그래서 `CHARGE_STATUSES` 의 `REQUESTED` 는 **이 흐름에 나타나지 않는다.** 줄은 처음부터
 * `PAID` 또는 `FAILED` 로 만들어진다. 실제 PG 를 붙이면 그때 중간 상태가 생긴다.
 *
 * ## 서버가 결제를 검증하지 않는다
 *
 * `paymentResult` 를 서버가 PG 에 되물어 확인할 방법이 없다 — 모킹이라 PG 가 없다.
 * 클라이언트가 말하는 것이 곧 결과이고, 이 프로토타입이 감수하는 범위다. 막는 것은
 * **같은 결제가 두 번 처리되는 것뿐**이고 그건 `paymentId` UNIQUE 가 한다.
 *
 * 여기 없는 필드는 전역 `ValidationPipe` 의 `forbidNonWhitelisted` 가 400 으로 막는다.
 */
export class CreateChargeRequestDto {
  @ApiProperty({
    description:
      '모킹 PG 의 결제 요청 식별자. **같은 값으로 두 번 오면 409 다** — 충전에는 유저 서명이 없어 ' +
      'EIP-712 논스로 중복을 막을 수 없고, 이 값의 UNIQUE 제약이 그 자리를 대신한다. ' +
      '`Idempotency-Key` 헤더는 쓰지 않는다(api_convention §8).',
    example: 'mock-pay-01J8XQ2K5N',
  })
  @IsString()
  @Length(1, 64)
  paymentId!: string;

  @ApiProperty({
    description:
      '충전 금액. **정수 문자열이다** — 포인트 토큰은 decimals 0 이라 값이 곧 포인트 수이고, ' +
      'number 로 다루면 정밀도를 잃는다. 1:1 고정 환율이라 결제액이 그대로 민팅량이 된다.\n\n' +
      `**건당 범위는 ${CHARGE_AMOUNT_MIN} ~ ${CHARGE_AMOUNT_MAX} 다** — 벗어나면 원장 줄을 ` +
      '만들기 전에 400 이다(S15P21A503-660). 값은 `@app/shared` 한 벌이라 화면이 보는 범위와 ' +
      '같다.\n\n' +
      '🔴 **범위 안이어도 누적 한도에 걸릴 수 있다** — 그때는 400 이 아니라 **201 + ' +
      '`status: FAILED`** 이고 `failReason` 이 `REFUND_REQUIRED:` 로 시작한다. ' +
      '두 실패는 결과가 다르다.\n\n' +
      '원장 컬럼이 `BIGINT` 라 `9223372036854775807` 초과도 400 이다(S15P21A503-306). ' +
      '위 상한이 더 좁아 실제로는 그쪽이 먼저 걸린다.',
    example: '10000',
  })
  @Matches(/^[1-9][0-9]*$/, {
    message: 'amount must be a positive integer string',
  })
  amount!: string;

  @ApiProperty({
    description:
      '모킹 결제 결과. `SUCCESS` 면 원장 줄이 `PAID` 로 생기고 **포인트가 선지급되며**, ' +
      '민팅 전송은 응답 뒤에 시작한다(S15P21A503-356). ' +
      '`REJECTED` 면 `FAILED` 로 생기고 **민팅도 선지급도 하지 않는다.**',
    enum: MOCK_PAYMENT_RESULTS,
    example: 'SUCCESS',
  })
  @IsIn(MOCK_PAYMENT_RESULTS)
  paymentResult!: MockPaymentResult;

  @ApiProperty({
    description:
      '거절 사유. `paymentResult` 가 `REJECTED` 일 때만 의미가 있고, 없으면 서버가 기본 문구를 넣는다. ' +
      '`SUCCESS` 와 함께 오면 무시된다 — 성공한 결제에 실패 사유를 남길 자리가 없다.',
    example: '카드 한도 초과',
    required: false,
  })
  @IsOptional()
  @IsString()
  // point_transactions.failReason 이 VarChar(255) 다. 넘치면 저장 시점에 던지는 대신
  // 여기서 400 으로 돌려준다.
  @Length(1, 255)
  failReason?: string;
}
