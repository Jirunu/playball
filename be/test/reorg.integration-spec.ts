import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { expectInvariantsForAllUsers } from './fixtures/invariants';
import {
  FINALITY_PORT,
  type Finality,
  type FinalityPort,
  type FinalizedHead,
} from '../src/clients/chain/finality.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import type { Prisma } from '../src/generated/prisma/client';
import { ReorgService } from '../src/reorg/reorg.service';

/**
 * 재조직 감지·처방 통합 테스트 (S15P21A503-431).
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/reorg/reorg.service.spec.ts` 는 목으로 **분기**를 본다. 여기서는 **실 DB 가
 * 있어야만 확인되는 것**만 본다.
 *
 * | 무엇 | 왜 여기여야 하나 |
 * |---|---|
 * | 되돌림이 잔액 네 칸을 정확히 움직이는가 | `$executeRaw` 는 타입 검사 밖이다 |
 * | 되돌리면 음수가 되는 경우 **아무것도 안 바뀌는가** | 트랜잭션 롤백을 DB 가 한다 |
 * | 재조직 줄이 **확정 대기열을 비우는가** | 좌표 갱신을 DB 가 한다 |
 * | 보류 도메인이 **정말 아무것도 안 바꾸는가** | 잔액·상태·예약을 DB 에서 되읽어 본다 |
 *
 * 충전 세 케이스는 359 의 `charge-recovery.integration-spec.ts` 에서 그대로 옮겨 왔다 —
 * 431 은 위치만 바꾸고 처방을 바꾸지 않았고, 그 사실을 이 스펙이 지킨다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. */
const LOGIN_ID = 'e2e-reorg-user';
const WALLET = `0x${'d4'.repeat(20)}`;

const AMOUNT = 10_000n;
const CHAIN_ID = 31337;

const TX_HASH = `0x${'4a'.repeat(32)}`;
const CLAIM_TX_HASH = `0x${'4b'.repeat(32)}`;
const BLOCK_HASH = `0x${'4c'.repeat(32)}`;
const NEW_BLOCK_HASH = `0x${'4d'.repeat(32)}`;
const BLOCK_NUMBER = 900n;

/**
 * 확정 판정 더블.
 *
 * ⚠️ **로컬 Hardhat 에는 재조직이 없어 실제로 모사할 수 없다.** 그래서 판정값을 직접
 * 심는다 — 이 스펙이 검증하는 것은 *"`REORGED` 를 받았을 때 무엇을 하는가"* 이고, 그
 * 판정이 실체인에서 정확한지는 S15P21A503-358 · 430 의 몫이다.
 */
class FakeFinality implements FinalityPort {
  private readonly verdicts = new Map<string, Finality>();

  setVerdict(blockNumber: bigint, verdict: Finality): void {
    this.verdicts.set(blockNumber.toString(), verdict);
  }

  check(_chainId: number, blockNumber: bigint): Promise<Finality> {
    return Promise.resolve(
      this.verdicts.get(blockNumber.toString()) ?? 'FINAL',
    );
  }

  /**
   * 심은 블록이 전부 감시 대상이 되게 `0n` 을 돌려준다 (S15P21A503-430).
   *
   * 실제 하한 계산(`finalized` 우선 · 확인 수 폴백)은 `rpc-finality.adapter.spec.ts` 가
   * 본다. 여기서 보는 것은 하한 위의 블록을 받았을 때 무엇을 하는가다.
   */
  getReorgWatchFloor(): Promise<bigint | null> {
    return Promise.resolve(0n);
  }

  /** 이 스펙은 부르지 않는다 — safeHead 는 인덱서의 몫이다 (S15P21A503-509). */
  getFinalizedHead(): Promise<FinalizedHead> {
    return Promise.resolve({ kind: 'UNSUPPORTED' });
  }
}

describe('재조직 감지·처방 (통합)', () => {
  let service: ReorgService;
  let prisma: PrismaService;
  let finality: FakeFinality;
  let userId: bigint;
  /** 베팅마다 이벤트를 새로 만들어야 해서 순번을 둔다. */
  let betSeq = 0;

  beforeEach(async () => {
    finality = new FakeFinality();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        ReorgService,
        PrismaService,
        { provide: FINALITY_PORT, useValue: finality },
      ],
    }).compile();

    service = moduleRef.get(ReorgService);
    prisma = moduleRef.get(PrismaService);

    betSeq = 0;

    await cleanUp();

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        nickname: 'e2e재조직유저',
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-431@example.com',
        phone: '010-0000-0431',
      },
      select: { id: true },
    });
    userId = user.id;
  });

  /**
   * 🔴 **회계 불변식 그물** (S15P21A503-461). 정리보다 **위**에 둔다.
   *
   * ## ⚠️ 이 파일에는 불변식을 **깨고 끝나는 것이 정답**인 시나리오가 있다
   *
   * 되돌림으로 `hardBalance` 가 0 이 되어도 그 Hard 에 걸려 있던 예약은 **자동으로 풀지
   * 않는다** — 그 베팅·인출을 죽일지는 운영 판단이라는 것이 제품 결정이고,
   * `ReorgService.warnIfOverReserved` 가 경고만 남긴다 (`reorg.service.ts`). 결과는
   * `hardReserved > hardBalance`, 곧 **I2 위반 상태로 끝난다.**
   *
   * 그 한 건만 `skipInvariants` 로 비켜 간다. 나머지 시나리오는 전부 그물 안에 둔다 —
   * 파일을 통째로 빼면 되돌림이 잔액을 잘못 건드리는 변경을 아무도 못 잡는다.
   */
  let skipInvariants = false;

  afterEach(async () => {
    if (skipInvariants) {
      skipInvariants = false;
      return;
    }
    await expectInvariantsForAllUsers(prisma, [LOGIN_ID]);
  });

  afterEach(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  /**
   * 순서가 외래키를 따라간다 — `bets` → `betting_events` → `users`.
   * 이벤트가 사용자를 `createdBy` 로 참조하므로 사용자를 먼저 지우면 제약에 걸린다.
   */
  async function cleanUp() {
    await prisma.bet.deleteMany({ where: { user: { loginId: LOGIN_ID } } });
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: LOGIN_ID } },
    });
    await prisma.bettingEvent.deleteMany({ where: { metadataHash: META } });
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
    await prisma.chainEvent.deleteMany({
      where: { txHash: { in: [TX_HASH, CLAIM_TX_HASH] } },
    });
  }

  const META = `0x${'31'.repeat(32)}`;
  /** 이 스펙 전용 온체인 이벤트 번호. 시드·다른 스펙과 겹치지 않게 크게 둔다 */
  const CHAIN_BETTING_EVENT_ID = '431000';

  /** 잔액 네 칸을 직접 세팅한다. 이 스펙의 출발 상태를 만든다. */
  async function setBalance(v: {
    soft?: bigint;
    hard?: bigint;
    softReserved?: bigint;
    hardReserved?: bigint;
  }): Promise<void> {
    await prisma.user.update({
      where: { id: userId },
      data: {
        softBalance: v.soft ?? 0n,
        hardBalance: v.hard ?? 0n,
        softReserved: v.softReserved ?? 0n,
        hardReserved: v.hardReserved ?? 0n,
      },
    });
  }

  /** 충전 원장 줄을 심는다. */
  async function putCharge(
    overrides: {
      status?: string;
      direction?: string;
      logIndex?: number | null;
      blockNumber?: bigint | null;
      txHash?: string;
      softGranted?: bigint;
    } = {},
  ): Promise<bigint> {
    const row = await prisma.pointTransaction.create({
      data: {
        userId,
        direction: overrides.direction ?? 'CHARGE',
        status: overrides.status ?? 'PAID',
        amount: AMOUNT,
        softGranted: overrides.softGranted ?? 0n,
        txHash: overrides.txHash ?? TX_HASH,
        chainId: CHAIN_ID,
        logIndex: overrides.logIndex ?? null,
        blockNumber: overrides.blockNumber ?? null,
        mintAttempts: 1,
      },
      select: { id: true },
    });
    return row.id;
  }

  /** 관측 원장 줄을 심는다. 재조직 감지의 후보가 여기서 나온다. */
  async function putEvent(
    logIndex: number,
    blockHash: string,
    block = BLOCK_NUMBER,
    eventName = 'Transfer',
    txHash = TX_HASH,
    // `BetRejected` 갈래만 읽는다 (S15P21A503-640). 나머지는 좌표로 조인한다.
    args: Prisma.InputJsonObject = {},
  ) {
    await prisma.chainEvent.create({
      data: {
        chainId: CHAIN_ID,
        blockNumber: block,
        blockHash,
        txHash,
        logIndex,
        address: `0x${'7c'.repeat(20)}`,
        eventName,
        args,
      },
    });
  }

  /**
   * 베팅 한 건을 심는다.
   *
   * ⚠️ **베팅마다 이벤트를 새로 만든다.** `bets` 에 `(eventId, walletAddress)` UNIQUE 가
   * 있어 한 사람이 같은 이벤트에 두 번 걸 수 없다.
   */
  async function putBet(
    overrides: {
      reservedSoft?: bigint;
      reservedHard?: bigint;
      status?: string;
      logIndex?: number | null;
      blockNumber?: bigint | null;
      txHash?: string | null;
      claimTxHash?: string | null;
      claimedAt?: Date | null;
    } = {},
  ): Promise<bigint> {
    const seq = betSeq++;
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: `${CHAIN_BETTING_EVENT_ID}${seq.toString()}`,
        metadataHash: META,
        title: `재조직 스펙 이벤트 ${seq.toString()}`,
        category: 'KBO',
        status: 'OPEN',
        startsAt: new Date('2026-09-10T09:00:00.000Z'),
        closesAt: new Date('2026-09-10T12:00:00.000Z'),
        minBet: 1n,
        maxBet: 1_000_000n,
        createdBy: userId,
        chainId: CHAIN_ID,
        txHash: `0x${'8'.repeat(63)}${seq.toString()}`,
        logIndex: 0,
        blockNumber: 100n,
      },
      select: { id: true },
    });

    const bet = await prisma.bet.create({
      data: {
        eventId: event.id,
        walletAddress: WALLET,
        userId,
        optionIndex: 0,
        amount: AMOUNT,
        status: overrides.status ?? 'QUEUED',
        signature: `0x${'f'.repeat(130)}`,
        nonce: `${Date.now().toString()}${seq.toString()}`,
        deadline: new Date(Date.now() + 3_600_000),
        reservedSoft: overrides.reservedSoft ?? 0n,
        reservedHard: overrides.reservedHard ?? 0n,
        chainId: overrides.txHash === undefined ? null : CHAIN_ID,
        txHash: overrides.txHash ?? null,
        logIndex: overrides.logIndex ?? null,
        blockNumber: overrides.blockNumber ?? null,
        claimTxHash: overrides.claimTxHash ?? null,
        claimedAt: overrides.claimedAt ?? null,
      },
      select: { id: true },
    });
    return bet.id;
  }

  const chargeOf = (id: bigint) =>
    prisma.pointTransaction.findUniqueOrThrow({ where: { id } });
  const betOf = (id: bigint) => prisma.bet.findUniqueOrThrow({ where: { id } });
  const userOf = () => prisma.user.findUniqueOrThrow({ where: { id: userId } });

  // ─────────────────────────────────────────────────────────
  describe('충전 — PAID 줄 (359 에서 이관, 동작 무변경)', () => {
    it('재채굴된 관측이 있으면 좌표를 다시 짚는다', async () => {
      const chargeId = await putCharge({
        logIndex: 3,
        blockNumber: BLOCK_NUMBER,
      });
      // 낡은 관측(재조직된 블록)과 재채굴 관측이 둘 다 있다.
      await putEvent(3, BLOCK_HASH, BLOCK_NUMBER);
      await putEvent(11, NEW_BLOCK_HASH, BLOCK_NUMBER + 5n);
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      const result = await service.runOnce();

      const charge = await chargeOf(chargeId);
      // 원장은 스스로 재채굴을 따라잡지 못한다 — transfer.ts 가 `logIndex: null` 만 붙인다.
      expect(charge.logIndex).toBe(11);
      expect(charge.blockNumber).toBe(BLOCK_NUMBER + 5n);
      expect(charge.status).toBe('PAID');
      expect(charge.failReason).toMatch(/^REORG_RESTORED: /);
      expect(result).toMatchObject({ reorgedBlocks: 1, chargeHandled: 1 });
    });

    // 🔴 358 위험 4-A — 이 줄이 남아 있으면 그 뒤 모든 충전이 확정되지 않는다.
    it('재채굴 관측이 없으면 좌표를 비워 확정 대기열에서 뺀다', async () => {
      const chargeId = await putCharge({
        logIndex: 3,
        blockNumber: BLOCK_NUMBER,
      });
      await putEvent(3, BLOCK_HASH, BLOCK_NUMBER);
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      await service.runOnce();

      const charge = await chargeOf(chargeId);
      expect(charge.logIndex).toBeNull();
      expect(charge.blockNumber).toBeNull();
      // 확정 판정의 후보 조건이 `logIndex: { not: null }` 이라 대기열에서 빠진다.
      expect(charge.status).toBe('PAID');
    });

    it('FINAL 인 블록의 줄은 건드리지 않는다', async () => {
      const chargeId = await putCharge({
        logIndex: 3,
        blockNumber: BLOCK_NUMBER,
      });
      await putEvent(3, BLOCK_HASH, BLOCK_NUMBER);

      const result = await service.runOnce();

      expect((await chargeOf(chargeId)).logIndex).toBe(3);
      expect(result.reorgedBlocks).toBe(0);
    });
  });

  // ─────────────────────────────────────────────────────────
  describe('충전 — COMPLETED 줄 (359 에서 이관, 동작 무변경)', () => {
    it('확정을 되돌려 Hard 를 Soft 로 낮춘다', async () => {
      await setBalance({ hard: AMOUNT });
      const chargeId = await putCharge({
        status: 'COMPLETED',
        logIndex: 3,
        blockNumber: BLOCK_NUMBER,
        softGranted: 0n,
      });
      await putEvent(3, BLOCK_HASH, BLOCK_NUMBER);
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      const result = await service.runOnce();

      const charge = await chargeOf(chargeId);
      expect(charge.status).toBe('PAID');
      // 정책 §5-1 ⑤ — hard −= V · soft += V · softGranted 복원
      expect(charge.softGranted).toBe(AMOUNT);
      expect(charge.failReason).toMatch(/^REORG_RESTORED: /);

      const user = await userOf();
      expect(user.hardBalance).toBe(0n);
      expect(user.softBalance).toBe(AMOUNT);
      expect(result).toMatchObject({ chargeHandled: 1 });
    });

    // 🔴 정책 §10-4 의 구멍. 나간 토큰은 코드가 되돌릴 수 없다.
    it('되돌리면 음수가 되는 경우 아무것도 바꾸지 않는다', async () => {
      // 그 Hard 를 이미 베팅으로 소비했다 — hardBalance 가 0 이다.
      await setBalance({ hard: 0n });
      const chargeId = await putCharge({
        status: 'COMPLETED',
        logIndex: 3,
        blockNumber: BLOCK_NUMBER,
      });
      await putEvent(3, BLOCK_HASH, BLOCK_NUMBER);
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      const result = await service.runOnce();

      const charge = await chargeOf(chargeId);
      // 상태 전이도 함께 롤백돼야 한다 — `PAID` 로만 낮추고 잔액을 두면
      // Soft 도 Hard 도 아닌 금액이 생긴다.
      expect(charge.status).toBe('COMPLETED');
      expect(charge.failReason).toMatch(/^REORG_UNRECOVERABLE: /);

      const user = await userOf();
      expect(user.hardBalance).toBe(0n);
      expect(user.softBalance).toBe(0n);
      expect(result).toMatchObject({ chargeHandled: 0, alerts: 2 });
    });

    it('되돌림 뒤 예약이 잔액을 넘어도 베팅을 죽이지 않는다', async () => {
      // 🔴 이 시나리오의 **결론 자체가 I2 위반**이다 — 아래 단정이 그것을 정답으로 적는다.
      // 불변식 그물을 비켜 간다 (S15P21A503-461). 위 `skipInvariants` 주석 참고.
      skipInvariants = true;
      await setBalance({ hard: AMOUNT, hardReserved: AMOUNT });
      await putCharge({
        status: 'COMPLETED',
        logIndex: 3,
        blockNumber: BLOCK_NUMBER,
      });
      const betId = await putBet({ reservedHard: AMOUNT });
      await putEvent(3, BLOCK_HASH, BLOCK_NUMBER);
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      await service.runOnce();

      const user = await userOf();
      // hardReserved(10000) > hardBalance(0) — 경고만 남기고 예약은 그대로 둔다.
      expect(user.hardBalance).toBe(0n);
      expect(user.hardReserved).toBe(AMOUNT);
      expect((await betOf(betId)).status).toBe('QUEUED');
    });
  });

  // ─────────────────────────────────────────────────────────
  describe('나머지 도메인 — 표식만 남기고 아무것도 되돌리지 않는다', () => {
    it('🔴 베팅 확정이 뒤집혀도 상태·batchId·잔액이 전부 그대로다', async () => {
      await setBalance({ hard: AMOUNT });
      const betId = await putBet({
        status: 'CONFIRMED',
        txHash: TX_HASH,
        logIndex: 3,
        blockNumber: BLOCK_NUMBER,
      });
      await putEvent(3, BLOCK_HASH, BLOCK_NUMBER, 'BetPlaced');
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      const result = await service.runOnce();

      const bet = await betOf(betId);
      // 🔴 `QUEUED` + `batchId = null` 로 되돌리면 릴레이어가 같은 서명·논스를
      // 재전송한다 — S15P21A503-477 이 금지한 경로다 (431 계획서 §3-4).
      expect(bet.status).toBe('CONFIRMED');
      expect(bet.batchId).toBeNull();
      expect(bet.failReason).toMatch(/^REORG_MANUAL_REVIEW: /);

      const user = await userOf();
      expect(user.hardBalance).toBe(AMOUNT);
      expect(user.softBalance).toBe(0n);
      expect(result).toMatchObject({ chargeHandled: 0, flagged: 1 });
    });

    /**
     * 🔴 **거절이 뒤집혔을 때 표식이 남는다** (S15P21A503-640).
     *
     * 고치기 전에는 `FLAG_TARGET.BetRejected` 가 `'BET_COORD'` 였는데 거절 핸들러가
     * 좌표를 안 남긴다 — 조회가 **언제나 0건**이라 선언만 있고 효과가 없었다.
     * 이 스펙 전체에 `BetRejected` 시나리오가 **한 건도 없어서** 아무도 몰랐다.
     */
    it('🔴 베팅 거절이 뒤집히면 그 베팅에 표식이 남는다', async () => {
      await setBalance({ hard: AMOUNT });
      const betId = await putBet({ status: 'REJECTED' });
      const rejected = await betOf(betId);

      // 거절은 좌표를 안 남기므로 인수로 찾는다. 수치는 JSON 에 문자열로 들어간다.
      await putEvent(4, BLOCK_HASH, BLOCK_NUMBER, 'BetRejected', TX_HASH, {
        bettor: rejected.walletAddress,
        nonce: rejected.nonce,
        reason: '1',
      });
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      const result = await service.runOnce();

      const bet = await betOf(betId);
      expect(bet.failReason).toMatch(/^REORG_MANUAL_REVIEW: /);
      // 431 의 규칙 — 표식만 남기고 상태·잔액은 한 칸도 안 건드린다.
      expect(bet.status).toBe('REJECTED');
      expect(result).toMatchObject({ chargeHandled: 0, flagged: 1 });

      const user = await userOf();
      expect(user.hardBalance).toBe(AMOUNT);
      expect(user.softBalance).toBe(0n);
    });

    /**
     * 🔴 **재활용된 자리에는 찍지 않는다** — S15P21A503-512 가 다룬 *"엉뚱한 행에 표식"*.
     *
     * 거절된 행은 사용자가 다시 베팅하면 재활용되고, 그때 **논스가 갈린다.** 옛 논스로
     * 찾으면 아무것도 안 나온다 — 그 베팅은 이미 없다.
     *
     * ⚠️ 여기서 좌표로 찾게 만들었다면 재활용된 **새 베팅**이 잡혔을 것이다. 그것이
     * 좌표 방식을 안 고른 이유이고, 이 테스트가 그 선택의 회귀 그물이다.
     */
    it('🔴 재활용돼 대상이 사라졌으면 표식 없이 경보만 남긴다', async () => {
      await setBalance({ hard: AMOUNT });
      const betId = await putBet({ status: 'REJECTED' });
      const oldNonce = (await betOf(betId)).nonce;

      // 사용자가 그 자리를 재활용했다 — 논스가 갈리고 다시 대기 상태가 된다.
      await prisma.bet.update({
        where: { id: betId },
        data: {
          status: 'QUEUED',
          nonce: `${oldNonce}-recycled`,
          failReason: null,
        },
      });

      await putEvent(4, BLOCK_HASH, BLOCK_NUMBER, 'BetRejected', TX_HASH, {
        bettor: WALLET,
        nonce: oldNonce,
        reason: '1',
      });
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      const result = await service.runOnce();

      const bet = await betOf(betId);
      // 🔴 재활용된 새 베팅은 다른 베팅이다. 더럽히면 안 된다.
      expect(bet.failReason).toBeNull();
      expect(bet.status).toBe('QUEUED');
      expect(result.flagged).toBe(0);
      // 그래도 조용히 넘어가면 안 된다 — 블록 감지 1건 + 못 찾음 1건.
      expect(result.alerts).toBe(2);
    });

    it('수령이 뒤집혀도 claimedAt 과 잔액이 그대로다', async () => {
      await setBalance({ hard: AMOUNT });
      const claimedAt = new Date('2026-09-10T10:00:00.000Z');
      const betId = await putBet({
        status: 'CONFIRMED',
        claimTxHash: CLAIM_TX_HASH,
        claimedAt,
      });
      await putEvent(0, BLOCK_HASH, BLOCK_NUMBER, 'Claimed', CLAIM_TX_HASH);
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      const result = await service.runOnce();

      const bet = await betOf(betId);
      // 되돌리면 `hardBalance −= amount` 라 음수가 될 수 있다 — 359 와 같은 구멍이다.
      expect(bet.claimedAt).toEqual(claimedAt);
      expect(bet.failReason).toMatch(/^REORG_MANUAL_REVIEW: /);
      expect((await userOf()).hardBalance).toBe(AMOUNT);
      expect(result).toMatchObject({ flagged: 1 });
    });

    it('인출 소각이 뒤집혀도 상태·잔액이 그대로다', async () => {
      await setBalance({ hard: AMOUNT });
      const withdrawId = await putCharge({
        direction: 'WITHDRAW',
        status: 'COMPLETED',
        logIndex: 4,
        blockNumber: BLOCK_NUMBER,
      });
      await putEvent(4, BLOCK_HASH, BLOCK_NUMBER, 'Withdrawn');
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      const result = await service.runOnce();

      const row = await chargeOf(withdrawId);
      // 오프체인 현금이 이미 나갔을 수 있다 — 코드는 그것을 모른다 (계획서 §3-5).
      expect(row.status).toBe('COMPLETED');
      expect(row.failReason).toMatch(/^REORG_MANUAL_REVIEW: /);
      expect((await userOf()).hardBalance).toBe(AMOUNT);
      expect(result).toMatchObject({ flagged: 1 });
    });

    /**
     * 🔴 **카드 발행은 표식을 남기지 않는다** (S15P21A503-757).
     *
     * `nft_mints` 에서 사유를 쓸 수 있는 칸은 `mintFailReason` 뿐인데, 그 칸은 표식이
     * 아니라 **방아쇠**다 — 채워지면 `NftRefundService` 가 마일리지를 돌려주고
     * `imageCid` 를 비워 **1인 1민팅 잠금까지 푼다.** 카드가 살아 있을 수도 있는
     * 상태에서 그 되돌림에는 근거가 없다. 그래서 `LOG_ONLY` 에 두고 경보만 낸다.
     */
    it('🔴 카드 발행이 뒤집혀도 행을 한 칸도 건드리지 않는다', async () => {
      const mint = await prisma.nftMint.create({
        data: {
          userId,
          status: 'MINTED',
          imageCid: `bafkrei${'a'.repeat(52)}`,
          spentMileage: 1_000n,
          tokenId: 5n,
          chainId: CHAIN_ID,
          txHash: TX_HASH,
          logIndex: 6,
          blockNumber: BLOCK_NUMBER,
        },
        select: { id: true },
      });
      await putEvent(6, BLOCK_HASH, BLOCK_NUMBER, 'CardMinted');
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      const result = await service.runOnce();

      const row = await prisma.nftMint.findUniqueOrThrow({
        where: { id: mint.id },
        select: {
          status: true,
          tokenId: true,
          imageCid: true,
          mintFailReason: true,
        },
      });
      expect(row.status).toBe('MINTED');
      expect(row.tokenId).toBe(5n);
      expect(row.imageCid).not.toBeNull();
      // 이것이 채워지면 환불 배치가 이 행을 집는다.
      expect(row.mintFailReason).toBeNull();

      // 조용히 넘어가지도 않는다 — 블록 감지 1건 + 사유 칸 없는 도메인 1건.
      expect(result).toMatchObject({ flagged: 0 });
      expect(result.alerts).toBe(2);
    });

    it('한 블록에서 충전 처방과 다른 도메인 표식이 함께 일어난다', async () => {
      await setBalance({ hard: AMOUNT });
      const chargeId = await putCharge({
        status: 'COMPLETED',
        logIndex: 3,
        blockNumber: BLOCK_NUMBER,
      });
      const betId = await putBet({
        status: 'CONFIRMED',
        txHash: TX_HASH,
        logIndex: 5,
        blockNumber: BLOCK_NUMBER,
      });
      await putEvent(3, BLOCK_HASH, BLOCK_NUMBER);
      await putEvent(5, BLOCK_HASH, BLOCK_NUMBER, 'BetPlaced');
      await putEvent(7, BLOCK_HASH, BLOCK_NUMBER, 'EventSettled');
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      const result = await service.runOnce();

      // 완료 기준 — 블록 하나로 전 도메인 영향이 한 번에 집힌다.
      expect((await chargeOf(chargeId)).status).toBe('PAID');
      expect((await betOf(betId)).failReason).toMatch(/^REORG_MANUAL_REVIEW: /);
      expect(result).toMatchObject({
        reorgedBlocks: 1,
        chargeHandled: 1,
        flagged: 1,
      });
      // 블록 경보 + 베팅 경보 + 정산(사유 칸 없음) 경보.
      expect(result.alerts).toBe(3);
    });
  });
});
