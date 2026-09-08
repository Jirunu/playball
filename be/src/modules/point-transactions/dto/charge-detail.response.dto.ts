import { ApiProperty } from '@nestjs/swagger';
import { CHARGE_STATUSES, type ChargeStatus } from '@app/shared';

/**
 * 충전 건 단건 조회 응답 (S15P21A503-277).
 *
 * ## `CreateChargeResponseDto` 와 필드를 맞춘다
 *
 * `createdAt` 하나만 더한 모양이다. 화면은 **충전 신청 응답과 이 응답을 같은 렌더러로**
 * 처리한다 — 이름이나 타입이 갈라지면 변환 코드가 한 벌 더 생긴다.
 *
 * ## 잔액이 없는 것도 같다
 *
 * `status` 가 `COMPLETED` 로 바뀌었다는 것과 **갱신된 잔액이 얼마인지**는 다른 질문이다.
 * 잔액의 정본은 `users.pointBalance`(표시용 선반영)이고 그것은 `GET /api/v1/me` 가
 * 돌려준다. 여기에 실으면 두 곳이 잔액을 말하게 되고, 인덱서가 원장 줄과 잔액을 한
 * 트랜잭션으로 바꾸는 사이에 읽으면 서로 어긋난 값이 나간다.
 */
export class ChargeDetailResponseDto {
  @ApiProperty({
    description:
      '충전 원장 줄의 ID. **문자열이다** — BIGINT 라 number 로 다루면 정밀도를 잃는다.',
    example: '42',
  })
  id!: string;

  @ApiProperty({
    description:
      '충전 상태. **원장에 저장된 값 그대로**이며 조회 시점 판정을 하지 않는다. ' +
      '`PAID` 는 **처리 중**(결제는 끝났고 민팅 확정을 기다린다), `COMPLETED` 는 민팅이 ' +
      '확정되어 잔액이 늘어난 상태, `FAILED` 는 결제 거절이거나 체인이 민팅을 거절한 것이다. ' +
      '`REQUESTED` 는 모킹 PG 흐름에 나타나지 않는다.',
    enum: CHARGE_STATUSES,
    example: 'PAID',
  })
  status!: ChargeStatus;

  @ApiProperty({
    description: '충전 금액. 정수 문자열이며 신청 금액과 같다.',
    example: '10000',
  })
  amount!: string;

  @ApiProperty({
    description:
      '충전을 신청한 시각 (ISO 8601). 처리 경과 시간을 재는 기준이다.',
    example: '2026-09-04T08:41:12.482Z',
  })
  createdAt!: string;

  @ApiProperty({
    description: '민팅 트랜잭션을 보낸 체인 ID. 보낸 것이 없으면 `null` 이다.',
    example: 31337,
    nullable: true,
  })
  chainId!: number | null;

  @ApiProperty({
    description:
      '민팅 트랜잭션 해시. **`null` 은 "안 보냈다" 가 아니라 "보냈는지 모른다" 다** — ' +
      '전송 자체가 실패했거나(가스 추정 단계 통과 후 RPC 가 끊긴 경우) 해시 기록이 실패한 ' +
      '경우에 `null` 로 남는다(S15P21A503-174). **화면은 이 값이 없다고 실패로 읽으면 안 된다.**',
    example: '0x' + 'a'.repeat(64),
    nullable: true,
  })
  txHash!: string | null;

  @ApiProperty({
    description: '실패 사유. `status` 가 `FAILED` 일 때만 채워진다.',
    example: '카드 한도 초과',
    nullable: true,
  })
  failReason!: string | null;
}
