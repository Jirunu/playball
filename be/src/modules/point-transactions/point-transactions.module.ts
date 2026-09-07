import { Module } from '@nestjs/common';
import { AdminTxModule } from '../../clients/chain/admin-tx.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ChargeRecoveryScheduler } from './charge-recovery.scheduler';
import { PointTransactionsController } from './point-transactions.controller';
import { PointTransactionsService } from './point-transactions.service';

/**
 * 포인트 원장 (S15P21A503-174 가 만든다).
 *
 * 충전이 첫 엔드포인트이고, 인출(`-198`)과 확정되지 않은 충전 건 조회(`-277`)가 이 모듈에
 * 얹힌다. 그래서 폴더 이름이 `charges` 가 아니라 `point-transactions` 다 — 방향(CHARGE ·
 * WITHDRAW)은 원장 컬럼이 나누고, 도메인은 하나다.
 *
 * 어댑터 구현체가 아니라 **모듈만** import 한다. `.dependency-cruiser.cjs` 의
 * `ports-only-no-adapter-import` 가 `clients` 아래 `adapters` 폴더의 직접 import 를 막는다 —
 * 주입은 `ADMIN_TX_PORT` 토큰으로만 받는다.
 *
 * `AuthModule` 은 import 하지 않는다. 인증은 전역 가드가 끝냈고 `@CurrentUser()` 는
 * `common/auth/` 에 있다(`no-cross-module-import` 회피).
 *
 * HTTP 경로 외에 {@link ChargeRecoveryScheduler} 가 이 모듈에 함께 산다. 미전송 충전
 * 재민팅은 충전 원장을 읽고 쓰는 일이라 도메인이 같고, 인덱서·릴레이어처럼 별도 최상위
 * 모듈로 떼면 원장 서비스를 밖으로 export 해야 한다.
 */
@Module({
  imports: [PrismaModule, AdminTxModule],
  controllers: [PointTransactionsController],
  providers: [PointTransactionsService, ChargeRecoveryScheduler],
})
export class PointTransactionsModule {}
