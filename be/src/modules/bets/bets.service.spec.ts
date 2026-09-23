/**
 * @file bets.service.spec.ts
 * @description 예상 수령액 견적 조회 단위 테스트 (S15P21A503-319).
 * 체인 조회 횟수·산식 대조·산정 불가 처리를 DB 없이 고정한다.
 *
 * Prisma 와 체인 포트는 목이다. 여기서 보려는 것은 **무엇을 몇 번 물어서 어떻게 합치는가**
 * 이고 그것은 DB 없이 확인된다. 실제 컬럼·가드·봉투는 `be/test/payout-quote.e2e-spec.ts` 가 본다.
 */

import type { ConfigService } from '@nestjs/config';
import type {
  ChainPort,
  NormalizedChainEvent,
  PreviewOdds,
  WatchedAddress,
} from '../../clients/chain/chain.port';
import { ChainReadBreaker } from '../../clients/chain/chain-read-breaker';
import type { Env } from '../../common/config/env.schema';
import type { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { BetsService } from './bets.service';

/** 조회 기준으로 고정할 블록. */
const BLOCK = 4_242n;
/** DB 이벤트의 온체인 번호. */
const CHAIN_EVENT_ID = '7';
/** 화면 마감 여유(초). `fakeConfig` 가 모든 키에 이 값을 돌려준다. */
const CLOSE_MARGIN_SECONDS = 60;
/** 마감보다 충분히 이른 시각. */
const NOW = new Date('2026-09-05T09:00:00.000Z');

/** 산정 불가 반환값. 컨트랙트는 사유를 구분하지 않는다. */
const UNAVAILABLE: PreviewOdds = {
  available: false,
  netPool: 0n,
  optionPool: 0n,
};

/** `ChainModule` 이 mock 모드에 내려 주는 것과 같은 주소 목록. */
const WATCHED: readonly WatchedAddress[] = [
  { label: 'market', address: 'mock-market' },
  { label: 'token', address: 'mock-token' },
];

/**
 * 체인 조회 포트 테스트 더블.
 *
 * 어댑터 구현체를 import 할 수 없어(`ports-only-no-adapter-import`) 직접 만든다.
 * **수수료 산식을 재현하지 않는다** — 돌려줄 세 값을 그대로 심는다.
 */
class FakeChain implements ChainPort {
  /** 조회 자체가 실패하는 상황(체인 장애) */
  failing = false;
  /** 받은 인자 기록. 요청당 한 번만 물었는지 여기서 본다 */
  readonly previewCalls: {
    marketAddress: string;
    eventId: bigint;
    optionIndex: number;
    blockTag: bigint;
  }[] = [];

  private readonly results = new Map<number, PreviewOdds>();

  seed(optionIndex: number, result: PreviewOdds): void {
    this.results.set(optionIndex, result);
  }

  /** 블록 번호를 몇 번 물었나. 견적 캐시(S15P21A503-472)를 여기서 본다 */
  blockNumberCalls = 0;

  getLatestBlockNumber(): Promise<bigint> {
    this.blockNumberCalls += 1;
    if (this.failing) return Promise.reject(new Error('RPC 끊김'));
    return Promise.resolve(BLOCK);
  }

  previewOdds(
    marketAddress: string,
    eventId: bigint,
    optionIndex: number,
    blockTag: bigint,
  ): Promise<PreviewOdds> {
    this.previewCalls.push({ marketAddress, eventId, optionIndex, blockTag });
    return Promise.resolve(this.results.get(optionIndex) ?? UNAVAILABLE);
  }

  /**
   * 🔴 **견적 경로는 묶음을 쓰지 않는다.** 선택지 하나를 묻는 조회라 묶을 것이 없다
   * (S15P21A503-900 은 목록만 바꿨다).
   *
   * 빈 배열 대신 던지는 이유 — 나중에 이 경로가 묶음으로 바뀌면 **빈 배열은 "배당 없음" 으로
   * 조용히 통과해** 견적이 0 으로 나간다. 그때 스펙이 먼저 깨지는 편이 낫다.
   */
  previewOddsMany(): Promise<PreviewOdds[]> {
    return Promise.reject(new Error('견적 경로는 묶음 조회를 쓰지 않는다'));
  }

  getEvents(): Promise<NormalizedChainEvent[]> {
    return Promise.resolve([]);
  }

  isNonceUsed(): Promise<boolean> {
    return Promise.resolve(false);
  }

  /** 이 스펙은 대사를 돌리지 않는다. 포트를 만족시키기 위한 최소 구현이다. */
  balanceOf(): Promise<bigint> {
    return Promise.resolve(0n);
  }
}

/**
 * 설정 더블.
 *
 * 실제 `ConfigService` 를 세우려면 스키마 전체를 만족하는 env 를 짜야 하는데, 견적 경로가
 * 쓰는 값은 화면 마감 여유 하나뿐이다. 서명 도메인은 이 스펙에서 쓰이지 않는다.
 */
const fakeConfig = {
  get: (key: string) => (key === 'CHAIN_ID' ? 31337 : CLOSE_MARGIN_SECONDS),
} as unknown as ConfigService<Env, true>;

/** 견적 조회가 보는 이벤트 행. 기본은 "열려 있고 온체인" 이다. */
function eventRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 12n,
    chainEventId: CHAIN_EVENT_ID,
    status: 'OPEN',
    closesAt: new Date('2026-09-05T10:00:00.000Z'),
    minBet: 1_000n,
    maxBet: 100_000n,
    options: [{ optionIndex: 0 }, { optionIndex: 1 }],
    ...overrides,
  };
}

function createService(): {
  service: BetsService;
  chain: FakeChain;
  findUnique: jest.Mock;
  groupBy: jest.Mock;
  /** 체인 조회 차단기 (S15P21A503-901). 테스트마다 새 인스턴스다 */
  breaker: ChainReadBreaker;
} {
  const findUnique = jest.fn().mockResolvedValue(eventRow());
  // 기본은 "확정 베팅 없음". 풀이 있는 판은 각 테스트가 심는다.
  const groupBy = jest.fn().mockResolvedValue([]);
  const prisma = {
    bettingEvent: { findUnique },
    bet: { groupBy },
  } as unknown as PrismaService;
  const chain = new FakeChain();
  // 테스트마다 새로 만든다 — 공유하면 한 테스트에서 연 차단이 다음으로 샌다.
  const breaker = new ChainReadBreaker();

  return {
    service: new BetsService(prisma, chain, WATCHED, fakeConfig, breaker),
    chain,
    findUnique,
    groupBy,
    breaker,
  };
}

/** 전체 풀 30000 · 선택지0 에 20000 이 걸린 판(공용 벡터 스냅샷 A와 같은 구성). */
function seedSnapshotA(chain: FakeChain, groupBy: jest.Mock): void {
  groupBy.mockResolvedValue([
    { optionIndex: 0, _sum: { amount: 20_000n } },
    { optionIndex: 1, _sum: { amount: 10_000n } },
  ]);
  chain.seed(0, { available: true, netPool: 28_500n, optionPool: 20_000n });
  chain.seed(1, { available: true, netPool: 28_500n, optionPool: 10_000n });
}

describe('BetsService.getPayoutQuote', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('금액을 풀에 더한 값을 돌려주고 요청값을 되울린다', async () => {
    const { service, chain, groupBy } = createService();
    seedSnapshotA(chain, groupBy);

    const quote = await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 0,
      amount: '5000',
    });

    // 35000 / 25000 → 순풀 33250, 수령 6650. 현재 배당률(14250)로 곱한 7125 가 아니다.
    expect(quote).toEqual({
      eventId: '12',
      optionIndex: 0,
      amount: '5000',
      available: true,
      expectedPayout: '6650',
      oddsBp: '13300',
      oddsBlockNumber: '4242',
    });
  });

  it('요청한 선택지만 한 번 묻는다', async () => {
    const { service, chain, groupBy } = createService();
    seedSnapshotA(chain, groupBy);

    await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 1,
      amount: '5000',
    });

    // 금액 한 글자마다 불리는 경로다. 선택지 수만큼 부르면 타자마다 왕복이 배로 는다.
    expect(chain.previewCalls).toEqual([
      {
        marketAddress: 'mock-market',
        eventId: 7n,
        optionIndex: 1,
        blockTag: BLOCK,
      },
    ]);
  });

  /**
   * 🔴 **연타해도 블록 번호는 한 번만 묻는다** (S15P21A503-472, 감사 BET-14).
   *
   * 견적 한 번에 RPC 왕복이 둘이고 이 경로는 **금액 한 글자마다** 불린다. 캐시가 없으면
   * 타자 수만큼 `eth_blockNumber` 가 나간다.
   *
   * `previewOdds` 는 **매번 불려야 한다** — 금액이 바뀌면 답이 달라지므로 그쪽을 캐시하면
   * 틀린 견적이 나온다. 그래서 둘을 함께 단언한다.
   */
  it('🔴 금액을 연달아 바꿔도 블록 번호는 한 번만 묻는다', async () => {
    const { service, chain, groupBy } = createService();
    seedSnapshotA(chain, groupBy);

    for (const amount of ['1000', '2000', '3000']) {
      await service.getPayoutQuote({ eventId: '12', optionIndex: 0, amount });
    }

    expect(chain.blockNumberCalls).toBe(1);
    expect(chain.previewCalls).toHaveLength(3);
    // 캐시된 번호가 **실재한 블록**이라 풀과 번호가 어긋나지 않는다.
    expect(chain.previewCalls.map((c) => c.blockTag)).toEqual([
      BLOCK,
      BLOCK,
      BLOCK,
    ]);
  });

  /**
   * 🔴 **실패는 캐시에 남기지 않는다** (S15P21A503-472).
   *
   * 남기면 RPC 가 한 번 끊긴 것이 TTL 내내 **모든 견적을 막는다.** 체인이 돌아온 뒤 곧바로
   * 다시 물어야 한다 — `rpc-chain.adapter.ts` 의 배포 검증 캐시가 같은 이유로
   * *"성공만 캐시한다"* 를 택했다(S15P21A503-452).
   */
  it('🔴 블록 번호 조회가 실패하면 그 실패를 캐시하지 않는다', async () => {
    const { service, chain, groupBy } = createService();
    seedSnapshotA(chain, groupBy);

    chain.failing = true;
    const failed = await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 0,
      amount: '5000',
    });
    expect(failed.available).toBe(false);

    // 체인이 돌아왔다. 실패가 캐시돼 있으면 여기서도 견적이 안 나온다.
    chain.failing = false;
    const recovered = await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 0,
      amount: '5000',
    });

    expect(recovered.available).toBe(true);
    expect(recovered.oddsBlockNumber).toBe(BLOCK.toString());
    expect(chain.blockNumberCalls).toBe(2);
  });

  it('확정 베팅만 합친다', async () => {
    const { service, chain, groupBy } = createService();
    seedSnapshotA(chain, groupBy);

    await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 0,
      amount: '5000',
    });

    expect(groupBy).toHaveBeenCalledWith({
      by: ['optionIndex'],
      where: { eventId: 12n, status: 'CONFIRMED' },
      _sum: { amount: true },
    });
  });

  it('아직 아무도 걸지 않은 선택지에도 견적을 낸다', async () => {
    const { service, chain, groupBy } = createService();
    groupBy.mockResolvedValue([{ optionIndex: 0, _sum: { amount: 10_000n } }]);
    chain.seed(0, { available: true, netPool: 9_500n, optionPool: 10_000n });
    // 선택지 1 은 심지 않아 산정 불가로 답한다. DB 에도 그 선택지 베팅이 없으므로
    // "체인이 다른 판을 보고 있다" 가 아니라 진짜 빈 선택지다.

    const quote = await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 1,
      amount: '5000',
    });

    // 15000 / 5000 → 순풀 14250, 수령 14250(2.85배).
    expect(quote.available).toBe(true);
    expect(quote.expectedPayout).toBe('14250');
    expect(quote.oddsBp).toBe('28500');
  });

  it('DB 가 뒤처져 있어도(인덱서 지연) 견적을 낸다', async () => {
    const { service, chain, groupBy } = createService();
    // 체인에는 반영됐지만 아직 CONFIRMED 로 안 넘어온 베팅이 있는 상태.
    groupBy.mockResolvedValue([
      { optionIndex: 0, _sum: { amount: 20_000n } },
      { optionIndex: 1, _sum: { amount: 10_000n } },
    ]);
    chain.seed(0, { available: true, netPool: 38_000n, optionPool: 25_000n });

    const quote = await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 0,
      amount: '5000',
    });

    // 체결될 때마다 견적이 사라지면 안 된다.
    expect(quote.available).toBe(true);
  });

  it('서버 산식이 체인보다 후하면 견적을 내지 않는다', async () => {
    const { service, chain, groupBy } = createService();
    // 컨트랙트 수수료가 10% 로 바뀐 상태. 서버는 여전히 5% 로 계산한다.
    groupBy.mockResolvedValue([
      { optionIndex: 0, _sum: { amount: 20_000n } },
      { optionIndex: 1, _sum: { amount: 10_000n } },
    ]);
    chain.seed(0, { available: true, netPool: 27_000n, optionPool: 20_000n });

    const quote = await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 0,
      amount: '5000',
    });

    expect(quote).toMatchObject({
      available: false,
      expectedPayout: null,
      oddsBp: null,
      oddsBlockNumber: null,
    });
  });

  it('체인이 모르는 풀이 DB 에 있으면 견적을 내지 않는다', async () => {
    const { service, chain, groupBy } = createService();
    // `CHAIN_ADAPTER=mock` 인 로컬 개발이 이 모양이다 — DB 에는 시드 베팅이 있는데
    // 체인은 그 판을 모른다. 없는 풀로 계산하면 분모만 작아져 터무니없이 후해진다.
    groupBy.mockResolvedValue([{ optionIndex: 0, _sum: { amount: 20_000n } }]);
    chain.seed(0, UNAVAILABLE);

    const quote = await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 0,
      amount: '5000',
    });

    expect(quote.available).toBe(false);
  });

  it('체인을 읽지 못하면 500 이 아니라 빈 견적으로 답한다', async () => {
    const { service, chain, groupBy } = createService();
    seedSnapshotA(chain, groupBy);
    chain.failing = true;

    const quote = await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 0,
      amount: '5000',
    });

    // 견적 한 칸 때문에 베팅 창을 통째로 막지 않는다.
    expect(quote.available).toBe(false);
    expect(quote.oddsBlockNumber).toBeNull();
  });

  it('온체인 번호가 아닌 행은 체인에 묻지 않는다', async () => {
    const { service, chain, findUnique } = createService();
    findUnique.mockResolvedValue(eventRow({ chainEventId: 'seed-1' }));

    const quote = await service.getPayoutQuote({
      eventId: '12',
      optionIndex: 0,
      amount: '5000',
    });

    expect(quote.available).toBe(false);
    expect(chain.previewCalls).toHaveLength(0);
  });

  it('접수 API 와 같은 판정으로 마감된 경기를 막는다', async () => {
    const { service, findUnique } = createService();
    findUnique.mockResolvedValue(eventRow({ status: 'SETTLED' }));

    await expect(
      service.getPayoutQuote({
        eventId: '12',
        optionIndex: 0,
        amount: '5000',
      }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.BET_EVENT_CLOSED,
    } satisfies Partial<AppException>);
  });

  it('금액이 범위 밖이면 422 로 막는다', async () => {
    const { service } = createService();

    await expect(
      service.getPayoutQuote({
        eventId: '12',
        optionIndex: 0,
        amount: '999',
      }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.BET_AMOUNT_OUT_OF_RANGE,
    } satisfies Partial<AppException>);
  });

  it('없는 선택지는 400 으로 막는다', async () => {
    const { service } = createService();

    await expect(
      service.getPayoutQuote({
        eventId: '12',
        optionIndex: 5,
        amount: '5000',
      }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_FAILED,
    } satisfies Partial<AppException>);
  });

  it('없는 경기는 404 로 막는다', async () => {
    const { service, findUnique } = createService();
    findUnique.mockResolvedValue(null);

    await expect(
      service.getPayoutQuote({
        eventId: '12',
        optionIndex: 0,
        amount: '5000',
      }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
    } satisfies Partial<AppException>);
  });

  /**
   * 체인 조회 차단기 (S15P21A503-901).
   *
   * 견적도 목록과 **같은 차단기**를 쓴다. 체인이 배당 조회에 죽어 있으면 견적에도 죽어 있어서,
   * 각자 임계까지 백오프를 기다릴 이유가 없다.
   *
   * 여기서도 단언하는 것은 *"빨라졌다"* 가 아니라 **"체인을 안 불렀다"** 다.
   */
  describe('체인 조회 차단기', () => {
    const quote = { eventId: '12', optionIndex: 0, amount: '5000' };

    it('차단이 열리면 체인을 부르지 않고 산정 불가로 답한다', async () => {
      const { service, chain, breaker } = createService();
      // 목록 쪽에서 이미 열린 상황을 그대로 만든다 — 같은 인스턴스를 공유하므로 가능하다.
      for (let i = 0; i < 3; i += 1) breaker.recordFailure();

      const result = await service.getPayoutQuote(quote);

      expect(chain.blockNumberCalls).toBe(0);
      expect(chain.previewCalls).toHaveLength(0);
      expect(result).toMatchObject({ ...quote, available: false });
    });

    it('조회가 연속 실패하면 차단이 열린다', async () => {
      const { service, chain, breaker } = createService();
      chain.failing = true;

      for (let i = 0; i < 3; i += 1) await service.getPayoutQuote(quote);

      expect(breaker.isOpen()).toBe(true);
    });

    /**
     * 🔴 아래에서 견적을 못 내고 돌아가는 경우는 **체인 조회가 아니라 값 판정의 결과**다.
     * 체인은 정상으로 답했으므로 실패로 세면 안 된다 — 데이터가 이상한 이벤트만 몇 번
     * 조회해도 멀쩡한 체인에 차단이 열린다.
     */
    it('체인은 답했는데 견적을 못 내는 경우는 실패로 세지 않는다', async () => {
      const { service, groupBy, breaker } = createService();
      // 체인은 "그 선택지에 아무것도 없다" 는데 DB 에는 확정 베팅이 있다 → 견적 불가.
      groupBy.mockResolvedValue([
        { optionIndex: 0, _sum: { amount: 20_000n } },
      ]);

      for (let i = 0; i < 3; i += 1) await service.getPayoutQuote(quote);

      expect(breaker.isOpen()).toBe(false);
    });
  });
});
