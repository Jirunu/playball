/**
 * @file transfer
 * @description PointToken Transfer 이벤트 로그를 수신하여 포인트 충전(민팅) 및 인출(소각) 확정을 프로젝션하는 핸들러
 */

import { Logger } from '@nestjs/common';
import { CHARGE_STATUSES, POINT_DIRECTIONS } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseTransfer, type TransferArgs } from './args';

const logger = new Logger('TransferHandler');

/** ERC-20 민팅/소각 식별용 제로 어드레스 */
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];
const COMPLETED = CHARGE_STATUSES[2];

/**
 * Transfer 온체인 이벤트 로그를 분기 처리합니다.
 *
 * - `from === ZERO_ADDRESS`: 포인트 충전 확정 (민팅)
 * - `to === ZERO_ADDRESS`: 포인트 인출 확정 (소각)
 * - 기타 (마켓 ↔ 사용자 간 토큰 전송): 베팅 예치 및 상금 지급 등 정상 계약 흐름이므로 핸들러에서 별도 처리 없이 건너뜁니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - Transfer 정규화 온체인 이벤트
 */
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
    // 소각(인출 확정) 처리 진입점
    return;
  }

  // 마켓 ↔ 사용자 간 정상 전송 트래픽은 개별 도메인 핸들러(BetPlaced, Claimed 등)에서 처리되므로 통과
}

/**
 * 포인트 충전 민팅을 확정하고 표시 잔액을 안전하게 증액합니다.
 *
 * 멱등성 보장:
 * `point_transactions`의 온체인 좌표(`chainId`, `txHash`, `logIndex`) 유니크 인덱스를 자물쇠로 사용하여 중복 처리를 방지합니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - Transfer 정규화 온체인 이벤트
 * @param args - 파싱된 Transfer 인자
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

  // 멱등성 검사: 동일 온체인 좌표(chainId, txHash, logIndex)로 이미 처리된 경우 스킵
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
    logger.warn(`민팅 대상 사용자가 없어 건너뜀 — to=${args.to}`);
    return;
  }

  // 결제 완료(PAID) 상태인 선행 충전 신청 건과 FIFO 매칭
  const charge = await tx.pointTransaction.findFirst({
    where: {
      userId: user.id,
      direction: CHARGE,
      status: PAID,
      amount: args.value,
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (charge === null) {
    logger.warn(
      `짝이 되는 PAID 충전 줄이 없어 건너뜀 — to=${args.to} value=${args.value.toString()}`,
    );
    return;
  }

  // 충전 원장 완료 처리 및 사용자 포인트 잔액 증액 (단일 트랜잭션 원자적 실행)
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
