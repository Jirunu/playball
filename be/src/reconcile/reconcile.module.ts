/**
 * @file ReconcileModule
 * @description 잔액 대사 전용 독립 NestJS 모듈. CLI 로만 뜬다 (S15P21A503-586).
 */

import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ChainModule } from '../clients/chain/chain.module';
import { envSchema } from '../common/config/env.schema';
import { PrismaModule } from '../common/prisma/prisma.module';
import { ReconcileService } from './reconcile.service';

/**
 * 잔액 대사 모듈.
 *
 * ## 왜 도메인 모듈이 아니라 최상위인가
 *
 * 대사는 충전(I3) · 베팅과 인출(I4·I5) · 체인(I7)을 **가로지른다.** `ReorgModule` 이
 * 같은 이유로 최상위에 있다(S15P21A503-431).
 *
 * 🔴 **`src/balance/` 에는 둘 수 없다.** `.dependency-cruiser.cjs` 의
 * `balance-must-stay-leaf` 가 `balance → clients` 를 막는데, I7 은 `ChainPort` 가 필요하다.
 *
 * ## 🔴 `AppModule` 에 넣지 않는다
 *
 * 이 모듈은 **CLI 진입점만** 쓴다. 서버에 얹으면 아무도 부르지 않는 프로바이더가 하나
 * 늘 뿐이고, 상시 감시는 `ChargeRecoveryService` 의 폴링이 이미 하고 있다(I7 한정).
 *
 * `ChainModule` 은 `balanceOf` 에 쓴다 — 어댑터가 아니라 **모듈만** import 한다
 * (`ports-only-no-adapter-import`).
 */
@Module({
  imports: [
    PrismaModule,
    ChainModule,
    ConfigModule.forRoot({
      isGlobal: true,
      // 테스트에서는 `.env` 를 읽지 않는다 (S15P21A503-424).
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      validate: (config) => envSchema.parse(config),
    }),
  ],
  providers: [ReconcileService],
  exports: [ReconcileService],
})
export class ReconcileModule {}
