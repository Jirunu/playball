/**
 * @file ReorgModule
 * @description 블록 재조직 감지·처방 모듈 (S15P21A503-431).
 */

import { Module } from '@nestjs/common';
import { FinalityModule } from '../clients/chain/finality.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { ReorgScheduler } from './reorg.scheduler';
import { ReorgService } from './reorg.service';

/**
 * 재조직 감지 모듈.
 *
 * ## 왜 도메인 모듈이 아니라 최상위인가
 *
 * 재조직은 한 블록에 든 **모든 도메인**을 한꺼번에 뒤집는다. 359 는 감지를
 * `modules/point-transactions` 안에 뒀는데, `.dependency-cruiser.cjs` 의
 * `no-cross-module-import` · `modules-cannot-touch-indexer` 가 다른 도메인의 접근을 막아
 * 충전 밖으로 넓힐 수 없었다.
 *
 * `src/balance/` 와 같은 결의 횡단 관심사로 올린다.
 *
 * ## 🔴 아무도 이 모듈을 import 하지 않는다
 *
 * `exports` 가 비어 있는 것이 의도다. {@link ReorgScheduler} 가 자체 주기로 혼자 돌고,
 * 도메인 모듈은 이 모듈의 존재를 모른다. 그래서 depcruise 규칙을 새로 만들 필요가 없다 —
 * 어느 방향으로도 새 의존이 생기지 않는다.
 *
 * `FinalityModule` 은 블록 판정(`REORGED`)과 감시 하한(`getReorgWatchFloor`)에 쓴다.
 * 확정 판정(S15P21A503-358)이 쓰는 포트와 같은 것이고, 어댑터가 아니라 **모듈만** import
 * 한다 (`ports-only-no-adapter-import`).
 */
@Module({
  imports: [PrismaModule, FinalityModule],
  providers: [ReorgService, ReorgScheduler],
})
export class ReorgModule {}
