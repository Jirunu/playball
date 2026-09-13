import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { expectInvariantsForAllUsers } from './fixtures/invariants';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';
import { ReplayService } from '../src/indexer/replay/replay.service';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type WatchedAddress,
} from '../src/clients/chain/chain.port';
import { FINALITY_PORT } from '../src/clients/chain/finality.port';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { MockFinalityAdapter } from '../src/clients/chain/adapters/mock-finality.adapter';
import {
  MARKET_ADDRESS,
  eventCancelled,
  eventSettled,
} from './fixtures/chain-events';

const MARKET: readonly WatchedAddress[] = [
  { label: 'market', address: MARKET_ADDRESS },
];
const FIXTURE_CHAIN_ID = 31337;
const CHAIN_EVENT_ID = '901';

const LOGIN_ID_1 = 'settle_user_1';
const LOGIN_ID_2 = 'settle_user_2';
const LOGIN_ID_3 = 'settle_user_3';

const WALLET_1 = '0xaaaa111111111111111111111111111111111111';
const WALLET_2 = '0xbbbb222222222222222222222222222222222222';
const WALLET_3 = '0xcccc333333333333333333333333333333333333';

describe('Settle Handlers Integration (Real DB: 5443)', () => {
  let indexer: IndexerService;
  let replay: ReplayService;
  let prisma: PrismaService;
  let chain: MockChainAdapter;

  let user1Id: bigint;
  let user2Id: bigint;
  let user3Id: bigint;
  let eventRowId: bigint;

  beforeEach(async () => {
    chain = new MockChainAdapter();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        IndexerService,
        ReplayService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
        { provide: WATCHED_ADDRESSES, useValue: MARKET },
        { provide: FINALITY_PORT, useValue: new MockFinalityAdapter() },
      ],
    }).compile();

    indexer = moduleRef.get(IndexerService);
    replay = moduleRef.get(ReplayService);
    prisma = moduleRef.get(PrismaService);

    await cleanUp();

    const u1 = await prisma.user.create({
      data: {
        loginId: LOGIN_ID_1,
        passwordHash: 'dummy',
        walletAddress: WALLET_1.toLowerCase(),
        nickname: '정산유저1',
        hardBalance: 10000n,
        mileageBalance: 0n,
        address: '서울시',
        email: 'user1-194@example.com',
        phone: '010-1111-0194',
      },
      select: { id: true },
    });
    user1Id = u1.id;

    const u2 = await prisma.user.create({
      data: {
        loginId: LOGIN_ID_2,
        passwordHash: 'dummy',
        walletAddress: WALLET_2.toLowerCase(),
        nickname: '정산유저2',
        hardBalance: 10000n,
        mileageBalance: 0n,
        address: '서울시',
        email: 'user2-194@example.com',
        phone: '010-2222-0194',
      },
      select: { id: true },
    });
    user2Id = u2.id;

    const u3 = await prisma.user.create({
      data: {
        loginId: LOGIN_ID_3,
        passwordHash: 'dummy',
        walletAddress: WALLET_3.toLowerCase(),
        nickname: '정산유저3',
        hardBalance: 10000n,
        mileageBalance: 0n,
        address: '서울시',
        email: 'user3-194@example.com',
        phone: '010-3333-0194',
      },
      select: { id: true },
    });
    user3Id = u3.id;

    const ev = await prisma.bettingEvent.create({
      data: {
        chainEventId: CHAIN_EVENT_ID,
        category: 'BASEBALL',
        title: '정산 통합 테스트 경기',
        status: 'OPEN',
        startsAt: new Date('2026-09-10T09:00:00.000Z'),
        closesAt: new Date('2026-09-10T08:50:00.000Z'),
        options: {
          create: [
            {
              optionIndex: 0,
              label: '팀 A',
              chainId: FIXTURE_CHAIN_ID,
              txHash: `0x${'9'.repeat(64)}`,
              logIndex: 0,
              blockNumber: 1n,
            },
            {
              optionIndex: 1,
              label: '팀 B',
              chainId: FIXTURE_CHAIN_ID,
              txHash: `0x${'9'.repeat(64)}`,
              logIndex: 1,
              blockNumber: 1n,
            },
          ],
        },
        createdBy: user1Id,
        chainId: FIXTURE_CHAIN_ID,
        txHash: `0x${'9'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 1n,
        metadataHash: `0x${'8'.repeat(64)}`,
        minBet: 100n,
        maxBet: 10000n,
      },
      select: { id: true },
    });
    eventRowId = ev.id;

    chain.advanceBlocks(1);
  });

  /**
   * 🔴 **회계 불변식 그물** (S15P21A503-461). 정리보다 **위**에 둔다.
   *
   * 이 파일이 특히 중요하다 — 사용자가 **셋**인데 잔액 단정은 거의 없다. 셋 중 하나만
   * 망가지는 변경이 들어와도 기존 단정은 조용하다 (`fixtures/invariants.ts` 실측).
   */
  afterEach(async () => {
    await expectInvariantsForAllUsers(prisma, [
      LOGIN_ID_1,
      LOGIN_ID_2,
      LOGIN_ID_3,
    ]);
  });

  afterEach(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  async function cleanUp() {
    await prisma.mileageGrant.deleteMany({
      where: {
        user: {
          loginId: { in: [LOGIN_ID_1, LOGIN_ID_2, LOGIN_ID_3] },
        },
      },
    });
    await prisma.bet.deleteMany({
      where: {
        user: {
          loginId: { in: [LOGIN_ID_1, LOGIN_ID_2, LOGIN_ID_3] },
        },
      },
    });
    await prisma.bettingOption.deleteMany({
      where: { event: { chainEventId: CHAIN_EVENT_ID } },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: CHAIN_EVENT_ID },
    });
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
    await prisma.user.deleteMany({
      where: {
        loginId: { in: [LOGIN_ID_1, LOGIN_ID_2, LOGIN_ID_3] },
      },
    });
  }

  async function advanceAndTick(blocks = 10) {
    chain.advanceBlocks(blocks);
    await indexer.tick();
  }

  it('EventSettled 로그를 처리하여 배당금을 산출하고 마일리지를 적립하며, Replay 후에도 멱등성을 유지한다', async () => {
    // 1. 유저 베팅 준비
    const bet1 = await prisma.bet.create({
      data: {
        eventId: eventRowId,
        userId: user1Id,
        walletAddress: WALLET_1.toLowerCase(),
        optionIndex: 0,
        amount: 1000n,
        nonce: '9101',
        deadline: new Date('2026-09-10T08:00:00.000Z'),
        signature: '0xnot-used',
        status: 'CONFIRMED',
      },
      select: { id: true },
    });

    const bet2 = await prisma.bet.create({
      data: {
        eventId: eventRowId,
        userId: user2Id,
        walletAddress: WALLET_2.toLowerCase(),
        optionIndex: 0,
        amount: 3000n,
        nonce: '9102',
        deadline: new Date('2026-09-10T08:00:00.000Z'),
        signature: '0xnot-used',
        status: 'CONFIRMED',
      },
      select: { id: true },
    });

    const bet3 = await prisma.bet.create({
      data: {
        eventId: eventRowId,
        userId: user3Id,
        walletAddress: WALLET_3.toLowerCase(),
        optionIndex: 1,
        amount: 6000n,
        nonce: '9103',
        deadline: new Date('2026-09-10T08:00:00.000Z'),
        signature: '0xnot-used',
        status: 'CONFIRMED',
      },
      select: { id: true },
    });

    // 2. EventSettled 로그 방출: totalPool=10000, winnerPool=4000, rake=500, winningOption=0
    chain.emit(
      eventSettled({
        eventId: CHAIN_EVENT_ID,
        winningOptionIndex: 0,
        totalPool: 10000n,
        winnerPool: 4000n,
        rake: 500n,
      }),
    );
    await advanceAndTick();

    // 3. 검증: 이벤트 상태 SETTLED, winningOptionIndex = 0
    const ev = await prisma.bettingEvent.findUniqueOrThrow({
      where: { id: eventRowId },
    });
    expect(ev.status).toBe('SETTLED');
    expect(ev.winningOptionIndex).toBe(0);
    expect(ev.settledAt).toBeInstanceOf(Date);

    // 3-1. 검증: 정산 근거 3종이 로그 그대로 보존된다 (S15P21A503-408)
    expect(ev.totalPool).toBe(10000n);
    expect(ev.winnerPool).toBe(4000n);
    expect(ev.rake).toBe(500n);

    // 4. 검증: payoutAmount (1000 -> 2375, 3000 -> 7125, 6000 -> 0)
    const b1 = await prisma.bet.findUniqueOrThrow({ where: { id: bet1.id } });
    const b2 = await prisma.bet.findUniqueOrThrow({ where: { id: bet2.id } });
    const b3 = await prisma.bet.findUniqueOrThrow({ where: { id: bet3.id } });

    expect(b1.payoutAmount).toBe(2375n);
    expect(b2.payoutAmount).toBe(7125n);
    expect(b3.payoutAmount).toBe(0n);

    // 5. 검증: 마일리지 적립 (Slice 1.7.2)
    // 참여자 전원에게 베팅액의 10% 적립
    const u1 = await prisma.user.findUniqueOrThrow({ where: { id: user1Id } });
    const u2 = await prisma.user.findUniqueOrThrow({ where: { id: user2Id } });
    const u3 = await prisma.user.findUniqueOrThrow({ where: { id: user3Id } });

    expect(u1.mileageBalance).toBe(100n); // 1000n * 10%
    expect(u2.mileageBalance).toBe(300n); // 3000n * 10%
    expect(u3.mileageBalance).toBe(600n); // 6000n * 10%

    const grants = await prisma.mileageGrant.findMany({
      where: {
        userId: { in: [user1Id, user2Id, user3Id] },
      },
      orderBy: { id: 'asc' },
    });
    expect(grants).toHaveLength(3);
    const g1 = grants.find((g) => g.userId === user1Id);
    const g2 = grants.find((g) => g.userId === user2Id);
    const g3 = grants.find((g) => g.userId === user3Id);
    expect(g1?.amount).toBe(100n);
    expect(g2?.amount).toBe(300n);
    expect(g3?.amount).toBe(600n);

    // 6. Replay 재구축 검증: run() 후에도 동일한 상태 및 마일리지 멱등성 유지
    await replay.run();

    const evReplayed = await prisma.bettingEvent.findUniqueOrThrow({
      where: { id: eventRowId },
    });
    expect(evReplayed.status).toBe('SETTLED');
    expect(evReplayed.winningOptionIndex).toBe(0);

    // 6-1. 정산 근거 3종도 replay 후 같은 값이다 (S15P21A503-408)
    expect(evReplayed.totalPool).toBe(10000n);
    expect(evReplayed.winnerPool).toBe(4000n);
    expect(evReplayed.rake).toBe(500n);

    // 6-2. **기존 데이터 보충 경로를 그대로 시험한다** (S15P21A503-408 §6).
    //
    // 마이그레이션 직후의 과거 정산 행이 이 모양이다 — 정산은 끝났는데 세 칸만 비어
    // 있다. 별도 백필 스크립트를 만들지 않고 replay 로 채우기로 했으므로, 그것이
    // 실제로 되는지 여기서 못박는다. 원장(chain_events)에 로그가 남아 있는 한 채워진다.
    await prisma.bettingEvent.update({
      where: { id: eventRowId },
      data: { totalPool: null, winnerPool: null, rake: null },
    });

    await replay.run();

    const evBackfilled = await prisma.bettingEvent.findUniqueOrThrow({
      where: { id: eventRowId },
    });
    expect(evBackfilled.totalPool).toBe(10000n);
    expect(evBackfilled.winnerPool).toBe(4000n);
    expect(evBackfilled.rake).toBe(500n);

    const b1Replayed = await prisma.bet.findUniqueOrThrow({
      where: { id: bet1.id },
    });
    expect(b1Replayed.payoutAmount).toBe(2375n);

    // Replay 후에도 마일리지가 중복 적립되지 않아야 함!
    const u1Replayed = await prisma.user.findUniqueOrThrow({
      where: { id: user1Id },
    });
    const u2Replayed = await prisma.user.findUniqueOrThrow({
      where: { id: user2Id },
    });
    const u3Replayed = await prisma.user.findUniqueOrThrow({
      where: { id: user3Id },
    });

    expect(u1Replayed.mileageBalance).toBe(100n);
    expect(u2Replayed.mileageBalance).toBe(300n);
    expect(u3Replayed.mileageBalance).toBe(600n);

    const grantsReplayed = await prisma.mileageGrant.findMany({
      where: {
        userId: { in: [user1Id, user2Id, user3Id] },
      },
    });
    expect(grantsReplayed).toHaveLength(3);
  });

  it('적중자 0명(winnerPool === 0n) 정산 시 전원 미지급(payoutAmount = 0n) 처리하고 마일리지 10%를 적립한다', async () => {
    const bet1 = await prisma.bet.create({
      data: {
        eventId: eventRowId,
        userId: user1Id,
        walletAddress: WALLET_1.toLowerCase(),
        optionIndex: 0,
        amount: 2000n,
        nonce: '9301',
        deadline: new Date('2026-09-10T08:00:00.000Z'),
        signature: '0xnot-used',
        status: 'CONFIRMED',
      },
      select: { id: true },
    });

    chain.emit(
      eventSettled({
        eventId: CHAIN_EVENT_ID,
        winningOptionIndex: 1, // 옵션 1 승리이지만 베팅자는 옵션 0에만 있음
        totalPool: 2000n,
        winnerPool: 0n, // 적중자 0명
        rake: 2000n, // rake = totalPool (S15P21A503-190 정책 일치)
      }),
    );
    await advanceAndTick();

    const b1 = await prisma.bet.findUniqueOrThrow({ where: { id: bet1.id } });
    expect(b1.payoutAmount).toBe(0n); // 전원 미지급

    // 408: 적중자 0명이어도 근거 3종은 저장된다. winnerPool 0 은 "값이 없다" 가 아니라
    // "승자 측 풀이 0" 이고, 나눠 줄 상대가 없어 rake 가 totalPool 과 같다.
    const evZero = await prisma.bettingEvent.findUniqueOrThrow({
      where: { id: eventRowId },
    });
    expect(evZero.totalPool).toBe(2000n);
    expect(evZero.winnerPool).toBe(0n);
    expect(evZero.rake).toBe(2000n);

    // 291: 적중자 0명이어도 포인트 지출이 발생했으므로 10% 마일리지 적립 (2000n * 10% = 200n)
    const u1 = await prisma.user.findUniqueOrThrow({ where: { id: user1Id } });
    expect(u1.mileageBalance).toBe(200n);

    const grants = await prisma.mileageGrant.findMany({
      where: { userId: user1Id },
    });
    expect(grants).toHaveLength(1);
    expect(grants[0]?.amount).toBe(200n);

    // Replay 멱등성 검증 (Replay 후에도 마일리지가 중복 적립되지 않고 200n 유지)
    await replay.run();
    const b1Replayed = await prisma.bet.findUniqueOrThrow({
      where: { id: bet1.id },
    });
    expect(b1Replayed.payoutAmount).toBe(0n);

    const u1Replayed = await prisma.user.findUniqueOrThrow({
      where: { id: user1Id },
    });
    expect(u1Replayed.mileageBalance).toBe(200n);

    const grantsReplayed = await prisma.mileageGrant.findMany({
      where: { userId: user1Id },
    });
    expect(grantsReplayed).toHaveLength(1);
  });

  it('EventCancelled 로그를 처리하여 모든 CONFIRMED 베팅에 원금을 전액 환불하며 마일리지를 적립하지 않는다', async () => {
    const bet1 = await prisma.bet.create({
      data: {
        eventId: eventRowId,
        userId: user1Id,
        walletAddress: WALLET_1.toLowerCase(),
        optionIndex: 0,
        amount: 2500n,
        nonce: '9201',
        deadline: new Date('2026-09-10T08:00:00.000Z'),
        signature: '0xnot-used',
        status: 'CONFIRMED',
      },
      select: { id: true },
    });

    const bet2 = await prisma.bet.create({
      data: {
        eventId: eventRowId,
        userId: user2Id,
        walletAddress: WALLET_2.toLowerCase(),
        optionIndex: 1,
        amount: 7500n,
        nonce: '9202',
        deadline: new Date('2026-09-10T08:00:00.000Z'),
        signature: '0xnot-used',
        status: 'CONFIRMED',
      },
      select: { id: true },
    });

    chain.emit(eventCancelled({ eventId: CHAIN_EVENT_ID }));
    await advanceAndTick();

    const ev = await prisma.bettingEvent.findUniqueOrThrow({
      where: { id: eventRowId },
    });
    expect(ev.status).toBe('CANCELLED');
    expect(ev.cancelledAt).toBeInstanceOf(Date);

    // 408: 취소는 정산이 없었으므로 근거 금액도 없다. 원금이 그대로 환불되어
    // payoutAmount 는 양수인데도 세 칸은 null 이다.
    expect(ev.totalPool).toBeNull();
    expect(ev.winnerPool).toBeNull();
    expect(ev.rake).toBeNull();

    const b1 = await prisma.bet.findUniqueOrThrow({ where: { id: bet1.id } });
    const b2 = await prisma.bet.findUniqueOrThrow({ where: { id: bet2.id } });

    expect(b1.payoutAmount).toBe(2500n);
    expect(b2.payoutAmount).toBe(7500n);

    // 취소 이벤트는 마일리지 미적립
    const u1 = await prisma.user.findUniqueOrThrow({ where: { id: user1Id } });
    const u2 = await prisma.user.findUniqueOrThrow({ where: { id: user2Id } });
    expect(u1.mileageBalance).toBe(0n);
    expect(u2.mileageBalance).toBe(0n);

    const grants = await prisma.mileageGrant.findMany({
      where: { userId: { in: [user1Id, user2Id] } },
    });
    expect(grants).toHaveLength(0);
  });
});
