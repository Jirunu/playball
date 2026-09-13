import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { expectInvariantsForAllUsers } from './fixtures/invariants';
import {
  BALANCE_SELECT,
  availableForBet,
  reserveForBet,
} from '../src/balance/ledger';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { MockFinalityAdapter } from '../src/clients/chain/adapters/mock-finality.adapter';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type WatchedAddress,
} from '../src/clients/chain/chain.port';
import { FINALITY_PORT } from '../src/clients/chain/finality.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';
import { MintFinalityService } from '../src/indexer/mint-finality.service';
import { ReplayService } from '../src/indexer/replay/replay.service';
import {
  FIXTURE_CHAIN_ID,
  TOKEN_ADDRESS,
  burned,
  minted,
} from './fixtures/chain-events';

/**
 * 민팅 확정 통합 테스트 (S15P21A503-175, Slice 1.0.2).
 *
 * ## 확정은 **두 단계**다 (S15P21A503-358)
 *
 * 인덱서 틱이 민팅 로그를 충전 줄에 **연결**하고(`PAID` 유지), 확정 판정 틱이 최종 확정을
 * 확인한 뒤 **완료 처리와 잔액 반영**을 한다. 그래서 아래 `advanceAndTick` 은 두 틱을
 * 함께 돌린다 — 한쪽만 돌리면 잔액이 움직이지 않는 것이 **정상**이다.
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/indexer/handlers/transfer.spec.ts` 와 `src/indexer/mint-finality.service.spec.ts`
 * 는 목으로 **분기와 건너뛰는 경로**를 본다. 여기서는 **DB 가 있어야만 확인되는 것**만 본다.
 *
 * | 완료 기준 | 어디서 |
 * |---|---|
 * | 1. 원장을 완료 처리한다 | 여기 — 실제 행 상태 |
 * | 2. 표시 잔액을 증가시킨다 | 여기 — 실제 잔액 |
 * | 3. **결제 성공 시점이 아니라 민팅 확정 시점에만** 늘어난다 | **여기만** |
 * | 4. **재처리해도 중복 증가하지 않는다** | **여기만** — 재틱 · replay · 판정 재실행 |
 * | 5. **확정 대기 · 조회 실패 · 재조직에는 전환하지 않는다** | **여기만** |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const TOKEN: readonly WatchedAddress[] = [
  { label: 'token', address: TOKEN_ADDRESS },
];

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. 시드와 겹치지 않게 둔다. */
const LOGIN_ID = 'e2e-mint-confirm-user';
/** 체크섬 표기가 소문자와 실제로 달라지도록 a~f 를 넣는다. */
const WALLET = `0x${'d'.repeat(40)}`;

const AMOUNT = 10_000n;

/** 확정 전환을 볼 대기 베팅의 금액. 충전액보다 작아야 남는 Hard 가 생긴다. */
const BET_AMOUNT = 3_000n;
/** 이 파일이 만들고 이 파일이 지우는 전용 경기. 시드와 겹치지 않게 둔다. */
const BET_EVENT_CHAIN_EVENT_ID = 'e2e-mint-confirm-event';

describe('민팅 확정 (통합)', () => {
  let indexer: IndexerService;
  let mintFinality: MintFinalityService;
  let replay: ReplayService;
  let prisma: PrismaService;
  let chain: MockChainAdapter;
  let finality: MockFinalityAdapter;
  let userId: bigint;

  beforeEach(async () => {
    chain = new MockChainAdapter();
    finality = new MockFinalityAdapter();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        IndexerService,
        MintFinalityService,
        ReplayService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
        { provide: FINALITY_PORT, useValue: finality },
        { provide: WATCHED_ADDRESSES, useValue: TOKEN },
      ],
    }).compile();

    indexer = moduleRef.get(IndexerService);
    mintFinality = moduleRef.get(MintFinalityService);
    replay = moduleRef.get(ReplayService);
    prisma = moduleRef.get(PrismaService);

    await cleanUp();

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        nickname: 'e2e충전유저',
        // 가입 시 소문자로 저장된다 (auth.service.ts). 체인은 체크섬으로 주므로
        // 파서가 낮추지 않으면 아래 조회가 0건이 된다.
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-175@example.com',
        phone: '010-0000-0175',
      },
      select: { id: true },
    });
    userId = user.id;

    chain.advanceBlocks(1);
  });

  /**
   * 🔴 **회계 불변식 그물** (S15P21A503-461). 정리보다 **위**에 둔다 — 아래 두면 행이
   * 지워진 뒤에 돌아 아무것도 검사하지 않는다 (`fixtures/invariants.ts` 참고).
   *
   * 이 파일이 보는 Soft→Hard 전환은 I9 가 가장 잘 깨지는 자리다.
   */
  afterEach(async () => {
    await expectInvariantsForAllUsers(prisma, [LOGIN_ID]);
  });

  afterEach(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  async function cleanUp() {
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: LOGIN_ID } },
    });
    // 베팅 → 경기 → 사용자 순서로 지운다. 반대로 하면 외래 키에 걸린다.
    await prisma.bet.deleteMany({ where: { user: { loginId: LOGIN_ID } } });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: BET_EVENT_CHAIN_EVENT_ID },
    });
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
  }

  /**
   * 충전 API(S15P21A503-174)가 만들 줄을 손으로 넣는다. 그 티켓이 미착수라
   * **이 파일이 그 계약을 표현하는 유일한 곳**이다 — `direction: 'CHARGE'`,
   * `status: 'PAID'`, 체인 컬럼은 비어 있음.
   */
  async function putPaidCharge(amount = AMOUNT) {
    return prisma.pointTransaction.create({
      data: { userId, direction: 'CHARGE', status: 'PAID', amount },
      select: { id: true },
    });
  }

  /**
   * 민팅 전송까지 끝난 충전 줄. 전송 직후 `chainId` 와 `txHash` 가 기록되고
   * `logIndex` 는 아직 비어 있는 상태다 — 그 모양이 해시 매칭의 입력이다.
   */
  async function putSentCharge(txHash: string, amount = AMOUNT) {
    return prisma.pointTransaction.create({
      data: {
        userId,
        direction: 'CHARGE',
        status: 'PAID',
        amount,
        chainId: FIXTURE_CHAIN_ID,
        txHash,
      },
      select: { id: true },
    });
  }

  /**
   * `.env.test` 가 `CHAIN_CONFIRMATIONS` 를 정하지 않아 기본값 5 다. 심어 둔 블록이
   * safeHead(`latest - 5`) 안쪽으로 들어오지 않으면 틱이 아무것도 하지 않는다.
   *
   * **두 틱을 함께 돌린다.** 인덱서가 로그를 충전 줄에 연결하고, 확정 판정이 그 줄을
   * 완료 처리한다. 판정 어댑터의 기본값이 `FINAL` 이라 평시에는 둘이 한 번에 끝난다.
   */
  async function advanceAndTick(blocks = 10) {
    chain.advanceBlocks(blocks);
    await indexer.tick();
    await mintFinality.tick();
  }

  const chargeRow = async () =>
    prisma.pointTransaction.findFirstOrThrow({ where: { userId } });

  const userRow = () =>
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: BALANCE_SELECT,
    });

  /**
   * 대기 베팅 하나를 만든다. 경기 행이 있어야 베팅이 붙으므로 함께 만든다.
   *
   * **예약은 손으로 넣지 않고 `reserveForBet` 을 부른다.** 운영에서 그 함수가 만드는 배정
   * (Hard 우선, 부족분만 Soft)과 같은 상태여야 재배정이 실제로 하는 일을 볼 수 있다.
   */
  async function putWaitingBet(amount: bigint): Promise<bigint> {
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: BET_EVENT_CHAIN_EVENT_ID,
        metadataHash: `0x${'ab'.repeat(32)}`,
        title: '확정 전환 테스트 경기',
        category: 'KBO',
        status: 'OPEN',
        startsAt: new Date('2026-09-10T09:00:00.000Z'),
        closesAt: new Date('2026-09-10T12:00:00.000Z'),
        minBet: 1n,
        maxBet: 1_000_000n,
        createdBy: userId,
        chainId: FIXTURE_CHAIN_ID,
        txHash: `0x${'7'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 1n,
      },
      select: { id: true },
    });

    const bet = await prisma.bet.create({
      data: {
        eventId: event.id,
        walletAddress: WALLET,
        userId,
        optionIndex: 0,
        amount,
        status: 'QUEUED',
        signature: `0x${'f'.repeat(130)}`,
        nonce: `${Date.now().toString()}1`,
        deadline: new Date('2026-09-10T11:00:00.000Z'),
      },
      select: { id: true },
    });

    const reserved = await prisma.$transaction((tx) =>
      reserveForBet(tx, userId, bet.id, amount),
    );
    // 가용 Hard 가 0 인 상태에서 접수했으므로 전액 Soft 예약이어야 한다.
    expect(reserved).toEqual({
      ok: true,
      split: { reservedSoft: amount, reservedHard: 0n },
    });

    return bet.id;
  }

  const betRow = (id: bigint) =>
    prisma.bet.findUniqueOrThrow({ where: { id } });

  const balanceOf = async () =>
    availableForBet(
      await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      }),
    );

  it('선지급 Soft는 최종 확정 뒤에만 Hard로 전환하고 재실행해도 중복 지급하지 않는다', async () => {
    const charge = await putPaidCharge();
    await prisma.user.update({
      where: { id: userId },
      data: { softBalance: AMOUNT },
    });
    await prisma.pointTransaction.update({
      where: { id: charge.id },
      data: { softGranted: AMOUNT },
    });
    chain.emit(minted({ to: WALLET, value: AMOUNT }));
    finality.setVerdict('PENDING');
    await advanceAndTick();
    expect(
      await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      }),
    ).toMatchObject({ softBalance: AMOUNT, hardBalance: 0n });
    expect((await chargeRow()).softGranted).toBe(AMOUNT);
    finality.setVerdict('FINAL');
    await mintFinality.tick();
    await mintFinality.tick();
    expect(
      await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      }),
    ).toMatchObject({ softBalance: 0n, hardBalance: AMOUNT });
    expect((await chargeRow()).softGranted).toBe(0n);
    expect((await chargeRow()).status).toBe('COMPLETED');
  });

  describe('정상 확정', () => {
    beforeEach(async () => {
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }));
      await advanceAndTick();
    });

    // 완료 기준 ②
    it('표시 잔액이 민팅 금액만큼 늘어난다', async () => {
      expect(await balanceOf()).toBe(AMOUNT);
    });

    // 완료 기준 ①
    it('원장이 COMPLETED 가 되고 체인 좌표 4개가 채워진다', async () => {
      const row = await prisma.pointTransaction.findFirstOrThrow({
        where: { userId },
      });

      expect(row.status).toBe('COMPLETED');
      expect(row.chainId).not.toBeNull();
      expect(row.txHash).not.toBeNull();
      expect(row.logIndex).not.toBeNull();
      expect(row.blockNumber).not.toBeNull();
    });

    it('원장 줄이 늘지 않는다 — 기존 줄을 고치는 것이다', async () => {
      expect(await prisma.pointTransaction.count({ where: { userId } })).toBe(
        1,
      );
    });
  });

  // 완료 기준 ③ — 이 파일에서만 확인할 수 있는 항목이다.
  describe('결제만으로는 잔액이 늘지 않는다', () => {
    it('PAID 줄만 있고 민팅 로그가 없으면 잔액이 0 이다', async () => {
      await putPaidCharge();

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
      const row = await prisma.pointTransaction.findFirstOrThrow({
        where: { userId },
      });
      expect(row.status).toBe('PAID');
    });

    /**
     * 결정 A-1 — `REQUESTED` 줄에 민팅이 붙으면 *결제를 확인하지 않고 민팅했다* 는
     * 사고를 정상 처리해 버린다. 걸러내면 그 줄이 `REQUESTED` 로 잔류해 드러난다.
     */
    it('REQUESTED 줄에는 민팅이 붙지 않는다', async () => {
      await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'CHARGE',
          status: 'REQUESTED',
          amount: AMOUNT,
        },
      });
      chain.emit(minted({ to: WALLET, value: AMOUNT }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
      const row = await prisma.pointTransaction.findFirstOrThrow({
        where: { userId },
      });
      expect(row.status).toBe('REQUESTED');
    });
  });

  // 완료 기준 ④ — 잔액은 누적값이라 본질적으로 멱등하지 않다. 가장 위험한 항목이다.
  describe('재처리해도 중복 증가하지 않는다', () => {
    beforeEach(async () => {
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }));
      await advanceAndTick();
      expect(await balanceOf()).toBe(AMOUNT);
    });

    it('커서를 되돌려 같은 구간을 다시 흘려도 잔액이 그대로다', async () => {
      await prisma.indexerCursor.deleteMany({});
      await indexer.tick();

      expect(await balanceOf()).toBe(AMOUNT);
    });

    it('replay 를 돌려도 잔액이 그대로다', async () => {
      await replay.run();

      expect(await balanceOf()).toBe(AMOUNT);
    });

    it('replay 를 두 번 돌려도 잔액이 그대로다', async () => {
      await replay.run();
      await replay.run();

      expect(await balanceOf()).toBe(AMOUNT);
    });

    /**
     * **멱등 가드가 실제로 필요한 유일한 경우다.**
     *
     * `status: PAID` 조건 자체가 두 번째 멱등 장치로 동작한다 — 한 번 확정된 줄은
     * COMPLETED 가 되어 다시 잡히지 않는다. 그래서 PAID 줄이 하나면 가드를 지워도
     * 테스트가 통과한다(실측: 통합 16건 전부 통과).
     *
     * 구멍은 **같은 금액의 PAID 줄이 또 남아 있을 때**다. 가드가 없으면 replay 가 그
     * 줄을 잡아 잔액을 한 번 더 늘린다 — 결제 한 건에 포인트 두 배다.
     */
    it('같은 금액 PAID 줄이 더 있어도 replay 가 잔액을 늘리지 않는다', async () => {
      await putPaidCharge();

      await replay.run();

      expect(await balanceOf()).toBe(AMOUNT);
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'COMPLETED' },
        }),
      ).toBe(1);
    });

    it('replay 가 원장 줄을 늘리거나 상태를 되돌리지 않는다', async () => {
      await replay.run();

      const rows = await prisma.pointTransaction.findMany({
        where: { userId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('COMPLETED');
    });
  });

  describe('결합할 수 없는 상황', () => {
    it('짝이 되는 PAID 줄이 없으면 잔액이 안 움직이고 원장 줄도 생기지 않는다', async () => {
      chain.emit(minted({ to: WALLET, value: AMOUNT }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
      // **원장에 없는 돈을 만들지 않는다**(결정 B-1).
      expect(await prisma.pointTransaction.count({ where: { userId } })).toBe(
        0,
      );
      // 원장(chain_events)에는 남아야 나중에 replay 로 되살릴 수 있다.
      expect(await prisma.chainEvent.count()).toBe(1);
    });

    it('충전 줄을 나중에 넣고 replay 하면 확정된다', async () => {
      chain.emit(minted({ to: WALLET, value: AMOUNT }));
      await advanceAndTick();
      expect(await balanceOf()).toBe(0n);

      await putPaidCharge();
      // replay 는 핸들러만 다시 흘리므로 연결까지다. 확정은 판정 틱이 한다.
      await replay.run();
      await mintFinality.tick();

      expect(await balanceOf()).toBe(AMOUNT);
    });

    it('금액이 다르면 붙지 않는다', async () => {
      await putPaidCharge(AMOUNT);
      chain.emit(minted({ to: WALLET, value: AMOUNT + 1n }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
    });

    it('가입하지 않은 지갑으로 민팅되면 건너뛴다', async () => {
      await putPaidCharge();
      chain.emit(minted({ to: `0x${'c'.repeat(40)}`, value: AMOUNT }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
    });

    /**
     * 소각(인출 확정)은 S15P21A503-199 의 몫이다. 이 티켓은 자리만 비워 뒀다.
     *
     * **PAID 줄을 남겨 둔 상태로 소각을 흘리는 것이 요점이다.** 확정 뒤에 소각하면 잡을
     * 줄이 없어서 소각이 잘못 처리돼도 잔액이 안 움직인다.
     *
     * 무엇을 잡는지 실측으로 확인했다 — 사용자를 `args.to` 대신 `args.from` 으로 찾도록
     * 망가뜨리면(소각이 충전으로 처리된다) 이 테스트가 깨진다. 반면 분기 조건만
     * `from === 0x0 || to === 0x0` 으로 넓히는 것은 **동작을 바꾸지 않아** 깨지지 않는다 —
     * 소각의 `to` 가 0x0 이라 사용자 조회가 실패해 그대로 건너뛰기 때문이다.
     * 그 차이는 warn 로그로만 드러나고, 유닛 스펙의 `소각 … 경고를 남기지 않는다` 가 본다.
     */
    it('소각 로그는 PAID 줄이 남아 있어도 확정하지 않는다', async () => {
      await putPaidCharge();
      chain.emit(burned({ from: WALLET, value: AMOUNT }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
      const row = await prisma.pointTransaction.findFirstOrThrow({
        where: { userId },
      });
      expect(row.status).toBe('PAID');
    });

    it('확정 이후에 온 소각도 잔액을 줄이지 않는다', async () => {
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }, { logIndex: 0 }));
      await advanceAndTick();
      expect(await balanceOf()).toBe(AMOUNT);

      chain.emit(burned({ from: WALLET, value: AMOUNT }, { logIndex: 1 }));
      await advanceAndTick();

      expect(await balanceOf()).toBe(AMOUNT);
    });
  });

  /**
   * 티켓 완료 기준 — **확정 대기 · 확정 · 확정 조회 실패 · 재조직**을 로컬에서 모사한다.
   *
   * 판정값을 목에 심어 네 상황을 만든다. 판정 규칙 자체(확인 수 + 해시 비교)는
   * `src/clients/chain/finality.decision.spec.ts` 가 본다 — 목이 규칙을 재현하면 규칙이
   * 두 곳에 생겨, 규칙이 틀려도 목 위의 테스트는 계속 통과한다.
   */
  describe('최종 확정 판정', () => {
    beforeEach(async () => {
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }));
    });

    it('확정 대기 — 좌표는 채워지고 상태와 잔액은 그대로다', async () => {
      finality.setVerdict('PENDING');

      await advanceAndTick();

      const row = await chargeRow();
      expect(row.status).toBe('PAID');
      // 연결은 끝났다. 이 좌표가 다음 판정 틱이 그 줄을 다시 찾는 근거다.
      expect(row.txHash).not.toBeNull();
      expect(row.logIndex).not.toBeNull();
      expect(await balanceOf()).toBe(0n);
    });

    it('대기 뒤 확정되면 다음 판정 틱에서 완료된다', async () => {
      finality.setVerdict('PENDING');
      await advanceAndTick();
      expect(await balanceOf()).toBe(0n);

      finality.setVerdict('FINAL');
      await mintFinality.tick();

      expect(await balanceOf()).toBe(AMOUNT);
      expect((await chargeRow()).status).toBe('COMPLETED');
    });

    /**
     * 🔴 조회 실패는 *"확정됐다"* 가 아니라 *"모른다"* 다. 재조직은 그 블록이 사라졌다는
     * 뜻이므로 확정 근거가 없다. **둘 다 전환하지 않는다.**
     */
    it.each(['UNKNOWN', 'REORGED'] as const)(
      '%s 이면 상태도 잔액도 움직이지 않는다',
      async (verdict) => {
        finality.setVerdict(verdict);

        await advanceAndTick();

        expect((await chargeRow()).status).toBe('PAID');
        expect(await balanceOf()).toBe(0n);
      },
    );

    it('조회 실패가 이어져도 임의로 확정하지 않는다', async () => {
      finality.setVerdict('UNKNOWN');

      await advanceAndTick();
      await mintFinality.tick();
      await mintFinality.tick();

      expect((await chargeRow()).status).toBe('PAID');
      expect(await balanceOf()).toBe(0n);
    });

    // 판정 틱은 스케줄러가 계속 부른다. 확정된 줄을 다시 집어도 잔액이 또 늘면 안 된다.
    it('판정 틱을 여러 번 돌려도 잔액이 한 번만 늘어난다', async () => {
      await advanceAndTick();
      await mintFinality.tick();
      await mintFinality.tick();

      expect(await balanceOf()).toBe(AMOUNT);
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'COMPLETED' },
        }),
      ).toBe(1);
    });

    /**
     * 🔴 **다른 체인의 줄이 대기열 선두를 막지 못해야 한다.**
     *
     * 그 줄은 이 체인에 존재할 이유가 없어 영원히 판정 불가다. 후보를 오래된 것부터
     * 상한(20)만큼 집으므로, 그런 줄이 후보에 들어오면 **이후의 정상 충전이 하나도
     * 확정되지 않는다.** 상한을 꽉 채워야 드러나는 결함이라 20건을 심는다.
     */
    it('다른 체인의 대기 줄로 상한이 차 있어도 이번 충전이 확정된다', async () => {
      await prisma.pointTransaction.createMany({
        data: Array.from({ length: 20 }, (_, i) => ({
          userId,
          direction: 'CHARGE',
          status: 'PAID',
          amount: AMOUNT,
          chainId: FIXTURE_CHAIN_ID + 1,
          txHash: `0x${i.toString(16).padStart(64, '9')}`,
          logIndex: 0,
          // 이번 충전보다 오래된 줄이라 FIFO 정렬에서 앞에 선다.
          createdAt: new Date(Date.now() - 60_000),
        })),
      });

      await advanceAndTick();

      expect(await balanceOf()).toBe(AMOUNT);
    });

    // 연결되지 않은 줄(`logIndex` 없음)은 판정 대상이 아니다 — 재전송 판단은 복구의 몫이다.
    it('민팅 로그를 못 본 줄은 판정 대상이 아니다', async () => {
      await putSentCharge(`0x${'c'.repeat(64)}`);

      await mintFinality.tick();

      expect(await balanceOf()).toBe(0n);
    });
  });

  /**
   * 🔴 **티켓 완료 기준 5 — "Hard 가 확보된 대기 베팅**만** 전송 가능 상태로 전환한다".**
   *
   * ## 이 블록이 없으면 무엇이 비는가
   *
   * `balance-ledger.integration-spec.ts`(S15P21A503-355)가 §8-1 시나리오를 검증하지만,
   * 그것은 **`confirmToHard` 를 직접 부른다.** 원장 함수는 증명되고 **확정 경로는 증명되지
   * 않는다** — 민팅 로그 → 인덱서 연결 → 확정 판정 → 재배정으로 이어지는 사슬이다.
   * 그 사슬 어디가 끊겨도, 판정 게이트를 누가 우회해도 깨지는 스펙이 없었다.
   *
   * ## "전송 가능" 을 무엇으로 보는가
   *
   * `bets.reservedSoft` 값 자체다. 정책 §1-3(b) 가 *"`reservedSoft > 0` 인 베팅은 릴레이어가
   * 절대 집지 않는다"* 로 못 박았다. **릴레이어 대기열 조회를 여기서 복제하지 않는다** —
   * 그 조건은 릴레이어 스펙의 소유이고, 두 곳에 두면 조건이 바뀔 때 갈라진다.
   */
  describe('확정이 대기 베팅을 전송 가능하게 만든다', () => {
    let betId: bigint;

    beforeEach(async () => {
      // ① 선지급 — Soft 만 있고 Hard 는 0 이다.
      const charge = await putPaidCharge();
      await prisma.user.update({
        where: { id: userId },
        data: { softBalance: AMOUNT },
      });
      await prisma.pointTransaction.update({
        where: { id: charge.id },
        data: { softGranted: AMOUNT },
      });

      // ② 베팅 접수 — 가용 Hard 가 0 이라 전액 Soft 예약이 된다 (전송 대기).
      betId = await putWaitingBet(BET_AMOUNT);

      chain.emit(minted({ to: WALLET, value: AMOUNT }));
    });

    it('연결만 되고 확정 전이면 예약이 Soft 에 그대로 있다', async () => {
      finality.setVerdict('PENDING');

      await advanceAndTick();

      // 로그는 붙었다 — 좌표가 채워졌다.
      expect((await chargeRow()).logIndex).not.toBeNull();
      // 그러나 전송 가능해지지 않았다. 체인에 토큰이 있다는 보장이 아직 없다.
      expect(await betRow(betId)).toMatchObject({
        reservedSoft: BET_AMOUNT,
        reservedHard: 0n,
      });
      expect(await userRow()).toMatchObject({
        softBalance: AMOUNT,
        hardBalance: 0n,
        softReserved: BET_AMOUNT,
        hardReserved: 0n,
      });
    });

    it('확정 판정을 통과하면 예약이 Hard 로 옮겨져 전송 가능해진다', async () => {
      const before = await userRow();
      const totalBefore = before.softBalance + before.hardBalance;

      await advanceAndTick();

      // 🔴 이 한 줄이 완료 기준 5 다 — reservedSoft 가 0 이 되어야 릴레이어가 집는다.
      expect(await betRow(betId)).toMatchObject({
        reservedSoft: 0n,
        reservedHard: BET_AMOUNT,
      });
      const after = await userRow();
      expect(after).toMatchObject({
        softBalance: 0n,
        hardBalance: AMOUNT,
        softReserved: 0n,
        hardReserved: BET_AMOUNT,
      });
      // I6 — 전환은 이동이지 지급이 아니다. 총액이 늘지 않았다.
      expect(after.softBalance + after.hardBalance).toBe(totalBefore);
      expect((await chargeRow()).status).toBe('COMPLETED');
    });

    /**
     * 🔴 완료 기준 5 의 **"~만"** 이 여기 있다. 확정을 확인하지 못한 상태에서 전환하면
     * 체인에 없는 토큰으로 전송을 시도하게 된다.
     */
    it.each(['UNKNOWN', 'REORGED'] as const)(
      '%s 판정에서는 예약이 옮겨지지 않는다',
      async (verdict) => {
        finality.setVerdict(verdict);

        await advanceAndTick();
        await mintFinality.tick();

        expect(await betRow(betId)).toMatchObject({
          reservedSoft: BET_AMOUNT,
          reservedHard: 0n,
        });
        expect(await userRow()).toMatchObject({
          softBalance: AMOUNT,
          hardBalance: 0n,
        });
      },
    );

    // 완료 기준 4 — 재처리에도 예약과 잔액이 일치한다.
    it('판정 틱을 여러 번 돌려도 예약과 잔액이 한 번만 움직인다', async () => {
      await advanceAndTick();
      await mintFinality.tick();
      await mintFinality.tick();

      expect(await betRow(betId)).toMatchObject({
        reservedSoft: 0n,
        reservedHard: BET_AMOUNT,
      });
      expect(await userRow()).toMatchObject({
        softBalance: 0n,
        hardBalance: AMOUNT,
        softReserved: 0n,
        hardReserved: BET_AMOUNT,
      });
    });

    // 대기 베팅에 덮이고 남은 Hard 는 그대로 쓸 수 있어야 한다.
    it('전환 뒤 남은 Hard 가 가용액으로 남는다', async () => {
      await advanceAndTick();

      expect(await balanceOf()).toBe(AMOUNT - BET_AMOUNT);
    });
  });

  describe('같은 금액 두 건', () => {
    /**
     * 해시가 기록되지 않은 줄은 `(userId, CHARGE, PAID, amount)` FIFO 폴백으로 찾는다.
     * 그래서 **어느 줄에 붙을지는 임의**다. 다만 총액과 줄 개수는 정확해야 한다 — 그것이
     * 이 폴백의 보장 범위이고, 해시가 있으면 아래 케이스처럼 모호함이 사라진다.
     */
    it('둘 다 민팅되면 총액과 완료 줄 개수가 맞는다', async () => {
      await putPaidCharge();
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }, { logIndex: 0 }));
      chain.emit(minted({ to: WALLET, value: AMOUNT }, { logIndex: 1 }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(AMOUNT * 2n);
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'COMPLETED' },
        }),
      ).toBe(2);
    });

    /**
     * 🔴 **해시가 있으면 역순으로 와도 각자의 줄에 붙는다.** FIFO 로는 두 줄을 가릴 수 없어
     * 나중 충전의 민팅이 앞 줄에 붙는다 — 총액은 맞지만 어느 결제가 확정됐는지 알 수 없다.
     */
    it('해시가 기록돼 있으면 역순으로 와도 각자의 줄에 붙는다', async () => {
      const first = `0x${'1'.repeat(64)}`;
      const second = `0x${'2'.repeat(64)}`;
      const a = await putSentCharge(first);
      const b = await putSentCharge(second);

      // 나중 충전의 민팅이 먼저 도착한다.
      chain.emit(
        minted({ to: WALLET, value: AMOUNT }, { txHash: second, logIndex: 0 }),
      );
      chain.emit(
        minted({ to: WALLET, value: AMOUNT }, { txHash: first, logIndex: 1 }),
      );

      await advanceAndTick();

      const rowA = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: a.id },
      });
      const rowB = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: b.id },
      });
      expect(rowA.txHash).toBe(first);
      expect(rowA.logIndex).toBe(1);
      expect(rowB.txHash).toBe(second);
      expect(rowB.logIndex).toBe(0);
      expect(rowA.status).toBe('COMPLETED');
      expect(rowB.status).toBe('COMPLETED');
      expect(await balanceOf()).toBe(AMOUNT * 2n);
    });

    /**
     * 🔴 **한쪽 해시만 기록됐을 때가 가장 위험하다.** 폴백이 미연결 조건을 빼먹으면 뒤 로그가
     * 앞서 연결된 줄의 좌표를 덮어써, 민팅 두 건 중 하나가 원장에서 떨어진다.
     */
    it('한쪽만 해시가 있어도 두 줄이 각각 확정된다', async () => {
      const known = `0x${'3'.repeat(64)}`;
      const unknown = `0x${'4'.repeat(64)}`;
      await putSentCharge(known);
      await putPaidCharge();

      chain.emit(
        minted({ to: WALLET, value: AMOUNT }, { txHash: known, logIndex: 0 }),
      );
      chain.emit(
        minted({ to: WALLET, value: AMOUNT }, { txHash: unknown, logIndex: 1 }),
      );

      await advanceAndTick();

      expect(await balanceOf()).toBe(AMOUNT * 2n);
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'COMPLETED' },
        }),
      ).toBe(2);
    });

    // 한 건만 민팅되면 나머지가 PAID 로 잔류한다 — 그것이 실패 신호가 된다.
    it('한 건만 민팅되면 나머지는 PAID 로 남는다', async () => {
      await putPaidCharge();
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(AMOUNT);
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'PAID' },
        }),
      ).toBe(1);
    });
  });

  /**
   * 🔴 S15P21A503-453 (감사 FIN-02) — 판정 불가 줄이 대기열을 전역으로 막았다.
   *
   * `REORGED`·`UNKNOWN` 분기가 아무것도 쓰지 않아 그 줄의 `updatedAt` 이 그대로였고,
   * 후보를 `createdAt asc` + `take 20` 으로 집으므로 **매 틱 같은 20건만 집혔다.**
   * 뒤에 선 정상 충전은 하나도 확정되지 않는다 — 한 사람의 판정 불가 줄이
   * **전체 사용자의 Soft→Hard 전환을 멈춘다.**
   */
  describe('판정 불가 줄이 큐를 막지 않는다 (S15P21A503-453)', () => {
    /**
     * 영구 판정 불가 줄 하나. 좌표는 박혀 있는데 **관측 원장 줄이 없다** —
     * `judge()` 가 `observed === null` 로 빠져 `UNKNOWN` 이 된다.
     *
     * 목 어댑터를 건드리지 않고 DB 만으로 만들 수 있어 다른 테스트와 간섭하지 않는다.
     */
    async function putStuckCharge(seq: number) {
      return prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'CHARGE',
          status: 'PAID',
          amount: AMOUNT,
          chainId: FIXTURE_CHAIN_ID,
          txHash: `0x${seq.toString(16).padStart(64, 'c')}`,
          logIndex: 0,
        },
        select: { id: true },
      });
    }

    it('🔴 상한만큼(20건) 막혀 있어도 신규 FINAL 이 확정된다', async () => {
      // 상한을 정확히 채운다. 예전 코드에서는 이 20건이 매 틱 선두를 독점했다.
      for (let i = 0; i < 20; i++) await putStuckCharge(i);

      // 그 뒤에 정상 충전을 넣는다 — `updatedAt` 이 더 최신이라 큐의 **맨 뒤**다.
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }));
      chain.advanceBlocks(10);
      await indexer.tick();

      // 틱 1 — 막힌 20건을 훑고 전부 뒤로 민다. 확정은 아직 없다.
      const first = await mintFinality.tick();
      expect(first.confirmed).toBe(0);
      expect(first.unknown).toBe(20);

      // 틱 2 — 밀려난 자리에 정상 충전이 들어와 확정된다.
      const second = await mintFinality.tick();
      expect(second.confirmed).toBe(1);
      expect(await balanceOf()).toBe(AMOUNT);
    });

    it('🔴 막힌 줄은 잔액·상태를 유지한 채 사유만 받는다', async () => {
      const stuck = await putStuckCharge(99);

      await mintFinality.tick();

      const row = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: stuck.id },
      });
      // *"모른다"* 는 실패가 아니다. 여기서 회수하면 늦게 확정된 민팅이 잔액 없이 확정된다.
      expect(row.status).toBe('PAID');
      expect(row.failReason).toMatch(/^MINT_FINALITY_UNRESOLVED: /);
      expect(await balanceOf()).toBe(0n);
    });
  });

  /**
   * 🔴 S15P21A503-453 완료 기준 — *"재포함된 tx 가 결국 확정에 도달하는 경로를 만든다"*.
   *
   * 그 경로는 세 컴포넌트가 이어받아 완결한다.
   *
   * ```text
   * ① [431] ReorgService.relinkPending  구 좌표를 끊거나 새 좌표로 짚는다
   * ② indexer/handlers/transfer.ts      재채굴 로그를 logIndex: null 인 줄에 다시 붙인다
   * ③ [453] MintFinalityService         갱신된 좌표로 최종 확정을 짓는다  ← 여기가 이 티켓
   * ```
   *
   * 이 테스트가 검증하는 것은 **③ 이다** — ①·② 를 거쳐 좌표가 새 블록으로 갱신된 줄이
   * 실제로 `COMPLETED` 에 도달하는가. ①·② 자체는 각 티켓의 스펙이 덮는다.
   */
  it('🔴 재조직 뒤 좌표가 새 블록으로 갱신되면 확정에 도달한다 (S15P21A503-453)', async () => {
    // 정상 경로로 좌표를 붙이되 확정은 미룬다.
    await putPaidCharge();
    chain.emit(minted({ to: WALLET, value: AMOUNT }));
    chain.advanceBlocks(10);
    await indexer.tick();

    finality.setVerdict('REORGED');
    const reorgTick = await mintFinality.tick();

    expect(reorgTick.reorged).toBe(1);
    const held = await chargeRow();
    // 되돌리지 않는다 — 큐에서 뒤로 밀 뿐이다.
    expect(held.status).toBe('PAID');
    expect(held.failReason).toMatch(/^MINT_FINALITY_UNRESOLVED: 재조직/);
    expect(await balanceOf()).toBe(0n);

    // ①·② 의 결과를 흉내 낸다 — 재채굴된 블록의 관측 줄이 생기고 좌표가 그리로 갱신된다.
    const relinked = await prisma.chainEvent.findFirstOrThrow({
      where: { chainId: FIXTURE_CHAIN_ID, txHash: held.txHash! },
    });
    await prisma.pointTransaction.update({
      where: { id: held.id },
      data: { blockNumber: relinked.blockNumber, logIndex: relinked.logIndex },
    });

    // ③ 갱신된 좌표로 확정에 도달한다.
    finality.setVerdict('FINAL');
    const settled = await mintFinality.tick();

    expect(settled.confirmed).toBe(1);
    expect((await chargeRow()).status).toBe('COMPLETED');
    expect(await balanceOf()).toBe(AMOUNT);
  });
});
