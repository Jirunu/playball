/**
 * @file 베팅 접수 모듈
 * @description 베팅 접수 도메인의 컨트롤러와 서비스를 묶는다.
 * 체인 전송은 릴레이어가 맡고, 조회는 ChainModule 의 포트를 쓴다.
 */

import { Module } from '@nestjs/common';
import { ChainModule } from '../../clients/chain/chain.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { BetsController } from './bets.controller';
import { BetsService } from './bets.service';

/**
 * 베팅 접수 루트 모듈.
 *
 * 접수는 **DB 까지만** 한다 — 서명을 저장하고 잔액을 예약해 대기열에 넣는다. 체인으로 보내는
 * 것은 릴레이어(S15P21A503-186)의 몫이고, 확정·거절 기록은 인덱서(S15P21A503-189)가 한다.
 * 그래서 `RelayerTxModule` 은 여기에 없다.
 *
 * `ChainModule` 은 **쓰기가 아니라 조회 때문에** 있다 — 견적(S15P21A503-319)이 온체인 풀을
 * 읽는다. 이 모듈은 트랜잭션을 보내지 않는다.
 */
@Module({
  imports: [PrismaModule, ChainModule],
  controllers: [BetsController],
  providers: [BetsService],
})
export class BetsModule {}
