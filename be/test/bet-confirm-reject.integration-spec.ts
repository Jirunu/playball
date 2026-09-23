import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { expectInvariantsForAllUsers } from './fixtures/invariants';
import { BALANCE_SELECT, availableForBet } from '../src/balance/ledger';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { MockFinalityAdapter } from '../src/clients/chain/adapters/mock-finality.adapter';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type WatchedAddress,
} from '../src/clients/chain/chain.port';
import { FINALITY_PORT } from '../src/clients/chain/finality.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { handleBetRejected } from '../src/indexer/handlers/bet';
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
/** 거절 해제 → 재배정 시나리오 전용 경기 (S15P21A503-360). */
const REBALANCE_EVENT_ID = '4243';
const OPTION_INDEX = 1;
const AMOUNT = 300n;
const NONCE = '1001';
/** 접수 때 이미 깎인 뒤의 잔액. 거절되면 여기에 AMOUNT 가 돌아온다. */
const BALANCE_AFTER_DEDUCTION = 700n;
/**
 * AI 콘텐츠 정리용 전용 타입.
 *
 * `ai_contents.eventId` 는 `ON DELETE SET NULL` 이라 연결이 끊긴 뒤에는 `event` 관계로
 * 찾을 수 없다. 시드와 겹치지 않는 타입을 열쇠로 둬야 정리가 확실하다.
 */
const AI_TYPE = 'E2E263_SUMMARY';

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

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        // 가입 시 소문자로 저장된다 (auth.service.ts). 체인은 체크섬으로 주므로
        // 파서가 낮추지 않으면 아래 조회가 0건이 된다.
        walletAddress: WALLET.toLowerCase(),
        nickname: 'e2e베팅유저',
        hardBalance: BALANCE_AFTER_DEDUCTION,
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

  /**
   * 🔴 **회계 불변식 그물** (S15P21A503-461). 정리보다 **위**에 둔다.
   *
   * ⚠️ 안쪽 describe(`한 배치가 로그에 따라 둘로 갈린다`)에도 **따로** 넣었다. jest 는
   * `afterEach` 를 안쪽 → 바깥쪽 순으로 돌리는데, 그 안쪽 훅이 베팅 행을 지우므로
   * 여기까지 오면 사용자 집계만 남아 I4·I5 가 어긋난 것처럼 보인다.
   */
  afterEach(async () => {
    await expectInvariantsForAllUsers(prisma, [LOGIN_ID]);
  });

  afterEach(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  async function cleanUp() {
    await prisma.aiContent.deleteMany({ where: { type: AI_TYPE } });
    await prisma.bet.deleteMany({ where: { user: { loginId: LOGIN_ID } } });
    await prisma.bettingOption.deleteMany({
      where: {
        event: { chainEventId: { in: [CHAIN_EVENT_ID, REBALANCE_EVENT_ID] } },
      },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: { in: [CHAIN_EVENT_ID, REBALANCE_EVENT_ID] } },
    });
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
    // 사용자보다 먼저 지운다 — 외래 키에 걸린다 (S15P21A503-461 에서 충전 줄이 생겼다).
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: LOGIN_ID } },
    });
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
    const row = await prisma.bet.create({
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
      select: { id: true, userId: true, amount: true },
    });

    await reserveHard(row.id, row.userId, row.amount);
    return row;
  }

  /**
   * 접수가 만들었을 예약 상태를 손으로 재현한다 (S15P21A503-355).
   *
   * 옛 모델은 접수가 `pointBalance` 를 깎아서, 픽스처가 *"이미 깎인 잔액"* 한 값만 넣으면
   * 됐다. 새 모델은 **총액과 잠금을 따로** 두므로, 같은 가용액을 만들려면 둘을 같은 금액만큼
   * 함께 올려야 한다.
   *
   * ```text
   * 가용 = (hardBalance + amount) − (hardReserved + amount) = 예약 전 가용액 그대로
   * ```
   *
   * 그래야 거절이 잠금만 풀었을 때 가용액이 정확히 그 금액만큼 는다.
   */
  async function reserveHard(betId: bigint, owner: bigint, amount: bigint) {
    await prisma.bet.update({
      where: { id: betId },
      data: { reservedHard: amount },
    });
    await prisma.user.update({
      where: { id: owner },
      data: {
        hardBalance: { increment: amount },
        hardReserved: { increment: amount },
      },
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

  /**
   * 이 사용자 앞으로 남은 알림 전부 (S15P21A503-871).
   *
   * 따로 지우지 않는다 — `cleanUp` 이 사용자를 지우면 `onDelete: Cascade` 로 함께 사라진다.
   */
  const notificationsOf = () =>
    prisma.notification.findMany({ where: { userId } });

  // 접수가 차감이 아니라 예약이 됐으므로(S15P21A503-355) 단일 칸을 읽을 수 없다.
  const balanceOf = async () =>
    availableForBet(
      await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      }),
    );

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

    /**
     * 🔴 **확정은 소비다** (S15P21A503-360, 정책 §2-2 신규 행).
     *
     * `hardBalance` 와 `hardReserved` 가 **같은 값만큼 함께** 준다. 그래서 가용 Hard 는
     * 변하지 않는다 — 위 *"잔액이 그대로다"* 가 말하는 것이 이 성질이고, 여기서는 그것을
     * 만드는 두 칸을 직접 본다.
     *
     * 소비를 빠뜨리면 예약이 영원히 풀리지 않아 사용자가 같은 돈을 두 번 쓴다.
     */
    it('hardBalance 와 hardReserved 가 같은 값만큼 함께 준다', async () => {
      const row = await betRow();
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });

      // 베팅 쪽 잠금이 사라졌다.
      expect(row.reservedHard).toBe(0n);
      expect(row.reservedSoft).toBe(0n);
      // 사용자 쪽도 함께 — 잔액에서 실제로 나갔다.
      expect(user.hardReserved).toBe(0n);
      expect(user.hardBalance).toBe(BALANCE_AFTER_DEDUCTION);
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

    // 거절은 해제다 — 잔액은 그대로이고 잠금만 풀린다.
    it('예약 두 칸이 0 이 되고 사용자 잠금도 함께 풀린다', async () => {
      const row = await betRow();
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });

      expect(row.reservedHard).toBe(0n);
      expect(row.reservedSoft).toBe(0n);
      expect(user.hardReserved).toBe(0n);
      // 🔴 잔액은 움직이지 않는다. 전송된 적이 없어 토큰이 나간 적도 없다.
      expect(user.hardBalance).toBe(BALANCE_AFTER_DEDUCTION + AMOUNT);
    });

    // 완료 기준 전반부 — *"거절이 발생하면 베팅한 사용자 앞으로 알림 한 줄이 남는다"*
    // (S15P21A503-871).
    it('베팅한 사용자 앞으로 알림 한 줄이 남는다', async () => {
      const rows = await notificationsOf();

      expect(rows).toHaveLength(1);
      expect(rows[0]?.type).toBe('BET_REJECTED');
      // `targetId` 는 `bets.id` 다. 사유는 여기 싣지 않고 이 id 로 조인해서 읽는다 —
      // `bets.failReason` 에 이미 `INSUFFICIENT_BALANCE` 가 들어 있다.
      expect(rows[0]?.targetId).toBe((await betRow()).id);
      // 안 읽음으로 시작한다.
      expect(rows[0]?.readAt).toBeNull();
    });
  });

  /**
   * 🔴 **거절 해제가 다른 베팅을 전송 가능하게 만든다** (정책 §3-2 트리거 표 · §8-2).
   *
   * 해제는 `hardReserved` 를 줄여 **가용 Hard 를 늘린다.** 그래서 해제 경로는 반드시
   * 재배정을 불러야 한다 — 부르지 않으면 Soft 에 걸린 다른 베팅이 살릴 Hard 를 눈앞에
   * 두고도 전송되지 못한 채 만료된다.
   *
   * 위 `거절` 블록은 베팅이 하나뿐이라 이 경로를 볼 수 없다. **대기 베팅이 하나 더 있어야**
   * 드러난다.
   */
  describe('거절 해제가 대기 베팅을 살린다', () => {
    let waitingBetId: bigint;

    beforeEach(async () => {
      // 거절될 베팅 — Hard 로 덮여 있다.
      await putQueuedBet();

      // 같은 사용자의 다른 경기 베팅. Soft 에 걸려 전송되지 못하는 상태다.
      // (`@@unique([eventId, walletAddress])` 때문에 같은 경기에 두 건을 걸 수 없다)
      const waitingEvent = await prisma.bettingEvent.create({
        data: {
          chainEventId: REBALANCE_EVENT_ID,
          category: 'KBO',
          title: '재배정 대기 경기',
          startsAt: new Date('2026-09-10T09:00:00.000Z'),
          metadataHash: `0x${'3'.repeat(64)}`,
          minBet: 100n,
          maxBet: 1_000n,
          closesAt: new Date('2026-09-10T08:00:00.000Z'),
          status: 'OPEN',
          createdBy: userId,
          chainId: FIXTURE_CHAIN_ID,
          txHash: `0x${'7'.repeat(64)}`,
          logIndex: 0,
          blockNumber: 1n,
        },
        select: { id: true },
      });

      const waiting = await prisma.bet.create({
        data: {
          eventId: waitingEvent.id,
          walletAddress: WALLET.toLowerCase(),
          userId,
          optionIndex: OPTION_INDEX,
          amount: AMOUNT,
          status: 'QUEUED',
          signature: `0x${'e'.repeat(130)}`,
          nonce: `${NONCE}1`,
          deadline: new Date('2026-09-10T08:00:00.000Z'),
          reservedSoft: AMOUNT,
        },
        select: { id: true },
      });
      waitingBetId = waiting.id;

      await prisma.user.update({
        where: { id: userId },
        data: { softBalance: AMOUNT, softReserved: AMOUNT },
      });
      // 🔴 짝이 되는 충전 줄을 함께 심는다 (S15P21A503-461). I3 은
      // `softBalance = Σ (CHARGE 줄).softGranted` 이고, 실제 시스템에서 Soft 는 충전
      // 선지급으로만 생긴다 — 이 줄이 없는 상태는 **일어날 수 없는 상태**다.
      await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'CHARGE',
          amount: AMOUNT,
          status: 'PAID',
          paymentId: 'bet-confirm-soft-grant',
          softGranted: AMOUNT,
        },
      });

      chain.emit(rejected());
      await advanceAndTick();
    });

    it('거절이 놓은 Hard 로 대기 베팅의 Soft 예약이 옮겨진다', async () => {
      const waiting = await prisma.bet.findUniqueOrThrow({
        where: { id: waitingBetId },
      });

      expect(waiting.reservedSoft).toBe(0n);
      expect(waiting.reservedHard).toBe(AMOUNT);
    });

    it('사용자 집계도 함께 옮겨진다 — hardBalance 는 변하지 않는다', async () => {
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });

      expect(user.softReserved).toBe(0n);
      expect(user.hardReserved).toBe(AMOUNT);
      expect(user.hardBalance).toBe(BALANCE_AFTER_DEDUCTION + AMOUNT);
      expect(user.softBalance).toBe(AMOUNT);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 🔴 멱등 — increment 는 목으로 확인할 수 없다
  // ─────────────────────────────────────────────────────────────
  //
  // **replay 로 본다** (S15P21A503-263). 처음에는 `resetProjections()` 가 bets 행 때문에
  // FK 에 걸려 던져서 핸들러를 직접 두 번 부르는 우회를 썼는데, `-263` 이 그 결함을
  // 고쳐서 되돌렸다. replay 는 **경로 전체**를 보고, 직접 호출은 **게이트만** 좁게 본다 —
  // 잡는 것이 달라서 직접 호출도 한 건 남긴다.
  //
  // `tick()` 재호출로는 확인할 수 없다. 원장의 `@@unique` 가 같은 로그의 두 번째 적재를
  // 막으므로 핸들러가 아예 호출되지 않는다.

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

    it('replay 를 돌려도 잔액이 그대로다', async () => {
      const once = await balanceOf();
      expect(once).toBe(BALANCE_AFTER_DEDUCTION + AMOUNT);

      await replay.run();

      // replay 는 bets 를 비우지 않으므로(handlers/index.ts 주석) 상태가 REJECTED 로
      // 남아 status 게이트에 걸린다. 게이트가 없으면 여기서 잔액이 두 배 복구된다.
      expect(await balanceOf()).toBe(once);
    });

    it('replay 후에도 상태와 사유가 그대로다', async () => {
      await replay.run();

      const row = await betRow();
      expect(row.status).toBe('REJECTED');
      expect(row.failReason).toBe('INSUFFICIENT_BALANCE');
    });

    it('replay 를 두 번 돌려도 마찬가지다', async () => {
      await replay.run();
      await replay.run();

      expect(await balanceOf()).toBe(BALANCE_AFTER_DEDUCTION + AMOUNT);
    });

    /**
     * 게이트 단독 검증. replay 는 원장 순서·트랜잭션·재구축을 함께 통과하므로 어디서
     * 막혔는지 좁혀 주지 않는다. 이 한 건이 **게이트가 막았다**는 것만 본다.
     */
    it('핸들러를 직접 다시 불러도 잔액이 그대로다 — 게이트 단독', async () => {
      await prisma.$transaction((tx) =>
        handleBetRejected(tx, asChainEvent(rejected())),
      );

      expect(await balanceOf()).toBe(BALANCE_AFTER_DEDUCTION + AMOUNT);
    });

    // 완료 기준 후반부 — *"같은 로그를 재처리해도 중복되지 않는다"* (S15P21A503-871).
    //
    // 이제 status 게이트 **와** `@@unique([userId, type, targetId, dedupeKey])` 가 함께
    // 지킨다 (S15P21A503-902). 게이트가 대부분을 거르고, 새는 것을 DB 가 받는다.
    it('replay 를 두 번 돌려도 알림은 한 줄이다', async () => {
      expect(await notificationsOf()).toHaveLength(1);

      await replay.run();
      await replay.run();

      expect(await notificationsOf()).toHaveLength(1);
    });

    it('핸들러를 직접 다시 불러도 알림이 늘지 않는다 — 게이트 단독', async () => {
      await prisma.$transaction((tx) =>
        handleBetRejected(tx, asChainEvent(rejected())),
      );

      expect(await notificationsOf()).toHaveLength(1);
    });

    /**
     * 🔴 **유니크 키가 정상 알림을 먹지 않는지** 본다 (S15P21A503-902).
     *
     * 거절된 사용자가 같은 경기에 다시 걸면 `bets.service.ts` 의 `insertOrRecycleBet` 이
     * **그 행을 제자리에서 재활용**한다(S15P21A503-315) — `bets.id` 가 그대로다. 그래서
     * `(userId, BET_REJECTED, betId)` 가 **정상적으로** 두 번 생긴다.
     *
     * 3튜플만으로 유니크를 걸면 두 번째 알림이 조용히 사라지고, 사용자는 새로 건 베팅이
     * 말없이 없어진 것을 본다 — `-871` 이 막으려던 증상 그대로다. 재활용이 `nonce` 를 반드시
     * 새 값으로 덮는다는 사실이 그 둘을 가른다.
     *
     * 아래는 접수 API 를 타지 않고 재활용이 남기는 상태(같은 행 · `QUEUED` · 새 논스)만
     * 손으로 만든다. 이 스펙이 보는 것은 접수 경로가 아니라 **알림이 두 줄 남는가** 다.
     */
    it('재활용된 베팅이 다시 거절되면 알림이 두 줄이다 — 유니크가 정상 알림을 먹지 않는다', async () => {
      expect(await notificationsOf()).toHaveLength(1);

      const RECYCLED_NONCE = '2002';
      const { id } = await betRow();

      // 재활용 — 같은 행을 QUEUED 로 되살리고 논스를 새 값으로 덮는다.
      await prisma.bet.update({
        where: { id },
        data: { status: 'QUEUED', nonce: RECYCLED_NONCE, failReason: null },
      });
      await reserveHard(id, userId, AMOUNT);

      chain.emit(
        betRejected(
          {
            bettor: WALLET,
            nonce: RECYCLED_NONCE,
            reason: 'INSUFFICIENT_BALANCE',
          },
          // ⚠️ 좌표를 갈라 줘야 한다. 픽스처의 `txHash` 기본값이 이벤트명 해시라
          // 그대로 두면 `chain_events` 의 `@@unique([chainId, txHash, logIndex])` 가
          // 두 번째 로그를 **핸들러에 닿기 전에** 삼킨다. 실제로는 재베팅이 별도
          // 트랜잭션으로 나가므로 해시가 다르다.
          { txHash: `0x${'c'.repeat(64)}` },
        ),
      );
      await advanceAndTick();

      const rows = await notificationsOf();
      expect(rows).toHaveLength(2);
      // 같은 베팅을 가리키는 두 줄이고, 갈라 준 것은 `dedupeKey` 뿐이다.
      expect(rows.every((row) => row.targetId === id)).toBe(true);
      expect(rows.map((row) => row.dedupeKey).sort()).toEqual([
        NONCE,
        RECYCLED_NONCE,
      ]);
    });
  });

  describe('확정을 다시 처리해도 값이 같다', () => {
    beforeEach(async () => {
      await putQueuedBet();
      chain.emit(placed());
      await advanceAndTick();
    });

    it('replay 후에도 좌표가 그대로다', async () => {
      const before = await betRow();

      await replay.run();

      const after = await betRow();
      expect(after.status).toBe('CONFIRMED');
      expect(after.txHash).toBe(before.txHash);
      expect(after.logIndex).toBe(before.logIndex);
    });

    it('replay 후에도 잔액을 건드리지 않는다', async () => {
      await replay.run();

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
          hardBalance: 0n,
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

      const betA = await prisma.bet.create({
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
        select: { id: true, userId: true, amount: true },
      });
      await reserveHard(betA.id, betA.userId, betA.amount);

      const betB = await prisma.bet.create({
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
        select: { id: true, userId: true, amount: true },
      });
      await reserveHard(betB.id, betB.userId, betB.amount);

      chain.emit(placedLog);
      chain.emit(rejectedLog);
      await advanceAndTick();
    });

    /**
     * 🔴 **지우기 전에** 본다 (S15P21A503-461). 아래 정리 훅이 바깥쪽 그물보다 먼저 돌아
     * 사용자 B 와 베팅 행을 없애므로, 여기서 안 보면 **B 는 아무도 검사하지 않는다.**
     *
     * ⚠️ 아래 훅 **안**이 아니라 별도 훅이어야 한다. 같은 훅에 넣으면 이 단정이 던지는
     * 순간 뒤의 삭제문이 실행되지 않아 **망가진 행이 DB 에 남는다** — 실제로 그렇게 남긴
     * `hardReserved = -300` 하나가 그 뒤 실행들을 계속 세웠다.
     */
    afterEach(async () => {
      await expectInvariantsForAllUsers(prisma, [LOGIN_ID, OTHER_LOGIN_ID]);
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
        select: BALANCE_SELECT,
      });

      expect(availableForBet(other)).toBe(700n);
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
  // replay 와 bets 의 FK 관계 (S15P21A503-263)
  // ─────────────────────────────────────────────────────────────
  describe('replay 와 bets 의 FK 관계', () => {
    /**
     * **이 블록은 결함을 고정하려고 생겼다.**
     *
     * `-189` 착수 중에는 `resetProjections()` 가 `betting_events` 를 통째로 지웠고,
     * `bets.eventId` 의 `ON DELETE RESTRICT` 때문에 여기서 던졌다. 그 사실을
     * `rejects.toThrow()` 로 고정해 두고 `-263` 으로 분리했다.
     *
     * `-263` 이 고친 뒤 단정을 뒤집었다. **참여가 붙은 행은 지우지 않는다.**
     */
    beforeEach(async () => {
      await putQueuedBet();
      chain.emit(placed());
      await advanceAndTick();
    });

    it('bets 행이 있어도 replay 가 완료된다', async () => {
      await expect(replay.run()).resolves.toEqual(
        expect.objectContaining({ kept: 1 }),
      );
    });

    it('접수 원본 다섯 컬럼이 그대로다', async () => {
      const before = await betRow();

      await replay.run();

      const after = await betRow();
      expect(after.signature).toBe(before.signature);
      expect(after.nonce).toBe(before.nonce);
      expect(after.deadline).toEqual(before.deadline);
      expect(after.amount).toBe(before.amount);
      expect(after.optionIndex).toBe(before.optionIndex);
    });

    it('참여가 붙은 이벤트 행이 남는다 — id 가 바뀌면 bets 가 끊긴다', async () => {
      await replay.run();

      const event = await prisma.bettingEvent.findUniqueOrThrow({
        where: { chainEventId: CHAIN_EVENT_ID },
        select: { id: true },
      });
      expect(event.id).toBe(eventRowId);
    });

    it('선택지는 다시 만들어진다 — 그쪽은 참조가 없어 통째로 비운다', async () => {
      await replay.run();

      // 이 시나리오의 원장에는 EventCreated 가 없어 옵션이 복구되지 않는다.
      // 그 자체가 "옵션은 원장에서만 온다" 는 성질이다.
      expect(
        await prisma.bettingOption.count({
          where: { event: { chainEventId: CHAIN_EVENT_ID } },
        }),
      ).toBe(0);
    });

    it('참여가 없으면 kept 가 0 이다 — 지울 수 있는 것은 지운다', async () => {
      await prisma.bet.deleteMany({ where: { user: { loginId: LOGIN_ID } } });

      await expect(replay.run()).resolves.toEqual(
        expect.objectContaining({ kept: 0 }),
      );
      expect(
        await prisma.bettingEvent.findUnique({
          where: { chainEventId: CHAIN_EVENT_ID },
        }),
      ).toBeNull();
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 🔴 두 번째 결함 — ai_contents 는 조용히 끊겼다 (S15P21A503-263)
  // ─────────────────────────────────────────────────────────────
  describe('replay 가 AI 콘텐츠의 이벤트 연결을 끊지 않는다', () => {
    /**
     * `ai_contents.eventId` 의 FK 는 `ON DELETE SET NULL` 이다. **던지지 않는다.**
     * 예전 코드로 replay 를 돌리면 AI 요약이 어느 경기의 것인지가 조용히 사라졌고,
     * 파생 컬럼 `eventKey`(= `eventId ?? 0`)는 갱신되지 않아 두 값이 어긋난 행이 남았다.
     *
     * `bets` 가 없는 상태로 둔다 — **참여가 없어도 AI 콘텐츠만으로 행이 남아야 한다.**
     */
    beforeEach(async () => {
      await prisma.aiContent.create({
        data: {
          type: AI_TYPE,
          eventId: eventRowId,
          eventKey: eventRowId,
          content: '두산이 최근 5경기에서 3승 2패를 기록했다',
        },
      });
      chain.emit(placed());
      await advanceAndTick();
    });

    afterEach(async () => {
      await prisma.aiContent.deleteMany({ where: { type: AI_TYPE } });
    });

    it('eventId 가 NULL 이 되지 않는다', async () => {
      await replay.run();

      const row = await prisma.aiContent.findFirstOrThrow({
        where: { type: AI_TYPE },
        select: { eventId: true },
      });
      expect(row.eventId).toBe(eventRowId);
    });

    it('eventId 와 파생 eventKey 가 어긋나지 않는다', async () => {
      await replay.run();

      const row = await prisma.aiContent.findFirstOrThrow({
        where: { type: AI_TYPE },
        select: { eventId: true, eventKey: true },
      });
      expect(row.eventId).toBe(row.eventKey);
    });

    it('AI 콘텐츠만 붙어 있어도 kept 로 잡힌다', async () => {
      await expect(replay.run()).resolves.toEqual(
        expect.objectContaining({ kept: 1 }),
      );
    });
  });
});
