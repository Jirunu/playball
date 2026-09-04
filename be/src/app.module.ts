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
import { BettingEventsModule } from './modules/betting-events/betting-events.module';
import { PointTransactionsModule } from './modules/point-transactions/point-transactions.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { UsersModule } from './modules/users/users.module';
import { RelayerModule } from './relayer/relayer.module';

@Module({
  imports: [
    AuthModule,
    UsersModule,
    BettingEventsModule,
    PointTransactionsModule,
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
    // 인증은 **기본값이 "필요함"** 이다 (S15P21A503-171). 공개 엔드포인트는
    // `@Public()` 로 명시해서 연다 — `common/auth/public.decorator.ts`.
    //
    // 여기에 등록하는 것이 요점이다. 컨트롤러마다 `@UseGuards` 를 붙이는 방식이면
    // **붙이는 것을 잊은 엔드포인트가 조용히 열린다.** 전역이라 잊으면 401 로 막힌다.
    //
    // 가드가 AuthService 를 주입받으므로 AuthModule 이 그것을 export 해야 한다.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AppModule {}
