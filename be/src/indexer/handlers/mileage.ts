import { Logger } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';

export const MILEAGE_RATE_PERCENT = 10n;

export interface GrantMileageResult {
  grantedCount: number;
  totalGrantedAmount: bigint;
}

const logger = new Logger('MileageHandler');

/**
 * 정산 확정된 이벤트의 모든 CONFIRMED 베팅에 대해 참여 보상 마일리지를 적립한다.
 *
 * ## 도메인 규칙
 * 1. 적중자 0명(`winnerPool === 0n`): 원금이 전액 환불되므로 마일리지를 적립하지 않는다 (무위험 어뷰징 방지).
 * 2. 정상 정산(`winnerPool > 0n`): CONFIRMED 상태인 베팅액의 10%를 정수 절사(floor)하여 적립한다.
 * 3. 멱등성: 이미 해당 `betId`로 `mileage_grants`에 존재하는 경우 건너뛴다 (Replay 시 중복 지급 차단).
 * 4. 동일 유저 집계: 복수 베팅을 한 유저는 단일 합산액으로 `users.mileageBalance`를 increment하여 락 경합을 방지한다.
 */
export async function grantMileageForSettledEvent(
  tx: Prisma.TransactionClient,
  eventId: bigint,
  winnerPool: bigint,
): Promise<GrantMileageResult> {
  if (winnerPool <= 0n) {
    logger.log(
      `이벤트 ${eventId} 는 적중자 0명(전액 환불)이므로 마일리지를 적립하지 않습니다.`,
    );
    return { grantedCount: 0, totalGrantedAmount: 0n };
  }

  const confirmedBets = await tx.bet.findMany({
    where: {
      eventId,
      status: 'CONFIRMED',
    },
    select: {
      id: true,
      userId: true,
      amount: true,
    },
    orderBy: { id: 'asc' },
  });

  if (confirmedBets.length === 0) {
    return { grantedCount: 0, totalGrantedAmount: 0n };
  }

  const betIds = confirmedBets.map((b) => b.id);
  const existingGrants = await tx.mileageGrant.findMany({
    where: { betId: { in: betIds } },
    select: { betId: true },
  });
  const alreadyGrantedSet = new Set(existingGrants.map((g) => g.betId));

  const targets = confirmedBets.filter((b) => !alreadyGrantedSet.has(b.id));
  if (targets.length === 0) {
    return { grantedCount: 0, totalGrantedAmount: 0n };
  }

  const grantData: Array<{ betId: bigint; userId: bigint; amount: bigint }> =
    [];
  const userMileageMap = new Map<bigint, bigint>();
  let totalGrantedAmount = 0n;

  for (const bet of targets) {
    const grantAmount = (bet.amount * MILEAGE_RATE_PERCENT) / 100n;
    if (grantAmount <= 0n) {
      continue;
    }

    grantData.push({
      betId: bet.id,
      userId: bet.userId,
      amount: grantAmount,
    });

    const currentTotal = userMileageMap.get(bet.userId) ?? 0n;
    userMileageMap.set(bet.userId, currentTotal + grantAmount);
    totalGrantedAmount += grantAmount;
  }

  if (grantData.length > 0) {
    await tx.mileageGrant.createMany({
      data: grantData,
    });

    for (const [userId, amount] of userMileageMap.entries()) {
      await tx.user.update({
        where: { id: userId },
        data: {
          mileageBalance: {
            increment: amount,
          },
        },
      });
    }
  }

  logger.log(
    `이벤트 ${eventId} 마일리지 적립 완료: ${grantData.length}건, 총 ${totalGrantedAmount} MLG`,
  );

  return {
    grantedCount: grantData.length,
    totalGrantedAmount,
  };
}
