/**
 * @file relayer.module.ts
 * @description 베팅 릴레이어 모듈.
 * 오프체인 서명 베팅 취합, 온체인 배치 전송 및 미채굴 배치 복구 기능을 제공한다.
 */

import { Module } from '@nestjs/common';
import { ChainModule } from '../clients/chain/chain.module';
import { RelayerTxModule } from '../clients/chain/relayer-tx.module';
import { PrismaModule } from '../common/prisma/prisma.module';
import { RelayerScheduler } from './relayer.scheduler';
import { RelayerService } from './relayer.service';

/**
 * 릴레이어 루트 모듈.
 */
@Module({
  // ChainModule 은 **조회 전용**이다 (S15P21A503-451). 만료 판정 직전에
  // `isNonceUsed` 로 "이 서명이 이미 체인에 닿았는가" 를 묻는 데만 쓴다 —
  // 전송은 여전히 RelayerTxModule 하나다.
  imports: [PrismaModule, RelayerTxModule, ChainModule],
  providers: [RelayerService, RelayerScheduler],
  exports: [RelayerService],
})
export class RelayerModule {}
