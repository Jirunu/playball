import { ApiProperty } from '@nestjs/swagger';
import { CHARGE_STATUSES, type ChargeStatus } from '@app/shared';

/**
 * 충전 신청 응답.
 *
 * ## 잔액이 없다 — 그런데 잔액은 늘었다
 *
 * 선지급(S15P21A503-356)이 들어온 뒤로 **결제 검증 직후 Soft 가 늘어난다.** 그래도 이
 * 응답에 잔액을 싣지 않는 이유는 바뀌지 않았다 — **정본이 둘이 되면 갈라진다.** 잔액을
 * 말하는 곳은 `GET /api/v1/users/{userId}/balance` 하나이고, 그쪽이 Soft·Hard·예약·가용액을 나누어
 * 말한다.
 *
 * 늘어난 것이 **Soft** 라는 점이 중요하다. 베팅 접수·예약에는 쓸 수 있지만 인출·온체인
 * 전송에는 쓸 수 없다 — 체인에 아직 없는 포인트이기 때문이다. Hard 로 바뀌는 시점은
 * 민팅이 **최종 확정 판정**을 통과할 때 하나뿐이다(S15P21A503-358).
 *
 * ## 체인 좌표가 항상 `null` 이다
 *
 * 민팅 전송을 기다리지 않고 응답하므로(완료 기준 *"체인 응답 대기 없이 반환"*) 이 응답을
 * 만드는 시점에 해시가 **존재하지 않는다.** 전송 결과는 원장 줄에 남고 화면은
 * `GET /api/v1/point-transactions/charges/{id}` 로 읽는다.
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
      '`REQUESTED` 는 모킹 PG 흐름에 존재하지 않고, `COMPLETED` 는 최종 확정 판정을 통과한 ' +
      '뒤에 붙는다(S15P21A503-358). 화면은 `PAID` 를 **선지급 완료 · 확정 대기**로 보여준다.\n\n' +
      '`FAILED` 는 결제 거절 **또는 선지급 한도 초과**다. 후자는 `failReason` 이 ' +
      '`REFUND_REQUIRED:` 로 시작한다.',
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
      '민팅 트랜잭션을 보낸 체인 ID. **이 응답에서는 언제나 `null`** 이다 — 전송을 ' +
      '기다리지 않으므로 아직 보내지 않았다. 값이 채워진 뒤는 충전 건 단건 조회로 읽는다. ' +
      '필드를 남겨 둔 것은 프론트 파서 호환 때문이다.',
    example: null,
    nullable: true,
  })
  chainId!: number | null;

  @ApiProperty({
    description:
      '민팅 트랜잭션 해시. **이 응답에서는 언제나 `null`** 이다(위와 같은 이유). ' +
      '단건 조회에서 값이 생기며, 그것도 **영수증이 아니라 접수증이다** — 체결 여부는 ' +
      '인덱서가 로그로 확인한다.',
    example: null,
    nullable: true,
  })
  txHash!: string | null;

  @ApiProperty({
    description:
      '실패 사유. `status` 가 `FAILED` 일 때만 채워진다. **`REFUND_REQUIRED:` 로 시작하면 ' +
      '결제는 승인됐는데 포인트를 주지 못한 경우다** — 사람이 환불을 처리할 대상이고, ' +
      '화면은 재시도가 아니라 문의를 안내해야 한다.',
    example: '카드 한도 초과',
    nullable: true,
  })
  failReason!: string | null;
}
