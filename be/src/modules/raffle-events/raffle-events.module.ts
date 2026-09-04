/**
 * @file 응모 이벤트 모듈
 * @description 응모 이벤트 도메인의 컨트롤러와 서비스를 묶는다.
 * 전면 오프체인이라 체인 포트 모듈을 import 하지 않는다.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AdminRaffleEventsController } from './admin-raffle-events.controller';
import { RaffleEventsService } from './raffle-events.service';

/**
 * 응모 이벤트 루트 모듈.
 */
@Module({
  imports: [PrismaModule],
  controllers: [AdminRaffleEventsController],
  providers: [RaffleEventsService],
})
export class RaffleEventsModule {}
