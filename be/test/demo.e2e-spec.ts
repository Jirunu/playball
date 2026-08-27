import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { CHAIN_PORT } from '../src/clients/chain/chain.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';

describe('데모 슬라이스 (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let chain: MockChainAdapter;
  let indexer: IndexerService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    // main.ts 의 setGlobalPrefix 는 여기 적용되지 않는다. 테스트가 직접 맞춰야 한다.
    app.setGlobalPrefix('api/v1');
    await app.init();

    prisma = app.get(PrismaService);
    indexer = app.get(IndexerService);
    // CHAIN_ADAPTER=mock 이므로 팩토리가 MockChainAdapter 를 돌려준다.
    chain = app.get<MockChainAdapter>(CHAIN_PORT);

    await prisma.demoItem.deleteMany({});
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
  });

  afterAll(async () => {
    await app.close();
  });

  it('체인 이벤트가 원장·프로젝션을 거쳐 API 응답까지 이어진다', async () => {
    chain.advanceBlocks(10);
    chain.emit({
      chainId: 31337,
      blockHash: '0xb',
      txHash: '0xtx1',
      logIndex: 0,
      address: 'mock',
      eventName: 'DemoCommitted',
      args: { itemId: 'item-1' },
    });
    chain.advanceBlocks(10);

    await indexer.tick();

    const res = await request(app.getHttpServer())
      .get('/api/v1/demo/items')
      .expect(200);

    // res.body 는 any 다. 무엇을 기대하는지 타입으로 적어두면 lint 도 통과한다.
    const body = res.body as {
      success: boolean;
      data: { id: string; committedCount: number; lastBlock: string }[];
    };

    expect(body).toMatchObject({
      success: true,
      data: [{ id: 'item-1', committedCount: 1 }],
    });
    // bigint 는 number 가 아니라 string 으로 나가야 한다 (정밀도 보존)
    expect(body.data[0].lastBlock).toBe('10');
  });

  it('빈 프로젝션도 봉투를 갖춰 나간다', async () => {
    await prisma.demoItem.deleteMany({});

    const res = await request(app.getHttpServer())
      .get('/api/v1/demo/items')
      .expect(200);

    expect(res.body).toEqual({ success: true, data: [] });
  });
});
