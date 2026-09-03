import { Module } from '@nestjs/common';
import { RelayerTxModule } from '../clients/chain/relayer-tx.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { RelayerScheduler } from './relayer.scheduler';
import { RelayerService } from './relayer.service';

@Module({
  imports: [PrismaModule, RelayerTxModule],
  providers: [RelayerService, RelayerScheduler],
  exports: [RelayerService],
})
export class RelayerModule {}
