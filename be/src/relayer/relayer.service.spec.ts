import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import type { PrismaService } from '../common/prisma/prisma.service';
import { MockRelayerTxAdapter } from '../clients/chain/adapters/mock-relayer-tx.adapter';
import type {
  ChainPort,
  NonceBlockTag,
  NormalizedChainEvent,
  PreviewOdds,
  WatchedAddress,
} from '../clients/chain/chain.port';
import {
  RelayerTxError,
  type RelayerTxFailure,
} from '../clients/chain/relayer-tx.port';
import { RelayerService } from './relayer.service';

/** 인덱서가 감시하는 마켓 주소. 만료 판정이 이 주소에 물어야 한다 (S15P21A503-451). */
const MARKET = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512';
const OTHER_ADDRESS = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

/**
 * 만료 판정이 쓰는 논스 조회만 흉내 내는 스텁 (S15P21A503-451).
 *
 * `MockChainAdapter` 를 쓰지 않는 이유는 443 이 남긴 그대로다 — 그쪽은 `blockTag` 를
 * **선언조차 하지 않아** *"`pending` 으로 물었는가"* 를 단정할 수 없다. 여기서는
 * 받은 인자를 전부 기록해 스펙이 직접 본다.
 */
class FakeChain implements ChainPort {
  /** 소비된 것으로 답할 논스 (`account:nonce`). */
  private readonly used = new Set<string>();
  /** 조회가 던지게 만들 논스. */
  private readonly failing = new Set<string>();

  readonly calls: Array<{
    marketAddress: string;
    account: string;
    nonce: string;
    blockTag: NonceBlockTag;
  }> = [];

  markUsed(account: string, nonce: string): void {
    this.used.add(`${account.toLowerCase()}:${nonce}`);
  }

  markFailing(nonce: string): void {
    this.failing.add(nonce);
  }

  isNonceUsed(
    marketAddress: string,
    account: string,
    nonce: string,
    blockTag: NonceBlockTag,
  ): Promise<boolean> {
    this.calls.push({ marketAddress, account, nonce, blockTag });
    if (this.failing.has(nonce)) {
      return Promise.reject(new Error('RPC 끊김'));
    }
    return Promise.resolve(this.used.has(`${account.toLowerCase()}:${nonce}`));
  }

  // ── 만료 판정이 쓰지 않는 나머지 포트 ──────────────────────────
  getLatestBlockNumber(): Promise<bigint> {
    return Promise.reject(new Error('릴레이어는 쓰지 않는다'));
  }
  getEvents(): Promise<NormalizedChainEvent[]> {
    return Promise.reject(new Error('릴레이어는 쓰지 않는다'));
  }
  previewOdds(): Promise<PreviewOdds> {
    return Promise.reject(new Error('릴레이어는 쓰지 않는다'));
  }
  previewOddsMany(): Promise<PreviewOdds[]> {
    return Promise.reject(new Error('릴레이어는 쓰지 않는다'));
  }
  balanceOf(): Promise<bigint> {
    return Promise.reject(new Error('릴레이어는 쓰지 않는다'));
  }
}

interface FakePrisma {
  bet: {
    findMany: jest.Mock;
    updateMany: jest.Mock;
    update: jest.Mock;
    findUniqueOrThrow: jest.Mock;
    /** 보류 배치 종결 판단이 남은 QUEUED 건수를 다시 센다 (S15P21A503-450). */
    count: jest.Mock;
  };
  bettingEvent: {
    findMany: jest.Mock;
    updateMany: jest.Mock;
  };
  user: {
    update: jest.Mock;
    findUniqueOrThrow: jest.Mock;
  };
  /** 예약 해제가 쓰는 raw 문장. 문장 자체는 통합 스펙이 본다. */
  $executeRaw: jest.Mock;
  /** 만료 거절 알림 적재 (S15P21A503-871). */
  notification: {
    createMany: jest.Mock;
  };
  txBatch: {
    create: jest.Mock;
    update: jest.Mock;
    findMany: jest.Mock;
    updateMany: jest.Mock;
  };
  $transaction: <T>(callback: (tx: FakePrisma) => Promise<T>) => Promise<T>;
}

describe('RelayerService', () => {
  let service: RelayerService;
  let mockTxAdapter: MockRelayerTxAdapter;
  let fakeChain: FakeChain;

  const mockBetFindMany = jest.fn();
  const mockBetUpdateMany = jest.fn();
  const mockBettingEventFindMany = jest.fn();
  const mockBettingEventUpdateMany = jest.fn();
  const mockUserUpdate = jest.fn();
  const mockBetUpdate = jest.fn();
  const mockBetFindUniqueOrThrow = jest.fn();
  const mockBetCount = jest.fn();
  const mockUserFindUniqueOrThrow = jest.fn();
  const mockExecuteRaw = jest.fn();
  const mockNotificationCreateMany = jest.fn();
  const mockTxBatchCreate = jest.fn();
  const mockTxBatchUpdate = jest.fn();
  const mockTxBatchFindMany = jest.fn();
  const mockTxBatchUpdateMany = jest.fn();

  beforeEach(() => {
    mockTxAdapter = new MockRelayerTxAdapter(31337);
    fakeChain = new FakeChain();

    const mockConfig = {
      get: (key: string) => {
        switch (key) {
          case 'RELAYER_BATCH_SIZE':
            return 2; // 테스트용으로 2건으로 설정
          case 'RELAYER_MAX_WAIT_MS':
            return 5000;
          case 'RELAYER_EXPIRY_MARGIN_SECONDS':
            return 10;
          case 'CLOSE_MARGIN_SECONDS':
            return 15;
          case 'CHAIN_ID':
            return 31337;
          default:
            return undefined;
        }
      },
    } as unknown as ConfigService<Env, true>;

    const fakePrisma: FakePrisma = {
      bet: {
        findMany: mockBetFindMany,
        updateMany: mockBetUpdateMany,
        update: mockBetUpdate,
        findUniqueOrThrow: mockBetFindUniqueOrThrow,
        count: mockBetCount,
      },
      bettingEvent: {
        findMany: mockBettingEventFindMany,
        updateMany: mockBettingEventUpdateMany,
      },
      user: {
        update: mockUserUpdate,
        findUniqueOrThrow: mockUserFindUniqueOrThrow,
      },
      $executeRaw: mockExecuteRaw,
      notification: { createMany: mockNotificationCreateMany },
      txBatch: {
        create: mockTxBatchCreate,
        update: mockTxBatchUpdate,
        findMany: mockTxBatchFindMany,
        updateMany: mockTxBatchUpdateMany,
      },
      $transaction: async <T>(
        callback: (tx: FakePrisma) => Promise<T>,
      ): Promise<T> => {
        return callback(fakePrisma);
      },
    };

    mockBetFindMany.mockReset().mockResolvedValue([]);
    mockBetUpdateMany.mockReset().mockResolvedValue({ count: 0 });
    mockBettingEventFindMany.mockReset().mockResolvedValue([]);
    mockBettingEventUpdateMany.mockReset().mockResolvedValue({ count: 0 });
    mockUserUpdate.mockReset().mockResolvedValue({});
    mockBetUpdate.mockReset().mockResolvedValue({});
    mockBetFindUniqueOrThrow.mockReset().mockResolvedValue({ userId: 1n });
    mockBetCount.mockReset().mockResolvedValue(0);
    // 해제 뒤의 재배정이 읽는다. 셋이 0 이면 옮길 것이 없어 즉시 돌아온다.
    mockUserFindUniqueOrThrow.mockReset().mockResolvedValue({
      softReserved: 0n,
      hardBalance: 0n,
      hardReserved: 0n,
    });
    mockExecuteRaw.mockReset().mockResolvedValue(1);
    mockNotificationCreateMany.mockReset().mockResolvedValue({ count: 1 });
    mockTxBatchCreate
      .mockReset()
      .mockResolvedValue({ id: 1n, status: 'BUILDING' });
    mockTxBatchUpdate
      .mockReset()
      .mockResolvedValue({ id: 1n, status: 'SUBMITTED' });
    mockTxBatchFindMany.mockReset().mockResolvedValue([]);
    mockTxBatchUpdateMany.mockReset().mockResolvedValue({ count: 0 });

    const watched: readonly WatchedAddress[] = [
      { label: 'market', address: MARKET },
      { label: 'token', address: OTHER_ADDRESS },
    ];

    service = new RelayerService(
      fakePrisma as unknown as PrismaService,
      mockTxAdapter,
      fakeChain,
      watched,
      mockConfig,
    );
  });

  describe('부팅 시 복구 (recoverBuildingBatchesOnBoot)', () => {
    it('BUILDING 상태에 멈춘 배치를 FAILED(SERVER_REBOOT_RECOVERED)로 바꾸고 베팅 batchId를 null로 복구한다', async () => {
      mockTxBatchFindMany.mockResolvedValueOnce([{ id: 101n }, { id: 102n }]);
      mockTxBatchUpdateMany.mockResolvedValueOnce({ count: 2 });
      mockBetUpdateMany.mockResolvedValueOnce({ count: 5 });

      const count = await service.recoverBuildingBatchesOnBoot();

      expect(count).toBe(2);
      expect(mockTxBatchUpdateMany).toHaveBeenCalledWith({
        where: {
          id: { in: [101n, 102n] },
          status: 'BUILDING',
        },
        data: {
          status: 'FAILED',
          failReason: 'SERVER_REBOOT_RECOVERED',
        },
      });
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: {
          batchId: { in: [101n, 102n] },
          status: 'QUEUED',
        },
        data: {
          batchId: null,
        },
      });
    });

    it('BUILDING 상태 배치가 없으면 아무 작업도 하지 않는다', async () => {
      mockTxBatchFindMany.mockResolvedValueOnce([]);

      const count = await service.recoverBuildingBatchesOnBoot();

      expect(count).toBe(0);
      expect(mockTxBatchUpdateMany).not.toHaveBeenCalled();
    });
  });

  describe('장기 SUBMITTED 배치 복구 (recoverStaleSubmittedBatches)', () => {
    it('영수증이 null(멤풀 유실)인 경우 FAILED(TX_DROPPED_FROM_MEMPOOL) 처리하고 베팅을 복구한다', async () => {
      const now = new Date('2026-09-03T12:05:00.000Z');
      const txHash = '0x' + 'aa'.repeat(32);
      const staleBatch = { id: 70n, txHash };

      mockTxBatchFindMany.mockResolvedValueOnce([staleBatch]);
      mockTxAdapter.setReceipt(txHash, null);

      const count = await service.recoverStaleSubmittedBatches(now, 180_000);

      expect(count).toBe(1);
      expect(mockTxBatchUpdate).toHaveBeenCalledWith({
        where: { id: 70n },
        data: {
          status: 'FAILED',
          failReason: 'TX_DROPPED_FROM_MEMPOOL',
        },
      });
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: {
          batchId: 70n,
          status: 'QUEUED',
        },
        data: {
          batchId: null,
        },
      });
    });

    it('영수증 status가 0(Revert)인 경우 FAILED(ONCHAIN_TX_REVERTED) 처리하고 베팅을 복구한다', async () => {
      const now = new Date('2026-09-03T12:05:00.000Z');
      const txHash = '0x' + 'bb'.repeat(32);
      const staleBatch = { id: 71n, txHash };

      mockTxBatchFindMany.mockResolvedValueOnce([staleBatch]);
      mockTxAdapter.setReceipt(txHash, { blockNumber: 200n, status: 0 });

      const count = await service.recoverStaleSubmittedBatches(now, 180_000);

      expect(count).toBe(1);
      expect(mockTxBatchUpdate).toHaveBeenCalledWith({
        where: { id: 71n },
        data: {
          status: 'FAILED',
          failReason: 'ONCHAIN_TX_REVERTED',
        },
      });
    });

    it('🔴 영수증 status가 1이면 실패 처리하지 않고 blockNumber 만 기록해 복구 대상에서 뺀다', async () => {
      // S15P21A503-448 (감사 RLY-01). 예전에는 여기서 **아무것도 쓰지 않아** 성공한
      // 배치가 매 틱 다시 조회되고 매 틱 영수증을 한 번 더 물었다. 영구히.
      //
      // 🔴 상태는 여전히 `SUBMITTED` 다 — S15P21A503-423 이 그것을 성공 경로의 종착으로
      // 확정했고, `blockNumber` 는 *"복구 루틴이 더 볼 것이 없다"* 는 메모일 뿐이다.
      const now = new Date('2026-09-03T12:05:00.000Z');
      const txHash = '0x' + 'cc'.repeat(32);
      const staleBatch = { id: 72n, txHash };

      mockTxBatchFindMany.mockResolvedValueOnce([staleBatch]);
      mockTxAdapter.setReceipt(txHash, { blockNumber: 201n, status: 1 });

      const count = await service.recoverStaleSubmittedBatches(now, 180_000);

      // 복구가 아니다 — 카운터는 그대로 0 이어야 한다.
      expect(count).toBe(0);
      expect(mockTxBatchUpdate).toHaveBeenCalledTimes(1);
      expect(mockTxBatchUpdate).toHaveBeenCalledWith({
        where: { id: 72n },
        data: { blockNumber: 201n },
      });
      // 베팅은 건드리지 않는다. 편성을 풀면 같은 서명이 다시 나간다.
      expect(mockBetUpdateMany).not.toHaveBeenCalled();
    });

    it('🔴 성공을 확인한 배치는 다음 조회에서 빠져 영수증을 다시 묻지 않는다', async () => {
      // 완료 기준: "같은 배치로 두 번 불렀을 때 getTransactionReceipt 호출 수가 늘지 않는다".
      //
      // 2회차에는 DB 가 `blockNumber: null` 필터로 그 배치를 안 돌려준다 — 그것을 목으로
      // 재현한다(1회차 후보 1건, 2회차 0건). 필터가 질의에 실렸는지는 아래 조회 모양
      // 테스트가 따로 본다.
      const now = new Date('2026-09-03T12:05:00.000Z');
      const txHash = '0x' + 'ce'.repeat(32);

      mockTxBatchFindMany
        .mockResolvedValueOnce([{ id: 74n, txHash }])
        .mockResolvedValueOnce([]);
      mockTxAdapter.setReceipt(txHash, { blockNumber: 305n, status: 1 });
      const receiptSpy = jest.spyOn(mockTxAdapter, 'getTransactionReceipt');

      await service.recoverStaleSubmittedBatches(now, 180_000);
      await service.recoverStaleSubmittedBatches(now, 180_000);

      expect(receiptSpy).toHaveBeenCalledTimes(1);
    });

    it('🔴 복구 후보 조회가 확인된 배치를 제외하고 오래된 것부터 본다', async () => {
      const now = new Date('2026-09-03T12:05:00.000Z');

      mockTxBatchFindMany.mockResolvedValueOnce([]);

      await service.recoverStaleSubmittedBatches(now, 180_000);

      expect(mockTxBatchFindMany).toHaveBeenCalledWith({
        where: {
          status: 'SUBMITTED',
          submittedAt: { lte: new Date('2026-09-03T12:02:00.000Z') },
          // 🔴 이 필터가 RLY-01 을 닫는다.
          blockNumber: null,
        },
        // 🔴 정렬이 없으면 `take` 가 뒤쪽을 영원히 굶긴다 (감사 RLY-16 진입 경로 ①).
        orderBy: { submittedAt: 'asc' },
        select: { id: true, txHash: true },
        take: 20,
      });
    });

    it('영수증 status 가 0·1 이 아니면 아무것도 쓰지 않고 다음 틱에 다시 본다', async () => {
      // EVM 표준은 0·1 뿐이지만 포트 타입이 `number` 다. 모르는 값을 성공으로 읽는 쪽으로
      // 기울지 않는다 — 기록해 버리면 그 배치가 복구 후보에서 영구히 빠진다.
      const now = new Date('2026-09-03T12:05:00.000Z');
      const txHash = '0x' + 'cf'.repeat(32);

      mockTxBatchFindMany.mockResolvedValueOnce([{ id: 75n, txHash }]);
      mockTxAdapter.setReceipt(txHash, { blockNumber: 400n, status: 2 });

      const count = await service.recoverStaleSubmittedBatches(now, 180_000);

      expect(count).toBe(0);
      expect(mockTxBatchUpdate).not.toHaveBeenCalled();
    });

    it('영수증 조회 시 RPC 오류가 발생하면 배치를 변경하지 않고 유지한다', async () => {
      const now = new Date('2026-09-03T12:05:00.000Z');
      const txHash = '0x' + 'dd'.repeat(32);
      const staleBatch = { id: 73n, txHash };

      mockTxBatchFindMany.mockResolvedValueOnce([staleBatch]);
      jest
        .spyOn(mockTxAdapter, 'getTransactionReceipt')
        .mockRejectedValueOnce(new Error('RPC_TIMEOUT'));

      const count = await service.recoverStaleSubmittedBatches(now, 180_000);

      expect(count).toBe(0);
      expect(mockTxBatchUpdate).not.toHaveBeenCalled();
    });

    it('🔴 txHash 없는 SUBMITTED 배치를 되돌리지 않고 보류한다', async () => {
      // 예전에는 이것을 "비정상 데이터" 로 보고 즉시 FAILED + 편성 해제했다.
      //
      // 이제 `holdBatch` 가 **결과를 모르는 배치**를 정확히 이 모양으로 둔다
      // (S15P21A503-477). 여기서 해제하면 180초 뒤에 그 재전송이 그대로 일어나고,
      // 첫 전송이 실제로 채굴됐다면 확정이 거절로 뒤집힌다.
      //
      // 갔는지 판별하려면 논스를 물어야 하는데 `isNonceUsed` 가 아직 `latest` 고정이라
      // 멤풀 tx 를 "안 갔다" 로 답한다 — S15P21A503-443 → 451 의 몫이다.
      const now = new Date('2026-09-03T12:05:00.000Z');

      mockTxBatchFindMany.mockResolvedValueOnce([{ id: 74n, txHash: null }]);

      const count = await service.recoverStaleSubmittedBatches(now, 180_000);

      expect(count).toBe(0);
      expect(mockTxBatchUpdate).not.toHaveBeenCalled();
      expect(mockBetUpdateMany).not.toHaveBeenCalled();
    });
  });

  describe('만료 처리 (expireStaleBets)', () => {
    it('deadline 이 now + 10s 이하인 대기 건을 REJECTED 로 바꾸고 예약을 해제한다', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');
      const staleBet = {
        id: 101n,
        userId: 1n,
        amount: 500n,
        deadline: new Date('2026-09-03T12:00:05.000Z'), // now + 5s (10s margin 이내)
        status: 'QUEUED',
        // 만료 판정이 논스 조회에 쓴다 (S15P21A503-451). 심지 않았으므로 "안 갔다".
        walletAddress: '0x1111111111111111111111111111111111111111',
        nonce: '7',
      };

      // 1. 만료 대상 조회
      mockBetFindMany
        .mockResolvedValueOnce([staleBet]) // for expireStaleBets
        .mockResolvedValueOnce([]) // for drainClosedEventsBatches
        .mockResolvedValueOnce([]); // for planAndSubmitBatch

      mockBettingEventFindMany.mockResolvedValueOnce([]); // for closeExpiredEvents
      mockTxBatchFindMany.mockResolvedValueOnce([]); // for recoverStaleSubmittedBatches

      mockBetUpdateMany.mockResolvedValue({ count: 1 });

      const result = await service.processBatches(now);

      expect(result.expiredCount).toBe(1);
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: {
          id: 101n,
          status: 'QUEUED',
          batchId: null,
          // 선정 때와 같은 임계를 다시 본다 (S15P21A503-449).
          deadline: { lte: new Date('2026-09-03T12:00:10.000Z') },
        },
        data: {
          status: 'REJECTED',
          failReason: 'DEADLINE_EXPIRED',
        },
      });
      // 증액이 아니라 **해제**다 — 전송된 적이 없으므로 토큰이 나간 적도 없다
      // (S15P21A503-355). 잔액 칸을 Prisma 로 직접 건드리는 경로는 없어야 한다.
      expect(mockExecuteRaw).toHaveBeenCalledTimes(1);
      expect(mockBetUpdate).toHaveBeenCalledWith({
        where: { id: 101n },
        data: { reservedSoft: 0n, reservedHard: 0n },
      });
      expect(mockUserUpdate).not.toHaveBeenCalled();
    });

    /**
     * 만료 거절 알림 적재 (S15P21A503-871).
     *
     * 줄이 실제로 남는지는 `test/relayer.integration-spec.ts` 가 본다. 여기서 보는 것은
     * **`updateMany` 가 실제로 바꾼 건에만 붙었는가** 다. `appendNotification` 은 중복을
     * 스스로 막지 않으므로, 조건부 `updateMany` 의 `count > 0` 이 유일한 방어선이다 —
     * 그리고 *"안 불렀다"* 는 목으로만 증명된다.
     */
    it('만료 거절한 사용자 앞으로 BET_REJECTED 를 남긴다', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');

      mockBetFindMany
        .mockResolvedValueOnce([
          {
            id: 101n,
            userId: 42n,
            amount: 500n,
            deadline: new Date('2026-09-03T12:00:05.000Z'),
            status: 'QUEUED',
            walletAddress: '0x1111111111111111111111111111111111111111',
            nonce: '7',
          },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);
      mockBetUpdateMany.mockResolvedValue({ count: 1 });

      await service.processBatches(now);

      expect(mockNotificationCreateMany).toHaveBeenCalledWith({
        data: [
          {
            userId: 42n,
            type: 'BET_REJECTED',
            targetId: 101n,
            // 🔴 재활용(S15P21A503-315)이 같은 `bets.id` 를 되살리므로, 논스가 빠지면
            // 재거절 알림이 유니크에 걸려 사라진다 (S15P21A503-902).
            dedupeKey: '7',
          },
        ],
        skipDuplicates: true,
      });
    });

    it('🔴 갱신이 0건이면(재활용·중복 처리) 알림을 남기지 않는다', async () => {
      // 재활용(S15P21A503-315)이 같은 행을 `QUEUED` 로 되살리며 `deadline` 을 먼 미래로
      // 덮으면 조건부 `updateMany` 가 `count: 0` 을 돌려준다. 그 건은 거절되지 않았으므로
      // 알림도 없어야 한다 — 남기면 멀쩡한 베팅에 "거절됨" 이 뜬다.
      const now = new Date('2026-09-03T12:00:00.000Z');

      mockBetFindMany
        .mockResolvedValueOnce([
          {
            id: 101n,
            userId: 42n,
            amount: 500n,
            deadline: new Date('2026-09-03T12:00:05.000Z'),
            status: 'QUEUED',
            walletAddress: '0x1111111111111111111111111111111111111111',
            nonce: '7',
          },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);
      mockBetUpdateMany.mockResolvedValue({ count: 0 });

      const result = await service.processBatches(now);

      expect(result.expiredCount).toBe(0);
      expect(mockNotificationCreateMany).not.toHaveBeenCalled();
    });

    it('만료 기준선이 정확히 now + margin 이고 경계를 포함한다', async () => {
      // S15P21A503-370 §4 C3 — 이 값이 Amoy 산정의 기준이라 경계를 못 박는다.
      //
      // 실제 걸러내기는 DB 가 한다(`deadline: { lte: threshold }`). 목으로는 그 비교를
      // 재현할 수 없으므로 **질의가 어떻게 만들어졌는지**를 본다. 여기가 흔들리면
      // 마진을 아무리 정확히 산정해도 적용되는 값이 달라진다.
      //
      // 🔴 `lte` 다 — `deadline === now + margin` 인 건은 **거절되는 쪽**이다.
      const now = new Date('2026-09-03T12:00:00.000Z');

      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([]) // drainClosedEventsBatches
        .mockResolvedValueOnce([]) // recoverStrandedBets (S15P21A503-450)
        .mockResolvedValueOnce([]); // planAndSubmitBatch
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);

      await service.processBatches(now);

      // 이 스펙의 설정은 RELAYER_EXPIRY_MARGIN_SECONDS=10 이다.
      //
      // 🔴 단정을 통째로 하는 것이 의도다 (S15P21A503-449 에서 확장). 조회 모양이
      // 조용히 바뀌면 상한·정렬·투영이 함께 흔들리므로, 임계선만 따로 보지 않는다.
      expect(mockBetFindMany).toHaveBeenNthCalledWith(1, {
        where: {
          status: 'QUEUED',
          batchId: null,
          deadline: { lte: new Date('2026-09-03T12:00:10.000Z') },
        },
        orderBy: { deadline: 'asc' },
        take: 20,
        select: {
          id: true,
          userId: true,
          amount: true,
          walletAddress: true,
          nonce: true,
        },
      });
    });

    // ── 조회 상한 · 투영 · 갱신 가드 (S15P21A503-449) ───────────

    it('🔴 만료 후보 조회가 signature 를 가져오지 않는다 (감사 DB-03)', async () => {
      // 대기열이 쌓였을 때 조건에 맞는 **모든 행의 모든 컬럼**을 메모리에 올리던 것이
      // 문제였고, 그중 가장 큰 것이 서명 TEXT 다.
      const now = new Date('2026-09-03T12:00:00.000Z');

      mockBetFindMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);

      await service.processBatches(now);

      const findManyCalls = mockBetFindMany.mock.calls as unknown[][];
      const select = (findManyCalls[0]?.[0] as { select: Record<string, true> })
        .select;

      expect(select.signature).toBeUndefined();
      expect(select.reservedSoft).toBeUndefined();
      // 🔴 451 의 논스 조회가 쓰는 둘은 반드시 남아 있어야 한다.
      expect(select.walletAddress).toBe(true);
      expect(select.nonce).toBe(true);
    });

    it('🔴 조회와 갱신 사이에 재활용된 건은 만료시키지 않는다 (감사 BAL-04·BET-04)', async () => {
      // 루프 도중 그 행이 REJECTED 를 거쳐 재활용되면 deadline 이 먼 미래로 덮인다.
      // 갱신 가드가 그것을 걸러 `count: 0` 이 되고, 그때는 예약을 놓으면 안 된다 —
      // 놓으면 **갓 접수된 베팅의 예약**을 풀어 버린다.
      const now = new Date('2026-09-03T12:00:00.000Z');

      mockBetFindMany
        .mockResolvedValueOnce([
          {
            id: 101n,
            userId: 1n,
            amount: 500n,
            walletAddress: '0x1111111111111111111111111111111111111111',
            nonce: '9',
          },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);
      // 가드에 걸려 한 행도 안 바뀐다.
      mockBetUpdateMany.mockResolvedValue({ count: 0 });

      const result = await service.processBatches(now);

      expect(result.expiredCount).toBe(0);
      // 예약 해제(raw)도, 행별 예약 0 처리도 일어나면 안 된다.
      expect(mockExecuteRaw).not.toHaveBeenCalled();
      expect(mockBetUpdate).not.toHaveBeenCalled();
    });

    // ── 멤풀 조회 (S15P21A503-451) ─────────────────────────────
    //
    // 감사 RLY-17: 만료가 예약을 놓은 직후 유령 tx 가 deadline 안에 채굴되면
    // 토큰은 나갔는데 hardBalance 는 그대로다. 놓기 전에 체인에 물어서 막는다.

    /** 만료 임박 베팅 하나짜리 틱을 만든다. */
    const stageOneStaleBet = (
      overrides: Partial<{ id: bigint; walletAddress: string; nonce: string }>,
    ): void => {
      mockBetFindMany
        .mockResolvedValueOnce([
          {
            id: 101n,
            userId: 1n,
            amount: 500n,
            deadline: new Date('2026-09-03T12:00:05.000Z'),
            status: 'QUEUED',
            walletAddress: '0x1111111111111111111111111111111111111111',
            nonce: '7',
            ...overrides,
          },
        ])
        .mockResolvedValueOnce([]) // drainClosedEventsBatches
        .mockResolvedValueOnce([]) // recoverStrandedBets (S15P21A503-450)
        .mockResolvedValueOnce([]); // planAndSubmitBatch
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);
      mockBetUpdateMany.mockResolvedValue({ count: 1 });
    };

    it('🔴 논스가 이미 체인에 있으면 만료시키지 않고 예약도 놓지 않는다', async () => {
      // 유령 tx 가 멤풀에 떠 있는 상황. 여기서 예약을 놓으면 그 tx 가 deadline 안에
      // 채굴될 때 hardBalance 가 줄지 않은 채 토큰만 나간다 (감사 RLY-17).
      stageOneStaleBet({});
      fakeChain.markUsed('0x1111111111111111111111111111111111111111', '7');

      const result = await service.processBatches(
        new Date('2026-09-03T12:00:00.000Z'),
      );

      expect(result.expiredCount).toBe(0);
      expect(result.pendingOnChainCount).toBe(1);
      // 상태 전이도, 예약 해제도 일어나지 않아야 한다. 그 건은 QUEUED 로 남아
      // 인덱서가 BetPlaced / BetRejected 로 끝내 준다.
      expect(mockBetUpdateMany).not.toHaveBeenCalled();
      expect(mockExecuteRaw).not.toHaveBeenCalled();
      expect(mockBetUpdate).not.toHaveBeenCalled();
    });

    it('🔴 만료 판정은 pending 시점으로, 인덱서가 감시하는 주소에 묻는다', async () => {
      // `latest` 로 물으면 멤풀 tx 를 못 봐서 "안 갔다" 가 되고, 감시 대상이 아닌
      // 컨트랙트에 물으면 영원히 오지 않을 로그를 기다리게 된다.
      stageOneStaleBet({});

      await service.processBatches(new Date('2026-09-03T12:00:00.000Z'));

      expect(fakeChain.calls).toEqual([
        {
          marketAddress: MARKET,
          account: '0x1111111111111111111111111111111111111111',
          nonce: '7',
          blockTag: 'pending',
        },
      ]);
    });

    it('🔴 논스 조회가 실패하면 만료시키지 않는다', async () => {
      // 판별하지 못한 건을 만료시키면 안 된다 — 인출 복구와 같은 판단.
      stageOneStaleBet({});
      fakeChain.markFailing('7');

      const result = await service.processBatches(
        new Date('2026-09-03T12:00:00.000Z'),
      );

      expect(result.expiredCount).toBe(0);
      // 보류가 아니라 **판별 실패**다. 두 숫자를 섞으면 경보 근거가 흐려진다.
      expect(result.pendingOnChainCount).toBe(0);
      expect(mockExecuteRaw).not.toHaveBeenCalled();
    });

    it('한 건의 조회 실패가 나머지 후보를 막지 않는다', async () => {
      mockBetFindMany
        .mockResolvedValueOnce([
          {
            id: 101n,
            userId: 1n,
            amount: 500n,
            deadline: new Date('2026-09-03T12:00:05.000Z'),
            status: 'QUEUED',
            walletAddress: '0x1111111111111111111111111111111111111111',
            nonce: '7', // 조회가 던진다
          },
          {
            id: 102n,
            userId: 2n,
            amount: 300n,
            deadline: new Date('2026-09-03T12:00:05.000Z'),
            status: 'QUEUED',
            walletAddress: '0x2222222222222222222222222222222222222222',
            nonce: '8', // 정상 — 안 갔으므로 만료된다
          },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);
      mockBetUpdateMany.mockResolvedValue({ count: 1 });
      fakeChain.markFailing('7');

      const result = await service.processBatches(
        new Date('2026-09-03T12:00:00.000Z'),
      );

      expect(result.expiredCount).toBe(1);
      expect(mockBetUpdateMany).toHaveBeenCalledTimes(1);
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: {
          id: 102n,
          status: 'QUEUED',
          batchId: null,
          deadline: { lte: new Date('2026-09-03T12:00:10.000Z') },
        },
        data: { status: 'REJECTED', failReason: 'DEADLINE_EXPIRED' },
      });
    });

    it('🔴 보류된 건이 다시 편성되지 않도록 두 편성 조회가 만료 임박 건을 제외한다', async () => {
      // 451 이전에는 만료 처리가 틱 1번에서 전부 치워 이 조건이 필요 없었다.
      // 이제는 보류된 건이 QUEUED 로 남으므로, 빠지면 **이미 소비된 논스를 재전송**한다.
      const now = new Date('2026-09-03T12:00:00.000Z');
      const expiryThreshold = new Date('2026-09-03T12:00:10.000Z');

      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([]) // drainClosedEventsBatches
        .mockResolvedValueOnce([]) // recoverStrandedBets (S15P21A503-450)
        .mockResolvedValueOnce([]); // planAndSubmitBatch
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);

      await service.processBatches(now);

      // 0번 만료 조회 · 1번 드레인 · 2번 회수(S15P21A503-450) · 3번 편성.
      const findManyCalls = mockBetFindMany.mock.calls as unknown[][];
      const whereOf = (nth: number): { deadline?: unknown } =>
        (findManyCalls[nth]?.[0] as { where: { deadline?: unknown } }).where;

      expect(whereOf(1).deadline).toEqual({ gt: expiryThreshold });
      expect(whereOf(3).deadline).toEqual({ gt: expiryThreshold });
      // 회수 조회는 `deadline` 을 보지 않는다 — 만료 판정이 아니라 편성 해제다.
      expect(whereOf(2).deadline).toBeUndefined();
    });
  });

  // ── 편성된 채 멈춘 베팅 회수 (S15P21A503-450, 감사 RLY-16) ──────
  //
  // `batchId ≠ null` 인 QUEUED 베팅을 걷어 가는 경로가 없어 예약이 영구 동결됐다.
  // 판정은 체인 하나로 한다 — 안 닿았으면 편성만 풀고, 닿았으면 아무것도 되돌리지 않는다.
  describe('편성된 채 멈춘 베팅 회수 (recoverStrandedBets)', () => {
    const NOW = new Date('2026-09-03T12:00:00.000Z');
    const WALLET_A = '0x1111111111111111111111111111111111111111';
    const WALLET_B = '0x2222222222222222222222222222222222222222';

    /** 회수 후보만 있는 틱을 만든다. 회수는 `bet.findMany` 3번째 호출이다. */
    const stageStranded = (
      bets: Array<Record<string, unknown>>,
      remainingQueued = 0,
    ): void => {
      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([]) // drainClosedEventsBatches
        .mockResolvedValueOnce(bets) // recoverStrandedBets
        .mockResolvedValueOnce([]); // planAndSubmitBatch
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);
      mockBetCount.mockResolvedValue(remainingQueued);
    };

    const strandedBet = (
      overrides: Record<string, unknown> = {},
    ): Record<string, unknown> => ({
      id: 501n,
      userId: 1n,
      amount: 700n,
      batchId: 90n,
      walletAddress: WALLET_A,
      nonce: '5001',
      ...overrides,
    });

    it('🔴 체인에 닿지 않은 건은 편성만 풀고 예약은 놓지 않는다', async () => {
      // 논스를 심지 않았으므로 `isNonceUsed` 는 false — 그 서명은 나간 적이 없다.
      stageStranded([strandedBet()]);
      mockBetUpdateMany.mockResolvedValue({ count: 1 });

      const result = await service.processBatches(NOW);

      expect(result.strandedUnboundCount).toBe(1);
      expect(result.strandedManualReviewCount).toBe(0);
      // 🔴 `where` 에 `batchId` 가 들어간다 — 그 사이 다른 배치에 실렸으면 풀면 안 된다.
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: { id: 501n, status: 'QUEUED', batchId: 90n },
        data: { batchId: null },
      });
      // 예약은 그대로다. 만료는 다음 틱의 `expireStaleBets` 가 판정한다.
      expect(mockExecuteRaw).not.toHaveBeenCalled();
      expect(mockBetUpdate).not.toHaveBeenCalled();
    });

    it('🔴 체인에 닿은 건은 아무것도 되돌리지 않고 표식만 붙인다', async () => {
      // 논스 소비는 "성사됐다" 가 아니라 "닿았다" 다. 성사됐으면 토큰이 이미 움직였으므로
      // 예약을 놓는 순간 불변식 I7 이 깨진다 (감사 RLY-17).
      stageStranded([strandedBet()], 1);
      fakeChain.markUsed(WALLET_A, '5001');
      mockBetUpdateMany.mockResolvedValue({ count: 1 });

      const result = await service.processBatches(NOW);

      expect(result.strandedUnboundCount).toBe(0);
      expect(result.strandedManualReviewCount).toBe(1);
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: {
          id: 501n,
          status: 'QUEUED',
          batchId: 90n,
          failReason: null,
        },
        data: { failReason: 'STRANDED_MANUAL_REVIEW:batch=90' },
      });
      // 편성도 예약도 그대로다.
      expect(mockExecuteRaw).not.toHaveBeenCalled();
      expect(mockTxBatchUpdateMany).not.toHaveBeenCalled();
    });

    it('🔴 회수 조회가 표식 붙은 건과 방금 편성된 건을 제외한다', async () => {
      stageStranded([]);

      await service.processBatches(NOW);

      const calls = mockBetFindMany.mock.calls as unknown[][];
      const args = calls[2]?.[0] as {
        where: Record<string, unknown>;
        orderBy: unknown;
        take: unknown;
        select: Record<string, unknown>;
      };

      expect(args.where).toEqual({
        status: 'QUEUED',
        batchId: { not: null },
        // 인덱서에게 10분을 준다.
        batch: { submittedAt: { lte: new Date('2026-09-03T11:50:00.000Z') } },
        // 사람에게 넘긴 건은 다시 보지 않는다 — 이것이 스캔을 유계로 만든다.
        failReason: null,
      });
      expect(args.orderBy).toEqual({ id: 'asc' });
      expect(args.take).toBe(20);
      // 449 와 같은 이유로 서명 TEXT 는 안 가져온다.
      expect(args.select.signature).toBeUndefined();
      expect(args.select.nonce).toBe(true);
      expect(args.select.walletAddress).toBe(true);
    });

    it('🔴 논스 조회가 실패하면 아무것도 하지 않는다', async () => {
      stageStranded([strandedBet()]);
      fakeChain.markFailing('5001');

      const result = await service.processBatches(NOW);

      expect(result.strandedUnboundCount).toBe(0);
      expect(result.strandedManualReviewCount).toBe(0);
      expect(mockBetUpdateMany).not.toHaveBeenCalled();
    });

    it('한 건의 조회 실패가 나머지 후보를 막지 않는다', async () => {
      stageStranded([
        strandedBet({ id: 501n, nonce: '5001' }), // 조회가 던진다
        strandedBet({ id: 502n, walletAddress: WALLET_B, nonce: '5002' }),
      ]);
      fakeChain.markFailing('5001');
      mockBetUpdateMany.mockResolvedValue({ count: 1 });

      const result = await service.processBatches(NOW);

      expect(result.strandedUnboundCount).toBe(1);
      expect(mockBetUpdateMany).toHaveBeenCalledTimes(1);
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: { id: 502n, status: 'QUEUED', batchId: 90n },
        data: { batchId: null },
      });
    });

    it('🔴 편성이 전부 풀린 보류 배치를 종결시킨다', async () => {
      // 477 이 "갔는지 판별하려면 논스를 물어야 하는데" 라며 미룬 판단이다 — 이제 물었다.
      stageStranded([strandedBet()], 0);
      mockBetUpdateMany.mockResolvedValue({ count: 1 });
      mockTxBatchUpdateMany.mockResolvedValue({ count: 1 });

      await service.processBatches(NOW);

      // 🔴 남은 QUEUED 건수를 **DB 에 다시 묻는다** — 후보 조회에 상한이 있어 한 배치가
      // 두 틱에 나뉠 수 있다.
      expect(mockBetCount).toHaveBeenCalledWith({
        where: { batchId: 90n, status: 'QUEUED' },
      });
      // `txHash: null` 인 배치만 종결시킨다. 해시가 있으면 영수증 판정이 그쪽 몫이다.
      expect(mockTxBatchUpdateMany).toHaveBeenCalledWith({
        where: { id: 90n, status: 'SUBMITTED', txHash: null },
        data: { status: 'FAILED', failReason: 'HELD_BATCH_NEVER_SENT' },
      });
    });

    it('🔴 조회 뒤에 표식이 붙었으면 갱신 가드에 걸려 회수되지 않는다 (S15P21A503-510)', async () => {
      // 후보 조회는 `failReason: null` 로 걸러내지만, 조회와 갱신 사이에 재조직
      // (S15P21A503-431)이 `REORG_MANUAL_REVIEW:` 를 쓸 수 있다. 그 줄은 *"잔액과 상태를
      // 한 칸도 건드리지 않고 표식만 남긴다"* 는 사람 몫이라 편성을 풀면 안 된다.
      //
      // ⚠️ `QUEUED` 행에 표식이 없다고 가정할 수 없다 — 온체인 거절로 좌표가 찍힌 행이
      // 재활용되면 좌표를 그대로 든 `QUEUED` 행이 되고, 그 블록이 리오그되면 431 이
      // 좌표로 찾아 표식을 쓴다.
      stageStranded([strandedBet()]);
      // 갱신 `where` 의 `failReason: null` 가드에 걸린 것을 흉내 낸다.
      mockBetUpdateMany.mockResolvedValue({ count: 0 });

      const result = await service.processBatches(NOW);

      expect(result.strandedUnboundCount).toBe(0);
      expect(result.strandedManualReviewCount).toBe(0);
      // 편성 해제를 시도하긴 했지만 한 행도 안 바뀌었다.
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: { id: 501n, status: 'QUEUED', batchId: 90n },
        data: { batchId: null },
      });
      // 🔴 그래서 배치 종결 판단으로도 넘어가지 않는다.
      expect(mockBetCount).not.toHaveBeenCalled();
      expect(mockTxBatchUpdateMany).not.toHaveBeenCalled();
    });

    it('🔴 남은 QUEUED 건이 있으면 배치를 종결시키지 않는다', async () => {
      // 사람에게 넘긴 건도 QUEUED 로 남아 여기 잡힌다 —
      // **한 건이라도 닿았으면 종결되지 않는다.**
      stageStranded([strandedBet()], 1);
      mockBetUpdateMany.mockResolvedValue({ count: 1 });

      await service.processBatches(NOW);

      expect(mockTxBatchUpdateMany).not.toHaveBeenCalled();
    });
  });

  describe('화면 마감 전이 (closeExpiredEvents)', () => {
    it('closesAt <= now + 15s 인 OPEN 이벤트를 CLOSED 로 전이한다', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');
      const openEvent = {
        id: 1n,
        chainEventId: '1',
        title: '삼성 vs KIA',
      };

      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([]) // drainClosedEventsBatches
        .mockResolvedValueOnce([]) // recoverStrandedBets (S15P21A503-450)
        .mockResolvedValueOnce([]); // planAndSubmitBatch

      mockBettingEventFindMany.mockResolvedValueOnce([openEvent]);
      mockBettingEventUpdateMany.mockResolvedValueOnce({ count: 1 });
      mockTxBatchFindMany.mockResolvedValueOnce([]); // recoverStaleSubmittedBatches

      const result = await service.processBatches(now);

      expect(result.closedEventCount).toBe(1);
      expect(mockBettingEventUpdateMany).toHaveBeenCalledWith({
        where: {
          id: { in: [1n] },
          status: 'OPEN',
        },
        data: {
          status: 'CLOSED',
        },
      });
    });
  });

  describe('마감 잔여 건 강제 제출 (drainClosedEventsBatches)', () => {
    it('마감된 이벤트(CLOSED)의 대기 건은 조건(시간/건수)을 무시하고 즉시 강제 제출된다', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');
      const singleBet = {
        id: 1n,
        walletAddress: '0x1111111111111111111111111111111111111111',
        optionIndex: 0,
        amount: 100n,
        nonce: '1',
        deadline: new Date('2026-09-03T12:05:00.000Z'),
        signature: '0x1234',
        createdAt: now, // 대기시간 0초
        event: {
          chainEventId: '1',
          status: 'CLOSED',
        },
      };

      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([singleBet]) // drainClosedEventsBatches 1차
        .mockResolvedValueOnce([]) // drainClosedEventsBatches 2차 (빈 큐)
        .mockResolvedValueOnce([]) // recoverStrandedBets (S15P21A503-450)
        .mockResolvedValueOnce([]); // planAndSubmitBatch (OPEN 이벤트)

      mockBettingEventFindMany.mockResolvedValueOnce([]); // closeExpiredEvents
      mockTxBatchFindMany.mockResolvedValueOnce([]); // recoverStaleSubmittedBatches
      mockTxBatchCreate.mockResolvedValueOnce({ id: 50n, status: 'BUILDING' });
      mockBetUpdateMany.mockResolvedValueOnce({ count: 1 });
      mockTxBatchUpdate.mockResolvedValueOnce({ id: 50n, status: 'SUBMITTED' });

      const result = await service.processBatches(now);

      expect(result.forcedBatchCount).toBe(1);
      expect(result.forcedItemCount).toBe(1);
      expect(mockTxBatchCreate).toHaveBeenCalledWith({
        data: {
          status: 'BUILDING',
          chainId: 31337,
          itemCount: 1,
        },
      });
      expect(mockTxBatchUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 50n },
        }),
      );
    });

    it('마감된 이벤트의 대기 건이 batchSize(2건)를 초과하면(3건), 2건 / 1건으로 연속 2개 배치가 전송된다', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');
      const bet1 = {
        id: 1n,
        walletAddress: '0x1111111111111111111111111111111111111111',
        optionIndex: 0,
        amount: 100n,
        nonce: '1',
        deadline: new Date('2026-09-03T12:05:00.000Z'),
        signature: '0x11',
        createdAt: now,
        event: { chainEventId: '1' },
      };
      const bet2 = { ...bet1, id: 2n, nonce: '2' };
      const bet3 = { ...bet1, id: 3n, nonce: '3' };

      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([bet1, bet2]) // drain 1차 (2건)
        .mockResolvedValueOnce([bet3]) // drain 2차 (1건)
        .mockResolvedValueOnce([]) // drain 3차 (0건)
        .mockResolvedValueOnce([]) // recoverStrandedBets (S15P21A503-450)
        .mockResolvedValueOnce([]); // planAndSubmitBatch

      mockBettingEventFindMany.mockResolvedValueOnce([]); // closeExpiredEvents
      mockTxBatchFindMany.mockResolvedValueOnce([]); // recoverStaleSubmittedBatches

      mockTxBatchCreate
        .mockResolvedValueOnce({ id: 51n, status: 'BUILDING' })
        .mockResolvedValueOnce({ id: 52n, status: 'BUILDING' });

      mockBetUpdateMany
        .mockResolvedValueOnce({ count: 2 })
        .mockResolvedValueOnce({ count: 1 });

      mockTxBatchUpdate
        .mockResolvedValueOnce({ id: 51n, status: 'SUBMITTED' })
        .mockResolvedValueOnce({ id: 52n, status: 'SUBMITTED' });

      const result = await service.processBatches(now);

      expect(result.forcedBatchCount).toBe(2);
      expect(result.forcedItemCount).toBe(3);
      expect(mockTxBatchCreate).toHaveBeenCalledTimes(2);
    });

    it('🔴 강제 제출이 릴레이어 오류가 아닌 예외로 실패하면 보류한다', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');
      const singleBet = {
        id: 1n,
        walletAddress: '0x1111111111111111111111111111111111111111',
        optionIndex: 0,
        amount: 100n,
        nonce: '1',
        deadline: new Date('2026-09-03T12:05:00.000Z'),
        signature: '0x1234',
        createdAt: now,
        event: { chainEventId: '1' },
      };

      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([singleBet]); // drain 1차

      mockBettingEventFindMany.mockResolvedValueOnce([]); // closeExpiredEvents
      mockTxBatchCreate.mockResolvedValueOnce({ id: 53n, status: 'BUILDING' });
      mockBetUpdateMany.mockResolvedValue({ count: 1 });

      // 체인 전송 실패 모의
      jest
        .spyOn(mockTxAdapter, 'placeBetBatch')
        .mockRejectedValueOnce(new Error('RPC_TIMEOUT'));

      const result = await service.processBatches(now);

      expect(result.forcedBatchCount).toBe(0);
      expect(result.failedBatchId).toBe(53n);

      // 🔴 `new Error('RPC_TIMEOUT')` 은 RelayerTxError 가 아니다 — 어디서 터졌는지
      // 모르므로 되돌리지 않는다 (S15P21A503-477). 예전에는 이것도 FAILED + 편성 해제였다.
      // `mock.calls` 는 any[][] 라 먼저 좁힌다 — any 를 단정으로 끌고 가지 않는다.
      const calls = mockTxBatchUpdate.mock.calls as unknown[][];
      const updateArg = (calls.at(-1)?.[0] ?? {}) as {
        where?: { id?: bigint };
        data?: Record<string, unknown>;
      };
      expect(updateArg.where).toEqual({ id: 53n });
      expect(updateArg.data).toMatchObject({
        status: 'SUBMITTED',
        txHash: null,
        failReason: 'RPC_TIMEOUT',
      });

      // 편성이 풀리지 않았다 — 이것이 재전송을 막는 지점이다.
      expect(mockBetUpdateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { batchId: null } }),
      );
    });

    /**
     * 🔴 **이 조건은 가스 최적화가 아니라 불변식 I4 의 방어선이다** (S15P21A503-520).
     *
     * `consumeReservation('BET')` 은 `users.softReserved` 를 정산하지 않은 채
     * `bets.reservedSoft` 를 0 으로 덮는다(444). 그러므로 `reservedSoft > 0` 인 베팅이
     * 체인에 올라 `BetPlaced` 가 오면 **I4 가 영구히 깨진다.** 그 일이 일어나지 않는
     * 이유가 아래 사슬이고, **사람이 지울 수 있는 고리는 첫 줄 하나뿐**이다.
     *
     * ```text
     * reservedSoft > 0 인 베팅
     *    └─ 릴레이어가 배치에 싣지 않는다        ← 이 조건 (여기서 잠근다)
     *         └─ 체인에 베팅을 넣는 함수는 placeBetBatch 하나뿐
     *              └─ 그 함수는 릴레이어만 부를 수 있다   ← PredictionMarket.sol:700
     *                   └─ 따라서 BetPlaced 가 오지 않는다
     * ```
     *
     * 444 를 처리하기 전에 이 조건을 넓히면 결함이 곧바로 도달 가능해진다.
     */
    it('🔴 마감 이벤트 드레인은 Soft 에 걸친 베팅을 후보에서 뺀다 (S15P21A503-520)', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');

      mockBetFindMany
        .mockResolvedValueOnce([]) // 1. expireStaleBets
        .mockResolvedValueOnce([]) // 2. drainClosedEventsBatches
        .mockResolvedValueOnce([]) // 3. recoverStrandedBets
        .mockResolvedValueOnce([]); // 4. planAndSubmitBatch
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);

      await service.processBatches(now);

      // 🔴 단정을 통째로 한다 (449 가 세운 방식). 조회 모양이 조용히 바뀌면 필터·마감
      // 임계선·이벤트 상태가 함께 흔들리므로, `reservedSoft` 한 줄만 뽑아 보지 않는다.
      //
      // 2 는 `processBatches` 안의 **두 번째** `bet.findMany` 다 — 단계가 추가돼 번호가
      // 밀리면 여기서 실패한다. 그때는 위 목 체인의 주석을 보고 번호를 다시 맞춘다.
      expect(mockBetFindMany).toHaveBeenNthCalledWith(2, {
        where: {
          status: 'QUEUED',
          batchId: null,
          reservedSoft: 0,
          deadline: { gt: new Date('2026-09-03T12:00:10.000Z') },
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
        take: 2,
      });
    });
  });

  /**
   * 배치 전송 실패의 갈림 (S15P21A503-477 · 감사 RLY-02).
   *
   * 편성 해제는 **같은 서명이 새 트랜잭션으로 다시 나간다**는 뜻이다. 첫 전송이 실제로
   * 채굴됐다면 인덱서가 같은 논스에 `BetPlaced` 와 `BetRejected` 를 둘 다 받고,
   * 확정된 베팅이 거절로 뒤집히면서 예약만 풀린다 — 토큰은 이미 움직인 뒤다.
   *
   * 그래서 **"체인에 닿지 않았음이 확실한" 둘만** 편성을 해제한다.
   */
  describe('전송 실패 종류에 따른 갈림 (S15P21A503-477)', () => {
    /** 한 건짜리 배치를 편성했다가 주어진 오류로 실패시킨다. */
    async function submitAndFail(cause: unknown) {
      const now = new Date('2026-09-03T12:00:00.000Z');
      const bet = {
        id: 1n,
        walletAddress: '0x1111111111111111111111111111111111111111',
        optionIndex: 0,
        amount: 100n,
        nonce: '1',
        deadline: new Date('2026-09-03T12:05:00.000Z'),
        signature: '0x1234',
        createdAt: now,
        event: { chainEventId: '1' },
      };

      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([bet]); // drain 1차
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchCreate.mockResolvedValueOnce({ id: 90n, status: 'BUILDING' });
      mockBetUpdateMany.mockResolvedValue({ count: 1 });
      jest.spyOn(mockTxAdapter, 'placeBetBatch').mockRejectedValueOnce(cause);

      await service.processBatches(now);
    }

    /** `mock.calls` 는 any 라 직접 읽지 않는다 — 좁혀서 꺼낸다. */
    type UpdateArg = { data?: Record<string, unknown> };
    const argsOf = (m: { mock: { calls: unknown[][] } }): UpdateArg[] =>
      m.mock.calls.map((c) => (c[0] ?? {}) as UpdateArg);

    /** 배치 갱신에 담긴 data. */
    const batchUpdateData = (): Record<string, unknown> =>
      argsOf(mockTxBatchUpdate).at(-1)?.data ?? {};

    /** 편성을 풀었는가 (`batchId: null` 갱신이 있었는가). */
    const unbound = (): boolean =>
      argsOf(mockBetUpdateMany).some((a) => a.data?.batchId === null);

    it.each<RelayerTxFailure>(['REVERTED', 'INSUFFICIENT_GAS_FUNDS'])(
      '%s — 체인에 안 갔음이 확실하므로 편성을 해제한다',
      async (failure) => {
        await submitAndFail(new RelayerTxError(failure, '확정 실패'));

        expect(batchUpdateData()).toMatchObject({ status: 'FAILED' });
        expect(unbound()).toBe(true);
      },
    );

    it.each<RelayerTxFailure>([
      'UNKNOWN',
      'CHAIN_UNREACHABLE',
      'NONCE_CONFLICT',
    ])('🔴 %s — 갔는지 모르므로 편성을 유지한다', async (failure) => {
      await submitAndFail(new RelayerTxError(failure, '결과 불명'));

      expect(batchUpdateData()).toMatchObject({
        status: 'SUBMITTED',
        txHash: null,
      });
      expect(unbound()).toBe(false);
    });

    it('🔴 보류된 배치는 다음 틱에 재전송되지 않는다', async () => {
      // "되돌리지 않는다" 는 상태가 아니라 **재전송이 없다**는 결과로 확인한다.
      const send = jest.spyOn(mockTxAdapter, 'placeBetBatch');
      await submitAndFail(new RelayerTxError('UNKNOWN', '결과 불명'));

      const afterFirst = send.mock.calls.length;

      // 두 번째 틱 — 편성이 풀리지 않았으므로 대기열 조회에 잡히지 않는다.
      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([]) // drain
        .mockResolvedValueOnce([]) // recoverStrandedBets (S15P21A503-450)
        .mockResolvedValueOnce([]); // planAndSubmitBatch
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);

      await service.processBatches(new Date('2026-09-03T12:00:10.000Z'));

      expect(send.mock.calls).toHaveLength(afterFirst);
    });
  });

  describe('일반 배치 편성 (planAndSubmitBatch)', () => {
    it('OPEN 이벤트의 대기 건수가 1건이고 2초만 경과한 경우 배치가 편성되지 않고 대기한다', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');
      const singleBet = {
        id: 1n,
        createdAt: new Date('2026-09-03T11:59:58.000Z'), // 2초 경과 (maxWait 5초 미만)
        event: { chainEventId: '1', status: 'OPEN' },
      };

      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([]) // drainClosedEventsBatches
        .mockResolvedValueOnce([]) // recoverStrandedBets (S15P21A503-450)
        .mockResolvedValueOnce([singleBet]); // planAndSubmitBatch

      mockBettingEventFindMany.mockResolvedValueOnce([]); // closeExpiredEvents
      mockTxBatchFindMany.mockResolvedValueOnce([]); // recoverStaleSubmittedBatches

      const result = await service.processBatches(now);

      expect(result.submittedBatchId).toBeNull();
      expect(result.submittedItemCount).toBe(0);
      expect(mockTxBatchCreate).not.toHaveBeenCalled();
    });

    it('OPEN 이벤트의 대기 건수가 batchSize(2건)에 도달하면 즉시 배치를 생성하여 전송한다', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');
      const bets = [
        {
          id: 1n,
          walletAddress: '0x1111111111111111111111111111111111111111',
          optionIndex: 0,
          amount: 100n,
          nonce: '1',
          deadline: new Date('2026-09-03T12:05:00.000Z'),
          signature: '0x11',
          createdAt: now,
          event: { chainEventId: '1' },
        },
        {
          id: 2n,
          walletAddress: '0x2222222222222222222222222222222222222222',
          optionIndex: 1,
          amount: 200n,
          nonce: '2',
          deadline: new Date('2026-09-03T12:05:00.000Z'),
          signature: '0x22',
          createdAt: now,
          event: { chainEventId: '1' },
        },
      ];

      mockBetFindMany
        .mockResolvedValueOnce([]) // expireStaleBets
        .mockResolvedValueOnce([]) // drainClosedEventsBatches
        .mockResolvedValueOnce([]) // recoverStrandedBets (S15P21A503-450)
        .mockResolvedValueOnce(bets); // planAndSubmitBatch

      mockBettingEventFindMany.mockResolvedValueOnce([]); // closeExpiredEvents
      mockTxBatchFindMany.mockResolvedValueOnce([]); // recoverStaleSubmittedBatches
      mockTxBatchCreate.mockResolvedValueOnce({ id: 10n, status: 'BUILDING' });
      mockBetUpdateMany.mockResolvedValueOnce({ count: 2 });
      mockTxBatchUpdate.mockResolvedValueOnce({ id: 10n, status: 'SUBMITTED' });

      const result = await service.processBatches(now);

      expect(result.submittedBatchId).toBe(10n);
      expect(result.submittedItemCount).toBe(2);
    });

    /**
     * 🔴 **이 조건은 가스 최적화가 아니라 불변식 I4 의 방어선이다** (S15P21A503-520).
     *
     * 프로덕션 주석(`relayer.service.ts`)은 이 줄을 *"거절될 것이 뻔한 항목에 가스를 쓰지
     * 않으려는 최적화"* 로 설명한다. 그 설명은 맞지만 **절반이다.** 나머지 절반은
     * `ledger.ts:268-270` 에 있다 — 회수 대상(`reservedSoft > 0`)과 릴레이어가 집는 집합이
     * 겹치지 않는다는 보장이 이 한 줄에서 나온다.
     *
     * 최적화로만 읽으면 *"조금 넓혀도 괜찮겠다"* 는 판단이 나오는데, 그 순간 444 의
     * I4 붕괴가 도달 가능해진다. **주석은 CI 에서 실패하지 않으므로 여기서 잠근다.**
     */
    it('🔴 정상 편성은 Soft 에 걸친 베팅을 후보에서 뺀다 (S15P21A503-520)', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');

      mockBetFindMany
        .mockResolvedValueOnce([]) // 1. expireStaleBets
        .mockResolvedValueOnce([]) // 2. drainClosedEventsBatches
        .mockResolvedValueOnce([]) // 3. recoverStrandedBets
        .mockResolvedValueOnce([]); // 4. planAndSubmitBatch
      mockBettingEventFindMany.mockResolvedValueOnce([]);
      mockTxBatchFindMany.mockResolvedValueOnce([]);

      await service.processBatches(now);

      // 4 는 `processBatches` 안의 **네 번째** `bet.findMany` 다 — 번호 근거는 위 목 체인.
      expect(mockBetFindMany).toHaveBeenNthCalledWith(4, {
        where: {
          status: 'QUEUED',
          batchId: null,
          reservedSoft: 0,
          deadline: { gt: new Date('2026-09-03T12:00:10.000Z') },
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
        take: 2,
      });
    });
  });
});
