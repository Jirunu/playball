/**
 * @file KboGamesModule
 * @description KBO 경기 파이프라인 모듈. 현재는 경기 사전 정보 수집 잡만 담는다.
 */

import { Module } from '@nestjs/common';
import { AiModule } from '../../clients/ai/ai.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { PregameCollectScheduler } from './pregame-collect.scheduler';
import { PregameCollectWorker } from './pregame-collect.worker';
import { ScheduleCollectScheduler } from './schedule-collect.scheduler';
import { ScheduleCollectWorker } from './schedule-collect.worker';

/**
 * 경기 일정 수집(S15P21A503-490) · 사전 정보 수집(-504).
 *
 * **컨트롤러가 없다.** 이 모듈이 여는 HTTP 경로는 없고 백그라운드 잡뿐이다. 이벤트 생성
 * 워커(-491) · 취소 경기 조회 API(-495)가 같은 자리에 들어온다.
 *
 * 두 잡은 **서로를 부르지 않는다.** 일정 수집(06시)이 `kbo_games` 에 줄을 넣고, 사전 정보
 * 수집(12시)이 그 줄을 후보로 집는다 — 이어 주는 것은 DB 지 코드가 아니다. 06시 회차가
 * 실패해도 12시 회차는 후보 0건으로 조용히 끝난다.
 */
@Module({
  imports: [PrismaModule, AiModule],
  providers: [
    ScheduleCollectWorker,
    ScheduleCollectScheduler,
    PregameCollectWorker,
    PregameCollectScheduler,
  ],
})
export class KboGamesModule {}
