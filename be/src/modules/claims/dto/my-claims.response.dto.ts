import { ApiProperty } from '@nestjs/swagger';
import { BET_STATUSES } from '@app/shared';
import type { BetStatus } from '@app/shared';
import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared';
import { MANUAL_REVIEW_MARKERS } from '../../../common/manual-review-markers';
import { CLAIM_STATUSES, type ClaimStatus } from '../claim-status';

/**
 * 내 수령 건 하나 (S15P21A503-196).
 *
 * ## 목록과 단건이 같은 클래스를 쓴다
 *
 * `GET /users/{userId}/claims` 의 항목과 `GET /users/{userId}/claims/{eventId}` 의 응답이 **완전히 같은 모양**이다.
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

  @ApiProperty({ description: '경기 제목', example: '두산 vs LG' })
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
    description:
      '내가 고른 선택지 라벨. 경기 수집 워커가 채우는 값은 축약명이다 (ADR-0013)',
    example: '두산',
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
      '이 경기의 **전체 참여 풀**. 정수 문자열 (S15P21A503-408).\n\n' +
      '`payoutAmount` 가 어떻게 나왔는지를 화면이 보여줄 수 있게 하는 값 셋 중 하나다 — ' +
      '`EventSettled` 온체인 로그가 실어 온 것을 그대로 옮긴다. **서버가 다시 계산하거나 ' +
      '세 값의 관계를 검산해 보정하지 않는다.**\n\n' +
      '산식: `netPool = totalPool - rake`, `payoutAmount = floor(amount × netPool / winnerPool)`\n\n' +
      '- `null` — **정산되지 않았다.** 정산 전 · 취소된 경기\n' +
      '- `"0"` — 정산됐고 실제로 0이다. `null` 과 다르다 (`payoutAmount` 와 같은 규칙)\n\n' +
      '⚠️ **경기 단위 값이다.** 같은 경기에 참여한 모두가 같은 값을 본다 — 사용자마다 ' +
      '다른 것은 `payoutAmount` 뿐이다. 세 필드는 함께 채워지므로 셋 다 `null` 이거나 ' +
      '셋 다 값이 있다.',
    type: String,
    example: '10000',
    nullable: true,
  })
  totalPool!: string | null;

  @ApiProperty({
    description:
      '**승리 선택지에 걸린 풀**. 정수 문자열 (S15P21A503-408). 배당 산식의 분모다.\n\n' +
      '`"0"` 은 **적중자가 0명**이라는 뜻이고, 그때는 모든 참여자의 `payoutAmount` 가 ' +
      '`"0"` 이 된다. `null`(정산 전·취소)과 구분해야 한다.\n\n' +
      '나머지 규칙은 `totalPool` 과 같다.',
    type: String,
    example: '4000',
    nullable: true,
  })
  winnerPool!: string | null;

  @ApiProperty({
    description:
      '**수수료 금액**. 정수 문자열 (S15P21A503-408).\n\n' +
      '🔴 **비율이 아니라 금액이다.** `5%` 같은 값이 아니라 실제로 떼인 포인트 수다 — ' +
      '`netPool = totalPool - rake` 가 그 근거다. 화면에 `수수료 500 P` 로 그린다.\n\n' +
      '⚠️ **적중자가 0명이면 `totalPool` 과 같을 수 있다.** 나눠 줄 상대가 없어 전액이 ' +
      '수수료로 남는 경우다 — 두 값이 같다고 버그가 아니다.\n\n' +
      '나머지 규칙은 `totalPool` 과 같다.',
    type: String,
    example: '500',
    nullable: true,
  })
  rake!: string | null;

  @ApiProperty({
    description:
      '실제 적립된 마일리지. 정수 문자열 (S15P21A503-407).\n\n' +
      '**DB 의 적립 기록을 그대로 옮긴 값이다** — 서버가 베팅액으로 다시 계산하지 않는다. ' +
      '화면도 `amount` 의 10% 를 재계산하지 말고 이 값을 쓴다. 적립률이 바뀌면 과거 기록과 ' +
      '어긋난다.\n\n' +
      '- 값이 있다 — 그 금액이 실제로 적립됐다. **적중·미적중·적중자 0명을 가리지 않는다**\n' +
      '- `null` — 적립 기록이 없다. 정산 전 · 취소 · `QUEUED`/`REJECTED` · 정산됐지만 미적립\n\n' +
      '⚠️ `isHit` · `payoutAmount` 로 적립 여부를 추측하면 안 된다. 판정 기준은 **기록의 ' +
      '존재 여부 하나뿐**이다.',
    type: String,
    example: '100',
    nullable: true,
  })
  mileageAmount!: string | null;

  @ApiProperty({
    description:
      '수령 상태. **서버가 계산해 내려주는 파생값이다** — 프론트가 세 컬럼 조합으로 판정하면 ' +
      '같은 규칙이 두 곳에 생긴다.\n\n' +
      '- `PENDING_SETTLEMENT` 결과 대기 중. **폴링할 필요가 없다** (관리자가 언제 확정할지 모른다)\n' +
      '- `CLAIMABLE` 수령 버튼을 띄운다\n' +
      '- `CLAIMING` 보냈고 확정 대기 중. **이 상태일 때만 폴링한다**\n' +
      '- `CLAIMED` 수령 완료. 폴링을 멈추고 `GET /users/{userId}` 로 잔액을 다시 읽는다\n' +
      '- `NOTHING_TO_CLAIM` 미적중. 새로고침해도 달라지지 않는다',
    enum: CLAIM_STATUSES,
    example: 'CLAIMABLE',
  })
  claimStatus!: ClaimStatus | null;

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

  @ApiProperty({
    description:
      '베팅의 처리 상태 (S15P21A503-205). **`eventStatus` 와 다른 축이다** — 이쪽은 내 베팅이 ' +
      '체인에 들어갔는지, 저쪽은 경기가 어느 단계인지를 말한다.\n\n' +
      '`QUEUED` 는 **포인트가 예약으로 잠긴 상태**다 — 접수는 총액을 깎지 않고 그만큼을 ' +
      '잠근 뒤 체인의 결말을 기다린다. 실제 차감은 온체인 확정 때다.',
    enum: BET_STATUSES,
    example: 'CONFIRMED',
  })
  betStatus!: BetStatus;

  @ApiProperty({
    description:
      '참가한 시각 (ISO 8601, S15P21A503-205). 목록은 이 값의 내림차순이다.',
    example: '2026-09-08T01:41:12.482Z',
  })
  createdAt!: string;

  @ApiProperty({
    description:
      '**베팅이 기록된** 트랜잭션 해시 (S15P21A503-205). ⚠️ `claimTxHash`(수령 트랜잭션)와 ' +
      '다른 값이다.\n\n' +
      '`null` 은 실패가 아니다 — 아직 체인에 안 실렸거나(`QUEUED`), 안 실릴 것(`REJECTED`)이다.',
    example:
      '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    nullable: true,
  })
  betTxHash!: string | null;

  @ApiProperty({
    description:
      '베팅이 기록된 체인 ID (S15P21A503-205). **줄마다 내려준다** — 화면이 환경변수 하나로 ' +
      '가정하면 개발 중 체인을 오간 기록이 섞였을 때 탐색기 링크가 틀린 체인을 가리킨다.',
    example: 31337,
    nullable: true,
  })
  chainId!: number | null;

  @ApiProperty({
    description:
      '거절 사유 코드 (S15P21A503-205). `betStatus` 가 `REJECTED` 일 때만 채워진다.\n\n' +
      '`@app/shared` 의 `REJECT_REASONS`(온체인 사유, `DEADLINE_EXPIRED` 등) 또는 ' +
      '`SERVER_REJECT_REASONS`(서버 발행 사유, `SOFT_CLAWBACK`) 코드값이다 — 화면 문구는 ' +
      '둘을 합친 `REJECT_REASON_MESSAGES` 로 만든다. **만료와 온체인 거절이 같은 ' +
      '`REJECTED` 라, 둘을 구분하는 것은 이 값뿐이다.**\n\n' +
      // 🔴 `bets.failReason` 에 붙는 **둘만** 적는다. MINT_DELAY 는
      // `point_transactions.failReason` 쪽이라 이 문장의 주어가 아니다 —
      // `MANUAL_REVIEW_MARKERS` 를 통째로 펼치면 문서가 틀린 말을 하게 된다.
      '🔴 `bets.failReason` 에는 운영자용 표식' +
      `(\`${MANUAL_REVIEW_MARKERS.STRANDED}\` · \`${MANUAL_REVIEW_MARKERS.REORG}\`)` +
      '도 들어가지만 **그것들은 여기로 나오지 않는다** ' +
      '(S15P21A503-458) — `REJECTED` 가 아닌 행에 붙기 때문이다.',
    example: 'DEADLINE_EXPIRED',
    nullable: true,
  })
  rejectReason!: string | null;

  @ApiProperty({
    description:
      '이 베팅이 적중했나 (S15P21A503-205, 완료 기준 ⑤). **`null` 이 세 번째 값이다.**\n\n' +
      '- `true` / `false` — 정산이 끝났고 판정이 났다\n' +
      '- `null` — 아직 판정할 것이 없다. 정산 전 · 취소된 경기 · `QUEUED`/`REJECTED`\n\n' +
      '`false` 는 "틀렸다" 이지 "아직 모른다" 가 아니다. 둘을 같은 값으로 만들면 화면이 ' +
      '대기 중인 베팅을 미적중으로 그린다.',
    example: true,
    nullable: true,
  })
  isHit!: boolean | null;
}

/**
 * 내 수령 목록 페이지 (S15P21A503-196).
 *
 * **범위는 내 `CONFIRMED` 베팅 전부다.** 정산이 끝난 것만 주면 *"내가 건 경기 결과가 아직
 * 안 나왔다"* 를 볼 자리가 없어져, 사용자는 자기 베팅이 사라진 것으로 본다.
 *
 * **잔액을 싣지 않는다.** 정본은 잔액 네 칸에서 파생되고 `GET /users/{userId}` 가 돌려준다. 두 곳이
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

  @ApiProperty({
    description:
      '적중률 (S15P21A503-205, 완료 기준 ⑤). 소수 4자리. **분모가 0이면 `null` 이다.**\n\n' +
      '`0` 은 "다 틀렸다" 이고 `null` 은 "아직 판정할 것이 없다" 다 — 신규 회원에게 0% 를 ' +
      '보여주면 안 된다.\n\n' +
      '⚠️ **필터·페이지와 무관한 전체 집계다.** `?status=QUEUED` 로 걸러도 이 값은 내 전적 ' +
      '전체를 가리킨다 — 한 쪽만의 적중률은 의미가 없다.',
    example: 0.5,
    nullable: true,
  })
  hitRate!: number | null;

  @ApiProperty({
    description:
      '적중률의 분모 (S15P21A503-205). 체결됐고 정산까지 끝난 내 베팅 수.\n\n' +
      '**취소된 경기와 `QUEUED`·`REJECTED` 는 빠진다** — 취소는 없던 일이 됐으므로 맞고 ' +
      '틀리고가 없고, 나머지 둘은 체인에 들어가지 않았다.',
    example: 2,
  })
  settledBets!: number;

  @ApiProperty({
    description:
      '적중률의 분자 (S15P21A503-205). 분모 중 승리 선택지를 고른 건 수.',
    example: 1,
  })
  hitBets!: number;
}
