/**
 * @file IndexerModule
 * @description 온체인 이벤트 로그 폴링 서비스 및 스케줄러를 등록하고 IndexerService를 제공하는 모듈
 */

import { Module } from '@nestjs/common';
import { ChainModule } from '../clients/chain/chain.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { IndexerScheduler } from './indexer.scheduler';
import { IndexerService } from './indexer.service';

/**
 * 블록체인 인덱서 모듈
 */
@Module({
  imports: [ChainModule, PrismaModule],
  providers: [IndexerService, IndexerScheduler],
  exports: [IndexerService],
})
export class IndexerModule {}
