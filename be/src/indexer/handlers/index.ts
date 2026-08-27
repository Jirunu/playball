import type { Prisma } from '../../generated/prisma/client';
import { demoCommittedHandler } from './demo-committed.handler';
import type { ProjectionHandler } from './handler.type';

// 슬라이스가 늘 때마다: 여기 한 줄 + handlers/ 파일 하나.
// 폴러와 replay 가 이 레지스트리를 공유하는 것이 유일하게 중요한 성질이다.
export const HANDLERS: Record<string, ProjectionHandler | undefined> = {
  DemoCommitted: demoCommittedHandler,
};

// replay 가 재구축 전에 비우는 테이블 목록.
// HANDLERS 바로 옆에 두는 이유는 둘이 함께 늘어야 하기 때문이다 —
// 핸들러만 추가하고 여기를 빠뜨리면 replay 가 옛 행을 남긴 채 덮어써서
// "재구축했다" 는 말이 거짓이 된다.
export async function resetProjections(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.demoItem.deleteMany({});
}

export type { ProjectionHandler } from './handler.type';
