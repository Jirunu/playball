import { Module } from '@nestjs/common';
import { ChainModule } from '../clients/chain/chain.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { IndexerScheduler } from './indexer.scheduler';
import { IndexerService } from './indexer.service';

@Module({
  imports: [ChainModule, PrismaModule],
  providers: [IndexerService, IndexerScheduler],
  exports: [IndexerService],
})
export class IndexerModule {}
