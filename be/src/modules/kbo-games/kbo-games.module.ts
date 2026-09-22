/**
 * @file KboGamesModule
 * @description KBO 경기 파이프라인 모듈. 일정 수집 · 사전 정보 수집 · 베팅 이벤트 생성 잡을 담는다.
 */

import { Module } from '@nestjs/common';
import { AiModule } from '../../clients/ai/ai.module';
import { AdminTxModule } from '../../clients/chain/admin-tx.module';
import { ObservabilityModule } from '../../common/observability/observability.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AdminKboGamesController } from './admin-kbo-games.controller';
import { AdminKboGamesService } from './admin-kbo-games.service';
import { EventCreationScheduler } from './event-creation.scheduler';
import { EventCreationWorker } from './event-creation.worker';
import { PregameCollectScheduler } from './pregame-collect.scheduler';
import { PregameCollectWorker } from './pregame-collect.worker';
import { ResultSummaryCollectScheduler } from './result-summary-collect.scheduler';
import { ResultSummaryCollectWorker } from './result-summary-collect.worker';
import { ScheduleCollectScheduler } from './schedule-collect.scheduler';
import { ScheduleCollectWorker } from './schedule-collect.worker';

/**
 * 경기 일정 수집(S15P21A503-490) · 사전 정보 수집(-504) · 베팅 이벤트 생성(-491) ·
 * 경기 결과 요약 수집(-494).
 *
 * **컨트롤러가 하나 있다** — 관리자 경기 조회·이벤트 생성(-862). 오래 백그라운드 잡뿐이던
 * 모듈이라 그 하나가 여기 있는 이유를 적어 둔다: 생성 절차를 쥔 `EventCreationWorker` 가
 * 이 모듈에 있고, depcruise 가 `betting-events` 에서 그것을 부르는 것을 막는다.
 * 관리자 수동 일정 수집(-863)과 취소 경기 조회 API(-495)가 같은 자리에 들어온다.
 *
 * ## 하루의 흐름
 *
 * ```
 * 06:00  일정 수집(-490)        오늘 경기를 kbo_games 에 넣는다
 * 12:00  사전 정보 수집(-504)   오늘 경기의 PRE_INFO 를 채운다        → gameId 로 매달린다
 * 5분마다 이벤트 생성(-491)      시작 6시간 전이 지난 경기에 이벤트    → kbo_games.bettingEventId
 * 00:00  결과 요약 수집(-494)   어제 끝난 경기의 RESULT_SUMMARY       → eventId 로 매달린다
 * ```
 *
 * 마지막 잡만 **어제**를 본다. 그래서 그 잡에만 시각 게이트가 없다.
 *
 * ## 앞의 둘은 서로를 부르지 않는데 생성 잡만 부른다
 *
 * 일정 수집(06시)이 `kbo_games` 에 줄을 넣고, 사전 정보 수집(12시)이 그 줄을 후보로 집는다 —
 * **이어 주는 것은 DB 지 코드가 아니다.** 06시 회차가 실패해도 12시 회차는 후보 0건으로
 * 조용히 끝난다.
 *
 * 생성 잡(-491)만 `PregameCollectWorker` 를 **직접 부른다.** 사전 정보가 없는 경기는
 * 이벤트보다 먼저 채워야 하는데(수집이 경기당 한 번뿐이라 순서를 놓치면 영영 못 받는다),
 * depcruise `no-cross-module-import` 가 모듈을 건너뛰는 호출을 막는다. 셋이 한 모듈에 있는
 * 이유가 이것이다 (`event-creation.worker.ts` 머리말).
 *
 * `AdminTxModule` 은 생성 잡이 온체인 `createEvent` 를 보내는 데 쓴다. 관리자 생성 API 가
 * 쓰는 것과 **같은 지갑·같은 포트**다.
 *
 * 🔴 `ObservabilityModule` 은 **인스턴스를 하나로 묶으려고** 넣는다 (S15P21A503-614).
 * 스케줄러마다 `providers` 에 `WorkerStatusStore` 를 넣으면 **네 개의 서로 다른 인스턴스**가
 * 생겨 헬스체크는 영원히 빈 값을 답하는데 **오류도 로그도 나지 않는다** — 이 티켓이
 * 없애려는 *"조용한 실패"* 를 관측 코드가 똑같이 저지르는 셈이 된다.
 */
@Module({
  imports: [PrismaModule, AiModule, AdminTxModule, ObservabilityModule],
  controllers: [AdminKboGamesController],
  providers: [
    AdminKboGamesService,
    ScheduleCollectWorker,
    ScheduleCollectScheduler,
    PregameCollectWorker,
    PregameCollectScheduler,
    EventCreationWorker,
    EventCreationScheduler,
    ResultSummaryCollectWorker,
    ResultSummaryCollectScheduler,
  ],
})
export class KboGamesModule {}
