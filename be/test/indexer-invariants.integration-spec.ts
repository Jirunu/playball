import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { MockFinalityAdapter } from '../src/clients/chain/adapters/mock-finality.adapter';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type WatchedAddress,
} from '../src/clients/chain/chain.port';
import { FINALITY_PORT } from '../src/clients/chain/finality.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';

/**
 * 인덱서의 **안전 장치** 검증 (S15P21A503-258).
 *
 * ## 왜 파일을 나눴나
 *
 * `indexer.integration-spec.ts` 는 원장·커서·멱등을 본다. 여기서 보는 둘은 **환경변수를
 * 바꿔야 도달**한다.
 *
 * | 장치 | 왜 기존 파일로는 못 보나 |
 * |---|---|
 * | 배치 상한 | `INDEXER_BATCH_BLOCKS` 기본값이 500 인데 그 파일은 블록을 10칸만 전진시켜 **상한이 한 번도 안 걸린다** |
 * | 재진입 가드 | 순차 테스트만 있어 겹치는 `tick` 을 아예 만들지 않는다 |
 *
 * 기존 파일의 `beforeEach` 는 `process.env`(`.env.test`)를 그대로 검증한다. 거기에
 * 오버라이드 경로를 끼우면 셋업이 두 갈래가 되므로, 이 파일이 오버라이드 버전을 갖는다.
 *
 * ## 착수 시점 실측
 *
 * 둘 다 지우고 통합 122건을 돌려도 **전부 통과했다.** (변형이 실제로 적용됐는지 치환 전후
 * 개수를 출력해 확인했다.)
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const CHAIN_ID = 31337;
const MARKET = '0xmarket';
const TOKEN = '0xtoken';

const WATCHED: readonly WatchedAddress[] = [
  { label: 'market', address: MARKET },
  { label: 'token', address: TOKEN },
];

const cursorId = (address: string) => `${CHAIN_ID}:${address.toLowerCase()}`;

/**
 * 배치 상한을 **실제로 걸리게** 하려면 값을 낮춰야 한다.
 *
 * 기본값 500 을 그대로 두고 500블록을 전진시켜도 되지만, 값을 낮추는 쪽이 의도가 드러나고
 * 커서가 몇 번에 나눠 전진하는지를 눈으로 셀 수 있다.
 */
const BATCH = 3;
/** `.env.test` 가 정하지 않아 기본값 5 다. 계산을 명시하려고 상수로 둔다. */
const CONFIRMATIONS = 5;

describe('IndexerService 안전 장치 (통합)', () => {
  let indexer: IndexerService;
  let prisma: PrismaService;
  let chain: MockChainAdapter;

  beforeEach(async () => {
    chain = new MockChainAdapter();

    const moduleRef = await Test.createTestingModule({
      imports: [
        // 배치 크기만 덮는다. 헬퍼가 검증을 우회하지 않는 것이 중요하다 —
        // envSchema 를 건너뛰면 운영과 다른 설정으로 도는 테스트가 된다.
        testConfigModule({ INDEXER_BATCH_BLOCKS: String(BATCH) }),
      ],
      providers: [
        IndexerService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
        { provide: WATCHED_ADDRESSES, useValue: WATCHED },
        { provide: FINALITY_PORT, useValue: new MockFinalityAdapter() },
      ],
    }).compile();

    indexer = moduleRef.get(IndexerService);
    prisma = moduleRef.get(PrismaService);

    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
  });

  afterEach(async () => {
    await prisma.$disconnect();
  });

  const marketCursor = async () =>
    (
      await prisma.indexerCursor.findUnique({
        where: { id: cursorId(MARKET) },
      })
    )?.lastProcessedBlock;

  /**
   * ## 배치 상한 — 커서가 확정 머리를 넘지 않는다
   *
   * ```ts
   * to: cursor >= safeHead ? null : bigintMin(cursor + batchBlocks, safeHead)
   * ```
   *
   * `min` 이 `max` 로 바뀌면 `to = cursor + batchBlocks` 가 되어 **커서가 `safeHead` 를
   * 넘어간다.** 리오그 롤백 로직을 만들지 않는 대가로 확정 대기를 둔 설계가 무력화된다.
   *
   * 기존 파일의 커서 단정은 `toBeGreaterThan(0n)` 이라 18이든 16이든 통과한다.
   * **여기서는 정확한 값을 본다.**
   */
  describe('배치 상한', () => {
    /** 블록을 올려 `safeHead` 를 계산 가능한 값으로 고정하고 그 값을 돌려준다. */
    function fixHeight(latest: number): bigint {
      chain.advanceBlocks(latest);
      return BigInt(latest - CONFIRMATIONS);
    }

    it('한 틱에 배치 크기만큼만 전진한다', async () => {
      fixHeight(20); // safeHead = 15

      await indexer.tick();

      expect(await marketCursor()).toBe(BigInt(BATCH));
    });

    it('여러 틱에 걸쳐 배치 크기 단위로 전진한다', async () => {
      fixHeight(20); // safeHead = 15

      const seen: (bigint | undefined)[] = [];
      for (let i = 0; i < 3; i += 1) {
        await indexer.tick();
        seen.push(await marketCursor());
      }

      expect(seen).toEqual([3n, 6n, 9n]);
    });

    /**
     * **이 단정이 `min` → `max` 를 잡는다.**
     *
     * `safeHead = 16`, `BATCH = 3` 이므로 커서가 15 에 닿으면 다음 후보는 18 이다.
     * `min` 이면 16 에서 멈추고, `max` 면 18 로 넘어간다.
     */
    it('확정 머리를 넘지 않는다 — 마지막 틱은 safeHead 에서 멈춘다', async () => {
      const safeHead = fixHeight(21); // 16

      // 넉넉히 돌려 커서를 끝까지 밀어붙인다.
      for (let i = 0; i < 10; i += 1) await indexer.tick();

      expect(await marketCursor()).toBe(safeHead);
    });

    it('머리에 닿은 뒤에는 더 틱해도 움직이지 않는다', async () => {
      fixHeight(21);
      for (let i = 0; i < 10; i += 1) await indexer.tick();
      const settled = await marketCursor();

      await indexer.tick();

      expect(await marketCursor()).toBe(settled);
    });

    it('머리가 자라면 다시 전진한다 — 멈춘 것이 아니다', async () => {
      fixHeight(21);
      for (let i = 0; i < 10; i += 1) await indexer.tick();
      const before = await marketCursor();

      chain.advanceBlocks(10);
      await indexer.tick();

      expect(await marketCursor()).toBe((before ?? 0n) + BigInt(BATCH));
    });
  });

  /**
   * ## 재진입 방지
   *
   * ```ts
   * if (this.running) return;
   * ```
   *
   * 주석이 위험을 적어 두었다 — *"느린 RPC 에서 tick 이 겹치면 커서가 경합한다"*.
   *
   * > **이 블록이 증명하는 것과 못 하는 것.** 두 번째 호출이 **아무 일도 하지 않는다**는
   * > 것까지다. 가드가 없을 때 두 틱이 실제로 어떻게 경합하는지는 보지 않는다 —
   * > 그것은 타이밍에 의존해 재현이 안정적이지 않다.
   */
  describe('재진입 방지', () => {
    it('겹쳐 부르면 커서가 한 번만 전진한다', async () => {
      chain.advanceBlocks(20); // safeHead = 15

      // await 하지 않고 두 개를 띄운다 — 첫 번째가 도는 중에 두 번째가 들어온다.
      const first = indexer.tick();
      const second = indexer.tick();
      await Promise.all([first, second]);

      // 가드가 없으면 두 틱이 같은 구간을 겹쳐 읽고 커서를 두 번 쓴다.
      expect(await marketCursor()).toBe(BigInt(BATCH));
    });

    it('원장도 한 번만 적재된다', async () => {
      chain.advanceBlocks(1);
      chain.emit({
        chainId: CHAIN_ID,
        blockHash: '0xb',
        txHash: '0xtx-overlap',
        logIndex: 0,
        address: MARKET,
        eventName: 'EventCreated',
        args: { sample: '1' },
      });
      chain.advanceBlocks(20);

      await Promise.all([indexer.tick(), indexer.tick()]);

      expect(await prisma.chainEvent.count()).toBe(1);
    });

    it('앞선 틱이 끝난 뒤에는 다시 받는다 — 영구히 잠기지 않는다', async () => {
      chain.advanceBlocks(20);
      await Promise.all([indexer.tick(), indexer.tick()]);
      const afterOverlap = await marketCursor();

      await indexer.tick();

      expect(await marketCursor()).toBe((afterOverlap ?? 0n) + BigInt(BATCH));
    });
  });
});
