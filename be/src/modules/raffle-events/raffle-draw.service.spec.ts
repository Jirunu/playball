import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  RaffleDrawService,
  selectWinnersWithSeed,
  RAFFLE_DRAW_FORMULA,
  type DrawCandidate,
} from './raffle-draw.service';

const EVENT_ID = 12n;
const PAST_TIME = new Date(Date.now() - 3_600_000); // 1시간 전 (마감됨)
const FUTURE_TIME = new Date(Date.now() + 3_600_000); // 1시간 후 (진행 중)

const CLOSED_EVENT = {
  id: EVENT_ID,
  title: '8월 잠실 시즌권 응모',
  status: 'OPEN',
  opensAt: new Date(Date.now() - 86_400_000),
  closesAt: PAST_TIME,
  entryPrice: 100n,
  prizes: [
    {
      id: 1n,
      rank: 1,
      name: '잠실 야구장 시즌권',
      quantity: 2,
      description: '시즌권 2매',
      imageUrl: null,
    },
  ],
};

type MockPrisma = {
  raffleEvent: {
    findUnique: jest.Mock;
    updateMany: jest.Mock;
  };
  raffleEntry: {
    groupBy: jest.Mock;
  };
  raffleWinner: {
    createMany: jest.Mock;
  };
  user: {
    findMany: jest.Mock;
  };
  $transaction: jest.Mock;
};

function createMockPrisma(): MockPrisma {
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const createMany = jest.fn().mockResolvedValue({ count: 2 });

  return {
    raffleEvent: {
      findUnique: jest.fn(),
      updateMany,
    },
    raffleEntry: {
      groupBy: jest.fn(),
    },
    raffleWinner: {
      createMany,
    },
    user: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
      return cb({
        raffleEvent: { updateMany },
        raffleWinner: { createMany },
      });
    }),
  };
}

describe('RaffleDrawService', () => {
  describe('selectWinnersWithSeed (결정론적 가중 추첨 알고리즘)', () => {
    const fixedSeed =
      '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';

    it('참여자가 없으면 빈 배열을 반환한다', () => {
      const winners = selectWinnersWithSeed([], 3, fixedSeed);
      expect(winners).toEqual([]);
    });

    it('당첨 정원이 0 이하이면 빈 배열을 반환한다', () => {
      const candidates: DrawCandidate[] = [{ userId: 1n, weight: 5 }];
      const winners = selectWinnersWithSeed(candidates, 0, fixedSeed);
      expect(winners).toEqual([]);
    });

    it('참여자 수가 당첨 정원 이하이면 후보 전원을 1인 1당첨으로 반환한다', () => {
      const candidates: DrawCandidate[] = [
        { userId: 1n, weight: 10 },
        { userId: 2n, weight: 5 },
      ];
      const winners = selectWinnersWithSeed(candidates, 3, fixedSeed);

      expect(winners).toHaveLength(2);
      expect(winners).toEqual([
        { userId: 1n, rank: 1 },
        { userId: 2n, rank: 1 },
      ]);
    });

    it('1인 1당첨 규칙: 한 사용자가 아무리 많은 엔트리를 넣어도 1번만 당첨된다', () => {
      const candidates: DrawCandidate[] = [
        { userId: 1n, weight: 1000 },
        { userId: 2n, weight: 1 },
        { userId: 3n, weight: 1 },
      ];
      const winners = selectWinnersWithSeed(candidates, 2, fixedSeed);

      expect(winners).toHaveLength(2);
      const userIds = winners.map((w) => w.userId);
      const uniqueUserIds = new Set(userIds);
      expect(uniqueUserIds.size).toBe(2);
      expect(userIds).toContain(1n);
    });

    it('사후 재현성(Determinism): 동일한 시드와 후보 목록이면 결과가 100% 일치한다', () => {
      const candidates: DrawCandidate[] = [
        { userId: 1n, weight: 5 },
        { userId: 2n, weight: 15 },
        { userId: 3n, weight: 25 },
        { userId: 4n, weight: 35 },
      ];

      const run1 = selectWinnersWithSeed(candidates, 2, fixedSeed);
      const run2 = selectWinnersWithSeed(candidates, 2, fixedSeed);

      expect(run1).toEqual(run2);
      expect(run1).toHaveLength(2);
    });

    it('가중치 비례성: 가중치가 높은 후보가 통계적으로 더 자주 당첨된다', () => {
      const candidates: DrawCandidate[] = [
        { userId: 1n, weight: 900 },
        { userId: 2n, weight: 100 },
      ];

      let user1WinCount = 0;
      const iterations = 100;

      for (let i = 0; i < iterations; i += 1) {
        const seed = `0x${i.toString(16).padStart(64, '0')}`;
        const winners = selectWinnersWithSeed(candidates, 1, seed);
        if (winners[0]?.userId === 1n) {
          user1WinCount += 1;
        }
      }

      // 가중치가 90% 이므로 100회 중 75회 이상 당첨되어야 함
      expect(user1WinCount).toBeGreaterThan(75);
    });
  });

  describe('draw (추첨 실행 서비스)', () => {
    let mockPrisma: MockPrisma;
    let service: RaffleDrawService;

    beforeEach(() => {
      mockPrisma = createMockPrisma();
      service = new RaffleDrawService(mockPrisma as unknown as PrismaService);
    });

    it('존재하지 않는 이벤트이면 404 NOT_FOUND 를 던진다', async () => {
      mockPrisma.raffleEvent.findUnique.mockResolvedValue(null);

      await expect(service.draw(999n)).rejects.toThrow(
        new AppException(
          ERROR_CODES.NOT_FOUND,
          HttpStatus.NOT_FOUND,
          '이벤트를 찾을 수 없습니다.',
        ),
      );
    });

    it('이미 추첨이 끝난(DRAWN) 이벤트이면 409 RAFFLE_ALREADY_DRAWN 를 던진다', async () => {
      mockPrisma.raffleEvent.findUnique.mockResolvedValue({
        ...CLOSED_EVENT,
        status: 'DRAWN',
      });

      await expect(service.draw(EVENT_ID)).rejects.toThrow(
        new AppException(
          ERROR_CODES.RAFFLE_ALREADY_DRAWN,
          HttpStatus.CONFLICT,
          '이미 추첨이 끝난 이벤트입니다.',
        ),
      );
    });

    it('아직 마감되지 않은(now < closesAt) 이벤트이면 409 RAFFLE_NOT_CLOSED 를 던진다', async () => {
      mockPrisma.raffleEvent.findUnique.mockResolvedValue({
        ...CLOSED_EVENT,
        closesAt: FUTURE_TIME,
      });

      await expect(service.draw(EVENT_ID)).rejects.toThrow(
        new AppException(
          ERROR_CODES.RAFFLE_NOT_CLOSED,
          HttpStatus.CONFLICT,
          '아직 응모가 마감되지 않았습니다.',
        ),
      );
    });

    it('참여자가 0명인 마감 이벤트는 당첨자 0명으로 정상 DRAWN 완료된다', async () => {
      mockPrisma.raffleEvent.findUnique.mockResolvedValue(CLOSED_EVENT);
      mockPrisma.raffleEntry.groupBy.mockResolvedValue([]);

      const result = await service.draw(EVENT_ID);

      expect(result.status).toBe('DRAWN');
      expect(result.totalParticipants).toBe(0);
      expect(result.totalWinners).toBe(0);
      expect(result.winners).toEqual([]);
      expect(result.randomValue).toMatch(/^0x[0-9a-f]{64}$/);
      expect(result.formula).toBe(RAFFLE_DRAW_FORMULA);
      expect(mockPrisma.raffleWinner.createMany).not.toHaveBeenCalled();
      const updateCalls = mockPrisma.raffleEvent.updateMany.mock.calls;
      expect(updateCalls).toHaveLength(1);
      const firstCall = updateCalls[0] as [
        { where: { id: bigint; status: string }; data: { status: string } },
      ];
      expect(firstCall[0].where).toEqual({ id: EVENT_ID, status: 'OPEN' });
      expect(firstCall[0].data.status).toBe('DRAWN');
    });

    it('참여자가 당첨 정원보다 적으면 참여자 전원이 당첨된다', async () => {
      mockPrisma.raffleEvent.findUnique.mockResolvedValue(CLOSED_EVENT); // quantity: 2
      mockPrisma.raffleEntry.groupBy.mockResolvedValue([
        { userId: 10n, _sum: { quantity: 5 } },
      ]);
      mockPrisma.user.findMany.mockResolvedValue([
        { id: 10n, nickname: '야구소년' },
      ]);

      const result = await service.draw(EVENT_ID);

      expect(result.status).toBe('DRAWN');
      expect(result.totalParticipants).toBe(1);
      expect(result.totalWinners).toBe(1);
      expect(result.winners).toEqual([
        { userId: '10', nickname: '야구소년', rank: 1 },
      ]);
      expect(mockPrisma.raffleWinner.createMany).toHaveBeenCalledWith({
        data: [{ raffleEventId: EVENT_ID, userId: 10n, rank: 1 }],
      });
    });

    it('정상 추첨: 가중치에 따라 당첨자를 선발하고 단일 트랜잭션으로 확정한다', async () => {
      mockPrisma.raffleEvent.findUnique.mockResolvedValue(CLOSED_EVENT); // quantity: 2
      mockPrisma.raffleEntry.groupBy.mockResolvedValue([
        { userId: 1n, _sum: { quantity: 10 } },
        { userId: 2n, _sum: { quantity: 20 } },
        { userId: 3n, _sum: { quantity: 30 } },
      ]);
      mockPrisma.user.findMany.mockResolvedValue([
        { id: 1n, nickname: '유저1' },
        { id: 2n, nickname: '유저2' },
        { id: 3n, nickname: '유저3' },
      ]);

      const result = await service.draw(EVENT_ID);

      expect(result.status).toBe('DRAWN');
      expect(result.totalParticipants).toBe(3);
      expect(result.totalEntries).toBe(60);
      expect(result.totalWinners).toBe(2);
      expect(result.winners).toHaveLength(2);
      expect(result.randomValue).toMatch(/^0x[0-9a-f]{64}$/);
      expect(result.formula).toBe(RAFFLE_DRAW_FORMULA);

      // 1인 1당첨 확인
      const winnerIds = result.winners.map((w) => w.userId);
      expect(new Set(winnerIds).size).toBe(2);

      expect(mockPrisma.$transaction).toHaveBeenCalled();
      const updateCalls = mockPrisma.raffleEvent.updateMany.mock.calls;
      expect(updateCalls).toHaveLength(1);
      const firstCall = updateCalls[0] as [
        {
          where: { id: bigint; status: string };
          data: {
            status: string;
            randomValue: string;
            formula: string;
            drawnAt: Date;
          };
        },
      ];
      expect(firstCall[0].where).toEqual({ id: EVENT_ID, status: 'OPEN' });
      expect(firstCall[0].data.status).toBe('DRAWN');
      expect(firstCall[0].data.randomValue).toMatch(/^0x[0-9a-f]{64}$/);
      expect(firstCall[0].data.formula).toBe(RAFFLE_DRAW_FORMULA);
      expect(firstCall[0].data.drawnAt).toBeInstanceOf(Date);

      const createCalls = mockPrisma.raffleWinner.createMany.mock.calls;
      expect(createCalls).toHaveLength(1);
      const firstCreate = createCalls[0] as [
        { data: Array<{ raffleEventId: bigint; rank: number }> },
      ];
      expect(firstCreate[0].data).toHaveLength(2);
      expect(
        firstCreate[0].data.every((w) => w.raffleEventId === EVENT_ID),
      ).toBe(true);
      expect(firstCreate[0].data.every((w) => w.rank === 1)).toBe(true);
    });

    // 저장값 DRAWN 판정과 같은 코드를 쓴다 — 뜻은 "완료됐거나 진행 중"으로 조금 더 넓지만
    // 관리자 화면이 할 일이 목록 새로고침 하나로 같다 (S15P21A503-514).
    it('동시 추첨 경합으로 updateMany count 가 0 이면 409 RAFFLE_ALREADY_DRAWN 를 던진다', async () => {
      mockPrisma.raffleEvent.findUnique.mockResolvedValue(CLOSED_EVENT);
      mockPrisma.raffleEntry.groupBy.mockResolvedValue([
        { userId: 1n, _sum: { quantity: 5 } },
      ]);
      // 경합 상황 모킹: updateMany 가 0 반환
      mockPrisma.raffleEvent.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.draw(EVENT_ID)).rejects.toThrow(
        new AppException(
          ERROR_CODES.RAFFLE_ALREADY_DRAWN,
          HttpStatus.CONFLICT,
          '이미 추첨이 완료되었거나 진행 중입니다.',
        ),
      );
    });
  });
});
