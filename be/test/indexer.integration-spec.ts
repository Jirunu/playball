import { Logger } from '@nestjs/common';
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
import { HANDLERS } from '../src/indexer/handlers';
import { IndexerService } from '../src/indexer/indexer.service';
import {
  MARKET_EVENTS,
  TOKEN_EVENTS,
} from '../src/clients/chain/watched-events';

// 인덱서 파이프라인 통합 테스트.
//
// 프로젝션 핸들러가 아직 0개다(S15P21A503-152 가 데모 프로젝션을 제거). 그래서 여기서
// 검증하는 것은 **원장·커서·멱등**까지다 — 그것이 S15P21A503-157 의 체크리스트다.
// 프로젝션 갱신 단정은 첫 핸들러 티켓이 되살린다 (아래 todo).

const CHAIN_ID = 31337;
const MARKET = '0xmarket';
const TOKEN = '0xtoken';

const WATCHED: readonly WatchedAddress[] = [
  { label: 'market', address: MARKET },
  { label: 'token', address: TOKEN },
];

// 커서 키 규칙은 indexer.service 가 소문자로 정규화한다.
const cursorId = (address: string) => `${CHAIN_ID}:${address.toLowerCase()}`;

describe('IndexerService (통합)', () => {
  let indexer: IndexerService;
  let prisma: PrismaService;
  let chain: MockChainAdapter;
  let finality: MockFinalityAdapter;

  beforeEach(async () => {
    chain = new MockChainAdapter();
    // 기본값이 `null` — 목 체인에는 `finalized` 태그가 없다. 그래서 아래 대부분의
    // 테스트는 전환 이전과 같은 `latest − CHAIN_CONFIRMATIONS` 경로를 탄다.
    finality = new MockFinalityAdapter();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        IndexerService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
        { provide: WATCHED_ADDRESSES, useValue: WATCHED },
        { provide: FINALITY_PORT, useValue: finality },
      ],
    }).compile();

    indexer = moduleRef.get(IndexerService);
    prisma = moduleRef.get(PrismaService);

    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});

    // 목 어댑터는 emit 시점의 높이에 이벤트를 기록한다. 커서가 0 이면 첫 조회 범위가
    // from = 1 이므로 **블록 0 에 심은 이벤트는 영원히 읽히지 않는다.**
    // 한 칸 전진시켜 두면 이후 emit 이 모두 블록 1 에 들어간다.
    chain.advanceBlocks(1);
  });

  afterEach(async () => {
    await prisma.$disconnect();
  });

  function emit(
    address: string,
    eventName: string,
    txHash: string,
    logIndex = 0,
  ) {
    chain.emit({
      chainId: CHAIN_ID,
      blockHash: '0xb',
      txHash,
      logIndex,
      address,
      eventName,
      args: { sample: '1' },
    });
  }

  // .env.test 는 CHAIN_CONFIRMATIONS 를 정하지 않아 기본값 5 다.
  // 심어 둔 블록이 safeHead 안쪽으로 들어오도록 충분히 전진시킨 뒤 틱한다.
  async function advanceAndTick(blocks = 10) {
    chain.advanceBlocks(blocks);
    await indexer.tick();
  }

  it('원장 적재와 커서 전진이 함께 일어난다', async () => {
    emit(MARKET, 'EventCreated', '0xtx-a');
    await advanceAndTick();

    await expect(prisma.chainEvent.count()).resolves.toBe(1);

    const cursor = await prisma.indexerCursor.findUnique({
      where: { id: cursorId(MARKET) },
    });
    expect(cursor?.lastProcessedBlock).toBeGreaterThan(0n);
  });

  it('커서가 주소마다 하나씩 생긴다', async () => {
    emit(MARKET, 'EventCreated', '0xtx-m');
    emit(TOKEN, 'Transfer', '0xtx-t');
    await advanceAndTick();

    const cursors = await prisma.indexerCursor.findMany({
      orderBy: { id: 'asc' },
    });

    expect(cursors.map((c) => c.id).sort()).toEqual(
      [cursorId(MARKET), cursorId(TOKEN)].sort(),
    );
  });

  it('두 주소의 커서가 독립적으로 전진한다', async () => {
    emit(MARKET, 'EventCreated', '0xtx-m');
    emit(TOKEN, 'Transfer', '0xtx-t');
    await advanceAndTick();

    // market 커서만 0 으로 되돌려 재처리를 강제한다.
    await prisma.indexerCursor.update({
      where: { id: cursorId(MARKET) },
      data: { lastProcessedBlock: 0n },
    });
    const tokenBefore = await prisma.indexerCursor.findUnique({
      where: { id: cursorId(TOKEN) },
    });

    await indexer.tick();

    const marketAfter = await prisma.indexerCursor.findUnique({
      where: { id: cursorId(MARKET) },
    });
    const tokenAfter = await prisma.indexerCursor.findUnique({
      where: { id: cursorId(TOKEN) },
    });

    // 되돌린 쪽은 다시 전진했고, 건드리지 않은 쪽은 그대로다.
    expect(marketAfter?.lastProcessedBlock).toBeGreaterThan(0n);
    expect(tokenAfter?.lastProcessedBlock).toBe(
      tokenBefore?.lastProcessedBlock,
    );
  });

  it('확정 블록 수만큼 뒤에서 따라간다', async () => {
    // 블록 높이가 CHAIN_CONFIRMATIONS(5) 이하면 safeHead 가 0 이하라 아무것도 처리하지 않는다.
    // beforeEach 가 1 칸 전진시켰으므로 여기서 3 칸 더 해도 높이는 4 다.
    emit(MARKET, 'EventCreated', '0xtx-early');
    chain.advanceBlocks(3);
    await indexer.tick();

    await expect(prisma.chainEvent.count()).resolves.toBe(0);
    await expect(prisma.indexerCursor.count()).resolves.toBe(0);

    // 머리가 충분히 자라면 같은 이벤트가 들어온다.
    await advanceAndTick(10);
    await expect(prisma.chainEvent.count()).resolves.toBe(1);
  });

  /**
   * safeHead 를 `finalized` 태그에서 얻는다 (S15P21A503-509).
   *
   * 두 규칙이 **서로 다른 값**을 내는 상황을 만들어 어느 쪽을 따랐는지 정확값으로 잠근다 —
   * 높이 20 · `finalized` 10 · 확인 수 5 이면 태그 규칙은 10, 옛 규칙은 15 다.
   */
  describe('safeHead 규칙', () => {
    /** 블록 5 와 12 에 이벤트를 하나씩 심고 높이를 20 으로 올린다. */
    function seedAcrossBoundary(): void {
      chain.advanceBlocks(4); // 높이 5 (beforeEach 가 1 칸 올려 두었다)
      emit(MARKET, 'EventCreated', '0xtx-below');
      chain.advanceBlocks(7); // 높이 12
      emit(MARKET, 'BetPlaced', '0xtx-above');
      chain.advanceBlocks(8); // 높이 20
    }

    /** market 커서의 현재 값. 행이 없으면 `undefined` */
    async function marketCursor(): Promise<bigint | undefined> {
      const row = await prisma.indexerCursor.findUnique({
        where: { id: cursorId(MARKET) },
      });
      return row?.lastProcessedBlock;
    }

    it('FINALIZED — finalized 까지만 읽는다. 확인 수 마진이 아니다', async () => {
      finality.setFinalizedHead({ kind: 'FINALIZED', blockNumber: 10n });
      seedAcrossBoundary();

      await indexer.tick();

      // 옛 규칙(latest − 5 = 15)이었다면 둘 다 들어오고 커서가 15 였다.
      expect(await marketCursor()).toBe(10n);
      await expect(prisma.chainEvent.count()).resolves.toBe(1);
      await expect(
        prisma.chainEvent.findFirst({ where: { txHash: '0xtx-above' } }),
      ).resolves.toBeNull();
    });

    it('UNSUPPORTED — 태그를 주지 않는 노드에서는 확인 수 마진으로 폴백한다', async () => {
      finality.setFinalizedHead({ kind: 'UNSUPPORTED' });
      seedAcrossBoundary();

      await indexer.tick();

      expect(await marketCursor()).toBe(15n);
      await expect(prisma.chainEvent.count()).resolves.toBe(2);
    });

    /**
     * 🔴 **`UNSUPPORTED` 와 갈리는 지점이다.** 태그를 주는 노드의 일시적 조회 실패인데
     * 폴백으로 내려가면 그 틱이 `latest − 5 = 15` 까지 읽어 **확정 전 블록으로 프로젝션을
     * 만든다** — 509 가 없애려던 노출이 딱 그 순간 되살아난다. 그래서 보류다.
     *
     * 위 `UNSUPPORTED` 스펙과 **같은 체인 상태에서 결과가 달라야** 한다. 두 스펙이 짝이고,
     * 둘을 하나로 뭉개는 구현은 이 스펙에서 15 를 내며 깨진다.
     */
    it('UNKNOWN — 폴백하지 않고 이번 틱을 건너뛴다', async () => {
      finality.setFinalizedHead({ kind: 'UNKNOWN' });
      seedAcrossBoundary();

      await indexer.tick();

      expect(await marketCursor()).toBeUndefined();
      await expect(prisma.chainEvent.count()).resolves.toBe(0);
    });

    /** 보류는 영구 정지가 아니다 — 태그가 돌아오면 그 틱에 그대로 따라잡는다. */
    it('UNKNOWN 뒤에 태그가 돌아오면 그때 따라잡는다', async () => {
      finality.setFinalizedHead({ kind: 'UNKNOWN' });
      seedAcrossBoundary();
      await indexer.tick();

      finality.setFinalizedHead({ kind: 'FINALIZED', blockNumber: 10n });
      await indexer.tick();

      expect(await marketCursor()).toBe(10n);
      await expect(prisma.chainEvent.count()).resolves.toBe(1);
    });

    /**
     * 🔴 이 티켓이 없애려는 노출이 바로 이 지점이다. 체인 머리가 자라도 `finalized` 가
     * 멈춰 있으면 커서도 멈춘다 — **확정되지 않은 블록으로 프로젝션을 만들지 않는다.**
     */
    it('finalized 가 멈춰 있으면 머리가 자라도 커서가 전진하지 않는다', async () => {
      finality.setFinalizedHead({ kind: 'FINALIZED', blockNumber: 10n });
      seedAcrossBoundary();
      await indexer.tick();
      const loaded = await prisma.chainEvent.count();

      chain.advanceBlocks(10); // 높이 30 — 옛 규칙이면 25 까지 읽는다
      emit(MARKET, 'EventCreated', '0xtx-later');
      await indexer.tick();

      expect(await marketCursor()).toBe(10n);
      await expect(prisma.chainEvent.count()).resolves.toBe(loaded);
    });
  });

  it('원장은 append-only — 재처리해도 건수가 늘지 않는다', async () => {
    emit(MARKET, 'EventCreated', '0xtx-a');
    emit(MARKET, 'BetPlaced', '0xtx-a', 1); // 같은 트랜잭션의 두 번째 로그
    await advanceAndTick();

    const before = await prisma.chainEvent.count();
    expect(before).toBe(2);

    // 두 커서를 모두 되돌려 전 구간을 다시 흘린다.
    await prisma.indexerCursor.updateMany({ data: { lastProcessedBlock: 0n } });
    await indexer.tick();

    // @@unique([chainId, txHash, logIndex]) + skipDuplicates 가 중복을 막는다.
    await expect(prisma.chainEvent.count()).resolves.toBe(before);
  });

  it('같은 블록 안에서는 logIndex 오름차순으로 적재된다', async () => {
    // 순서가 뒤바뀌면 replay 결과가 폴러 결과와 달라진다.
    emit(MARKET, 'EventSettled', '0xtx-order', 2);
    emit(MARKET, 'BetPlaced', '0xtx-order', 0);
    emit(MARKET, 'BetRejected', '0xtx-order', 1);
    await advanceAndTick();

    const rows = await prisma.chainEvent.findMany({
      orderBy: [{ blockNumber: 'asc' }, { logIndex: 'asc' }],
    });

    expect(rows.map((r) => r.logIndex)).toEqual([0, 1, 2]);
    expect(rows.map((r) => r.eventName)).toEqual([
      'BetPlaced',
      'BetRejected',
      'EventSettled',
    ]);
  });

  it('이벤트 전 종류가 원장에 적재된다', async () => {
    // S15P21A503-157 의 완료 기준.
    // 시나리오(정상·거절·취소 조합)는 S15P21A503-158 의 몫이고,
    // 여기서는 종류별 한 건씩으로 "전 종류가 통과한다" 만 본다.
    MARKET_EVENTS.forEach((name, i) => {
      emit(MARKET, name, `0xtx-market-${i}`);
    });
    TOKEN_EVENTS.forEach((name, i) => {
      emit(TOKEN, name, `0xtx-token-${i}`);
    });

    await advanceAndTick();

    const rows = await prisma.chainEvent.findMany();
    const names = new Set(rows.map((r) => r.eventName));

    for (const name of [...MARKET_EVENTS, ...TOKEN_EVENTS]) {
      expect(names).toContain(name);
    }
    expect(rows).toHaveLength(MARKET_EVENTS.length + TOKEN_EVENTS.length);

    // 주소도 함께 보존돼야 어느 컨트랙트의 로그인지 되짚을 수 있다.
    expect(rows.filter((r) => r.address === MARKET)).toHaveLength(
      MARKET_EVENTS.length,
    );
    expect(rows.filter((r) => r.address === TOKEN)).toHaveLength(
      TOKEN_EVENTS.length,
    );
  });

  it('이벤트가 없어도 커서는 전진하고, 할 일이 없으면 그대로다', async () => {
    // 폴러는 이벤트가 없는 구간도 지나가며 전진한다 — 그래서 커서 > 원장 마지막 블록이 정상이다.
    await advanceAndTick(10);

    const cursors = await prisma.indexerCursor.findMany();
    expect(cursors).toHaveLength(2);

    // 같은 높이에서 다시 틱하면 할 일이 없다. 커서가 그대로여야 한다.
    const before = cursors.map((c) => c.lastProcessedBlock);
    await indexer.tick();
    const after = (
      await prisma.indexerCursor.findMany({ orderBy: { id: 'asc' } })
    ).map((c) => c.lastProcessedBlock);

    expect(after).toEqual(before.sort());
  });

  // 첫 프로젝션 핸들러가 들어왔다 (S15P21A503-178, EventCreated).
  //
  // 이 파일이 보는 것은 **원장·커서·멱등**이고, 프로젝션 결합 단정은 핸들러별 스펙이
  // 맡는 것으로 갈랐다 — 여기에 도메인을 끌어들이면 이 파일이 핸들러가 늘 때마다
  // 커진다. `같은 이벤트를 두 번 흘려도 프로젝션이 변하지 않는다` 는
  // `event-created.integration-spec.ts` 의 `같은 로그를 두 번 흘려도 행이 늘지 않는다`
  // 로 갔다.
  //
  // 배치 상한·재진입 가드는 `indexer-invariants.integration-spec.ts` 로 갔다 —
  // 환경변수를 바꿔야 도달하는 것들이라 셋업이 다르다 (S15P21A503-258).

  /**
   * 원장 적재 · 프로젝션 갱신 · 커서 전진이 **한 트랜잭션**임을 본다.
   *
   * ## 이 테스트는 "쓸 수 없다" 고 적혀 있었다
   *
   * S15P21A503-178 이 이 자리에 `it.todo` 를 남기며 *"핸들러가 설계상 던지지 않으므로
   * 롤백을 일으킬 지점이 커서 upsert 쪽뿐이고, 그것을 실패시키는 방법이 아직 없다"* 고
   * 적었다. **운영 핸들러만 생각한 판단이었다.**
   *
   * `HANDLERS` 는 `const` 바인딩이지만 **객체 내용은 변경 가능**하고, `tick()` 은
   * `try/finally` 뿐 `catch` 가 없어 예외가 밖으로 나간다 — `indexer.scheduler.spec.ts` 의
   * *"한 틱이 실패해도 폴러가 죽지 않는다"* 가 그 증거다. 그래서 던지는 핸들러를 끼우면
   * 롤백 지점이 생긴다.
   *
   * ## 왜 롤백이 중요한가
   *
   * 원장만 남고 커서가 안 움직이면 다음 틱이 같은 구간을 다시 읽는다 — 원장의 UNIQUE 가
   * 중복을 막으므로 무해하다. 반대로 **커서만 전진하고 원장이 비면 그 구간은 영영
   * 유실된다.** 둘이 함께 커밋되는 것이 그것을 막는다.
   */
  it('핸들러가 던지면 원장 적재와 커서 전진이 함께 롤백된다', async () => {
    // 레지스트리는 모듈 전역이다. finally 로 반드시 되돌린다 —
    // 남기면 다른 스펙이 이 핸들러를 물고 돈다.
    HANDLERS['BoomEvent'] = () => Promise.reject(new Error('boom'));

    try {
      emit(MARKET, 'BoomEvent', '0xtx-boom');

      await expect(advanceAndTick()).rejects.toThrow('boom');

      await expect(prisma.chainEvent.count()).resolves.toBe(0);
      await expect(prisma.indexerCursor.count()).resolves.toBe(0);
    } finally {
      delete HANDLERS['BoomEvent'];
    }
  });

  // 위 테스트가 레지스트리를 되돌렸는지 확인한다. 안 되돌렸으면 이 이벤트에서 또 던진다.
  it('던지는 핸들러를 걷어낸 뒤에는 정상으로 돌아온다', async () => {
    emit(MARKET, 'BoomEvent', '0xtx-after-boom');

    await advanceAndTick();

    // 핸들러가 없는 이벤트는 원장에만 쌓이고 건너뛰어진다 — 그것이 정상 동작이다.
    await expect(prisma.chainEvent.count()).resolves.toBe(1);
  });
});

/**
 * INDEXER_START_BLOCK — 커서가 없을 때의 시작점 (S15P21A503-368).
 *
 * 이 설정이 없던 동안 커서가 없으면 무조건 블록 1 부터 훑었다. 로컬 hardhat 은 블록이
 * 몇 개뿐이라 문제가 없었지만, Amoy 배포 블록은 47,108,374 다. 500 블록씩 94,217 틱,
 * 약 78시간이 걸리고 그 전에 공개 RPC 가 차단한다. **그러면 이벤트를 하나도 잡지 못하는데
 * 에러도 로그도 나지 않는다.**
 *
 * 위 describe 는 이 값을 주지 않으므로 기본값 1 로 돈다 — 즉 **기존 27건이 곧 하위 호환
 * 회귀 테스트**다. 여기서는 값을 준 경우만 본다.
 */
describe('IndexerService — INDEXER_START_BLOCK (통합)', () => {
  const START_BLOCK = 500;

  let indexer: IndexerService;
  let prisma: PrismaService;
  let chain: MockChainAdapter;
  let warnSpy: jest.SpyInstance;

  beforeEach(async () => {
    process.env['INDEXER_START_BLOCK'] = String(START_BLOCK);
    chain = new MockChainAdapter();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        IndexerService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
        { provide: WATCHED_ADDRESSES, useValue: WATCHED },
        // 태그가 없는 노드 — safeHead 가 `latest − CHAIN_CONFIRMATIONS` 로 잡힌다.
        // 이 describe 가 보는 것은 시작 블록이고 safeHead 규칙이 아니다.
        { provide: FINALITY_PORT, useValue: new MockFinalityAdapter() },
      ],
    }).compile();

    indexer = moduleRef.get(IndexerService);
    prisma = moduleRef.get(PrismaService);

    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});

    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(async () => {
    warnSpy.mockRestore();
    delete process.env['INDEXER_START_BLOCK'];
    await prisma.$disconnect();
  });

  /**
   * 🔴 이 테스트가 이 티켓의 본질이다.
   *
   * "시작 블록부터 읽는다" 만 단정하면 블록 1 부터 읽는 구현도 통과한다(1 부터 읽으면
   * 시작 블록 이후 이벤트도 당연히 포함되므로). 그래서 **시작 블록 이전 이벤트가
   * 읽히지 않는 것**을 함께 본다 — 그것이 78시간 스캔을 막는 실제 성질이다.
   */
  it('커서가 없으면 시작 블록부터 읽고, 그 이전 이벤트는 건너뛴다', async () => {
    chain.advanceBlocks(10);
    chain.emit({
      chainId: CHAIN_ID,
      blockHash: '0xb',
      txHash: '0xtx-before-start',
      logIndex: 0,
      address: MARKET,
      eventName: 'EventCreated',
      args: { sample: '1' },
    });

    chain.advanceBlocks(START_BLOCK + 90 - 10);
    chain.emit({
      chainId: CHAIN_ID,
      blockHash: '0xb',
      txHash: '0xtx-after-start',
      logIndex: 0,
      address: MARKET,
      eventName: 'EventCreated',
      args: { sample: '1' },
    });

    chain.advanceBlocks(10);
    await indexer.tick();

    const rows = await prisma.chainEvent.findMany({ select: { txHash: true } });
    expect(rows.map((r) => r.txHash)).toEqual(['0xtx-after-start']);
  });

  it('커서가 이미 있으면 시작 블록을 무시한다', async () => {
    await prisma.indexerCursor.create({
      data: { id: cursorId(MARKET), lastProcessedBlock: 5n },
    });

    chain.advanceBlocks(10);
    chain.emit({
      chainId: CHAIN_ID,
      blockHash: '0xb',
      txHash: '0xtx-from-cursor',
      logIndex: 0,
      address: MARKET,
      eventName: 'EventCreated',
      args: { sample: '1' },
    });

    chain.advanceBlocks(10);
    await indexer.tick();

    // 저장된 커서(5)가 이겼다면 블록 10 의 이벤트가 읽힌다.
    // 시작 블록(500)이 이겼다면 읽히지 않는다.
    const rows = await prisma.chainEvent.findMany({ select: { txHash: true } });
    expect(rows.map((r) => r.txHash)).toEqual(['0xtx-from-cursor']);
  });

  /**
   * 큰 값을 넣어 둔 채 로컬로 되돌렸을 때다. 인덱싱이 멈추는 것 자체는 막을 수 없지만,
   * **침묵하지 않는 것**이 이 경고의 목적이다 — 420 에서 고친 `CHAIN_CONFIRMATIONS` 가
   * 정확히 이 성질 때문에 오래 숨어 있었다.
   */
  it('시작 블록이 체인 머리보다 앞서면 경고를 남기고 아무것도 읽지 않는다', async () => {
    chain.advanceBlocks(20); // safeHead = 15 (확정 5) ≪ 시작 블록 500

    await indexer.tick();

    await expect(prisma.chainEvent.count()).resolves.toBe(0);
    await expect(prisma.indexerCursor.count()).resolves.toBe(0);

    expect(warnSpy).toHaveBeenCalled();
    const messages = warnSpy.mock.calls
      .map((call) => String((call as unknown[])[0]))
      .join('\n');
    expect(messages).toContain('INDEXER_START_BLOCK=500');
    expect(messages).toContain('safeHead');
  });

  it('정상 운영 중 커서가 머리를 따라잡아도 경고하지 않는다', async () => {
    await prisma.indexerCursor.create({
      data: { id: cursorId(MARKET), lastProcessedBlock: 5n },
    });
    await prisma.indexerCursor.create({
      data: { id: cursorId(TOKEN), lastProcessedBlock: 5n },
    });

    chain.advanceBlocks(10); // safeHead = 5 — 커서와 같다(따라잡은 상태)

    await indexer.tick();

    expect(warnSpy).not.toHaveBeenCalled();
  });
});
