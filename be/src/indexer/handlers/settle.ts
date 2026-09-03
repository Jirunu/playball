import { Logger } from '@nestjs/common';
import { BETTING_EVENT_STATUSES, BET_STATUSES } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseEventCancelled, parseEventSettled } from './args';
import { grantMileageForSettledEvent } from './mileage';

const logger = new Logger('SettleHandler');

const SETTLED = BETTING_EVENT_STATUSES[2]; // 'SETTLED'
const CANCELLED = BETTING_EVENT_STATUSES[3]; // 'CANCELLED'
const CONFIRMED = BET_STATUSES[1]; // 'CONFIRMED'

/**
 * `EventSettled` 로그를 받아 이벤트를 SETTLED 로 전이하고 승리 배당금을 산출해 bets.payoutAmount 에 기록한다.
 *
 * ## 정산 산식 불변식 (Solidity 와 동일)
 * ```
 * netPool = totalPool - rake
 * payoutAmount = floor((bet.amount * netPool) / winnerPool)
 * ```
 *
 * ## 절사 잔여분(dust) 처리 원칙
 * - 정수 나눗셈 버림(floor)으로 인해 발생하는 자투리(dust)는 특정 베팅자에게 임의 배분하지 않는다.
 * - 온체인 스마트컨트랙트(PredictionMarket)와 100% 동일하게 버림 계산된 수치만 기록함으로써
 *   온체인 claimFor 실제 지급액과 DB 장부의 1:1 일치성을 유지한다.
 * - 잔여 dust 는 스마트컨트랙트 계좌에 안전하게 잔류한다.
 *
 * ## 승자 0명 (winnerPool === 0n) 엣지 케이스 (S15P21A503-290)
 * - 승리 옵션에 베팅한 사람이 아무도 없는 경우 모든 CONFIRMED 베팅에 전원 미지급(payoutAmount = 0n) 처리한다.
 */
export async function handleEventSettled(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseEventSettled(event.args);
  if (!parsed.ok) {
    logger.warn(`EventSettled 파싱 실패: ${parsed.reason}`);
    return;
  }

  const { eventId, winningOptionIndex, totalPool, winnerPool, rake } =
    parsed.value;

  const eventRow = await tx.bettingEvent.findUnique({
    where: { chainEventId: eventId },
    select: { id: true, status: true },
  });

  if (!eventRow) {
    logger.warn(
      `EventSettled 대상 이벤트가 DB에 없음 (원장 순서 지연): chainEventId=${eventId}`,
    );
    return;
  }

  // 상호 배타적 종결 상태 방어: 이미 CANCELLED 된 이벤트는 SETTLED 로 바뀔 수 없다
  if (eventRow.status === CANCELLED) {
    logger.warn(
      `EventSettled 이미 취소(CANCELLED)된 이벤트에 정산 로그 수신: id=${eventRow.id}`,
    );
    return;
  }

  // 1. 이벤트 상태 전이
  await tx.bettingEvent.update({
    where: { id: eventRow.id },
    data: {
      status: SETTLED,
      winningOptionIndex,
      settledAt: new Date(),
    },
  });

  // 2. 적중자 0명 (winnerPool === 0n) 인 경우: 모든 CONFIRMED 베팅 전원 미지급 (payoutAmount = 0n) 일괄 갱신
  if (winnerPool === 0n) {
    logger.log(
      `EventSettled 적중자 0명 (winnerPool=0): 전원 미지급 (payoutAmount=0) 처리 id=${eventRow.id}`,
    );
    await tx.bet.updateMany({
      where: {
        eventId: eventRow.id,
        status: CONFIRMED,
      },
      data: {
        payoutAmount: 0n,
      },
    });

    // 참여자 전원 마일리지 적립 (winnerPool <= 0n 가드는 mileage.ts 에 위임)
    await grantMileageForSettledEvent(tx, eventRow.id, winnerPool);
    return;
  }

  // 3. 미적중(패배 옵션) CONFIRMED 베팅 payoutAmount = 0n 일괄 갱신 (단일 쿼리 최적화)
  await tx.bet.updateMany({
    where: {
      eventId: eventRow.id,
      status: CONFIRMED,
      optionIndex: { not: winningOptionIndex },
    },
    data: {
      payoutAmount: 0n,
    },
  });

  // 4. 승리 옵션 CONFIRMED 베팅 배당금 산출 및 갱신
  const netPool = totalPool >= rake ? totalPool - rake : 0n;

  const winnerBets = await tx.bet.findMany({
    where: {
      eventId: eventRow.id,
      status: CONFIRMED,
      optionIndex: winningOptionIndex,
    },
    select: { id: true, amount: true },
  });

  for (const bet of winnerBets) {
    const payoutAmount = (bet.amount * netPool) / winnerPool;
    await tx.bet.update({
      where: { id: bet.id },
      data: { payoutAmount },
    });
  }

  // 5. 참여자 전원 마일리지 적립 (Slice 1.7.2)
  await grantMileageForSettledEvent(tx, eventRow.id, winnerPool);

  logger.log(
    `EventSettled 정산 완료: id=${eventRow.id}, winOption=${winningOptionIndex}, winnerBets=${winnerBets.length}, netPool=${netPool}`,
  );
}

/**
 * `EventCancelled` 로그를 받아 이벤트를 CANCELLED 로 전이하고 모든 CONFIRMED 베팅에 원금 환불액(payoutAmount = amount)을 기록한다.
 */
export async function handleEventCancelled(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseEventCancelled(event.args);
  if (!parsed.ok) {
    logger.warn(`EventCancelled 파싱 실패: ${parsed.reason}`);
    return;
  }

  const { eventId } = parsed.value;

  const eventRow = await tx.bettingEvent.findUnique({
    where: { chainEventId: eventId },
    select: { id: true, status: true },
  });

  if (!eventRow) {
    logger.warn(
      `EventCancelled 대상 이벤트가 DB에 없음: chainEventId=${eventId}`,
    );
    return;
  }

  // 상호 배타적 종결 상태 방어: 이미 SETTLED 된 이벤트는 CANCELLED 로 바뀔 수 없다
  if (eventRow.status === SETTLED) {
    logger.warn(
      `EventCancelled 이미 정산(SETTLED)된 이벤트에 취소 로그 수신: id=${eventRow.id}`,
    );
    return;
  }

  // 1. 이벤트 상태 전이
  await tx.bettingEvent.update({
    where: { id: eventRow.id },
    data: {
      status: CANCELLED,
      cancelledAt: new Date(),
    },
  });

  // 2. 해당 이벤트의 모든 CONFIRMED 베팅 원금 환불액 기록
  const confirmedBets = await tx.bet.findMany({
    where: {
      eventId: eventRow.id,
      status: CONFIRMED,
    },
    select: { id: true, amount: true },
  });

  for (const bet of confirmedBets) {
    await tx.bet.update({
      where: { id: bet.id },
      data: { payoutAmount: bet.amount },
    });
  }

  logger.log(
    `EventCancelled 취소 처리 완료 (원금 환불 산출): id=${eventRow.id}, refundedBets=${confirmedBets.length}`,
  );
}
