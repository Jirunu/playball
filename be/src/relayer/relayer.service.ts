import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import { PrismaService } from '../common/prisma/prisma.service';
import {
  RELAYER_TX_PORT,
  type PlaceBetParam,
  type RelayerTxPort,
} from '../clients/chain/relayer-tx.port';

export interface ProcessBatchResult {
  expiredCount: number;
  submittedBatchId: bigint | null;
  submittedItemCount: number;
  failedBatchId: bigint | null;
}

@Injectable()
export class RelayerService {
  private readonly logger = new Logger(RelayerService.name);
  private isProcessing = false;

  private readonly batchSize: number;
  private readonly maxWaitMs: number;
  private readonly expiryMarginSeconds: number;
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
    this.chainId = this.config.get('CHAIN_ID', { infer: true });
  }

  /**
   * 릴레이어 1회 수행 단위.
   * 1. 만료 건 거절 및 환불 처리
   * 2. 대기 건 편성 조건 검사 (건수 or 경과시간)
   * 3. 배치 생성 및 트랜잭션 전송 (실패 시 재편성 롤백)
   */
  async processBatches(now: Date = new Date()): Promise<ProcessBatchResult> {
    if (this.isProcessing) {
      return {
        expiredCount: 0,
        submittedBatchId: null,
        submittedItemCount: 0,
        failedBatchId: null,
      };
    }

    this.isProcessing = true;
    try {
      const expiredCount = await this.expireStaleBets(now);
      const batchResult = await this.planAndSubmitBatch(now);

      return {
        expiredCount,
        ...batchResult,
      };
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * 만료 임박(deadline <= now + margin) 대기 건을 거절(REJECTED)하고 선반영 차감 잔액을 복구한다.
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
          await tx.user.update({
            where: { id: bet.userId },
            data: {
              pointBalance: { increment: bet.amount },
            },
          });
          expiredCount++;
          this.logger.warn(
            `만료 베팅 거절 및 포인트 복구: betId=${bet.id}, userId=${bet.userId}, amount=${bet.amount}`,
          );
        }
      });
    }

    return expiredCount;
  }

  /**
   * 대기 중인 베팅을 조회하여 조건에 맞으면 배치를 생성하고 온체인으로 전송한다.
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

    const betIds = queuedBets.map((b) => b.id);

    // 1단계: TxBatch 생성 및 대상 베팅에 batchId 바인딩
    const batch = await this.prisma.$transaction(async (tx) => {
      const createdBatch = await tx.txBatch.create({
        data: {
          status: 'BUILDING',
          chainId: this.chainId,
          itemCount: queuedBets.length,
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

    const requests: PlaceBetParam[] = queuedBets.map((b) => ({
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
        `배치 전송 성공: batchId=${batch.id}, txHash=${sent.txHash}, itemCount=${queuedBets.length}`,
      );

      return {
        submittedBatchId: batch.id,
        submittedItemCount: queuedBets.length,
        failedBatchId: null,
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);

      await this.prisma.$transaction(async (tx) => {
        await tx.txBatch.update({
          where: { id: batch.id },
          data: {
            status: 'FAILED',
            failReason: detail.slice(0, 255),
          },
        });

        // 전송 실패 배치의 정상 대기 건들을 다시 대기열(batchId = NULL)로 복구
        await tx.bet.updateMany({
          where: {
            batchId: batch.id,
            status: 'QUEUED',
          },
          data: {
            batchId: null,
          },
        });
      });

      this.logger.error(
        `배치 전송 실패 (재편성 대기열 복귀): batchId=${batch.id}, error=${detail}`,
      );

      return {
        submittedBatchId: null,
        submittedItemCount: 0,
        failedBatchId: batch.id,
      };
    }
  }
}
