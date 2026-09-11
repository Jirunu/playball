/**
 * @file betting-events.module.ts
 * @description 베팅 이벤트 비즈니스 모듈.
 * 관리자 이벤트 등록, 공개/관리자 목록 조회 기능을 제공하며 포트 모듈(AdminTxModule·ChainModule)을 통해 블록체인과 통신한다.
 */

import { Module } from '@nestjs/common';
import { AiModule } from '../../clients/ai/ai.module';
import { AdminTxModule } from '../../clients/chain/admin-tx.module';
import { ChainModule } from '../../clients/chain/chain.module';
import { KboRelayModule } from '../../clients/kbo/kbo-relay.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AdminBettingEventsController } from './admin-betting-events.controller';
import { BettingEventAiController } from './betting-event-ai.controller';
import { BettingEventAiService } from './betting-event-ai.service';
import { BettingEventRelayController } from './betting-event-relay.controller';
import { BettingEventRelayService } from './betting-event-relay.service';
import { BettingEventsController } from './betting-events.controller';
import { BettingEventsService } from './betting-events.service';

/**
 * 베팅 이벤트 루트 모듈.
 */
@Module({
  imports: [PrismaModule, AdminTxModule, ChainModule, KboRelayModule, AiModule],
  // 컨트롤러가 넷이고 도메인은 하나다. **인가 범위로 나뉜다** —
  // 관리자 전용(`AdminGuard`) · 공개(`@Public()`) · 로그인 필요(데코레이터 없음) 둘.
  //
  // 로그인 필요 쪽이 별도 클래스인 것은 취향이 아니라 강제다. 공개 컨트롤러는 클래스 단위
  // `@Public()` 이고 그것을 개별 라우트에서 해제할 수단이 없어, 같은 클래스에 두면 공개가
  // 된다 (`betting-event-relay.controller.ts` 머리말).
  controllers: [
    AdminBettingEventsController,
    BettingEventsController,
    BettingEventRelayController,
    BettingEventAiController,
  ],
  providers: [
    BettingEventsService,
    BettingEventRelayService,
    BettingEventAiService,
  ],
})
export class BettingEventsModule {}
