/**
 * @file NftModule
 * @description NFT 카드 발행 모듈. 관문(핀·차감) 경로를 제공한다.
 */

import { Module } from '@nestjs/common';
import { PinataModule } from '../../clients/pinata/pinata.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { NftMintsController } from './nft-mints.controller';
import { NftMintsService } from './nft-mints.service';

/**
 * NFT 카드 발행 모듈 (S15P21A503-760).
 *
 * 🔴 **이 모듈을 `AppModule` 에 넣는 순간 `PINATA_JWT` 가 필수가 된다.** `PinataModule` 의
 * 팩토리가 조립 시점에 단언하기 때문이다(S15P21A503-716). 토큰이 없는 환경은 **부팅이
 * 깨진다** — 그 어댑터에 목이 없는 것은 *"부르는 쪽이 없어 목이 풀 문제가 아직 없다"* 는
 * 판단이었고, 이 모듈이 그 전제를 끝낸다.
 *
 * ⚠️ 로컬·CI 에 토큰을 넣을 수 없다면 `PinataModule` 에 목 갈래를 더하는 것이 그 다음 일이다.
 */
@Module({
  // 🔴 `PrismaModule` 은 **전역이 아니다.** 각 도메인 모듈이 명시적으로 import 해 DB 의존성을
  // 드러내는 것이 이 저장소의 방식이다(`prisma.module.ts` 머리말). 빠뜨리면 `PrismaService`
  // 주입이 실패해 **앱 부팅이 통째로 깨진다** — 단위 테스트는 서비스를 직접 생성하므로
  // 잡히지 않고, e2e 에서야 드러난다. 실제로 그렇게 드러났다.
  imports: [PrismaModule, PinataModule],
  controllers: [NftMintsController],
  providers: [NftMintsService],
})
export class NftModule {}
