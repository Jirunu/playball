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

/** 정지 여부를 증명할 두 번째 경기 (S15P21A503-475) */
const CHAIN_EVENT_ID_2 = '902';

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
      where: {
        event: { chainEventId: { in: [CHAIN_EVENT_ID, CHAIN_EVENT_ID_2] } },
      },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: { in: [CHAIN_EVENT_ID, CHAIN_EVENT_ID_2] } },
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

    // ── 취소 알림 적재 (S15P21A503-874) ────────────────────────────────────
    //
    // 완료 기준 전반부: "베팅자 수만큼 알림이 남는다". 확정 베팅 2건 = 사용자 2명이다
    // (`bets` 에 `@@unique([eventId, walletAddress])` 가 있어 한 사람이 한 경기에 두 번
    // 걸 수 없다 — 중복 제거 없이도 사용자당 한 줄이다).
    const notis = await prisma.notification.findMany({
      where: { userId: { in: [user1Id, user2Id] } },
      orderBy: { userId: 'asc' },
    });

    expect(notis).toHaveLength(2);
    for (const n of notis) {
      expect(n.type).toBe('EVENT_CANCELLED');
      // 🔴 체인 eventId(CHAIN_EVENT_ID)가 아니라 DB 행 번호다
      expect(n.targetId).toBe(eventRowId);
      expect(n.readAt).toBeNull();
    }
    expect(notis.map((n) => n.userId)).toEqual([user1Id, user2Id]);

    // 완료 기준 후반부: "같은 로그를 재처리해도 중복되지 않는다".
    //
    // replay 는 원장(chain_events)에 남은 같은 `EventCancelled` 로그를 핸들러에 다시
    // 흘린다. 이벤트가 이미 CANCELLED 라 재처리 게이트에서 되돌아가야 하고, 그 게이트가
    // 이 알림의 유일한 중복 방지 장치다 — `notifications` 에는 유니크 제약이 없다.
    await replay.run();

    const notisAfterReplay = await prisma.notification.findMany({
      where: { userId: { in: [user1Id, user2Id] } },
    });
    expect(notisAfterReplay).toHaveLength(2);
  });

  /**
   * 배당액이 BIGINT 를 넘어도 인덱서가 멈추지 않는다 (S15P21A503-475, 감사 HND-07).
   *
   * ## 이 스펙이 없으면 무엇을 놓치나
   *
   * `payoutAmount` 는 `bet.amount × netPool / winnerPool` 이고, `netPool`·`winnerPool` 은
   * **온체인 로그가 실어 온 `uint256`** 이다. 결과가 `BIGINT` 컬럼을 넘으면 `update` 가
   * 던지는데, 인덱서는 **적재·핸들러·커서 갱신이 한 트랜잭션**이라 커서까지 롤백된다.
   * 다음 틱이 같은 블록을 다시 읽어 같은 자리에서 또 던진다 — **영구 정지**다.
   *
   * 그래서 *"이번 틱이 성공했다"* 만으로는 부족하다. **커서가 전진했는지**와 **그 뒤
   * 블록의 로그가 처리되는지**까지 봐야 재현과 수정이 짝이 된다.
   *
   * ## 고래 잔액이 필요 없는 이유
   *
   * 넘치는 값은 DB 가 아니라 **로그가 정한다.** `winnerPool` 을 작게, `netPool` 을 크게
   * 주면 평범한 `amount` 로도 배당액만 커진다.
   *
   * ```text
   * totalPool = 2^70, rake = 0  →  netPool = 2^70 (≈ 1.18e21)
   * winnerPool = 1e9
   *
   * bet1.amount = 1e8 → payout = 2^70 / 10   ≈ 1.18e20  > MAX_BIGINT  (건너뛴다)
   * bet2.amount = 1e6 → payout = 2^70 / 1000 ≈ 1.18e18  ≤ MAX_BIGINT  (정상 기록)
   * ```
   */
  it('승자 한 명의 배당액이 BIGINT 를 넘어도 틱이 롤백되지 않고 커서가 전진하며 뒤 블록도 처리된다', async () => {
    // ── 준비: 같은 경기의 승자 둘. 하나는 넘치고 하나는 들어간다 ──────────────
    const overflowBet = await prisma.bet.create({
      data: {
        eventId: eventRowId,
        userId: user1Id,
        walletAddress: WALLET_1.toLowerCase(),
        optionIndex: 0,
        amount: 100_000_000n,
        nonce: '9401',
        deadline: new Date('2026-09-10T08:00:00.000Z'),
        signature: '0xnot-used',
        status: 'CONFIRMED',
      },
      select: { id: true },
    });

    const normalBet = await prisma.bet.create({
      data: {
        eventId: eventRowId,
        userId: user2Id,
        walletAddress: WALLET_2.toLowerCase(),
        optionIndex: 0,
        amount: 1_000_000n,
        nonce: '9402',
        deadline: new Date('2026-09-10T08:00:00.000Z'),
        signature: '0xnot-used',
        status: 'CONFIRMED',
      },
      select: { id: true },
    });

    // 뒤 블록이 처리되는지 볼 두 번째 경기. **다른 경기의 정산이 계속되는가**가
    // "인덱서가 멈추지 않았다" 의 실질이다.
    const event2 = await prisma.bettingEvent.create({
      data: {
        chainEventId: CHAIN_EVENT_ID_2,
        category: 'BASEBALL',
        title: '뒤 블록 경기',
        status: 'OPEN',
        startsAt: new Date('2026-09-11T09:00:00.000Z'),
        closesAt: new Date('2026-09-11T08:50:00.000Z'),
        options: {
          create: [
            {
              optionIndex: 0,
              label: '팀 C',
              chainId: FIXTURE_CHAIN_ID,
              txHash: `0x${'7'.repeat(64)}`,
              logIndex: 0,
              blockNumber: 1n,
            },
          ],
        },
        createdBy: user1Id,
        chainId: FIXTURE_CHAIN_ID,
        txHash: `0x${'7'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 1n,
        metadataHash: `0x${'6'.repeat(64)}`,
        minBet: 100n,
        maxBet: 10000n,
      },
      select: { id: true },
    });

    const laterBet = await prisma.bet.create({
      data: {
        eventId: event2.id,
        userId: user3Id,
        walletAddress: WALLET_3.toLowerCase(),
        optionIndex: 0,
        amount: 2000n,
        nonce: '9403',
        deadline: new Date('2026-09-11T08:00:00.000Z'),
        signature: '0xnot-used',
        status: 'CONFIRMED',
      },
      select: { id: true },
    });

    // ── 1틱: 넘치는 정산 ────────────────────────────────────────────────────
    chain.emit(
      eventSettled({
        eventId: CHAIN_EVENT_ID,
        winningOptionIndex: 0,
        totalPool: 2n ** 70n,
        winnerPool: 1_000_000_000n,
        rake: 0n,
      }),
    );

    // 🔴 던지면 안 된다. 이것이 재현되는 지점이다.
    await expect(advanceAndTick()).resolves.not.toThrow();

    // 커서가 전진했다 — 다음 틱이 같은 블록을 다시 읽지 않는다.
    const cursorAfterFirst = await prisma.indexerCursor.findFirstOrThrow();
    expect(cursorAfterFirst.lastProcessedBlock).toBeGreaterThan(0n);

    // 넘친 건은 **비어 있다.** 자르지(clamp) 않는다 — 거짓 금액을 남기지 않는다.
    const overflowRow = await prisma.bet.findUniqueOrThrow({
      where: { id: overflowBet.id },
    });
    expect(overflowRow.payoutAmount).toBeNull();

    // 같은 이벤트의 다른 승자는 정상 기록된다 — 건너뛰기가 그 건에만 걸린다.
    const normalRow = await prisma.bet.findUniqueOrThrow({
      where: { id: normalBet.id },
    });
    expect(normalRow.payoutAmount).toBe(2n ** 70n / 1000n);

    // 정산 자체는 끝났다. 이벤트 전이와 마일리지 적립이 루프 뒤에 있다.
    const settledEvent = await prisma.bettingEvent.findUniqueOrThrow({
      where: { id: eventRowId },
    });
    expect(settledEvent.status).toBe('SETTLED');

    // 풀 세 칸은 기존 poolsFitColumn 가드가 비운다 (이 티켓이 바꾸지 않는 동작).
    expect(settledEvent.totalPool).toBeNull();

    const u1 = await prisma.user.findUniqueOrThrow({ where: { id: user1Id } });
    expect(u1.mileageBalance).toBe(10_000_000n); // 1e8 의 10%

    // ── 2틱: 뒤 블록의 로그가 처리된다 ──────────────────────────────────────
    //
    // 정지 증상은 *"다음 틱이 같은 자리에서 다시 막힌다"* 였다. 여기서 다른 경기가
    // 정산되면 커서가 실제로 흐르고 있다는 직접 증거가 된다.
    //
    // ⚠️ 이 두 줄이 없으면 **가드와 무관한 이유로** 두 번째 정산이 처리되지 않아,
    // 정지와 구분되지 않는 실패가 난다. 실제로 한 번씩 밟았다.
    //
    // ① **먼저 블록을 올린다.** `emit` 은 현재 높이를 찍는데 앞 틱이 이미 그 높이까지
    //    커서를 올려 두었다. 그대로 두면 다음 조회 범위(`cursor + 1` 부터) 아래에 깔린다.
    // ② **`logIndex` 를 달리한다.** 픽스처의 `txHash` 는 이벤트 이름으로 만들어져
    //    `EventSettled` 두 건이 같은 값을 쓴다. 원장 중복 판정 키가
    //    (chainId, txHash, logIndex) 라서 그대로면 `insertIfAbsent` 가 걸러 버린다.
    chain.advanceBlocks(1);
    chain.emit(
      eventSettled(
        {
          eventId: CHAIN_EVENT_ID_2,
          winningOptionIndex: 0,
          totalPool: 2000n,
          winnerPool: 2000n,
          rake: 0n,
        },
        { logIndex: 1 },
      ),
    );
    await advanceAndTick();

    const laterEvent = await prisma.bettingEvent.findUniqueOrThrow({
      where: { id: event2.id },
    });
    expect(laterEvent.status).toBe('SETTLED');

    const laterRow = await prisma.bet.findUniqueOrThrow({
      where: { id: laterBet.id },
    });
    expect(laterRow.payoutAmount).toBe(2000n);

    const cursorAfterSecond = await prisma.indexerCursor.findFirstOrThrow();
    expect(cursorAfterSecond.lastProcessedBlock).toBeGreaterThan(
      cursorAfterFirst.lastProcessedBlock,
    );
  });
});
