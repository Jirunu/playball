import type { ProjectionHandler } from './handler.type';

// 원장 적재가 이미 멱등이지만(unique 제약), 핸들러도 upsert 로 둔다.
// replay 는 원장을 다시 흘리므로 핸들러 자체가 재실행 안전해야 한다.
export const demoCommittedHandler: ProjectionHandler = async (tx, event) => {
  const itemId = event.args['itemId'];
  if (typeof itemId !== 'string') return;

  await tx.demoItem.upsert({
    where: { id: itemId },
    create: { id: itemId, committedCount: 1, lastBlock: event.blockNumber },
    update: {
      committedCount: { increment: 1 },
      lastBlock: event.blockNumber,
    },
  });
};
