import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../generated/prisma/client';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type ChainPort,
  type NormalizedChainEvent,
  type WatchedAddress,
} from '../clients/chain/chain.port';
import type { Env } from '../common/config/env.schema';
import { PrismaService } from '../common/prisma/prisma.service';
import { HANDLERS } from './handlers';

function bigintMin(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

// 같은 블록 안에서는 logIndex 오름차순 — 이벤트 순서를 보존해야 replay 가 성립한다.
// 주소를 나눠 조회한 결과를 여기서 병합하므로, 이 정렬이 "두 컨트랙트의 이벤트가
// 실제로 일어난 순서" 를 복원한다.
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

/** 한 주소에 대해 이번 틱이 처리할 구간. `to === null` 이면 처리할 것이 없다. */
interface AddressPlan {
  watched: WatchedAddress;
  cursorKey: string;
  from: bigint;
  to: bigint | null;
}

@Injectable()
export class IndexerService {
  private readonly logger = new Logger(IndexerService.name);
  private running = false;

  private readonly confirmations: number;
  private readonly batchBlocks: number;
  private readonly chainId: number;

  constructor(
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    @Inject(WATCHED_ADDRESSES)
    private readonly watched: readonly WatchedAddress[],
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.confirmations = config.get('CHAIN_CONFIRMATIONS', { infer: true });
    this.batchBlocks = config.get('INDEXER_BATCH_BLOCKS', { infer: true });
    this.chainId = config.get('CHAIN_ID', { infer: true });
  }

  // 커서는 주소마다 하나다. 두 컨트랙트의 배포 블록이 다르므로 각자 자기 시작점에서
  // 출발해야 한다 — 뒤처진 구간에는 그 주소의 이벤트가 없으니 건너뛰는 것도 없다.
  //
  // ⚠️ 반대로 **돌고 있는 인덱서에 감시 주소를 추가하면 순서 보존이 깨진다.** 새 커서만
  // 뒤에서 출발하므로, 그 주소의 옛 블록 이벤트가 **이미 처리된 최신 블록 뒤에** 실행된다.
  // replay 는 원장을 (blockNumber, logIndex) 로 전역 정렬해 읽으므로 결과가 갈린다.
  //
  //   폴러    EventSettled@b1000 → Transfer@b5
  //   replay  Transfer@b5 → EventSettled@b1000
  //
  // 주소를 추가했다면 replay 를 돌려야 한다. 감시 주소는 배포 때 고정되므로 방어 코드는
  // 두지 않는다. docs/ARCHITECTURE.md 의 "순서 보존" 불변식을 함께 본다.
  private cursorKey(address: string): string {
    return `${this.chainId}:${address.toLowerCase()}`;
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

      const plans = await this.planAddresses(safeHead);
      const pending = plans.filter(
        (p): p is AddressPlan & { to: bigint } => p.to !== null,
      );
      if (pending.length === 0) return;

      // 주소마다 범위가 다르므로 조회도 따로 한다. 커서가 서로 다른 블록에 있을 때
      // 한 번의 호출로 두 범위를 요청할 수 없기 때문이다.
      const fetched = await Promise.all(
        pending.map((p) =>
          this.chain.getEvents(p.from, p.to, [p.watched.address]),
        ),
      );
      const events = sortByBlockAndLogIndex(fetched.flat());

      // 원장 적재 · 프로젝션 갱신 · **두 커서 전진**이 한 트랜잭션.
      // 커서를 따로 커밋하면 정산(market)과 잔액(token)이 다른 시점에 반영되어
      // 화면이 서로 어긋난 상태를 보게 된다. 커서는 나누되 트랜잭션은 하나다.
      await this.prisma.$transaction(
        async (tx) => {
          for (const event of events) {
            const inserted = await this.insertIfAbsent(tx, event);
            if (!inserted) continue;

            const handler = HANDLERS[event.eventName];
            if (handler) await handler(tx, event);
          }

          for (const p of pending) {
            await tx.indexerCursor.upsert({
              where: { id: p.cursorKey },
              create: { id: p.cursorKey, lastProcessedBlock: p.to },
              update: { lastProcessedBlock: p.to },
            });
          }
        },
        // Prisma 대화형 트랜잭션 기본 타임아웃은 5초다.
        // INDEXER_BATCH_BLOCKS 만큼의 구간에 이벤트가 몰리면 그 안에 못 끝낼 수 있다.
        // 넘기면 트랜잭션이 롤백되고 커서도 그대로라 데이터는 안 깨지지만,
        // 같은 구간을 영영 통과하지 못하고 매 틱 실패만 반복하게 된다.
        { timeout: 60 * 1000, maxWait: 10 * 1000 },
      );

      const moved = pending
        .map((p) => `${p.watched.label} ${p.from - 1n}→${p.to}`)
        .join(', ');
      this.logger.log(
        `커서 전진 [${moved}] (이벤트 ${events.length}건, safeHead ${safeHead})`,
      );
    } finally {
      this.running = false;
    }
  }

  // 주소별로 "어디까지 읽었나" 를 읽어 이번 틱의 구간을 정한다.
  // 커서가 이미 safeHead 에 닿아 있으면 to = null — 그 주소는 이번 틱에서 건너뛴다.
  private async planAddresses(safeHead: bigint): Promise<AddressPlan[]> {
    const keys = this.watched.map((w) => this.cursorKey(w.address));
    const rows = await this.prisma.indexerCursor.findMany({
      where: { id: { in: keys } },
    });
    const byKey = new Map(rows.map((r) => [r.id, r.lastProcessedBlock]));

    return this.watched.map((watched, i) => {
      // keys 는 watched 와 같은 순서로 만들었으므로 인덱스가 대응한다.
      const cursorKey = keys[i] ?? this.cursorKey(watched.address);
      const cursor = byKey.get(cursorKey) ?? 0n;

      return {
        watched,
        cursorKey,
        from: cursor + 1n,
        to:
          cursor >= safeHead
            ? null
            : bigintMin(cursor + BigInt(this.batchBlocks), safeHead),
      };
    });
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
