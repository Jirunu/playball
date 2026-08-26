import { Module } from '@nestjs/common';
import { ChainModule } from '../clients/chain/chain.module';
import { PrismaService } from '../common/prisma/prisma.service';
import { IndexerService } from './indexer.service';

@Module({
  imports: [ChainModule],
  providers: [IndexerService, PrismaService],
  exports: [IndexerService],
})
export class IndexerModule {}
