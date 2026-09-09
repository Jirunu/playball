/**
 * @file 응모 이벤트 모듈
 * @description 응모 이벤트 도메인의 컨트롤러와 서비스를 묶는다.
 * 전면 오프체인이라 체인 포트 모듈을 import 하지 않는다.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AdminRaffleEventsController } from './admin-raffle-events.controller';
import { MyRaffleEntriesController } from './my-raffle-entries.controller';
import { RaffleEntriesController } from './raffle-entries.controller';
import { RaffleEntriesService } from './raffle-entries.service';
import { RaffleEventsController } from './raffle-events.controller';
import { RaffleEventsService } from './raffle-events.service';
import { RaffleDrawService } from './raffle-draw.service';

/**
 * 응모 이벤트 루트 모듈.
 */
@Module({
  imports: [PrismaModule],
  // 컨트롤러가 셋이고 도메인은 하나다. 인가 요구가 서로 다르다 —
  // 관리자 전용(`AdminGuard`) · 선택적 인증(`@OptionalAuth()`) · 인증 필수(기본값).
  controllers: [
    AdminRaffleEventsController,
    RaffleEventsController,
    RaffleEntriesController,
    // 투입은 대상 이벤트 하위에, 조회는 /users/{userId} 하위에 둔다 (S15P21A503-205).
    MyRaffleEntriesController,
  ],
  providers: [RaffleEventsService, RaffleEntriesService, RaffleDrawService],
  exports: [RaffleEventsService, RaffleEntriesService, RaffleDrawService],
})
export class RaffleEventsModule {}
