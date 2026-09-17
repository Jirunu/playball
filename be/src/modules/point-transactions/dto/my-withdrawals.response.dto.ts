import { ApiProperty } from '@nestjs/swagger';
import { WITHDRAW_STATUSES, type WithdrawStatus } from '@app/shared';

/**
 * 내 인출 내역 한 건 (S15P21A503-199).
 *
 * **목록과 단건이 같은 DTO 를 쓴다.** 화면이 두 응답을 같은 렌더러로 처리한다 — 이름이나
 * 타입이 갈라지면 변환 코드가 한 벌 더 생긴다.
 *
 * ## 잔액이 없다
 *
 * `status` 가 `COMPLETED` 로 바뀌었다는 것과 **갱신된 잔액이 얼마인지**는 다른 질문이다.
 * 잔액의 정본은 `GET /api/v1/users/{userId}` 이고, 여기에 실으면 인덱서가 원장 줄과 잔액을 한
 * 트랜잭션으로 바꾸는 사이에 읽었을 때 서로 어긋난 값이 나간다.
 */
export class MyWithdrawalItemDto {
  @ApiProperty({
    description:
      '인출 원장 줄의 ID. **문자열이다** — BIGINT 라 정밀도를 잃지 않게 한다.',
    example: '42',
  })
  id!: string;

  @ApiProperty({
    description:
      '인출 상태. **원장에 저장된 값 그대로**이며 조회 시점 판정을 하지 않는다.\n\n' +
      '- `REQUESTED` — **처리 중**. 인출액이 예약으로 잠긴 채 소각 확정을 기다린다 ' +
      '(총액은 그대로이고 가용 인출액만 줄어 있다)\n' +
      '- `COMPLETED` — 소각이 확정돼 총액에서 실제로 빠졌고 지급까지 끝났다\n' +
      '- `FAILED` — 전송이 확실히 실패했고 **예약이 풀렸다**\n\n' +
      '`BURNED` 는 이 흐름에 나타나지 않는다 — 모킹 지급에는 기다릴 외부 시스템이 없어 ' +
      '소각 확정과 지급 완료가 같은 시점이다.',
    enum: WITHDRAW_STATUSES,
    example: 'REQUESTED',
  })
  status!: WithdrawStatus;

  @ApiProperty({
    description: '인출 금액. 정수 문자열이다.',
    example: '5000',
  })
  amount!: string;

  @ApiProperty({
    description: '인출을 신청한 시각 (ISO 8601).',
    example: '2026-09-07T08:41:12.482Z',
  })
  createdAt!: string;

  @ApiProperty({
    description: '소각 트랜잭션을 보낸 체인 ID. 보낸 것이 없으면 `null` 이다.',
    example: 31337,
    nullable: true,
  })
  chainId!: number | null;

  @ApiProperty({
    description:
      '소각 트랜잭션 해시. 접수 직후에는 **우리가 보낸 값**이고, 확정 뒤에는 **로그가 실려 온 ' +
      '값**이다. `null` 은 "안 보냈다" 가 아니라 "보냈는지 모른다" 일 수 있다.',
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

  @ApiProperty({
    description:
      '**잠긴 인출액이 늦어도 언제 돌아오는지** (ISO 8601). 아직 체인에 나가지 않은 건 ' +
      '(`REQUESTED` + `txHash` 가 `null`)에만 채워지고, 그 밖에는 `null` 이다.\n\n' +
      '값은 사용자 서명의 마감 시각이다. 이 시각을 지나면 그 접수는 더 보낼 수 없어 ' +
      '**배출기가 수 초 안에 `FAILED` 로 확정하고 예약을 푼다** — 초 단위로 정확한 약속이 ' +
      '아니라 "이때쯤 풀린다" 는 예정이다.\n\n' +
      '`null` 은 "안 풀린다" 가 아니라 **자동 회수 대상이 아니다** 라는 뜻이다. 이미 체인에 ' +
      '나간 건은 소각이 성사됐는지부터 가려야 해서 예정 시각을 말할 수 없다.',
    example: '2026-09-07T08:51:12.482Z',
    nullable: true,
  })
  recoverBy!: string | null;
}

/**
 * 내 인출 내역 페이지 (S15P21A503-199).
 *
 * 페이지 정보는 `data` 안에 들어간다 — 봉투의 형제가 아니다(`api_convention` §7).
 */
export class MyWithdrawalsPageDto {
  @ApiProperty({ type: [MyWithdrawalItemDto], description: '신청 최신순' })
  items!: MyWithdrawalItemDto[];

  @ApiProperty({ description: '현재 페이지 (1부터)', example: 1 })
  page!: number;

  @ApiProperty({ description: '페이지 크기', example: 20 })
  size!: number;

  @ApiProperty({ description: '전체 건수', example: 3 })
  totalElements!: number;

  @ApiProperty({
    description:
      '전체 페이지 수. **0건이면 0 이다** — 1 로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비게 된다.',
    example: 1,
  })
  totalPages!: number;
}
