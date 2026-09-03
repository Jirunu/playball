import { Module } from '@nestjs/common';
import { AdminTxModule } from '../../clients/chain/admin-tx.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AdminBettingEventsController } from './admin-betting-events.controller';
import { BettingEventsController } from './betting-events.controller';
import { BettingEventsService } from './betting-events.service';

/**
 * 베팅 이벤트 (S15P21A503-177 이 만든다).
 *
 * 관리자 생성이 첫 엔드포인트이고, 목록 조회(`-179`)와 확정·취소(`-191`)가 이 모듈에 얹힌다.
 * 그래서 폴더 이름이 `admin-betting-events` 가 아니라 `betting-events` 다 — 관리자 여부는
 * 컨트롤러가 나누고, 도메인은 하나다.
 *
 * ## `AdminTxModule` 을 여기서 처음 소비한다
 *
 * `-153` 이 만들어 뒀지만 부르는 곳이 없어 `app.module.ts` 에 등록되지 않은 상태였다.
 * 이 모듈이 import 하면서 실제로 뜬다 — `CHAIN_ADAPTER=rpc` 면 부팅 시 관리자 지갑 주소가
 * 로그에 찍히므로, 엉뚱한 계정을 물고 있는지 그때 드러난다.
 *
 * 어댑터 구현체가 아니라 **모듈만** import 한다. `.dependency-cruiser.cjs` 의
 * `ports-only-no-adapter-import` 가 `clients` 아래 `adapters` 폴더의 직접 import 를 막는다 —
 * 주입은 `ADMIN_TX_PORT` 토큰으로만 받는다.
 *
 * `AuthModule` 은 import 하지 않는다. 인증은 전역 가드가 끝냈고 `AdminGuard` 와
 * `@CurrentUser()` 는 `common/auth/` 에 있다(`no-cross-module-import` 회피).
 */
@Module({
  imports: [PrismaModule, AdminTxModule],
  // 컨트롤러가 둘이고 도메인은 하나다. 인가 여부로 나뉜다 —
  // 관리자 전용(`AdminGuard`)과 공개(`@Public()`).
  controllers: [AdminBettingEventsController, BettingEventsController],
  providers: [BettingEventsService],
})
export class BettingEventsModule {}
