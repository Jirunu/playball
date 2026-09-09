/**
 * @file IndexerService
 * @description 온체인 이벤트 로그를 폴링하여 불변 원장(ChainEvent)에 기록하고 도메인 프로젝션을 갱신하는 코어 인덱서 서비스
 */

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

/**
 * 수집된 이벤트를 블록 번호 및 logIndex 오름차순으로 정렬하여 온체인 발생 순서를 보존합니다.
 */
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

/** 단일 감시 주소에 대한 인덱싱 배치 계획 */
interface AddressPlan {
  watched: WatchedAddress;
  cursorKey: string;
  from: bigint;
  to: bigint | null;
}

/**
 * 온체인 이벤트 인덱서 코어 서비스.
 *
 * 주소별 커서를 기반으로 블록 로그를 배치 수집하고, 단일 트랜잭션 내에서
 * 원장 적재(`ChainEvent`), 프로젝션 반영(`HANDLERS`), 커서 갱신(`IndexerCursor`)을 원자적으로 수행합니다.
 */
@Injectable()
export class IndexerService {
  private readonly logger = new Logger(IndexerService.name);
  private running = false;

  private readonly confirmations: number;
  private readonly batchBlocks: number;
  private readonly chainId: number;
  private readonly startBlock: number;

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
    this.startBlock = config.get('INDEXER_START_BLOCK', { infer: true });
  }

  /** 체인 ID와 주소를 결합한 커서 고유 식별자 생성 */
  private cursorKey(address: string): string {
    return `${this.chainId}:${address.toLowerCase()}`;
  }

  /**
   * 단일 인덱싱 틱을 실행합니다.
   *
   * 최신 확정 블록(safeHead)을 기준으로 미처리 블록 로그를 조회하고 도메인 프로젝션에 반영합니다.
   */
  async tick(): Promise<void> {
    // 재진입 방지 (이전 틱 실행 중 중복 호출 차단)
    if (this.running) return;
    this.running = true;

    try {
      const latest = await this.chain.getLatestBlockNumber();
      // 블록 재구성(Reorg) 방어를 위해 confirmations 마진을 둔 안전 블록 계산
      const safeHead = latest - BigInt(this.confirmations);
      if (safeHead <= 0n) return;

      const plans = await this.planAddresses(safeHead);
      const pending = plans.filter(
        (p): p is AddressPlan & { to: bigint } => p.to !== null,
      );
      if (pending.length === 0) return;

      // 주소별 독립 블록 범위 이벤트 조회
      const fetched = await Promise.all(
        pending.map((p) =>
          this.chain.getEvents(p.from, p.to, [p.watched.address]),
        ),
      );
      const events = sortByBlockAndLogIndex(fetched.flat());

      // 원장 적재, 도메인 프로젝션 실행, 커서 갱신을 단일 DB 트랜잭션으로 원자적 커밋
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

  /**
   * 감시 대상 주소별 마지막 처리 커서를 확인하여 이번 틱에서 처리할 블록 범위를 산출합니다.
   *
   * @param safeHead - 현재 확정 안전 블록 번호
   * @returns 주소별 인덱싱 실행 계획 목록
   */
  private async planAddresses(safeHead: bigint): Promise<AddressPlan[]> {
    const keys = this.watched.map((w) => this.cursorKey(w.address));
    const rows = await this.prisma.indexerCursor.findMany({
      where: { id: { in: keys } },
    });
    const byKey = new Map(rows.map((r) => [r.id, r.lastProcessedBlock]));

    return this.watched.map((watched, i) => {
      const cursorKey = keys[i] ?? this.cursorKey(watched.address);

      // 커서 행이 없으면 INDEXER_START_BLOCK 부터 읽는다. `lastProcessedBlock` 의 뜻이
      // "여기까지 처리했다" 이고 아래에서 from = cursor + 1 을 쓰므로 1 을 뺀다.
      // 기본값 1 이면 cursor = 0 — 이 설정이 없던 시절과 정확히 같다.
      const stored = byKey.get(cursorKey);
      const cursor = stored ?? BigInt(this.startBlock) - 1n;

      // 🔴 시작점이 체인 머리보다 앞서면 아무것도 인덱싱하지 않는다. 큰 값을 넣어 둔 채
      // 로컬로 되돌렸을 때가 그렇다. 그대로 두면 **에러도 로그도 없이** 멈춰 있으므로
      // 여기서 원인을 지목한다.
      //
      // 커서 행이 이미 있으면 경고하지 않는다 — 정상 운영 중 커서가 머리를 따라잡은
      // 상태(cursor === safeHead)도 같은 부등식을 만족하기 때문이다.
      if (stored === undefined && this.startBlock > 1 && cursor >= safeHead) {
        this.logger.warn(
          `인덱서 시작 블록(INDEXER_START_BLOCK=${this.startBlock})이 ` +
            `체인 머리(safeHead ${safeHead})보다 앞서 있어 ${watched.label} 을 읽지 않습니다. ` +
            `체인을 바꿨다면 이 값을 함께 되돌리세요.`,
        );
      }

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

  /**
   * 온체인 이벤트를 원장(ChainEvent) 테이블에 중복 없이 삽입합니다.
   *
   * 복합 고유 인덱스(`chainId, txHash, logIndex`)를 활용하여 이미 적재된 이벤트는 무시하고, 신규 삽입 성공 여부를 반환합니다.
   *
   * @param tx - 활성 Prisma 트랜잭션 클라이언트
   * @param event - 정규화된 온체인 이벤트 로그
   * @returns 신규 삽입 여부 (true: 신규 적재, false: 기 적재됨)
   */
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
