import type { Prisma } from '../../generated/prisma/client';
import { handleEventCreated } from './event-created';
import type { ProjectionHandler } from './handler.type';

// 슬라이스가 늘 때마다: 여기 한 줄 + handlers/ 파일 하나.
// 폴러와 replay 가 이 레지스트리를 공유하는 것이 유일하게 중요한 성질이다.
//
// 핸들러가 없는 이벤트는 원장에만 쌓이고 건너뛰어진다 — 버그가 아니라 정상이다.
// 나머지 8종(BetPlaced · BetRejected · EventSettled · EventCancelled · Claimed ·
// Refunded · Withdrawn · Transfer)은 각자의 티켓이 여기에 한 줄씩 더한다.
export const HANDLERS: Record<string, ProjectionHandler | undefined> = {
  EventCreated: handleEventCreated,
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
export async function resetProjections(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.bettingOption.deleteMany({});
  await tx.bettingEvent.deleteMany({});
}

export type { ProjectionHandler } from './handler.type';
