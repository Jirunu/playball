/**
 * @file bet
 * @description BetPlaced(베팅 체결 확정) 및 BetRejected(베팅 거절 및 포인트 환불) 온체인 이벤트 프로젝션 핸들러
 */

import { Logger } from '@nestjs/common';
import { BET_STATUSES, rejectReasonFromNumber } from '@app/shared';
import { consumeReservation, releaseReservation } from '../../balance/ledger';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseBetPlaced, parseBetRejected } from './args';

const logger = new Logger('BetHandler');

const QUEUED = BET_STATUSES[0];
const CONFIRMED = BET_STATUSES[1];
const REJECTED = BET_STATUSES[2];

/** 미확인 거절 사유 코드 문자열 포맷팅 */
const unknownReason = (reason: number) => `UNKNOWN_REASON_${reason}`;

/** 베팅 레코드 및 연관 이벤트 정보 타입 */
type BetRow = {
  id: bigint;
  userId: bigint;
  status: string;
  optionIndex: number;
  amount: bigint;
  chainId: number | null;
  txHash: string | null;
  logIndex: number | null;
  event: { chainEventId: string };
};

/**
 * 지갑 주소와 논스로 접수된 베팅 레코드를 단건 조회합니다.
 *
 * 동일 논스로 복수 건이 조회되는 이상 상황을 검출하기 위해 최대 2건을 조회합니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param walletAddress - 베팅 참여자 지갑 주소 (소문자)
 * @param nonce - 정규형 10진수 논스 문자열
 * @returns BetRow 레코드, 'none'(미존재), 또는 'ambiguous'(중복)
 */
async function findBet(
  tx: Prisma.TransactionClient,
  walletAddress: string,
  nonce: string,
): Promise<BetRow | 'none' | 'ambiguous'> {
  const rows = await tx.bet.findMany({
    where: { walletAddress, nonce },
    take: 2,
    select: {
      id: true,
      userId: true,
      status: true,
      optionIndex: true,
      amount: true,
      chainId: true,
      txHash: true,
      logIndex: true,
      event: { select: { chainEventId: true } },
    },
  });

  const [first] = rows;
  if (first === undefined) return 'none';
  if (rows.length > 1) return 'ambiguous';
  return first;
}

/** 베팅 레코드 조회 실패 시 경고 로그 기록 */
function logLookupFailure(
  outcome: 'none' | 'ambiguous',
  eventName: string,
  bettor: string,
  nonce: string,
): void {
  const where = `${eventName} bettor=${bettor} nonce=${nonce}`;
  if (outcome === 'none') {
    logger.warn(`접수 건을 찾을 수 없어 건너뜀 — ${where}`);
    return;
  }
  logger.warn(`같은 논스의 접수 건이 둘 이상이라 건너뜀 — ${where}`);
}

/**
 * BetPlaced 온체인 이벤트를 처리하여 대기 중인 베팅을 확정(CONFIRMED) 상태로 전이합니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - BetPlaced 정규화 온체인 이벤트
 */
export async function handleBetPlaced(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseBetPlaced(event.args);
  if (!parsed.ok) {
    logger.warn(`args 파싱 실패로 건너뜀 — ${parsed.reason}`);
    return;
  }
  const args = parsed.value;

  const found = await findBet(tx, args.bettor, args.nonce);
  if (found === 'none' || found === 'ambiguous') {
    logLookupFailure(found, 'BetPlaced', args.bettor, args.nonce);
    return;
  }
  const bet = found;

  const coordinates = {
    chainId: event.chainId,
    txHash: event.txHash,
    logIndex: event.logIndex,
  };

  // ── 멱등 · 이상 상황 ─────────────────────────────────────────
  if (bet.status === CONFIRMED) {
    const sameLog =
      bet.chainId === coordinates.chainId &&
      bet.txHash === coordinates.txHash &&
      bet.logIndex === coordinates.logIndex;
    // **replay 가 매번 여기로 온다.** resetProjections 는 bets 를 비우지 않으므로
    // (아래 index.ts 주석) 재구축 때 이미 CONFIRMED 다. 정상 경로라 warn 하지 않는다.
    if (sameLog) return;
    // 다른 온체인 좌표로 이미 확정된 경우 덮어쓰기 방지
    logger.warn(
      `이미 다른 로그로 확정된 건이라 건너뜀 — nonce=${args.nonce} ` +
        `기존=${String(bet.txHash)}#${String(bet.logIndex)} ` +
        `신규=${event.txHash}#${event.logIndex}`,
    );
    return;
  }

  if (bet.status !== QUEUED) {
    logger.warn(
      `대기 상태가 아닌 건에 확정 로그가 와서 건너뜀 — ` +
        `nonce=${args.nonce} status=${bet.status}`,
    );
    return;
  }

  // 온체인 이벤트 인자와 DB 접수 원본 대조
  const mismatch = [
    bet.event.chainEventId === args.eventId
      ? null
      : `eventId DB=${bet.event.chainEventId} 로그=${args.eventId}`,
    bet.optionIndex === args.optionIndex
      ? null
      : `optionIndex DB=${bet.optionIndex} 로그=${args.optionIndex}`,
    bet.amount === args.amount
      ? null
      : `amount DB=${bet.amount.toString()} 로그=${args.amount.toString()}`,
  ].filter((m): m is string => m !== null);

  if (mismatch.length > 0) {
    logger.warn(
      `로그와 접수 내용이 달라 건너뜀 — nonce=${args.nonce} · ${mismatch.join(' · ')}`,
    );
    return;
  }

  await tx.bet.update({
    where: { id: bet.id },
    data: {
      status: CONFIRMED,
      ...coordinates,
      blockNumber: event.blockNumber,
    },
  });

  // 🔴 **여기가 잔액이 실제로 줄어드는 자리다** (S15P21A503-355).
  //
  // 옛 모델은 접수가 즉시 차감했고 이 핸들러는 잔액에 손대지 않았다. 새 모델은 접수가
  // **예약만** 하므로 실제 차감이 이 자리로 옮겨왔다. 빠뜨리면 예약이 영원히 풀리지 않고
  // 잔액도 줄지 않아 **사용자가 같은 돈을 두 번 쓴다.**
  //
  // 위 상태 검사(CONFIRMED 면 return)가 재처리를 막지만, 이 함수 자체도 멱등이다 —
  // 예약이 이미 0 이면 0 을 뺀다.
  await consumeReservation(tx, 'BET', bet.id);
}

/**
 * BetRejected 온체인 이벤트를 처리하여 베팅을 REJECTED 상태로 변경하고 선차감된 포인트를 환불합니다.
 *
 * 멱등성 보장:
 * `status === QUEUED`인 경우에만 REJECTED 전이 및 포인트 환불(increment)을 단일 트랜잭션으로 수행합니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - BetRejected 정규화 온체인 이벤트
 */
export async function handleBetRejected(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseBetRejected(event.args);
  if (!parsed.ok) {
    logger.warn(`args 파싱 실패로 건너뜀 — ${parsed.reason}`);
    return;
  }
  const args = parsed.value;

  const found = await findBet(tx, args.bettor, args.nonce);
  if (found === 'none' || found === 'ambiguous') {
    logLookupFailure(found, 'BetRejected', args.bettor, args.nonce);
    return;
  }
  const bet = found;

  // 이미 거절 및 환불 처리 완료된 건은 멱등하게 스킵
  if (bet.status === REJECTED) {
    return;
  }

  if (bet.status !== QUEUED) {
    logger.warn(
      `대기 상태가 아닌 건에 거절 로그가 와서 건너뜀 — ` +
        `nonce=${args.nonce} status=${bet.status}`,
    );
    return;
  }

  const code = rejectReasonFromNumber(args.reason);
  if (code === undefined) {
    logger.warn(
      `표에 없는 거절 사유 번호 — nonce=${args.nonce} reason=${args.reason}`,
    );
  }

  // 상태 전이 및 예약 해제를 원자적으로 수행
  await tx.bet.update({
    where: { id: bet.id },
    data: {
      status: REJECTED,
      failReason: code ?? unknownReason(args.reason),
    },
  });

  // **증액하지 않는다.** 전송이 거절됐으므로 토큰이 나간 적이 없다 — 돌려줄 것이 없고
  // 잠금만 푼다. 옛 환불은 두 번 실행되면 잔액이 두 번 늘었지만, 해제는 두 번 실행돼도
  // 이미 0 이면 아무 일도 일어나지 않는다.
  //
  // 내부에서 재배정까지 한다. 이 해제로 가용 Hard 가 늘어 Soft 에 걸려 있던 **다른**
  // 베팅이 전송 가능해질 수 있다.
  await releaseReservation(tx, 'BET', bet.id);
}
