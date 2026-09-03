import type { Prisma } from '../../generated/prisma/client';
import { handleBetPlaced, handleBetRejected } from './bet';
import { handleEventCreated } from './event-created';
import { handleEventCancelled, handleEventSettled } from './settle';
import { handleTransfer } from './transfer';
import type { ProjectionHandler } from './handler.type';

// 슬라이스가 늘 때마다: 여기 한 줄 + handlers/ 파일 하나.
// 폴러와 replay 가 이 레지스트리를 공유하는 것이 유일하게 중요한 성질이다.
//
// 핸들러가 없는 이벤트는 원장에만 쌓이고 건너뛰어진다 — 버그가 아니라 정상이다.
// 나머지 3종(Claimed · Refunded · Withdrawn)은 각자의 티켓이 여기에 한 줄씩 더한다.
//
// ⚠️ Transfer 는 **슬롯 하나를 두 티켓이 나눠 쓴다.** 표준 ERC20 이라 민팅(from=0x0)과
// 소각(to=0x0)이 같은 이벤트이기 때문이다. 민팅은 S15P21A503-175 가 구현했고 소각은
// S15P21A503-199 의 몫인데, 여기에 키를 하나 더 만들 수 없으므로 transfer.ts 안에서
// 분기한다. 그 파일 주석 참고.
export const HANDLERS: Record<string, ProjectionHandler | undefined> = {
  EventCreated: handleEventCreated,
  BetPlaced: handleBetPlaced,
  BetRejected: handleBetRejected,
  EventSettled: handleEventSettled,
  EventCancelled: handleEventCancelled,
  Transfer: handleTransfer,
};

// replay 가 재구축 전에 비우는 테이블 목록.
// HANDLERS 바로 옆에 두는 이유는 둘이 함께 늘어야 하기 때문이다 —
// 핸들러만 추가하고 여기를 빠뜨리면 replay 가 옛 행을 남긴 채 덮어써서
// "재구축했다" 는 말이 거짓이 된다.
//
// **삭제 순서가 FK 순서다.** betting_options.eventId 가 betting_events 를 참조하므로
// 자식을 먼저 지운다. 뒤집으면 외래 키 위반으로 트랜잭션이 통째로 롤백된다.
//
// ⚠️ pending_event_metadata 는 **여기 넣지 않는다.** DB 원본이라 인덱서가 소유하지
// 않고, 지우면 replay 가 결합할 메타를 잃어 프로젝션을 복구할 수 없다
// (event-created.ts 머리말 · schema.prisma 소유권 분류).
//
// ⚠️ point_transactions 와 users 도 넣지 않는다 — 같은 이유이고 더 직접적이다. 지우면
// 사용자와 충전 신청이 사라진다. 그래서 민팅 확정(S15P21A503-175)은 **replay 에서
// 잔액을 재구축하지 않고 건너뛴다** — 재처리로 잔액이 두 배 되지 않는 것까지가 보장이다
// (transfer.ts 의 멱등 가드).
//
// ⚠️ bets 도 넣지 않는다. 접수가 쓰는 원본(signature · nonce · deadline · amount ·
// optionIndex)은 **체인 로그로 재구축할 수 없다** — 지우면 사용자 요청 자체가 사라진다.
// 그래서 확정·거절(S15P21A503-189)도 replay 에서 상태 전이를 다시 하지 않고 건너뛴다.
// 보장은 여기까지다: **재처리로 잔액이 두 번 복구되지 않는다**(bet.ts 의 status 게이트).

/**
 * 재구축 요약. **지우지 못한 행을 호출자에게 알린다.**
 *
 * 개수만 로그로 흘리지 않고 돌려주는 이유는 테스트가 로그를 긁지 않아도 되게 하려는
 * 것이다. 이 값이 0 이 아니면 그 replay 는 "완전 재구축" 이 아니다.
 */
export interface ResetSummary {
  /** 참여·AI 콘텐츠가 붙어 지우지 못한 이벤트의 `chainEventId` 목록 */
  keptEventIds: string[];
}

/**
 * replay 가 재구축 전에 프로젝션을 비운다. **비울 수 있는 것만 비운다.**
 *
 * ## 왜 `betting_events` 를 통째로 지우지 않는가 (S15P21A503-263)
 *
 * `betting_events` 를 참조하는 FK 가 셋인데 **동작이 서로 다르다.**
 *
 * ```
 * betting_options.eventId  ON DELETE RESTRICT   먼저 지우므로 문제 없다
 * bets.eventId             ON DELETE RESTRICT   던진다
 * ai_contents.eventId      ON DELETE SET NULL   던지지 않는다. 조용히 끊는다
 * ```
 *
 * 앞서 `deleteMany({})` 였고, 그것이 두 가지로 깨졌다.
 *
 * 1. **`bets` 행이 하나라도 있으면 FK 에 걸려 replay 트랜잭션이 통째로 롤백된다.**
 *    접수 API(S15P21A503-185)가 머지되면 replay 가 동작하지 않게 된다.
 * 2. **`ai_contents.eventId` 가 조용히 NULL 이 된다.** 그 표는 DB 원본이고(schema.prisma
 *    소유권 분류) AI 요약이 어느 경기의 것인지가 사라진다. 게다가 파생 컬럼 `eventKey`
 *    (= `eventId ?? 0`)는 갱신되지 않아 두 값이 어긋난 행이 남고, 나중에
 *    `@@unique([type, eventKey, ownerKey])` 와 충돌한다. **예외가 안 나서 더 위험하다.**
 *
 * 그래서 **재구축할 수 없는 데이터가 붙은 행은 남긴다.** `betting_events.id` 가 바뀌지
 * 않으므로 `bets.eventId` 가 계속 유효하고, 값은 `EventCreated` 핸들러의 upsert 가 맞춘다.
 *
 * ## 대가 — "완전 재구축" 이 아니다
 *
 * 참여가 붙은 행 중 **원장에 짝이 없는 것은 남는다.** 지우면 사용자 베팅이 사라지므로
 * 지울 수 없고, 그것이 이 함수가 줄 수 있는 최선이다. 남은 행은 `ResetSummary` 로
 * 돌려주고 replay 가 warn 한다. ADR-0002 머리말의 **제약** 블록이 이 좁혀진 범위를 적는다.
 *
 * ## 삭제 순서
 *
 * `betting_options.eventId` 가 `betting_events` 를 참조하므로 **자식을 먼저** 지운다.
 * 뒤집으면 외래 키 위반으로 트랜잭션이 통째로 롤백된다.
 */
export async function resetProjections(
  tx: Prisma.TransactionClient,
): Promise<ResetSummary> {
  await tx.bettingOption.deleteMany({});

  // 재구축 불가한 데이터가 붙지 않은 행만 지운다. 참여 없는 낡은 행은 여전히 걷힌다.
  await tx.bettingEvent.deleteMany({
    where: { bets: { none: {} }, aiContents: { none: {} } },
  });

  // 위 삭제를 통과해 남은 것이 정확히 "지우지 못한 행" 이다.
  const kept = await tx.bettingEvent.findMany({
    select: { chainEventId: true },
    orderBy: { chainEventId: 'asc' },
  });

  return { keptEventIds: kept.map((row) => row.chainEventId) };
}

export type { ProjectionHandler } from './handler.type';
