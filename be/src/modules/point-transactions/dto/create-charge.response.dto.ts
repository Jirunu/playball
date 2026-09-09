import { ApiProperty } from '@nestjs/swagger';
import { CHARGE_STATUSES, type ChargeStatus } from '@app/shared';

/**
 * 충전 신청 응답.
 *
 * ## 잔액이 없다
 *
 * **결제 성공으로는 잔액이 늘지 않기 때문이다.** 늘어나는 시점은 민팅 확정 로그가 도착할
 * 때 하나뿐이고(S15P21A503-175), 그때까지 잔액은 그대로다. 여기에 잔액을 실으면 화면이
 * "충전됐다" 로 읽고, 민팅이 실패하면 쓸 수 없는 포인트가 표시된다.
 * 갱신된 잔액은 `GET /api/v1/users/{userId}` 를 다시 읽어서 얻는다.
 *
 * ⚠️ 선지급(S15P21A503-356)이 들어오면 이 문단이 바뀐다 — 결제 검증 직후 **Soft** 가
 * 늘고, 그때는 `GET /api/v1/users/{userId}/balance` 가 Soft·Hard 를 나누어 말한다.
 *
 * ## 거절도 201 이다
 *
 * 결제 거절은 **API 호출의 실패가 아니다.** 요청은 정상 처리됐고 원장 줄도 만들어졌다
 * (완료 기준 *"거절 케이스에서 실패 사유가 남는다"*). 4xx 로 돌려주면 프론트가 에러
 * 봉투에서 `id` 를 꺼내야 한다. 성공/거절의 구분은 `status` 필드가 한다.
 */
export class CreateChargeResponseDto {
  @ApiProperty({
    description:
      '만들어진 원장 줄의 ID. **문자열이다** — BIGINT 라 number 로 다루면 정밀도를 잃는다.',
    example: '1',
  })
  id!: string;

  @ApiProperty({
    description:
      '충전 상태. 이 응답에는 **`PAID` 또는 `FAILED` 만** 나온다 — ' +
      '`REQUESTED` 는 모킹 PG 흐름에 존재하지 않고, `COMPLETED` 는 민팅 확정 로그를 받은 ' +
      '인덱서가 나중에 바꾼다(S15P21A503-175). 화면은 `PAID` 를 **처리 중**으로 보여준다.',
    enum: CHARGE_STATUSES,
    example: 'PAID',
  })
  status!: ChargeStatus;

  @ApiProperty({
    description: '충전 금액. 정수 문자열이며 요청값과 같다.',
    example: '10000',
  })
  amount!: string;

  @ApiProperty({
    description:
      '민팅 트랜잭션을 보낸 체인 ID. **거절 건은 `null`** 이다 — 보낸 것이 없다.',
    example: 31337,
    nullable: true,
  })
  chainId!: number | null;

  @ApiProperty({
    description:
      '민팅 트랜잭션 해시. **영수증이 아니라 접수증이다** — 체결 여부는 인덱서가 로그로 확인한다. ' +
      '거절 건은 `null` 이고, 성공 건이어도 해시 기록에 실패하면 `null` 일 수 있다.',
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
