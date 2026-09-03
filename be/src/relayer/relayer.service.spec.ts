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
      },
      $transaction: async <T>(
        callback: (tx: FakePrisma) => Promise<T>,
      ): Promise<T> => {
        return callback(fakePrisma);
      },
    };

    mockBetFindMany.mockReset();
    mockBetUpdateMany.mockReset();
    mockBettingEventFindMany.mockReset();
    mockBettingEventUpdateMany.mockReset();
    mockUserUpdate.mockReset();
    mockTxBatchCreate.mockReset();
    mockTxBatchUpdate.mockReset();

    service = new RelayerService(
      fakePrisma as unknown as PrismaService,
      mockTxAdapter,
      mockConfig,
    );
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
      mockTxBatchCreate.mockResolvedValueOnce({ id: 10n, status: 'BUILDING' });
      mockBetUpdateMany.mockResolvedValueOnce({ count: 2 });
      mockTxBatchUpdate.mockResolvedValueOnce({ id: 10n, status: 'SUBMITTED' });

      const result = await service.processBatches(now);

      expect(result.submittedBatchId).toBe(10n);
      expect(result.submittedItemCount).toBe(2);
    });
  });
});
