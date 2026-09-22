/**
 * @file 알림 조회 모듈
 * @description 내 알림 목록을 노출한다. 적재는 이 모듈이 하지 않는다.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

/**
 * 알림 모듈 (S15P21A503-876).
 *
 * ## 🔴 적재는 여기가 아니다
 *
 * | 경로 | 하는 일 | 티켓 |
 * |---|---|---|
 * | `src/notifications/notification-log.ts` | **적재** (leaf, Nest provider 아님) | -870 |
 * | `src/modules/notifications/` (여기) | **조회** · **읽음 처리** | -876 · -877 |
 *
 * 적재 함수가 `modules/` 밖에 있는 이유는 indexer·relayer·`modules/point-transactions`·
 * `modules/nft` 가 전부 그것을 부르기 때문이다 — `modules/` 안에 두면
 * `no-cross-module-import` 가 그 호출들을 막는다 (`.dependency-cruiser.cjs`).
 *
 * **이 모듈은 그 함수를 import 하지 않는다.** 여기가 쓰는 것은 이미 있는 줄의 `readAt`
 * 하나뿐이고 **알림을 만들지는 않으므로** 필요가 없다. 부르게 되는 변경은 조회 경로가
 * 알림을 만들고 있다는 뜻이라 설계가 어긋난 신호다.
 *
 * ## 다른 모듈을 import 하지 않는다
 *
 * `bets`·`betting-events` 의 데이터를 읽지만 **그 모듈이 아니라 Prisma 를 직접 읽는다.**
 * 모듈 간 참조는 서비스 주입이 아니라 ID 로 한다 — `no-cross-module-import` 가 강제하는
 * 방식이고, `claims` 가 베팅을 읽는 것과 같은 모양이다.
 *
 * 체인 의존이 없다. 알림은 전부 오프체인이고, 이 모듈이 `ChainModule`·`RelayerTxModule` 을
 * 끌어오게 되는 변경은 설계가 어긋났다는 신호다.
 */
@Module({
  imports: [PrismaModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
})
export class NotificationsModule {}
