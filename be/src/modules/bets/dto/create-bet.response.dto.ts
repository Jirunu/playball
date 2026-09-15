import { ApiProperty } from '@nestjs/swagger';
import { BET_STATUSES, type BetStatus } from '@app/shared';

/**
 * 베팅 접수 응답 (Slice 1.4.1~1.4.3).
 *
 * ## 잔액이 **있다** — 충전 응답과 반대다
 *
 * 충전은 일부러 잔액을 뺐다. *"결제 성공으로는 잔액이 늘지 않기 때문"* 이다 — 늘어나는
 * 시점은 민팅 확정 로그가 도착할 때 하나뿐이라, 응답에 실으면 쓸 수 없는 포인트가 표시된다.
 *
 * **베팅은 정반대로 이 요청 안에서 가용액이 즉시 준다.** 조건부 갱신이 방금 쓴 값이라
 * 거짓말이 아니고, 같은 트랜잭션에서 읽으므로 추가 왕복도 없다.
 *
 * 이 값은 **가용 베팅액**이다(S15P21A503-355). 접수가 잔액을 깎는 것이 아니라 예약하므로
 * 총액은 그대로이고 쓸 수 있는 금액만 준다 — 사용자가 보는 숫자는 달라지지 않는다.
 *
 * ⚠️ **가용 인출액과 같은 값이 아니다.** Soft 는 체인에 아직 없어 소각할 수 없으므로
 * 인출은 Hard 만 본다(`availableForWithdraw`). 두 값이 같았던 것은 선지급(356)이
 * 들어오기 전까지였고, `api_convention` §6-4 가 그 시절 서술로 남아 있던 것은
 * S15P21A503-589 가 정정했다.
 *
 * ⚠️ **접수 시점의 값이다.** 이 베팅이 나중에 거절되면 예약이 풀려 다시 늘어난다.
 * 잔액의 정본은 `GET /api/v1/users/{userId}` 이고, 화면은 결말이 정해진 뒤 그쪽을 다시 읽어야 한다.
 *
 * ## `status` 는 항상 `QUEUED` 다
 *
 * 접수는 대기열에 넣는 것까지다. 확정(`CONFIRMED`)·거절(`REJECTED`)은 배치가 체인에 오른
 * 뒤 인덱서가 로그를 보고 바꾼다(S15P21A503-189). **이 응답은 체결을 보장하지 않는다.**
 */
export class CreateBetResponseDto {
  @ApiProperty({
    description:
      '만들어진 베팅 줄의 ID. **문자열이다** — BIGINT 라 number 로 다루면 정밀도를 잃는다.',
    example: '31',
  })
  id!: string;

  @ApiProperty({
    description:
      '베팅 상태. 이 응답에는 **항상 `QUEUED`** 다. 화면은 이것을 **처리 중**으로 보여준다.',
    enum: BET_STATUSES,
    example: 'QUEUED',
  })
  status!: BetStatus;

  @ApiProperty({
    description: '베팅한 이벤트의 DB 기본키. 요청값과 같다.',
    example: '12',
  })
  eventId!: string;

  @ApiProperty({ description: '선택지 번호. 요청값과 같다.', example: 0 })
  optionIndex!: number;

  @ApiProperty({
    description: '베팅 금액. 정수 문자열이며 요청값과 같다.',
    example: '10000',
  })
  amount!: string;

  @ApiProperty({
    description:
      '저장된 논스. 요청값과 같다. **확정·거절이 이 값으로 이 줄을 찾는다.**',
    example: '17320508075688772935',
  })
  nonce!: string;

  @ApiProperty({
    description:
      '서명 만료 시각. **응답은 ISO 8601 이다** — 요청의 `deadline`(유닉스 초)과 이름이 다른 것은 ' +
      '의도적이다. 저쪽은 서명 대상 정수이고 이쪽은 화면이 읽는 시각이라, 같은 이름으로 두면 ' +
      '서명에 이 값을 넣는 실수가 난다.',
    example: '2026-09-05T11:00:00.000Z',
  })
  deadlineAt!: string;

  @ApiProperty({
    description:
      '예약 반영 직후의 **가용 베팅액**이다. 접수는 총액을 깎지 않고 그만큼을 잠그므로 ' +
      '`softBalance`·`hardBalance` 는 그대로다 — 실제 차감은 온체인 확정 때다.\n\n' +
      '이 베팅이 거절·만료되면 예약이 풀려 다시 늘어난다. 정본은 `GET /api/v1/users/{userId}` 다.',
    example: '40000',
  })
  pointBalance!: string;
}
