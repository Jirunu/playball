/**
 * @file AppModule
 * @description 애플리케이션 루트 모듈. 전역 설정, 인터셉터, 예외 필터, 전역 인증 가드 및 도메인 모듈 등록.
 */

import { Module } from '@nestjs/common';
import { IndexerModule } from './indexer/indexer.module';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { envSchema, type Env } from './common/config/env.schema';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppThrottlerGuard } from './common/guards/app-throttler.guard';
import { HealthController } from './common/health/health.controller';
import { ObservabilityModule } from './common/observability/observability.module';
import { PrismaModule } from './common/prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { BetsModule } from './modules/bets/bets.module';
import { BettingEventsModule } from './modules/betting-events/betting-events.module';
import { ChatbotModule } from './modules/chatbot/chatbot.module';
import { ClaimsModule } from './modules/claims/claims.module';
import { CommentsModule } from './modules/comments/comments.module';
import { KboGamesModule } from './modules/kbo-games/kbo-games.module';
import { PointTransactionsModule } from './modules/point-transactions/point-transactions.module';
import { NftModule } from './modules/nft/nft.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { RaffleEventsModule } from './modules/raffle-events/raffle-events.module';
import { SelfOnlyGuard } from './common/auth/self-only.guard';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { UsersModule } from './modules/users/users.module';
import { RelayerModule } from './relayer/relayer.module';
import { ReorgModule } from './reorg/reorg.module';
import { ScheduleModule } from '@nestjs/schedule';
import { RankingsModule } from './modules/rankings/rankings.module';

@Module({
  imports: [
    AuthModule,
    UsersModule,
    BettingEventsModule,
    BetsModule,
    ClaimsModule,
    CommentsModule,
    PointTransactionsModule,
    RaffleEventsModule,
    RankingsModule,
    // 알림 조회 (S15P21A503-876). 적재는 `src/notifications/` 의 leaf 함수가 맡는다 — 별개다.
    NotificationsModule,
    // NFT 카드 발행 (S15P21A503-760). 🔴 이 모듈이 `PinataModule` 을 끌어온다 —
    // `PINATA_ADAPTER=http` 인 환경은 `PINATA_JWT` 가 없으면 **부팅이 실패한다.**
    NftModule,
    KboGamesModule,
    ChatbotModule,
    IndexerModule,
    RelayerModule,
    ReorgModule,
    PrismaModule,
    // `HealthController` 가 인덱서 지연을 읽는다 (S15P21A503-457). `IndexerModule` 도 같은
    // 모듈을 import 해 **한 인스턴스를 공유**한다 — 따로 provide 하면 값이 건너오지 않는다.
    ObservabilityModule,
    // cron 스케줄 등록기 (S15P21A503-504). 벽시계 시각이 요구사항인 잡이 생겨 도입했다 —
    // 기존 스케줄러 넷은 주기 폴링이라 그대로 둔다.
    ScheduleModule.forRoot(),
    // 공개 경로 레이트리밋 (S15P21A503-483).
    //
    // 🔴 **묶음을 하나만 둔다.** 이름 붙인 묶음을 여럿 등록하면 `@nestjs/throttler` 는
    // 그것들을 **모든 라우트에 전부** 적용한다 — `auth`(10회/분)를 별도 묶음으로 두었더니
    // 조회를 포함한 전 경로가 10회/분이 되어 e2e 175건이 429 로 깨졌다. 경로별로 다른
    // 상한은 **묶음을 나누는 것이 아니라 라우트에서 이 묶음을 덮어쓰는 것**으로 표현한다
    // (`auth.controller.ts` · `betting-event-ai.controller.ts` 의 `@Throttle`).
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => [
        {
          ttl: config.get('THROTTLE_DEFAULT_TTL_MS', { infer: true }),
          limit: config.get('THROTTLE_DEFAULT_LIMIT', { infer: true }),
        },
      ],
    }),
    ConfigModule.forRoot({
      isGlobal: true,
      // 🔴 테스트에서는 `.env` 파일을 읽지 않는다 (S15P21A503-424).
      //
      // e2e 스펙은 이 모듈을 통째로 띄운다. 기본값대로 두면 `@nestjs/config` 가 cwd 의
      // `be/.env` 를 읽고, 병합이 `{ ...be/.env, ...process.env }` 라서 `.env.test` 에
      // **없는** 키만 개발자의 로컬 설정이 채운다. 368 에서 `be/.env` 를 Amoy 로 두자
      // 인덱서 통합 스펙이 14건 중 12건 깨졌다 — 코드는 멀쩡했다.
      //
      // 값은 jest `setupFiles` 의 `test/setup-env.ts` 가 `.env.test` 를 `process.env` 에
      // 넣어 채운다. dotenv 는 기존 값을 덮지 않으므로 CI 주입값이 여전히 우선한다.
      //
      // 운영에서 `NODE_ENV=test` 로 잘못 띄우면 필수 값이 없어 **부팅이 즉시 실패**한다 —
      // 조용히 잘못 도는 것보다 낫다.
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      validate: (config) => envSchema.parse(config),
    }),
  ],

  controllers: [HealthController],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // 🔴 **순서가 의미를 갖는다** (S15P21A503-483). 레이트리밋이 인증보다 **앞**이다.
    //
    // 뒤에 두면 상한을 넘긴 요청도 토큰 검증을 먼저 거치고, 로그인 경로에서는 그 뒤의
    // scrypt(33ms)까지 돈다 — **막으려던 비용을 그대로 쓰고 나서 막는 셈**이다.
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    // 기본 비공개(Secure by Default) 정책:
    // 모든 엔드포인트에 인증이 기본 적용되며, 미인증 접근 허용 시 @Public() 데코레이터를 명시합니다.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // 소유권 검사도 같은 방향으로 기본 적용한다 (S15P21A503-480):
    // 경로에 :userId 가 있으면 자동으로 본인인지 대조하고, 예외는 @AllowOtherUsers() 로 명시합니다.
    //
    // 🔴 반드시 JwtAuthGuard **뒤**여야 한다. 전역 가드는 등록 순서대로 돌고, 이 가드는
    //    앞의 가드가 채운 request.user 를 읽는다 — 앞에 두면 모든 요청이 403 이 된다.
    { provide: APP_GUARD, useClass: SelfOnlyGuard },
  ],
})
export class AppModule {}
