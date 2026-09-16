/**
 * @file mileage
 * @description 이벤트 정산 완료 시 참여자 대상 마일리지 지급 처리 핸들러 유틸리티
 */

import { Logger } from '@nestjs/common';
import { BET_STATUSES } from '@app/shared';
import type { Prisma } from '../../generated/prisma/client';

const CONFIRMED = BET_STATUSES[1];

/** 베팅 금액 대비 마일리지 지급 비율 (10%) */
export const MILEAGE_RATE_PERCENT = 10n;

/** 마일리지 지급 처리 결과 */
export interface GrantMileageResult {
  /** 지급된 베팅 건수 */
  grantedCount: number;
  /** 총 지급된 마일리지 수량 */
  totalGrantedAmount: bigint;
}

const logger = new Logger('MileageHandler');

/**
 * 정산 확정된 이벤트의 모든 CONFIRMED 베팅에 대해 참여 보상 마일리지를 적립합니다.
 *
 * 도메인 규칙:
 * 1. 정산 확정(EventSettled): 적중 여부와 무관하게 실제 포인트가 소진된 베팅에 대해 베팅액의 10%를 절사(floor) 적립합니다.
 * 2. 멱등성: 이미 해당 betId로 mileageGrant 이력이 존재하는 경우 중복 지급을 방지합니다.
 * 3. 동일 유저 집계: 한 유저가 여러 건 베팅한 경우 단일 합산액으로 mileageBalance를 increment합니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param eventId - 내부 데이터베이스 이벤트 ID
 * @returns 마일리지 지급 요약 결과
 */
export async function grantMileageForSettledEvent(
  tx: Prisma.TransactionClient,
  eventId: bigint,
): Promise<GrantMileageResult> {
  const confirmedBets = await tx.bet.findMany({
    where: {
      eventId,
      status: CONFIRMED,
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
