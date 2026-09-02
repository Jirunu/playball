import type { Prisma } from '../../generated/prisma/client';
import { handleEventCreated } from './event-created';
import { handleTransfer } from './transfer';
import type { ProjectionHandler } from './handler.type';

// 슬라이스가 늘 때마다: 여기 한 줄 + handlers/ 파일 하나.
// 폴러와 replay 가 이 레지스트리를 공유하는 것이 유일하게 중요한 성질이다.
//
// 핸들러가 없는 이벤트는 원장에만 쌓이고 건너뛰어진다 — 버그가 아니라 정상이다.
// 나머지 7종(BetPlaced · BetRejected · EventSettled · EventCancelled · Claimed ·
// Refunded · Withdrawn)은 각자의 티켓이 여기에 한 줄씩 더한다.
//
// ⚠️ Transfer 는 **슬롯 하나를 두 티켓이 나눠 쓴다.** 표준 ERC20 이라 민팅(from=0x0)과
// 소각(to=0x0)이 같은 이벤트이기 때문이다. 민팅은 S15P21A503-175 가 구현했고 소각은
// S15P21A503-199 의 몫인데, 여기에 키를 하나 더 만들 수 없으므로 transfer.ts 안에서
// 분기한다. 그 파일 주석 참고.
export const HANDLERS: Record<string, ProjectionHandler | undefined> = {
  EventCreated: handleEventCreated,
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
export async function resetProjections(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.bettingOption.deleteMany({});
  await tx.bettingEvent.deleteMany({});
}

export type { ProjectionHandler } from './handler.type';
