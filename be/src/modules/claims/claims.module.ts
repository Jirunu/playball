/**
 * @file 정산 수령 모듈
 * @description 수령 서명 발급·접수와 내 수령 현황 조회를 묶는다.
 * 릴레이어 포트를 통해 체인에 개별 전송하므로 RelayerTxModule 을 import 한다.
 */

import { Module } from '@nestjs/common';
import { RelayerTxModule } from '../../clients/chain/relayer-tx.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ClaimSendScheduler } from './claim-send.scheduler';
import { ClaimsController } from './claims.controller';
import { ClaimsService } from './claims.service';
import { MyClaimsController } from './my-claims.controller';

/**
 * 정산 수령 루트 모듈.
 *
 * ## 왜 `bets` 모듈에 넣지 않았나 (S15P21A503-196)
 *
 * `bets.module.ts` 는 *"접수는 DB 까지만 한다 … 그래서 이 모듈에는 `RelayerTxModule` 도
 * `ChainModule` 도 필요 없다"* 를 불변식으로 적어 두었다. 베팅은 접수(DB)와 전송(릴레이어
 * 스케줄러)이 시간적으로 갈라져 있어서 그것이 성립한다.
 *
 * 수령은 다르다 — **접수한 그 자리에서 자기가 체인에 보낸다**(배치 금지). 그러려면
 * `RelayerTxModule` 이 필요한데, Nest 의 DI 는 모듈 단위 스코프라 그것을 `bets` 에 넣으면
 * **`BetsService` 도 릴레이어를 주입받을 수 있게 된다.** 부팅이 강제하던 경계가 주석으로
 * 강등되는 셈이다. 모듈을 나누면 그 경계가 그대로 남는다.
 *
 * 두 모듈은 서로를 import 하지 않는다 — 이 서비스는 `bets` **테이블**을 Prisma 로 읽을 뿐이라
 * `depcruise` 의 `no-cross-module-import` 에 걸리지 않는다.
 */
@Module({
  imports: [PrismaModule, RelayerTxModule],
  // 컨트롤러가 둘이고 도메인은 하나다. 경로 접두사로 나뉜다 — `/claims` 와 `/users/{userId}/claims`.
  controllers: [ClaimsController, MyClaimsController],
  providers: [ClaimsService, ClaimSendScheduler],
})
export class ClaimsModule {}
