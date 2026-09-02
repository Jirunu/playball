import { Logger } from '@nestjs/common';
import { CHARGE_STATUSES, POINT_DIRECTIONS } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseTransfer, type TransferArgs } from './args';

/**
 * `Transfer` → 포인트 원장 완료 처리 + 표시 잔액 증가 (S15P21A503-175, Slice 1.0.2).
 *
 * ## 왜 민팅이 별도 이벤트가 아닌가
 *
 * 클로즈드 포인트 토큰이라 표준 ERC20 `Transfer` 하나로 민팅·소각을 모두 표현한다
 * (S15P21A503-173). 그래서 **한 슬롯을 두 티켓이 나눠 쓴다.**
 *
 * | 로그 | 뜻 | 담당 |
 * |---|---|---|
 * | `from = 0x0` | 민팅 (충전 확정) | 이 티켓 |
 * | `to = 0x0` | 소각 (인출 확정) | **S15P21A503-199** — 아래 자리를 비워 뒀다 |
 *
 * `HANDLERS` 는 이벤트 이름당 슬롯이 하나이므로, 레지스트리 키를 두고 다투지 않도록
 * 이 파일 안에서 분기한다. `-199` 는 `handleBurn` 을 더하고 분기 한 줄을 바꾸면 된다.
 *
 * ## 충전의 두 단계 — 왜 결제만으로 잔액을 늘리지 않는가
 *
 * ```
 * 사용자 결제       →  point_transactions.status = PAID   (오프체인, S15P21A503-174)
 * 백엔드 mint 제출  →  체인에 트랜잭션
 * 민팅 확정         →  Transfer(from=0x0)                 ← 여기서만 잔액이 는다
 *                      status = COMPLETED · pointBalance += value
 * ```
 *
 * 결제 성공만으로 늘리면 민팅이 실패했을 때 **DB 잔액이 체인보다 앞서 나간다.**
 * 사용자는 쓸 수 없는 포인트를 보게 된다. `users.pointBalance` 주석이 이 관계를 못 박아
 * 두었다 — *"표시용 선반영 잔액 — 원본은 체인 balanceOf"*.
 *
 * ## 던지지 않는다
 *
 * 핸들러가 던지면 인덱서 트랜잭션이 롤백되고 커서가 안 움직여서 **이벤트 하나가 인덱서
 * 전체를 세운다.** 이상 상황은 `warn` + 그 로그만 건너뛴다. 원장(`chain_events`)에는 이미
 * 들어가 있으므로 원인을 고친 뒤 replay 로 되살릴 수 있다.
 */
const logger = new Logger('TransferHandler');

/** ERC20 이 민팅·소각을 표현하는 관용 주소. 파서가 소문자로 낮춰서 온다. */
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

// 문자열 리터럴을 직접 쓰지 않는다 — `@app/shared` 가 상태값의 단일 정본이고,
// ERD v4.3 이 이 값들을 VarChar 로 저장하며 CHECK 제약도 걸지 않으므로 오타를 막는 곳이
// 그 파일뿐이다. 사용처에서 읽히도록 이름을 붙여 둔다.
const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];
const COMPLETED = CHARGE_STATUSES[2];

export async function handleTransfer(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseTransfer(event.args);
  if (!parsed.ok) {
    logger.warn(`args 파싱 실패로 건너뜀 — ${parsed.reason}`);
    return;
  }
  const args = parsed.value;

  if (args.from === ZERO_ADDRESS) {
    await confirmMint(tx, event, args);
    return;
  }

  if (args.to === ZERO_ADDRESS) {
    // 소각(인출 확정)은 S15P21A503-199 "포인트 인출 API와 소각 확정 처리" 의 몫이다.
    // 여기서 처리하면 그 티켓과 같은 줄을 두고 다투게 된다. 자리만 비워 둔다.
    return;
  }

  // **마켓 ↔ 사용자 전송. 이상 상황이 아니라 정상 트래픽이다.**
  //
  // 처음에는 여기서 warn 했다. ADR-0005 가 "사용자 간 전송을 막는다" 고 했으니 민팅도
  // 소각도 아닌 Transfer 는 있을 수 없다고 본 것이다. **틀렸다** — S15P21A503-173 이
  // 머지한 컨트랙트를 보면 두 함수가 마켓 전용으로 열려 있다.
  //
  //   transferFrom(user → market)   베팅 예치      S15P21A503-184
  //   transfer(market → user)       배당 · 환불 지급  S15P21A503-195
  //
  // 즉 **베팅 한 건마다, 배당 한 건마다 이 분기로 온다.** warn 을 두면 정상 트래픽에
  // 경고가 쏟아진다.
  //
  // 잔액을 여기서 건드려도 안 된다 — **양쪽 다 이중 반영이 된다.**
  //   · 베팅 예치는 접수 즉시 pointBalance 를 차감한다(schema.prisma 의 bets 주석)
  //   · 배당 지급은 Claimed 이벤트가 처리한다(S15P21A503-196)
  //
  // 사용자 간 전송은 컨트랙트가 `NotMarket` · `TransfersDisabled` 로 되돌리므로
  // 로그 자체가 생기지 않는다. 그래서 남는 분기가 없고, 조용히 건너뛴다.
}

/**
 * 민팅 확정 — 원장 한 줄을 완료 처리하고 그만큼 표시 잔액을 늘린다.
 *
 * ## 로그가 원장 줄을 가리키지 않는다
 *
 * `EventCreated` 는 `eventId` 로 대기소와 조인했다. **`Transfer` 에는 그런 것이 없다** —
 * `from`·`to`·`value` 뿐이다. `point_transactions` 에도 이어줄 키가 없는데, 스키마 주석이
 * 이유를 적어 두었다: *"CHARGE 는 백엔드 mint 라 유저 서명이 없다"*. 인출은 유저 서명의
 * `nonce` 로 짝을 찾을 수 있지만 충전은 그것이 없다.
 *
 * 컨트랙트 이벤트에 id 를 더하는 안은 불가능하다 — 표준 ERC20 `Transfer` 는 합의 가이드
 * D1 확정분이고, 파라미터를 더하면 topic0 이 바뀌어 표준에서 벗어난다.
 *
 * 그래서 **조건으로 찾는다**: `(userId, CHARGE, PAID, amount)` 중 가장 오래된 것.
 *
 * ⚠️ **금액이 같은 충전 두 건이 동시에 `PAID` 이면 어느 줄에 붙을지 임의다.** FIFO 라
 * 결정적이긴 하지만 "1번 민팅이 1번 신청" 이라고 단정할 수 없다. 다만 **총액과 줄 개수는
 * 정확**하고, 한 건만 민팅되면 나머지가 `PAID` 로 잔류해 실패 신호가 된다. 컨트랙트가
 * 표준 ERC20 인 이상 없앨 수 없는 한계다.
 */
async function confirmMint(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
  args: TransferArgs,
): Promise<void> {
  const coordinates = {
    chainId: event.chainId,
    txHash: event.txHash,
    logIndex: event.logIndex,
  };

  // **멱등성이 여기서 성립한다.**
  //
  // 잔액은 누적값이라 본질적으로 멱등하지 않다 — `increment` 를 두 번 실행하면 두 번
  // 늘어난다. S15P21A503-178 은 `upsert` 로 해결했지만 `increment` 에는 그런 장치가 없다.
  //
  // 그래서 `point_transactions` 의 `@@unique([chainId, txHash, logIndex])` 를 자물쇠로
  // 쓴다. **체인 좌표를 기록하는 행위가 곧 "이 로그를 소비했다" 는 표시가 된다.**
  // 이 가드가 없으면 replay 가 잔액을 두 배로 만든다.
  //
  // 정상 경로이므로 warn 하지 않는다 — replay 는 매번 여기로 온다.
  const alreadyApplied = await tx.pointTransaction.findUnique({
    where: { chainId_txHash_logIndex: coordinates },
    select: { id: true },
  });
  if (alreadyApplied !== null) return;

  const user = await tx.user.findUnique({
    where: { walletAddress: args.to },
    select: { id: true },
  });
  if (user === null) {
    // 감시 주소가 우리 토큰이 아니거나, 가입하지 않은 지갑으로 민팅된 경우.
    logger.warn(`민팅 대상 사용자가 없어 건너뜀 — to=${args.to}`);
    return;
  }

  // **`PAID` 만 받는다.** `REQUESTED` 줄에 민팅이 붙는다는 것은 *결제를 확인하지 않고
  // 민팅했다* 는 뜻이고 그건 사고다. 조용히 완료 처리하면 그 사고가 묻힌다.
  // 걸러내면 warn 이 남고 그 줄이 `REQUESTED` 로 잔류해 드러난다.
  const charge = await tx.pointTransaction.findFirst({
    where: {
      userId: user.id,
      direction: CHARGE,
      // 소비된 줄은 COMPLETED 가 되므로 이 조건이 재사용까지 막는다.
      // txHash 가 비었는지는 따로 보지 않는다 — 충전 API 가 제출 txHash 를 미리 채워도
      // 결합이 깨지지 않아야 한다(그 경우 아래 update 가 실제 로그 좌표로 덮는다).
      status: PAID,
      amount: args.value,
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (charge === null) {
    // **원장 줄을 새로 만들지 않는다.** 만들면 결제 근거 없이 잔액이 늘어난다 —
    // 잘못된 컨트랙트 주소를 감시하는 것만으로 사용자 포인트가 생겨난다.
    // 이 로그는 chain_events 에 남아 있으므로, 충전 API(S15P21A503-174)가 들어온 뒤
    // replay 로 되살릴 수 있다.
    logger.warn(
      `짝이 되는 PAID 충전 줄이 없어 건너뜀 — to=${args.to} value=${args.value.toString()}`,
    );
    return;
  }

  // 아래 둘은 폴러가 감싼 한 트랜잭션 안이다 — 원장만 완료되고 잔액이 안 는 상태가 없다.
  await tx.pointTransaction.update({
    where: { id: charge.id },
    data: {
      status: COMPLETED,
      ...coordinates,
      blockNumber: event.blockNumber,
    },
  });

  await tx.user.update({
    where: { id: user.id },
    data: { pointBalance: { increment: args.value } },
  });
}
