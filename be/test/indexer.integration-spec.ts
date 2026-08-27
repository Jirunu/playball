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
