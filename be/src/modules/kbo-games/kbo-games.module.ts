/**
 * @file KboGamesModule
 * @description KBO 경기 파이프라인 모듈. 현재는 경기 사전 정보 수집 잡만 담는다.
 */

import { Module } from '@nestjs/common';
import { AiModule } from '../../clients/ai/ai.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { PregameCollectScheduler } from './pregame-collect.scheduler';
import { PregameCollectWorker } from './pregame-collect.worker';

/**
 * 경기 사전 정보 수집 (S15P21A503-504).
 *
 * **컨트롤러가 없다.** 이 모듈이 여는 HTTP 경로는 없고 백그라운드 잡뿐이다. 경기 일정
 * 수집(S15P21A503-490) · 이벤트 생성 워커(-491) · 취소 경기 조회 API(-495)가 같은 자리에
 * 들어온다.
 */
@Module({
  imports: [PrismaModule, AiModule],
  providers: [PregameCollectWorker, PregameCollectScheduler],
})
export class KboGamesModule {}
