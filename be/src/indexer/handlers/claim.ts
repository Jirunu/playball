/**
 * @file claim
 * @description Claimed(적중 배당 수령) 및 Refunded(취소 원금 환불 수령) 이벤트 프로젝션 핸들러.
 * 수령 완료를 bets 에 표시하고 표시 잔액을 증액한다.
 */

import { Logger } from '@nestjs/common';
import { rebalanceReservations } from '../../balance/ledger';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseClaimed, parseRefunded, type ClaimedArgs } from './args';

const logger = new Logger('ClaimHandler');

/**
 * Claimed 온체인 로그를 수신하여 적중 배당 수령을 확정합니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - Claimed 정규화 온체인 이벤트
 */
export async function handleClaimed(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseClaimed(event.args);
  if (!parsed.ok) {
    logger.warn(`Claimed 파싱 실패: ${parsed.reason}`);
    return;
  }

  await applyClaim(tx, event, parsed.value, 'Claimed');
}

/**
 * Refunded 온체인 로그를 수신하여 취소 이벤트의 원금 환불 수령을 확정합니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - Refunded 정규화 온체인 이벤트
 */
export async function handleRefunded(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseRefunded(event.args);
  if (!parsed.ok) {
    logger.warn(`Refunded 파싱 실패: ${parsed.reason}`);
    return;
  }

  await applyClaim(tx, event, parsed.value, 'Refunded');
}

/**
 * 수령 완료를 프로젝션에 반영합니다. 배당(`Claimed`)과 환불(`Refunded`)이 같은 처리를 받습니다.
 *
 * ## 왜 둘을 합치나
 *
 * 컨트랙트가 이벤트 상태를 보고 로그 **이름만** 나눴다(`PredictionMarket.claimFor`).
 * 백엔드가 할 일은 양쪽이 같다 — "이 사람 받아갔다" 를 적고 표시 잔액을 올린다.
 * 왜 받았는지는 `betting_events.status` 가 이미 말해 준다.
 *
 * ## 멱등성 — 이 핸들러의 핵심
 *
 * 같은 로그가 두 번 들어올 수 있다. 인덱서 재시작과 `replay` 는 **설계된 동작**이다.
 * "읽고 → 판단하고 → 쓰기" 로 나누면 그 사이에 두 번째 처리가 끼어들어 **잔액이 두 번 오른다.**
 * 그래서 판단과 쓰기를 `updateMany` 한 문장으로 합치고, 바뀐 행 수로 최초 처리 여부를 가른다.
 *
 * 🔴 **좌표 유니크(`chainId·txHash·logIndex`)를 자물쇠로 쓸 수 없다.** `bets` 의 그 세 컬럼은
 * **`BetPlaced` 좌표**이고 확정 핸들러(S15P21A503-189)가 소유한다. 수령 좌표로 덮어쓰면 그쪽과
 * 다툰다. 대신 `claimedAt IS NULL` 조건이 자물쇠 역할을 한다 — 스키마 주석의 상태 판정표가
 * 정확히 그 용도로 이 컬럼을 두었다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - 정규화 온체인 이벤트
 * @param args - 파싱된 수령 인자
 * @param logName - 로그 구분용 이벤트 이름
 */
async function applyClaim(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
  args: ClaimedArgs,
  logName: 'Claimed' | 'Refunded',
): Promise<void> {
  const eventRow = await tx.bettingEvent.findUnique({
    where: { chainEventId: args.eventId },
    select: { id: true },
  });

  // 원장 순서 지연 방어. 다른 핸들러와 같은 규약으로, 던지지 않고 건너뛴다 —
  // 여기서 예외가 나가면 인덱서가 멈춰 뒤따르는 정상 로그까지 처리되지 않는다.
  if (eventRow === null) {
    logger.warn(
      `${logName} 대상 이벤트가 DB 에 없음: chainEventId=${args.eventId}`,
    );
    return;
  }

  // 판단과 쓰기를 한 문장으로. 이미 claimedAt 이 있는 행은 조건에서 빠져 0건이 된다.
  const marked = await tx.bet.updateMany({
    where: {
      eventId: eventRow.id,
      walletAddress: args.user,
      claimedAt: null,
    },
    data: {
      claimedAt: new Date(),
      // API 가 전송 직후에도 이 칸을 채우지만(S15P21A503-196), 재시도로 여러 번 보낸 경우
      // **실제로 성사된 트랜잭션**은 로그가 실려 온 이것이다. 그래서 여기서 다시 쓴다.
      claimTxHash: event.txHash,
    },
  });

  if (marked.count === 0) {
    logger.warn(
      `${logName} 반영할 베팅이 없음 (이미 수령했거나 접수 기록이 없다): ` +
        `eventId=${eventRow.id} user=${args.user}`,
    );
    return;
  }

  // 지갑에 실제로 들어온 금액은 체인이 보낸 값이다. 우리가 산출해 둔 payoutAmount 는
  // 예상액이고, 둘은 항상 같아야 한다 — 인덱서가 컨트랙트와 같은 순서의 정수 연산을
  // 쓰도록 맞춰 두었다(S15P21A503-194). 어긋나면 그 정합성이 깨졌다는 신호라 남긴다.
  await warnOnPayoutMismatch(tx, eventRow.id, args, logName);

  const user = await tx.user.findUnique({
    where: { walletAddress: args.user },
    select: { id: true },
  });

  // 위 updateMany 가 1건을 바꿨다는 것은 그 지갑의 베팅 행이 있다는 뜻이고, 베팅 행은
  // userId FK 를 갖는다. 그래도 조회가 비면 잔액만 건너뛴다 — 수령 표시는 이미 남았다.
  if (user === null) {
    logger.error(
      `${logName} 수령자 계정을 찾지 못해 잔액을 올리지 못함: user=${args.user}`,
    );
    return;
  }

  // 상금은 **체인에서 지갑으로 실제 들어온 토큰**이므로 Hard 다. Soft 를 거치지 않는다.
  // 위 표시와 같은 트랜잭션이라 되감기면 둘 다 없던 일이 된다.
  await tx.user.update({
    where: { id: user.id },
    data: { hardBalance: { increment: args.amount } },
  });

  // 🔴 가용 Hard 가 늘었으므로 재배정을 부른다. Soft 에 걸려 전송되지 못하던 베팅이
  // 이 상금으로 덮여 곧바로 전송 가능해질 수 있다 — 부르지 않으면 그대로 만료된다.
  await rebalanceReservations(tx, user.id);

  logger.log(
    `${logName} 수령 확정: eventId=${eventRow.id} user=${args.user} ` +
      `amount=${args.amount.toString()} txHash=${event.txHash}`,
  );
}

/**
 * 지급액과 산출액이 어긋나면 경고를 남깁니다. 값을 고치지는 않습니다.
 *
 * 조용히 지나가면 산식 회귀를 아무도 보지 못한다. 반대로 여기서 처리를 멈추면 **체인에서
 * 이미 나간 돈이 잔액에 반영되지 않으므로**, 기록만 남기고 진행한다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param eventId - 내부 이벤트 ID
 * @param args - 파싱된 수령 인자
 * @param logName - 로그 구분용 이벤트 이름
 */
async function warnOnPayoutMismatch(
  tx: Prisma.TransactionClient,
  eventId: bigint,
  args: ClaimedArgs,
  logName: 'Claimed' | 'Refunded',
): Promise<void> {
  const bet = await tx.bet.findUnique({
    where: {
      eventId_walletAddress: { eventId, walletAddress: args.user },
    },
    select: { payoutAmount: true },
  });

  if (
    bet !== null &&
    bet.payoutAmount !== null &&
    bet.payoutAmount !== args.amount
  ) {
    logger.error(
      `${logName} 지급액 불일치 — 산출 ${bet.payoutAmount.toString()} / 체인 ${args.amount.toString()} ` +
        `(eventId=${eventId} user=${args.user}). 잔액은 체인 값으로 반영한다`,
    );
  }
}
