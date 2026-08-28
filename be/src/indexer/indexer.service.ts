import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../generated/prisma/client';
import {
  CHAIN_PORT,
  type ChainPort,
  type NormalizedChainEvent,
} from '../clients/chain/chain.port';
import type { Env } from '../common/config/env.schema';
import { PrismaService } from '../common/prisma/prisma.service';
import { HANDLERS } from './handlers';

function bigintMin(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

// 같은 블록 안에서는 logIndex 오름차순 — 이벤트 순서를 보존해야 replay 가 성립한다
function sortByBlockAndLogIndex(
  events: readonly NormalizedChainEvent[],
): NormalizedChainEvent[] {
  return [...events].sort((a, b) => {
    if (a.blockNumber !== b.blockNumber) {
      return a.blockNumber < b.blockNumber ? -1 : 1;
    }
    return a.logIndex - b.logIndex;
  });
}

@Injectable()
export class IndexerService {
  private readonly logger = new Logger(IndexerService.name);
  private running = false;

  private readonly confirmations: number;
  private readonly batchBlocks: number;
  private readonly cursorKey: string;

  constructor(
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.confirmations = config.get('CHAIN_CONFIRMATIONS', { infer: true });
    this.batchBlocks = config.get('INDEXER_BATCH_BLOCKS', { infer: true });

    const chainId = config.get('CHAIN_ID', { infer: true });
    const address =
      config.get('CHAIN_CONTRACT_ADDRESS', { infer: true }) ?? 'mock';
    this.cursorKey = `${chainId}:${address}`;
  }

  async tick(): Promise<void> {
    // 재진입 방지: 느린 RPC 에서 tick 이 겹치면 커서가 경합한다
    if (this.running) return;
    this.running = true;

    try {
      const latest = await this.chain.getLatestBlockNumber();
      // 확정 블록 수만큼 뒤에서 따라간다 — 리오그 롤백 로직을 만들지 않는 대가
      const safeHead = latest - BigInt(this.confirmations);
      if (safeHead <= 0n) return;

      const cursor = await this.readCursor();
      if (cursor >= safeHead) return;

      const to = bigintMin(cursor + BigInt(this.batchBlocks), safeHead);
      const events = await this.chain.getEvents(cursor + 1n, to);

      // 원장 적재 · 프로젝션 갱신 · 커서 전진이 한 트랜잭션.
      // 어느 지점에서 죽어도 다음 tick 이 정확히 이어받는다.
      await this.prisma.$transaction(
        async (tx) => {
          for (const event of sortByBlockAndLogIndex(events)) {
            const inserted = await this.insertIfAbsent(tx, event);
            if (!inserted) continue;

            const handler = HANDLERS[event.eventName];
            if (handler) await handler(tx, event);
          }

          await tx.indexerCursor.upsert({
            where: { id: this.cursorKey },
            create: { id: this.cursorKey, lastProcessedBlock: to },
            update: { lastProcessedBlock: to },
          });
        },
        // Prisma 대화형 트랜잭션 기본 타임아웃은 5초다.
        // INDEXER_BATCH_BLOCKS 만큼의 구간에 이벤트가 몰리면 그 안에 못 끝낼 수 있다.
        // 넘기면 트랜잭션이 롤백되고 커서도 그대로라 데이터는 안 깨지지만,
        // 같은 구간을 영영 통과하지 못하고 매 틱 실패만 반복하게 된다.
        { timeout: 60 * 1000, maxWait: 10 * 1000 },
      );

      this.logger.log(
        `커서 ${cursor} → ${to} (이벤트 ${events.length}건, safeHead ${safeHead})`,
      );
    } finally {
      this.running = false;
    }
  }

  private async readCursor(): Promise<bigint> {
    const row = await this.prisma.indexerCursor.findUnique({
      where: { id: this.cursorKey },
    });
    return row?.lastProcessedBlock ?? 0n;
  }

  // unique 제약을 피하는 게 아니라 쓴다.
  // count 0 이면 이미 있던 이벤트이므로 핸들러를 다시 부르지 않는다.
  private async insertIfAbsent(
    tx: Prisma.TransactionClient,
    event: NormalizedChainEvent,
  ): Promise<boolean> {
    const { count } = await tx.chainEvent.createMany({
      data: [
        {
          chainId: event.chainId,
          blockNumber: event.blockNumber,
          blockHash: event.blockHash,
          txHash: event.txHash,
          logIndex: event.logIndex,
          address: event.address,
          eventName: event.eventName,
          args: event.args as Prisma.InputJsonObject,
        },
      ],
      skipDuplicates: true,
    });
    return count > 0;
  }
}
