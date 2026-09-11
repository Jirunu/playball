/**
 * @file KboGamesModule
 * @description KBO 경기 파이프라인 모듈. 일정 수집 · 사전 정보 수집 · 베팅 이벤트 생성 잡을 담는다.
 */

import { Module } from '@nestjs/common';
import { AiModule } from '../../clients/ai/ai.module';
import { AdminTxModule } from '../../clients/chain/admin-tx.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { EventCreationScheduler } from './event-creation.scheduler';
import { EventCreationWorker } from './event-creation.worker';
import { PregameCollectScheduler } from './pregame-collect.scheduler';
import { PregameCollectWorker } from './pregame-collect.worker';
import { ScheduleCollectScheduler } from './schedule-collect.scheduler';
import { ScheduleCollectWorker } from './schedule-collect.worker';

/**
 * 경기 일정 수집(S15P21A503-490) · 사전 정보 수집(-504) · 베팅 이벤트 생성(-491).
 *
 * **컨트롤러가 없다.** 이 모듈이 여는 HTTP 경로는 없고 백그라운드 잡뿐이다. 취소 경기
 * 조회 API(-495)가 같은 자리에 들어온다.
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
 */
@Module({
  imports: [PrismaModule, AiModule, AdminTxModule],
  providers: [
    ScheduleCollectWorker,
    ScheduleCollectScheduler,
    PregameCollectWorker,
    PregameCollectScheduler,
    EventCreationWorker,
    EventCreationScheduler,
  ],
})
export class KboGamesModule {}
