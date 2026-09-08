/**
 * @file replay.module.ts
 * @description 인덱서 프로젝션 재생(Replay) 전용 독립 NestJS 모듈.
 * 스케줄러와의 경합을 방지하기 위해 AppModule과 분리된 독립 컨텍스트로 제공된다.
 */

import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { envSchema } from '../../common/config/env.schema';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ReplayService } from './replay.service';

/**
 * 인덱서 재생 전용 모듈.
 */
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
