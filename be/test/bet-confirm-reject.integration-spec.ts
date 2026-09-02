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
import {
  handleBetPlaced,
  handleBetRejected,
} from '../src/indexer/handlers/bet';
import { IndexerService } from '../src/indexer/indexer.service';
import { ReplayService } from '../src/indexer/replay/replay.service';
import {
  BETTOR_A,
  FIXTURE_CHAIN_ID,
  MARKET_ADDRESS,
  betPlaced,
  betRejected,
} from './fixtures/chain-events';
import { rejectedScenario } from './fixtures/scenarios';

/**
 * `BetPlaced` · `BetRejected` → 접수 건의 확정과 무효 통합 테스트 (S15P21A503-189).
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/indexer/handlers/bet.spec.ts` 는 목으로 **쓰지 않는 것**을 본다 — 그것은
 * "호출이 없었다" 는 사실이라 실 DB 로는 확인되지 않는다.
 *
 * | 완료 기준 | 어디서 |
 * |---|---|
 * | ① 확정 시 체인 식별 정보를 채운다 | **여기** — 실제 컬럼 값 |
 * | ② 거절 시 사유를 적고 잔액을 복구한다 | **여기** — 실제 잔액 |
 * | ③ 확정 판단이 로그 근거다 | **여기** — 한 배치가 둘로 갈린다 |
 * | 멱등 (잔액이 두 번 늘지 않는다) | **여기** — increment 는 목으로 못 본다 |
 * | 이상 상황에서 쓰지 않는다 | 유닛 |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const MARKET: readonly WatchedAddress[] = [
  { label: 'market', address: MARKET_ADDRESS },
];

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. 시드와 겹치지 않게 둔다. */
const LOGIN_ID = 'e2e-bet-confirm-user';
/** 픽스처의 베팅자와 같아야 한다 — 조회 열쇠의 절반이다. */
const WALLET = BETTOR_A;

const CHAIN_EVENT_ID = '4242';
const OPTION_INDEX = 1;
const AMOUNT = 300n;
const NONCE = '1001';
/** 접수 때 이미 깎인 뒤의 잔액. 거절되면 여기에 AMOUNT 가 돌아온다. */
const BALANCE_AFTER_DEDUCTION = 700n;

describe('베팅 확정·거절 (통합)', () => {
  let indexer: IndexerService;
  let replay: ReplayService;
  let prisma: PrismaService;
  let chain: MockChainAdapter;
  let userId: bigint;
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

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        // 가입 시 소문자로 저장된다 (auth.service.ts). 체인은 체크섬으로 주므로
        // 파서가 낮추지 않으면 아래 조회가 0건이 된다.
        walletAddress: WALLET.toLowerCase(),
        nickname: 'e2e베팅유저',
        pointBalance: BALANCE_AFTER_DEDUCTION,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-189@example.com',
        phone: '010-0000-0189',
      },
      select: { id: true },
    });
    userId = user.id;

    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: CHAIN_EVENT_ID,
        category: 'KBO',
        title: '두산 vs LG',
        startsAt: new Date('2026-09-10T09:00:00.000Z'),
        metadataHash: `0x${'1'.repeat(64)}`,
        minBet: 100n,
        maxBet: 1_000n,
        closesAt: new Date('2026-09-10T08:00:00.000Z'),
        status: 'OPEN',
        createdBy: userId,
        chainId: FIXTURE_CHAIN_ID,
        txHash: `0x${'9'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 1n,
      },
      select: { id: true },
    });
    eventRowId = event.id;

    chain.advanceBlocks(1);
  });

  afterEach(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  async function cleanUp() {
    await prisma.bet.deleteMany({ where: { user: { loginId: LOGIN_ID } } });
    await prisma.bettingOption.deleteMany({
      where: { event: { chainEventId: CHAIN_EVENT_ID } },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: CHAIN_EVENT_ID },
    });
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
  }

  /**
   * 접수 API(S15P21A503-185)가 만들 줄을 손으로 넣는다. 그 티켓이 미착수라
   * **이 파일이 그 계약을 표현하는 유일한 곳**이다.
   *
   * `nonce` 를 앞자리 0 없는 10진 문자열로 넣는 것이 핵심이다 — 그 티켓에 코멘트로
   * 요청한 규약이고, 어긋나면 조회가 0건이 되면서 **에러는 안 난다.**
   * 체인 컬럼 4종과 `failReason` 은 비운다. 인덱서가 채우는 자리다.
   */
  async function putQueuedBet(over: Record<string, unknown> = {}) {
    return prisma.bet.create({
      data: {
        eventId: eventRowId,
        walletAddress: WALLET.toLowerCase(),
        userId,
        optionIndex: OPTION_INDEX,
        amount: AMOUNT,
        status: 'QUEUED',
        signature: `0x${'f'.repeat(130)}`,
        nonce: NONCE,
        deadline: new Date('2026-09-10T07:00:00.000Z'),
        ...over,
      },
      select: { id: true },
    });
  }

  /**
   * `.env.test` 가 `CHAIN_CONFIRMATIONS` 를 정하지 않아 기본값 5 다. 심어 둔 블록이
   * safeHead(`latest - 5`) 안쪽으로 들어오지 않으면 틱이 아무것도 하지 않는다.
   */
  async function advanceAndTick(blocks = 10) {
    chain.advanceBlocks(blocks);
    await indexer.tick();
  }

  const betRow = () =>
    prisma.bet.findFirstOrThrow({ where: { userId, nonce: NONCE } });

  const balanceOf = async () =>
    (
      await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { pointBalance: true },
      })
    ).pointBalance;

  const placed = () =>
    betPlaced({
      eventId: CHAIN_EVENT_ID,
      bettor: WALLET,
      optionIndex: OPTION_INDEX,
      amount: AMOUNT,
      nonce: NONCE,
    });

  const rejected = () =>
    betRejected({
      bettor: WALLET,
      nonce: NONCE,
      reason: 'INSUFFICIENT_BALANCE',
    });

  // ─────────────────────────────────────────────────────────────
  // 완료 기준 ①
  // ─────────────────────────────────────────────────────────────
  describe('확정', () => {
    beforeEach(async () => {
      await putQueuedBet();
      chain.emit(placed());
      await advanceAndTick();
    });

    it('상태가 CONFIRMED 로 바뀐다', async () => {
      expect((await betRow()).status).toBe('CONFIRMED');
    });

    it('체인 식별 정보 4종이 채워진다', async () => {
      const row = await betRow();

      // 정확한 값을 본다 — `not.toBeNull()` 만 보면 좌표가 뒤섞여도 통과한다.
      expect(row.chainId).toBe(FIXTURE_CHAIN_ID);
      expect(row.txHash).toBe(placed().txHash);
      expect(row.logIndex).toBe(placed().logIndex);
      expect(row.blockNumber).not.toBeNull();
    });

    it('잔액이 그대로다 — 접수 때 이미 깎였다', async () => {
      expect(await balanceOf()).toBe(BALANCE_AFTER_DEDUCTION);
    });

    it('접수 원본을 덮지 않는다', async () => {
      const row = await betRow();

      expect(row.amount).toBe(AMOUNT);
      expect(row.optionIndex).toBe(OPTION_INDEX);
      expect(row.nonce).toBe(NONCE);
      expect(row.failReason).toBeNull();
    });

    it('줄이 늘지 않는다 — 기존 줄을 고치는 것이다', async () => {
      expect(await prisma.bet.count({ where: { userId } })).toBe(1);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 완료 기준 ②
  // ─────────────────────────────────────────────────────────────
  describe('거절', () => {
    beforeEach(async () => {
      await putQueuedBet();
      chain.emit(rejected());
      await advanceAndTick();
    });

    it('상태가 REJECTED 로 바뀐다', async () => {
      expect((await betRow()).status).toBe('REJECTED');
    });

    it('사유 코드를 적는다 — 번호가 아니라 문자열이다', async () => {
      expect((await betRow()).failReason).toBe('INSUFFICIENT_BALANCE');
    });

    it('깎인 잔액이 정확히 그 금액만큼 돌아온다', async () => {
      expect(await balanceOf()).toBe(BALANCE_AFTER_DEDUCTION + AMOUNT);
    });

    it('체인 좌표를 채우지 않는다 — 그 자리는 확정 건의 것이다', async () => {
      const row = await betRow();

      expect(row.chainId).toBeNull();
      expect(row.txHash).toBeNull();
      expect(row.logIndex).toBeNull();
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 🔴 멱등 — increment 는 목으로 확인할 수 없다
  // ─────────────────────────────────────────────────────────────
  //
  // **replay 로 확인하려 했지만 쓸 수 없다.** `resetProjections()` 가 bets 행 때문에
  // FK 에 걸려 던진다(아래 실측 블록). 그래서 핸들러를 직접 두 번 부른다 — 재처리
  // 경로가 실제로 통과하는 코드가 같으므로 게이트 검증으로는 오히려 더 좁다.
  //
  // 재적재로 확인할 수 없는 이유가 하나 더 있다. 원장의 `@@unique` 가 같은 로그의
  // 두 번째 적재를 막으므로 `tick()` 을 다시 불러도 핸들러가 호출되지 않는다.

  /** 픽스처에 `blockNumber` 를 붙여 핸들러가 받는 모양으로 만든다. */
  const asChainEvent = (fixture: ReturnType<typeof placed>) => ({
    ...fixture,
    blockNumber: 10n,
  });

  describe('거절을 두 번 처리해도 잔액이 한 번만 는다', () => {
    beforeEach(async () => {
      await putQueuedBet();
      chain.emit(rejected());
      await advanceAndTick();
    });

    it('같은 로그를 다시 처리해도 잔액이 그대로다', async () => {
      const once = await balanceOf();
      expect(once).toBe(BALANCE_AFTER_DEDUCTION + AMOUNT);

      await prisma.$transaction((tx) =>
        handleBetRejected(tx, asChainEvent(rejected())),
      );

      // status 게이트가 막는다. 게이트가 없으면 여기서 잔액이 두 배 복구된다.
      expect(await balanceOf()).toBe(once);
    });

    it('상태와 사유도 그대로다', async () => {
      await prisma.$transaction((tx) =>
        handleBetRejected(tx, asChainEvent(rejected())),
      );

      const row = await betRow();
      expect(row.status).toBe('REJECTED');
      expect(row.failReason).toBe('INSUFFICIENT_BALANCE');
    });

    it('세 번째도 마찬가지다 — 게이트가 상태에 걸려 있어 횟수와 무관하다', async () => {
      for (let i = 0; i < 2; i += 1) {
        await prisma.$transaction((tx) =>
          handleBetRejected(tx, asChainEvent(rejected())),
        );
      }

      expect(await balanceOf()).toBe(BALANCE_AFTER_DEDUCTION + AMOUNT);
    });
  });

  describe('확정을 다시 처리해도 값이 같다', () => {
    beforeEach(async () => {
      await putQueuedBet();
      chain.emit(placed());
      await advanceAndTick();
    });

    it('좌표가 그대로다', async () => {
      const before = await betRow();

      await prisma.$transaction((tx) =>
        handleBetPlaced(tx, asChainEvent(placed())),
      );

      const after = await betRow();
      expect(after.status).toBe('CONFIRMED');
      expect(after.txHash).toBe(before.txHash);
      expect(after.logIndex).toBe(before.logIndex);
    });

    it('잔액을 건드리지 않는다', async () => {
      await prisma.$transaction((tx) =>
        handleBetPlaced(tx, asChainEvent(placed())),
      );

      expect(await balanceOf()).toBe(BALANCE_AFTER_DEDUCTION);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 완료 기준 ③ — 확정 판단은 릴레이어가 아니라 로그가 근거다
  // ─────────────────────────────────────────────────────────────
  describe('한 배치가 로그에 따라 둘로 갈린다', () => {
    /**
     * `rejectedScenario()` 가 이 성질을 표현한다 — `BetPlaced` 와 `BetRejected` 가
     * **같은 txHash, 다른 logIndex** 로 나온다. 트랜잭션 성공 ≠ 전건 성공이라는
     * 합의 가이드 §4-5 를 픽스처가 이미 담아 두었다.
     */
    const SCENARIO_EVENT_ID = '2';
    const OTHER_LOGIN_ID = 'e2e-bet-confirm-user-b';

    let otherUserId: bigint;

    beforeEach(async () => {
      const scenario = rejectedScenario(BigInt(SCENARIO_EVENT_ID));
      const placedLog = scenario.find((f) => f.eventName === 'BetPlaced');
      const rejectedLog = scenario.find((f) => f.eventName === 'BetRejected');
      if (placedLog === undefined || rejectedLog === undefined) {
        throw new Error('시나리오 모양이 바뀌었다');
      }

      // 같은 트랜잭션인 것이 이 테스트의 전제다. 픽스처가 바뀌면 여기서 드러난다.
      expect(placedLog.txHash).toBe(rejectedLog.txHash);
      expect(placedLog.logIndex).not.toBe(rejectedLog.logIndex);

      const bettorB = String(rejectedLog.args.bettor);
      const other = await prisma.user.create({
        data: {
          loginId: OTHER_LOGIN_ID,
          passwordHash: 'not-used-here',
          walletAddress: bettorB.toLowerCase(),
          nickname: 'e2e베팅유저B',
          pointBalance: 0n,
          address: '서울특별시 강남구 테헤란로 2',
          email: 'e2e-189b@example.com',
          phone: '010-0000-0289',
        },
        select: { id: true },
      });
      otherUserId = other.id;

      // 시나리오의 이벤트 id 로 부모 행을 하나 더 만든다.
      const scenarioEvent = await prisma.bettingEvent.create({
        data: {
          chainEventId: SCENARIO_EVENT_ID,
          category: 'KBO',
          title: '배치 시나리오',
          startsAt: new Date('2026-09-10T09:00:00.000Z'),
          metadataHash: `0x${'2'.repeat(64)}`,
          minBet: 100n,
          maxBet: 1_000n,
          closesAt: new Date('2026-09-10T08:00:00.000Z'),
          status: 'OPEN',
          createdBy: userId,
          chainId: FIXTURE_CHAIN_ID,
          txHash: `0x${'8'.repeat(64)}`,
          logIndex: 0,
          blockNumber: 1n,
        },
        select: { id: true },
      });

      await prisma.bet.create({
        data: {
          eventId: scenarioEvent.id,
          walletAddress: String(placedLog.args.bettor).toLowerCase(),
          userId,
          optionIndex: Number(placedLog.args.optionIndex),
          amount: BigInt(String(placedLog.args.amount)),
          status: 'QUEUED',
          signature: `0x${'f'.repeat(130)}`,
          nonce: String(placedLog.args.nonce),
          deadline: new Date('2026-09-10T07:00:00.000Z'),
        },
      });

      await prisma.bet.create({
        data: {
          eventId: scenarioEvent.id,
          walletAddress: bettorB.toLowerCase(),
          userId: otherUserId,
          optionIndex: 1,
          amount: 700n,
          status: 'QUEUED',
          signature: `0x${'e'.repeat(130)}`,
          nonce: String(rejectedLog.args.nonce),
          deadline: new Date('2026-09-10T07:00:00.000Z'),
        },
      });

      chain.emit(placedLog);
      chain.emit(rejectedLog);
      await advanceAndTick();
    });

    afterEach(async () => {
      await prisma.bet.deleteMany({
        where: { user: { loginId: { in: [LOGIN_ID, OTHER_LOGIN_ID] } } },
      });
      await prisma.bettingEvent.deleteMany({
        where: { chainEventId: SCENARIO_EVENT_ID },
      });
      await prisma.user.deleteMany({ where: { loginId: OTHER_LOGIN_ID } });
    });

    it('통과한 건만 CONFIRMED 가 된다', async () => {
      const row = await prisma.bet.findFirstOrThrow({
        where: { userId, nonce: '2001' },
      });

      expect(row.status).toBe('CONFIRMED');
      expect(row.failReason).toBeNull();
    });

    it('거절된 건은 REJECTED 가 되고 사유가 남는다', async () => {
      const row = await prisma.bet.findFirstOrThrow({
        where: { userId: otherUserId, nonce: '2002' },
      });

      expect(row.status).toBe('REJECTED');
      expect(row.failReason).toBe('INSUFFICIENT_BALANCE');
    });

    it('거절된 쪽만 잔액이 돌아온다', async () => {
      const other = await prisma.user.findUniqueOrThrow({
        where: { id: otherUserId },
        select: { pointBalance: true },
      });

      expect(other.pointBalance).toBe(700n);
      // 통과한 쪽은 그대로다.
      expect(await balanceOf()).toBe(BALANCE_AFTER_DEDUCTION);
    });

    it('두 로그가 같은 원장 트랜잭션에 담긴다', async () => {
      const rows = await prisma.chainEvent.findMany({
        where: { eventName: { in: ['BetPlaced', 'BetRejected'] } },
        select: { txHash: true, logIndex: true },
        orderBy: { logIndex: 'asc' },
      });

      expect(rows).toHaveLength(2);
      expect(rows[0]?.txHash).toBe(rows[1]?.txHash);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 조회가 어긋날 때 — 조용히 실패한다는 것을 문서화한다
  // ─────────────────────────────────────────────────────────────
  describe('논스 표기가 어긋나면 아무 일도 일어나지 않는다', () => {
    /**
     * `-185` 에 요청한 규약이 왜 필요한지를 **실물로** 남긴다. 앞자리 0 을 붙여 저장하면
     * 확정도 거절도 안 되고 잔액도 안 돌아오는데 **에러가 나지 않는다.**
     */
    beforeEach(async () => {
      await putQueuedBet({ nonce: '0001001' });
      chain.emit(rejected());
      await advanceAndTick();
    });

    it('상태가 QUEUED 로 남는다', async () => {
      const row = await prisma.bet.findFirstOrThrow({ where: { userId } });

      expect(row.status).toBe('QUEUED');
    });

    it('잔액이 복구되지 않는다 — 사용자 포인트가 묶인다', async () => {
      expect(await balanceOf()).toBe(BALANCE_AFTER_DEDUCTION);
    });

    it('그래도 인덱서는 멈추지 않는다 — 커서가 전진한다', async () => {
      const cursor = await prisma.indexerCursor.findFirst();

      expect(cursor?.lastProcessedBlock).toBeGreaterThan(0n);
    });
  });

  describe('로그와 접수 금액이 다르면 대기 상태로 남는다', () => {
    /**
     * 유닛 스펙이 "update 를 안 불렀다" 를 보지만, **행이 QUEUED 로 남아 사람 눈에
     * 드러난다** 는 주장은 실 DB 에서만 확인된다. 대조를 지우면 이 블록이 깨진다.
     */
    beforeEach(async () => {
      await putQueuedBet({ amount: 999n });
      chain.emit(placed());
      await advanceAndTick();
    });

    it('상태가 QUEUED 로 남는다', async () => {
      expect((await betRow()).status).toBe('QUEUED');
    });

    it('접수 금액을 로그 값으로 덮지 않는다', async () => {
      const row = await betRow();

      // 덮으면 이미 깎인 잔액(700 = 1000 − 300)과 어긋난다.
      expect(row.amount).toBe(999n);
      expect(row.chainId).toBeNull();
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 🔴 실측 — replay 가 bets 때문에 깨지는가 (계획서 §6-3, C-1)
  // ─────────────────────────────────────────────────────────────
  describe('replay 와 bets 의 FK 관계', () => {
    /**
     * `resetProjections()` 는 `betting_events` 를 통째로 지운다. `bets.eventId` 의 FK 가
     * `ON DELETE RESTRICT` 라서, bets 행이 있으면 그 삭제가 막힐 것으로 예상했다.
     *
     * **추정으로 남기지 않고 여기서 확인한다.** 결과는 결과 문서와 후속 티켓에 적는다.
     */
    it('bets 행이 있는 상태에서 replay 를 부른다', async () => {
      await putQueuedBet();
      chain.emit(placed());
      await advanceAndTick();

      // 던지든 통과하든 이 단정이 사실을 고정한다. 동작이 바뀌면 여기서 드러난다.
      await expect(replay.run()).rejects.toThrow();
    });

    it('bets 가 없으면 replay 가 정상 동작한다 — 원인이 FK 임을 좁힌다', async () => {
      chain.emit(placed());
      await advanceAndTick();

      await expect(replay.run()).resolves.not.toThrow();
    });
  });
});
