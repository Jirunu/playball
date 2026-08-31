// 인덱서 파이프라인 통합 테스트 — 현재 보류 (인계 대기)
//
// 워킹 스켈레톤(DemoCommitted -> demo_items)을 검증 대상으로 쓰고 있었는데,
// S15P21A503-152 에서 DemoItem 프로젝션이 제거되면서 볼 대상이 사라졌다.
// 프로젝션 핸들러가 0개인 지금은 되살릴 수 없다.
//
// 지우지 않고 남기는 이유: 목 어댑터 배선, safeHead = latest - CHAIN_CONFIRMATIONS
// 산수, 커서를 되돌려 재처리를 강제하는 방법이 아래에 그대로 들어 있다.
// 첫 실제 핸들러(EventCreated)가 들어오면 emit() 의 eventName/args 와
// 프로젝션 단언만 갈아끼우면 된다.
//
// 인계 대상: 인덱서 프로젝션 담당 (1주차 "인덱서: 로그 파싱 + 프로젝션")

describe('IndexerService (통합)', () => {
  it.todo('원장 적재 · 프로젝션 갱신 · 커서 전진이 함께 일어난다');
  it.todo('확정 블록 수만큼 뒤에서 따라간다');
  it.todo('같은 이벤트를 두 번 흘려도 프로젝션이 변하지 않는다');
});

/* ── 이하 DemoCommitted 기준 원본. 핸들러가 생기면 되살린다. ──────────────
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { CHAIN_PORT } from '../src/clients/chain/chain.port';
import { envSchema } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';

describe('IndexerService (통합)', () => {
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
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
      ],
    }).compile();

    indexer = moduleRef.get(IndexerService);
    prisma = moduleRef.get(PrismaService);

    await prisma.demoItem.deleteMany({});
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
  });

  afterEach(async () => {
    await prisma.$disconnect();
  });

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

  it('원장 적재 · 프로젝션 갱신 · 커서 전진이 함께 일어난다', async () => {
    chain.advanceBlocks(10);
    emit('0xtx1', 'item-1');
    emit('0xtx2', 'item-1', 1);
    emit('0xtx3', 'item-2');
    chain.advanceBlocks(10); // safeHead = 20 - 5 = 15

    await indexer.tick();

    await expect(prisma.chainEvent.count()).resolves.toBe(3);
    await expect(
      prisma.demoItem.findUnique({ where: { id: 'item-1' } }),
    ).resolves.toMatchObject({ committedCount: 2 });
    await expect(
      prisma.demoItem.findUnique({ where: { id: 'item-2' } }),
    ).resolves.toMatchObject({ committedCount: 1 });

    const cursor = await prisma.indexerCursor.findFirst();
    expect(cursor?.lastProcessedBlock).toBe(15n);
  });

  it('확정 블록 수만큼 뒤에서 따라간다', async () => {
    chain.advanceBlocks(3); // latest 3, safeHead = -2
    emit('0xtx1', 'item-1');

    await indexer.tick();

    await expect(prisma.chainEvent.count()).resolves.toBe(0);
    await expect(prisma.indexerCursor.count()).resolves.toBe(0);
  });

  it('같은 이벤트를 두 번 흘려도 프로젝션이 변하지 않는다', async () => {
    chain.advanceBlocks(10);
    emit('0xtx1', 'item-1');
    chain.advanceBlocks(10);

    await indexer.tick();
    const after1 = await prisma.demoItem.findUnique({
      where: { id: 'item-1' },
    });

    // 커서를 되돌려 같은 구간을 다시 처리하게 만든다
    await prisma.indexerCursor.updateMany({ data: { lastProcessedBlock: 0n } });
    await indexer.tick();

    await expect(prisma.chainEvent.count()).resolves.toBe(1);
    await expect(
      prisma.demoItem.findUnique({ where: { id: 'item-1' } }),
    ).resolves.toMatchObject({ committedCount: after1?.committedCount ?? 0 });
  });
});
─────────────────────────────────────────────────────────────────────── */
