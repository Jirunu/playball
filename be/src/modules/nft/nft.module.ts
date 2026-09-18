/**
 * @file NftModule
 * @description NFT 카드 발행 모듈. 관문(핀·차감) 경로와 생성 결과 만료 폐기를 제공한다.
 */

import { Module } from '@nestjs/common';
import { RelayerTxModule } from '../../clients/chain/relayer-tx.module';
import { PinataModule } from '../../clients/pinata/pinata.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { NftChainSendScheduler } from './nft-chain-send.scheduler';
import { NftChainSendWorker } from './nft-chain-send.worker';
import { NftExpiryScheduler } from './nft-expiry.scheduler';
import { NftRefundScheduler } from './nft-refund.scheduler';
import { NftRefundService } from './nft-refund.service';
import { NftExpiryService } from './nft-expiry.service';
import { NftMintsController } from './nft-mints.controller';
import { NftMintsService } from './nft-mints.service';

/**
 * NFT 카드 발행 모듈 (S15P21A503-760 · S15P21A503-763).
 *
 * 🔴 **이 모듈을 `AppModule` 에 넣는 순간 `PinataModule` 이 함께 조립된다.**
 * `PINATA_ADAPTER=http` 인 환경은 `PINATA_JWT` 가 없으면 **부팅이 실패한다** — env 스키마의
 * refine 이 그것을 부팅 시 강제한다. 기본값은 `mock` 이라 토큰 없는 로컬·CI 는 그대로 돈다.
 */
@Module({
  // 🔴 `PrismaModule` 은 **전역이 아니다.** 각 도메인 모듈이 명시적으로 import 해 DB 의존성을
  // 드러내는 것이 이 저장소의 방식이다(`prisma.module.ts` 머리말). 빠뜨리면 `PrismaService`
  // 주입이 실패해 **앱 부팅이 통째로 깨진다** — 단위 테스트는 서비스를 직접 생성하므로
  // 잡히지 않고, e2e 에서야 드러난다. 실제로 그렇게 드러났다.
  //
  // `RelayerTxModule` 은 전송 워커가 쓴다. 릴레이어 계정과 그 안의 `NonceManager` 는
  // **하나여야 하므로** 새 포트를 만들지 않고 수령·인출·배치가 쓰는 것을 그대로 탄다.
  imports: [PrismaModule, PinataModule, RelayerTxModule],
  controllers: [NftMintsController],
  providers: [
    NftMintsService,
    NftExpiryService,
    NftExpiryScheduler,
    NftChainSendWorker,
    NftChainSendScheduler,
    NftRefundService,
    NftRefundScheduler,
  ],
})
export class NftModule {}
