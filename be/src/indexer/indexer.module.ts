import { Module } from '@nestjs/common';
import { ChainModule } from '../clients/chain/chain.module';
import { PrismaService } from '../common/prisma/prisma.service';
import { IndexerScheduler } from './indexer.scheduler';
import { IndexerService } from './indexer.service';

@Module({
  imports: [ChainModule],
  providers: [IndexerService, IndexerScheduler, PrismaService],
  exports: [IndexerService],
})
export class IndexerModule {}
