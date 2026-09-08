/**
 * @file betting-events.module.ts
 * @description 베팅 이벤트 비즈니스 모듈.
 * 관리자 이벤트 등록, 공개/관리자 목록 조회 기능을 제공하며 포트 모듈(AdminTxModule·ChainModule)을 통해 블록체인과 통신한다.
 */

import { Module } from '@nestjs/common';
import { AdminTxModule } from '../../clients/chain/admin-tx.module';
import { ChainModule } from '../../clients/chain/chain.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AdminBettingEventsController } from './admin-betting-events.controller';
import { BettingEventsController } from './betting-events.controller';
import { BettingEventsService } from './betting-events.service';

/**
 * 베팅 이벤트 루트 모듈.
 */
@Module({
  imports: [PrismaModule, AdminTxModule, ChainModule],
  // 컨트롤러가 둘이고 도메인은 하나다. 인가 여부로 나뉜다 —
  // 관리자 전용(`AdminGuard`)과 공개(`@Public()`).
  controllers: [AdminBettingEventsController, BettingEventsController],
  providers: [BettingEventsService],
})
export class BettingEventsModule {}
