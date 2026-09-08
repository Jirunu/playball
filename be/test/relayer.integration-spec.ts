import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { availableForBet } from '../src/balance/ledger';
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
          validate: (c) =>
            envSchema.parse({
              ...c,
              RELAYER_BATCH_SIZE: '2',
              RELAYER_MAX_WAIT_MS: '5000',
              RELAYER_EXPIRY_MARGIN_SECONDS: '10',
              CLOSE_MARGIN_SECONDS: '15',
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
        hardBalance: 10000n,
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
              logIndex: 0,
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

  async function cleanUp() {
    await prisma.bet.deleteMany({
      where: {
        OR: [
          { walletAddress: TEST_WALLET },
          { user: { loginId: { in: [TEST_USER_LOGIN, 'relayer-user-2'] } } },
          {
            event: {
              chainEventId: { in: [TEST_CHAIN_EVENT_ID, '999902', '999903'] },
            },
          },
        ],
      },
    });
    await prisma.txBatch.deleteMany({
      where: { chainId: 31337 },
    });
    await prisma.bettingOption.deleteMany({
      where: {
        event: {
          chainEventId: { in: [TEST_CHAIN_EVENT_ID, '999902', '999903'] },
        },
      },
    });
    await prisma.bettingEvent.deleteMany({
      where: {
        chainEventId: { in: [TEST_CHAIN_EVENT_ID, '999902', '999903'] },
      },
    });
    await prisma.user.deleteMany({
      where: {
        OR: [
          { loginId: { in: [TEST_USER_LOGIN, 'relayer-user-2'] } },
          {
            walletAddress: {
              in: [TEST_WALLET, '0x2222222222222222222222222222222222222222'],
            },
          },
          { email: { in: ['relayer@example.com', 'user2@example.com'] } },
          { nickname: { in: ['RelayerTester', 'UserTwo'] } },
        ],
      },
    });
  }

  beforeEach(async () => {
    // 각 테스트 전 잔여 베팅 및 배치 청소
    await prisma.bet.deleteMany({
      where: { eventId: testEventId },
    });
    await prisma.txBatch.deleteMany({
      where: { chainId: 31337 },
    });
  });

  it('만료 임박(10초 이내) 대기 건을 거절(REJECTED)하고 예약을 해제한다', async () => {
    const now = new Date('2026-09-03T12:00:00.000Z');
    const initialBalance = 10000n;

    // 포인트 1000 이 **예약된** 상태 (S15P21A503-355 에서 차감 → 예약).
    // 총액은 그대로 두고 잠금만 잡는다 — 가용액은 9000 이고, 해제되면 10000 으로 돌아온다.
    await prisma.user.update({
      where: { id: testUserId },
      data: { hardBalance: initialBalance, hardReserved: 1000n },
    });

    const bet = await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 1000n,
        status: 'QUEUED',
        signature: '0xsig1',
        nonce: '80001',
        deadline: new Date('2026-09-03T12:00:05.000Z'), // now + 5s (10s margin 이내)
        createdAt: new Date('2026-09-03T11:59:50.000Z'),
        reservedHard: 1000n,
      },
    });

    const res = await relayerService.processBatches(now);

    expect(res.expiredCount).toBe(1);

    // 베팅 행 검증
    const updatedBet = await prisma.bet.findUnique({
      where: { id: bet.id },
    });
    expect(updatedBet?.status).toBe('REJECTED');
    expect(updatedBet?.failReason).toBe('DEADLINE_EXPIRED');

    // 예약 해제 검증 — 잔액은 움직이지 않고 잠금만 풀리므로 가용액으로 본다.
    const updatedUser = await prisma.user.findUniqueOrThrow({
      where: { id: testUserId },
    });
    expect(availableForBet(updatedUser)).toBe(initialBalance);
  });

  it('건수 조건(2건) 도달 시 즉시 배치를 편성하고 SUBMITTED로 갱신한다', async () => {
    const now = new Date('2026-09-03T12:00:00.000Z');

    const user2 = await prisma.user.create({
      data: {
        loginId: 'relayer-user-2',
        passwordHash: 'dummy',
        nickname: 'UserTwo',
        role: 'USER',
        walletAddress: '0x2222222222222222222222222222222222222222',
        hardBalance: 5000n,
        address: '서울시 서초구',
        email: 'user2@example.com',
        phone: '01087654321',
      },
    });

    await prisma.bet.createMany({
      data: [
        {
          eventId: testEventId,
          walletAddress: TEST_WALLET,
          userId: testUserId,
          optionIndex: 0,
          amount: 500n,
          status: 'QUEUED',
          signature: '0xsig1',
          nonce: '90001',
          deadline: new Date('2026-09-03T13:00:00.000Z'),
          createdAt: now,
        },
        {
          eventId: testEventId,
          walletAddress: user2.walletAddress,
          userId: user2.id,
          optionIndex: 1,
          amount: 500n,
          status: 'QUEUED',
          signature: '0xsig2',
          nonce: '90002',
          deadline: new Date('2026-09-03T13:00:00.000Z'),
          createdAt: now,
        },
      ],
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

  it('화면 마감 시각(closesAt - 15s)에 도달한 OPEN 이벤트를 CLOSED로 전이한다', async () => {
    const now = new Date('2026-09-03T12:00:00.000Z');

    const closingEvent = await prisma.bettingEvent.create({
      data: {
        chainEventId: '999902',
        metadataHash: '0x' + 'cd'.repeat(32),
        title: '마감 임박 경기',
        category: 'KBO',
        status: 'OPEN',
        startsAt: new Date('2026-09-03T11:00:00.000Z'),
        closesAt: new Date('2026-09-03T12:00:10.000Z'), // now + 10s (마진 15s 이내 도달)
        minBet: 100n,
        maxBet: 10000n,
        createdBy: testUserId,
        chainId: 31337,
        txHash: '0xeventcreate002',
        logIndex: 0,
        blockNumber: 101n,
      },
    });

    const res = await relayerService.processBatches(now);

    expect(res.closedEventCount).toBeGreaterThanOrEqual(1);

    const updatedEvent = await prisma.bettingEvent.findUnique({
      where: { id: closingEvent.id },
    });
    expect(updatedEvent?.status).toBe('CLOSED');
  });

  it('마감된 이벤트(CLOSED)의 대기 건은 조건(시간/건수)을 무시하고 즉시 강제 제출된다', async () => {
    const now = new Date('2026-09-03T12:00:00.000Z');

    // 이미 CLOSED 상태인 이벤트
    const closedEvent = await prisma.bettingEvent.create({
      data: {
        chainEventId: '999903',
        metadataHash: '0x' + 'ef'.repeat(32),
        title: '이미 마감된 경기',
        category: 'KBO',
        status: 'CLOSED',
        startsAt: new Date('2026-09-03T11:00:00.000Z'),
        closesAt: new Date('2026-09-03T12:00:05.000Z'),
        minBet: 100n,
        maxBet: 10000n,
        createdBy: testUserId,
        chainId: 31337,
        txHash: '0xeventcreate003',
        logIndex: 0,
        blockNumber: 102n,
      },
    });

    // 방금 막 생성된 단 1건의 베팅 (대기시간 0초)
    const bet = await prisma.bet.create({
      data: {
        eventId: closedEvent.id,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 500n,
        status: 'QUEUED',
        signature: '0xsig-flush-1',
        nonce: '70001',
        deadline: new Date('2026-09-03T12:05:00.000Z'),
        createdAt: now,
      },
    });

    const res = await relayerService.processBatches(now);

    expect(res.forcedBatchCount).toBe(1);
    expect(res.forcedItemCount).toBe(1);

    const updatedBet = await prisma.bet.findUnique({
      where: { id: bet.id },
    });
    expect(updatedBet?.batchId).toBeDefined();

    const batch = await prisma.txBatch.findUnique({
      where: { id: updatedBet!.batchId! },
    });
    expect(batch?.status).toBe('SUBMITTED');
    expect(batch?.itemCount).toBe(1);
  });

  it('서버 부팅 시 BUILDING 상태로 멈춘 배치를 해체하고 베팅을 대기열로 복구한다', async () => {
    const buildingBatch = await prisma.txBatch.create({
      data: {
        status: 'BUILDING',
        chainId: 31337,
        itemCount: 1,
      },
    });

    const bet = await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 300n,
        status: 'QUEUED',
        signature: '0xsig-boot-recovery',
        nonce: '80001',
        deadline: new Date('2026-09-03T12:10:00.000Z'),
        batchId: buildingBatch.id,
      },
    });

    const recoveredCount = await relayerService.recoverBuildingBatchesOnBoot();
    expect(recoveredCount).toBeGreaterThanOrEqual(1);

    const updatedBatch = await prisma.txBatch.findUnique({
      where: { id: buildingBatch.id },
    });
    expect(updatedBatch?.status).toBe('FAILED');
    expect(updatedBatch?.failReason).toBe('SERVER_REBOOT_RECOVERED');

    const updatedBet = await prisma.bet.findUnique({
      where: { id: bet.id },
    });
    expect(updatedBet?.status).toBe('QUEUED');
    expect(updatedBet?.batchId).toBeNull();
  });

  it('3분 이상 지난 SUBMITTED 배치의 멤풀 유실(null 영수증)을 감지하여 복구한다', async () => {
    const now = new Date('2026-09-03T12:10:00.000Z');
    const staleTxHash = '0x' + '99'.repeat(32);

    const staleBatch = await prisma.txBatch.create({
      data: {
        status: 'SUBMITTED',
        chainId: 31337,
        txHash: staleTxHash,
        itemCount: 1,
        submittedAt: new Date(now.getTime() - 200_000), // 200초 전
      },
    });

    const bet = await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 400n,
        status: 'QUEUED',
        signature: '0xsig-mempool-drop',
        nonce: '80002',
        deadline: new Date('2026-09-03T12:20:00.000Z'),
        batchId: staleBatch.id,
        createdAt: new Date('2026-09-03T12:00:00.000Z'),
      },
    });

    // mockRelayerTx 에 null 영수증 설정 (멤풀 유실)
    mockRelayerTx.setReceipt(staleTxHash, null);

    // 1. 단일 복구 루틴 직접 검증
    const recoveredCount = await relayerService.recoverStaleSubmittedBatches(
      now,
      180_000,
    );
    expect(recoveredCount).toBeGreaterThanOrEqual(1);

    const updatedBatch = await prisma.txBatch.findUnique({
      where: { id: staleBatch.id },
    });
    expect(updatedBatch?.status).toBe('FAILED');
    expect(updatedBatch?.failReason).toBe('TX_DROPPED_FROM_MEMPOOL');

    const updatedBet = await prisma.bet.findUnique({
      where: { id: bet.id },
    });
    expect(updatedBet?.status).toBe('QUEUED');
    expect(updatedBet?.batchId).toBeNull();

    // 2. 이후 파이프라인에서 대기열 복구 건이 새 배치로 자동 재편성·전송되는지 검증
    const res = await relayerService.processBatches(now);
    expect(res.submittedBatchId).not.toBeNull();
    expect(res.submittedBatchId).not.toEqual(staleBatch.id);
  });
});
