/**
 * @file IndexerService
 * @description 온체인 이벤트 로그를 폴링하여 불변 원장(ChainEvent)에 기록하고 도메인 프로젝션을 갱신하는 코어 인덱서 서비스
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../generated/prisma/client';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type ChainPort,
  type NormalizedChainEvent,
  type WatchedAddress,
} from '../clients/chain/chain.port';
import {
  FINALITY_PORT,
  type FinalityPort,
} from '../clients/chain/finality.port';
import type { Env } from '../common/config/env.schema';
import { IndexerStatusStore } from '../common/observability/indexer-status.store';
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
    @Inject(FINALITY_PORT) private readonly finality: FinalityPort,
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
    /**
     * 🔴 **`@Optional()` 이다** (S15P21A503-457). 이 서비스를 목으로 조립하는 스펙이 여럿인데
     * (`mint-confirm` · `settle` 등 통합 스펙), 필수로 두면 그것들이 전부 이 인자를 넘기도록
     * 고쳐야 한다 — **관측 지표 하나를 붙이려고 도메인 스펙 여럿을 건드리는 것**은 값에 비해
     * 위험이 크다. 없으면 기록만 건너뛰고 인덱싱은 그대로 돈다.
     */
    @Optional() private readonly status?: IndexerStatusStore,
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
   *
   * ## safeHead 를 어디서 얻는가 (S15P21A503-509)
   *
   * | 태그 조회 결과 | safeHead |
   * |---|---|
   * | `FINALIZED` | **그 태그가 가리키는 번호** |
   * | `UNSUPPORTED` (폴백) | `최신 − CHAIN_CONFIRMATIONS` |
   * | `UNKNOWN` | 🔴 **없다 — 이번 틱을 건너뛴다.** 폴백하지 않는다 |
   *
   * `finalized` 는 결정적이라 **그 아래 블록만 읽으면 프로젝션이 뒤집힐 수 없다.** 확인 수
   * 마진은 확률적이라 뒤집힐 수 있고, 실제로 S15P21A503-431 이 Amoy 값을 5 로 내린 뒤
   * 베팅·수령·정산 프로젝션이 재조직 가능 구간에 들어와 있었다.
   *
   * ## 🔴 대신 **지연이 노드에 묶인다** (S15P21A503-369 실측)
   *
   * 이 주석은 *"지연은 더 짧다 (Amoy 2~5초)"* 라고 단정했었다. **그것은 제공자에 따라
   * 다르다.** prod 의 Alchemy 는 머리보다 0~16 블록 뒤(milestone)지만, 같은 날 공개 노드의
   * 태그는 **한 시간 넘게 한 블록에 멈춰 격차가 10시간까지 벌어졌다가** 한꺼번에 따라잡았다.
   *
   * 태그가 멈추면 `safeHead` 도 멈추고 **화면 반영 전체가 그만큼 늦는다.** 에러는 나지
   * 않는다 — 커서가 멈춘 경계를 따라잡아 `/health` 의 `lag` 은 **0** 이 된다. 정체를 보려면
   * `safeHead` 를 체인 머리와 직접 견줘야 한다.
   *
   * ⚠️ 그래서 **RPC 제공자를 바꿀 때 `eth_getLogs` 만 확인하면 부족하다.** 그 검사를
   * 통과한 노드가 인덱서를 몇 시간 뒤로 보낼 수 있다.
   *
   * 폴백값이 `RpcFinalityAdapter` 의 확정 경계 폴백과 같은 식이지만 **뜻이 다르다** —
   * 여기서는 *"체인 머리보다 몇 블록 뒤에서 따라갈지"*, 그쪽은 *"확정 경계"* 다. 그래서
   * 포트는 태그가 준 값과 못 준 사유만 돌려주고 폴백은 호출자가 갖는다
   * ({@link FinalityPort.getFinalizedHead} 참고).
   */
  async tick(): Promise<void> {
    // 재진입 방지 (이전 틱 실행 중 중복 호출 차단)
    if (this.running) return;
    this.running = true;

    try {
      const [latest, finalizedHead] = await Promise.all([
        this.chain.getLatestBlockNumber(),
        this.finality.getFinalizedHead(this.chainId),
      ]);

      // 🔴 **모든 early return 앞이다** (S15P21A503-596). 아래 `UNKNOWN` 분기로 내려가면
      // **태그가 멈춘 바로 그 구간에서 격차가 안 보인다** — 정작 봐야 할 때 숫자가 없다.
      //
      // 머리를 읽은 것은 틱의 성공이 아니라서 `recordSuccess` 와 따로 둔다. 자세한
      // 이유는 `IndexerStatusStore.recordChainHead` 주석에 있다.
      this.status?.recordChainHead(latest);

      // 🔴 태그를 **못 주는 노드**와 태그를 **이번에 못 받은 것**은 다르게 처리한다
      // (S15P21A503-509). 후자에서 확인 수 마진으로 내려가면, 태그를 주는 노드의 일시적
      // 조회 실패 하나가 그 틱을 확률적 규칙으로 끌어내려 **확정 전 블록으로 프로젝션을
      // 만든다** — 이 전환이 없애려던 노출이 딱 그 순간 되살아난다.
      //
      // 그래서 보류한다. 커서가 전진하지 않으므로 다음 틱(기본 3초)에 그대로 따라잡는다.
      // 여기서 warn 을 남기지 않는 이유: 이 값이 UNKNOWN 이면 어댑터가 이미 warn 을
      // 남겼거나(굳은 지원 노드의 조회 실패), 같은 노드를 보는 `latest` 조회도 함께 실패해
      // 이 틱이 예외로 끝나 스케줄러가 기록한다.
      if (finalizedHead.kind === 'UNKNOWN') return;

      // 태그를 주면 그 번호가 안전 블록이다. 못 주는 노드에서만 확인 수 마진으로
      // 폴백한다 — 전환 이전과 같은 식이다.
      const safeHead =
        finalizedHead.kind === 'FINALIZED'
          ? finalizedHead.blockNumber
          : latest - BigInt(this.confirmations);
      if (safeHead <= 0n) return;

      const plans = await this.planAddresses(safeHead);
      const pending = plans.filter(
        (p): p is AddressPlan & { to: bigint } => p.to !== null,
      );
      if (pending.length === 0) {
        // 🔴 **여기서도 기록한다** (S15P21A503-457). 커서가 머리를 따라잡아 할 일이 없는
        // 것은 **가장 건강한 상태**다. 그런데 기록을 아래 커밋 뒤에만 두면, 조용한 체인에서
        // `safeHead` 가 영원히 옛 값에 머물러 **가만히 있는데 지연이 늘어나는 것처럼** 보인다.
        this.status?.recordSuccess(safeHead);
        return;
      }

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

      // 커밋 **뒤에** 기록한다 — 트랜잭션이 되감기면 커서가 안 움직였으므로 성공이 아니다.
      this.status?.recordSuccess(safeHead);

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
