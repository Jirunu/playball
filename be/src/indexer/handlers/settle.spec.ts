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
    // 정산 근거가 BIGINT 를 넘는 경우에만 찍힌다 (S15P21A503-408).
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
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

  /**
   * 정산 근거 3종 보존 (S15P21A503-408).
   *
   * 세 값은 배당 계산에만 쓰이고 버려졌었다. 화면이 *"이 배당금이 어떻게 나왔는지"* 를
   * 보여줄 자리가 `GET /users/{userId}/claims` 하나뿐인데 응답에 실을 값이 없었다.
   *
   * 확인하는 것은 **상태 전이 update 하나에 함께 실린다**는 것이다. 쿼리를 새로 만들면
   * 정산 트랜잭션에 왕복이 하나 늘고, 적중자 0명 분기의 조기 `return` 뒤에 두면 그 경우에
   * 값이 통째로 비게 된다.
   */
  describe('정산 근거 3종 보존 (S15P21A503-408)', () => {
    /** 정산 로그를 흘려보내고 `bettingEvent.update` 에 실린 `data` 를 돌려준다. */
    async function settleAndCaptureUpdate(pools: {
      winningOptionIndex: number;
      totalPool: bigint;
      winnerPool: bigint;
      rake: bigint;
    }): Promise<Record<string, unknown>> {
      let updateData: Record<string, unknown> | undefined;

      const mockTx = {
        bettingEvent: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ id: EVENT_DB_ID, status: OPEN }),
          update: jest
            .fn()
            .mockImplementation((args: { data: Record<string, unknown> }) => {
              updateData = args.data;
              return Promise.resolve({ id: EVENT_DB_ID });
            }),
        },
        bet: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          findMany: jest.fn().mockResolvedValue([]),
          update: jest.fn().mockResolvedValue({}),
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
          eventSettled({ eventId: CHAIN_EVENT_ID, ...toDecimalPools(pools) }),
        ),
      );

      if (updateData === undefined) {
        throw new Error('bettingEvent.update 가 불리지 않았다');
      }
      return updateData;
    }

    /** 픽스처는 10진수 문자열을 받는다. */
    function toDecimalPools(pools: {
      winningOptionIndex: number;
      totalPool: bigint;
      winnerPool: bigint;
      rake: bigint;
    }) {
      return {
        winningOptionIndex: pools.winningOptionIndex,
        totalPool: pools.totalPool.toString(),
        winnerPool: pools.winnerPool.toString(),
        rake: pools.rake.toString(),
      };
    }

    it('상태 전이 update 하나에 세 값을 함께 싣는다 — 쿼리를 늘리지 않는다', async () => {
      const data = await settleAndCaptureUpdate({
        winningOptionIndex: 0,
        totalPool: 10_000n,
        winnerPool: 4_000n,
        rake: 500n,
      });

      expect(data).toMatchObject({
        status: 'SETTLED',
        winningOptionIndex: 0,
        totalPool: 10_000n,
        winnerPool: 4_000n,
        rake: 500n,
      });
    });

    it('적중자 0명(winnerPool = 0)이어도 저장한다 — 조기 return 앞이다', async () => {
      // winnerPool 0 은 "값이 없다" 가 아니라 "승자 측 풀이 0" 이라는 사실이다.
      // rake 가 totalPool 과 같은 경우이기도 하다 — 나눠 줄 상대가 없다.
      const data = await settleAndCaptureUpdate({
        winningOptionIndex: 1,
        totalPool: 10_000n,
        winnerPool: 0n,
        rake: 10_000n,
      });

      expect(data).toMatchObject({
        totalPool: 10_000n,
        winnerPool: 0n,
        rake: 10_000n,
      });
    });

    it('참가 0건이면 세 값이 0n 이다 — null 이 아니다', async () => {
      const data = await settleAndCaptureUpdate({
        winningOptionIndex: 0,
        totalPool: 0n,
        winnerPool: 0n,
        rake: 0n,
      });

      expect(data).toMatchObject({
        totalPool: 0n,
        winnerPool: 0n,
        rake: 0n,
      });
    });

    it('BIGINT 를 넘으면 저장을 포기하고 정산은 계속한다 — 커서를 세우지 않는다', async () => {
      // 컬럼이 담을 수 없는 값이면 update 가 던져 인덱서가 조용히 멈춘다. 표시용 값
      // 때문에 원장 처리를 세우지 않는다 — 세 칸을 비우고(=null) 정산은 끝낸다.
      const data = await settleAndCaptureUpdate({
        winningOptionIndex: 0,
        totalPool: 9_223_372_036_854_775_808n, // BIGINT 상한 + 1
        winnerPool: 4_000n,
        rake: 500n,
      });

      // 상태 전이는 그대로 일어난다.
      expect(data).toMatchObject({ status: 'SETTLED', winningOptionIndex: 0 });
      // 담을 수 있는 두 값도 함께 비운다 — "전부 null 이거나 전부 값" 계약을 지킨다.
      expect(data).not.toHaveProperty('totalPool');
      expect(data).not.toHaveProperty('winnerPool');
      expect(data).not.toHaveProperty('rake');
    });

    it('BIGINT 상한 그 자체는 저장한다 — 경계는 포함이다', async () => {
      const data = await settleAndCaptureUpdate({
        winningOptionIndex: 0,
        totalPool: 9_223_372_036_854_775_807n,
        winnerPool: 4_000n,
        rake: 500n,
      });

      expect(data).toMatchObject({ totalPool: 9_223_372_036_854_775_807n });
    });

    it('취소는 세 컬럼을 건드리지 않는다 — 정산이 없었으므로 근거도 없다', async () => {
      let updateData: Record<string, unknown> | undefined;

      const mockTx = {
        bettingEvent: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ id: EVENT_DB_ID, status: OPEN }),
          update: jest
            .fn()
            .mockImplementation((args: { data: Record<string, unknown> }) => {
              updateData = args.data;
              return Promise.resolve({ id: EVENT_DB_ID });
            }),
        },
        bet: {
          findMany: jest.fn().mockResolvedValue([]),
          update: jest.fn().mockResolvedValue({}),
        },
      } as unknown as Prisma.TransactionClient;

      await handleEventCancelled(
        mockTx,
        chainEvent(eventCancelled({ eventId: CHAIN_EVENT_ID })),
      );

      expect(updateData).toMatchObject({ status: 'CANCELLED' });
      expect(updateData).not.toHaveProperty('totalPool');
      expect(updateData).not.toHaveProperty('winnerPool');
      expect(updateData).not.toHaveProperty('rake');
    });
  });

  /**
   * 배당액 BIGINT 상한 가드 (S15P21A503-475, 감사 HND-07).
   *
   * 바로 위 408 가드는 **이벤트 행의 표시용 세 칸**만 지킨다. 40줄 아래 승자 루프는
   * `bets.payoutAmount` 에 쓰는데 거기에는 같은 방어가 없었다 — 넘치면 `update` 가 던지고,
   * 적재·핸들러·커서가 한 트랜잭션이라 **커서가 영구 정지**한다.
   *
   * 여기서 못박는 것은 넷이다: ① 넘친 건은 쓰지 않는다 ② **다른 승자는 정상 기록된다**
   * ③ 루프 뒤(마일리지)까지 도달한다 ④ 경계는 포함이다.
   */
  describe('배당액 BIGINT 상한 가드 (S15P21A503-475)', () => {
    /**
     * 승자들을 흘려보내고 개별 `bet.update` 로 기록된 배당금을 돌려준다.
     *
     * 위 `runPayoutScenario` 를 쓰지 않는 이유는 **루프 뒤까지 갔는지**(마일리지)를
     * 봐야 하기 때문이다 — 그쪽은 payouts 만 돌려준다.
     */
    async function settleWinners(pools: {
      totalPool: bigint;
      winnerPool: bigint;
      rake: bigint;
      winners: { id: bigint; amount: bigint }[];
    }): Promise<{
      payouts: Map<bigint, bigint>;
      mileageCreated: boolean;
    }> {
      const payouts = new Map<bigint, bigint>();
      let mileageCreated = false;

      const rows = pools.winners.map((w) => ({
        id: w.id,
        userId: 1n,
        amount: w.amount,
      }));

      const mockTx = {
        bettingEvent: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ id: EVENT_DB_ID, status: OPEN }),
          update: jest.fn().mockResolvedValue({ id: EVENT_DB_ID }),
        },
        bet: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          // 승자 조회와 마일리지 조회가 같은 목을 쓴다 — 둘 다 이 행들이면 된다.
          findMany: jest.fn().mockResolvedValue(rows),
          update: jest
            .fn()
            .mockImplementation(
              (args: {
                where: { id: bigint };
                data: { payoutAmount: bigint };
              }) => {
                payouts.set(args.where.id, args.data.payoutAmount);
                return Promise.resolve({ id: args.where.id });
              },
            ),
        },
        mileageGrant: {
          findMany: jest.fn().mockResolvedValue([]),
          createMany: jest.fn().mockImplementation(() => {
            mileageCreated = true;
            return Promise.resolve({ count: rows.length });
          }),
        },
        user: { update: jest.fn().mockResolvedValue({}) },
      } as unknown as Prisma.TransactionClient;

      await handleEventSettled(
        mockTx,
        chainEvent(
          eventSettled({
            eventId: CHAIN_EVENT_ID,
            winningOptionIndex: 0,
            totalPool: pools.totalPool.toString(),
            winnerPool: pools.winnerPool.toString(),
            rake: pools.rake.toString(),
          }),
        ),
      );

      return { payouts, mileageCreated };
    }

    it('넘친 승자만 건너뛰고 같은 이벤트의 다른 승자는 정상 기록한다', async () => {
      // netPool = 2^70 ≈ 1.18e21, winnerPool = 1e9
      //   amount 1e8 → 2^70 / 10   ≈ 1.18e20  > MAX_BIGINT  (건너뛴다)
      //   amount 1e6 → 2^70 / 1000 ≈ 1.18e18  ≤ MAX_BIGINT  (기록한다)
      const { payouts } = await settleWinners({
        totalPool: 2n ** 70n,
        winnerPool: 1_000_000_000n,
        rake: 0n,
        winners: [
          { id: 1n, amount: 100_000_000n },
          { id: 2n, amount: 1_000_000n },
        ],
      });

      // 🔴 넘친 건은 **쓰지 않는다.** 자르지도(clamp) 않는다 — payoutAmount 는 수령
      // 판정의 근거이고 claim.ts 가 체인 지급액과 대조한다.
      expect(payouts.has(1n)).toBe(false);

      // 건너뛰기가 그 건에만 걸린다. `return` 이었다면 이 단정이 깨진다.
      expect(payouts.get(2n)).toBe(2n ** 70n / 1000n);
    });

    it('넘쳐도 루프 뒤의 마일리지 적립까지 도달한다', async () => {
      // `continue` 가 아니라 `return`·throw 였다면 여기가 실행되지 않는다.
      // amount 는 1000n 이다 — 적립은 10% 라서 10n 미만이면 0 이 되어 건너뛴다.
      const { mileageCreated } = await settleWinners({
        totalPool: 2n ** 70n,
        winnerPool: 1n,
        rake: 0n,
        winners: [{ id: 1n, amount: 1000n }],
      });

      expect(mileageCreated).toBe(true);
    });

    it('BIGINT 상한 그 자체는 기록한다 — 경계는 포함이다', async () => {
      const { payouts } = await settleWinners({
        totalPool: 9_223_372_036_854_775_807n,
        winnerPool: 1n,
        rake: 0n,
        winners: [{ id: 1n, amount: 1n }],
      });

      expect(payouts.get(1n)).toBe(9_223_372_036_854_775_807n);
    });

    it('상한 + 1 은 기록하지 않는다', async () => {
      const { payouts } = await settleWinners({
        totalPool: 9_223_372_036_854_775_808n,
        winnerPool: 1n,
        rake: 0n,
        winners: [{ id: 1n, amount: 1n }],
      });

      expect(payouts.has(1n)).toBe(false);
    });

    it('건너뛴 건을 사람이 찾을 수 있게 베팅 ID 와 금액을 ERROR 로 남긴다', async () => {
      // 완료 기준의 *"그 건만 분리해 사람이 볼 수 있게 남긴다"* 가 이것이다.
      // 접두사를 고정해 두어야 운영자가 문자열로 걸러 낼 수 있다.
      const errorSpy = jest.spyOn(Logger.prototype, 'error');

      await settleWinners({
        totalPool: 2n ** 70n,
        winnerPool: 1n,
        rake: 0n,
        winners: [{ id: 77n, amount: 1n }],
      });

      const messages = errorSpy.mock.calls.map((c) => String(c[0]));
      const overflowLog = messages.find((m) => m.includes('PAYOUT_OVERFLOW'));

      expect(overflowLog).toBeDefined();
      expect(overflowLog).toContain('betId=77');
      expect(overflowLog).toContain('payoutAmount=1180591620717411303424');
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
        scenario.bets.map((b, i) => ({
          id: BigInt(b.betId),
          amount: BigInt(b.amount),
          userId: BigInt(900 + i),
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
      const notificationCreateMany = jest.fn().mockResolvedValue({ count: 0 });

      const mockTx = {
        bettingEvent: { findUnique: eventFindUnique, update: eventUpdate },
        bet: { findMany: betFindMany, update: betUpdate },
        notification: { createMany: notificationCreateMany },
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
      const notificationCreateMany = jest.fn();

      const mockTx = {
        bettingEvent: { findUnique: eventFindUnique, update: eventUpdate },
        bet: { findMany: betFindMany, update: betUpdate },
        notification: { createMany: notificationCreateMany },
      } as unknown as Prisma.TransactionClient;

      await handleEventCancelled(mockTx, chainEvent(fixture));

      expect(eventUpdate).not.toHaveBeenCalled();
      expect(betFindMany).not.toHaveBeenCalled();
      // 정산 가드도 알림을 막는다 — 취소된 적이 없으므로 취소 알림도 없다
      expect(notificationCreateMany).not.toHaveBeenCalled();
    });

    /**
     * 취소 알림 적재 (S15P21A503-874).
     *
     * 목을 쓰는 이유는 *"쓰면 안 될 때 쓰지 않았다"* 가 실 DB 로 증명되지 않기 때문이다.
     * 값이 그대로인 것과 호출 자체가 없었던 것이 실 DB 에서는 구분되지 않는다.
     */
    describe('취소 알림 적재 (S15P21A503-874)', () => {
      /** 취소 경로의 목 한 벌. 네 케이스가 바꾸는 것은 이벤트 상태와 확정 베팅 목록뿐이다. */
      function buildCancelTx(
        eventStatus: string,
        bets: readonly { id: bigint; amount: bigint; userId: bigint }[],
      ): {
        mockTx: Prisma.TransactionClient;
        notificationCreateMany: jest.Mock;
        betUpdate: jest.Mock;
      } {
        const notificationCreateMany = jest
          .fn()
          .mockResolvedValue({ count: bets.length });
        const betUpdate = jest.fn().mockResolvedValue({});

        const mockTx = {
          bettingEvent: {
            findUnique: jest
              .fn()
              .mockResolvedValue({ id: EVENT_DB_ID, status: eventStatus }),
            update: jest.fn().mockResolvedValue({ id: EVENT_DB_ID }),
          },
          bet: {
            findMany: jest.fn().mockResolvedValue([...bets]),
            update: betUpdate,
          },
          notification: { createMany: notificationCreateMany },
        } as unknown as Prisma.TransactionClient;

        return { mockTx, notificationCreateMany, betUpdate };
      }

      const TWO_BETS = [
        { id: 1n, amount: 2500n, userId: 41n },
        { id: 2n, amount: 7500n, userId: 42n },
      ];

      it('확정 베팅자 전원에게 EVENT_CANCELLED 를 한 줄씩 남긴다', async () => {
        const { mockTx, notificationCreateMany } = buildCancelTx(
          OPEN,
          TWO_BETS,
        );

        await handleEventCancelled(
          mockTx,
          chainEvent(eventCancelled({ eventId: CHAIN_EVENT_ID })),
        );

        expect(notificationCreateMany).toHaveBeenCalledTimes(1);
        expect(notificationCreateMany).toHaveBeenCalledWith({
          data: [
            { userId: 41n, type: 'EVENT_CANCELLED', targetId: EVENT_DB_ID },
            { userId: 42n, type: 'EVENT_CANCELLED', targetId: EVENT_DB_ID },
          ],
          // 🔴 없으면 replay 때 P2002 가 인덱서 트랜잭션을 통째로 죽인다
          // (S15P21A503-902). 이 경로만 `appendNotification` 을 우회하므로 여기에
          // 직접 붙어 있고, 빠지면 이 단언이 잡는다.
          skipDuplicates: true,
        });
      });

      it('🔴 이미 CANCELLED 된 이벤트에 같은 로그가 다시 와도 남기지 않는다', async () => {
        const { mockTx, notificationCreateMany } = buildCancelTx(
          CANCELLED,
          TWO_BETS,
        );

        await handleEventCancelled(
          mockTx,
          chainEvent(eventCancelled({ eventId: CHAIN_EVENT_ID })),
        );

        // 이 재처리 게이트가 취소 알림의 유일한 중복 방지 장치다 — `notifications` 에는
        // 유니크 제약이 없어 가드가 사라지면 DB 는 중복을 막지 못한다
        expect(notificationCreateMany).not.toHaveBeenCalled();
      });

      it('🔴 재처리를 막는 것은 알림뿐이다 — 환불액 기록은 그대로 다시 쓴다', async () => {
        const { mockTx, betUpdate } = buildCancelTx(CANCELLED, TWO_BETS);

        await handleEventCancelled(
          mockTx,
          chainEvent(eventCancelled({ eventId: CHAIN_EVENT_ID })),
        );

        // 조기 반환으로 막았다면 취소된 이벤트만 replay 로 재구축되지 않는 이벤트가 된다
        // (-408 이 정산 근거 3종 백필에 쓴 경로). 막는 범위를 알림 한 곳으로 좁힌 이유다.
        expect(betUpdate).toHaveBeenCalledTimes(TWO_BETS.length);
        expect(betUpdate).toHaveBeenCalledWith({
          where: { id: 1n },
          data: { payoutAmount: 2500n },
        });
      });

      it('확정 베팅이 0건이면 호출하지 않는다 — 빈 createMany 를 쏘지 않는다', async () => {
        const { mockTx, notificationCreateMany } = buildCancelTx(OPEN, []);

        await handleEventCancelled(
          mockTx,
          chainEvent(eventCancelled({ eventId: CHAIN_EVENT_ID })),
        );

        expect(notificationCreateMany).not.toHaveBeenCalled();
      });

      it('targetId 는 체인 eventId 가 아니라 betting_events.id 다', async () => {
        const { mockTx, notificationCreateMany } = buildCancelTx(OPEN, [
          { id: 1n, amount: 100n, userId: 41n },
        ]);

        await handleEventCancelled(
          mockTx,
          chainEvent(eventCancelled({ eventId: CHAIN_EVENT_ID })),
        );

        const [[args]] = notificationCreateMany.mock.calls as [
          [{ data: { targetId: bigint }[] }],
        ];
        expect(args.data[0]?.targetId).toBe(EVENT_DB_ID);
        expect(args.data[0]?.targetId).not.toBe(BigInt(CHAIN_EVENT_ID));
      });
    });
  });
});
