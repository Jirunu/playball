/**
 * @file relayer.service.ts
 * @description 사용자 오프체인 서명 베팅을 배치(TxBatch)로 취합하여 블록체인에 대리 제출하는 릴레이어 서비스.
 * 만료 처리, 마감 이벤트 강제 플러시, 장기 미채굴 배치 복구 및 배치 편성/제출을 담당한다.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { releaseReservation } from '../balance/ledger';
import type { Env } from '../common/config/env.schema';
import { PrismaService } from '../common/prisma/prisma.service';
import {
  RELAYER_TX_PORT,
  type PlaceBetParam,
  type RelayerTxPort,
} from '../clients/chain/relayer-tx.port';

/**
 * 릴레이어 1회 틱 처리 결과 통계.
 */
export interface ProcessBatchResult {
  expiredCount: number;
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

  constructor(
    private readonly prisma: PrismaService,
    @Inject(RELAYER_TX_PORT) private readonly relayerTx: RelayerTxPort,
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
      const expiredCount = await this.expireStaleBets(now);
      const closedEventCount = await this.closeExpiredEvents(now);
      const drainResult = await this.drainClosedEventsBatches();
      const recoveredSubmittedCount =
        await this.recoverStaleSubmittedBatches(now);

      let batchResult = {
        submittedBatchId: null as bigint | null,
        submittedItemCount: 0,
        failedBatchId: null as bigint | null,
      };

      if (!drainResult.failedBatchId) {
        batchResult = await this.planAndSubmitBatch(now);
      }

      return {
        expiredCount,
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
        status: 'BUILDING',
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
          status: 'BUILDING',
        },
        data: {
          status: 'FAILED',
          failReason: 'SERVER_REBOOT_RECOVERED',
        },
      });

      await tx.bet.updateMany({
        where: {
          batchId: { in: batchIds },
          status: 'QUEUED',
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
        status: 'SUBMITTED',
        submittedAt: { lte: staleThreshold },
      },
      select: {
        id: true,
        txHash: true,
      },
      take: 20,
    });

    if (staleBatches.length === 0) {
      return 0;
    }

    let recoveredCount = 0;

    for (const batch of staleBatches) {
      if (!batch.txHash) {
        // txHash 가 없는 비정상 데이터는 즉시 FAILED 처리 및 복구
        await this.failBatchAndRestoreBets(batch.id, 'MISSING_TX_HASH');
        recoveredCount++;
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
        }
        // receipt.status === 1 (정상 채굴)인 경우는 인덱서가 처리하도록 유지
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
          status: 'FAILED',
          failReason: failReason.slice(0, 255),
        },
      });

      await tx.bet.updateMany({
        where: {
          batchId,
          status: 'QUEUED',
        },
        data: {
          batchId: null,
        },
      });
    });
  }

  /**
   * 만료 임박(deadline <= now + margin) 대기 건을 거절(REJECTED)하고 선반영 차감 잔액을 복구한다.
   *
   * @param now 기준 시각
   * @returns 만료 거절된 베팅 건수
   */
  private async expireStaleBets(now: Date): Promise<number> {
    const expiryThreshold = new Date(
      now.getTime() + this.expiryMarginSeconds * 1000,
    );

    const staleBets = await this.prisma.bet.findMany({
      where: {
        status: 'QUEUED',
        batchId: null,
        deadline: { lte: expiryThreshold },
      },
    });

    if (staleBets.length === 0) return 0;

    let expiredCount = 0;
    for (const bet of staleBets) {
      await this.prisma.$transaction(async (tx) => {
        const res = await tx.bet.updateMany({
          where: {
            id: bet.id,
            status: 'QUEUED',
            batchId: null,
          },
          data: {
            status: 'REJECTED',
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
          expiredCount++;
          this.logger.warn(
            `만료 베팅 거절 및 예약 해제: betId=${bet.id}, userId=${bet.userId}, amount=${bet.amount}`,
          );
        }
      });
    }

    return expiredCount;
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
        status: 'OPEN',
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
        status: 'OPEN',
      },
      data: {
        status: 'CLOSED',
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
   * @returns 강제 배치 제출 결과 통계
   */
  private async drainClosedEventsBatches(): Promise<{
    forcedBatchCount: number;
    forcedItemCount: number;
    failedBatchId: bigint | null;
  }> {
    let forcedBatchCount = 0;
    let forcedItemCount = 0;
    let failedBatchId: bigint | null = null;

    const MAX_DRAIN_ITERATIONS = 50;
    let iterations = 0;

    while (iterations < MAX_DRAIN_ITERATIONS) {
      iterations++;

      const closedEventBets = await this.prisma.bet.findMany({
        where: {
          status: 'QUEUED',
          batchId: null,
          // 대기열 조회와 같은 이유로 제외한다. 마감된 경기라도 체인에 없는 포인트로는
          // 전송할 수 없다 — 이 건은 만료 판정(`expireStaleBets`)이 거두어 간다.
          reservedSoft: 0,
          event: {
            status: 'CLOSED',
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
    const queuedBets = await this.prisma.bet.findMany({
      where: {
        status: 'QUEUED',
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
        // 배치 편성·제출·재편성 로직은 이 한 줄 말고 아무것도 바뀌지 않는다.
        reservedSoft: 0,
        event: {
          status: 'OPEN',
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
          status: 'BUILDING',
          chainId: this.chainId,
          itemCount: bets.length,
        },
      });

      await tx.bet.updateMany({
        where: {
          id: { in: betIds },
          status: 'QUEUED',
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
          status: 'SUBMITTED',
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

      await this.failBatchAndRestoreBets(batch.id, detail);

      this.logger.error(
        `배치 전송 실패 (재편성 대기열 복귀): batchId=${batch.id}, error=${detail}`,
      );

      return {
        batchId: batch.id,
        success: false,
        itemCount: 0,
      };
    }
  }
}
