/**
 * @file bet
 * @description BetPlaced(베팅 체결 확정) 및 BetRejected(베팅 거절 및 포인트 환불) 온체인 이벤트 프로젝션 핸들러
 */

import { Logger } from '@nestjs/common';
import { BET_STATUSES, rejectReasonFromNumber } from '@app/shared';
import { consumeReservation, releaseReservation } from '../../balance/ledger';
import { appendNotification } from '../../notifications/notification-log';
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

  // 🔴 **여기서 멈추면 `consumeReservation` 에 도달하지 않는다** (감사 HND-01).
  //
  // 이미 `REJECTED` 인 건의 트랜잭션이 뒤늦게 채굴되면 토큰은 실제로 나가는데 이 반환
  // 때문에 `hardBalance` 가 줄지 않는다 — 체인 `balanceOf` 와 어긋나 **I7 이 깨지고
  // 사용자가 같은 금액을 한 번 더 쓴다.**
  //
  // 그런데 **그 상황을 여기서 막지 않는다. 상류에서 막는다** (S15P21A503-444 판단).
  //
  // | 티켓 | 무엇을 막나 |
  // |---|---|
  // | 451 | 만료 전에 `isNonceUsed('pending')` 로 묻는다. 논스가 닿았으면 **만료를 보류**하고 `QUEUED` 로 둔다 |
  // | 450 | 멈춘 배치를 회수할 때도 같은 질문을 한다. 닿았으면 편성을 풀지 않고 `STRANDED_MANUAL_REVIEW:` 만 붙인다 |
  //
  // 451 의 docstring 이 이 줄(`bet.ts`)을 직접 인용하며 그 가드를 만든 이유를 적어 두었다.
  //
  // ⚠️ **남은 창이 있다.** `'pending'` 은 확정이 아니라, 공개 RPC 로드밸런싱으로 그 tx 를
  // 못 본 노드에 걸리면 여전히 `false` 다. 그 창이 열리면 회계가 어긋난 채 남는다.
  // 여기서 잔액을 깎거나 상태를 되살리지 **않는** 것은 판단이다 — 체인에는 베팅이 있고
  // DB 에는 `REJECTED` 가 있는 상태를 어느 쪽으로 맞출지는 화면·알림 계약이 걸린 제품
  // 결정이고, 인덱서가 조용히 정할 일이 아니다. 필요해지면 별도 티켓에서 정한다.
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
 * BetRejected 온체인 이벤트를 처리하여 베팅을 REJECTED 상태로 변경하고 접수 때 잡아 둔
 * 예약을 해제합니다.
 *
 * 🔴 **환불이 아니라 해제다** (S15P21A503-355). 접수가 총액을 깎지 않고 그만큼을 잠갔을
 * 뿐이라 돌려줄 잔액이 없다 — `*Reserved` 만 줄인다. `increment` 로 고치면 거절될 때마다
 * 없던 포인트가 생긴다. 아래 본문 주석이 같은 것을 다시 못 박고 있다.
 *
 * 멱등성 보장:
 * `status === QUEUED`인 경우에만 REJECTED 전이 및 예약 해제를 단일 트랜잭션으로 수행합니다.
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

  // 🔴 **위 두 상태 게이트 안쪽이어야 한다** (S15P21A503-871). 리오그·재처리로 같은
  // `BetRejected` 로그가 다시 오면 `bet.status === REJECTED` 에서 되돌아가 여기까지
  // 오지 못한다 — 그것이 이 알림의 유일한 중복 방지 장치다. `appendNotification` 자체는
  // 부르는 만큼 줄을 늘리고 DB 에도 막을 제약이 없다(`notification-log.ts` 의 경고).
  //
  // 릴레이어의 마감 경과 거절(`relayer.service.ts` 의 `expireStaleBets`)도 같은 종류를
  // 남긴다. 두 경로를 `BET_REJECTED` 하나로 묶었고, 구분이 필요하면 화면이 `targetId` 로
  // `bets` 를 조인해 `failReason`(`DEADLINE_EXPIRED` vs 체인 사유 코드)을 본다.
  await appendNotification(tx, {
    userId: bet.userId,
    type: 'BET_REJECTED',
    targetId: bet.id,
    // 🔴 재활용(S15P21A503-315)이 같은 `bets.id` 를 되살리므로 3튜플만으로는 재거절 알림이
    // 유니크에 걸려 사라진다. 논스는 재활용 때 반드시 새 값으로 덮이므로 시도를 가른다
    // (S15P21A503-902).
    //
    // `bet.nonce` 가 아니라 `args.nonce` 인 이유 — `findBet` 이 `where: { nonce }` 로 이
    // 값을 써서 행을 찾았으므로 **저장값과 같음이 보장된다.** `BetRow` 에 칸을 늘리지 않는다.
    dedupeKey: args.nonce,
  });
}
