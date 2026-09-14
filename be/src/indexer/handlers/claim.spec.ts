import { Logger } from '@nestjs/common';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { claimed, refunded } from '../../../test/fixtures/chain-events';
import { handleClaimed, handleRefunded } from './claim';

const CHAIN_ID = 31337;
const TX_HASH = `0x${'a'.repeat(64)}`;
const EVENT_DB_ID = 10n;
const CHAIN_EVENT_ID = '100';
const USER_DB_ID = 7n;
const WALLET = '0xabcdef0123456789abcdef0123456789abcdef01';

function chainEvent(
  fixture: { eventName: string; args: Record<string, unknown> },
  over: Partial<NormalizedChainEvent> = {},
): NormalizedChainEvent {
  return {
    chainId: CHAIN_ID,
    blockNumber: 20n,
    blockHash: '0xb',
    txHash: TX_HASH,
    logIndex: 3,
    address: '0xmarket',
    eventName: fixture.eventName,
    args: fixture.args,
    ...over,
  };
}

/**
 * 핸들러가 쓰는 트랜잭션 클라이언트를 만든다.
 *
 * @param over.eventFound - 대상 이벤트가 DB 에 있는지
 * @param over.markedCount - `updateMany` 가 바꿨다고 답할 행 수 (0 = 이미 처리됨)
 * @param over.payoutAmount - 산출해 둔 배당금. 로그 금액과 다르면 불일치 경고 대상
 * @param over.userFound - 수령자 계정이 DB 에 있는지
 */
function makeTx(
  over: {
    eventFound?: boolean;
    markedCount?: number;
    payoutAmount?: bigint | null;
    userFound?: boolean;
  } = {},
) {
  const {
    eventFound = true,
    markedCount = 1,
    payoutAmount = null,
    userFound = true,
  } = over;

  const betUpdateMany = jest.fn().mockResolvedValue({ count: markedCount });
  const userUpdate = jest.fn().mockResolvedValue({});

  const tx = {
    bettingEvent: {
      findUnique: jest
        .fn()
        .mockResolvedValue(eventFound ? { id: EVENT_DB_ID } : null),
    },
    bet: {
      updateMany: betUpdateMany,
      findUnique: jest.fn().mockResolvedValue({ payoutAmount }),
    },
    user: {
      findUnique: jest
        .fn()
        .mockResolvedValue(userFound ? { id: USER_DB_ID } : null),
      update: userUpdate,
      // 증액 뒤에 부르는 `rebalanceReservations` 가 읽는다. 셋이 모두 0 이면 옮길 것이
      // 없어 즉시 돌아오므로, 이 스펙이 보려는 "얼마를 올렸나" 에 영향을 주지 않는다.
      // 재배정 자체의 동작은 통합 스펙(`test/balance-ledger.integration-spec.ts`)이 본다.
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        softReserved: 0n,
        hardBalance: 0n,
        hardReserved: 0n,
      }),
    },
  };

  return {
    tx: tx as unknown as Prisma.TransactionClient,
    betUpdateMany,
    userUpdate,
  };
}

describe('claim 핸들러 (S15P21A503-196)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('handleClaimed', () => {
    it('수령 완료를 표시하고 로그 금액만큼 잔액을 올린다', async () => {
      const { tx, betUpdateMany, userUpdate } = makeTx();

      await handleClaimed(
        tx,
        chainEvent(
          claimed({ eventId: CHAIN_EVENT_ID, user: WALLET, amount: 2375 }),
        ),
      );

      // 표시: claimedAt 이 비어 있는 행만 골라 도장을 찍는다 (멱등성의 자물쇠).
      expect(betUpdateMany).toHaveBeenCalledTimes(1);
      expect(betUpdateMany).toHaveBeenCalledWith({
        where: {
          eventId: EVENT_DB_ID,
          walletAddress: WALLET,
          claimedAt: null,
        },
        data: { claimedAt: expect.any(Date) as Date, claimTxHash: TX_HASH },
      });

      // 잔액: 로그가 실어 온 금액 그대로.
      expect(userUpdate).toHaveBeenCalledWith({
        where: { id: USER_DB_ID },
        data: { hardBalance: { increment: 2375n } },
      });
    });

    it('이미 수령 처리된 건이면 잔액을 올리지 않는다 (멱등성)', async () => {
      const { tx, userUpdate } = makeTx({ markedCount: 0 });

      await handleClaimed(
        tx,
        chainEvent(
          claimed({ eventId: CHAIN_EVENT_ID, user: WALLET, amount: 2375 }),
        ),
      );

      expect(userUpdate).not.toHaveBeenCalled();
    });

    it('같은 로그를 두 번 처리해도 잔액이 한 번만 오른다', async () => {
      // 첫 처리에서 1건이 바뀌고, 두 번째는 조건에 걸리는 행이 없어 0건이 된다.
      let remaining = 1;
      const userUpdate = jest.fn().mockResolvedValue({});
      const tx = {
        bettingEvent: {
          findUnique: jest.fn().mockResolvedValue({ id: EVENT_DB_ID }),
        },
        bet: {
          updateMany: jest.fn().mockImplementation(() => {
            const count = remaining;
            remaining = 0;
            return Promise.resolve({ count });
          }),
          findUnique: jest.fn().mockResolvedValue({ payoutAmount: null }),
        },
        user: {
          findUnique: jest.fn().mockResolvedValue({ id: USER_DB_ID }),
          update: userUpdate,
          // 재배정이 읽는다. 옮길 것이 없는 상태라 즉시 돌아온다 (makeTx 와 같은 이유).
          findUniqueOrThrow: jest.fn().mockResolvedValue({
            softReserved: 0n,
            hardBalance: 0n,
            hardReserved: 0n,
          }),
        },
      } as unknown as Prisma.TransactionClient;

      const event = chainEvent(
        claimed({ eventId: CHAIN_EVENT_ID, user: WALLET, amount: 2375 }),
      );
      await handleClaimed(tx, event);
      await handleClaimed(tx, event);

      expect(userUpdate).toHaveBeenCalledTimes(1);
    });

    it('대상 이벤트가 DB 에 없으면 아무것도 하지 않는다 (원장 순서 지연)', async () => {
      const { tx, betUpdateMany, userUpdate } = makeTx({ eventFound: false });

      await handleClaimed(
        tx,
        chainEvent(
          claimed({ eventId: CHAIN_EVENT_ID, user: WALLET, amount: 2375 }),
        ),
      );

      expect(betUpdateMany).not.toHaveBeenCalled();
      expect(userUpdate).not.toHaveBeenCalled();
    });

    it('args 가 깨져 있으면 던지지 않고 건너뛴다', async () => {
      const { tx, betUpdateMany } = makeTx();

      await expect(
        handleClaimed(
          tx,
          chainEvent({
            eventName: 'Claimed',
            args: { eventId: CHAIN_EVENT_ID },
          }),
        ),
      ).resolves.toBeUndefined();

      expect(betUpdateMany).not.toHaveBeenCalled();
    });

    it('산출액과 로그 금액이 다르면 경고를 남기되 로그 금액으로 반영한다', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error');
      const { tx, userUpdate } = makeTx({ payoutAmount: 2375n });

      await handleClaimed(
        tx,
        chainEvent(
          claimed({ eventId: CHAIN_EVENT_ID, user: WALLET, amount: 9999 }),
        ),
      );

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('지급액 불일치'),
      );
      expect(userUpdate).toHaveBeenCalledWith({
        where: { id: USER_DB_ID },
        data: { hardBalance: { increment: 9999n } },
      });
    });

    it('산출액과 로그 금액이 같으면 경고하지 않는다', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error');
      const { tx } = makeTx({ payoutAmount: 2375n });

      await handleClaimed(
        tx,
        chainEvent(
          claimed({ eventId: CHAIN_EVENT_ID, user: WALLET, amount: 2375 }),
        ),
      );

      expect(errorSpy).not.toHaveBeenCalled();
    });

    it('수령자 계정을 찾지 못하면 표시만 남기고 잔액은 건드리지 않는다', async () => {
      const { tx, betUpdateMany, userUpdate } = makeTx({ userFound: false });

      await handleClaimed(
        tx,
        chainEvent(
          claimed({ eventId: CHAIN_EVENT_ID, user: WALLET, amount: 2375 }),
        ),
      );

      expect(betUpdateMany).toHaveBeenCalledTimes(1);
      expect(userUpdate).not.toHaveBeenCalled();
    });
  });

  describe('handleRefunded', () => {
    it('배당과 같은 처리를 한다 — 표시 + 원금만큼 잔액 증액', async () => {
      const { tx, betUpdateMany, userUpdate } = makeTx();

      await handleRefunded(
        tx,
        chainEvent(
          refunded({ eventId: CHAIN_EVENT_ID, user: WALLET, amount: 1000 }),
        ),
      );

      expect(betUpdateMany).toHaveBeenCalledTimes(1);
      expect(userUpdate).toHaveBeenCalledWith({
        where: { id: USER_DB_ID },
        data: { hardBalance: { increment: 1000n } },
      });
    });

    it('이미 처리된 건이면 잔액을 올리지 않는다', async () => {
      const { tx, userUpdate } = makeTx({ markedCount: 0 });

      await handleRefunded(
        tx,
        chainEvent(
          refunded({ eventId: CHAIN_EVENT_ID, user: WALLET, amount: 1000 }),
        ),
      );

      expect(userUpdate).not.toHaveBeenCalled();
    });
  });
});
