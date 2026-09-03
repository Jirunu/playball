import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { MockRelayerTxAdapter } from '../src/clients/chain/adapters/mock-relayer-tx.adapter';
import { RELAYER_TX_PORT } from '../src/clients/chain/relayer-tx.port';
import { envSchema } from '../src/common/config/env.schema';
import { PrismaModule } from '../src/common/prisma/prisma.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RelayerService } from '../src/relayer/relayer.service';

const TEST_USER_LOGIN = 'relayer-integration-user';
const TEST_WALLET = '0x1111111111111111111111111111111111111111';
const TEST_CHAIN_EVENT_ID = '999901';

describe('RelayerService 통합 테스트 (Real DB on port 5443)', () => {
  let prisma: PrismaService;
  let relayerService: RelayerService;
  let mockRelayerTx: MockRelayerTxAdapter;

  let testUserId: bigint;
  let testEventId: bigint;

  beforeAll(async () => {
    mockRelayerTx = new MockRelayerTxAdapter(31337);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () =>
            envSchema.parse({
              NODE_ENV: 'test',
              DATABASE_URL: 'postgresql://test:test@localhost:5443/app_test',
              CHAIN_ADAPTER: 'mock',
              CHAIN_ID: '31337',
              CLOSE_MARGIN_SECONDS: '15',
              WALLET_CHALLENGE_SECRET:
                'test-only-wallet-challenge-secret-not-a-real-value',
              JWT_SECRET: 'test-only-jwt-secret-not-a-real-value-do-not-reuse',
              AI_ADAPTER: 'fallback',
              RELAYER_BATCH_SIZE: '2',
              RELAYER_MAX_WAIT_MS: '5000',
              RELAYER_EXPIRY_MARGIN_SECONDS: '10',
            }),
        }),
        PrismaModule,
      ],
      providers: [
        RelayerService,
        {
          provide: RELAYER_TX_PORT,
          useValue: mockRelayerTx,
        },
      ],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    relayerService = moduleRef.get(RelayerService);

    await cleanUp();

    // 1. 유저 생성
    const user = await prisma.user.create({
      data: {
        loginId: TEST_USER_LOGIN,
        passwordHash: 'dummy',
        nickname: 'RelayerTester',
        role: 'USER',
        walletAddress: TEST_WALLET,
        pointBalance: 10000n,
        address: '서울시 강남구',
        email: 'relayer@example.com',
        phone: '01012345678',
      },
    });
    testUserId = user.id;

    // 2. 이벤트 생성
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: TEST_CHAIN_EVENT_ID,
        metadataHash: '0x' + 'ab'.repeat(32),
        title: '릴레이어 테스트 경기',
        description: '설명',
        category: 'KBO',
        status: 'OPEN',
        startsAt: new Date('2026-09-10T09:00:00.000Z'),
        closesAt: new Date('2026-09-10T12:00:00.000Z'),
        minBet: 100n,
        maxBet: 10000n,
        createdBy: testUserId,
        chainId: 31337,
        txHash: '0xeventcreate001',
        logIndex: 0,
        blockNumber: 100n,
        options: {
          create: [
            {
              optionIndex: 0,
              label: '팀 A',
              chainId: 31337,
              txHash: '0xeventcreate001',
              logIndex: 0,
              blockNumber: 100n,
            },
            {
              optionIndex: 1,
              label: '팀 B',
              chainId: 31337,
              txHash: '0xeventcreate001',
              logIndex: 1,
              blockNumber: 100n,
            },
          ],
        },
      },
    });
    testEventId = event.id;
  });

  afterAll(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.bet.deleteMany({
      where: {
        OR: [
          {
            walletAddress: {
              in: [TEST_WALLET, '0x2222222222222222222222222222222222222222'],
            },
          },
          { user: { loginId: { startsWith: TEST_USER_LOGIN } } },
        ],
      },
    });
    await prisma.txBatch.deleteMany({});
    await prisma.user.deleteMany({
      where: {
        loginId: { not: TEST_USER_LOGIN, startsWith: TEST_USER_LOGIN },
      },
    });
    mockRelayerTx.calls.length = 0;
  });

  async function cleanUp() {
    await prisma.bet.deleteMany({
      where: {
        OR: [
          {
            walletAddress: {
              in: [TEST_WALLET, '0x2222222222222222222222222222222222222222'],
            },
          },
          { user: { loginId: { startsWith: TEST_USER_LOGIN } } },
        ],
      },
    });
    await prisma.txBatch.deleteMany({});
    await prisma.bettingOption.deleteMany({
      where: { event: { chainEventId: TEST_CHAIN_EVENT_ID } },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: TEST_CHAIN_EVENT_ID },
    });
    await prisma.user.deleteMany({
      where: { loginId: { startsWith: TEST_USER_LOGIN } },
    });
  }

  it('만료 임박(10초 이내) 베팅은 REJECTED 처리하고 포인트를 복구한다', async () => {
    const now = new Date('2026-09-03T12:00:00.000Z');

    // 유저 초기 잔액 10000
    await prisma.user.update({
      where: { id: testUserId },
      data: { pointBalance: 10000n },
    });

    // 5초 뒤 만료되는 베팅 생성 (10초 마진 내)
    const bet = await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 3000n,
        status: 'QUEUED',
        signature: '0xdeadlinesig',
        nonce: '70001',
        deadline: new Date('2026-09-03T12:00:05.000Z'),
      },
    });

    const res = await relayerService.processBatches(now);

    expect(res.expiredCount).toBe(1);

    const updatedBet = await prisma.bet.findUnique({
      where: { id: bet.id },
    });
    expect(updatedBet?.status).toBe('REJECTED');
    expect(updatedBet?.failReason).toBe('DEADLINE_EXPIRED');

    const updatedUser = await prisma.user.findUnique({
      where: { id: testUserId },
    });
    expect(updatedUser?.pointBalance).toBe(13000n); // 10000 + 3000 복구
  });

  it('건수 조건(2건) 충족 시 즉시 배치를 생성하고 SUBMITTED 로 전이한다', async () => {
    const now = new Date('2026-09-03T12:00:01.000Z');

    // 2건 생성 (시간은 1초 전 생성으로 maxWaitMs 5초 미달이지만 건수 도달)
    await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 1000n,
        status: 'QUEUED',
        signature: '0xsig1',
        nonce: '80001',
        deadline: new Date('2026-09-03T13:00:00.000Z'),
        createdAt: new Date('2026-09-03T12:00:00.000Z'),
      },
    });

    // 다른 지갑 바인딩 임시 유저
    const user2 = await prisma.user.create({
      data: {
        loginId: `${TEST_USER_LOGIN}-2`,
        passwordHash: 'dummy',
        nickname: 'RelayerTester2',
        role: 'USER',
        walletAddress: '0x2222222222222222222222222222222222222222',
        pointBalance: 5000n,
        address: '서울시 서초구',
        email: 'user2@example.com',
        phone: '01022223333',
      },
    });

    await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: user2.walletAddress,
        userId: user2.id,
        optionIndex: 1,
        amount: 2000n,
        status: 'QUEUED',
        signature: '0xsig2',
        nonce: '80002',
        deadline: new Date('2026-09-03T13:00:00.000Z'),
        createdAt: new Date('2026-09-03T12:00:00.000Z'),
      },
    });

    const res = await relayerService.processBatches(now);

    expect(res.submittedItemCount).toBe(2);
    expect(res.submittedBatchId).toBeDefined();

    const batch = await prisma.txBatch.findUnique({
      where: { id: res.submittedBatchId! },
    });
    expect(batch?.status).toBe('SUBMITTED');
    expect(batch?.itemCount).toBe(2);
    expect(batch?.txHash).toMatch(/^0x[0-9a-f]{64}$/);

    const bets = await prisma.bet.findMany({
      where: { batchId: batch?.id },
    });
    expect(bets).toHaveLength(2);

    // 정리: FK 제약조건 준수를 위해 bet 먼저 삭제 후 user2 삭제
    await prisma.bet.deleteMany({ where: { userId: user2.id } });
    await prisma.user.delete({ where: { id: user2.id } });
  });

  it('시간 조건(5초) 경과 시 1건만 있어도 배치를 편성한다', async () => {
    const now = new Date('2026-09-03T12:00:06.000Z'); // 6초 경과

    const bet = await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 1000n,
        status: 'QUEUED',
        signature: '0xsig3',
        nonce: '80003',
        deadline: new Date('2026-09-03T13:00:00.000Z'),
        createdAt: new Date('2026-09-03T12:00:00.000Z'),
      },
    });

    const res = await relayerService.processBatches(now);

    expect(res.submittedItemCount).toBe(1);
    expect(res.submittedBatchId).toBeDefined();

    const updatedBet = await prisma.bet.findUnique({
      where: { id: bet.id },
    });
    expect(updatedBet?.batchId).toBe(res.submittedBatchId);
  });

  it('전송 실패 시 TxBatch를 FAILED로 기록하고 정상 건을 대기열(batchId=NULL)로 복구한다', async () => {
    const now = new Date('2026-09-03T12:00:06.000Z');

    const bet = await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 1000n,
        status: 'QUEUED',
        signature: '0xsig-fail',
        nonce: '80004',
        deadline: new Date('2026-09-03T13:00:00.000Z'),
        createdAt: new Date('2026-09-03T12:00:00.000Z'),
      },
    });

    // 체인 전송 실패 주입
    mockRelayerTx.failNext('CHAIN_UNREACHABLE');

    const res = await relayerService.processBatches(now);

    expect(res.submittedBatchId).toBeNull();
    expect(res.failedBatchId).toBeDefined();

    const failedBatch = await prisma.txBatch.findUnique({
      where: { id: res.failedBatchId! },
    });
    expect(failedBatch?.status).toBe('FAILED');
    expect(failedBatch?.failReason).toContain('CHAIN_UNREACHABLE');

    // 베팅 행이 다시 대기 상태(batchId = null, status = QUEUED)로 복원되었는지 검증
    const restoredBet = await prisma.bet.findUnique({
      where: { id: bet.id },
    });
    expect(restoredBet?.status).toBe('QUEUED');
    expect(restoredBet?.batchId).toBeNull();
  });
});
