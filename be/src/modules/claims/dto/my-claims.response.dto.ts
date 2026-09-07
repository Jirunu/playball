import { ApiProperty } from '@nestjs/swagger';
import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared';
import { CLAIM_STATUSES, type ClaimStatus } from '../claim-status';

/**
 * 내 수령 건 하나 (S15P21A503-196).
 *
 * ## 목록과 단건이 같은 클래스를 쓴다
 *
 * `GET /me/claims` 의 항목과 `GET /me/claims/{eventId}` 의 응답이 **완전히 같은 모양**이다.
 * 폴링용 경량 DTO 를 따로 두지 않는다 — 20건이 1건으로 줄어 낭비는 이미 해결됐고, 거기서
 * 필드를 더 깎으면 화면에 렌더러가 두 벌 필요해진다
 * (`ChargeDetailResponseDto` 가 같은 판단을 적어 두었다).
 *
 * ## 폴링 중 실제로 변하는 것은 셋뿐이다
 *
 * `claimStatus` · `claimedAt` · `claimTxHash`. 나머지는 정산이 끝난 뒤로 바뀌지 않는다.
 */
export class MyClaimItemDto {
  @ApiProperty({
    description:
      '경기의 **DB 기본키**. 수령 API 3종이 전부 이 값으로 대상을 지정한다. ' +
      '**문자열이다** — BIGINT 라 number 로 다루면 정밀도를 잃는다.',
    example: '12',
  })
  eventId!: string;

  @ApiProperty({ description: '경기 제목', example: '9/5 두산 vs LG' })
  eventTitle!: string;

  @ApiProperty({
    description:
      '경기 상태. **저장된 값 그대로다** — 이 목록은 이미 체결된 내 베팅만 보여주므로 ' +
      '목록 API 같은 조회 시점 마감 판정을 하지 않는다.',
    enum: BETTING_EVENT_STATUSES,
    example: 'SETTLED',
  })
  eventStatus!: BettingEventStatus;

  @ApiProperty({
    description: '내가 고른 선택지 번호',
    example: 0,
  })
  optionIndex!: number;

  @ApiProperty({
    description: '내가 고른 선택지 라벨',
    example: '두산 베어스',
  })
  optionLabel!: string;

  @ApiProperty({
    description: '내가 건 금액. 정수 문자열',
    example: '1000',
  })
  amount!: string;

  @ApiProperty({
    description: '승리 선택지 번호. 정산 전이거나 취소된 경기면 `null`',
    example: 0,
    nullable: true,
  })
  winningOptionIndex!: number | null;

  @ApiProperty({
    description:
      '정산 확정 시각 (ISO 8601). 정산 전이거나 취소된 경기면 `null`',
    example: '2026-09-05T12:00:00.000Z',
    nullable: true,
  })
  settledAt!: string | null;

  @ApiProperty({
    description:
      '수령할 금액. **`null` 은 아직 정산되지 않았다는 뜻이고 `"0"` 은 받을 것이 없다는 뜻이다** — ' +
      '둘을 같게 취급하면 안 된다. 취소된 경기는 원금이 그대로 들어온다.\n\n' +
      '이 값을 쓰는 주체는 인덱서 하나뿐이며, 컨트랙트와 같은 순서의 정수 연산으로 산출된다.',
    example: '2375',
    nullable: true,
  })
  payoutAmount!: string | null;

  @ApiProperty({
    description:
      '수령 상태. **서버가 계산해 내려주는 파생값이다** — 프론트가 세 컬럼 조합으로 판정하면 ' +
      '같은 규칙이 두 곳에 생긴다.\n\n' +
      '- `PENDING_SETTLEMENT` 결과 대기 중. **폴링할 필요가 없다** (관리자가 언제 확정할지 모른다)\n' +
      '- `CLAIMABLE` 수령 버튼을 띄운다\n' +
      '- `CLAIMING` 보냈고 확정 대기 중. **이 상태일 때만 폴링한다**\n' +
      '- `CLAIMED` 수령 완료. 폴링을 멈추고 `GET /me` 로 잔액을 다시 읽는다\n' +
      '- `NOTHING_TO_CLAIM` 미적중. 새로고침해도 달라지지 않는다',
    enum: CLAIM_STATUSES,
    example: 'CLAIMABLE',
  })
  claimStatus!: ClaimStatus;

  @ApiProperty({
    description:
      '수령 확정 시각 (ISO 8601). **온체인 지급 로그를 받은 시점이다** — 접수 시점이 아니다.',
    example: null,
    nullable: true,
  })
  claimedAt!: string | null;

  @ApiProperty({
    description:
      '수령 트랜잭션 해시. **접수 직후 채워지므로 값이 있다고 수령이 끝난 것은 아니다** — ' +
      '완료 판정은 `claimedAt` 이 한다. 확정이 오래 걸릴 때 체인에 직접 물어볼 단서다.',
    example: null,
    nullable: true,
  })
  claimTxHash!: string | null;
}

/**
 * 내 수령 목록 페이지 (S15P21A503-196).
 *
 * **범위는 내 `CONFIRMED` 베팅 전부다.** 정산이 끝난 것만 주면 *"내가 건 경기 결과가 아직
 * 안 나왔다"* 를 볼 자리가 없어져, 사용자는 자기 베팅이 사라진 것으로 본다.
 *
 * **잔액을 싣지 않는다.** 정본은 `users.pointBalance` 이고 `GET /me` 가 돌려준다. 두 곳이
 * 잔액을 말하면 인덱서가 표시와 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다.
 */
export class MyClaimsPageDto {
  @ApiProperty({
    type: [MyClaimItemDto],
    description: '최신 베팅순',
  })
  items!: MyClaimItemDto[];

  @ApiProperty({ description: '요청한 페이지. 1부터', example: 1 })
  page!: number;

  @ApiProperty({ description: '요청한 페이지 크기', example: 20 })
  size!: number;

  @ApiProperty({ description: '조건에 맞는 전체 건수', example: 7 })
  totalElements!: number;

  @ApiProperty({
    description: '`ceil(totalElements / size)`. **0건이면 0이다**',
    example: 1,
  })
  totalPages!: number;
}
