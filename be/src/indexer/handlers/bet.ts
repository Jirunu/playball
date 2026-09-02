import { Logger } from '@nestjs/common';
import { BET_STATUSES, rejectReasonFromNumber } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseBetPlaced, parseBetRejected } from './args';

/**
 * `BetPlaced` · `BetRejected` → 접수 건의 확정과 무효 (S15P21A503-189, Slice 1.4.4·1.4.5).
 *
 * ## 왜 이 핸들러가 없으면 포인트가 사라지는가
 *
 * 접수(`-185`)는 잔액을 **먼저 깎고** 요청을 대기열에 넣는다. 스키마가 그렇게 못 박았다 —
 * *"접수 즉시 pointBalance 차감 (단일 트랜잭션)"*. 배치가 온체인에서 거절되면 그 건은
 * 체결되지 않았는데 **잔액은 이미 줄어 있다.** 여기가 되돌려 주는 유일한 자리다.
 *
 * ## 확정 판단은 릴레이어가 아니라 로그가 근거다 (완료 기준 ③)
 *
 * 릴레이어는 배치를 보낼 뿐 개별 건의 성패를 모른다. 합의 가이드 §4-5 가 그 이유다 —
 * **배치는 한 건이 실패해도 되돌리지 않는다.** 실패 항목은 `BetRejected` 를 남기고
 * 다음으로 넘어간다. 그래서 트랜잭션 성공 ≠ 전건 성공이고, 개별 로그만이 근거다.
 *
 * ```
 * placeBetBatch 한 트랜잭션
 *   ├─ logIndex 0  BetPlaced   (A 통과)
 *   └─ logIndex 1  BetRejected (B 잔액 부족)
 * ```
 *
 * ## 두 로그의 공통 열쇠는 `(bettor, nonce)` 하나다
 *
 * `BetRejected` 에는 `eventId` 가 없다 — 거절은 이벤트 단위가 아니라 요청 단위다.
 * 그래서 확정 쪽도 같은 열쇠를 쓴다. 두 핸들러를 한 파일에 두는 이유이기도 하다:
 * 조회와 대조 규칙이 같아서 나누면 `findQueuedBet` 을 어디 둘지 애매해진다.
 *
 * ## 던지지 않는다
 *
 * 핸들러가 던지면 인덱서 트랜잭션이 롤백되고 커서가 안 움직여서 **이벤트 하나가 인덱서
 * 전체를 세운다.** 이상 상황은 `warn` + 그 로그만 건너뛴다. 원장(`chain_events`)에는
 * 이미 들어가 있으므로 원인을 고친 뒤 replay 로 되살릴 수 있다.
 */
const logger = new Logger('BetHandler');

// 문자열 리터럴을 직접 쓰지 않는다 — `@app/shared` 가 상태값의 단일 정본이고, ERD v4.3 이
// 이 값들을 VarChar 로 저장하며 CHECK 제약도 걸지 않으므로 오타를 막는 곳이 그 파일뿐이다.
const QUEUED = BET_STATUSES[0];
const CONFIRMED = BET_STATUSES[1];
const REJECTED = BET_STATUSES[2];

/**
 * 모르는 사유 번호의 폴백. **번호를 그대로 남긴다.**
 *
 * `rejectReasonFromNumber` 가 `undefined` 를 돌려주는 것은 컨트랙트가 사유를 먼저 늘리고
 * 백엔드가 나중에 따라가는 정상 순서에서 일어난다(그 함수 주석). 여기서 던지면 원장 적재가
 * 통째로 막히고, 빈 값을 넣으면 **왜 거절됐는지가 영구히 사라진다.** 번호를 남기면 나중에
 * 표를 갱신한 뒤 사람이 읽을 수 있다.
 */
const unknownReason = (reason: number) => `UNKNOWN_REASON_${reason}`;

/** `bets` 한 줄 + 대조에 필요한 부모 이벤트의 온체인 id. */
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
 * `(walletAddress, nonce)` 로 접수 건을 되짚는다.
 *
 * ## `findFirst` 가 아니라 `findMany({ take: 2 })` 인 이유
 *
 * **이 조합에 유니크 제약이 없다.** `bets` 의 유니크는 `[eventId, walletAddress]` 와
 * `[chainId, txHash, logIndex]` 둘뿐이다. 논스는 온체인에서 계정당 고유하지만
 * (`isNonceUsed`) DB 는 그것을 강제하지 않는다.
 *
 * `findFirst` 로 하나만 집으면 중복이 있어도 **조용히 첫 줄에 쓴다.** 두 줄을 가져와
 * 개수를 보면 그 상황이 드러난다. 스키마를 건드리지 않고 얻을 수 있는 최선이고,
 * 근본 해결(계정당 논스 재사용 차단 또는 유니크 추가)은 `-185` 에 넘겼다.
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

/** 조회 실패를 한 곳에서 로그로 바꾼다. 두 핸들러가 같은 문구를 쓴다. */
function logLookupFailure(
  outcome: 'none' | 'ambiguous',
  eventName: string,
  bettor: string,
  nonce: string,
): void {
  const where = `${eventName} bettor=${bettor} nonce=${nonce}`;
  if (outcome === 'none') {
    // 접수 API 가 아직 없거나, 논스 표기가 어긋났거나, 우리 것이 아닌 지갑이다.
    // 표기 어긋남은 **에러 없이 조회 0건**이 되므로 이 경고가 유일한 신호다.
    logger.warn(`접수 건을 찾을 수 없어 건너뜀 — ${where}`);
    return;
  }
  logger.warn(`같은 논스의 접수 건이 둘 이상이라 건너뜀 — ${where}`);
}

/**
 * `BetPlaced` → 확정. 프로젝션 4종을 채우는 것이 완료 기준 ①이다.
 *
 * **잔액을 건드리지 않는다** — 접수 때 이미 깎였고 체결은 그것을 확정할 뿐이다.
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
    // 좌표가 다르다 = 서로 다른 두 로그가 같은 접수 건을 확정했다고 주장한다.
    // 논스 중복이거나 감시 주소가 잘못됐다. 덮어쓰면 먼저 것이 사라진다.
    logger.warn(
      `이미 다른 로그로 확정된 건이라 건너뜀 — nonce=${args.nonce} ` +
        `기존=${String(bet.txHash)}#${String(bet.logIndex)} ` +
        `신규=${event.txHash}#${event.logIndex}`,
    );
    return;
  }

  if (bet.status !== QUEUED) {
    // **가장 위험한 경우다.** REJECTED 인 건에 확정 로그가 왔다는 것은, 릴레이어가 만료로
    // 처리해 잔액을 복구한 뒤 그 요청이 온체인에서 체결됐다는 뜻이다 — 복구와 차감이
    // 동시에 성립해 **포인트가 새로 생겨난다.** ADR-0006 §결과 3 이 이 경로를 막는
    // 전제를 컨트랙트에 요구했다(`placeBetBatch` 는 deadline 이 지난 요청을 거부한다).
    // 여기서 확정해 주면 그 사고가 조용히 묻히므로, 쓰지 않고 드러낸다.
    logger.warn(
      `대기 상태가 아닌 건에 확정 로그가 와서 건너뜀 — ` +
        `nonce=${args.nonce} status=${bet.status}`,
    );
    return;
  }

  // ── 로그와 DB 대조 ───────────────────────────────────────────
  //
  // 어긋나면 **릴레이어가 DB 에 적힌 것과 다른 것을 체인에 보냈다**는 뜻이다.
  // DB 값을 로그 값으로 덮지 않는다 — 이 세 컬럼은 접수가 소유하는 DB 원본이고
  // (ADR-0006 소유권 분류), amount 를 덮으면 이미 깎인 잔액과도 어긋난다.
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
    // QUEUED 로 남으므로 사람 눈에 드러난다.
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
}

/**
 * `BetRejected` → 무효 + 잔액 복구. 완료 기준 ②다.
 *
 * ## 멱등성을 `status === QUEUED` 로 잡는다
 *
 * 잔액 복구는 `increment` 라 본질적으로 멱등하지 않다 — 두 번 실행하면 두 번 는다.
 * `-175` 는 `point_transactions` 의 `@@unique([chainId, txHash, logIndex])` 를 자물쇠로
 * 썼지만 **여기서는 그것을 쓸 수 없다.** `bets` 의 같은 유니크는 *확정 건*의 좌표를
 * 담는 자리이고(스키마 주석 *"CONFIRMED 시 인덱서가 채운다"*), 거절 건에 좌표를 채우면
 * 그 규약과 어긋난다.
 *
 * 그래서 상태 자체를 자물쇠로 쓴다. `-175` 의 `status: PAID` 게이트와 같은 모양이다.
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

  if (bet.status === REJECTED) {
    // **정상 경로다.** replay 가 매번 여기로 오고, 릴레이어가 만료로 먼저 처리한 건에
    // 로그가 오는 경우도 여기다. 어느 쪽이든 이미 무효이고 잔액도 복구되어 있다.
    //
    // ⚠️ 대신 **두 근거를 구분하지 못한다.** 릴레이어 만료와 온체인 거절이 같은 줄에
    // 도달하면 뒤에 온 쪽의 failReason 이 반영되지 않는다. ADR-0006 §결정 3 이 두
    // 구간이 겹치지 않는다고 논증했으므로 지금은 이것으로 충분하다고 본다.
    return;
  }

  if (bet.status !== QUEUED) {
    // CONFIRMED 인 건에 거절 로그. 체인이 같은 요청을 체결했다고도 거절했다고도
    // 말하는 상황이다. 여기서 잔액을 복구하면 **체결된 베팅의 돈이 돌아간다.**
    logger.warn(
      `대기 상태가 아닌 건에 거절 로그가 와서 건너뜀 — ` +
        `nonce=${args.nonce} status=${bet.status}`,
    );
    return;
  }

  const code = rejectReasonFromNumber(args.reason);
  if (code === undefined) {
    // 던지지 않는다. 표가 컨트랙트보다 뒤처진 것이 정상 순서다.
    logger.warn(
      `표에 없는 거절 사유 번호 — nonce=${args.nonce} reason=${args.reason}`,
    );
  }

  // 아래 둘은 폴러가 감싼 한 트랜잭션 안이다 — 상태만 바뀌고 잔액이 안 도는 상태가 없다.
  await tx.bet.update({
    where: { id: bet.id },
    data: {
      status: REJECTED,
      failReason: code ?? unknownReason(args.reason),
    },
  });

  await tx.user.update({
    where: { id: bet.userId },
    data: { pointBalance: { increment: bet.amount } },
  });
}
