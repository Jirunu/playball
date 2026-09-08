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

/**
 * 정산 시나리오 하나를 실제 핸들러에 통과시키고 결과를 돌려준다 (S15P21A503-192).
 *
 * 앞의 네 테스트는 목(mock) 조립을 각자 펼쳐 쓴다 — 그쪽은 시나리오마다 확인하는 것이
 * 달라서(updateMany 필터·마일리지 인자·상태 전이) 펼친 편이 읽힌다. 확장 시나리오 넷은
 * 확인 대상이 payoutAmount 하나뿐이라 여기로 묶는다.
 *
 * @returns payouts - betId → 개별 update 로 기록된 배당금
 * @returns bulkPayout - updateMany 로 일괄 기록된 금액 (미적중·전원 미지급)
 */
async function runPayoutScenario(scenario: SettlementScenario): Promise<{
  payouts: Map<bigint, bigint>;
  bulkPayout: bigint | undefined;
}> {
  const winOpt = scenario.winningOptionIndex;
  if (winOpt === undefined) {
    throw new Error(`${scenario.name}: winningOptionIndex 누락`);
  }

  const payouts = new Map<bigint, bigint>();
  let bulkPayout: bigint | undefined;

  const toRow = (b: SettlementBetVector) => ({
    id: BigInt(b.betId),
    userId: 1n,
    amount: BigInt(b.amount),
  });

  const mockTx = {
    bettingEvent: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: EVENT_DB_ID, status: OPEN }),
      update: jest.fn().mockResolvedValue({ id: EVENT_DB_ID }),
    },
    bet: {
      updateMany: jest
        .fn()
        .mockImplementation((args: { data: { payoutAmount: bigint } }) => {
          bulkPayout = args.data.payoutAmount;
          return Promise.resolve({ count: 0 });
        }),
      findMany: jest
        .fn()
        .mockImplementation((args?: { where?: { optionIndex?: number } }) => {
          const optionIndex = args?.where?.optionIndex;
          const picked =
            optionIndex === undefined
              ? scenario.bets
              : scenario.bets.filter((b) => b.optionIndex === optionIndex);
          return Promise.resolve(picked.map(toRow));
        }),
      update: jest
        .fn()
        .mockImplementation(
          (args: { where: { id: bigint }; data: { payoutAmount: bigint } }) => {
            payouts.set(args.where.id, args.data.payoutAmount);
            return Promise.resolve({ id: args.where.id });
          },
        ),
    },
    mileageGrant: {
      findMany: jest.fn().mockResolvedValue([]),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    user: { update: jest.fn().mockResolvedValue({}) },
  } as unknown as Prisma.TransactionClient;

  await handleEventSettled(
    mockTx,
    chainEvent(
      eventSettled({
        eventId: CHAIN_EVENT_ID,
        winningOptionIndex: winOpt,
        totalPool: scenario.totalPool,
        winnerPool: scenario.winnerPool,
        rake: scenario.rake,
      }),
    ),
  );

  return { payouts, bulkPayout };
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

    // ───────────────────────────────────────────────────────────
    // 확장 시나리오 5~8 — S15P21A503-192
    //
    // 같은 벡터 파일을 `contracts/test/PredictionMarket.ts` 도 읽는다. 그쪽은 실제
    // 체인에 `claimFor` 를 걸어 지급액을 받고, 여기는 인덱서가 로그만 보고 계산한다.
    // **두 구현이 같은 정답표에 맞춰지는 것이 이 테스트의 목적이다.**
    // ───────────────────────────────────────────────────────────
    describe('공유 테스트 벡터 확장 시나리오 (S15P21A503-192)', () => {
      const payoutCases = [
        {
          index: 4,
          label: '시나리오 5 독식 — 적중자 1명이 netPool 전부를 가져간다',
        },
        {
          index: 5,
          label: '시나리오 6 한쪽 쏠림 — 전원 적중이어도 수수료 5% 는 빠진다',
        },
        {
          index: 7,
          label: '시나리오 8 먼지 누적 — 승자가 3명이면 절사도 3번 쌓인다',
        },
      ];

      it.each(payoutCases)('$label', async ({ index }) => {
        const scenario = vectors.scenarios[index];
        if (!scenario) throw new Error(`시나리오 ${index + 1} 누락`);

        const { payouts } = await runPayoutScenario(scenario);

        for (const b of scenario.bets) {
          const expected = BigInt(b.expectedPayout);

          if (b.optionIndex === scenario.winningOptionIndex) {
            expect(payouts.get(BigInt(b.betId))).toBe(expected);
            continue;
          }

          // 미적중은 updateMany 로 한 번에 0 이 되므로 개별 update 가 없다.
          expect(payouts.has(BigInt(b.betId))).toBe(false);
          expect(expected).toBe(0n);
        }

        // 벡터의 장부(totalDistributed·dust)가 실제 산출과 맞는지 되짚는다.
        // 절사로 남은 먼지는 재분배하지 않고 컨트랙트에 남는다 (ADR-0005 §6).
        const distributed = [...payouts.values()].reduce((a, b) => a + b, 0n);
        expect(distributed).toBe(BigInt(scenario.totalDistributed));
        expect(BigInt(scenario.netPool) - distributed).toBe(
          BigInt(scenario.dust),
        );
      });

      it('시나리오 7 참가 0건 — 빈 풀에서도 0 나눗셈 없이 통과한다', async () => {
        const scenario = vectors.scenarios[6];
        if (!scenario) throw new Error('시나리오 7 누락');
        expect(scenario.bets).toHaveLength(0);

        const { payouts, bulkPayout } = await runPayoutScenario(scenario);

        // winnerPool === 0 분기로 들어가 전원 미지급 일괄 갱신만 하고 끝난다.
        // 나눗셈에 닿는 경로가 없으므로 특수 분기도 필요 없다.
        expect(bulkPayout).toBe(0n);
        expect(payouts.size).toBe(0);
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
