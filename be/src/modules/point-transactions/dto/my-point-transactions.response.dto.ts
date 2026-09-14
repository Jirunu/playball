import { ApiProperty } from '@nestjs/swagger';
import { POINT_DIRECTIONS, POINT_TRANSACTION_STATUSES } from '@app/shared';
import type { PointDirection, PointTransactionStatus } from '@app/shared';

/**
 * 내 포인트 원장 한 줄 (S15P21A503-205).
 *
 * **`MyWithdrawalItemDto`(S15P21A503-199) 에 `direction` 한 칸을 더한 모양이다.** 프론트가
 * 그 형태로 요청했고(`fe/docs/api/my-point-transactions.md` §2-2), 같은 표의 두 방향을 한
 * 렌더러가 그리므로 칸이 갈라지면 변환 코드가 한 벌 더 생긴다.
 *
 * ## 잔액이 없다
 *
 * 인출·수령·충전 단건이 전부 같은 판단을 적어 두었다. 잔액의 정본은 `GET /api/v1/users/{userId}` 이고,
 * 여기에 실으면 인덱서가 원장 줄과 잔액을 한 트랜잭션으로 바꾸는 사이에 읽었을 때 서로
 * 어긋난 값이 나간다.
 */
export class MyPointTransactionItemDto {
  @ApiProperty({
    description:
      '원장 줄의 ID. **문자열이다** — BIGINT 라 정밀도를 잃지 않게 한다.\n\n' +
      '충전과 인출이 같은 표를 쓰므로 이 값은 **두 방향에 걸쳐 유일하다.** 화면이 행 키로 ' +
      '그대로 써도 충돌하지 않는다.',
    example: '42',
  })
  id!: string;

  @ApiProperty({
    description:
      '원장의 방향. 화면의 "충전"/"인출" 구분 열이 이 값을 그린다.\n\n' +
      '`GET /users/{userId}/withdrawals` 는 `WITHDRAW` 로 고정된 목록이라 같은 줄을 두 경로에서 볼 수 ' +
      '있다. 의도된 중복이다.',
    enum: POINT_DIRECTIONS,
    example: 'WITHDRAW',
  })
  direction!: PointDirection;

  @ApiProperty({
    description:
      '**원장에 저장된 값 그대로**이며 조회 시점 판정을 하지 않는다.\n\n' +
      '값 하나가 방향에 종속된다 — `PAID` 는 충전에만, `BURNED` 는 인출에만 나온다.\n\n' +
      '- 충전 `REQUESTED` → `PAID`(결제됨, 민팅 대기) → `COMPLETED` / `FAILED`\n' +
      '- 인출 `REQUESTED`(**처리 중** — 인출액이 예약으로 잠긴 채 소각 확정을 기다린다) → ' +
      '`COMPLETED` / `FAILED`\n\n' +
      '⚠️ 인출의 `REQUESTED` 를 "아직 아무 일도 없음" 으로 읽으면 안 된다. **가용 인출액은 ' +
      '이미 줄어 있다** — 총액에서 빠지는 것은 소각이 확정될 때다.\n\n' +
      '`BURNED` 는 실제 흐름에 나타나지 않는다 — 모킹 지급에는 기다릴 외부 시스템이 없어 ' +
      '소각 확정과 지급 완료가 같은 시점이다(S15P21A503-199 결정 3).',
    enum: POINT_TRANSACTION_STATUSES,
    example: 'COMPLETED',
  })
  status!: PointTransactionStatus;

  @ApiProperty({
    description: '금액. 정수 문자열이다. 방향과 무관하게 **부호가 없다.**',
    example: '5000',
  })
  amount!: string;

  @ApiProperty({
    description: '원장 줄이 생긴 시각 (ISO 8601). 목록은 이 값의 내림차순이다.',
    example: '2026-09-08T01:41:12.482Z',
  })
  createdAt!: string;

  @ApiProperty({
    description:
      '트랜잭션을 보낸 체인 ID. 보낸 것이 없으면 `null` 이다.\n\n' +
      '**줄마다 내려준다.** 화면이 환경변수 하나로 가정하면, 개발 중 체인을 오간 기록이 ' +
      '섞였을 때 탐색기 링크가 틀린 체인을 가리킨다.',
    example: 31337,
    nullable: true,
  })
  chainId!: number | null;

  @ApiProperty({
    description:
      '트랜잭션 해시. 보낸 직후에는 **우리가 보낸 값**이고, 확정 뒤에는 **로그가 실려 온 ' +
      '값**이다.\n\n' +
      '⚠️ **`null` 은 실패가 아니다.** "안 보냈다" 일 수도 "보냈는지 모른다" 일 수도 있다 — ' +
      '실패 여부는 `status` 가 말한다.',
    example:
      '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    nullable: true,
  })
  txHash!: string | null;

  @ApiProperty({
    description: '실패 사유. `status` 가 `FAILED` 일 때만 채워진다.',
    example: '체인이 인출 요청을 거절했습니다.',
    nullable: true,
  })
  failReason!: string | null;
}

/**
 * 내 포인트 원장 페이지 (S15P21A503-205).
 *
 * 페이지 정보는 `data` 안에 들어간다 — 봉투의 형제가 아니다(`api_convention` §7).
 */
export class MyPointTransactionsPageDto {
  @ApiProperty({ type: [MyPointTransactionItemDto], description: '최신순' })
  items!: MyPointTransactionItemDto[];

  @ApiProperty({ description: '요청한 페이지 번호 (1-indexed).', example: 1 })
  page!: number;

  @ApiProperty({ description: '요청한 페이지 크기.', example: 20 })
  size!: number;

  @ApiProperty({
    description: '필터를 적용한 전체 건수.',
    example: 37,
  })
  totalElements!: number;

  @ApiProperty({
    description:
      '전체 페이지 수. **0건이면 0 이다** — 1 로 두면 화면이 "1페이지 중 1페이지" 라면서 ' +
      '목록은 비게 되고, 쪽 버튼을 감출 근거가 사라진다.',
    example: 2,
  })
  totalPages!: number;
}
