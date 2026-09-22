import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import {
  ADMIN_TX_PORT,
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type SentTx,
  type SignedTx,
} from '../src/clients/chain/admin-tx.port';
import { BALANCE_SELECT, availableForBet } from '../src/balance/ledger';
import { type Env } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ChargeMintWorker } from '../src/modules/point-transactions/charge-mint.worker';

/**
 * 충전 민팅 전송 처리기 통합 테스트 (S15P21A503-357).
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/modules/point-transactions/charge-mint.worker.spec.ts` 는 목으로 **서명 · 영속화 ·
 * 브로드캐스트의 순서**를 본다. 여기서는 **DB 가 있어야만 확인되는 것**만 본다.
 *
 * | 무엇 | 왜 여기여야 하나 |
 * |---|---|
 * | `mintRawTx` NULL 여부로 두 통과가 실제로 갈리는가 | 후보 조건을 DB 가 판정한다 |
 * | 임계값 전/후 줄이 실제로 걸러지는가 | `updatedAt` 비교를 DB 가 한다 |
 * | 보낸 줄이 **다음 틱에 다시 서명되지 않는가** | 이중 민팅 방어의 핵심 |
 * | 실패 뒤 `updatedAt` 이 밀려 즉시 재시도되지 않는가 | `@updatedAt` 이 DB 트리거다 |
 * | 잔액을 건드리지 않는가 | 단일 쓰기 원칙(ADR-0002) |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. 시드와 겹치지 않게 둔다. */
const LOGIN_ID = 'e2e-charge-mint-user';
const WALLET = `0x${'b7'.repeat(20)}`;

const AMOUNT = 10_000n;
const CHAIN_ID = 31337;

const MINUTE = 60_000;

/** 이미 서명된 것으로 심을 줄이 들고 있을 값. 워커가 이 바이트를 그대로 다시 보내야 한다. */
const EXISTING_RAW_TX = `0x02${'e'.repeat(120)}`;

/**
 * 민팅 전송 더블.
 *
 * `MockAdminTxAdapter` 를 쓰지 않는다 — 여기서 필요한 것은 **서명과 브로드캐스트가 각각
 * 몇 번, 어떤 인자로 불렸나**와 **실패시켰을 때 원장이 어떻게 되나** 둘뿐이다.
 */
class FakeAdminTx implements AdminTxPort {
  readonly signed: { to: string; amount: bigint }[] = [];
  readonly broadcasts: string[] = [];

  signFailure: AdminTxFailure | null = null;
  broadcastFailure: AdminTxFailure | null = null;

  private nonce = 0;

  signMint(to: string, amount: bigint): Promise<SignedTx> {
    this.signed.push({ to, amount });
    if (this.signFailure !== null) {
      return Promise.reject(
        new AdminTxError(this.signFailure, '체인 응답 없음'),
      );
    }

    const nonce = this.nonce++;
    return Promise.resolve({
      chainId: CHAIN_ID,
      txHash: `0x${nonce.toString(16).padStart(64, 'a')}`,
      nonce,
      rawTx: `0x02${nonce.toString(16).padStart(120, 'c')}`,
    });
  }

  broadcast(rawTx: string): Promise<void> {
    this.broadcasts.push(rawTx);
    return this.broadcastFailure === null
      ? Promise.resolve()
      : Promise.reject(
          new AdminTxError(this.broadcastFailure, '체인 응답 없음'),
        );
  }

  /** 이 스펙은 복구 판별을 돌리지 않는다. 포트를 만족시키기 위한 최소 구현이다. */
  getMintReceipt(): Promise<null> {
    return Promise.resolve(null);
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

describe('충전 민팅 전송 처리기 (통합)', () => {
  let worker: ChargeMintWorker;
  let prisma: PrismaService;
  let adminTx: FakeAdminTx;
  let userId: bigint;
  /** `.env.test` 값에 기대지 않는다 — 설정된 값을 읽어 그 기준으로 줄을 심는다. */
  let thresholdMinutes: number;

  beforeEach(async () => {
    adminTx = new FakeAdminTx();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        ChargeMintWorker,
        PrismaService,
        { provide: ADMIN_TX_PORT, useValue: adminTx },
      ],
    }).compile();

    worker = moduleRef.get(ChargeMintWorker);
    prisma = moduleRef.get(PrismaService);
    thresholdMinutes = moduleRef
      .get(ConfigService<Env, true>)
      .get('CHARGE_REMINT_AFTER_MINUTES', { infer: true });

    await cleanUp();

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        nickname: 'e2e전송유저',
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-357@example.com',
        phone: '010-0000-0357',
      },
      select: { id: true },
    });
    userId = user.id;
  });

  afterEach(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  async function cleanUp() {
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: LOGIN_ID } },
    });
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
  }

  /**
   * 원장 줄을 심는다. `updatedAt` 을 직접 넣어 "얼마나 오래 잔류했나" 를 만든다 —
   * `@updatedAt` 은 UPDATE 때만 자동 갱신되고 CREATE 에서는 준 값을 쓴다.
   *
   * @param minutesAgo 지금으로부터 몇 분 전에 마지막으로 갱신된 줄인가
   */
  async function putCharge(
    minutesAgo: number,
    overrides: {
      status?: string;
      direction?: string;
      txHash?: string | null;
      chainId?: number | null;
      logIndex?: number | null;
      amount?: bigint;
      mintRawTx?: string | null;
      mintNonce?: number | null;
    } = {},
  ): Promise<bigint> {
    const at = new Date(Date.now() - minutesAgo * MINUTE);
    const row = await prisma.pointTransaction.create({
      data: {
        userId,
        direction: overrides.direction ?? 'CHARGE',
        status: overrides.status ?? 'PAID',
        amount: overrides.amount ?? AMOUNT,
        txHash: overrides.txHash ?? null,
        chainId: overrides.chainId ?? null,
        logIndex: overrides.logIndex ?? null,
        mintRawTx: overrides.mintRawTx ?? null,
        mintNonce: overrides.mintNonce ?? null,
        createdAt: at,
        updatedAt: at,
      },
      select: { id: true },
    });
    return row.id;
  }

  const rowOf = (id: bigint) =>
    prisma.pointTransaction.findUniqueOrThrow({ where: { id } });

  /**
   * 이 사용자 앞으로 남은 알림 전부 (S15P21A503-872).
   *
   * 따로 지우지 않는다 — `cleanUp` 이 사용자를 지우면 `onDelete: Cascade` 로 함께 사라지고,
   * 사용자가 `beforeEach` 마다 새로 생기므로 매 테스트가 빈 상태에서 시작한다.
   */
  const notificationsOf = () =>
    prisma.notification.findMany({ where: { userId } });

  /** 아직 서명하지 않은 줄 — 최초 전송 후보. **임계 시간과 무관하다** */
  const unsigned = () => putCharge(0);

  /** 이미 서명된 줄. 임계값을 확실히 넘긴 것 / 확실히 안 넘긴 것 */
  const staleSigned = () =>
    putCharge(thresholdMinutes + 1, {
      mintRawTx: EXISTING_RAW_TX,
      mintNonce: 4,
      chainId: CHAIN_ID,
      txHash: `0x${'7'.repeat(64)}`,
    });
  const freshSigned = () =>
    putCharge(thresholdMinutes - 1, {
      mintRawTx: EXISTING_RAW_TX,
      mintNonce: 4,
      chainId: CHAIN_ID,
      txHash: `0x${'7'.repeat(64)}`,
    });

  describe('최초 전송 — 서명 전에는 임계 시간을 보지 않는다', () => {
    // 🔴 S15P21A503-356 까지는 재전송 임계(30분)가 유일한 전송 경로였다. 이제 서명 여부가
    // 상태를 가르므로, 방금 만들어진 줄도 즉시 후보다 — 그러지 않으면 선지급 뒤 30분간
    // 민팅이 나가지 않는다.
    it('방금 만들어진 PAID 줄을 바로 서명해 보낸다', async () => {
      const id = await unsigned();

      const result = await worker.runOnce();

      expect(result).toMatchObject({ sent: 1, rebroadcast: 0, failed: 0 });
      // 원장에 지갑 컬럼이 없어 조인해서 가져온다. 조인이 빠지면 여기서 드러난다.
      expect(adminTx.signed).toEqual([{ to: WALLET, amount: AMOUNT }]);

      const row = await rowOf(id);
      expect(row.chainId).toBe(CHAIN_ID);
      expect(row.txHash).not.toBeNull();
      expect(row.mintNonce).toBe(0);
      expect(row.mintRawTx).not.toBeNull();
      // 확정은 인덱서·확정 판정 몫이다 — 여기서 COMPLETED 로 올리면 단일 쓰기 원칙이 깨진다.
      expect(row.status).toBe('PAID');
    });

    it('식별자를 저장한 뒤에 브로드캐스트한다', async () => {
      const id = await unsigned();

      await worker.runOnce();

      // 저장된 바이트가 실제로 보낸 바이트와 같아야 재브로드캐스트가 의미를 갖는다.
      const row = await rowOf(id);
      expect(adminTx.broadcasts).toEqual([row.mintRawTx]);
    });

    it.each(['COMPLETED', 'FAILED', 'REQUESTED'])(
      '%s 줄은 건드리지 않는다',
      async (status) => {
        await putCharge(0, { status });

        const result = await worker.runOnce();

        expect(result).toMatchObject({ sent: 0, rebroadcast: 0 });
        expect(adminTx.signed).toHaveLength(0);
      },
    );

    it('인출 줄은 건드리지 않는다 — 이 처리기는 CHARGE 만이다', async () => {
      await putCharge(0, { direction: 'WITHDRAW' });

      const result = await worker.runOnce();

      expect(result).toMatchObject({ sent: 0 });
      expect(adminTx.signed).toHaveLength(0);
    });

    it('먼저 결제한 줄부터 서명한다', async () => {
      await putCharge(1, { amount: 100n });
      await putCharge(5, { amount: 500n });

      await worker.runOnce();

      expect(adminTx.signed.map((call) => call.amount)).toEqual([500n, 100n]);
    });
  });

  describe('이중 민팅 방어 — 완료 기준', () => {
    // 🔴 이 티켓의 본체. `mintRawTx` 가 채워지면서 최초 전송 후보에서 빠진다.
    it('보낸 줄은 다음 틱에 다시 서명되지 않는다', async () => {
      await unsigned();

      await worker.runOnce();
      const second = await worker.runOnce();

      // 재브로드캐스트 후보도 아니다 — 방금 UPDATE 해서 `updatedAt` 이 지금이고
      // 임계값을 넘지 않았다.
      expect(second).toMatchObject({ sent: 0, rebroadcast: 0, failed: 0 });
      expect(adminTx.signed).toHaveLength(1);
      expect(adminTx.broadcasts).toHaveLength(1);
    });

    /**
     * 🔴 **확정 판정을 기다리는 줄은 `PAID` 로 오래 남는다** (S15P21A503-358). 민팅 로그는
     * 이미 그 줄에 연결됐고 최종 확정만 남은 상태다.
     *
     * 그 줄이 다시 **서명**되지 않는 근거는 `mintRawTx` 가 채워져 있다는 것 하나다.
     * 조건을 상태 기준으로 넓히면 이미 체인에 나간 민팅을 새 논스로 다시 보내 같은 금액이
     * 두 번 민팅된다.
     */
    it('확정 판정 대기 줄(좌표 기록됨)은 다시 서명하지 않는다', async () => {
      await putCharge(thresholdMinutes * 10, {
        mintRawTx: EXISTING_RAW_TX,
        mintNonce: 1,
        chainId: CHAIN_ID,
        txHash: `0x${'7'.repeat(64)}`,
        logIndex: 0,
      });

      await worker.runOnce();

      expect(adminTx.signed).toHaveLength(0);
    });

    /**
     * 🔴 **이관 경계 방어.** S15P21A503-356 은 브로드캐스트 **후에** `chainId`·`txHash` 만
     * 적었고 `mintRawTx` 칸은 아직 없었다. 그래서 이관 시점에 *"해시는 있는데 서명본이 없는"*
     * 줄이 남을 수 있다.
     *
     * `mintRawTx` NULL 만 보면 그 줄이 *"아직 안 보냈다"* 로 읽혀 **신규 논스로 다시
     * 민팅된다.** 해시가 있다는 것은 356 이 실제로 브로드캐스트했다는 뜻이라 그것이
     * 곧 이중 민팅이다.
     */
    it('356 이 남긴 줄(txHash 있음 · mintRawTx 없음)은 다시 민팅하지 않는다', async () => {
      await putCharge(thresholdMinutes * 10, {
        txHash: `0x${'5'.repeat(64)}`,
        chainId: CHAIN_ID,
        mintRawTx: null,
      });

      const result = await worker.runOnce();

      // 어느 통과에도 잡히지 않는다 — 재민팅보다 보류가 맞다. 판별은 359 의 몫이다.
      expect(result).toMatchObject({ sent: 0, rebroadcast: 0, failed: 0 });
      expect(adminTx.signed).toHaveLength(0);
      expect(adminTx.broadcasts).toHaveLength(0);
    });

    it('표시 잔액을 건드리지 않는다', async () => {
      await unsigned();

      await worker.runOnce();

      // 잔액 증액은 민팅 로그를 본 인덱서만 한다(ADR-0002). 여기서 늘리면 체인에
      // 실제로 도착하지 않았을 때 담보 없는 포인트가 된다.
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });
      expect(availableForBet(user)).toBe(0n);
    });
  });

  describe('재브로드캐스트 — 같은 바이트를 다시 보낸다', () => {
    // 🔴 완료 기준 "결과 불명 시 신규 nonce 로 무조건 재민팅하지 않는다"
    it('임계값을 넘긴 서명된 줄은 같은 rawTx 로 다시 보낸다', async () => {
      const id = await staleSigned();

      const result = await worker.runOnce();

      expect(result).toMatchObject({ rebroadcast: 1, sent: 0 });
      expect(adminTx.broadcasts).toEqual([EXISTING_RAW_TX]);
      // 새 서명이 일어나면 논스가 바뀌어 이중 민팅이 된다.
      expect(adminTx.signed).toHaveLength(0);

      const row = await rowOf(id);
      expect(row.mintNonce).toBe(4);
      expect(row.mintRawTx).toBe(EXISTING_RAW_TX);
    });

    it('임계값 안쪽 서명 줄은 건드리지 않는다', async () => {
      await freshSigned();

      const result = await worker.runOnce();

      // 아직 채굴 중일 수 있다. 다시 보내도 이중 민팅은 아니지만 무의미하게 노드를 두드린다.
      expect(result).toMatchObject({ rebroadcast: 0 });
      expect(adminTx.broadcasts).toHaveLength(0);
    });
  });

  describe('전송 실패', () => {
    it('🔴 결과 불명이면 PAID 로 남고 updatedAt 이 밀려 즉시 재시도되지 않는다', async () => {
      const id = await staleSigned();
      adminTx.broadcastFailure = 'CHAIN_UNREACHABLE';

      const first = await worker.runOnce();
      expect(first).toMatchObject({ rebroadcast: 0, failed: 0, blocked: true });

      const row = await rowOf(id);
      // FAILED 로 바꾸면 민팅이 실제로 성사됐을 때 확정 판정이 짝을 못 찾는다.
      expect(row.status).toBe('PAID');
      expect(row.failReason).toContain('MINT_SEND_UNKNOWN');
      // 서명본을 지우지 않는다 — 지우면 다시 서명하게 되어 이중 민팅이 된다.
      expect(row.mintRawTx).toBe(EXISTING_RAW_TX);

      // `failReason` 을 쓰면서 `@updatedAt` 이 지금으로 밀렸다. 별도 재시도 카운터
      // 없이 이것이 백오프가 된다.
      const second = await worker.runOnce();
      expect(second).toMatchObject({ rebroadcast: 0 });
      expect(adminTx.broadcasts).toHaveLength(1);
    });

    it('확실한 실패는 FAILED 로 확정되어 다시 집히지 않는다', async () => {
      const id = await unsigned();
      adminTx.signFailure = 'REVERTED';

      const result = await worker.runOnce();

      expect(result).toMatchObject({ sent: 0, failed: 1 });
      const row = await rowOf(id);
      expect(row.status).toBe('FAILED');
      expect(row.failReason).toMatch(/^REFUND_REQUIRED: /);
      // 서명이 안 됐으므로 재브로드캐스트할 바이트도 없다.
      expect(row.mintRawTx).toBeNull();

      const second = await worker.runOnce();
      expect(second).toMatchObject({ sent: 0, failed: 0 });
    });

    // 완료 기준 전반부 — *"충전이 FAILED 로 떨어지면 해당 사용자 앞으로 알림 한 줄이
    // 남는다"* (S15P21A503-872).
    //
    // 두 번째 틱까지 돌리는 것이 요점이다. 중복을 막는 것은 **후보 질의가 `status: PAID`
    // 만 집는다**는 사실뿐이고(`appendNotification` 자체는 부르는 만큼 늘린다), 그 가드가
    // 실제로 서는지는 틱을 한 번 더 돌려야 보인다.
    it('확실한 실패에 알림 한 줄이 남고, 다음 틱에도 늘지 않는다', async () => {
      const id = await unsigned();
      adminTx.signFailure = 'REVERTED';

      await worker.runOnce();

      const rows = await notificationsOf();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.type).toBe('CHARGE_FAILED');
      // `targetId` 는 `point_transactions.id` 다. 사유는 여기 싣지 않고 이 id 로 조인해서
      // 읽는다 — 그 줄의 `failReason` 에 `REFUND_REQUIRED:` 가 이미 들어 있다.
      expect(rows[0]?.targetId).toBe(id);
      // 안 읽음으로 시작한다.
      expect(rows[0]?.readAt).toBeNull();

      await worker.runOnce();
      expect(await notificationsOf()).toHaveLength(1);
    });

    // 🔴 결과 불명은 `PAID` 로 남아 다음 틱이 다시 보낸다 — 여기에 알림이 새면 결국
    // 성공할 충전에 실패 알림이 간다.
    it('결과 불명에는 알림이 남지 않는다', async () => {
      await staleSigned();
      adminTx.broadcastFailure = 'CHAIN_UNREACHABLE';

      await worker.runOnce();

      expect(await notificationsOf()).toHaveLength(0);
    });

    it('정상 전송에는 알림이 남지 않는다', async () => {
      await unsigned();

      const result = await worker.runOnce();

      expect(result).toMatchObject({ sent: 1, failed: 0 });
      expect(await notificationsOf()).toHaveLength(0);
    });

    // 🔴 관리자 논스는 순차 자원이다 — 막힌 논스 뒤에 새 서명을 쌓으면 채굴될 수 없는
    // 서명본이 생긴다.
    it('재브로드캐스트가 막히면 그 틱의 신규 서명을 멈춘다', async () => {
      await staleSigned();
      await unsigned();
      adminTx.broadcastFailure = 'CHAIN_UNREACHABLE';

      const result = await worker.runOnce();

      expect(result.blocked).toBe(true);
      expect(adminTx.signed).toHaveLength(0);
    });

    it('한 건이 확실히 실패해도 나머지 후보를 계속 처리한다', async () => {
      await putCharge(2);
      await putCharge(1);
      adminTx.signFailure = 'REVERTED';

      const result = await worker.runOnce();

      // 서명 전에 터진 실패는 논스를 쓰지 않아 다음 줄로 넘어가도 안전하다.
      expect(adminTx.signed).toHaveLength(2);
      expect(result).toMatchObject({ failed: 2 });
    });
  });
});
