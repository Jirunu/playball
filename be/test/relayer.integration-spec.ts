import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { expectInvariantsForAllUsers } from './fixtures/invariants';
import { availableForBet } from '../src/balance/ledger';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { MockRelayerTxAdapter } from '../src/clients/chain/adapters/mock-relayer-tx.adapter';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type WatchedAddress,
} from '../src/clients/chain/chain.port';
import { RELAYER_TX_PORT } from '../src/clients/chain/relayer-tx.port';
import { PrismaModule } from '../src/common/prisma/prisma.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RelayerService } from '../src/relayer/relayer.service';

const TEST_USER_LOGIN = 'relayer-integration-user';
const TEST_WALLET = '0x1111111111111111111111111111111111111111';
const TEST_CHAIN_EVENT_ID = '999901';

/** 인덱서가 감시한다고 가정하는 마켓 주소 (S15P21A503-451). */
const TEST_MARKET = 'mock-market';

describe('RelayerService 통합 테스트 (Real DB on port 5443)', () => {
  let prisma: PrismaService;
  let relayerService: RelayerService;
  let mockRelayerTx: MockRelayerTxAdapter;
  let mockChain: MockChainAdapter;

  let testUserId: bigint;
  let testEventId: bigint;

  beforeAll(async () => {
    mockRelayerTx = new MockRelayerTxAdapter(31337);
    mockChain = new MockChainAdapter();

    const watched: readonly WatchedAddress[] = [
      { label: 'market', address: TEST_MARKET },
      { label: 'token', address: 'mock-token' },
    ];

    const moduleRef = await Test.createTestingModule({
      imports: [
        testConfigModule({
          RELAYER_BATCH_SIZE: '2',
          RELAYER_MAX_WAIT_MS: '5000',
          RELAYER_EXPIRY_MARGIN_SECONDS: '10',
          CLOSE_MARGIN_SECONDS: '15',
        }),
        PrismaModule,
      ],
      providers: [
        RelayerService,
        {
          provide: RELAYER_TX_PORT,
          useValue: mockRelayerTx,
        },
        // 만료 판정이 논스를 물어볼 곳 (S15P21A503-451). 심지 않으면 전부 "안 갔다".
        {
          provide: CHAIN_PORT,
          useValue: mockChain,
        },
        {
          provide: WATCHED_ADDRESSES,
          useValue: watched,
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
    // 상한 테스트(S15P21A503-449)가 만드는 경기들. 그 테스트가 끝에서 스스로 치우지만,
    // 도중에 실패하면 남으므로 안전망을 둔다.
    await prisma.bet.deleteMany({
      where: { event: { chainEventId: { startsWith: '9449' } } },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: { startsWith: '9449' } },
    });

    await prisma.bet.deleteMany({
      where: {
        OR: [
          { walletAddress: TEST_WALLET },
          { user: { loginId: { in: [TEST_USER_LOGIN, 'relayer-user-2'] } } },
          {
            event: {
              chainEventId: {
                in: [
                  TEST_CHAIN_EVENT_ID,
                  '999902',
                  '999903',
                  '999904',
                  '999905',
                ],
              },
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
          chainEventId: {
            in: [TEST_CHAIN_EVENT_ID, '999902', '999903', '999904', '999905'],
          },
        },
      },
    });
    await prisma.bettingEvent.deleteMany({
      where: {
        chainEventId: {
          in: [TEST_CHAIN_EVENT_ID, '999902', '999903', '999904', '999905'],
        },
      },
    });
    // 사용자보다 먼저 지운다 — 외래 키에 걸린다.
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: { in: [TEST_USER_LOGIN, 'relayer-user-2'] } } },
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
    // 각 테스트 전 잔여 베팅 및 배치 청소.
    //
    // 🔴 **`eventId` 로만 지우면 안 된다** (S15P21A503-360). 다른 경기에 심은 베팅이 다음
    // 테스트로 새어 나가는데, 재배정(`rebalanceReservations`)은 경기가 아니라 **사용자 단위로**
    // 대기 베팅을 훑는다. 남은 베팅이 deadline 순에서 앞서면 그쪽이 Hard 를 가져가 버려,
    // 검사하려던 베팅이 전환되지 않는다.
    await prisma.bet.deleteMany({
      where: { user: { loginId: { in: [TEST_USER_LOGIN, 'relayer-user-2'] } } },
    });
    await prisma.txBatch.deleteMany({
      where: { chainId: 31337 },
    });
    // 만료 거절이 남긴 알림도 치운다 (S15P21A503-871). 여러 테스트가 베팅을 만료시키므로
    // 남겨 두면 "이 테스트가 남긴 한 줄" 을 셀 수 없다. 사용자는 `afterAll` 까지 살아 있어
    // Cascade 가 대신 치워 주지 않는다.
    await prisma.notification.deleteMany({
      where: { user: { loginId: { in: [TEST_USER_LOGIN, 'relayer-user-2'] } } },
    });
    // 선지급 충전 줄도 함께 지운다 (S15P21A503-461). 아래에서 `softBalance` 를 0 으로
    // 되돌리는데 충전 줄이 남아 있으면 I3(`softBalance = Σ softGranted`)이 어긋난다.
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: { in: [TEST_USER_LOGIN, 'relayer-user-2'] } } },
    });
    // 잔액도 시드 상태로 되돌린다 — 앞 테스트가 남긴 예약이 다음 판정을 바꾸지 않게.
    await prisma.user.updateMany({
      where: { loginId: TEST_USER_LOGIN },
      data: {
        hardBalance: 10000n,
        hardReserved: 0n,
        softBalance: 0n,
        softReserved: 0n,
      },
    });
  });

  /**
   * 🔴 **회계 불변식 그물** (S15P21A503-461).
   *
   * 이 파일에는 정리 `afterEach` 가 없다 — 청소를 `beforeEach` 에서 한다. 그래서 검사는
   * 테스트가 남긴 상태를 그대로 본다.
   */
  afterEach(async () => {
    await expectInvariantsForAllUsers(prisma, [
      TEST_USER_LOGIN,
      'relayer-user-2',
    ]);
  });

  /**
   * Soft 잔액에 **짝이 되는 충전 줄**을 심는다 (S15P21A503-461).
   *
   * I3 은 `softBalance = Σ (CHARGE 줄).softGranted` 다. 실제 시스템에서 Soft 는 충전
   * 선지급으로만 생기므로, `softBalance` 만 손으로 올린 상태는 **일어날 수 없는 상태**다.
   * 그 상태로 두면 불변식 그물이 내 변경과 무관하게 빨개진다.
   */
  async function seedSoftCharge(
    userId: bigint,
    amount: bigint,
    paymentId: string,
  ): Promise<void> {
    await prisma.pointTransaction.create({
      data: {
        userId,
        direction: 'CHARGE',
        amount,
        status: 'PAID',
        paymentId,
        softGranted: amount,
      },
    });
  }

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

    // 알림 적재 검증 (S15P21A503-871). 인덱서의 체인 거절과 **같은 종류**를 남긴다 —
    // 구분이 필요하면 `targetId` 로 `bets` 를 조인해 `failReason`(여기서는
    // `DEADLINE_EXPIRED`)을 읽는다.
    const notifications = await prisma.notification.findMany({
      where: { userId: testUserId },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.type).toBe('BET_REJECTED');
    expect(notifications[0]?.targetId).toBe(bet.id);

    // 두 번째 틱에서도 줄이 늘지 않는다 — 이 건은 이제 `REJECTED` 라 만료 후보 조회
    // (`status: QUEUED`)에 걸리지 않는다. (후보로는 걸렸는데 `updateMany` 가 `count: 0`
    // 인 경우는 `relayer.service.spec.ts` 가 목으로 본다.)
    await relayerService.processBatches(new Date('2026-09-03T12:00:01.000Z'));
    expect(
      await prisma.notification.count({ where: { userId: testUserId } }),
    ).toBe(1);
  });

  /**
   * 🔴 RLY-17 — 만료가 예약을 놓는 순간이 이 프로젝트에 남은 유일한 자금 누수 창이었다.
   *
   * 같은 조건(만료 임박·미편성)인데 **논스가 이미 체인에 있다**는 것만 다르다. 위 테스트가
   * 해제를 검증하는 바로 그 자리에서 이 테스트는 **해제되지 않는 것**을 검증한다.
   * 여기서 놓으면 그 트랜잭션이 deadline 안에 채굴될 때 토큰은 나가는데 `hardBalance` 는
   * 그대로다 — 사용자가 같은 금액을 한 번 더 쓴다.
   */
  it('🔴 논스가 이미 체인에 있으면 만료시키지 않고 예약을 유지한다 (S15P21A503-451)', async () => {
    const now = new Date('2026-09-03T12:00:00.000Z');
    const initialBalance = 10000n;
    const heldNonce = '80451';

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
        signature: '0xsig-451',
        nonce: heldNonce,
        deadline: new Date('2026-09-03T12:00:05.000Z'), // now + 5s — 만료 임박
        createdAt: new Date('2026-09-03T11:59:50.000Z'),
        reservedHard: 1000n,
      },
    });

    // 유령 tx 가 이미 나갔다. `_tryUseNonce` 가 `_checkBet` 보다 먼저 돌므로
    // 성사·거절 어느 쪽이든 논스는 소비돼 있다.
    mockChain.markNonceUsed(TEST_WALLET, heldNonce);

    const res = await relayerService.processBatches(now);

    expect(res.expiredCount).toBe(0);
    expect(res.pendingOnChainCount).toBe(1);

    // QUEUED 로 남는다 — 인덱서가 BetPlaced / BetRejected 로 끝낸다.
    const held = await prisma.bet.findUnique({ where: { id: bet.id } });
    expect(held?.status).toBe('QUEUED');
    expect(held?.failReason).toBeNull();
    expect(held?.reservedHard).toBe(1000n);

    // 🔴 예약이 그대로여야 한다. 가용액이 9000 이면 잠금이 유지된 것이다.
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: testUserId },
    });
    expect(user.hardReserved).toBe(1000n);
    expect(availableForBet(user)).toBe(initialBalance - 1000n);

    // 재편성도 안 된다 — 같은 논스를 다시 보내면 가스만 태운다.
    expect(held?.batchId).toBeNull();
  });

  /**
   * 🔴 S15P21A503-449 — 만료 조회에 상한이 없으면 틱 하나가 대기열 전부를 끌어온다.
   *
   * 451 이 이 루프에 **건당 RPC 왕복**을 넣었으므로 상한이 곧 틱 점유 시간이다.
   * 상한을 넘긴 잔여 건이 **다음 틱에 처리되는지**가 티켓 완료 기준이다.
   */
  it('🔴 만료 후보가 상한을 넘으면 상한만큼만 처리하고 나머지는 다음 틱이 가져간다 (S15P21A503-449)', async () => {
    const now = new Date('2026-09-03T12:00:00.000Z');
    const TOTAL = 25;
    const LIMIT = 20; // relayer.service.ts 의 EXPIRE_SCAN_LIMIT

    await prisma.user.update({
      where: { id: testUserId },
      data: { hardBalance: 100000n, hardReserved: 0n },
    });

    // 🔴 `bets` 에 `@@unique([eventId, walletAddress])` 가 있다 — 한 지갑은 한 경기에
    // 한 번만 참여한다(컨트랙트의 `ALREADY_PARTICIPATED` 와 같은 규칙). 그래서 후보
    // 25건을 만들려면 **경기도 25개**여야 한다. 감사가 말한 백로그 상황도 이 모양이다.
    //
    // `closesAt` 은 먼 미래로 둔다 — 이 스펙의 다른 테스트가 세는 `closedEventCount`
    // 에 끼어들지 않게 한다.
    for (let i = 0; i < TOTAL; i++) {
      const event = await prisma.bettingEvent.create({
        data: {
          chainEventId: `9449${String(i).padStart(2, '0')}`,
          metadataHash: '0x' + 'ef'.repeat(32),
          title: `상한 테스트 경기 ${i}`,
          category: 'KBO',
          status: 'OPEN',
          startsAt: new Date('2026-09-10T09:00:00.000Z'),
          closesAt: new Date('2026-12-31T12:00:00.000Z'),
          minBet: 100n,
          maxBet: 10000n,
          createdBy: testUserId,
          chainId: 31337,
          txHash: `0xevent449${String(i).padStart(3, '0')}`,
          logIndex: 0,
          blockNumber: 100n,
        },
      });

      // deadline 을 1초씩 벌려 심는다 — `orderBy: deadline asc` 가 무엇을 먼저
      // 집는지 확인할 수 있어야 한다. i=0 이 가장 오래된 건이다.
      await prisma.bet.create({
        data: {
          eventId: event.id,
          walletAddress: TEST_WALLET,
          userId: testUserId,
          optionIndex: 0,
          amount: 100n,
          status: 'QUEUED',
          signature: `0xsig-449-${i}`,
          nonce: `90${String(i).padStart(3, '0')}`,
          deadline: new Date(now.getTime() - (TOTAL - i) * 1000), // 전부 이미 지났다
          createdAt: new Date('2026-09-03T11:00:00.000Z'),
        },
      });
    }

    // 틱 1 — 상한만큼만
    const first = await relayerService.processBatches(now);
    expect(first.expiredCount).toBe(LIMIT);

    const remaining = await prisma.bet.findMany({
      where: { userId: testUserId, status: 'QUEUED' },
      orderBy: { deadline: 'asc' },
      select: { deadline: true },
    });
    expect(remaining).toHaveLength(TOTAL - LIMIT);

    // 오래된 것부터 처리했다 — 남은 건들은 전부 처리된 것들보다 deadline 이 늦다.
    const expired = await prisma.bet.findMany({
      where: { userId: testUserId, status: 'REJECTED' },
      orderBy: { deadline: 'desc' },
      select: { deadline: true },
    });
    const newestExpired = expired[0]?.deadline.getTime() ?? 0;
    const oldestRemaining = remaining[0]?.deadline.getTime() ?? 0;
    expect(oldestRemaining).toBeGreaterThan(newestExpired);

    // 틱 2 — 나머지를 가져간다
    const second = await relayerService.processBatches(now);
    expect(second.expiredCount).toBe(TOTAL - LIMIT);

    const stillQueued = await prisma.bet.count({
      where: { userId: testUserId, status: 'QUEUED' },
    });
    expect(stillQueued).toBe(0);

    // 두 틱을 거치고 나면 예약이 전부 풀려 있어야 한다.
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: testUserId },
    });
    expect(user.hardReserved).toBe(0n);

    // 이 테스트가 만든 경기는 이 테스트가 치운다. `beforeEach` 는 베팅만 지운다.
    await prisma.bet.deleteMany({
      where: { event: { chainEventId: { startsWith: '9449' } } },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: { startsWith: '9449' } },
    });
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

  /** 예약된 대기 건 하나를 세운다. 실패 뒤에도 잠금이 남아야 하는 것이 공통 단정이다. */
  async function seedReservedQueuedBet(nonce: string, signature: string) {
    await prisma.user.update({
      where: { id: testUserId },
      data: { hardBalance: 10000n, hardReserved: 1000n },
    });

    return prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 1000n,
        status: 'QUEUED',
        signature,
        nonce,
        deadline: new Date('2026-09-03T13:00:00.000Z'),
        createdAt: new Date('2026-09-03T12:00:00.000Z'),
        reservedHard: 1000n,
      },
    });
  }

  it('확정 실패(REVERTED)는 TxBatch를 FAILED로 기록하고 대기열(batchId=NULL)로 복구한다', async () => {
    const now = new Date('2026-09-03T12:00:06.000Z');
    const bet = await seedReservedQueuedBet('80004', '0xsig-fail');

    // 되돌림은 **체인에 아무것도 남지 않았다**는 뜻이라 논스가 소비되지 않았다.
    // 같은 서명을 다시 보내도 안전하다.
    mockRelayerTx.failNext('REVERTED');

    const res = await relayerService.processBatches(now);

    expect(res.submittedBatchId).toBeNull();
    expect(res.failedBatchId).toBeDefined();

    const failedBatch = await prisma.txBatch.findUnique({
      where: { id: res.failedBatchId! },
    });
    expect(failedBatch?.status).toBe('FAILED');
    expect(failedBatch?.failReason).toContain('REVERTED');

    const restoredBet = await prisma.bet.findUnique({ where: { id: bet.id } });
    expect(restoredBet?.status).toBe('QUEUED');
    expect(restoredBet?.batchId).toBeNull();

    /**
     * 🔴 **예약은 풀리지 않는다** (S15P21A503-360).
     *
     * 재편성 대상으로 돌리는 것(`batchId = null`)까지만 하고 잠금은 유지한다.
     */
    expect(restoredBet?.reservedHard).toBe(1000n);
    const userAfterFailure = await prisma.user.findUniqueOrThrow({
      where: { id: testUserId },
    });
    expect(userAfterFailure.hardReserved).toBe(1000n);
  });

  it('🔴 결과 불명(CHAIN_UNREACHABLE)은 편성을 유지해 재전송을 막는다', async () => {
    /**
     * S15P21A503-477 — 이 스펙은 위 테스트에서 갈라져 나왔다.
     *
     * 예전에는 `CHAIN_UNREACHABLE` 도 편성을 해제했다. 그런데 **이 파일이 이미
     * 그 사유를 "갔는지 안 갔는지 모르는" 것으로 부르고 있었다**(S15P21A503-360 이
     * 예약을 유지하기로 한 근거). 477 은 같은 논리를 한 걸음 더 민다 —
     * **모르면 예약만 유지할 것이 아니라 재전송도 하지 말아야 한다.**
     *
     * 편성을 풀면 같은 서명이 새 tx 로 나가고, 첫 전송이 실제로 채굴됐다면 인덱서가
     * 같은 논스에 `BetPlaced` 와 `BetRejected` 를 둘 다 받는다. 확정이 거절로 뒤집히면서
     * 예약이 풀리는데 토큰은 이미 움직인 뒤다.
     */
    const now = new Date('2026-09-03T12:00:06.000Z');
    const bet = await seedReservedQueuedBet('80005', '0xsig-hold');

    mockRelayerTx.failNext('CHAIN_UNREACHABLE');

    const res = await relayerService.processBatches(now);

    expect(res.submittedBatchId).toBeNull();
    expect(res.failedBatchId).toBeDefined();

    // 배치는 FAILED 가 아니라 "보냈을 수 있다" 상태로 남는다. txHash 는 모른다.
    const heldBatch = await prisma.txBatch.findUnique({
      where: { id: res.failedBatchId! },
    });
    expect(heldBatch?.status).toBe('SUBMITTED');
    expect(heldBatch?.txHash).toBeNull();
    expect(heldBatch?.failReason).toContain('CHAIN_UNREACHABLE');

    // 🔴 편성이 유지된다 — 이것이 재전송을 막는 지점이다.
    const heldBet = await prisma.bet.findUnique({ where: { id: bet.id } });
    expect(heldBet?.status).toBe('QUEUED');
    expect(heldBet?.batchId).toBe(res.failedBatchId);

    // 예약도 그대로다.
    expect(heldBet?.reservedHard).toBe(1000n);
    const userAfter = await prisma.user.findUniqueOrThrow({
      where: { id: testUserId },
    });
    expect(userAfter.hardReserved).toBe(1000n);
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

  /**
   * 🔴 S15P21A503-448 (감사 RLY-01) — 성공한 배치가 복구 후보에서 빠져야 한다.
   *
   * 바로 위 테스트가 **실패 방향**(영수증 null → FAILED + 편성 해제)을 검증한다.
   * 이 테스트는 **성공 방향**이다 — 예전에는 여기서 아무것도 쓰지 않아 그 배치가
   * `SUBMITTED` + `submittedAt` 그대로 남아 매 틱 영수증을 다시 물었다. 성공 배치가
   * `take` 상한을 채우면 정말 복구가 필요한 배치가 밀려난다(RLY-16 진입 경로 ①).
   */
  it('🔴 성공 영수증을 받은 배치는 blockNumber 를 기록하고 다시 조회되지 않는다 (S15P21A503-448)', async () => {
    const now = new Date('2026-09-03T12:10:00.000Z');
    const minedTxHash = '0x' + '48'.repeat(32);

    const minedBatch = await prisma.txBatch.create({
      data: {
        status: 'SUBMITTED',
        chainId: 31337,
        txHash: minedTxHash,
        itemCount: 1,
        submittedAt: new Date(now.getTime() - 200_000), // 200초 전 → 후보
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
        signature: '0xsig-448-mined',
        nonce: '80448',
        deadline: new Date('2026-09-03T12:20:00.000Z'),
        batchId: minedBatch.id,
        createdAt: new Date('2026-09-03T12:00:00.000Z'),
      },
    });

    mockRelayerTx.setReceipt(minedTxHash, { blockNumber: 777n, status: 1 });
    const receiptSpy = jest.spyOn(mockRelayerTx, 'getTransactionReceipt');

    // 1회차 — 영수증을 묻고 blockNumber 를 기록한다. 복구는 아니다.
    const first = await relayerService.recoverStaleSubmittedBatches(
      now,
      180_000,
    );
    expect(first).toBe(0);

    const checked = await prisma.txBatch.findUnique({
      where: { id: minedBatch.id },
    });
    expect(checked?.blockNumber).toBe(777n);
    // 🔴 상태는 그대로다 — 423 이 SUBMITTED 를 성공 경로의 종착으로 확정했다.
    expect(checked?.status).toBe('SUBMITTED');
    expect(checked?.failReason).toBeNull();

    // 베팅은 손대지 않는다. 편성을 풀면 같은 서명이 다시 나간다.
    const untouched = await prisma.bet.findUnique({ where: { id: bet.id } });
    expect(untouched?.status).toBe('QUEUED');
    expect(untouched?.batchId).toBe(minedBatch.id);

    // 2회차 — 조회에서 빠져 영수증을 다시 묻지 않는다 (티켓 완료 기준).
    const callsAfterFirst = receiptSpy.mock.calls.length;
    const second = await relayerService.recoverStaleSubmittedBatches(
      now,
      180_000,
    );
    expect(second).toBe(0);
    expect(receiptSpy.mock.calls).toHaveLength(callsAfterFirst);

    receiptSpy.mockRestore();
  });

  /**
   * 🔴 S15P21A503-450 (감사 RLY-16) — `batchId ≠ null` 인 QUEUED 베팅을 걷어 가는 경로가
   * 없어 예약이 영구 동결됐다.
   *
   * 배치가 채굴됐는데(448 이 `blockNumber` 를 기록) 그 안의 베팅이 아직 `QUEUED` 라면,
   * 인덱서가 로그를 못 붙였다는 뜻이다. **논스로 판정한다** — 안 닿았으면 편성만 풀고,
   * 닿았으면 아무것도 되돌리지 않는다.
   *
   * ⚠️ 회수는 틱 5번이고 편성은 6번이다. 그래서 `deadline` 이 남은 건은 **같은 틱에
   * 새 배치로 다시 실린다** — 회수가 만료를 하지 않기 때문이고, 논스 미사용 + 만료 전이면
   * 다시 보내는 것이 옳은 결과다. 이 테스트가 그 연쇄까지 확인한다.
   */
  it('🔴 편성된 채 멈춘 건 중 체인에 닿지 않은 것은 편성이 풀려 다시 실리고 예약은 유지된다 (S15P21A503-450)', async () => {
    const now = new Date('2026-09-03T12:30:00.000Z');
    const minedTxHash = '0x' + '50'.repeat(32);

    await prisma.user.update({
      where: { id: testUserId },
      data: { hardBalance: 10000n, hardReserved: 800n },
    });

    // 채굴이 확인된 배치 (448 이 blockNumber 를 채운 모양). 30분 전 전송.
    const minedBatch = await prisma.txBatch.create({
      data: {
        status: 'SUBMITTED',
        chainId: 31337,
        txHash: minedTxHash,
        blockNumber: 900n,
        itemCount: 1,
        submittedAt: new Date(now.getTime() - 1_800_000),
      },
    });

    const stranded = await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 800n,
        status: 'QUEUED',
        signature: '0xsig-450-stranded',
        nonce: '80450',
        // 아직 만료되지 않았다 — 회수가 만료까지 하지 않는 것을 보이기 위해서다.
        deadline: new Date('2026-09-03T13:00:00.000Z'),
        batchId: minedBatch.id,
        createdAt: new Date('2026-09-03T12:00:00.000Z'),
        reservedHard: 800n,
      },
    });

    // 논스를 심지 않았다 → `isNonceUsed` false → 그 서명은 나간 적이 없다.
    const res = await relayerService.processBatches(now);

    expect(res.strandedUnboundCount).toBe(1);
    expect(res.strandedManualReviewCount).toBe(0);

    const unbound = await prisma.bet.findUnique({
      where: { id: stranded.id },
    });
    // 🔴 **멈춘 배치에서 떨어졌다.** `null` 이 아닌 이유는 아래 참고 — 회수가 대기열로
    // 돌려놓자 같은 틱의 편성(6번)이 곧바로 새 배치에 실었다. 논스가 미사용이고
    // `deadline` 도 남아 있으므로 **다시 보내는 것이 옳은 결과다.**
    expect(unbound?.batchId).not.toBe(minedBatch.id);
    expect(res.submittedBatchId).not.toBeNull();
    expect(unbound?.batchId).toBe(res.submittedBatchId);

    // 상태와 예약은 그대로다 — 회수는 만료를 하지 않는다.
    expect(unbound?.status).toBe('QUEUED');
    expect(unbound?.failReason).toBeNull();
    expect(unbound?.reservedHard).toBe(800n);

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: testUserId },
    });
    expect(user.hardReserved).toBe(800n);

    // 🔴 채굴된 배치는 건드리지 않는다 — `txHash` 가 있는 배치의 판정은 영수증 경로 몫이다.
    const batchAfter = await prisma.txBatch.findUnique({
      where: { id: minedBatch.id },
    });
    expect(batchAfter?.status).toBe('SUBMITTED');
  });

  /**
   * 🔴 S15P21A503-450 — 논스가 이미 체인에 있으면 **아무것도 되돌리지 않는다.**
   *
   * 논스 소비는 *"성사됐다"* 가 아니라 *"닿았다"* 다. 성사됐다면 토큰이 이미 움직였으므로
   * 예약을 놓는 순간 `hardBalance` 와 체인이 어긋난다(불변식 I7, 감사 RLY-17).
   *
   * 그리고 이 케이스는 **477 이 미룬 판단**과 짝이다 — `txHash` 없는 보류 배치라 영수증을
   * 물을 수 없고, 한 건이라도 닿았으면 그 배치를 종결시켜서도 안 된다.
   */
  it('🔴 편성된 채 멈춘 건 중 체인에 닿은 것은 표식만 붙고 배치도 남는다 (S15P21A503-450)', async () => {
    const now = new Date('2026-09-03T12:30:00.000Z');
    const heldNonce = '80451450';

    await prisma.user.update({
      where: { id: testUserId },
      data: { hardBalance: 10000n, hardReserved: 900n },
    });

    // 477 의 보류 배치 모양 — SUBMITTED 인데 txHash 가 없다.
    const heldBatch = await prisma.txBatch.create({
      data: {
        status: 'SUBMITTED',
        chainId: 31337,
        txHash: null,
        itemCount: 1,
        submittedAt: new Date(now.getTime() - 1_800_000),
        failReason: 'CHAIN_UNREACHABLE: 결과 불명',
      },
    });

    const stranded = await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 900n,
        status: 'QUEUED',
        signature: '0xsig-450-held',
        nonce: heldNonce,
        deadline: new Date('2026-09-03T13:00:00.000Z'),
        batchId: heldBatch.id,
        createdAt: new Date('2026-09-03T12:00:00.000Z'),
        reservedHard: 900n,
      },
    });

    // 유령 tx 가 이미 나갔다.
    mockChain.markNonceUsed(TEST_WALLET, heldNonce);

    const res = await relayerService.processBatches(now);

    expect(res.strandedUnboundCount).toBe(0);
    expect(res.strandedManualReviewCount).toBe(1);

    const marked = await prisma.bet.findUnique({ where: { id: stranded.id } });
    // 🔴 편성도 예약도 그대로. 표식만 붙는다.
    expect(marked?.batchId).toBe(heldBatch.id);
    expect(marked?.status).toBe('QUEUED');
    expect(marked?.reservedHard).toBe(900n);
    expect(marked?.failReason).toBe(
      `STRANDED_MANUAL_REVIEW:batch=${heldBatch.id}`,
    );

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: testUserId },
    });
    expect(user.hardReserved).toBe(900n);

    // 🔴 한 건이라도 닿았으면 보류 배치를 종결시키지 않는다. 그 배치의 tx 는 나갔다.
    const batchAfter = await prisma.txBatch.findUnique({
      where: { id: heldBatch.id },
    });
    expect(batchAfter?.status).toBe('SUBMITTED');

    // 🔴 다음 틱에는 표식 때문에 **후보 조회에서 빠진다** — 스캔이 유계로 유지된다.
    //
    // 카운터가 0 인 것만으로는 부족하다. 갱신 `where` 에도 `failReason: null` 가드가
    // 있어 후보로 다시 잡혀도 카운터는 0 이 된다 — 그래서는 RPC 만 낭비한다.
    // **논스를 다시 묻지 않는 것**이 조회에서 빠졌다는 증거다.
    const nonceSpy = jest.spyOn(mockChain, 'isNonceUsed');
    const second = await relayerService.processBatches(now);

    expect(second.strandedManualReviewCount).toBe(0);
    expect(nonceSpy).not.toHaveBeenCalled();

    nonceSpy.mockRestore();
  });
  /**
   * 🔴 **Soft 에 걸친 베팅은 배치에 실리지 않는다** (S15P21A503-360, 정책 §1-3(b)).
   *
   * Soft 는 체인에 아직 없는 포인트다. 실으면 컨트랙트의 잔액 검사에서 항목별로 거절되고
   * (배치가 통째로 죽지는 않는다) 거절될 것이 뻔한 항목에 가스를 쓴다. 더 중요한 것은 DB 가
   * **전송했다고 믿게 된다**는 점이다.
   *
   * Soft 베팅을 **더 오래된 것으로** 심는다 — 대기열 조회의 `reservedSoft: 0` 조건이 빠지면
   * 그것이 먼저 실려 이 테스트가 깨진다.
   */
  it('🔴 reservedSoft > 0 인 베팅은 배치에 실리지 않는다', async () => {
    const now = new Date('2026-09-03T12:00:06.000Z');

    // 가용 Hard 는 0 이고 Soft 1000 이 잠긴 상태. Hard 1000 은 hardBet 이 쓰고 있다.
    await prisma.user.update({
      where: { id: testUserId },
      data: {
        hardBalance: 1000n,
        hardReserved: 1000n,
        softBalance: 1000n,
        softReserved: 1000n,
      },
    });
    await seedSoftCharge(testUserId, 1000n, 'relayer-soft-999905');

    const softEvent = await prisma.bettingEvent.create({
      data: {
        chainEventId: '999905',
        metadataHash: '0x' + 'ef'.repeat(32),
        title: 'Soft 예약 경기',
        category: 'KBO',
        status: 'OPEN',
        startsAt: new Date('2026-09-03T11:00:00.000Z'),
        closesAt: new Date('2026-09-03T18:00:00.000Z'),
        minBet: 100n,
        maxBet: 10000n,
        createdBy: testUserId,
        chainId: 31337,
        txHash: '0xeventcreate005',
        logIndex: 0,
        blockNumber: 102n,
      },
    });

    const hardBet = await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 1000n,
        status: 'QUEUED',
        signature: '0xsig-hard',
        nonce: '80010',
        deadline: new Date('2026-09-03T13:00:00.000Z'),
        createdAt: new Date('2026-09-03T12:00:00.000Z'),
        reservedHard: 1000n,
      },
    });

    const softBet = await prisma.bet.create({
      data: {
        eventId: softEvent.id,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 1000n,
        status: 'QUEUED',
        signature: '0xsig-soft',
        nonce: '80011',
        deadline: new Date('2026-09-03T13:00:00.000Z'),
        // hardBet 보다 오래됐다. 조건이 빠지면 이쪽이 먼저 실린다.
        createdAt: new Date('2026-09-03T11:59:00.000Z'),
        reservedSoft: 1000n,
      },
    });

    const res = await relayerService.processBatches(now);

    expect(res.submittedItemCount).toBe(1);

    const sentHard = await prisma.bet.findUniqueOrThrow({
      where: { id: hardBet.id },
    });
    const keptSoft = await prisma.bet.findUniqueOrThrow({
      where: { id: softBet.id },
    });

    expect(sentHard.batchId).toBe(res.submittedBatchId);
    // 대기 상태 그대로다 — 예약도 건드리지 않는다.
    expect(keptSoft.batchId).toBeNull();
    expect(keptSoft.status).toBe('QUEUED');
    expect(keptSoft.reservedSoft).toBe(1000n);
  });

  /**
   * 🔴 **예약 해제가 다른 베팅을 전송 가능하게 만든다** (정책 §8-2).
   *
   * 트리거 표에서 가장 놓치기 쉬운 경로다 — **`hardBalance` 는 한 번도 변하지 않는데**
   * 전환이 일어난다. 만료된 베팅이 놓은 `hardReserved` 가 가용 Hard 를 늘리고, 그 자리에서
   * 재배정이 대기 베팅의 Soft 예약을 흡수한다.
   *
   * 해제 뒤 `rebalance` 호출이 빠지면 B 는 살릴 Hard 가 눈앞에 있는데도 Soft 에 걸린 채
   * 만료된다. 그 결함을 잡는 것이 이 테스트다.
   */
  it('🔴 만료 해제가 대기 베팅을 전송 가능하게 만든다 — hardBalance 는 변하지 않는다', async () => {
    const now = new Date('2026-09-03T12:00:00.000Z');

    // 정책 §8-2 의 시작 상태: soft 500 · hard 1000
    //   A(600) = 0/600  ·  B(700) = 300/400  →  softReserved 300 · hardReserved 1000
    await prisma.user.update({
      where: { id: testUserId },
      data: {
        hardBalance: 1000n,
        hardReserved: 1000n,
        softBalance: 500n,
        softReserved: 300n,
      },
    });
    await seedSoftCharge(testUserId, 500n, 'relayer-soft-999904');

    const waitingEvent = await prisma.bettingEvent.create({
      data: {
        chainEventId: '999904',
        metadataHash: '0x' + 'ba'.repeat(32),
        title: '대기 베팅 경기',
        category: 'KBO',
        status: 'OPEN',
        startsAt: new Date('2026-09-03T11:00:00.000Z'),
        closesAt: new Date('2026-09-03T18:00:00.000Z'),
        minBet: 100n,
        maxBet: 10000n,
        createdBy: testUserId,
        chainId: 31337,
        txHash: '0xeventcreate004',
        logIndex: 0,
        blockNumber: 103n,
      },
    });

    // A — 만료 임박. Hard 600 을 놓게 된다.
    const expiring = await prisma.bet.create({
      data: {
        eventId: testEventId,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 600n,
        status: 'QUEUED',
        signature: '0xsig-expiring',
        nonce: '80020',
        deadline: new Date('2026-09-03T12:00:05.000Z'), // 마진 10s 이내
        createdAt: new Date('2026-09-03T11:59:50.000Z'),
        reservedHard: 600n,
      },
    });

    // B — Soft 300 에 걸려 전송되지 못하는 대기 베팅.
    const waiting = await prisma.bet.create({
      data: {
        eventId: waitingEvent.id,
        walletAddress: TEST_WALLET,
        userId: testUserId,
        optionIndex: 0,
        amount: 700n,
        status: 'QUEUED',
        signature: '0xsig-waiting',
        nonce: '80021',
        deadline: new Date('2026-09-03T17:00:00.000Z'),
        createdAt: new Date('2026-09-03T11:59:55.000Z'),
        reservedSoft: 300n,
        reservedHard: 400n,
      },
    });

    await relayerService.processBatches(now);

    const rejected = await prisma.bet.findUniqueOrThrow({
      where: { id: expiring.id },
    });
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.reservedHard).toBe(0n);
    expect(rejected.reservedSoft).toBe(0n);

    // 🔴 B 가 전송 가능해졌다 — 재배정이 Soft 예약 300 을 Hard 로 옮겼다.
    const rescued = await prisma.bet.findUniqueOrThrow({
      where: { id: waiting.id },
    });
    expect(rescued.reservedSoft).toBe(0n);
    expect(rescued.reservedHard).toBe(700n);

    const after = await prisma.user.findUniqueOrThrow({
      where: { id: testUserId },
    });
    // hardBalance 는 그대로다. 움직인 것은 잠금뿐이다.
    expect(after.hardBalance).toBe(1000n);
    expect(after.hardReserved).toBe(700n);
    expect(after.softBalance).toBe(500n);
    expect(after.softReserved).toBe(0n);
  });
});
