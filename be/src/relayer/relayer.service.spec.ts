import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import type { PrismaService } from '../common/prisma/prisma.service';
import { MockRelayerTxAdapter } from '../clients/chain/adapters/mock-relayer-tx.adapter';
import { RelayerService } from './relayer.service';

interface FakePrisma {
  bet: {
    findMany: jest.Mock;
    updateMany: jest.Mock;
  };
  bettingEvent: {
    findMany: jest.Mock;
    updateMany: jest.Mock;
  };
  user: {
    update: jest.Mock;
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

  const mockBetFindMany = jest.fn();
  const mockBetUpdateMany = jest.fn();
  const mockBettingEventFindMany = jest.fn();
  const mockBettingEventUpdateMany = jest.fn();
  const mockUserUpdate = jest.fn();
  const mockTxBatchCreate = jest.fn();
  const mockTxBatchUpdate = jest.fn();
  const mockTxBatchFindMany = jest.fn();
  const mockTxBatchUpdateMany = jest.fn();

  beforeEach(() => {
    mockTxAdapter = new MockRelayerTxAdapter(31337);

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
      },
      bettingEvent: {
        findMany: mockBettingEventFindMany,
        updateMany: mockBettingEventUpdateMany,
      },
      user: {
        update: mockUserUpdate,
      },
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
    mockTxBatchCreate
      .mockReset()
      .mockResolvedValue({ id: 1n, status: 'BUILDING' });
    mockTxBatchUpdate
      .mockReset()
      .mockResolvedValue({ id: 1n, status: 'SUBMITTED' });
    mockTxBatchFindMany.mockReset().mockResolvedValue([]);
    mockTxBatchUpdateMany.mockReset().mockResolvedValue({ count: 0 });

    service = new RelayerService(
      fakePrisma as unknown as PrismaService,
      mockTxAdapter,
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

    it('영수증 status가 1(정상 채굴)인 경우 배치를 실패 처리하지 않고 유지한다', async () => {
      const now = new Date('2026-09-03T12:05:00.000Z');
      const txHash = '0x' + 'cc'.repeat(32);
      const staleBatch = { id: 72n, txHash };

      mockTxBatchFindMany.mockResolvedValueOnce([staleBatch]);
      mockTxAdapter.setReceipt(txHash, { blockNumber: 201n, status: 1 });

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

    it('txHash가 없는 비정상 SUBMITTED 배치는 즉시 FAILED(MISSING_TX_HASH)로 복구한다', async () => {
      const now = new Date('2026-09-03T12:05:00.000Z');
      const staleBatch = { id: 74n, txHash: null };

      mockTxBatchFindMany.mockResolvedValueOnce([staleBatch]);

      const count = await service.recoverStaleSubmittedBatches(now, 180_000);

      expect(count).toBe(1);
      expect(mockTxBatchUpdate).toHaveBeenCalledWith({
        where: { id: 74n },
        data: {
          status: 'FAILED',
          failReason: 'MISSING_TX_HASH',
        },
      });
    });
  });

  describe('만료 처리 (expireStaleBets)', () => {
    it('deadline 이 now + 10s 이하인 대기 건을 REJECTED 로 바꾸고 포인트를 복구한다', async () => {
      const now = new Date('2026-09-03T12:00:00.000Z');
      const staleBet = {
        id: 101n,
        userId: 1n,
        amount: 500n,
        deadline: new Date('2026-09-03T12:00:05.000Z'), // now + 5s (10s margin 이내)
        status: 'QUEUED',
      };

      // 1. 만료 대상 조회
      mockBetFindMany
        .mockResolvedValueOnce([staleBet]) // for expireStaleBets
        .mockResolvedValueOnce([]) // for drainClosedEventsBatches
        .mockResolvedValueOnce([]); // for planAndSubmitBatch

      mockBettingEventFindMany.mockResolvedValueOnce([]); // for closeExpiredEvents
      mockTxBatchFindMany.mockResolvedValueOnce([]); // for recoverStaleSubmittedBatches

      mockBetUpdateMany.mockResolvedValue({ count: 1 });
      mockUserUpdate.mockResolvedValue({ id: 1n, pointBalance: 500n });

      const result = await service.processBatches(now);

      expect(result.expiredCount).toBe(1);
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: {
          id: 101n,
          status: 'QUEUED',
          batchId: null,
        },
        data: {
          status: 'REJECTED',
          failReason: 'DEADLINE_EXPIRED',
        },
      });
      expect(mockUserUpdate).toHaveBeenCalledWith({
        where: { id: 1n },
        data: {
          pointBalance: { increment: 500n },
        },
      });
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

    it('강제 제출 전송 실패 시 TxBatch는 FAILED로 기록되고 베팅 batchId는 NULL로 롤백된다', async () => {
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
      expect(mockTxBatchUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 53n },
          data: {
            status: 'FAILED',
            failReason: 'RPC_TIMEOUT',
          },
        }),
      );
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: {
          batchId: 53n,
          status: 'QUEUED',
        },
        data: {
          batchId: null,
        },
      });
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
  });
});
