import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { envSchema } from '../../common/config/env.schema';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ReplayService } from './replay.service';

// AppModule 이 아니라 전용 모듈을 쓴다.
// AppModule 을 띄우면 IndexerScheduler 가 같이 살아나 replay 트랜잭션과
// 같은 테이블을 두고 경합한다 — 재구축 도중 폴러가 새 행을 얹는 상황이다.
@Module({
  imports: [
    PrismaModule,
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (config) => envSchema.parse(config),
    }),
  ],
  providers: [ReplayService],
  exports: [ReplayService],
})
export class ReplayModule {}
