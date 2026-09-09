import { Module } from '@nestjs/common';
import { AdminTxModule } from '../../clients/chain/admin-tx.module';
import { ChainModule } from '../../clients/chain/chain.module';
import { RelayerTxModule } from '../../clients/chain/relayer-tx.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ChargeMintScheduler } from './charge-mint.scheduler';
import { ChargeMintWorker } from './charge-mint.worker';
import { MyPointTransactionsController } from './my-point-transactions.controller';
import { MyWithdrawalsController } from './my-withdrawals.controller';
import { PointTransactionsController } from './point-transactions.controller';
import { PointTransactionsService } from './point-transactions.service';
import { WithdrawalRecoveryScheduler } from './withdrawal-recovery.scheduler';
import { WithdrawalsController } from './withdrawals.controller';
import { WithdrawalsService } from './withdrawals.service';

/**
 * 포인트 원장 (S15P21A503-174 가 만든다).
 *
 * 충전이 첫 엔드포인트였고, 확정되지 않은 충전 건 조회(`-277`)와 **인출(`-199`)** 이 이 모듈에
 * 얹혔다. 그래서 폴더 이름이 `charges` 가 아니라 `point-transactions` 다 — 방향(CHARGE ·
 * WITHDRAW)은 원장 컬럼이 나누고, 도메인은 하나다.
 *
 * ## 서비스가 둘인 이유 (S15P21A503-199)
 *
 * 인출을 {@link PointTransactionsService} 에 넣지 않고 {@link WithdrawalsService} 로 나눴다.
 * 같은 테이블을 쓰지만 **쓰는 체인 경로가 다르다** — 충전은 관리자 지갑으로 민팅하고
 * (`AdminTxPort`), 인출은 릴레이어 지갑으로 소각한다(`RelayerTxPort`). 컨트랙트의
 * `withdrawFor` 가 `msg.sender != _relayer` 를 되돌리므로 관리자 지갑으로는 보낼 수 없다.
 * 그 결과 이 모듈은 두 지갑을 다 들고 있게 되는데, 원장 하나가 두 방향을 다루니 자연스럽다.
 *
 * 어댑터 구현체가 아니라 **모듈만** import 한다. `.dependency-cruiser.cjs` 의
 * `ports-only-no-adapter-import` 가 `clients` 아래 `adapters` 폴더의 직접 import 를 막는다 —
 * 주입은 `ADMIN_TX_PORT` · `RELAYER_TX_PORT` 토큰으로만 받는다.
 *
 * `AuthModule` 은 import 하지 않는다. 인증은 전역 가드가 끝냈고 `@CurrentUser()` 는
 * `common/auth/` 에 있다(`no-cross-module-import` 회피).
 *
 * `ChainModule` 은 **인출 복구가 논스 소비 여부를 컨트랙트에 물어보려고** 쓴다
 * (S15P21A503-199). 쓰기 포트(`RelayerTxPort`)로는 그 조회를 할 수 없다 — 그쪽은 트랜잭션
 * 전송용이고, 논스 조회는 가스가 들지 않는 `view` 호출이다.
 *
 * HTTP 경로 외에 {@link ChargeMintScheduler} 와 {@link WithdrawalRecoveryScheduler} 가
 * 이 모듈에 함께 산다. 둘 다 원장을 읽고 쓰는 일이라 도메인이 같고, 인덱서·릴레이어처럼
 * 별도 최상위 모듈로 떼면 원장 서비스를 밖으로 export 해야 한다.
 */
@Module({
  imports: [PrismaModule, AdminTxModule, RelayerTxModule, ChainModule],
  // 컨트롤러가 넷이고 도메인은 하나다. 경로 접두사로 나뉜다 —
  // `/point-transactions/charges` · `/point-transactions/withdrawals` ·
  // `/users/{userId}/withdrawals` · `/users/{userId}/point-transactions`.
  //
  // 마지막 둘은 같은 원장을 본다. `/users/{userId}/withdrawals` 는 인출만, `/users/{userId}/point-transactions` 는
  // 방향 구분을 실은 통합 목록이다 — 소비 화면이 달라 응답 DTO 가 갈린다(S15P21A503-205).
  controllers: [
    PointTransactionsController,
    WithdrawalsController,
    MyWithdrawalsController,
    MyPointTransactionsController,
  ],
  providers: [
    PointTransactionsService,
    WithdrawalsService,
    ChargeMintWorker,
    ChargeMintScheduler,
    WithdrawalRecoveryScheduler,
  ],
})
export class PointTransactionsModule {}
