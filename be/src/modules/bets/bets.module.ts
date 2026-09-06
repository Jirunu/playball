/**
 * @file 베팅 접수 모듈
 * @description 베팅 접수 도메인의 컨트롤러와 서비스를 묶는다.
 * 체인 전송은 릴레이어가 맡으므로 체인 포트 모듈을 import 하지 않는다.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { BetsController } from './bets.controller';
import { BetsService } from './bets.service';

/**
 * 베팅 접수 루트 모듈.
 *
 * 접수는 **DB 까지만** 한다 — 서명을 저장하고 잔액을 깎아 대기열에 넣는다. 체인으로 보내는
 * 것은 릴레이어(S15P21A503-186)의 몫이고, 확정·거절 기록은 인덱서(S15P21A503-189)가 한다.
 * 그래서 이 모듈에는 `RelayerTxModule` 도 `ChainModule` 도 필요 없다.
 */
@Module({
  imports: [PrismaModule],
  controllers: [BetsController],
  providers: [BetsService],
})
export class BetsModule {}
