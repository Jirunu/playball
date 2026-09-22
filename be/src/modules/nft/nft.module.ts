/**
 * @file NftModule
 * @description NFT 카드 발행 모듈. 관문(핀·차감) 경로와 생성 결과 만료 폐기를 제공한다.
 */

import { Module } from '@nestjs/common';
import { RelayerTxModule } from '../../clients/chain/relayer-tx.module';
import { GpuModule } from '../../clients/gpu/gpu.module';
import { PinataModule } from '../../clients/pinata/pinata.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { NftChainSendScheduler } from './nft-chain-send.scheduler';
import { NftChainSendWorker } from './nft-chain-send.worker';
import { NftExpiryScheduler } from './nft-expiry.scheduler';
import { NftGenerationScheduler } from './nft-generation.scheduler';
import { NftGenerationWorker } from './nft-generation.worker';
import { NftRefundScheduler } from './nft-refund.scheduler';
import { NftRefundService } from './nft-refund.service';
import { NftExpiryService } from './nft-expiry.service';
import { NftImagesController } from './nft-images.controller';
import { NftMintsController } from './nft-mints.controller';
import { NftMintsService } from './nft-mints.service';

/**
 * NFT 카드 발행 모듈 (S15P21A503-759 · -760 · -763).
 *
 * 🔴 **이 모듈을 `AppModule` 에 넣는 순간 `PinataModule` 과 `GpuModule` 이 함께 조립된다.**
 * `PINATA_ADAPTER=http` 인 환경은 `PINATA_JWT` 가, `GPU_ADAPTER=http` 인 환경은
 * `GPU_BASE_URL` 이 없으면 **부팅이 실패한다** — env 스키마의 refine 이 그것을 부팅 시
 * 강제한다. 둘 다 기본값이 `mock` 이라 비밀값 없는 로컬·CI 는 그대로 돈다.
 */
@Module({
  // 🔴 `PrismaModule` 은 **전역이 아니다.** 각 도메인 모듈이 명시적으로 import 해 DB 의존성을
  // 드러내는 것이 이 저장소의 방식이다(`prisma.module.ts` 머리말). 빠뜨리면 `PrismaService`
  // 주입이 실패해 **앱 부팅이 통째로 깨진다** — 단위 테스트는 서비스를 직접 생성하므로
  // 잡히지 않고, e2e 에서야 드러난다. 실제로 그렇게 드러났다.
  //
  // `RelayerTxModule` 은 전송 워커가 쓴다. 릴레이어 계정과 그 안의 `NonceManager` 는
  // **하나여야 하므로** 새 포트를 만들지 않고 수령·인출·배치가 쓰는 것을 그대로 탄다.
  //
  // `GpuModule` 은 생성 워커가 쓴다. `ai:8000`(`AiModule`)과 **다른 서버**라 포트를 따로
  // 둔다 — 저쪽은 경기 정보 LLM 이고 이쪽은 사진을 재생성하는 외부 GPU 다.
  imports: [PrismaModule, GpuModule, PinataModule, RelayerTxModule],
  // `NftImagesController` 는 발행과 무관하게 **카드 이미지를 보여 주는 자리**다
  // (S15P21A503-854). 프로필 아바타도 이 경로를 쓰지만, 이미지가 NFT 카드의 것이라
  // 도메인상 여기가 집이다. 의존은 전역 `ConfigService` 하나뿐이다.
  controllers: [NftMintsController, NftImagesController],
  providers: [
    NftMintsService,
    NftGenerationWorker,
    NftGenerationScheduler,
    NftExpiryService,
    NftExpiryScheduler,
    NftChainSendWorker,
    NftChainSendScheduler,
    NftRefundService,
    NftRefundScheduler,
  ],
})
export class NftModule {}
