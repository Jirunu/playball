import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { BETTING_EVENT_STATUSES } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import {
  eventCancelled,
  eventSettled,
} from '../../../test/fixtures/chain-events';
import { handleEventCancelled, handleEventSettled } from './settle';

interface SettlementBetVector {
  betId: string;
  optionIndex: number;
  amount: string;
  expectedPayout: string;
}

interface SettlementScenario {
  name: string;
  totalPool: string;
  winnerPool: string;
  rake: string;
  netPool: string;
  winningOptionIndex?: number;
  isCancelled?: boolean;
  bets: SettlementBetVector[];
  totalDistributed: string;
  dust: string;
}

interface SettlementVectorsData {
  description: string;
  scenarios: SettlementScenario[];
}

const vectorsPath = resolve(
  __dirname,
  '../../../../packages/test-vectors/payout/settlement.json',
);
const vectors = JSON.parse(
  readFileSync(vectorsPath, 'utf8'),
) as SettlementVectorsData;

const OPEN = BETTING_EVENT_STATUSES[0];
const SETTLED = BETTING_EVENT_STATUSES[2];
const CANCELLED = BETTING_EVENT_STATUSES[3];

const CHAIN_ID = 31337;
const TX_HASH = `0x${'a'.repeat(64)}`;
const LOG_INDEX = 1;
const EVENT_DB_ID = 10n;
const CHAIN_EVENT_ID = '100';

function chainEvent(
  fixture: { eventName: string; args: Record<string, unknown> },
  over: Partial<NormalizedChainEvent> = {},
): NormalizedChainEvent {
  return {
    chainId: CHAIN_ID,
    blockNumber: 15n,
    blockHash: '0xb',
    txHash: TX_HASH,
    logIndex: LOG_INDEX,
    address: '0xmarket',
    eventName: fixture.eventName,
    args: fixture.args,
    ...over,
  };
}

describe('settle handlers (handleEventSettled & handleEventCancelled)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('handleEventSettled', () => {
    it('공유 테스트 벡터 시나리오 1 (정수 나누어떨어짐) 배당금을 정확히 산출한다', async () => {
      const scenario = vectors.scenarios[0];
      if (!scenario || scenario.winningOptionIndex === undefined) {
        throw new Error('시나리오 1 누락');
      }

      const winOpt = scenario.winningOptionIndex;
      const fixture = eventSettled({
        eventId: CHAIN_EVENT_ID,
        winningOptionIndex: winOpt,
        totalPool: scenario.totalPool,
        winnerPool: scenario.winnerPool,
        rake: scenario.rake,
      });

      const updatedBets = new Map<bigint, bigint>();
      let losingUpdatedAmount: bigint | undefined;
      let eventUpdatedStatus: string | undefined;

      const eventFindUnique = jest.fn().mockResolvedValue({
        id: EVENT_DB_ID,
        status: OPEN,
      });
      const eventUpdate = jest
        .fn()
        .mockImplementation((args: { data: { status: string } }) => {
          eventUpdatedStatus = args.data.status;
          return Promise.resolve({ id: EVENT_DB_ID, ...args.data });
        });
      const betUpdateMany = jest
        .fn()
        .mockImplementation((args: { data: { payoutAmount: bigint } }) => {
          losingUpdatedAmount = args.data.payoutAmount;
          return Promise.resolve({ count: 1 });
        });
      const betFindMany = jest
        .fn()
        .mockImplementation((args?: { where?: { optionIndex?: number } }) => {
          if (args?.where?.optionIndex !== undefined) {
            const winnerBets = scenario.bets
              .filter((b) => b.optionIndex === winOpt)
              .map((b) => ({
                id: BigInt(b.betId),
                userId: 1n,
                amount: BigInt(b.amount),
              }));
            return Promise.resolve(winnerBets);
          }
          return Promise.resolve(
            scenario.bets.map((b) => ({
              id: BigInt(b.betId),
              userId: 1n,
              amount: BigInt(b.amount),
            })),
          );
        });
      const betUpdate = jest
        .fn()
        .mockImplementation(
          (args: { where: { id: bigint }; data: { payoutAmount: bigint } }) => {
            updatedBets.set(args.where.id, args.data.payoutAmount);
            return Promise.resolve({ id: args.where.id, ...args.data });
          },
        );

      const mileageGrantFindMany = jest.fn().mockResolvedValue([]);
      const mileageGrantCreateMany = jest.fn().mockResolvedValue({ count: 2 });
      const userUpdate = jest.fn().mockResolvedValue({});

      const mockTx = {
        bettingEvent: { findUnique: eventFindUnique, update: eventUpdate },
        bet: {
          updateMany: betUpdateMany,
          findMany: betFindMany,
          update: betUpdate,
        },
        mileageGrant: {
          findMany: mileageGrantFindMany,
          createMany: mileageGrantCreateMany,
        },
        user: { update: userUpdate },
      } as unknown as Prisma.TransactionClient;

      await handleEventSettled(mockTx, chainEvent(fixture));

      expect(eventUpdatedStatus).toBe(SETTLED);
      expect(losingUpdatedAmount).toBe(0n);

      for (const b of scenario.bets) {
        if (b.optionIndex === winOpt) {
          expect(updatedBets.get(BigInt(b.betId))).toBe(
            BigInt(b.expectedPayout),
          );
        }
      }
    });

    it('공유 테스트 벡터 시나리오 2 (절사 먼지 dust 발생 버림) 배당금을 정확히 산출한다', async () => {
      const scenario = vectors.scenarios[1];
      if (!scenario || scenario.winningOptionIndex === undefined) {
        throw new Error('시나리오 2 누락');
      }

      const winOpt = scenario.winningOptionIndex;
      const fixture = eventSettled({
        eventId: CHAIN_EVENT_ID,
        winningOptionIndex: winOpt,
        totalPool: scenario.totalPool,
        winnerPool: scenario.winnerPool,
        rake: scenario.rake,
      });

      const updatedBets = new Map<bigint, bigint>();

      const eventFindUnique = jest.fn().mockResolvedValue({
        id: EVENT_DB_ID,
        status: OPEN,
      });
      const eventUpdate = jest.fn().mockResolvedValue({ id: EVENT_DB_ID });
      const betUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      const betFindMany = jest
        .fn()
        .mockImplementation((args?: { where?: { optionIndex?: number } }) => {
          if (args?.where?.optionIndex !== undefined) {
            return Promise.resolve(
              scenario.bets
                .filter((b) => b.optionIndex === winOpt)
                .map((b) => ({
                  id: BigInt(b.betId),
                  userId: 1n,
                  amount: BigInt(b.amount),
                })),
            );
          }
          return Promise.resolve(
            scenario.bets.map((b) => ({
              id: BigInt(b.betId),
              userId: 1n,
              amount: BigInt(b.amount),
            })),
          );
        });
      const betUpdate = jest
        .fn()
        .mockImplementation(
          (args: { where: { id: bigint }; data: { payoutAmount: bigint } }) => {
            updatedBets.set(args.where.id, args.data.payoutAmount);
            return Promise.resolve({ id: args.where.id, ...args.data });
          },
        );

      const mileageGrantFindMany = jest.fn().mockResolvedValue([]);
      const mileageGrantCreateMany = jest.fn().mockResolvedValue({ count: 2 });
      const userUpdate = jest.fn().mockResolvedValue({});

      const mockTx = {
        bettingEvent: { findUnique: eventFindUnique, update: eventUpdate },
        bet: {
          updateMany: betUpdateMany,
          findMany: betFindMany,
          update: betUpdate,
        },
        mileageGrant: {
          findMany: mileageGrantFindMany,
          createMany: mileageGrantCreateMany,
        },
        user: { update: userUpdate },
      } as unknown as Prisma.TransactionClient;

      await handleEventSettled(mockTx, chainEvent(fixture));

      expect(updatedBets.get(11n)).toBe(3166n);
      expect(updatedBets.get(12n)).toBe(6333n);
    });

    it('적중자 0명 (winnerPool === 0n) 인 경우 모든 참여자에게 payoutAmount = 0n 을 기록한다 (전원 미지급)', async () => {
      const scenario = vectors.scenarios[2];
      if (!scenario || scenario.winningOptionIndex === undefined) {
        throw new Error('시나리오 3 누락');
      }

      const fixture = eventSettled({
        eventId: CHAIN_EVENT_ID,
        winningOptionIndex: scenario.winningOptionIndex,
        totalPool: scenario.totalPool,
        winnerPool: scenario.winnerPool,
        rake: scenario.rake,
      });

      let updatedPayoutAmount: bigint | undefined;
      let updateManyFilter: Record<string, unknown> | undefined;

      const eventFindUnique = jest.fn().mockResolvedValue({
        id: EVENT_DB_ID,
        status: OPEN,
      });
      const eventUpdate = jest.fn().mockResolvedValue({ id: EVENT_DB_ID });
      const betUpdateMany = jest
        .fn()
        .mockImplementation(
          (args: {
            where: Record<string, unknown>;
            data: { payoutAmount: bigint };
          }) => {
            updateManyFilter = args.where;
            updatedPayoutAmount = args.data.payoutAmount;
            return Promise.resolve({ count: scenario.bets.length });
          },
        );

      const betFindMany = jest.fn().mockResolvedValue(
        scenario.bets.map((b) => ({
          id: BigInt(b.betId),
          userId: 10n,
          amount: BigInt(b.amount),
        })),
      );

      const mileageGrantFindMany = jest.fn().mockResolvedValue([]);
      const mileageGrantCreateMany = jest
        .fn()
        .mockResolvedValue({ count: scenario.bets.length });
      const userUpdate = jest.fn().mockResolvedValue({});

      const mockTx = {
        bettingEvent: { findUnique: eventFindUnique, update: eventUpdate },
        bet: {
          updateMany: betUpdateMany,
          findMany: betFindMany,
        },
        mileageGrant: {
          findMany: mileageGrantFindMany,
          createMany: mileageGrantCreateMany,
        },
        user: { update: userUpdate },
      } as unknown as Prisma.TransactionClient;

      await handleEventSettled(mockTx, chainEvent(fixture));

      expect(updateManyFilter).toEqual({
        eventId: EVENT_DB_ID,
        status: 'CONFIRMED',
      });
      expect(updatedPayoutAmount).toBe(0n);
      for (const b of scenario.bets) {
        expect(BigInt(b.expectedPayout)).toBe(0n);
      }
      expect(mileageGrantCreateMany).toHaveBeenCalledWith({
        data: [
          { betId: 21n, userId: 10n, amount: 200n },
          { betId: 22n, userId: 10n, amount: 300n },
        ],
      });
    });

    it('이미 CANCELLED 된 이벤트에 대해서는 정산으로 덮어쓰지 않는다', async () => {
      const fixture = eventSettled({
        eventId: CHAIN_EVENT_ID,
        winningOptionIndex: 0,
        totalPool: 1000n,
        winnerPool: 1000n,
        rake: 50n,
      });

      const eventFindUnique = jest.fn().mockResolvedValue({
        id: EVENT_DB_ID,
        status: CANCELLED,
      });
      const eventUpdate = jest.fn();
      const betUpdateMany = jest.fn();
      const betFindMany = jest.fn();
      const betUpdate = jest.fn();

      const mockTx = {
        bettingEvent: { findUnique: eventFindUnique, update: eventUpdate },
        bet: {
          updateMany: betUpdateMany,
          findMany: betFindMany,
          update: betUpdate,
        },
      } as unknown as Prisma.TransactionClient;

      await handleEventSettled(mockTx, chainEvent(fixture));

      expect(eventUpdate).not.toHaveBeenCalled();
      expect(betUpdateMany).not.toHaveBeenCalled();
    });

    it('대상 이벤트가 DB에 없으면 경고 후 안전하게 반환한다', async () => {
      const fixture = eventSettled({
        eventId: '999999',
        winningOptionIndex: 0,
        totalPool: 1000n,
        winnerPool: 1000n,
        rake: 50n,
      });

      const eventFindUnique = jest.fn().mockResolvedValue(null);
      const eventUpdate = jest.fn();

      const mockTx = {
        bettingEvent: { findUnique: eventFindUnique, update: eventUpdate },
      } as unknown as Prisma.TransactionClient;

      await handleEventSettled(mockTx, chainEvent(fixture));

      expect(eventUpdate).not.toHaveBeenCalled();
    });
  });

  describe('handleEventCancelled', () => {
    it('경기 취소 시 모든 CONFIRMED 베팅에 원금을 전액 환불 기록하고 상태를 CANCELLED 로 전이한다', async () => {
      const scenario = vectors.scenarios[3];
      if (!scenario) throw new Error('시나리오 4 누락');

      const fixture = eventCancelled({ eventId: CHAIN_EVENT_ID });

      const refundedBets = new Map<bigint, bigint>();
      let eventUpdatedStatus: string | undefined;

      const eventFindUnique = jest.fn().mockResolvedValue({
        id: EVENT_DB_ID,
        status: OPEN,
      });
      const eventUpdate = jest
        .fn()
        .mockImplementation((args: { data: { status: string } }) => {
          eventUpdatedStatus = args.data.status;
          return Promise.resolve({ id: EVENT_DB_ID, ...args.data });
        });
      const betFindMany = jest.fn().mockResolvedValue(
        scenario.bets.map((b) => ({
          id: BigInt(b.betId),
          amount: BigInt(b.amount),
        })),
      );
      const betUpdate = jest
        .fn()
        .mockImplementation(
          (args: { where: { id: bigint }; data: { payoutAmount: bigint } }) => {
            refundedBets.set(args.where.id, args.data.payoutAmount);
            return Promise.resolve({ id: args.where.id, ...args.data });
          },
        );

      const mockTx = {
        bettingEvent: { findUnique: eventFindUnique, update: eventUpdate },
        bet: { findMany: betFindMany, update: betUpdate },
      } as unknown as Prisma.TransactionClient;

      await handleEventCancelled(mockTx, chainEvent(fixture));

      expect(eventUpdatedStatus).toBe(CANCELLED);
      for (const b of scenario.bets) {
        expect(refundedBets.get(BigInt(b.betId))).toBe(BigInt(b.amount));
      }
    });

    it('이미 SETTLED 된 이벤트에 대해서는 취소로 덮어쓰지 않는다', async () => {
      const fixture = eventCancelled({ eventId: CHAIN_EVENT_ID });

      const eventFindUnique = jest.fn().mockResolvedValue({
        id: EVENT_DB_ID,
        status: SETTLED,
      });
      const eventUpdate = jest.fn();
      const betFindMany = jest.fn();
      const betUpdate = jest.fn();

      const mockTx = {
        bettingEvent: { findUnique: eventFindUnique, update: eventUpdate },
        bet: { findMany: betFindMany, update: betUpdate },
      } as unknown as Prisma.TransactionClient;

      await handleEventCancelled(mockTx, chainEvent(fixture));

      expect(eventUpdate).not.toHaveBeenCalled();
      expect(betFindMany).not.toHaveBeenCalled();
    });
  });
});
