/**
 * @file IndexerModule
 * @description 온체인 이벤트 로그 폴링과 민팅 최종 확정 판정의 서비스·스케줄러를 등록하는 모듈
 */

import { Module } from '@nestjs/common';
import { ChainModule } from '../clients/chain/chain.module';
import { FinalityModule } from '../clients/chain/finality.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { IndexerScheduler } from './indexer.scheduler';
import { IndexerService } from './indexer.service';
import { MintFinalityScheduler } from './mint-finality.scheduler';
import { MintFinalityService } from './mint-finality.service';

/**
 * 블록체인 인덱서 모듈
 */
@Module({
  imports: [ChainModule, FinalityModule, PrismaModule],
  providers: [
    IndexerService,
    IndexerScheduler,
    MintFinalityService,
    MintFinalityScheduler,
  ],
  exports: [IndexerService, MintFinalityService],
})
export class IndexerModule {}
