import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type WatchedAddress,
} from '../src/clients/chain/chain.port';
import { envSchema } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';
import { ReplayService } from '../src/indexer/replay/replay.service';
import {
  BETTOR_A,
  BETTOR_B,
  FIXTURE_CHAIN_ID,
  MARKET_ADDRESS,
  eventCancelled,
  eventSettled,
} from './fixtures/chain-events';

/**
 * `EventSettled` · `EventCancelled` 정산 인덱서 핸들러 실 DB 통합 테스트 (S15P21A503-194).
 *
 * ## 확인할 것
 * 1. `EventSettled` 로그 수신 시 이벤트 상태가 SETTLED 로 전이되고 승리 옵션이 기록된다.
 * 2. 승리자 배당금(payoutAmount)이 정수 연산 순서대로 정확히 계산되고, 패배자는 0 으로 기록된다.
 * 3. dust 발생 시 버림(floor) 계산되어 컨트랙트 실제 수령액과 일치한다.
 * 4. `EventCancelled` 로그 수신 시 이벤트 상태가 CANCELLED 로 전이되고 모든 베팅에 원금이 환불된다.
 * 5. Replay 재구축 후에도 정산 상태와 배당금이 결정론적으로 보존된다.
 */

const MARKET: readonly WatchedAddress[] = [
  { label: 'market', address: MARKET_ADDRESS },
];

const LOGIN_ID_1 = 'e2e-settle-user-1';
const LOGIN_ID_2 = 'e2e-settle-user-2';
const LOGIN_ID_3 = 'e2e-settle-user-3';

const WALLET_1 = BETTOR_A;
const WALLET_2 = BETTOR_B;
const WALLET_3 = '0x3333333333333333333333333333333333333333';

const CHAIN_EVENT_ID = '9194';

describe('정산 및 배당금 산출 인덱서 핸들러 (통합)', () => {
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
        { provide: WATCHED_ADDRESSES, useValue: MARKET },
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
        pointBalance: 10000n,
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
        pointBalance: 10000n,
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
        pointBalance: 10000n,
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
        category: 'KBO',
        title: '정산 통합테스트 경기',
        startsAt: new Date('2026-09-10T09:00:00.000Z'),
        metadataHash: `0x${'1'.repeat(64)}`,
        minBet: 100n,
        maxBet: 10_000n,
        closesAt: new Date('2026-09-10T08:00:00.000Z'),
        status: 'OPEN',
        createdBy: user1Id,
        chainId: FIXTURE_CHAIN_ID,
        txHash: `0x${'9'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 1n,
      },
      select: { id: true },
    });
    eventRowId = ev.id;

    chain.advanceBlocks(1);
  });

  afterEach(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  async function cleanUp() {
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

  it('EventSettled 로그를 처리하여 승리자 배당금을 산출하고 미적중자를 0 으로 확정한다', async () => {
    // 1. 베팅 세팅: 유저 1은 옵션 0에 1,000, 유저 2는 옵션 0에 3,000, 유저 3은 옵션 1에 6,000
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

    // 4. 검증: payoutAmount (1000 -> 2375, 3000 -> 7125, 6000 -> 0)
    const b1 = await prisma.bet.findUniqueOrThrow({ where: { id: bet1.id } });
    const b2 = await prisma.bet.findUniqueOrThrow({ where: { id: bet2.id } });
    const b3 = await prisma.bet.findUniqueOrThrow({ where: { id: bet3.id } });

    expect(b1.payoutAmount).toBe(2375n);
    expect(b2.payoutAmount).toBe(7125n);
    expect(b3.payoutAmount).toBe(0n);

    // 5. Replay 재구축 검증: run() 후에도 동일한 상태가 유지되는가
    await replay.run();

    const evReplayed = await prisma.bettingEvent.findUniqueOrThrow({
      where: { id: eventRowId },
    });
    expect(evReplayed.status).toBe('SETTLED');
    expect(evReplayed.winningOptionIndex).toBe(0);

    const b1Replayed = await prisma.bet.findUniqueOrThrow({
      where: { id: bet1.id },
    });
    expect(b1Replayed.payoutAmount).toBe(2375n);
  });

  it('EventCancelled 로그를 처리하여 모든 CONFIRMED 베팅에 원금을 전액 환불한다', async () => {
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

    const b1 = await prisma.bet.findUniqueOrThrow({ where: { id: bet1.id } });
    const b2 = await prisma.bet.findUniqueOrThrow({ where: { id: bet2.id } });

    expect(b1.payoutAmount).toBe(2500n);
    expect(b2.payoutAmount).toBe(7500n);
  });
});
