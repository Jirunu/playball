/**
 * @file transfer
 * @description PointToken Transfer 이벤트 로그를 수신하여 포인트 충전(민팅) 및 인출(소각) 확정을 프로젝션하는 핸들러
 */

import { Logger } from '@nestjs/common';
import { CHARGE_STATUSES, POINT_DIRECTIONS } from '@app/shared';
import { confirmToHard } from '../../balance/ledger';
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
    // 🔴 **소각은 여기서 처리하지 않는다** (S15P21A503-199).
    //
    // 같은 트랜잭션이 `PredictionMarket` 의 `Withdrawn(user, amount, nonce)` 도 남기고,
    // 인출 확정은 그쪽이 맡는다. 양쪽에서 처리하면 같은 인출이 두 번 반영된다.
    //
    // 왜 그쪽인가: 이 로그에는 **요청 식별자가 없다.** 같은 금액의 인출이 둘 떠 있으면 어느
    // 원장 줄의 소각인지 구분할 수 없어, 아래 민팅 확정처럼 금액 FIFO 추측을 해야 한다.
    // `Withdrawn` 에는 `nonce` 가 실려 있어 줄 하나를 정확히 짚는다.
    //
    // 민팅(`from === ZERO_ADDRESS`)만 이 핸들러가 갖는 이유도 같다 — `PointToken.mint` 는
    // 백엔드가 토큰 컨트랙트를 직접 부르는 경로라 짝이 되는 도메인 이벤트가 아예 없다.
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

  // 충전 원장 완료 처리 및 Soft→Hard 전환 (단일 트랜잭션 원자적 실행)
  await tx.pointTransaction.update({
    where: { id: charge.id },
    data: {
      status: COMPLETED,
      ...coordinates,
      blockNumber: event.blockNumber,
    },
  });

  // 지급이 아니라 **이동**이다 — `softBalance + hardBalance` 가 변하지 않는다.
  // 이관 이전 줄처럼 `softGranted` 가 0 이면 `hard += value` 만 남아 옛 동작과 같다.
  //
  // 🔴 **최종 확정(finality) 게이트는 아직 없다.** 지금은 로그를 읽는 즉시 전환하는데,
  // 그것은 이 변경 이전과 **같은 동작**이다(옛 코드도 즉시 증액했다). 확인 수·블록 해시를
  // 보고 보류·되돌림까지 하는 것은 S15P21A503-358 이 `FinalityPort` 로 붙인다.
  //
  // 이 함수는 멱등이 아니지만 위 좌표 중복 검사가 재처리를 먼저 막는다.
  await confirmToHard(tx, user.id, charge.id, args.value);
}
