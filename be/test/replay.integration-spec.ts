// replay 통합 테스트 — 현재 보류 (인계 대기)
//
// 워킹 스켈레톤(DemoCommitted -> demo_items)을 검증 대상으로 쓰고 있었는데,
// S15P21A503-152 에서 DemoItem 프로젝션이 제거되면서 볼 대상이 사라졌다.
// 여섯 단언 중 다섯이 프로젝션 결과를 봐야 성립하므로, 핸들러가 0개인
// 지금은 껍데기만 남는다. 그래서 되살리지 않고 통째로 보류한다.
//
// 지우지 않고 남기는 이유: 여기 들어 있는 검증 기법이 다시 만들기 비싸다.
//   - 프로젝션을 고의로 망가뜨린 뒤 원장만으로 복구되는지 보는 방법
//   - 커서 > 원장 마지막 블록 이 정상 상태임을 못박는 단언
//   - 원장을 블록 역순으로 직접 INSERT 해서 정렬 로직에 이빨을 남기는 트릭
//     (폴러가 만든 원장은 항상 정렬돼 있어서 정렬 버그를 못 잡는다)
//
// 인계 대상: 인덱서 프로젝션 담당 (1주차 "인덱서: 로그 파싱 + 프로젝션")

describe('ReplayService (통합)', () => {
  it.todo('프로젝션을 지우고 replay 하면 폴러가 만든 것과 같아진다');
  it.todo('replay 를 두 번 돌려도 결과가 같다');
  it.todo('프로젝션이 망가진 뒤에도 원장만으로 복구된다');
  it.todo('커서를 건드리지 않는다');
  it.todo('원장이 블록 역순으로 쌓여 있어도 블록 순서대로 재생한다');
  it.todo('핸들러가 없는 이벤트는 건너뛴다');
});

/* ── 이하 DemoCommitted 기준 원본. 핸들러가 생기면 되살린다. ──────────────
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { CHAIN_PORT } from '../src/clients/chain/chain.port';
import { envSchema } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';
import { ReplayService } from '../src/indexer/replay/replay.service';

// 프로젝션 스냅샷 — 비교 대상이 되는 "정답" 이다.
type Snapshot = { id: string; committedCount: number; lastBlock: string }[];

describe('ReplayService (통합)', () => {
  let replay: ReplayService;
  let indexer: IndexerService;
  let prisma: PrismaService;
  let chain: MockChainAdapter;

  beforeEach(async () => {
    chain = new MockChainAdapter();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (c) => envSchema.parse(c),
        }),
      ],
      providers: [
        IndexerService,
        ReplayService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
      ],
    }).compile();

    replay = moduleRef.get(ReplayService);
    indexer = moduleRef.get(IndexerService);
    prisma = moduleRef.get(PrismaService);

    await prisma.demoItem.deleteMany({});
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
  });

  afterEach(async () => {
    await prisma.$disconnect();
  });

  async function snapshot(): Promise<Snapshot> {
    const rows = await prisma.demoItem.findMany({ orderBy: { id: 'asc' } });
    return rows.map((r) => ({
      id: r.id,
      committedCount: r.committedCount,
      lastBlock: r.lastBlock.toString(),
    }));
  }

  function emit(txHash: string, itemId: string, logIndex = 0) {
    chain.emit({
      chainId: 31337,
      blockHash: '0xb',
      txHash,
      logIndex,
      address: 'mock',
      eventName: 'DemoCommitted',
      args: { itemId },
    });
  }

  // 여러 블록에 걸쳐, 같은 블록 안에서는 logIndex 가 뒤섞이도록 심는다.
  async function seed() {
    chain.advanceBlocks(10);
    emit('0xtx2', 'item-1', 1);
    emit('0xtx1', 'item-1', 0);
    chain.advanceBlocks(3);
    emit('0xtx3', 'item-2', 0);
    emit('0xtx4', 'item-1', 1);
    chain.advanceBlocks(10);

    await indexer.tick();
  }

  it('프로젝션을 지우고 replay 하면 폴러가 만든 것과 같아진다', async () => {
    await seed();
    const before = await snapshot();
    expect(before).toEqual([
      { id: 'item-1', committedCount: 3, lastBlock: '13' },
      { id: 'item-2', committedCount: 1, lastBlock: '13' },
    ]);

    const result = await replay.run();

    expect(result).toEqual({ total: 4, applied: 4, skipped: 0, kept: 0 });
    await expect(snapshot()).resolves.toEqual(before);
  });

  it('replay 를 두 번 돌려도 결과가 같다', async () => {
    await seed();
    const before = await snapshot();

    await replay.run();
    await replay.run();

    await expect(snapshot()).resolves.toEqual(before);
  });

  it('프로젝션이 망가진 뒤에도 원장만으로 복구된다', async () => {
    await seed();
    const before = await snapshot();

    // 누군가 프로젝션을 직접 건드린 상황을 만든다
    await prisma.demoItem.update({
      where: { id: 'item-1' },
      data: { committedCount: 999, lastBlock: 0n },
    });
    await prisma.demoItem.deleteMany({ where: { id: 'item-2' } });

    await replay.run();

    await expect(snapshot()).resolves.toEqual(before);
  });

  it('커서를 건드리지 않는다', async () => {
    await seed();
    const before = await prisma.indexerCursor.findFirst();
    expect(before?.lastProcessedBlock).toBe(18n); // safeHead = 23 - 5

    await replay.run();

    const after = await prisma.indexerCursor.findFirst();
    // 원장 마지막 블록(13)이 아니라 폴러가 읽은 지점(18)이 유지돼야 한다.
    expect(after?.lastProcessedBlock).toBe(18n);
  });

  // 폴러는 정렬해서 넣으므로 삽입 순서와 블록 순서가 늘 같다.
  // 그래서 폴러로 만든 원장만으로는 정렬 로직이 검증되지 않는다 —
  // 원장을 직접, 블록 역순으로 써서 정렬에 이빨을 남긴다.
  it('원장이 블록 역순으로 쌓여 있어도 블록 순서대로 재생한다', async () => {
    const base = {
      chainId: 31337,
      blockHash: '0xb',
      address: 'mock',
      eventName: 'DemoCommitted',
      args: { itemId: 'item-1' },
    };
    // 나중 블록을 먼저 삽입한다 (id 는 20 -> 10 순서가 된다)
    await prisma.chainEvent.create({
      data: { ...base, blockNumber: 20n, txHash: '0xlate', logIndex: 0 },
    });
    await prisma.chainEvent.create({
      data: { ...base, blockNumber: 10n, txHash: '0xearly', logIndex: 0 },
    });

    await replay.run();

    // 삽입 순서대로 흘리면 마지막이 블록 10 이라 lastBlock 이 '10' 이 된다.
    await expect(snapshot()).resolves.toEqual([
      { id: 'item-1', committedCount: 2, lastBlock: '20' },
    ]);
  });

  it('핸들러가 없는 이벤트는 건너뛴다', async () => {
    chain.advanceBlocks(10);
    chain.emit({
      chainId: 31337,
      blockHash: '0xb',
      txHash: '0xtxUnknown',
      logIndex: 0,
      address: 'mock',
      eventName: 'NotYetImplemented',
      args: {},
    });
    emit('0xtx1', 'item-1');
    chain.advanceBlocks(10);
    await indexer.tick();

    const result = await replay.run();

    expect(result).toEqual({ total: 2, applied: 1, skipped: 1, kept: 0 });
    await expect(snapshot()).resolves.toEqual([
      { id: 'item-1', committedCount: 1, lastBlock: '10' },
    ]);
  });
});
─────────────────────────────────────────────────────────────────────── */
