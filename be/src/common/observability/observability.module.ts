/**
 * @file ObservabilityModule
 * @description 관측 지표 보관소를 한 인스턴스로 공유하기 위한 모듈.
 */

import { Module } from '@nestjs/common';
import { IndexerStatusStore } from './indexer-status.store';
import { WorkerStatusStore } from './worker-status.store';

/**
 * 관측 지표 모듈 (S15P21A503-457).
 *
 * 🔴 **이 모듈이 존재하는 이유는 인스턴스를 하나로 묶기 위해서다.** 쓰는 쪽(`indexer/`)과
 * 읽는 쪽(`common/health/`)이 각자 `providers` 에 {@link IndexerStatusStore} 를 넣으면
 * NestJS 가 **서로 다른 인스턴스를 만든다.** 그러면 인덱서가 아무리 기록해도 헬스체크는
 * 영원히 `null` 만 답하는데, **오류도 로그도 나지 않는다** — 이 티켓이 없애려는 *"조용한
 * 실패"* 를 관측 코드가 똑같이 저지르는 셈이 된다.
 *
 * 모듈로 감싸 `exports` 하면 이 모듈을 import 한 곳들이 같은 인스턴스를 받는다.
 * `PrismaModule` 과 같은 방식이다.
 *
 * {@link WorkerStatusStore} 도 같은 이유로 여기 있다 (S15P21A503-614) — 쓰는 쪽이
 * `KboGamesModule` 의 스케줄러 넷이고 읽는 쪽이 같은 헬스체크다.
 */
@Module({
  providers: [IndexerStatusStore, WorkerStatusStore],
  exports: [IndexerStatusStore, WorkerStatusStore],
})
export class ObservabilityModule {}
