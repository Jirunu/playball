import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  ADMIN_TX_PORT,
  type AdminTxPort,
  type MintReceipt,
  type SentTx,
  type SignedTx,
} from '../src/clients/chain/admin-tx.port';
import {
  CHAIN_PORT,
  type ChainPort,
  type NormalizedChainEvent,
  type PreviewOdds,
} from '../src/clients/chain/chain.port';
import {
  FINALITY_PORT,
  type Finality,
  type FinalityPort,
} from '../src/clients/chain/finality.port';
import { envSchema, type Env } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ChargeRecoveryService } from '../src/modules/point-transactions/charge-recovery.service';

/**
 * 충전 장애 복구 통합 테스트 (S15P21A503-359).
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/modules/point-transactions/charge-recovery.service.spec.ts` 는 목으로 **처방의
 * 분기**를 본다. 여기서는 **실 DB 가 있어야만 확인되는 것**만 본다.
 *
 * | 무엇 | 왜 여기여야 하나 |
 * |---|---|
 * | Soft 회수가 **의존 베팅의 예약을 실제로 푸는가** | `clawbackSoft` 의 LIFO 루프가 DB 를 돈다 |
 * | `reservedSoft = 0` 인 베팅이 **안 걸리는가** | 두 집합의 배타성을 DB 가 판정한다 |
 * | 재조직 되돌림이 잔액 네 칸을 정확히 움직이는가 | `$executeRaw` 는 타입 검사 밖이다 |
 * | 되돌리면 음수가 되는 경우 **아무것도 안 바뀌는가** | 트랜잭션 롤백을 DB 가 한다 |
 * | 재조직 줄이 **확정 대기열을 비우는가** | 좌표 갱신을 DB 가 한다 |
 * | 대사 후보 조건이 실제로 좁히는가 | `reconciledAt < updatedAt` 을 DB 가 비교한다 |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. */
const LOGIN_ID = 'e2e-charge-recovery-user';
const WALLET = `0x${'c9'.repeat(20)}`;

const AMOUNT = 10_000n;
const CHAIN_ID = 31337;
const MINUTE = 60_000;

const TX_HASH = `0x${'d'.repeat(64)}`;
const BLOCK_HASH = `0x${'e'.repeat(64)}`;
const NEW_BLOCK_HASH = `0x${'f'.repeat(64)}`;
const BLOCK_NUMBER = 900n;

/** 영수증 더블. 심지 않으면 `null` — 실제 노드에서 가장 흔한 응답이다. */
class FakeAdminTx implements AdminTxPort {
  private readonly receipts = new Map<string, MintReceipt>();
  readonly sent: string[] = [];

  setReceipt(txHash: string, receipt: MintReceipt): void {
    this.receipts.set(txHash, receipt);
  }

  getMintReceipt(txHash: string): Promise<MintReceipt | null> {
    return Promise.resolve(this.receipts.get(txHash) ?? null);
  }

  // 🔴 복구는 체인에 아무것도 보내지 않는다.
  signMint(): Promise<SignedTx> {
    this.sent.push('signMint');
    throw new Error('복구가 서명하면 안 된다');
  }

  broadcast(): Promise<void> {
    this.sent.push('broadcast');
    throw new Error('복구가 브로드캐스트하면 안 된다');
  }

  createEvent(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  settle(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  cancel(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }
}

class FakeChain implements ChainPort {
  private readonly balances = new Map<string, bigint>();
  readonly balanceCalls: string[] = [];

  setBalance(account: string, balance: bigint): void {
    this.balances.set(account.toLowerCase(), balance);
  }

  balanceOf(_token: string, account: string): Promise<bigint> {
    this.balanceCalls.push(account.toLowerCase());
    const found = this.balances.get(account.toLowerCase());
    if (found === undefined) return Promise.reject(new Error('잔액 미설정'));
    return Promise.resolve(found);
  }

  getLatestBlockNumber(): Promise<bigint> {
    return Promise.resolve(1_000n);
  }

  getEvents(): Promise<NormalizedChainEvent[]> {
    return Promise.resolve([]);
  }

  isNonceUsed(): Promise<boolean> {
    return Promise.resolve(false);
  }

  previewOdds(): Promise<PreviewOdds> {
    return Promise.resolve({ available: false, netPool: 0n, optionPool: 0n });
  }
}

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
   * 본다. 여기서 보는 것은 하한 위의 블록을 받았을 때 복구가 무엇을 하는가다.
   */
  getReorgWatchFloor(): Promise<bigint | null> {
    return Promise.resolve(0n);
  }
}

describe('충전 장애 복구 (통합)', () => {
  let service: ChargeRecoveryService;
  let prisma: PrismaService;
  let adminTx: FakeAdminTx;
  let chain: FakeChain;
  let finality: FakeFinality;
  let userId: bigint;
  /** 베팅 논스를 매번 다르게 만든다. UNIQUE 는 아니지만 겹치면 뜻이 흐려진다 */
  let betSeq = 0;
  /** `.env.test` 값에 기대지 않는다 — 설정된 값을 읽어 그 기준으로 줄을 심는다. */
  let thresholdMinutes: number;

  beforeEach(async () => {
    adminTx = new FakeAdminTx();
    chain = new FakeChain();
    finality = new FakeFinality();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (c) => envSchema.parse(c),
        }),
      ],
      providers: [
        ChargeRecoveryService,
        PrismaService,
        { provide: ADMIN_TX_PORT, useValue: adminTx },
        { provide: CHAIN_PORT, useValue: chain },
        { provide: FINALITY_PORT, useValue: finality },
      ],
    }).compile();

    service = moduleRef.get(ChargeRecoveryService);
    prisma = moduleRef.get(PrismaService);
    thresholdMinutes = moduleRef
      .get(ConfigService<Env, true>)
      .get('CHARGE_REMINT_AFTER_MINUTES', { infer: true });

    betSeq = 0;

    await cleanUp();

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        nickname: 'e2e복구유저',
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-359@example.com',
        phone: '010-0000-0359',
      },
      select: { id: true },
    });
    userId = user.id;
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
    await prisma.chainEvent.deleteMany({ where: { txHash: TX_HASH } });
  }

  const META = `0x${'59'.repeat(32)}`;
  /** 이 스펙 전용 온체인 이벤트 번호. 시드·다른 스펙과 겹치지 않게 크게 둔다 */
  const CHAIN_BETTING_EVENT_ID = '359000';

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

  /** 충전 원장 줄을 심는다. `updatedAt` 을 직접 넣어 잔류 시간을 만든다. */
  async function putCharge(
    minutesAgo: number,
    overrides: {
      status?: string;
      txHash?: string | null;
      chainId?: number | null;
      logIndex?: number | null;
      blockNumber?: bigint | null;
      amount?: bigint;
      softGranted?: bigint;
      mintAttempts?: number;
    } = {},
  ): Promise<bigint> {
    const at = new Date(Date.now() - minutesAgo * MINUTE);
    const row = await prisma.pointTransaction.create({
      data: {
        userId,
        direction: 'CHARGE',
        status: overrides.status ?? 'PAID',
        amount: overrides.amount ?? AMOUNT,
        softGranted: overrides.softGranted ?? 0n,
        txHash: overrides.txHash === undefined ? TX_HASH : overrides.txHash,
        chainId: overrides.chainId === undefined ? CHAIN_ID : overrides.chainId,
        logIndex: overrides.logIndex ?? null,
        blockNumber: overrides.blockNumber ?? null,
        mintAttempts: overrides.mintAttempts ?? 1,
        createdAt: at,
        updatedAt: at,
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
  ) {
    await prisma.chainEvent.create({
      data: {
        chainId: CHAIN_ID,
        blockNumber: block,
        blockHash,
        txHash: TX_HASH,
        logIndex,
        address: `0x${'7c'.repeat(20)}`,
        eventName: 'Transfer',
        args: {},
      },
    });
  }

  /**
   * 베팅 한 건을 심는다. 예약 두 칸이 이 스펙의 관찰 대상이다.
   *
   * ⚠️ **베팅마다 이벤트를 새로 만든다.** `bets` 에 `(eventId, walletAddress)` UNIQUE 가
   * 있어 한 사람이 같은 이벤트에 두 번 걸 수 없다 — 회수의 LIFO 순서를 보려면 베팅이
   * 둘 이상 필요하므로 이벤트도 그만큼 만든다.
   */
  async function putBet(
    reservedSoft: bigint,
    reservedHard = 0n,
    status = 'QUEUED',
  ): Promise<bigint> {
    const seq = betSeq++;
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: `${CHAIN_BETTING_EVENT_ID}${seq.toString()}`,
        metadataHash: META,
        title: `복구 스펙 이벤트 ${seq.toString()}`,
        category: 'KBO',
        status: 'OPEN',
        startsAt: new Date('2026-09-10T09:00:00.000Z'),
        closesAt: new Date('2026-09-10T12:00:00.000Z'),
        minBet: 1n,
        maxBet: 1_000_000n,
        createdBy: userId,
        chainId: CHAIN_ID,
        txHash: `0x${'9'.repeat(63)}${seq.toString()}`,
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
        amount: reservedSoft + reservedHard,
        status,
        signature: `0x${'f'.repeat(130)}`,
        nonce: `${Date.now().toString()}${seq.toString()}`,
        deadline: new Date(Date.now() + 3_600_000),
        reservedSoft,
        reservedHard,
      },
      select: { id: true },
    });
    return bet.id;
  }

  const chargeOf = (id: bigint) =>
    prisma.pointTransaction.findUniqueOrThrow({ where: { id } });
  const betOf = (id: bigint) => prisma.bet.findUniqueOrThrow({ where: { id } });
  const userOf = () => prisma.user.findUniqueOrThrow({ where: { id: userId } });

  /** 판별 임계를 확실히 넘긴 잔류 시간. `thresholdMinutes` 가 beforeEach 에서 채워지므로 함수다 */
  const stale = () => thresholdMinutes + 1;

  // ─────────────────────────────────────────────────────────
  describe('확정 실패 — 의존 베팅의 예약을 푼다', () => {
    it('Soft 를 회수하고 그 Soft 에 기댄 베팅을 통째로 해제한다', async () => {
      await setBalance({ soft: AMOUNT, softReserved: AMOUNT });
      const chargeId = await putCharge(stale(), { softGranted: AMOUNT });
      const betId = await putBet(AMOUNT);
      adminTx.setReceipt(TX_HASH, {
        blockNumber: BLOCK_NUMBER,
        blockHash: BLOCK_HASH,
        status: 0,
        mint: null,
      });

      const result = await service.runOnce();

      const charge = await chargeOf(chargeId);
      expect(charge.status).toBe('FAILED');
      // 운영이 환불 대상을 찾는 질의가 `LIKE 'REFUND_REQUIRED:%'` 다 (정책 §5-2).
      expect(charge.failReason).toMatch(/^REFUND_REQUIRED: /);
      expect(charge.softGranted).toBe(0n);

      const user = await userOf();
      expect(user.softBalance).toBe(0n);
      expect(user.softReserved).toBe(0n);

      // 정책 §3-3 — 부분 해제 없이 베팅 단위로 통째 해제한다.
      const bet = await betOf(betId);
      expect(bet.status).toBe('REJECTED');
      expect(bet.reservedSoft).toBe(0n);

      expect(result).toMatchObject({ failed: 1 });
    });

    /**
     * 🔴 티켓의 "354 확정 사항" — 조건을 넓히면 **전송 중인 베팅이 회수 대상에 들어온다.**
     *
     * ## 이 상태를 만드는 데 조건이 셋이다
     *
     * 회수 루프는 `softReserved > softBalance` 일 때만 돈다. 그래서 단순히
     * *"`reservedSoft = 0` 인 베팅 하나"* 만 두면 루프가 진입조차 하지 않아
     * **조건을 넓혀도 스펙이 통과한다** (착수 중 음성 시험으로 실측했다).
     *
     * ```text
     * ① 회수 뒤 초과분이 남는다      soft 0 < softReserved 10,000
     * ② 걷어야 할 베팅이 있다        A: reservedSoft = 10,000
     * ③ 걷으면 안 되는 베팅이 **더 최근**이다   B: reservedSoft = 0 (전송 중)
     * ```
     *
     * ③이 핵심이다. 회수가 LIFO 라 조건을 넓히면 **B 를 먼저 집는다.**
     */
    it('reservedSoft = 0 인 전송 중 베팅은 건드리지 않는다', async () => {
      await setBalance({
        soft: 2n * AMOUNT,
        softReserved: AMOUNT,
        hard: AMOUNT,
        hardReserved: AMOUNT,
      });
      const chargeId = await putCharge(stale(), { softGranted: 2n * AMOUNT });
      // Soft 에 걸린 대기 베팅 — 회수가 걷어야 하는 쪽이다.
      const waitingBetId = await putBet(AMOUNT);
      // 전송 중인 베팅 — Hard 로 완전히 뒷받침돼 `reservedSoft` 가 0 이다.
      // **더 최근에 만들어졌으므로 LIFO 가 먼저 집는 자리에 있다.**
      const sendingBetId = await putBet(0n, AMOUNT);
      adminTx.setReceipt(TX_HASH, {
        blockNumber: BLOCK_NUMBER,
        blockHash: BLOCK_HASH,
        status: 0,
        mint: null,
      });

      await service.runOnce();

      expect((await chargeOf(chargeId)).status).toBe('FAILED');

      // 걷어야 할 쪽은 걷혔다.
      const waiting = await betOf(waitingBetId);
      expect(waiting.status).toBe('REJECTED');
      expect(waiting.reservedSoft).toBe(0n);

      // 온체인에서는 성사됐는데 DB 에서는 취소된 건이 생기면 안 된다.
      const sending = await betOf(sendingBetId);
      expect(sending.status).toBe('QUEUED');
      expect(sending.reservedHard).toBe(AMOUNT);
    });

    it('지갑·금액이 다른 민팅도 확정 실패로 접는다', async () => {
      await setBalance({ soft: AMOUNT });
      const chargeId = await putCharge(stale(), { softGranted: AMOUNT });
      adminTx.setReceipt(TX_HASH, {
        blockNumber: BLOCK_NUMBER,
        blockHash: BLOCK_HASH,
        status: 1,
        // 신청은 10,000 인데 9,999 가 발행됐다.
        mint: { to: WALLET.toLowerCase(), value: 9_999n },
      });

      const result = await service.runOnce();

      const charge = await chargeOf(chargeId);
      expect(charge.status).toBe('FAILED');
      expect(charge.failReason).toMatch(/^REFUND_REQUIRED: MINT_MISMATCH /);
      expect((await userOf()).softBalance).toBe(0n);
      // 체인에는 토큰이 실재하므로 사람이 봐야 한다.
      expect(result.alerts).toBe(1);
    });
  });

  // ─────────────────────────────────────────────────────────
  describe('결과 불명 · 장기 지연 — 잔액을 건드리지 않는다', () => {
    it('영수증이 없으면 상태·잔액·예약이 전부 불변이다', async () => {
      await setBalance({ soft: AMOUNT, softReserved: AMOUNT });
      const chargeId = await putCharge(stale(), { softGranted: AMOUNT });
      const betId = await putBet(AMOUNT);

      const result = await service.runOnce();

      const charge = await chargeOf(chargeId);
      expect(charge.status).toBe('PAID');
      expect(charge.softGranted).toBe(AMOUNT);
      expect(charge.failReason).toMatch(/^MINT_UNCONFIRMED: /);

      const user = await userOf();
      expect(user.softBalance).toBe(AMOUNT);
      expect(user.softReserved).toBe(AMOUNT);
      expect((await betOf(betId)).status).toBe('QUEUED');

      expect(result).toMatchObject({ unconfirmed: 1, failed: 0 });
    });

    it('임계 시간을 안 넘긴 줄은 집지 않는다', async () => {
      await putCharge(thresholdMinutes - 1, { softGranted: AMOUNT });

      const result = await service.runOnce();

      expect(result.scanned).toBe(0);
    });

    it('좌표가 다 찬 줄은 집지 않는다 — 확정 판정의 것이다', async () => {
      await putCharge(stale(), { logIndex: 0, blockNumber: BLOCK_NUMBER });

      const result = await service.runOnce();

      expect(result.scanned).toBe(0);
    });

    it('시도 상한을 넘기면 수동 확인 표시를 남기되 Soft 는 유지한다', async () => {
      await setBalance({ soft: AMOUNT });
      const chargeId = await putCharge(stale(), {
        softGranted: AMOUNT,
        mintAttempts: 99,
      });

      const result = await service.runOnce();

      const charge = await chargeOf(chargeId);
      expect(charge.status).toBe('PAID');
      expect(charge.failReason).toMatch(/^MINT_DELAY_MANUAL_REVIEW: /);
      // 걷으면 늦게 채굴된 민팅이 잔액 없이 확정된다.
      expect(charge.softGranted).toBe(AMOUNT);
      expect((await userOf()).softBalance).toBe(AMOUNT);
      expect(result).toMatchObject({ delayed: 1, failed: 0 });
    });
  });

  // ─────────────────────────────────────────────────────────
  describe('재조직 — PAID 줄', () => {
    it('재채굴된 관측이 있으면 좌표를 다시 짚는다', async () => {
      const chargeId = await putCharge(0, {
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
      expect(result).toMatchObject({ reorgedBlocks: 1, reorgHandled: 1 });
    });

    // 🔴 358 위험 4-A — 이 줄이 남아 있으면 그 뒤 모든 충전이 확정되지 않는다.
    it('재채굴 관측이 없으면 좌표를 비워 확정 대기열에서 뺀다', async () => {
      const chargeId = await putCharge(0, {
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
      const chargeId = await putCharge(0, {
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
  describe('재조직 — COMPLETED 줄', () => {
    it('확정을 되돌려 Hard 를 Soft 로 낮춘다', async () => {
      await setBalance({ hard: AMOUNT });
      const chargeId = await putCharge(0, {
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
      expect(result).toMatchObject({ reorgHandled: 1 });
    });

    // 🔴 정책 §10-4 의 구멍. 나간 토큰은 코드가 되돌릴 수 없다.
    it('되돌리면 음수가 되는 경우 아무것도 바꾸지 않는다', async () => {
      // 그 Hard 를 이미 베팅으로 소비했다 — hardBalance 가 0 이다.
      await setBalance({ hard: 0n });
      const chargeId = await putCharge(0, {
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
      expect(result).toMatchObject({ reorgHandled: 0, alerts: 2 });
    });

    it('되돌림 뒤 예약이 잔액을 넘어도 베팅을 죽이지 않는다', async () => {
      await setBalance({ hard: AMOUNT, hardReserved: AMOUNT });
      await putCharge(0, {
        status: 'COMPLETED',
        logIndex: 3,
        blockNumber: BLOCK_NUMBER,
      });
      const betId = await putBet(0n, AMOUNT);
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
  describe('대사 — 정지 상태에서만 묻는다', () => {
    it('미확정 충전이 있으면 체인에 묻지 않는다', async () => {
      await setBalance({ soft: AMOUNT });
      await putCharge(0, { softGranted: AMOUNT });

      await service.runOnce();

      expect(chain.balanceCalls).toHaveLength(0);
    });

    it('예약이 남아 있으면 체인에 묻지 않는다', async () => {
      await setBalance({ hard: AMOUNT, hardReserved: AMOUNT });

      await service.runOnce();

      expect(chain.balanceCalls).toHaveLength(0);
    });

    it('정지 상태에서 값이 같으면 조용하고 reconciledAt 이 찍힌다', async () => {
      await setBalance({ hard: AMOUNT });
      chain.setBalance(WALLET, AMOUNT);

      const result = await service.runOnce();

      expect(chain.balanceCalls).toContain(WALLET.toLowerCase());
      expect((await userOf()).reconciledAt).not.toBeNull();
      expect(result).toMatchObject({ reconciled: 1, alerts: 0 });
    });

    it('값이 다르면 경보하되 잔액을 고치지 않는다', async () => {
      await setBalance({ hard: AMOUNT });
      const chargeId = await putCharge(0, { status: 'COMPLETED' });
      chain.setBalance(WALLET, AMOUNT - 1n);

      const result = await service.runOnce();

      // 🔴 원인을 모르는 채로 체인에 맞추면 놓친 이벤트가 나중에 두 번 반영된다.
      expect((await userOf()).hardBalance).toBe(AMOUNT);
      expect((await chargeOf(chargeId)).failReason).toMatch(
        /^RECONCILE_BALANCE_MISMATCH: /,
      );
      expect(result).toMatchObject({ reconciled: 1, alerts: 1 });
    });

    it('잔액이 안 바뀌면 다음 틱에 다시 묻지 않는다', async () => {
      await setBalance({ hard: AMOUNT });
      chain.setBalance(WALLET, AMOUNT);

      await service.runOnce();
      await service.runOnce();

      // `reconciledAt < updatedAt` 조건이 없으면 같은 사람에게 영원히 RPC 를 쏜다.
      expect(chain.balanceCalls).toHaveLength(1);
    });
  });

  // ─────────────────────────────────────────────────────────
  describe('복구는 체인에 아무것도 보내지 않는다', () => {
    // 🔴 전송 워커와 후보를 다투지 않는다는 증거다 (S15P21A503-357 결정 #3).
    it('모든 경로에서 signMint · broadcast 가 0회다', async () => {
      await setBalance({ soft: AMOUNT, hard: AMOUNT });
      await putCharge(stale(), { softGranted: AMOUNT });
      await putCharge(0, {
        status: 'COMPLETED',
        logIndex: 3,
        blockNumber: BLOCK_NUMBER,
      });
      await putEvent(3, BLOCK_HASH, BLOCK_NUMBER);
      finality.setVerdict(BLOCK_NUMBER, 'REORGED');

      await service.runOnce();

      expect(adminTx.sent).toHaveLength(0);
    });
  });
});
