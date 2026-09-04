/**
 * @file relayer.module.ts
 * @description 베팅 릴레이어 모듈.
 * 오프체인 서명 베팅 취합, 온체인 배치 전송 및 미채굴 배치 복구 기능을 제공한다.
 */

import { Module } from '@nestjs/common';
import { RelayerTxModule } from '../clients/chain/relayer-tx.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { RelayerScheduler } from './relayer.scheduler';
import { RelayerService } from './relayer.service';

/**
 * 릴레이어 루트 모듈.
 */
@Module({
  imports: [PrismaModule, RelayerTxModule],
  providers: [RelayerService, RelayerScheduler],
  exports: [RelayerService],
})
export class RelayerModule {}
