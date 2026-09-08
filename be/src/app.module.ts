/**
 * @file AppModule
 * @description 애플리케이션 루트 모듈. 전역 설정, 인터셉터, 예외 필터, 전역 인증 가드 및 도메인 모듈 등록.
 */

import { Module } from '@nestjs/common';
import { IndexerModule } from './indexer/indexer.module';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { envSchema } from './common/config/env.schema';
import { HealthController } from './common/health/health.controller';
import { PrismaModule } from './common/prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { BetsModule } from './modules/bets/bets.module';
import { BettingEventsModule } from './modules/betting-events/betting-events.module';
import { ClaimsModule } from './modules/claims/claims.module';
import { PointTransactionsModule } from './modules/point-transactions/point-transactions.module';
import { RaffleEventsModule } from './modules/raffle-events/raffle-events.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { UsersModule } from './modules/users/users.module';
import { RelayerModule } from './relayer/relayer.module';

@Module({
  imports: [
    AuthModule,
    UsersModule,
    BettingEventsModule,
    BetsModule,
    ClaimsModule,
    PointTransactionsModule,
    RaffleEventsModule,
    IndexerModule,
    RelayerModule,
    PrismaModule,
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (config) => envSchema.parse(config),
    }),
  ],

  controllers: [HealthController],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // 기본 비공개(Secure by Default) 정책:
    // 모든 엔드포인트에 인증이 기본 적용되며, 미인증 접근 허용 시 @Public() 데코레이터를 명시합니다.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AppModule {}
