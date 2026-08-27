import type { Prisma } from '../../generated/prisma/client';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';

// 핸들러 규칙 셋:
//  1. 이벤트만 입력으로 받는 순수 함수 — 내부에서 외부 API 를 부르지 않는다
//  2. 재실행해도 같은 결과 — replay 가 성립하려면 upsert 지향이어야 한다
//  3. 다른 모듈의 service 를 import 하지 않는다 (규칙 3)
export type ProjectionHandler = (
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
) => Promise<void>;
