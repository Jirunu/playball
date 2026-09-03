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
        .mockResolvedValueOnce([]); // for planAndSubmitBatch

      mockBetUpdateMany.mockResolvedValue({ count: 1 });
      mockUserUpdate.mockResolvedValue({});

      const result = await service.processBatches(now);

      expect(result.expiredCount).toBe(1);
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: { id: 101n, status: 'QUEUED', batchId: null },
        data: { status: 'REJECTED', failReason: 'DEADLINE_EXPIRED' },
      });
      expect(mockUserUpdate).toHaveBeenCalledWith({
        where: { id: 1n },
        data: { pointBalance: { increment: 500n } },
      });
    });
  });

  describe('배치 편성 및 전송 (planAndSubmitBatch)', () => {
    const baseBet = {
      id: 201n,
      userId: 1n,
      walletAddress: '0x1111111111111111111111111111111111111111',
      optionIndex: 0,
      amount: 1000n,
      nonce: '10001',
      deadline: new Date('2026-09-03T13:00:00.000Z'),
      signature: '0xsignature1',
      createdAt: new Date('2026-09-03T12:00:00.000Z'),
      status: 'QUEUED',
      event: { chainEventId: '1' },
    };

    it('대기 건수가 batchSize(2건)에 도달하면 즉시 배치를 편성하고 전송한다', async () => {
      const now = new Date('2026-09-03T12:00:01.000Z'); // 1초 경과 (maxWaitMs 미달)
      const bet2 = { ...baseBet, id: 202n, nonce: '10002' };

      mockBetFindMany
        .mockResolvedValueOnce([]) // no expired bets
        .mockResolvedValueOnce([baseBet, bet2]); // 2 queued bets

      mockTxBatchCreate.mockResolvedValue({ id: 10n });
      mockBetUpdateMany.mockResolvedValue({ count: 2 });
      mockTxBatchUpdate.mockResolvedValue({});

      const result = await service.processBatches(now);

      expect(result.submittedBatchId).toBe(10n);
      expect(result.submittedItemCount).toBe(2);
      expect(mockTxAdapter.calls).toHaveLength(1);
      expect(mockTxAdapter.calls[0]?.requests).toHaveLength(2);

      const recordedTxHash = mockTxAdapter.calls[0]?.txHash;
      expect(recordedTxHash).toBeDefined();

      expect(mockTxBatchUpdate).toHaveBeenCalledWith({
        where: { id: 10n },
        data: expect.objectContaining({
          status: 'SUBMITTED',
          txHash: recordedTxHash,
        }) as unknown,
      });
    });

    it('대기 건수가 부족해도 maxWaitMs(5초)가 경과하면 배치를 편성한다', async () => {
      const now = new Date('2026-09-03T12:00:06.000Z'); // 6초 경과

      mockBetFindMany
        .mockResolvedValueOnce([]) // no expired bets
        .mockResolvedValueOnce([baseBet]); // 1 queued bet

      mockTxBatchCreate.mockResolvedValue({ id: 11n });
      mockBetUpdateMany.mockResolvedValue({ count: 1 });
      mockTxBatchUpdate.mockResolvedValue({});

      const result = await service.processBatches(now);

      expect(result.submittedBatchId).toBe(11n);
      expect(result.submittedItemCount).toBe(1);
      expect(mockTxAdapter.calls).toHaveLength(1);
    });

    it('건수와 시간 조건을 모두 만족하지 않으면 배치를 편성하지 않는다', async () => {
      const now = new Date('2026-09-03T12:00:02.000Z'); // 2초 경과, 1건만 존재

      mockBetFindMany
        .mockResolvedValueOnce([]) // no expired
        .mockResolvedValueOnce([baseBet]); // 1건

      const result = await service.processBatches(now);

      expect(result.submittedBatchId).toBeNull();
      expect(result.submittedItemCount).toBe(0);
      expect(mockTxAdapter.calls).toHaveLength(0);
    });

    it('전송 실패 시 TxBatch를 FAILED로 기록하고 정상 건의 batchId를 null로 롤백한다', async () => {
      const now = new Date('2026-09-03T12:00:10.000Z');
      mockBetFindMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([baseBet, { ...baseBet, id: 202n }]);

      mockTxBatchCreate.mockResolvedValue({ id: 12n });
      mockBetUpdateMany.mockResolvedValue({ count: 2 });
      mockTxBatchUpdate.mockResolvedValue({});

      // 전송 실패 유도
      mockTxAdapter.failNext('INSUFFICIENT_GAS_FUNDS');

      const result = await service.processBatches(now);

      expect(result.submittedBatchId).toBeNull();
      expect(result.failedBatchId).toBe(12n);

      // txBatch FAILED 업데이트 확인
      expect(mockTxBatchUpdate).toHaveBeenCalledWith({
        where: { id: 12n },
        data: expect.objectContaining({
          status: 'FAILED',
          failReason: expect.stringContaining(
            'INSUFFICIENT_GAS_FUNDS',
          ) as unknown,
        }) as unknown,
      });

      // 정상 건 재편성을 위해 batchId = null 복원 확인
      expect(mockBetUpdateMany).toHaveBeenCalledWith({
        where: {
          batchId: 12n,
          status: 'QUEUED',
        },
        data: {
          batchId: null,
        },
      });
    });
  });
});
