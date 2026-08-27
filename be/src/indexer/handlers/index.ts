import { demoCommittedHandler } from './demo-committed.handler';
import type { ProjectionHandler } from './handler.type';

// 슬라이스가 늘 때마다: 여기 한 줄 + handlers/ 파일 하나.
// 폴러와 replay 가 이 레지스트리를 공유하는 것이 유일하게 중요한 성질이다.
export const HANDLERS: Record<string, ProjectionHandler | undefined> = {
  DemoCommitted: demoCommittedHandler,
};

export type { ProjectionHandler } from './handler.type';
