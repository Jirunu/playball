/**
 * @file IndexerModule
 * @description 온체인 이벤트 로그 폴링과 민팅 최종 확정 판정의 서비스·스케줄러를 등록하는 모듈
 */

import { Module } from '@nestjs/common';
import { ChainModule } from '../clients/chain/chain.module';
import { FinalityModule } from '../clients/chain/finality.module';
import { ObservabilityModule } from '../common/observability/observability.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { IndexerScheduler } from './indexer.scheduler';
import { IndexerService } from './indexer.service';
import { MintFinalityScheduler } from './mint-finality.scheduler';
import { MintFinalityService } from './mint-finality.service';

/**
 * 블록체인 인덱서 모듈
 */
@Module({
  // 🔴 `ObservabilityModule` 은 **인스턴스를 하나로 묶으려고** 넣는다 (S15P21A503-457).
  // 여기와 `AppModule` 이 같은 모듈을 import 해야 인덱서가 쓴 값을 헬스체크가 읽는다.
  imports: [ChainModule, FinalityModule, PrismaModule, ObservabilityModule],
  providers: [
    IndexerService,
    IndexerScheduler,
    MintFinalityService,
    MintFinalityScheduler,
  ],
  exports: [IndexerService, MintFinalityService],
})
export class IndexerModule {}
