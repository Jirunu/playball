import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { expectInvariants as expectInvariantsFor } from './fixtures/invariants';
import {
  availableForBet,
  availableForWithdraw,
  chargedAmountSince,
  clawbackSoft,
  confirmToHard,
  consumeReservation,
  creditHard,
  grantSoft,
  rebalanceReservations,
  releaseReservation,
  reserveForBet,
  reserveForWithdraw,
  type SoftGrantLimits,
} from '../src/balance/ledger';
import { kstDayStart } from '../src/common/time/kst';
import { PrismaModule } from '../src/common/prisma/prisma.module';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * 잔액·예약 원장 (S15P21A503-355).
 *
 * ## 왜 실 DB 가 필요한가
 *
 * 이 모듈의 핵심은 **판정과 갱신이 한 문장**이라는 성질이고, 그 문장은 `$executeRaw` 라
 * **타입 검사 밖**이다. 목으로는 문장이 실제로 무엇을 하는지 볼 수 없다 — 컬럼명을 틀려도
 * 목은 통과한다. `LEAST(...)` 의 배정 계산과 `FOR UPDATE` 의 직렬화도 마찬가지다.
 *
 * 다른 스펙들은 "핸들러가 원장을 부르러 갔는가" 까지만 보고, **무엇이 실제로 옳은지는
 * 이 파일이 본다.**
 *
 * ## 여기서만 실행되는 함수가 있다
 *
 * `grantSoft` · `clawbackSoft` 는 아직 프로덕션 호출자가 없다(선지급 356, 복구 359).
 * 계약을 355 가 소유하므로 함께 만들었고, **이 스펙이 유일한 호출자다.**
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const LOGIN_ID = 'balance-ledger-user';
const WALLET = '0x9999999999999999999999999999999999999999';
const CHAIN_EVENT_IDS = ['990001', '990002', '990003'];

/** 한도는 이 스펙의 관심사가 아니므로 넉넉히 둔다. 한도 자체는 아래 별도 describe 가 본다. */
const WIDE_LIMITS: SoftGrantLimits = {
  softMax: 10_000_000n,
  pendingMax: 100,
  dailyMax: 10_000_000n,
  // 값이 커서 경계가 어디든 걸리지 않는다. 일일 한도를 실제로 보는 것은 아래 전용 describe 다.
  dayStart: new Date(0),
};

describe('잔액·예약 원장 (Real DB on port 5443)', () => {
  let prisma: PrismaService;
  let userId: bigint;
  let eventIds: bigint[];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule(), PrismaModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    await prisma.$connect();
    await cleanUp();

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'dummy',
        nickname: '원장테스터',
        role: 'USER',
        walletAddress: WALLET,
        address: '서울시 강남구',
        email: 'balance-ledger@example.com',
        phone: '01000000000',
      },
      select: { id: true },
    });
    userId = user.id;

    eventIds = [];
    for (const [index, chainEventId] of CHAIN_EVENT_IDS.entries()) {
      const event = await prisma.bettingEvent.create({
        data: {
          chainEventId,
          metadataHash: `0x${'cd'.repeat(32)}`,
          title: `원장 테스트 경기 ${index}`,
          category: 'KBO',
          status: 'OPEN',
          startsAt: new Date('2026-09-10T09:00:00.000Z'),
          closesAt: new Date('2026-09-10T12:00:00.000Z'),
          minBet: 1n,
          maxBet: 1_000_000n,
          createdBy: userId,
          chainId: 31337,
          txHash: `0x${'9'.repeat(63)}${index}`,
          logIndex: 0,
          blockNumber: 100n,
        },
        select: { id: true },
      });
      eventIds.push(event.id);
    }
  });

  afterAll(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  /** 매 테스트는 잔액 0 · 예약 0 · 베팅 0 · 원장 0 에서 시작한다. */
  beforeEach(async () => {
    await prisma.bet.deleteMany({ where: { walletAddress: WALLET } });
    await prisma.pointTransaction.deleteMany({ where: { userId } });
    await prisma.user.update({
      where: { id: userId },
      data: {
        softBalance: 0n,
        hardBalance: 0n,
        softReserved: 0n,
        hardReserved: 0n,
      },
    });
  });

  async function cleanUp() {
    await prisma.bet.deleteMany({ where: { walletAddress: WALLET } });
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: LOGIN_ID } },
    });
    await prisma.bettingOption.deleteMany({
      where: { event: { chainEventId: { in: CHAIN_EVENT_IDS } } },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: { in: CHAIN_EVENT_IDS } },
    });
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
  }

  // ───────────────────────────────────────────────────────────
  // 헬퍼
  // ───────────────────────────────────────────────────────────

  const readUser = () =>
    prisma.user.findUniqueOrThrow({ where: { id: userId } });

  const readBet = (id: bigint) =>
    prisma.bet.findUniqueOrThrow({ where: { id } });

  /**
   * 충전 원장 줄을 만든다. 상태 전이는 이 스펙의 관심사가 아니라 `PAID` 로 둔다.
   *
   * 일일 한도 스펙(S15P21A503-648)만 `status`·`createdAt` 을 바꿔 쓴다 — 확정된 줄과
   * 어제 줄을 **실제로 심어야** 집계 조건이 검증된다. 나머지 호출부의 동작은 그대로다.
   */
  async function putCharge(
    amount: bigint,
    overrides: { status?: string; createdAt?: Date } = {},
  ): Promise<bigint> {
    const row = await prisma.pointTransaction.create({
      data: {
        userId,
        direction: 'CHARGE',
        amount,
        status: overrides.status ?? 'PAID',
        ...(overrides.createdAt === undefined
          ? {}
          : { createdAt: overrides.createdAt }),
        paymentId: `pay-${Date.now().toString()}-${Math.random().toString(36).slice(2)}`,
      },
      select: { id: true },
    });
    return row.id;
  }

  /** 접수 API 가 만들 베팅 행. 예약은 아직 없다 — `reserveForBet` 이 채운다. */
  async function putBet(
    eventIndex: number,
    amount: bigint,
    deadline: Date,
  ): Promise<bigint> {
    const row = await prisma.bet.create({
      data: {
        eventId: eventIds[eventIndex] ?? 0n,
        walletAddress: WALLET,
        userId,
        optionIndex: 0,
        amount,
        status: 'QUEUED',
        signature: `0x${'f'.repeat(130)}`,
        nonce: `${Date.now().toString()}${eventIndex.toString()}`,
        deadline,
      },
      select: { id: true },
    });
    return row.id;
  }

  /** 인출 원장 줄. */
  async function putWithdrawal(amount: bigint): Promise<bigint> {
    const row = await prisma.pointTransaction.create({
      data: {
        userId,
        direction: 'WITHDRAW',
        amount,
        status: 'REQUESTED',
        nonce: `${Date.now().toString()}9`,
      },
      select: { id: true },
    });
    return row.id;
  }

  /**
   * 회계 불변식 I1~I9 를 전수 검사한다 (정책 문서 §2-1).
   *
   * **매 시나리오 종료 시점에 부른다.** 중간 상태(잔액만 옮기고 재배정 전)는 깨져 있는 것이
   * 정상이고, 같은 트랜잭션 안에서 회복되므로 커밋 시점에는 언제나 성립한다.
   *
   * I6(전환이 총액을 바꾸지 않는다)·I7(체인 대사)은 두 시점을 비교해야 하는 성질이라
   * 여기서 보지 않는다 — I6 은 §8-1 시나리오가 직접 비교하고, I7 은 체인이 필요하다.
   *
   * 🔴 검사 본문은 [`fixtures/invariants.ts`](./fixtures/invariants.ts) 로 옮겼다
   * (S15P21A503-363). 사슬을 가로지르는 스펙이 **같은 그물**을 써야 재배정 호출 지점의
   * 누락(I9)을 잡을 수 있기 때문이다. 여기에 사본을 되살리지 않는다 — 두 벌이 되면
   * 갈라지고, 갈라진 쪽은 아무것도 지키지 못한다.
   */
  const expectInvariants = (): Promise<void> =>
    expectInvariantsFor(prisma, userId);

  // ───────────────────────────────────────────────────────────
  // §8-1 대표 시나리오
  // ───────────────────────────────────────────────────────────

  describe('대표 시나리오 — 선지급 → Soft 베팅 → 확정 → 소비', () => {
    it('네 단계가 정책 문서 §8-1 표와 정확히 같다', async () => {
      const chargeId = await putCharge(1000n);

      // ① 충전 1000 선지급 — soft 1000 / hard 0
      await prisma.$transaction((tx) =>
        grantSoft(tx, userId, chargeId, 1000n, WIDE_LIMITS),
      );

      let user = await readUser();
      expect(user.softBalance).toBe(1000n);
      expect(user.hardBalance).toBe(0n);
      expect(availableForBet(user)).toBe(1000n);
      // 🔴 Soft 로는 인출할 수 없다. 체인에 없는 토큰은 소각 대상이 아니다.
      expect(availableForWithdraw(user)).toBe(0n);
      await expectInvariants();

      // ② 베팅 A 300 접수 — 가용 Hard 가 0 이라 전액 Soft 예약이 된다
      const betA = await putBet(0, 300n, new Date('2026-09-10T11:00:00.000Z'));
      const reserved = await prisma.$transaction((tx) =>
        reserveForBet(tx, userId, betA, 300n),
      );

      expect(reserved).toEqual({
        ok: true,
        split: { reservedSoft: 300n, reservedHard: 0n },
      });
      user = await readUser();
      expect(availableForBet(user)).toBe(700n);
      expect(availableForWithdraw(user)).toBe(0n);
      // 🔴 전송 불가 상태의 표식이다. 릴레이어가 이 행을 집지 않는다.
      expect((await readBet(betA)).reservedSoft).toBe(300n);
      await expectInvariants();

      const totalBefore = user.softBalance + user.hardBalance;

      // ③ 민팅 최종 확정 — Soft 가 Hard 로 **이동**한다
      await prisma.$transaction((tx) =>
        confirmToHard(tx, userId, chargeId, 1000n),
      );

      user = await readUser();
      expect(user.softBalance).toBe(0n);
      expect(user.hardBalance).toBe(1000n);
      // I6 — 전환은 이동이지 지급이 아니다. 총액이 늘지 않았다.
      expect(user.softBalance + user.hardBalance).toBe(totalBefore);
      // 재배정이 A 의 Soft 예약을 Hard 로 옮겨 **전송 가능해졌다**.
      expect(await readBet(betA)).toMatchObject({
        reservedSoft: 0n,
        reservedHard: 300n,
      });
      expect(availableForBet(user)).toBe(700n);
      expect(availableForWithdraw(user)).toBe(700n);
      await expectInvariants();

      // ④ 베팅 온체인 확정 — 잔액과 잠금이 같은 값만큼 함께 준다
      await prisma.$transaction((tx) => consumeReservation(tx, 'BET', betA));

      user = await readUser();
      expect(user.hardBalance).toBe(700n);
      expect(user.hardReserved).toBe(0n);
      expect(availableForBet(user)).toBe(700n);
      await expectInvariants();
    });
  });

  // ───────────────────────────────────────────────────────────
  // §8-2 보조 시나리오 — 가장 놓치기 쉬운 경로
  // ───────────────────────────────────────────────────────────

  describe('예약 해제가 다른 베팅을 전송 가능하게 만든다', () => {
    it('🔴 hard 는 한 번도 변하지 않는데 전환이 일어난다', async () => {
      // hard 1000 을 만든다 (충전 → 확정).
      const funded = await putCharge(1000n);
      await prisma.$transaction(async (tx) => {
        await grantSoft(tx, userId, funded, 1000n, WIDE_LIMITS);
        await confirmToHard(tx, userId, funded, 1000n);
      });
      // soft 500 을 더한다.
      const pending = await putCharge(500n);
      await prisma.$transaction((tx) =>
        grantSoft(tx, userId, pending, 500n, WIDE_LIMITS),
      );

      // ① A 600 접수 — 가용 Hard 1000 중 600 을 써 **전액 Hard** (처음부터 전송 가능)
      const betA = await putBet(0, 600n, new Date('2026-09-10T11:00:00.000Z'));
      await prisma.$transaction((tx) => reserveForBet(tx, userId, betA, 600n));
      expect(await readBet(betA)).toMatchObject({
        reservedSoft: 0n,
        reservedHard: 600n,
      });

      // ② B 700 접수 — 남은 Hard 400 을 다 쓰고 모자란 300 만 Soft 로 채운다
      const betB = await putBet(1, 700n, new Date('2026-09-10T11:30:00.000Z'));
      await prisma.$transaction((tx) => reserveForBet(tx, userId, betB, 700n));

      let user = await readUser();
      expect(await readBet(betB)).toMatchObject({
        reservedSoft: 300n,
        reservedHard: 400n,
      });
      // 이때 가용 Hard 가 0 이 된다 → I9
      expect(availableForWithdraw(user)).toBe(0n);
      const hardBefore = user.hardBalance;
      await expectInvariants();

      // ③④ A 만료 거절 → 해제. 해제가 내부에서 재배정까지 한다.
      await prisma.bet.update({
        where: { id: betA },
        data: { status: 'REJECTED', failReason: 'DEADLINE_EXPIRED' },
      });
      await prisma.$transaction((tx) => releaseReservation(tx, 'BET', betA));

      user = await readUser();
      // 🔴 `hardBalance` 는 1000 그대로다 — 움직인 것은 `hardReserved` 뿐이다.
      expect(user.hardBalance).toBe(hardBefore);
      // B 의 Soft 예약 300 이 흡수되어 **B 가 전송 가능해졌다.**
      expect(await readBet(betB)).toMatchObject({
        reservedSoft: 0n,
        reservedHard: 700n,
      });
      expect(user.softReserved).toBe(0n);
      expect(user.hardReserved).toBe(700n);
      await expectInvariants();
    });

    it('재배정은 deadline 이 이른 베팅부터 살린다 — createdAt 순이 아니다', async () => {
      const pending = await putCharge(1000n);
      await prisma.$transaction((tx) =>
        grantSoft(tx, userId, pending, 1000n, WIDE_LIMITS),
      );

      // 먼저 접수됐지만 여유가 많은 A, 나중에 접수됐지만 곧 죽는 B.
      const betA = await putBet(0, 400n, new Date('2026-09-10T11:59:00.000Z'));
      await prisma.$transaction((tx) => reserveForBet(tx, userId, betA, 400n));
      const betB = await putBet(1, 400n, new Date('2026-09-10T10:00:00.000Z'));
      await prisma.$transaction((tx) => reserveForBet(tx, userId, betB, 400n));

      // 400 만큼의 Hard 가 생긴다 — 둘 중 하나만 살릴 수 있다.
      const funded = await putCharge(400n);
      await prisma.$transaction(async (tx) => {
        await grantSoft(tx, userId, funded, 400n, WIDE_LIMITS);
        await confirmToHard(tx, userId, funded, 400n);
      });

      // 🔴 먼저 죽을 B 가 덮인다. createdAt 순이면 A 가 덮이고 B 가 만료됐을 것이다.
      expect((await readBet(betB)).reservedHard).toBe(400n);
      expect((await readBet(betA)).reservedHard).toBe(0n);
      await expectInvariants();
    });
  });

  // ───────────────────────────────────────────────────────────
  // 동시성 — 판정과 갱신이 한 문장이라는 성질
  // ───────────────────────────────────────────────────────────

  describe('동시 요청', () => {
    it('🔴 합이 가용액을 넘는 베팅 2건을 동시에 보내면 하나만 통과한다', async () => {
      const funded = await putCharge(10_000n);
      await prisma.$transaction(async (tx) => {
        await grantSoft(tx, userId, funded, 10_000n, WIDE_LIMITS);
        await confirmToHard(tx, userId, funded, 10_000n);
      });

      const betA = await putBet(0, 8000n, new Date('2026-09-10T11:00:00.000Z'));
      const betB = await putBet(1, 8000n, new Date('2026-09-10T11:00:00.000Z'));

      const [a, b] = await Promise.all([
        prisma.$transaction((tx) => reserveForBet(tx, userId, betA, 8000n)),
        prisma.$transaction((tx) => reserveForBet(tx, userId, betB, 8000n)),
      ]);

      expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
      const user = await readUser();
      expect(user.hardReserved).toBe(8000n);
      await expectInvariants();
    });

    it('베팅과 인출이 같은 Hard 를 두 번 쓰지 못한다', async () => {
      const funded = await putCharge(1000n);
      await prisma.$transaction(async (tx) => {
        await grantSoft(tx, userId, funded, 1000n, WIDE_LIMITS);
        await confirmToHard(tx, userId, funded, 1000n);
      });

      const betA = await putBet(0, 800n, new Date('2026-09-10T11:00:00.000Z'));
      const wd = await putWithdrawal(800n);

      const [bet, withdrawal] = await Promise.all([
        prisma.$transaction((tx) => reserveForBet(tx, userId, betA, 800n)),
        prisma.$transaction((tx) => reserveForWithdraw(tx, userId, wd, 800n)),
      ]);

      expect([bet.ok, withdrawal.ok].filter(Boolean)).toHaveLength(1);
      await expectInvariants();
    });
  });

  // ───────────────────────────────────────────────────────────
  // 멱등 — 재처리·워커 재시작이 잔액을 망가뜨리지 못한다
  // ───────────────────────────────────────────────────────────

  describe('멱등', () => {
    it('예약 해제를 두 번 불러도 두 번째는 아무 변화가 없다', async () => {
      const funded = await putCharge(1000n);
      await prisma.$transaction(async (tx) => {
        await grantSoft(tx, userId, funded, 1000n, WIDE_LIMITS);
        await confirmToHard(tx, userId, funded, 1000n);
      });
      const betA = await putBet(0, 300n, new Date('2026-09-10T11:00:00.000Z'));
      await prisma.$transaction((tx) => reserveForBet(tx, userId, betA, 300n));

      await prisma.$transaction((tx) => releaseReservation(tx, 'BET', betA));
      const once = await readUser();
      await prisma.$transaction((tx) => releaseReservation(tx, 'BET', betA));
      const twice = await readUser();

      // 🔴 옛 모델의 "환불" 은 두 번 실행되면 잔액이 두 번 늘었다. 해제는 그럴 수 없다.
      expect(twice.hardBalance).toBe(once.hardBalance);
      expect(twice.hardReserved).toBe(once.hardReserved);
      expect(availableForBet(twice)).toBe(1000n);
      await expectInvariants();
    });

    it('예약 소비를 두 번 불러도 잔액이 두 번 줄지 않는다', async () => {
      const funded = await putCharge(1000n);
      await prisma.$transaction(async (tx) => {
        await grantSoft(tx, userId, funded, 1000n, WIDE_LIMITS);
        await confirmToHard(tx, userId, funded, 1000n);
      });
      const betA = await putBet(0, 300n, new Date('2026-09-10T11:00:00.000Z'));
      await prisma.$transaction((tx) => reserveForBet(tx, userId, betA, 300n));

      await prisma.$transaction((tx) => consumeReservation(tx, 'BET', betA));
      await prisma.$transaction((tx) => consumeReservation(tx, 'BET', betA));

      const user = await readUser();
      expect(user.hardBalance).toBe(700n);
      await expectInvariants();
    });

    it('재배정은 옮길 것이 없으면 아무 일도 하지 않는다', async () => {
      const moved = await prisma.$transaction((tx) =>
        rebalanceReservations(tx, userId),
      );
      expect(moved).toBe(0n);
      await expectInvariants();
    });
  });

  // ───────────────────────────────────────────────────────────
  // Soft 회수 (§3-3) — 359 가 쓸 함수. 지금은 여기가 유일한 호출자다.
  // ───────────────────────────────────────────────────────────

  describe('Soft 회수', () => {
    it('충전 확정이 실패하면 그 Soft 에 기대던 예약이 통째로 풀린다', async () => {
      const pending = await putCharge(1000n);
      await prisma.$transaction((tx) =>
        grantSoft(tx, userId, pending, 1000n, WIDE_LIMITS),
      );
      const betA = await putBet(0, 300n, new Date('2026-09-10T11:00:00.000Z'));
      await prisma.$transaction((tx) => reserveForBet(tx, userId, betA, 300n));

      const released = await prisma.$transaction((tx) =>
        clawbackSoft(tx, userId, pending),
      );

      expect(released).toEqual([betA]);
      const user = await readUser();
      expect(user.softBalance).toBe(0n);
      expect(user.softReserved).toBe(0n);
      // 부분 해제를 하지 않는다 — 베팅 단위로 통째로 걷는다.
      expect(await readBet(betA)).toMatchObject({
        status: 'REJECTED',
        reservedSoft: 0n,
        reservedHard: 0n,
      });
      await expectInvariants();
    });

    it('Hard 로 덮인 베팅은 충전이 실패해도 살아남는다', async () => {
      // Hard 1000 을 먼저 만들고, 그 위에 Soft 충전을 얹는다.
      const funded = await putCharge(1000n);
      await prisma.$transaction(async (tx) => {
        await grantSoft(tx, userId, funded, 1000n, WIDE_LIMITS);
        await confirmToHard(tx, userId, funded, 1000n);
      });
      const pending = await putCharge(500n);
      await prisma.$transaction((tx) =>
        grantSoft(tx, userId, pending, 500n, WIDE_LIMITS),
      );

      // Hard 우선 배정이라 이 베팅은 전액 Hard 로 덮인다.
      const betA = await putBet(0, 300n, new Date('2026-09-10T11:00:00.000Z'));
      await prisma.$transaction((tx) => reserveForBet(tx, userId, betA, 300n));

      const released = await prisma.$transaction((tx) =>
        clawbackSoft(tx, userId, pending),
      );

      // 🔴 그 충전에 기대지 않은 베팅은 건드리지 않는다.
      expect(released).toEqual([]);
      expect(await readBet(betA)).toMatchObject({
        status: 'QUEUED',
        reservedHard: 300n,
      });
      const user = await readUser();
      expect(user.softBalance).toBe(0n);
      expect(availableForBet(user)).toBe(700n);
      await expectInvariants();
    });
  });

  // ───────────────────────────────────────────────────────────
  // 한도 (§5-3) — 356 이 값을 넘긴다. 판정은 이 모듈이 한다.
  // ───────────────────────────────────────────────────────────

  describe('선지급 한도', () => {
    it('Soft 총액 상한을 넘으면 지급하지 않는다', async () => {
      const chargeId = await putCharge(1000n);

      const result = await prisma.$transaction((tx) =>
        grantSoft(tx, userId, chargeId, 1000n, {
          ...WIDE_LIMITS,
          softMax: 999n,
        }),
      );

      expect(result).toEqual({ ok: false, reason: 'SOFT_LIMIT_EXCEEDED' });
      expect((await readUser()).softBalance).toBe(0n);
      await expectInvariants();
    });

    it('미확정 충전 건수 상한을 넘으면 지급하지 않는다', async () => {
      await putCharge(100n);
      const second = await putCharge(100n);

      const result = await prisma.$transaction((tx) =>
        grantSoft(tx, userId, second, 100n, {
          ...WIDE_LIMITS,
          pendingMax: 1,
        }),
      );

      expect(result).toEqual({
        ok: false,
        reason: 'SOFT_PENDING_LIMIT_EXCEEDED',
      });
      expect((await readUser()).softBalance).toBe(0n);
      await expectInvariants();
    });
  });

  // ───────────────────────────────────────────────────────────
  // 일일 충전 한도 (S15P21A503-648)
  // ───────────────────────────────────────────────────────────

  /**
   * "오늘 지급된 충전 금액의 합"에 걸리는 한도다. 위 두 한도와 **세는 대상이 다르다** —
   * 저쪽은 *지금 미확정인 것*이라 확정되면 풀리지만, 이쪽은 확정돼도 자정까지 안 풀린다.
   *
   * 🔴 **집계 조건이 틀려도 예외가 나지 않는다.** 상태 집합·자기 줄 제외·날짜 경계 중
   * 하나만 어긋나도 한도가 조용히 절반이 되거나 무력화된다. 목으로는 잡히지 않아
   * (그쪽은 `$executeRaw` 를 통째로 가로챈다) 이 스펙이 유일한 검문소다.
   */
  describe('일일 충전 한도', () => {
    /** 오늘 자정을 경계로 두고 일일 한도만 좁힌 설정. 나머지 두 한도는 걸리지 않는다. */
    const daily = (dailyMax: bigint): SoftGrantLimits => ({
      ...WIDE_LIMITS,
      dailyMax,
      dayStart: kstDayStart(new Date()),
    });

    /**
     * 🔴 **자기 줄 이중 계산 회귀.** 충전 줄은 `grantSoft` 보다 **먼저** `PAID` 로
     * INSERT 되므로(`grantOnPaid`), 집계가 자기 자신을 세면 10000 이 20000 으로 잡혀
     * 한도와 같은 금액조차 막힌다. `SOFT_PENDING_MAX_COUNT` 가 실제로는 4건만
     * 허용했던 것이 정확히 이 실수다.
     */
    it('그날 첫 충전이 한도와 같은 금액이면 통과한다', async () => {
      const chargeId = await putCharge(10_000n);

      const result = await prisma.$transaction((tx) =>
        grantSoft(tx, userId, chargeId, 10_000n, daily(10_000n)),
      );

      expect(result).toEqual({ ok: true });
      expect((await readUser()).softBalance).toBe(10_000n);
      await expectInvariants();
    });

    it('오늘 누적이 한도를 넘으면 지급하지 않는다', async () => {
      await putCharge(9000n);
      const second = await putCharge(2000n);

      const result = await prisma.$transaction((tx) =>
        grantSoft(tx, userId, second, 2000n, daily(10_000n)),
      );

      expect(result).toEqual({
        ok: false,
        reason: 'DAILY_CHARGE_LIMIT_EXCEEDED',
      });
      expect((await readUser()).softBalance).toBe(0n);
      await expectInvariants();
    });

    /**
     * 확정된 충전은 `softGranted` 가 0 으로 비워진다(`confirmToHard`). 집계가 그 칸을
     * 세면 **확정된 충전이 통째로 빠져** 하루에 몇 번이든 충전할 수 있게 된다.
     * 세야 하는 것은 `amount` 다.
     */
    it('확정된 충전(COMPLETED)도 오늘 사용량에 들어간다', async () => {
      await putCharge(9000n, { status: 'COMPLETED' });
      const next = await putCharge(2000n);

      const result = await prisma.$transaction((tx) =>
        grantSoft(tx, userId, next, 2000n, daily(10_000n)),
      );

      expect(result).toEqual({
        ok: false,
        reason: 'DAILY_CHARGE_LIMIT_EXCEEDED',
      });
      await expectInvariants();
    });

    /** 포인트를 받지 못한 줄이 한도를 깎으면 사용자가 납득할 수 없다. */
    it('실패한 충전(FAILED)은 오늘 사용량에 들어가지 않는다', async () => {
      await putCharge(9000n, { status: 'FAILED' });
      const next = await putCharge(2000n);

      const result = await prisma.$transaction((tx) =>
        grantSoft(tx, userId, next, 2000n, daily(10_000n)),
      );

      expect(result).toEqual({ ok: true });
      expect((await readUser()).softBalance).toBe(2000n);
      await expectInvariants();
    });

    /** 완료 기준 ③ — KST 자정을 넘기면 사용량이 0 으로 돌아간다. */
    it('어제 충전은 오늘 사용량에 들어가지 않는다', async () => {
      const todayStart = kstDayStart(new Date());
      // 어제 KST 23:59:59.999 — 경계를 1밀리초 차이로 물린다.
      await putCharge(9000n, {
        status: 'COMPLETED',
        createdAt: new Date(todayStart.getTime() - 1),
      });
      const next = await putCharge(2000n);

      const result = await prisma.$transaction((tx) =>
        grantSoft(tx, userId, next, 2000n, daily(10_000n)),
      );

      expect(result).toEqual({ ok: true });
      expect((await readUser()).softBalance).toBe(2000n);
      await expectInvariants();
    });

    /**
     * 🔴 두 한도가 **같은 기본값 `100,000`** 이라 동시에 걸리는 것이 기본 상황이다.
     * 이때 Soft 를 답하면 사용자는 *"확정되면 다시 된다"* 로 읽지만 실제로는 자정까지
     * 안 된다. **더 오래 막히는 쪽을 말한다.**
     */
    it('Soft 한도와 동시에 걸리면 일일 한도를 사유로 답한다', async () => {
      await putCharge(9000n);
      const second = await putCharge(2000n);

      const result = await prisma.$transaction((tx) =>
        grantSoft(tx, userId, second, 2000n, {
          ...daily(10_000n),
          softMax: 500n,
        }),
      );

      expect(result).toEqual({
        ok: false,
        reason: 'DAILY_CHARGE_LIMIT_EXCEEDED',
      });
      await expectInvariants();
    });
  });

  // ───────────────────────────────────────────────────────────
  // 오늘 사용액 집계 (S15P21A503-649)
  // ───────────────────────────────────────────────────────────

  /**
   * 일일 한도의 분모를 구하는 함수. **판정(`grantSoft` 의 실패 진단)과 조회(잔액 API)가
   * 같이 쓴다** — 두 곳이 각자 질의를 들면 조건이 갈리고, 갈리는 순간 화면이 "남았다"고 한
   * 금액이 서버에서 거절된다(그 거절은 결제 승인 뒤라 환불 대상이다).
   *
   * 위 `일일 충전 한도` 블록이 **판정 쪽**을 보고, 여기는 **조회 쪽이 쓰는 모양**(제외 없음)을
   * 본다. 제외 인자의 유무가 이 함수의 유일한 분기다.
   */
  describe('chargedAmountSince', () => {
    it('제외 없이 부르면 오늘 지급된 줄을 전부 더한다', async () => {
      await putCharge(1000n);
      await putCharge(2500n, { status: 'COMPLETED' });

      const total = await chargedAmountSince(
        prisma,
        userId,
        kstDayStart(new Date()),
      );

      expect(total).toBe(3500n);
    });

    it('제외 줄을 주면 그 줄만 빠진다', async () => {
      await putCharge(1000n);
      const mine = await putCharge(2500n);

      const total = await chargedAmountSince(
        prisma,
        userId,
        kstDayStart(new Date()),
        mine,
      );

      expect(total).toBe(1000n);
    });

    it('포인트를 받지 못한 줄(FAILED)과 어제 줄은 세지 않는다', async () => {
      const todayStart = kstDayStart(new Date());
      await putCharge(9000n, { status: 'FAILED' });
      await putCharge(7000n, {
        status: 'COMPLETED',
        createdAt: new Date(todayStart.getTime() - 1),
      });
      await putCharge(300n);

      expect(await chargedAmountSince(prisma, userId, todayStart)).toBe(300n);
    });

    it('오늘 충전이 없으면 null 이 아니라 0n 이다', async () => {
      expect(
        await chargedAmountSince(prisma, userId, kstDayStart(new Date())),
      ).toBe(0n);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 원장 밖에 있던 경로 (S15P21A503-444)
  // ───────────────────────────────────────────────────────────

  describe('소비 — Soft 예약이 걸린 베팅', () => {
    /**
     * 🔴 **감사 BAL-01 을 재현하고 막는다.**
     *
     * `consumeReservation('BET')` 이 `bets.reservedSoft` 를 0 으로 덮으면서
     * `users.softReserved` 는 정산하지 않았다. 행은 0 인데 집계는 남아
     * **I4(`softReserved = Σ 미결 bets.reservedSoft`)가 영구히 깨진다.**
     *
     * ## 오늘은 도달할 수 없다 — 그래도 고친다
     *
     * `reservedSoft > 0` 인 베팅은 릴레이어가 배치에 싣지 않고
     * (`relayer.service.ts:937` · `:1033`, 520 이 테스트로 잠갔다), 체인에 베팅을 넣는
     * `placeBetBatch` 는 릴레이어만 부를 수 있다 (`PredictionMarket.sol:700`). 그래서
     * 확정 로그가 이 자리에 도달하지 못한다.
     *
     * 그러나 **도달 불가는 "옳다" 가 아니라 "오늘 터지지 않는다"** 이고, 그 방어선은
     * 릴레이어 쿼리 두 줄이다. 원장은 호출자가 무엇이든 스스로 정합해야 한다.
     */
    it('🔴 reservedSoft > 0 인 베팅을 소비해도 집계가 행과 맞는다 (I4)', async () => {
      const chargeId = await putCharge(500n);
      await prisma.$transaction((tx) =>
        grantSoft(tx, userId, chargeId, 500n, WIDE_LIMITS),
      );

      // 가용 Hard 가 0 이라 전액 Soft 예약이 된다.
      const betId = await putBet(0, 300n, new Date('2026-09-10T11:00:00.000Z'));
      const reserved = await prisma.$transaction((tx) =>
        reserveForBet(tx, userId, betId, 300n),
      );
      expect(reserved).toEqual({
        ok: true,
        split: { reservedSoft: 300n, reservedHard: 0n },
      });

      await prisma.$transaction((tx) => consumeReservation(tx, 'BET', betId));

      const bet = await readBet(betId);
      expect(bet.reservedSoft).toBe(0n);
      expect(bet.reservedHard).toBe(0n);

      // 🔴 고치기 전에는 여기가 300 으로 남는다.
      expect((await readUser()).softReserved).toBe(0n);

      await expectInvariants();
    });
  });

  describe('증액 — creditHard', () => {
    /**
     * 🔴 **감사 HND-04 를 막는다.**
     *
     * 수령이 `hardBalance` 를 직접 올리고 있었다 (`claim.ts:142-145`). `schema.prisma`
     * 가 그 컬럼 옆에 *"이 네 칸을 직접 쓰는 코드는 `ledger.ts` 하나뿐이어야 한다"* 를
     * 적어 두었고, 정책 §3-4 의 확인 방법이 그 전수 검색이다.
     *
     * 🔴 **재배정이 함수 안에 있어야 한다.** 증액은 가용 Hard 를 늘리므로 §3-2 트리거
     * 표가 재배정을 요구한다. 호출자에게 맡기면 다음 호출자가 빠뜨린다 —
     * `confirmToHard` · `releaseReservation` 이 이미 안쪽에 두고 있다.
     */
    it('🔴 가산 뒤 재배정까지 한다 — Soft 예약이 Hard 로 옮겨진다', async () => {
      const chargeId = await putCharge(500n);
      await prisma.$transaction((tx) =>
        grantSoft(tx, userId, chargeId, 500n, WIDE_LIMITS),
      );
      const betId = await putBet(0, 300n, new Date('2026-09-10T11:00:00.000Z'));
      await prisma.$transaction((tx) => reserveForBet(tx, userId, betId, 300n));

      await prisma.$transaction((tx) => creditHard(tx, userId, 500n));

      const user = await readUser();
      expect(user.hardBalance).toBe(500n);
      // 🔴 재배정이 없으면 여기가 300 / 0 으로 남아 베팅이 전송되지 못한다.
      expect(user.softReserved).toBe(0n);
      expect(user.hardReserved).toBe(300n);

      const bet = await readBet(betId);
      expect(bet.reservedSoft).toBe(0n);
      expect(bet.reservedHard).toBe(300n);

      await expectInvariants();
    });
  });
});
