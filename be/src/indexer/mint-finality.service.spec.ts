import { Logger } from '@nestjs/common';
import { confirmToHard } from '../balance/ledger';

jest.mock('../balance/ledger', () => ({ confirmToHard: jest.fn() }));
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import type { PrismaService } from '../common/prisma/prisma.service';
import type {
  Finality,
  FinalityPort,
  FinalizedHead,
} from '../clients/chain/finality.port';
import { MintFinalityService } from './mint-finality.service';

/**
 * 판정값 네 가지가 **각각 다른 처리**를 받는지 본다.
 *
 * 목을 쓰는 이유는 *"아무것도 하지 않았다"* 가 이 서비스의 정답인 경우가 셋이나 되기
 * 때문이다. 실 DB 로는 "값이 안 바뀌었다" 까지만 알 수 있어, 갱신을 시도했다가 조건에 안
 * 걸린 것과 구분되지 않는다. 원장·잔액이 실제로 움직이는지는
 * `be/test/mint-confirm.integration-spec.ts` 가 맡는다.
 */

const USER_ID = 7n;
const CHARGE_ID = 42n;
const AMOUNT = 10_000n;
const CHAIN_ID = 31337;
const TX_HASH = `0x${'a'.repeat(64)}`;
const BLOCK_HASH = `0x${'b'.repeat(64)}`;

const config = {
  get: (key: string) => (key === 'CHAIN_ID' ? CHAIN_ID : undefined),
} as unknown as ConfigService<Env, true>;

interface FakePrisma {
  pointTransaction: {
    findMany: jest.Mock;
    updateMany: jest.Mock;
  };
  chainEvent: {
    findUnique: jest.Mock;
  };
  user: {
    update: jest.Mock;
  };
  $transaction: <T>(callback: (tx: FakePrisma) => Promise<T>) => Promise<T>;
}

/** 판정 대기 중인 충전 줄 하나 */
function pendingRow(over: Record<string, unknown> = {}) {
  return {
    id: CHARGE_ID,
    userId: USER_ID,
    amount: AMOUNT,
    chainId: CHAIN_ID,
    txHash: TX_HASH,
    logIndex: 3,
    ...over,
  };
}

/**
 * 판정을 돌려주는 최소 구현.
 *
 * ⚠️ **`MockFinalityAdapter` 를 쓰지 않는다.** `src/indexer/` 에서 `clients` 의 어댑터
 * 구현체를 import 하는 것은 `pnpm depcruise` 의 `ports-only-no-adapter-import` 위반이다 —
 * 어댑터는 DI 토큰으로만 들어온다. 실 어댑터를 쓰는 검증은
 * `be/test/mint-confirm.integration-spec.ts` 가 한다.
 */
class StubFinality implements FinalityPort {
  private verdict: Finality = 'FINAL';

  setVerdict(verdict: Finality): void {
    this.verdict = verdict;
  }

  check(): Promise<Finality> {
    return Promise.resolve(this.verdict);
  }

  /** 이 서비스는 부르지 않는다 — 재조직 감지는 충전 복구의 몫이다. */
  getReorgWatchFloor(): Promise<bigint | null> {
    return Promise.resolve(0n);
  }

  /** 이 서비스는 부르지 않는다 — safeHead 는 인덱서의 몫이다 (S15P21A503-509). */
  getFinalizedHead(): Promise<FinalizedHead> {
    return Promise.resolve({ kind: 'UNSUPPORTED' });
  }
}

describe('MintFinalityService', () => {
  let service: MintFinalityService;
  let finality: StubFinality;

  const ptFindMany = jest.fn();
  const ptUpdateMany = jest.fn();
  const chainEventFindUnique = jest.fn();
  const userUpdate = jest.fn();

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    finality = new StubFinality();

    const fakePrisma: FakePrisma = {
      pointTransaction: { findMany: ptFindMany, updateMany: ptUpdateMany },
      chainEvent: { findUnique: chainEventFindUnique },
      user: { update: userUpdate },
      $transaction: async <T>(
        callback: (tx: FakePrisma) => Promise<T>,
      ): Promise<T> => callback(fakePrisma),
    };

    ptFindMany.mockReset().mockResolvedValue([pendingRow()]);
    ptUpdateMany.mockReset().mockResolvedValue({ count: 1 });
    chainEventFindUnique
      .mockReset()
      .mockResolvedValue({ blockNumber: 100n, blockHash: BLOCK_HASH });
    userUpdate.mockReset().mockResolvedValue({});
    jest.mocked(confirmToHard).mockReset().mockResolvedValue(undefined);

    service = new MintFinalityService(
      finality,
      fakePrisma as unknown as PrismaService,
      config,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('FINAL — 확정한다', () => {
    it('원장을 COMPLETED 로 바꾸고 잔액을 증액한다', async () => {
      finality.setVerdict('FINAL');

      const result = await service.tick();

      expect(result).toEqual({
        scanned: 1,
        confirmed: 1,
        pending: 0,
        reorged: 0,
        unknown: 0,
      });
      expect(confirmToHard).toHaveBeenCalledTimes(1);
      expect(confirmToHard).toHaveBeenCalledWith(
        expect.anything(),
        USER_ID,
        CHARGE_ID,
        AMOUNT,
      );
    });

    /**
     * 🔴 **조건부 갱신이 중복 반영을 막는 장치다.** 이 조건이 빠지면 틱이 겹칠 때 같은
     * 충전으로 잔액이 두 번 늘어난다.
     */
    it('상태 전이를 PAID 조건부로 판정한다', async () => {
      finality.setVerdict('FINAL');

      await service.tick();

      expect(ptUpdateMany).toHaveBeenCalledWith({
        where: { id: CHARGE_ID, status: 'PAID' },
        data: { status: 'COMPLETED' },
      });
    });

    it('다른 틱이 먼저 확정했으면(0건) 잔액을 건드리지 않는다', async () => {
      finality.setVerdict('FINAL');
      ptUpdateMany.mockResolvedValueOnce({ count: 0 });

      const result = await service.tick();

      expect(userUpdate).not.toHaveBeenCalled();
      expect(confirmToHard).not.toHaveBeenCalled();
      expect(result.confirmed).toBe(0);
    });
  });

  describe('확정하지 않는 세 판정', () => {
    it.each([
      ['PENDING', 'pending'],
      ['UNKNOWN', 'unknown'],
      ['REORGED', 'reorged'],
    ] as const)('%s 이면 잔액을 건드리지 않는다', async (verdict, key) => {
      finality.setVerdict(verdict);

      const result = await service.tick();

      // 🔴 잔액은 어느 판정에서도 안 움직인다. *"모른다"* 는 실패가 아니다 —
      // 여기서 회수하면 늦게 확정된 민팅이 잔액 없이 확정된다.
      expect(userUpdate).not.toHaveBeenCalled();
      expect(confirmToHard).not.toHaveBeenCalled();
      expect(result[key]).toBe(1);
      expect(result.confirmed).toBe(0);
    });

    // ── 백오프 (S15P21A503-453, 감사 FIN-02) ─────────────────────
    //
    // 판정 불가 줄에 아무것도 쓰지 않으면 `updatedAt` 이 그대로라 **매 틱 같은 자리에
    // 선다.** 상한만큼 쌓이면 뒤에 선 정상 충전이 하나도 확정되지 않는다.

    it('🔴 PENDING 은 큐에서 밀지 않는다 — 정상 경로다', async () => {
      // 확인 수만 차면 곧 확정된다. 선두에 있는 것이 맞고, 밀면 매 틱 전 후보에
      // 불필요한 쓰기가 생기며 `failReason` 이 오염된다.
      finality.setVerdict('PENDING');

      await service.tick();

      expect(ptUpdateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['UNKNOWN', '체인이 블록을 판정하지 못했습니다'],
      ['REORGED', '재조직이 감지되어 확정을 보류했습니다'],
    ] as const)(
      '🔴 %s 이면 사유를 적어 큐 뒤로 민다',
      async (verdict, phrase) => {
        finality.setVerdict(verdict);

        await service.tick();

        expect(ptUpdateMany).toHaveBeenCalledTimes(1);
        expect(ptUpdateMany).toHaveBeenCalledWith({
          // 🔴 조건부다 — 판정하는 동안 다른 경로가 종결시켰으면 덮어쓰지 않는다.
          where: { id: 42n, status: 'PAID' },
          data: {
            failReason: `MINT_FINALITY_UNRESOLVED: ${phrase}. blockNumber=100`,
          },
        });
      },
    );
  });

  describe('판정 대상 선별', () => {
    /**
     * 🔴 **`chainId` 를 지금 체인으로 고정하는 것이 대기열 선두 막힘을 막는다.** 다른 체인에서
     * 관측된 줄은 영원히 판정 불가라, 후보에 들어오면 상한(20)을 차지한 채 이후의 정상 충전을
     * 하나도 확정되지 못하게 만든다.
     */
    it('지금 체인의, 좌표가 모두 채워진 PAID 충전 줄만 후보로 조회한다', async () => {
      await service.tick();

      expect(ptFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            direction: 'CHARGE',
            status: 'PAID',
            chainId: CHAIN_ID,
            txHash: { not: null },
            logIndex: { not: null },
          },
        }),
      );
    });

    // 오래된 것부터 상한만큼. 상한이 없으면 한 틱의 체인 조회가 무제한으로 늘어난다.
    it('🔴 가장 오래 안 본 것부터 상한만큼 훑는다 — createdAt 이 아니다', async () => {
      // S15P21A503-453. `createdAt asc` 였을 때는 판정 불가 줄이 아무것도 안 바뀐 채
      // **매 틱 같은 자리에 서서** 뒤의 정상 충전을 전부 막았다(감사 FIN-02).
      // `updatedAt asc` + 판정 불가 시 사유 쓰기가 그 줄을 뒤로 민다.
      await service.tick();

      expect(ptFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: { updatedAt: 'asc' },
          take: 20,
        }),
      );
    });

    it('관측 원장 줄이 없으면 판정하지 않고 UNKNOWN 으로 센다', async () => {
      chainEventFindUnique.mockResolvedValueOnce(null);

      const result = await service.tick();

      expect(result).toEqual({
        scanned: 1,
        confirmed: 0,
        pending: 0,
        reorged: 0,
        unknown: 1,
      });
      expect(userUpdate).not.toHaveBeenCalled();
      expect(confirmToHard).not.toHaveBeenCalled();
    });

    it('후보가 없으면 아무것도 하지 않는다', async () => {
      ptFindMany.mockResolvedValueOnce([]);

      const result = await service.tick();

      expect(result.scanned).toBe(0);
      expect(chainEventFindUnique).not.toHaveBeenCalled();
    });
  });

  it('여러 줄을 각각 판정한다', async () => {
    ptFindMany.mockResolvedValueOnce([
      pendingRow({ id: 1n, logIndex: 0 }),
      pendingRow({ id: 2n, logIndex: 1 }),
    ]);
    finality.setVerdict('FINAL');

    const result = await service.tick();

    expect(result.scanned).toBe(2);
    expect(result.confirmed).toBe(2);
    expect(confirmToHard).toHaveBeenCalledTimes(2);
  });
});
