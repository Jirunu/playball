import type { Prisma } from '../../generated/prisma/client';
import type { ProjectionHandler } from './handler.type';

// 슬라이스가 늘 때마다: 여기 한 줄 + handlers/ 파일 하나.
// 폴러와 replay 가 이 레지스트리를 공유하는 것이 유일하게 중요한 성질이다.
//
// 지금 비어 있는 것은 정상이다. 워킹 스켈레톤용 DemoCommitted 핸들러가
// DemoItem 프로젝션과 함께 제거됐고(S15P21A503-152), 첫 실제 핸들러는
// 아직 들어오지 않았다. 핸들러가 없는 이벤트는 원장에만 쌓이고 건너뛰어진다.
export const HANDLERS: Record<string, ProjectionHandler | undefined> = {};

// replay 가 재구축 전에 비우는 테이블 목록.
// HANDLERS 바로 옆에 두는 이유는 둘이 함께 늘어야 하기 때문이다 —
// 핸들러만 추가하고 여기를 빠뜨리면 replay 가 옛 행을 남긴 채 덮어써서
// "재구축했다" 는 말이 거짓이 된다.
// 비울 프로젝션이 아직 없어서 지금은 아무것도 하지 않는다.
// tx 를 받는 시그니처는 유지한다 — 재구축이 replay 와 같은 트랜잭션 안에서
// 일어나야 한다는 계약이고, 첫 핸들러가 들어오면 그대로 쓰인다.
//
//   await tx.bettingOption.deleteMany({});
//   await tx.bettingEvent.deleteMany({});
//
// 그때 async 로 되돌린다.
export function resetProjections(tx: Prisma.TransactionClient): Promise<void> {
  void tx;
  return Promise.resolve();
}

export type { ProjectionHandler } from './handler.type';
