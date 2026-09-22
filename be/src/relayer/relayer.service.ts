/**
 * @file relayer.service.ts
 * @description 사용자 오프체인 서명 베팅을 배치(TxBatch)로 취합하여 블록체인에 대리 제출하는 릴레이어 서비스.
 * 만료 처리, 마감 이벤트 강제 플러시, 장기 미채굴 배치 복구 및 배치 편성/제출을 담당한다.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BET_STATUSES,
  BETTING_EVENT_STATUSES,
  TX_BATCH_STATUSES,
} from '@app/shared';
import { releaseReservation } from '../balance/ledger';
import { appendNotification } from '../notifications/notification-log';
import type { Env } from '../common/config/env.schema';
import { MANUAL_REVIEW_MARKERS } from '../common/manual-review-markers';
import { PrismaService } from '../common/prisma/prisma.service';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type ChainPort,
  type WatchedAddress,
} from '../clients/chain/chain.port';
import {
  RELAYER_TX_PORT,
  RelayerTxError,
  type PlaceBetParam,
  type RelayerTxFailure,
  type RelayerTxPort,
} from '../clients/chain/relayer-tx.port';

// 🔴 상태 문자열을 손으로 적지 않는다 (S15P21A503-470, 감사 CMN-11).
//
// 이 파일은 `TX_BATCH_STATUSES` 의 **유일한 소비자**인데 리터럴을 쓰고 있었다. 그래서
// S15P21A503-423 이 그 목록에서 `MINED`·`CONFIRMED` 를 지웠을 때 **컴파일러가 아무 반응도
// 하지 않았고**, 지운 근거를 확인할 방법이 타입이 아니라 grep 뿐이었다.
//
// `indexer/handlers/settle.ts` 가 쓰는 관용구를 그대로 따른다.
const QUEUED = BET_STATUSES[0]; // 'QUEUED'
const REJECTED = BET_STATUSES[2]; // 'REJECTED'
const OPEN = BETTING_EVENT_STATUSES[0]; // 'OPEN'
const CLOSED = BETTING_EVENT_STATUSES[1]; // 'CLOSED'
const BUILDING = TX_BATCH_STATUSES[0]; // 'BUILDING'
const SUBMITTED = TX_BATCH_STATUSES[1]; // 'SUBMITTED'
const FAILED = TX_BATCH_STATUSES[2]; // 'FAILED'

/**
 * 배치의 **편성을 해제해도 안전한** 실패 (S15P21A503-477).
 *
 * ## 이 목록이 정하는 것은 잔액이 아니라 편성이다
 *
 * `failBatchAndRestoreBets` 는 이름과 달리 잔액을 되돌리지 않는다. 하는 일은
 * `bets.batchId` 를 `null` 로 푸는 것이고, 그러면 **같은 서명·같은 논스가 다음 틱에
 * 새 트랜잭션으로 다시 나간다.** 그래서 이름이 `RESTORE_ON`(인출)이 아니라 `UNBIND_ON` 이다.
 *
 * ## 왜 둘뿐인가
 *
 * 재전송이 안전하려면 **첫 전송이 체인에 닿지 않았음이 확실**해야 한다.
 *
 * | 사유 | 갔나 |
 * |---|---|
 * | `REVERTED` | ❌ 배치 tx 가 되돌아갔다 — 논스가 소비되지 않았다 |
 * | `INSUFFICIENT_GAS_FUNDS` | ❌ 가스가 없어 나가지 못했다 |
 * | `CHAIN_UNREACHABLE`·`NONCE_CONFLICT`·`UNKNOWN` | ❓ 모른다 |
 *
 * 모르는데 재전송하면, 첫 tx 가 뒤늦게 채굴될 때 인덱서가 같은 논스에 `BetPlaced` 와
 * (논스 비트맵에 걸린) `BetRejected` 를 **둘 다** 받는다. 순서에 따라 확정된 베팅이
 * `REJECTED` 로 뒤집히고 예약이 풀리는데 **토큰은 이미 움직인 뒤다** — 불변식 I7 이 깨진다.
 *
 * 충전(`FAIL_LEDGER_ON`)·인출(`RESTORE_ON`)·이벤트 생성(`DISCARD_PENDING_ON`)이 같은 둘을
 * 쓴다. 저장소의 네 번째 같은 판단이다.
 */
const UNBIND_ON: ReadonlySet<RelayerTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);

/**
 * 한 틱에 만료 판정할 최대 건수 (S15P21A503-449).
 *
 * ## 이 값을 정하는 것은 DB 가 아니라 **RPC 왕복**이다
 *
 * 451 이후 후보 한 건마다 `isNonceUsed` 네트워크 왕복이 든다(Amoy 실측 100–300ms).
 * 그동안 `isProcessing = true` 라 마감 플러시·편성·복구가 전부 멈추므로,
 * **상한 × 왕복 시간 = 틱이 다른 일을 못 하는 시간**이다.
 *
 *   20 × 300ms ≈ 6초  (`RELAYER_POLL_MS` 는 3초, `CLOSE_MARGIN_SECONDS` 는 로컬 15 / Amoy 45)
 *
 * 남는 건은 다음 틱이 가져간다 — 이미 `deadline` 이 지난 건이라 늦어져도 잘못되지 않는다.
 *
 * `RELAYER_BATCH_SIZE` 를 쓰지 않는다. 그 값은 **한 트랜잭션에 몇 건을 싣는가**이고
 * 여기는 **한 틱에 몇 건을 조회하는가**다 — 함께 움직여야 할 이유가 없다.
 */
const EXPIRE_SCAN_LIMIT = 20;

/**
 * 한 틱에 영수증을 점검할 최대 배치 수 (S15P21A503-448).
 *
 * 값은 기존 리터럴 `20` 을 그대로 옮긴 것이고, 근거는 {@link EXPIRE_SCAN_LIMIT} 와 같다 —
 * 배치 한 건마다 `getTransactionReceipt` 왕복이 들고 그동안 틱 전체가 멈춘다.
 */
const RECEIPT_SCAN_LIMIT = 20;

/**
 * 편성된 채 멈춘 베팅을 회수 후보로 볼 때까지 기다리는 시간 (S15P21A503-450).
 *
 * 인덱서가 로그를 붙일 시간을 준다. 이보다 짧으면 **정상 처리 중인 건을 회수 후보로**
 * 잡아 RPC 를 낭비하고, 길면 그만큼 예약이 잠긴 채 남는다.
 *
 * {@link RelayerService.recoverStaleSubmittedBatches} 의 180초보다 **확실히 길게** 잡는다 —
 * 그쪽이 먼저 배치를 종결시킨 뒤 이쪽이 남은 베팅을 보는 순서여야 한다.
 */
const STRANDED_AFTER_MS = 600_000;

/**
 * 한 틱에 회수 판정할 최대 건수 (S15P21A503-450).
 *
 * 근거는 {@link EXPIRE_SCAN_LIMIT} 와 같다 — 건당 `isNonceUsed` 왕복이 들고 그동안
 * 틱 전체가 멈춘다.
 */
const STRANDED_SCAN_LIMIT = 20;

/**
 * 자동으로 풀 수 없어 **사람을 불러야 하는** 베팅의 `failReason` 접두사 (S15P21A503-450).
 *
 * 논스는 체인에 소비됐는데 인덱서가 그 로그를 베팅 행에 붙이지 못한 상태다. 여기서
 * **예약을 놓으면 안 된다** — 그 트랜잭션이 수용됐다면 토큰은 이미 움직였고, 놓는 순간
 * `hardBalance` 와 체인이 어긋난다(불변식 I7, 감사 RLY-17).
 *
 * 그래서 `status` 는 `QUEUED` 그대로 두고 이 접두사만 붙인다. 하는 일은 둘이다 —
 * ① 회수 스캔에서 빼서 **뒤쪽 건이 굶지 않게** 한다 ② 운영이 찾을 수 있게 한다.
 *
 * 충전의 `MINT_DELAY_MANUAL_REVIEW:` 와 같은 관용구다
 * (`modules/point-transactions/charge-fail-reason.ts` — *"자동 재시도를 멈추고 사람을
 * 부르는 지점이지 잔액 판단이 아니다"*).
 *
 * ⚠️ **같은 관용구를 쓰는 표식이 하나 더 있다** — `reorg/reorg-reason.ts` 의
 * `REORG_MANUAL_REVIEW:`(S15P21A503-431). 그쪽도 `bets.failReason` 에 붙으면서 상태를
 * 건드리지 않는다. S15P21A503-458 이 베팅 거절 사유를 공용 카탈로그로 정리할 때
 * **이 값과 그 파일을 함께 봐야 한다** — 접두사가 두 파일에 흩어져 있으면 운영 질의가
 * 절반을 놓친다(`charge-fail-reason.ts` 가 같은 경고를 적어 두었다).
 */
const STRANDED_MANUAL_REVIEW = MANUAL_REVIEW_MARKERS.STRANDED;

/**
 * 릴레이어 1회 틱 처리 결과 통계.
 */
export interface ProcessBatchResult {
  expiredCount: number;
  /**
   * 논스가 이미 체인에 있어 **만료를 보류한** 건수 (S15P21A503-451).
   *
   * 인출 복구의 `WithdrawalRecoveryResult.pendingOnChain` 과 같은 뜻이다 —
   * *"우리가 손댈 일이 아니라 인덱서가 끝낼 일"* 로 넘긴 건수.
   */
  pendingOnChainCount: number;
  /** 편성이 풀려 대기열로 돌아간 건수 (S15P21A503-450). */
  strandedUnboundCount: number;
  /**
   * 논스가 이미 체인에 있어 **사람에게 넘긴** 건수 (S15P21A503-450).
   *
   * {@link strandedUnboundCount} 와 섞으면 안 된다 — 하나는 *"되돌렸다"*, 하나는
   * *"되돌릴 수 없다고 판정했다"* 다.
   */
  strandedManualReviewCount: number;
  closedEventCount: number;
  forcedBatchCount: number;
  forcedItemCount: number;
  recoveredBuildingCount: number;
  recoveredSubmittedCount: number;
  submittedBatchId: bigint | null;
  submittedItemCount: number;
  failedBatchId: bigint | null;
}

/**
 * 릴레이어 핵심 비즈니스 로직 서비스.
 */
@Injectable()
export class RelayerService {
  private readonly logger = new Logger(RelayerService.name);
  private isProcessing = false;

  private readonly batchSize: number;
  private readonly maxWaitMs: number;
  private readonly expiryMarginSeconds: number;
  private readonly closeMarginSeconds: number;
  private readonly chainId: number;

  /** 논스를 물어볼 마켓 주소. mock 모드에서는 자리표시자다 (S15P21A503-451). */
  private readonly marketAddress: string;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(RELAYER_TX_PORT) private readonly relayerTx: RelayerTxPort,
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    @Inject(WATCHED_ADDRESSES) watched: readonly WatchedAddress[],
    private readonly config: ConfigService<Env, true>,
  ) {
    this.batchSize = this.config.get('RELAYER_BATCH_SIZE', { infer: true });
    this.maxWaitMs = this.config.get('RELAYER_MAX_WAIT_MS', { infer: true });
    this.expiryMarginSeconds = this.config.get(
      'RELAYER_EXPIRY_MARGIN_SECONDS',
      { infer: true },
    );
    this.closeMarginSeconds = this.config.get('CLOSE_MARGIN_SECONDS', {
      infer: true,
    });
    this.chainId = this.config.get('CHAIN_ID', { infer: true });

    // 조회용 주소는 설정에서 새로 읽지 않는다 — `bets.service.ts` 와 같은 출처다
    // (S15P21A503-317 과 같은 판단). 여기서 묻는 질문이 *"인덱서가 볼 로그가
    // 생겼는가"* 이므로, **인덱서가 감시하지 않는 컨트랙트에 물으면 안 된다.**
    // 갈라지면 영원히 오지 않을 로그를 기다리며 베팅을 붙잡아 두게 된다.
    const market = watched.find((address) => address.label === 'market');
    if (market === undefined) {
      throw new Error('감시 주소 목록에 market 이 없습니다');
    }
    this.marketAddress = market.address;
  }

  /**
   * 릴레이어 1회 수행 단위.
   * 1. 만료 건 거절 및 환불 처리 (expireStaleBets)
   * 2. 화면 마감 도달 이벤트 CLOSED 전이 (closeExpiredEvents)
   * 3. 마감된 이벤트 잔여 건 즉시 연속 강제 플러시 (drainClosedEventsBatches)
   * 4. 장기 미채굴 SUBMITTED 배치 영수증 점검 및 복구 (recoverStaleSubmittedBatches)
   * 5. 일반 대기 건 편성 조건 검사 및 전송 (planAndSubmitBatch)
   *
   * @param now 기준 시각 (기본값: 현재 시각)
   * @returns 배치 처리 결과 통계 객체
   */
  async processBatches(now: Date = new Date()): Promise<ProcessBatchResult> {
    if (this.isProcessing) {
      return {
        expiredCount: 0,
        pendingOnChainCount: 0,
        strandedUnboundCount: 0,
        strandedManualReviewCount: 0,
        closedEventCount: 0,
        forcedBatchCount: 0,
        forcedItemCount: 0,
        recoveredBuildingCount: 0,
        recoveredSubmittedCount: 0,
        submittedBatchId: null,
        submittedItemCount: 0,
        failedBatchId: null,
      };
    }

    this.isProcessing = true;
    try {
      const expiryResult = await this.expireStaleBets(now);
      const closedEventCount = await this.closeExpiredEvents(now);
      const drainResult = await this.drainClosedEventsBatches(now);
      const recoveredSubmittedCount =
        await this.recoverStaleSubmittedBatches(now);
      // 배치 점검 **뒤**, 편성 **앞**이 맞는 자리다 (S15P21A503-450).
      // 위 단계가 배치를 종결시킨 직후를 보고, 풀어 준 건을 아래 편성이 같은 틱에 실을
      // 수 있다. 만료(1번)보다 뒤에 두는 이유는 함수 JSDoc 에 적었다.
      const strandedResult = await this.recoverStrandedBets(now);

      let batchResult = {
        submittedBatchId: null as bigint | null,
        submittedItemCount: 0,
        failedBatchId: null as bigint | null,
      };

      if (!drainResult.failedBatchId) {
        batchResult = await this.planAndSubmitBatch(now);
      }

      return {
        expiredCount: expiryResult.expiredCount,
        pendingOnChainCount: expiryResult.pendingOnChainCount,
        strandedUnboundCount: strandedResult.unboundCount,
        strandedManualReviewCount: strandedResult.manualReviewCount,
        closedEventCount,
        forcedBatchCount: drainResult.forcedBatchCount,
        forcedItemCount: drainResult.forcedItemCount,
        recoveredBuildingCount: 0,
        recoveredSubmittedCount,
        submittedBatchId: batchResult.submittedBatchId,
        submittedItemCount: batchResult.submittedItemCount,
        failedBatchId: drainResult.failedBatchId ?? batchResult.failedBatchId,
      };
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * 서버 부팅 시 프로세스 비정상 종료 등으로 BUILDING 상태에 멈춘 배치를 해체하고 베팅들을 대기열로 복구한다.
   *
   * @returns 복구된 배치 수
   */
  async recoverBuildingBatchesOnBoot(): Promise<number> {
    const buildingBatches = await this.prisma.txBatch.findMany({
      where: {
        status: BUILDING,
      },
      select: { id: true },
    });

    if (buildingBatches.length === 0) {
      return 0;
    }

    const batchIds = buildingBatches.map((b) => b.id);

    await this.prisma.$transaction(async (tx) => {
      await tx.txBatch.updateMany({
        where: {
          id: { in: batchIds },
          status: BUILDING,
        },
        data: {
          status: FAILED,
          failReason: 'SERVER_REBOOT_RECOVERED',
        },
      });

      await tx.bet.updateMany({
        where: {
          batchId: { in: batchIds },
          status: QUEUED,
        },
        data: {
          batchId: null,
        },
      });
    });

    this.logger.warn(
      `부팅 시 미완료 BUILDING 배치 해체 및 대기열 복구 완료: count=${buildingBatches.length}`,
    );

    return buildingBatches.length;
  }

  /**
   * 영수증 없이 장기 체류 중인 SUBMITTED 배치를 체인 영수증으로 점검하여 멤풀 드롭/revert 시 복구한다.
   *
   * ## 한 번 확인한 배치는 다시 묻지 않는다 (S15P21A503-448)
   *
   * 성공 영수증을 받으면 `blockNumber` 를 기록하고, 조회가 `blockNumber: null` 로 그 배치를
   * 걸러 낸다. 예전에는 성공 영수증에 **아무것도 쓰지 않아** 그 배치가 영구히 후보로 남았고,
   * `take` 상한과 겹쳐 **정말 복구가 필요한 배치를 밀어냈다** (감사 RLY-01 → RLY-16).
   *
   * ⚠️ 그래도 `status` 는 `SUBMITTED` 그대로다. **배치 상태로 전송 성공을 판정하지 마라** —
   * 확정 신호는 인덱서가 올리는 `bets.CONFIRMED` 하나다 (`@app/shared` 의 `TX_BATCH_STATUSES`).
   *
   * @param now 기준 시각 (기본값: 현재 시각)
   * @param timeoutMs 장기 미채굴 판단 임계치 (기본값: 180초)
   * @returns 복구 처리된 배치 수
   */
  async recoverStaleSubmittedBatches(
    now: Date = new Date(),
    timeoutMs: number = 180_000,
  ): Promise<number> {
    const staleThreshold = new Date(now.getTime() - timeoutMs);

    const staleBatches = await this.prisma.txBatch.findMany({
      where: {
        status: SUBMITTED,
        submittedAt: { lte: staleThreshold },
        // 🔴 성공 영수증을 이미 본 배치는 다시 묻지 않는다 (S15P21A503-448).
        //
        // 이 필터가 없으면 채굴에 성공한 배치가 `SUBMITTED` + `submittedAt` 그대로 남아
        // **매 틱 다시 조회되고 매 틱 영수증을 한 번 더 물었다.** 영구히 (감사 RLY-01).
        blockNumber: null,
      },
      // 오래 기다린 것부터 (S15P21A503-448). 정렬이 없으면 `take` 가 어느 20건을 집을지
      // 정해지지 않아 **뒤쪽이 영원히 미검사**가 된다 (감사 RLY-16 진입 경로 ①).
      orderBy: { submittedAt: 'asc' },
      select: {
        id: true,
        txHash: true,
      },
      take: RECEIPT_SCAN_LIMIT,
    });

    if (staleBatches.length === 0) {
      return 0;
    }

    let recoveredCount = 0;

    for (const batch of staleBatches) {
      if (!batch.txHash) {
        // 🔴 되돌리지 않는다 (S15P21A503-477).
        //
        // 예전에는 이것을 "비정상 데이터" 로 보고 즉시 편성을 해제했다. 그런데 이제
        // `holdBatch` 가 **결과를 모르는 배치**를 정확히 이 모양(SUBMITTED + txHash 없음)
        // 으로 둔다. 여기서 해제하면 180초 뒤에 그 재전송이 그대로 일어난다.
        //
        // 갔는지 판별하려면 논스를 물어야 한다 — **여기서는 못 한다.** 이 함수는 배치
        // 단위로 영수증을 보는 자리이고 물을 해시가 없다.
        //
        // ✅ 그 판정은 `recoverStrandedBets`(S15P21A503-450)가 **건별로** 한다. 이 배치의
        // `QUEUED` 건들에 `isNonceUsed('pending')` 를 물어, 전부 안 닿았으면 편성을 풀고
        // 배치를 `HELD_BATCH_NEVER_SENT` 로 종결시킨다. 한 건이라도 닿았으면 그 건에
        // 표식을 달아 사람에게 넘기고 배치는 남긴다.
        //
        // ⚠️ 이 배치는 `blockNumber` 를 채울 길이 없어 S15P21A503-448 의 필터로도 빠지지
        // 않는다. `submittedAt asc` 앞줄을 차지하는 동안 뒤쪽이 굶을 수 있고, 그것을
        // 걷어 가는 것이 위 회수기다.
        this.logger.warn(
          `전송 결과 불확실(txHash 부재) 배치 보류 중: batchId=${batch.id} — ` +
            `재전송하면 확정이 거절로 뒤집힐 수 있어 되돌리지 않는다 ` +
            `(recoverStrandedBets 가 논스로 판정한다)`,
        );
        continue;
      }

      try {
        const receipt = await this.relayerTx.getTransactionReceipt(
          batch.txHash,
        );

        if (receipt === null) {
          // 멤풀에서 유실(Drop)된 경우
          await this.failBatchAndRestoreBets(
            batch.id,
            'TX_DROPPED_FROM_MEMPOOL',
          );
          recoveredCount++;
          this.logger.warn(
            `멤풀 유실 배치 복구 (대기열 반환): batchId=${batch.id}, txHash=${batch.txHash}`,
          );
        } else if (receipt.status === 0) {
          // 온체인에서 Revert 된 경우
          await this.failBatchAndRestoreBets(batch.id, 'ONCHAIN_TX_REVERTED');
          recoveredCount++;
          this.logger.warn(
            `온체인 Revert 배치 복구 (대기열 반환): batchId=${batch.id}, txHash=${batch.txHash}`,
          );
        } else if (receipt.status === 1) {
          // 🔴 성공 영수증을 봤다는 사실을 남긴다 (S15P21A503-448, 감사 RLY-01).
          //
          // 예전에는 아무것도 쓰지 않았다. 그래서 이 배치는 위 조회의 세 조건에 계속
          // 맞아 **매 틱 다시 조회되고 매 틱 영수증을 한 번 더 물었다.** 성공 배치가
          // 20개만 쌓이면 정말 복구가 필요한 배치가 `take` 밖으로 밀려난다.
          //
          // **상태값으로 표시하지 않는다.** S15P21A503-423 이 `MINED`·`CONFIRMED` 를
          // *"쓰는 코드가 없다"* 는 이유로 지웠고, 되살리려면 공용 패키지 합의가 필요하다.
          // 대신 같은 티켓이 *"관측성이 필요해지면 스키마 변경 없이 채울 수 있게 남겨
          // 둔다"* 며 비워 둔 `blockNumber` 를 쓴다. 영수증이 이미 들고 있는 값이라
          // **추가 RPC 가 없다.**
          //
          // ⚠️ **이것을 성공 판정으로 쓰지 마라.** 베팅의 확정 신호는 여전히 인덱서가
          // `BetPlaced` 를 보고 올리는 `bets.CONFIRMED` 하나다. 여기 기록하는 것은
          // *"복구 루틴이 더 볼 것이 없다"* 는 운송 계층의 메모다. S15P21A503-368 이
          // 배치 상태로 성공을 판정하려다 도달 불가능한 조건을 기다렸다.
          //
          // `recoveredCount` 는 올리지 않는다 — 복구한 것이 아니다.
          await this.prisma.txBatch.update({
            where: { id: batch.id },
            data: { blockNumber: receipt.blockNumber },
          });
          this.logger.log(
            `장기 SUBMITTED 배치 채굴 확인 (복구 대상에서 제외): batchId=${batch.id}, ` +
              `blockNumber=${receipt.blockNumber}, txHash=${batch.txHash}`,
          );
        } else {
          // EVM 표준은 0·1 뿐이지만 포트 타입이 `number` 다. **모르는 값을 성공으로
          // 읽는 쪽으로 기울지 않는다** (442·451 과 같은 판단) — 아무것도 쓰지 않고
          // 다음 틱에 다시 본다.
          this.logger.warn(
            `영수증 status 를 해석하지 못해 보류: batchId=${batch.id}, ` +
              `status=${receipt.status}, txHash=${batch.txHash}`,
          );
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `장기 SUBMITTED 배치 영수증 조회 실패 (다음 틱에 재시도): batchId=${batch.id}, error=${detail}`,
        );
      }
    }

    return recoveredCount;
  }

  /**
   * 편성된 채 멈춘 `QUEUED` 베팅을 걷어 간다 (S15P21A503-450, 감사 RLY-16).
   *
   * ## 왜 필요한가
   *
   * `batchId` 를 `null` 로 되돌리는 코드는 셋뿐이고 — 배치 실패, 부팅 복구, 재활용
   * (`REJECTED` 인 행만) — **`QUEUED` 인 채 배치에 묶인 베팅을 자동으로 걷어 가는 경로가
   * 하나도 없었다.** 그러면 `users.hardReserved` 가 영구히 높게 남아 가용 베팅액과
   * 가용 인출액이 동시에 줄어든다.
   *
   * 그리고 **어느 불변식도 위반하지 않는다** — 사용자 집계와 행별 예약이 함께 남아
   * I4·I5 가 성립하고, `hardBalance` 도 정확해 I7 도 성립한다. 대사 잡(-462)으로도 안 잡힌다.
   *
   * ## 판정은 체인 하나로 한다
   *
   * ```text
   * 후보(배치가 STRANDED_AFTER_MS 넘게 됨) → isNonceUsed('pending') ?
   *   false → 체인에 안 닿았다  → batchId 만 푼다
   *   true  → 닿았다            → 예약 그대로 두고 표식만 붙인다
   *   실패  → 아무것도 안 한다   → 다음 틱에 다시 본다
   * ```
   *
   * **시간은 *"언제부터 물어볼까"* 만 정하고 판단하지 않는다.** 오래됐다는 이유로 예약을
   * 놓으면 S15P21A503-451 이 닫은 자금 누수 창을 다시 여는 것이다 — 지연은 실패의 증거가
   * 아니다.
   *
   * ## 만료까지 하지 않는다
   *
   * `false` 인 건은 `batchId` 만 풀어 대기열로 돌려놓는다. 만료는 `expireStaleBets` 가
   * 이미 정확하게 한다(체인에 다시 묻고, 상한·정렬·갱신 가드까지 갖췄다) — 여기서 다시
   * 구현하면 판정이 두 곳으로 갈라진다. `deadline` 이 지난 건이면 **다음 틱**의 만료가
   * 거절 처리하고, 안 지났으면 편성이 다시 싣는다. 둘 다 옳은 결과다.
   *
   * 만료(틱 1번)보다 뒤에 두는 것도 그래서다. 같은 틱에 풀고 바로 만료시키면
   * *"방금 안 닿았음을 확인했는데 또 확인"* 이 되어 RPC 를 두 번 쓴다.
   *
   * @param now 기준 시각
   * @returns 편성이 풀린 건수와, 사람에게 넘긴 건수
   */
  private async recoverStrandedBets(now: Date): Promise<{
    unboundCount: number;
    manualReviewCount: number;
  }> {
    const strandedThreshold = new Date(now.getTime() - STRANDED_AFTER_MS);

    const stranded = await this.prisma.bet.findMany({
      where: {
        status: QUEUED,
        batchId: { not: null },
        // 방금 편성된 건은 건드리지 않는다 — 인덱서에게 시간을 준다.
        //
        // `BUILDING` 배치는 `submittedAt` 이 `null` 이라 **자동으로 제외된다.**
        // 그쪽은 `recoverBuildingBatchesOnBoot` 의 영역이다.
        batch: { submittedAt: { lte: strandedThreshold } },
        // 표식이 붙은 건은 **표식 종류와 무관하게** 자동 회수에서 뺀다
        // (S15P21A503-450 이 넣고 S15P21A503-510 이 근거를 고쳤다).
        //
        // `failReason` 이 채워졌다는 것은 누군가 이미 그 건에 판정을 내렸다는 뜻이다 —
        // 아래에서 이 루틴이 붙이는 `STRANDED_MANUAL_REVIEW:` 도 그렇고, 재조직이
        // 붙이는 `REORG_MANUAL_REVIEW:`(S15P21A503-431)도 그렇다. 후자는 *"잔액과
        // 상태를 한 칸도 건드리지 않고 표식만 남긴다"* 는 **사람 몫의 줄**이라,
        // 여기서 편성을 풀면 사람이 보고 있는 줄을 임의로 바꾼다.
        //
        // ⚠️ **`QUEUED` 행에 표식이 없다고 가정하지 마라.** 온체인 거절로 좌표가 찍힌
        // 행이 재활용(S15P21A503-315)되면 **좌표를 그대로 든 `QUEUED` 행**이 되고
        // (재활용은 `failReason` 만 비우고 온체인 좌표는 비우지 않는다), 그 옛 블록이
        // 리오그되면 431 이 그 좌표로 찾아 표식을 쓴다.
        failReason: null,
      },
      // 정렬 없는 `take` 는 뒤쪽을 영원히 굶긴다 (449·448 에서 배운 것).
      orderBy: { id: 'asc' },
      take: STRANDED_SCAN_LIMIT,
      // 루프가 쓰는 칸만. `signature`(TEXT)를 빼는 것이 목적이다 (감사 DB-03 과 같은 이유).
      select: {
        id: true,
        userId: true,
        amount: true,
        batchId: true,
        walletAddress: true,
        nonce: true,
      },
    });

    if (stranded.length === 0) {
      return { unboundCount: 0, manualReviewCount: 0 };
    }

    let unboundCount = 0;
    const manualReviewIds: bigint[] = [];
    /** 이 틱에 한 건이라도 편성을 푼 배치. 종결 판단 대상이다. */
    const unboundBatchIds = new Set<bigint>();

    for (const bet of stranded) {
      // `batchId: { not: null }` 로 걸렀으므로 값이 있다. 타입만 좁힌다.
      const batchId = bet.batchId;
      if (batchId === null) continue;

      let reachedChain: boolean;
      try {
        reachedChain = await this.chain.isNonceUsed(
          this.marketAddress,
          bet.walletAddress,
          bet.nonce,
          'pending',
        );
      } catch (error: unknown) {
        // 건별로 감싼다 — 한 건의 체인 오류가 나머지 후보를 막지 않게 한다.
        this.logger.error(
          `회수 논스 조회 실패 — betId=${bet.id} nonce=${bet.nonce} ${String(error)}`,
        );
        continue;
      }

      if (reachedChain) {
        // 🔴 **아무것도 되돌리지 않는다.** 논스 소비는 *"성사됐다"* 가 아니라 *"닿았다"* 다.
        // 성사됐으면 토큰이 이미 움직였으므로 예약을 놓는 순간 I7 이 깨진다.
        const marked = await this.prisma.bet.updateMany({
          where: { id: bet.id, status: QUEUED, batchId, failReason: null },
          data: {
            failReason: `${STRANDED_MANUAL_REVIEW}batch=${batchId}`.slice(
              0,
              255,
            ),
          },
        });
        if (marked.count > 0) manualReviewIds.push(bet.id);
        continue;
      }

      // 체인에 안 닿았다. 편성만 풀어 대기열로 돌려놓는다 — 예약은 그대로다.
      //
      // 🔴 `where` 에 `batchId` 를 넣는 것이 중요하다. 조회와 갱신 사이에 그 건이
      // **다른 배치에 실렸으면** 풀어 주면 안 된다. 인덱서가 확정했으면 `status` 가
      // 안 맞아 `count: 0` 이 되고 아무 일도 일어나지 않는다.
      const res = await this.prisma.bet.updateMany({
        where: { id: bet.id, status: QUEUED, batchId },
        data: { batchId: null },
      });

      if (res.count > 0) {
        unboundCount++;
        unboundBatchIds.add(batchId);
        this.logger.warn(
          `편성된 채 멈춘 베팅 회수 (대기열 반환): betId=${bet.id}, ` +
            `userId=${bet.userId}, amount=${bet.amount}, batchId=${batchId}`,
        );
      }
    }

    if (manualReviewIds.length > 0) {
      // 틱당 한 줄. 표식이 붙은 뒤에는 후보에서 빠지므로 반복되지 않는다.
      this.logger.error(
        `🔴 논스는 체인에 있는데 인덱서가 붙이지 못해 사람이 봐야 한다 — ` +
          `count=${manualReviewIds.length} betIds=[${manualReviewIds.join(',')}] ` +
          `(failReason ${STRANDED_MANUAL_REVIEW} 로 조회)`,
      );
    }

    await this.settleEmptiedHeldBatches(unboundBatchIds);

    return { unboundCount, manualReviewCount: manualReviewIds.length };
  }

  /**
   * 편성이 전부 풀린 **보류 배치**를 종결시킨다 (S15P21A503-450).
   *
   * S15P21A503-477 의 `holdBatch` 가 *"전송 결과를 모르는"* 배치를 `SUBMITTED` +
   * `txHash = null` 로 둔다. 영수증을 물을 해시가 없어 S15P21A503-448 의 `blockNumber`
   * 필터로도 빠지지 않고, 복구 조회의 `submittedAt asc` 앞줄을 영구히 차지한다.
   *
   * **477 이 미룬 판단이 이제 가능하다** — 그 배치의 `QUEUED` 건이 전부 *"체인에 안
   * 닿았다"* 로 판정돼 풀렸다면, 그 배치의 트랜잭션은 **나간 적이 없다.**
   *
   * ## `txHash` 가 있는 배치는 손대지 않는다
   *
   * 그쪽은 `recoverStaleSubmittedBatches` 가 영수증으로 판정한다(`null` 영수증 →
   * `FAILED`). 여기서 함께 종결시키면 **같은 판정이 두 곳으로 갈라진다.**
   *
   * @param batchIds 이 틱에 한 건이라도 편성을 푼 배치들
   */
  private async settleEmptiedHeldBatches(
    batchIds: ReadonlySet<bigint>,
  ): Promise<void> {
    for (const batchId of batchIds) {
      // 🔴 남은 `QUEUED` 건수를 **DB 에 다시 묻는다.** 후보 조회에 `take` 상한이 있어
      // 한 배치의 건이 두 틱에 나뉠 수 있고, 메모리의 후보 목록으로 세면 첫 틱에
      // *"전부 풀렸다"* 고 오판한다. 사람에게 넘긴 건도 `QUEUED` 로 남아 여기 잡히므로,
      // **한 건이라도 닿았으면 종결되지 않는다.**
      const remaining = await this.prisma.bet.count({
        where: { batchId, status: QUEUED },
      });
      if (remaining > 0) continue;

      const settled = await this.prisma.txBatch.updateMany({
        where: { id: batchId, status: SUBMITTED, txHash: null },
        data: {
          status: FAILED,
          failReason: 'HELD_BATCH_NEVER_SENT',
        },
      });

      if (settled.count > 0) {
        this.logger.warn(
          `보류 배치 종결 (전송된 적 없음이 논스로 확인됨): batchId=${batchId}`,
        );
      }
    }
  }

  /**
   * 배치를 FAILED 로 변경하고 연결된 QUEUED 베팅들의 batchId 를 null 로 복구한다.
   *
   * @param batchId 대상 배치 ID
   * @param failReason 실패 사유
   */
  private async failBatchAndRestoreBets(
    batchId: bigint,
    failReason: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.txBatch.update({
        where: { id: batchId },
        data: {
          status: FAILED,
          failReason: failReason.slice(0, 255),
        },
      });

      await tx.bet.updateMany({
        where: {
          batchId,
          status: QUEUED,
        },
        data: {
          batchId: null,
        },
      });
    });
  }

  /**
   * 만료 임박(deadline <= now + margin) 대기 건을 거절(REJECTED)하고 예약을 해제한다.
   *
   * ## 🔴 놓기 전에 체인에 묻는다 (S15P21A503-451, 감사 RLY-17)
   *
   * 예약을 놓는 순간 **되돌릴 수 없다.** 전송된 적 없는 건이라면 옳지만, 응답이 유실됐거나
   * 오래 미채굴이라 `batchId` 가 풀린 건은 **그 트랜잭션이 아직 멤풀에 살아 있을 수 있다.**
   * 그것이 `deadline` **이전에** 채굴되면 토큰은 실제로 나가는데, 인덱서가 받은 `BetPlaced`
   * 는 이미 `REJECTED` 인 행을 만나 `consumeReservation` 없이 버려진다
   * (`indexer/handlers/bet.ts:134-140`) — 체인 `balanceOf` 는 줄고 `hardBalance` 는 그대로다.
   * **불변식 I7 이 깨지고 사용자가 같은 금액을 한 번 더 쓴다.**
   *
   * 그래서 **조금이라도 모르면 놓지 않는다.** 컨트랙트의 `_tryUseNonce`(`sol:737`)가
   * `_checkBet` 보다 **먼저** 돌아 성사·거절 어느 쪽이든 논스가 소비되므로,
   * `isNonceUsed === true` 는 *"이 서명이 체인에 닿았다"* 로 읽으면 된다. 그 뒤는
   * `BetPlaced` 든 `BetRejected` 든 **인덱서가 끝낸다.**
   *
   * 반대 방향 오판은 자가 치유된다 — 보류된 건은 `QUEUED` 로 남아 매 틱 후보에 다시
   * 들어오고, 유령이 멤풀에서 드롭되면 그때 `false` 가 나와 정상 만료된다.
   *
   * ⚠️ `'pending'` 도 확정은 아니다. 공개 RPC 로드밸런싱 때문에 그 tx 를 못 본 노드에
   * 걸리면 여전히 `false` 다 (`chain.port.ts` 의 `NonceBlockTag` 주석). 창이 좁아질 뿐이다.
   *
   * ## 한 틱에 보는 건수에 상한이 있다 (S15P21A503-449)
   *
   * 위 논스 조회 때문에 이 루프의 비용은 **건수 × RPC 왕복**이고, 도는 동안
   * `isProcessing` 이 잡혀 나머지 네 단계가 멈춘다. 그래서 {@link EXPIRE_SCAN_LIMIT}
   * 만큼만 가져오고 **오래된 것부터** 본다. 남는 건은 다음 틱이 가져간다 — 이미
   * `deadline` 이 지난 건이라 늦어져도 잘못되지 않는다.
   *
   * @param now 기준 시각
   * @returns 만료 거절된 건수와, 논스가 이미 체인에 있어 보류한 건수
   */
  private async expireStaleBets(now: Date): Promise<{
    expiredCount: number;
    pendingOnChainCount: number;
  }> {
    const expiryThreshold = new Date(
      now.getTime() + this.expiryMarginSeconds * 1000,
    );

    const staleBets = await this.prisma.bet.findMany({
      where: {
        status: QUEUED,
        batchId: null,
        deadline: { lte: expiryThreshold },
      },
      // 가장 오래 기다린 것부터 (S15P21A503-449).
      //
      // `take` 만 붙이고 정렬을 비우면 **어느 20건인지가 정해지지 않는다.** 감사가
      // `recoverStaleSubmittedBatches` 의 `take: 20` 을 정렬 부재를 이유로 결함(RLY-01)
      // 으로 잡았다 — 같은 실수를 새로 만들지 않는다.
      //
      // ⚠️ 451 의 **보류** 건(논스가 체인에 있어 만료를 미룬 건)은 `QUEUED` 로 남아
      // 매 틱 후보에 다시 걸리고, 가장 오래됐으므로 이 정렬에서 앞줄을 차지한다.
      // 보류가 상한을 넘으면 그 뒤가 만료되지 않는다. 인덱서가 멈춰 있어야 생기는
      // 상황이고, 구조적 해소는 S15P21A503-450 회수기의 몫이다.
      orderBy: { deadline: 'asc' },
      take: EXPIRE_SCAN_LIMIT,
      // 루프가 실제로 쓰는 다섯 칸만 가져온다 (감사 DB-03).
      // 특히 `signature`(TEXT)를 빼는 것이 목적이다 — 대기열이 쌓였을 때
      // 조건에 맞는 **모든 행의 모든 컬럼**을 메모리에 올리던 것이 문제였다.
      select: {
        id: true,
        userId: true,
        amount: true,
        // 🔴 논스 조회(S15P21A503-451)가 쓴다. 빼면 만료 판정이 체인에 못 묻는다.
        walletAddress: true,
        nonce: true,
      },
    });

    if (staleBets.length === 0) {
      return { expiredCount: 0, pendingOnChainCount: 0 };
    }

    let expiredCount = 0;
    const heldIds: bigint[] = [];

    for (const bet of staleBets) {
      // 트랜잭션 **바깥**에서 묻는다. RPC 왕복 동안 DB 트랜잭션을 붙잡고 있으면 안 된다.
      let reachedChain: boolean;
      try {
        reachedChain = await this.chain.isNonceUsed(
          this.marketAddress,
          bet.walletAddress,
          bet.nonce,
          'pending',
        );
      } catch (error: unknown) {
        // 건별로 감싼다 — 한 건의 체인 오류가 나머지 후보를 막지 않게 한다.
        // 판별 실패는 체인 사정이므로 아무것도 바꾸지 않고 다음 틱에 다시 본다.
        // **판별하지 못한 건을 만료시키면 안 된다** (인출 복구와 같은 판단).
        this.logger.error(
          `만료 논스 조회 실패 — betId=${bet.id} nonce=${bet.nonce} ${String(error)}`,
        );
        continue;
      }

      if (reachedChain) {
        heldIds.push(bet.id);
        continue;
      }

      await this.prisma.$transaction(async (tx) => {
        const res = await tx.bet.updateMany({
          where: {
            id: bet.id,
            status: QUEUED,
            batchId: null,
            // 🔴 후보 선정 때와 **같은 조건을 다시 본다** (S15P21A503-449).
            //
            // 재활용(S15P21A503-315)이 같은 행 id 를 `QUEUED` 로 되살리면서
            // `deadline` 을 먼 미래로 덮는다(`bets.service.ts` 의 `updateManyAndReturn`).
            // 이 가드가 없으면 위 세 조건이 그대로 다시 맞아 **갓 접수된 베팅을
            // `DEADLINE_EXPIRED` 로 죽인다** — 사용자는 201 을 받은 직후 베팅이
            // 사라진 것을 본다 (감사 RLY-20 · BAL-04 · BET-04).
            //
            // 선정 때와 **같은 `expiryThreshold` 변수**를 쓴다. 여기서 시각을 다시
            // 읽으면 루프가 길 때 임계가 뒤로 밀려 판정이 흔들린다.
            deadline: { lte: expiryThreshold },
          },
          data: {
            status: REJECTED,
            failReason: 'DEADLINE_EXPIRED',
          },
        });

        if (res.count > 0) {
          // 증액이 아니라 **해제**다. 전송된 적이 없으므로 토큰이 나간 적도 없다.
          // 해제가 두 번 실행돼도 예약이 이미 0 이면 아무 일도 일어나지 않는다.
          //
          // 내부에서 재배정까지 한다 — 이 해제로 가용 Hard 가 늘어, Soft 에 걸려 전송되지
          // 못하던 **다른** 베팅이 곧바로 전송 가능해질 수 있다.
          await releaseReservation(tx, 'BET', bet.id);

          // 🔴 **`res.count > 0` 안쪽이어야 한다** (S15P21A503-871). 위 `updateMany` 는
          // 조건부라 이미 거절된 건·재활용된 건에는 `count = 0` 이 돌아온다. 이 블록 밖으로
          // 나가면 그런 건에도 줄이 남는다 — `appendNotification` 은 중복을 막지 않고
          // 부르는 만큼 늘린다(`notification-log.ts` 의 경고).
          await appendNotification(tx, {
            userId: bet.userId,
            type: 'BET_REJECTED',
            targetId: bet.id,
            // 🔴 재활용(S15P21A503-315)이 같은 `bets.id` 를 되살리므로 3튜플만으로는
            // 재거절 알림이 유니크에 걸려 사라진다. 논스는 재활용 때 반드시 새 값으로
            // 덮이므로 시도를 가른다 (S15P21A503-902). 바로 위 `isNonceUsed` 가 이미
            // 쓰는 값이라 조회가 늘지 않는다.
            dedupeKey: bet.nonce,
          });

          expiredCount++;
          this.logger.warn(
            `만료 베팅 거절 및 예약 해제: betId=${bet.id}, userId=${bet.userId}, amount=${bet.amount}`,
          );
        }
      });
    }

    if (heldIds.length > 0) {
      // 틱당 한 줄이다. 건별로 남기면 보류가 이어지는 동안 폴링 주기마다 같은
      // 경고가 반복된다 — 그 자체가 또 하나의 로그 홍수다.
      this.logger.warn(
        `논스가 이미 체인에 있어 만료를 보류함 — count=${heldIds.length} ` +
          `betIds=[${heldIds.join(',')}] (인덱서 확정 대기)`,
      );
    }

    return { expiredCount, pendingOnChainCount: heldIds.length };
  }

  /**
   * 화면 마감 시각(closesAt - CLOSE_MARGIN_SECONDS)에 도달한 OPEN 이벤트를 CLOSED 상태로 전이한다.
   *
   * @param now 기준 시각
   * @returns 전이된 이벤트 건수
   */
  private async closeExpiredEvents(now: Date): Promise<number> {
    const closingThreshold = new Date(
      now.getTime() + this.closeMarginSeconds * 1000,
    );

    const openEventsToClose = await this.prisma.bettingEvent.findMany({
      where: {
        status: OPEN,
        closesAt: { lte: closingThreshold },
      },
      select: {
        id: true,
        chainEventId: true,
        title: true,
      },
    });

    if (openEventsToClose.length === 0) {
      return 0;
    }

    const eventIds = openEventsToClose.map((e) => e.id);
    const updateRes = await this.prisma.bettingEvent.updateMany({
      where: {
        id: { in: eventIds },
        status: OPEN,
      },
      data: {
        status: CLOSED,
      },
    });

    for (const event of openEventsToClose) {
      this.logger.log(
        `베팅 이벤트 화면 마감 전이: eventId=${event.id}, chainEventId=${event.chainEventId}, title="${event.title}"`,
      );
    }

    return updateRes.count;
  }

  /**
   * 마감된 이벤트(CLOSED)에 속한 대기 베팅을 조건(건수/시간) 무시하고 0건이 될 때까지 즉시 연속 제출한다 (Drain).
   *
   * @param now 기준 시각. 만료 임박 건 제외에 쓴다 (S15P21A503-451)
   * @returns 강제 배치 제출 결과 통계
   */
  private async drainClosedEventsBatches(now: Date): Promise<{
    forcedBatchCount: number;
    forcedItemCount: number;
    failedBatchId: bigint | null;
  }> {
    const expiryThreshold = new Date(
      now.getTime() + this.expiryMarginSeconds * 1000,
    );

    let forcedBatchCount = 0;
    let forcedItemCount = 0;
    let failedBatchId: bigint | null = null;

    const MAX_DRAIN_ITERATIONS = 50;
    let iterations = 0;

    while (iterations < MAX_DRAIN_ITERATIONS) {
      iterations++;

      const closedEventBets = await this.prisma.bet.findMany({
        where: {
          status: QUEUED,
          batchId: null,
          // 대기열 조회와 같은 이유로 제외한다. 마감된 경기라도 체인에 없는 포인트로는
          // 전송할 수 없다 — 이 건은 만료 판정(`expireStaleBets`)이 거두어 간다.
          reservedSoft: 0,
          // 🔴 만료 임박 건은 싣지 않는다 (S15P21A503-451).
          //
          // 451 이전에는 이 조건이 필요 없었다 — `expireStaleBets` 가 틱 1번으로 돌며
          // 만료 임박 건을 전부 `REJECTED` 로 치웠으므로, 여기까지 내려올 수가 없었다.
          // **암묵적 불변식이었다.**
          //
          // 이제는 *"논스가 이미 체인에 있어 보류된 건"* 이 `QUEUED` + `batchId: null` 로
          // 남는다. 명시하지 않으면 **같은 서명·같은 논스를 다시 보낸다** — 논스가 이미
          // 소비됐으니 반드시 거절되고, 가스만 태우고 `BetRejected` 로그를 하나 더 만든다.
          deadline: { gt: expiryThreshold },
          event: {
            status: CLOSED,
          },
        },
        include: {
          event: {
            select: {
              chainEventId: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
        take: this.batchSize,
      });

      if (closedEventBets.length === 0) {
        break;
      }

      this.logger.log(
        `마감 이벤트 잔여 베팅 강제 제출 (Force Flush): count=${closedEventBets.length}`,
      );

      const submitRes = await this.buildAndSubmitBatch(closedEventBets);
      if (submitRes.success) {
        forcedBatchCount++;
        forcedItemCount += submitRes.itemCount;
      } else {
        failedBatchId = submitRes.batchId;
        break; // 실패 시 무한 루프 방지를 위해 드레인 중단 후 다음 틱에 재시도
      }
    }

    return {
      forcedBatchCount,
      forcedItemCount,
      failedBatchId,
    };
  }

  /**
   * 열려 있는 이벤트(OPEN)의 대기 베팅을 조회하여 조건에 맞으면 배치를 생성하고 온체인으로 전송한다.
   *
   * @param now 기준 시각
   * @returns 배치 제출 결과 (성공 배치 ID 또는 실패 배치 ID)
   */
  private async planAndSubmitBatch(now: Date): Promise<{
    submittedBatchId: bigint | null;
    submittedItemCount: number;
    failedBatchId: bigint | null;
  }> {
    const expiryThreshold = new Date(
      now.getTime() + this.expiryMarginSeconds * 1000,
    );

    const queuedBets = await this.prisma.bet.findMany({
      where: {
        status: QUEUED,
        batchId: null,
        // 🔴 Soft 에 걸친 베팅은 싣지 않는다 (S15P21A503-355).
        //
        // Soft 는 체인에 아직 없는 포인트라, 실으면 `_checkBet` 의 잔액 검사에서
        // `INSUFFICIENT_BALANCE` 로 **항목별 거절**된다. 배치가 통째로 죽지는 않지만
        // (컨트랙트가 `revert` 대신 `emit BetRejected` + `continue` 한다) 거절될 것이
        // 뻔한 항목에 가스를 쓴다. **이 조건은 컨트랙트 방어를 대체하는 것이 아니라
        // 가스를 아끼는 최적화다** — `hardBalance` 는 DB 투영이라 체인과 어긋날 수 있고,
        // 그때도 최후 방어선은 여전히 컨트랙트다.
        //
        // ⚠️ **다만 이 줄에 기대고 있는 것이 하나 더 있다** (S15P21A503-520).
        //
        // 위 문단만 읽으면 *"최적화니 조금 넓혀도 되겠다"* 는 판단이 나오는데, 그러면
        // `consumeReservation('BET')` 이 `users.softReserved` 를 정산하지 않은 채
        // `bets.reservedSoft` 를 0 으로 덮는 결함(S15P21A503-444)이 **도달 가능해진다.**
        // `reservedSoft > 0` 인 베팅이 체인에 올라 `BetPlaced` 가 오는 순간 **불변식 I4 가
        // 영구히 깨진다.** 그 일이 일어나지 않는 이유가 바로 이 조건이다 — 사슬의 나머지
        // 고리는 컨트랙트 권한이라(`placeBetBatch` 는 릴레이어만 호출) 실수로 넓어지지
        // 않지만, **이 고리는 사람이 지울 수 있다.**
        //
        // 같은 사실을 `balance/ledger.ts` 의 `clawbackSoft` 주석이 반대편에서 적고 있다 —
        // 회수 대상과 릴레이어가 집는 집합이 겹치지 않는다는 보장이 여기서 나온다.
        //
        // **넓히려면 444 를 먼저 처리해라.** 잠금: `relayer.service.spec.ts` 의
        // *"🔴 정상 편성은 Soft 에 걸친 베팅을 후보에서 뺀다"*.
        //
        // 배치 편성·제출·재편성 로직은 이 한 줄 말고 아무것도 바뀌지 않는다.
        reservedSoft: 0,
        // 🔴 만료 임박 건은 싣지 않는다 (S15P21A503-451).
        // 이유는 `drainClosedEventsBatches` 의 같은 조건에 적었다 — 보류된 건을
        // 다시 실으면 이미 소비된 논스를 재전송하게 된다.
        deadline: { gt: expiryThreshold },
        event: {
          status: OPEN,
        },
      },
      include: {
        event: {
          select: {
            chainEventId: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
      take: this.batchSize,
    });

    if (queuedBets.length === 0) {
      return {
        submittedBatchId: null,
        submittedItemCount: 0,
        failedBatchId: null,
      };
    }

    const isFull = queuedBets.length >= this.batchSize;
    const oldestWaitMs = now.getTime() - queuedBets[0].createdAt.getTime();
    const isTimeElapsed = oldestWaitMs >= this.maxWaitMs;

    // 건수 상한 또는 최대 대기 시간에 도달하지 않았으면 다음 틱으로 대기
    if (!isFull && !isTimeElapsed) {
      return {
        submittedBatchId: null,
        submittedItemCount: 0,
        failedBatchId: null,
      };
    }

    const submitRes = await this.buildAndSubmitBatch(queuedBets);
    if (submitRes.success) {
      return {
        submittedBatchId: submitRes.batchId,
        submittedItemCount: submitRes.itemCount,
        failedBatchId: null,
      };
    } else {
      return {
        submittedBatchId: null,
        submittedItemCount: 0,
        failedBatchId: submitRes.batchId,
      };
    }
  }

  /**
   * 베팅 목록으로부터 TxBatch 생성 및 트랜잭션 전송 (실패 시 FAILED 및 롤백)
   *
   * @param bets 배치로 묶을 베팅 레코드 목록
   * @returns 배치 전송 결과
   */
  private async buildAndSubmitBatch(
    bets: Array<{
      id: bigint;
      walletAddress: string;
      optionIndex: number;
      amount: bigint;
      nonce: string;
      deadline: Date;
      signature: string;
      event: { chainEventId: string };
    }>,
  ): Promise<{
    batchId: bigint;
    success: boolean;
    itemCount: number;
  }> {
    const betIds = bets.map((b) => b.id);

    // 1단계: TxBatch 생성 및 대상 베팅에 batchId 바인딩
    const batch = await this.prisma.$transaction(async (tx) => {
      const createdBatch = await tx.txBatch.create({
        data: {
          status: BUILDING,
          chainId: this.chainId,
          itemCount: bets.length,
        },
      });

      await tx.bet.updateMany({
        where: {
          id: { in: betIds },
          status: QUEUED,
          batchId: null,
        },
        data: {
          batchId: createdBatch.id,
        },
      });

      return createdBatch;
    });

    const requests: PlaceBetParam[] = bets.map((b) => ({
      eventId: BigInt(b.event.chainEventId),
      bettor: b.walletAddress,
      optionIndex: b.optionIndex,
      amount: b.amount,
      nonce: b.nonce,
      deadline: b.deadline,
      signature: b.signature,
    }));

    // 2단계: 체인 전송 시도
    try {
      const sent = await this.relayerTx.placeBetBatch(requests);

      await this.prisma.txBatch.update({
        where: { id: batch.id },
        data: {
          status: SUBMITTED,
          txHash: sent.txHash,
          submittedAt: new Date(),
        },
      });

      this.logger.log(
        `배치 전송 성공: batchId=${batch.id}, txHash=${sent.txHash}, itemCount=${bets.length}`,
      );

      return {
        batchId: batch.id,
        success: true,
        itemCount: bets.length,
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const failure = error instanceof RelayerTxError ? error.failure : null;

      // 🔴 릴레이어 오류가 아니면(`null`) 되돌리지 않는다. 어디서 터졌는지 모르는데
      // 재전송하는 것이 이 티켓이 막으려는 바로 그 동작이다 (S15P21A503-477).
      if (failure !== null && UNBIND_ON.has(failure)) {
        await this.failBatchAndRestoreBets(batch.id, detail);

        this.logger.error(
          `배치 전송 확정 실패 (재편성 대기열 복귀): batchId=${batch.id}, ` +
            `failure=${failure}, error=${detail}`,
        );
      } else {
        await this.holdBatch(batch.id, detail);

        this.logger.warn(
          `배치 전송 결과 불확실 (재전송 방지 보류): batchId=${batch.id}, ` +
            `failure=${failure ?? 'NON_RELAYER_ERROR'}, error=${detail}`,
        );
      }

      return {
        batchId: batch.id,
        success: false,
        itemCount: 0,
      };
    }
  }

  /**
   * 전송 결과가 불확실한 배치를 보류한다 (S15P21A503-477).
   *
   * 🔴 **`bets.batchId` 를 풀지 않는다.** 그것이 이 메서드의 존재 이유다 —
   * 편성을 해제하면 같은 서명이 새 트랜잭션으로 다시 나가고, 첫 전송이 실제로
   * 채굴됐다면 확정된 베팅이 거절로 뒤집힌다({@link UNBIND_ON} 의 설명).
   *
   * ## 왜 `SUBMITTED` 인가
   *
   * *"체인에 보냈다 까지만 뜻한다"* 가 이 값의 정의다(S15P21A503-423). 채굴됐는지
   * 인플라이트인지 구분하지 않으므로 **"보냈을 수 있고 결과를 모른다"** 에 정확히 맞는다.
   *
   * `BUILDING` 으로 두면 안 된다 — 서버를 재기동하면
   * {@link RelayerService.recoverBuildingBatchesOnBoot} 가 해체해 **막으려던 재전송이 일어난다.**
   *
   * `txHash` 는 `null` 이다. 브로드캐스트 응답을 받지 못했으므로 해시를 모른다.
   * 그 상태를 {@link RelayerService.recoverStaleSubmittedBatches} 가 어떻게 다루는지는
   * 그쪽 주석 참고 — **되돌리지 않는다.**
   *
   * @param batchId 대상 배치 ID
   * @param failReason 실패 사유
   */
  private async holdBatch(batchId: bigint, failReason: string): Promise<void> {
    await this.prisma.txBatch.update({
      where: { id: batchId },
      data: {
        status: SUBMITTED,
        txHash: null,
        failReason: failReason.slice(0, 255),
        submittedAt: new Date(),
      },
    });
  }
}
