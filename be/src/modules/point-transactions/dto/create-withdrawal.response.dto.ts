import { ApiProperty } from '@nestjs/swagger';
import { WITHDRAW_STATUSES, type WithdrawStatus } from '@app/shared';

/**
 * 인출 접수 응답 (S15P21A503-199).
 *
 * ## 인출 완료를 뜻하지 않는다
 *
 * 응답 시점에 채굴은 끝나지 않았고 체인이 되돌릴 수도 있다. 원장 줄이 `COMPLETED` 로 바뀌는
 * 것은 인덱서가 온체인 `Withdrawn` 로그를 받은 뒤다.
 *
 * ## 다만 **가용 인출액은 이미 줄었다**
 *
 * 충전 응답과 다른 점이다. 충전은 민팅이 확정돼야 잔액이 늘지만, 인출은 접수 즉시 조건부
 * 갱신으로 **예약을 건다** — 그러지 않으면 소각이 확정되기 전에 같은 포인트로 베팅이 접수된다.
 * `hardBalance` 가 실제로 주는 것은 소각 확정 때이고, 접수 시점에 늘어나는 것은
 * `hardReserved` 다. 갱신된 잔액은 `GET /api/v1/users/{userId}` 를 다시 읽는다(여기에 싣지 않는다).
 */
export class CreateWithdrawalResponseDto {
  @ApiProperty({
    description:
      '인출 원장 줄의 ID. **문자열이다** — BIGINT 라 number 로 다루면 정밀도를 잃는다. ' +
      '이 값으로 `GET /api/v1/users/{userId}/withdrawals/{id}` 를 폴링한다.',
    example: '42',
  })
  id!: string;

  @ApiProperty({
    description:
      '인출 상태. 접수 직후라 항상 `REQUESTED` 다 — 소각 확정을 기다리는 상태다.',
    enum: WITHDRAW_STATUSES,
    example: 'REQUESTED',
  })
  status!: WithdrawStatus;

  @ApiProperty({
    description: '인출 금액. 정수 문자열이며 신청 금액과 같다.',
    example: '5000',
  })
  amount!: string;

  @ApiProperty({
    description: '소각 트랜잭션을 보낸 체인 ID.',
    example: 31337,
    nullable: true,
  })
  chainId!: number | null;

  @ApiProperty({
    description:
      '소각 트랜잭션 해시. 전송에 성공했으므로 채워지지만, 해시 기록만 실패하면 `null` 일 수 ' +
      '있다 — **그것을 실패로 읽으면 안 된다.** 확정은 온체인 로그가 정한다.',
    example:
      '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    nullable: true,
  })
  txHash!: string | null;
}
