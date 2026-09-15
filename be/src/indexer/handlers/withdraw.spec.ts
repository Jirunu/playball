import { Logger } from '@nestjs/common';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import {
  transfer,
  withdrawn,
  ZERO_ADDRESS,
} from '../../../test/fixtures/chain-events';
import { handleTransfer } from './transfer';
import { rawParams } from '../../../test/fixtures/raw-params';
import { handleWithdrawn } from './withdraw';

/**
 * 인출 소각 확정 핸들러 (S15P21A503-199).
 *
 * 여기서 지키려는 불변식은 둘이다.
 *
 * 1. **여기가 잔액이 실제로 줄어드는 자리다** (S15P21A503-355) — 접수는 Hard 를 예약만
 *    했고, 확정이 `hardBalance` 와 `hardReserved` 를 함께 줄인다. 빠뜨리면 예약이 영영
 *    풀리지 않아 같은 돈을 두 번 쓴다
 * 2. **같은 로그가 두 번 와도 한 번만 반영된다** — 인덱서 재시작·리플레이는 설계된 동작이다
 */

const CHAIN_ID = 31337;
const TX_HASH = `0x${'a'.repeat(64)}`;
const USER_DB_ID = 7n;
const WALLET = '0xabcdef0123456789abcdef0123456789abcdef01';
const NONCE = '17320508075688772935';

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
 * @param over.userFound - 인출자 계정이 DB 에 있는지
 * @param over.markedCount - `updateMany` 가 바꿨다고 답할 행 수 (0 = 이미 처리됨)
 * @param over.ledgerAmount - 접수 때 적어 둔 금액. 로그 금액과 다르면 불일치 경고 대상
 */
function makeTx(
  over: {
    userFound?: boolean;
    markedCount?: number;
    ledgerAmount?: bigint;
  } = {},
) {
  const { userFound = true, markedCount = 1, ledgerAmount = 5000n } = over;

  const ptUpdateMany = jest.fn().mockResolvedValue({ count: markedCount });
  const ptFindFirst = jest
    .fn()
    .mockResolvedValue({ id: 42n, amount: ledgerAmount });
  const userUpdate = jest.fn().mockResolvedValue({});
  const userUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
  const ptUpdate = jest.fn().mockResolvedValue({});
  // 예약 소비는 `balance/ledger` 가 raw SQL 한 문장으로 한다. 문장 자체의 정확성은
  // 실 DB 를 쓰는 `test/balance-ledger.integration-spec.ts` 가 본다.
  const execRaw = jest.fn().mockResolvedValue(1);

  const tx = {
    $executeRaw: execRaw,
    user: {
      findUnique: jest
        .fn()
        .mockResolvedValue(userFound ? { id: USER_DB_ID } : null),
      update: userUpdate,
      updateMany: userUpdateMany,
    },
    pointTransaction: {
      updateMany: ptUpdateMany,
      findFirst: ptFindFirst,
      findUnique: jest.fn().mockResolvedValue(null),
      update: ptUpdate,
    },
  };

  return {
    tx: tx as unknown as Prisma.TransactionClient,
    ptUpdateMany,
    ptFindFirst,
    ptUpdate,
    userUpdate,
    userUpdateMany,
    execRaw,
  };
}

describe('handleWithdrawn (S15P21A503-199)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /**
   * 🔴 **왜 아직 `updateMany` 인가** (S15P21A503-446).
   *
   * 예전에는 이 조회가 **여러 줄을 물 수 있었다.** `point_transactions` 에
   * `(userId, nonce)` UNIQUE 가 없어 같은 논스로 `REQUESTED` 두 줄이 생겼고, 그러면 아래
   * `data` 의 **같은 좌표 셋**이 두 줄에 동시에 쓰여 `UNIQUE(chainId, txHash, logIndex)` 를
   * 위반했다 — P2002 로 인덱서 틱 전체가 롤백되고 커서가 영구히 섰다.
   *
   * 446 이 그 UNIQUE 를 넣어 **후보가 최대 1건**이 됐다. 위험은 제약이 없앴다.
   *
   * ⚠️ **그렇다고 `update` 로 바꾸지 않았다.** `update` 는 일치 행이 없을 때 P2025 를
   * 던지는데, 여기서 0건은 **정상 경로**다(재시작·리플레이·이미 확정된 줄). 인덱서 핸들러
   * 에서 예외가 새면 그것이 곧 커서 정지라, 없애려던 위험을 다른 모양으로 되들이는 셈이
   * 된다. 아래 *"0건이어도 던지지 않는다"* 가 그 선택을 잠근다.
   */
  it('논스로 원장 줄을 찾아 COMPLETED 로 넘기고 좌표를 적는다', async () => {
    const { tx, ptUpdateMany } = makeTx();

    await handleWithdrawn(
      tx,
      chainEvent(withdrawn({ user: WALLET, amount: 5000n, nonce: NONCE })),
    );

    expect(ptUpdateMany).toHaveBeenCalledWith({
      // `status: REQUESTED` 가 멱등 자물쇠다 — 판단과 쓰기가 한 문장이어야 한다.
      where: {
        userId: USER_DB_ID,
        direction: 'WITHDRAW',
        nonce: NONCE,
        status: 'REQUESTED',
      },
      data: {
        status: 'COMPLETED',
        chainId: CHAIN_ID,
        txHash: TX_HASH,
        logIndex: 3,
        blockNumber: 20n,
      },
    });
  });

  // 🔴 **이 자리의 의미가 뒤집혔다** (S15P21A503-355). 옛 모델은 접수가 이미 차감해서
  // 이 핸들러가 잔액에 손대지 않았지만, 새 모델은 접수가 **Hard 를 예약만** 하므로 실제
  // 차감이 여기로 옮겨왔다. 빠뜨리면 예약이 영영 풀리지 않아 같은 돈을 두 번 쓴다.
  it('🔴 예약을 소비한다 — 잔액이 실제로 줄어드는 자리다', async () => {
    const { tx, ptUpdate, userUpdate, userUpdateMany, execRaw } = makeTx();

    await handleWithdrawn(
      tx,
      chainEvent(withdrawn({ user: WALLET, amount: 5000n, nonce: NONCE })),
    );

    // 잔액과 잠금이 한 문장에서 같은 값만큼 함께 준다 — 대상은 그 인출 원장 줄이다.
    expect(execRaw).toHaveBeenCalledTimes(1);
    expect(rawParams(execRaw)).toEqual([42n]);
    expect(ptUpdate).toHaveBeenCalledWith({
      where: { id: 42n },
      data: { reservedHard: 0n },
    });
    // 잔액 칸을 Prisma 로 직접 건드리는 경로는 없어야 한다 — 원장 모듈만 쓴다.
    expect(userUpdate).not.toHaveBeenCalled();
    expect(userUpdateMany).not.toHaveBeenCalled();
  });

  it('같은 로그가 두 번 와도 두 번째는 아무것도 바꾸지 않는다', async () => {
    // 두 번째 처리에서는 조건에 걸리는 행이 없다(이미 COMPLETED).
    const { tx, ptUpdateMany, ptFindFirst, userUpdate } = makeTx({
      markedCount: 0,
    });

    await handleWithdrawn(
      tx,
      chainEvent(withdrawn({ user: WALLET, amount: 5000n, nonce: NONCE })),
    );

    expect(ptUpdateMany).toHaveBeenCalledTimes(1);
    // 0건이면 뒤 작업으로 넘어가지 않는다.
    expect(ptFindFirst).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
  });

  /**
   * 🔴 **0건은 정상 경로다 — 던지면 커서가 선다** (S15P21A503-446).
   *
   * 이 단정이 `updateMany` 를 `update` 로 바꾸지 못하게 막는다. `update` 였다면 여기서
   * P2025 가 나가고, 인덱서 틱을 롤백시켜 **이 티켓이 없애려던 바로 그 정지**를 다시
   * 만든다. 재시작·리플레이·이미 확정된 줄이 매 틱 이 경로로 내려온다.
   */
  it('🔴 갱신 0건이어도 던지지 않는다 (S15P21A503-446)', async () => {
    const { tx } = makeTx({ markedCount: 0 });

    await expect(
      handleWithdrawn(
        tx,
        chainEvent(withdrawn({ user: WALLET, amount: 5000n, nonce: NONCE })),
      ),
    ).resolves.not.toThrow();
  });

  it('계정을 찾지 못하면 던지지 않고 건너뛴다', async () => {
    const { tx, ptUpdateMany } = makeTx({ userFound: false });

    await expect(
      handleWithdrawn(
        tx,
        chainEvent(withdrawn({ user: WALLET, amount: 5000n, nonce: NONCE })),
      ),
    ).resolves.toBeUndefined();

    // 여기서 예외가 나가면 인덱서가 멈춰 뒤따르는 정상 로그까지 처리되지 않는다.
    expect(ptUpdateMany).not.toHaveBeenCalled();
  });

  it('인자를 파싱하지 못하면 건너뛴다', async () => {
    const { tx, ptUpdateMany } = makeTx();

    await expect(
      handleWithdrawn(
        tx,
        chainEvent({
          eventName: 'Withdrawn',
          args: { user: 'not-an-address' },
        }),
      ),
    ).resolves.toBeUndefined();

    expect(ptUpdateMany).not.toHaveBeenCalled();
  });

  it('접수 금액과 소각 금액이 다르면 경고만 남기고 반영은 유지한다', async () => {
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { tx } = makeTx({ ledgerAmount: 4999n });

    await handleWithdrawn(
      tx,
      chainEvent(withdrawn({ user: WALLET, amount: 5000n, nonce: NONCE })),
    );

    expect(error).toHaveBeenCalledWith(expect.stringContaining('금액 불일치'));
  });
});

describe('handleTransfer — 소각 분기 (S15P21A503-199)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('소각 Transfer 는 아무것도 반영하지 않는다 — Withdrawn 과 이중 반영을 막는다', async () => {
    const { tx, ptUpdateMany, userUpdate } = makeTx();

    await handleTransfer(
      tx,
      chainEvent(transfer({ from: WALLET, to: ZERO_ADDRESS, value: 5000n })),
    );

    expect(ptUpdateMany).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
  });
});
