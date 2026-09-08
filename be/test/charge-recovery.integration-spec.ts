import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  ADMIN_TX_PORT,
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type SentTx,
} from '../src/clients/chain/admin-tx.port';
import { BALANCE_SELECT, availableForBet } from '../src/balance/ledger';
import { envSchema, type Env } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { PointTransactionsService } from '../src/modules/point-transactions/point-transactions.service';

/**
 * 미전송 충전 재민팅 복구 통합 테스트.
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/modules/point-transactions/point-transactions.service.spec.ts` 는 목으로
 * **어떤 조건으로 조회하고 실패를 어떻게 남기는가**를 본다. 여기서는 **DB 가 있어야만
 * 확인되는 것**만 본다.
 *
 * | 무엇 | 왜 여기여야 하나 |
 * |---|---|
 * | 임계값 전/후 줄이 실제로 걸러지는가 | `updatedAt` 비교를 DB 가 한다 |
 * | 재전송에 성공한 줄이 **다음 틱에 다시 안 집히는가** | 이중 지급 방어의 핵심 |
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
const LOGIN_ID = 'e2e-charge-recovery-user';
const WALLET = `0x${'b7'.repeat(20)}`;

const AMOUNT = 10_000n;
const TX_HASH = `0x${'9'.repeat(64)}`;
const CHAIN_ID = 31337;

const MINUTE = 60_000;

/**
 * 민팅 전송 더블.
 *
 * `MockAdminTxAdapter` 를 쓰지 않는다 — 여기서 필요한 것은 **몇 번, 어떤 인자로 불렸나**와
 * **실패시켰을 때 원장이 어떻게 되나** 둘뿐이다.
 */
class FakeAdminTx implements AdminTxPort {
  readonly calls: { to: string; amount: bigint }[] = [];
  failure: AdminTxFailure | null = null;

  mint(to: string, amount: bigint): Promise<SentTx> {
    this.calls.push({ to, amount });
    if (this.failure !== null) {
      return Promise.reject(new AdminTxError(this.failure, '체인 응답 없음'));
    }
    return Promise.resolve({ chainId: CHAIN_ID, txHash: TX_HASH, nonce: 0 });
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

describe('미전송 충전 재민팅 복구 (통합)', () => {
  let service: PointTransactionsService;
  let prisma: PrismaService;
  let adminTx: FakeAdminTx;
  let userId: bigint;
  /** `.env.test` 값에 기대지 않는다 — 설정된 값을 읽어 그 기준으로 줄을 심는다. */
  let thresholdMinutes: number;

  beforeEach(async () => {
    adminTx = new FakeAdminTx();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (c) => envSchema.parse(c),
        }),
      ],
      providers: [
        PointTransactionsService,
        PrismaService,
        { provide: ADMIN_TX_PORT, useValue: adminTx },
      ],
    }).compile();

    service = moduleRef.get(PointTransactionsService);
    prisma = moduleRef.get(PrismaService);
    thresholdMinutes = moduleRef
      .get(ConfigService<Env, true>)
      .get('CHARGE_REMINT_AFTER_MINUTES', { infer: true });

    await cleanUp();

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        nickname: 'e2e복구유저',
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-303@example.com',
        phone: '010-0000-0303',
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
        createdAt: at,
        updatedAt: at,
      },
      select: { id: true },
    });
    return row.id;
  }

  const rowOf = (id: bigint) =>
    prisma.pointTransaction.findUniqueOrThrow({ where: { id } });

  /** 임계값을 확실히 넘긴 줄 / 확실히 안 넘긴 줄. 경계에서 1분씩 벌린다. */
  const stale = () => putCharge(thresholdMinutes + 1);
  const fresh = () => putCharge(thresholdMinutes - 1);

  describe('후보 선정', () => {
    it('임계값을 넘긴 PAID + txHash NULL 줄을 재민팅하고 해시를 남긴다', async () => {
      const id = await stale();

      const result = await service.recoverUnsentCharges();

      expect(result).toEqual({ scanned: 1, recovered: 1, failed: 0 });
      // 원장에 지갑 컬럼이 없어 조인해서 가져온다. 조인이 빠지면 여기서 드러난다.
      expect(adminTx.calls).toEqual([{ to: WALLET, amount: AMOUNT }]);

      const row = await rowOf(id);
      expect(row.txHash).toBe(TX_HASH);
      expect(row.chainId).toBe(CHAIN_ID);
      // 확정은 인덱서 몫이다 — 여기서 COMPLETED 로 올리면 단일 쓰기 원칙이 깨진다.
      expect(row.status).toBe('PAID');
    });

    it('임계값 안쪽 줄은 건드리지 않는다', async () => {
      await fresh();

      const result = await service.recoverUnsentCharges();

      // 아직 채굴 중일 수 있다. 여기서 보내면 그것이 곧 이중 지급이다.
      expect(result.scanned).toBe(0);
      expect(adminTx.calls).toHaveLength(0);
    });

    it('🔴 txHash 가 있으면 아무리 오래됐어도 건드리지 않는다', async () => {
      await putCharge(thresholdMinutes * 10, {
        txHash: TX_HASH,
        chainId: CHAIN_ID,
      });

      const result = await service.recoverUnsentCharges();

      // 해시가 있다는 것은 전송이 성공했다는 뜻이다. 재전송하면 같은 금액이 두 번 나간다.
      expect(result.scanned).toBe(0);
      expect(adminTx.calls).toHaveLength(0);
    });

    /**
     * 🔴 **확정 판정을 기다리는 줄은 `PAID` 로 오래 남는다** (S15P21A503-358). 민팅 로그는
     * 이미 그 줄에 연결됐고 최종 확정만 남은 상태다.
     *
     * 이 루틴과 확정 판정이 겹치지 않는 근거는 **후보 조건이 `txHash: null` 이라는 것
     * 하나뿐이다.** 조건을 상태 기준으로 넓히면 이미 체인에 나간 민팅을 다시 보내 같은
     * 금액이 두 번 민팅된다.
     */
    it('🔴 확정 판정 대기 줄(좌표 기록됨)은 후보가 아니다', async () => {
      await putCharge(thresholdMinutes * 10, {
        txHash: TX_HASH,
        chainId: CHAIN_ID,
        logIndex: 0,
      });

      const result = await service.recoverUnsentCharges();

      expect(result.scanned).toBe(0);
      expect(adminTx.calls).toHaveLength(0);
    });

    it.each(['COMPLETED', 'FAILED', 'REQUESTED'])(
      '%s 줄은 건드리지 않는다',
      async (status) => {
        await putCharge(thresholdMinutes + 1, { status });

        const result = await service.recoverUnsentCharges();

        expect(result.scanned).toBe(0);
      },
    );

    it('인출 줄은 건드리지 않는다 — 이 루틴은 CHARGE 만이다', async () => {
      await putCharge(thresholdMinutes + 1, { direction: 'WITHDRAW' });

      const result = await service.recoverUnsentCharges();

      expect(result.scanned).toBe(0);
    });

    it('오래된 것부터 처리한다', async () => {
      await putCharge(thresholdMinutes + 1, { amount: 100n });
      await putCharge(thresholdMinutes + 5, { amount: 500n });

      await service.recoverUnsentCharges();

      expect(adminTx.calls.map((call) => call.amount)).toEqual([500n, 100n]);
    });
  });

  describe('이중 지급 방어 — 완료 기준 ②', () => {
    it('🔴 재전송에 성공한 줄은 다음 틱에 다시 집히지 않는다', async () => {
      await stale();

      await service.recoverUnsentCharges();
      const second = await service.recoverUnsentCharges();

      // 해시가 채워지면서 `txHash: null` 조건에서 빠진다. 이것이 재전송이 한 번으로
      // 끝나는 유일한 근거다 — 별도 플래그 컬럼이 없다.
      expect(second).toEqual({ scanned: 0, recovered: 0, failed: 0 });
      expect(adminTx.calls).toHaveLength(1);
    });

    it('표시 잔액을 건드리지 않는다', async () => {
      await stale();

      await service.recoverUnsentCharges();

      // 잔액 증액은 민팅 로그를 본 인덱서만 한다(ADR-0002). 여기서 늘리면 체인에
      // 실제로 도착하지 않았을 때 담보 없는 포인트가 된다.
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });
      expect(availableForBet(user)).toBe(0n);
    });
  });

  describe('재전송 실패', () => {
    it('🔴 결과 불명이면 PAID 로 남고 updatedAt 이 밀려 즉시 재시도되지 않는다', async () => {
      const id = await stale();
      adminTx.failure = 'CHAIN_UNREACHABLE';

      const first = await service.recoverUnsentCharges();
      expect(first).toEqual({ scanned: 1, recovered: 0, failed: 0 });

      const row = await rowOf(id);
      // FAILED 로 바꾸면 민팅이 실제로 성사됐을 때 인덱서가 짝을 못 찾는다.
      expect(row.status).toBe('PAID');
      expect(row.failReason).toContain('REMINT_FAILED');
      expect(row.txHash).toBeNull();

      // `failReason` 을 쓰면서 `@updatedAt` 이 지금으로 밀렸다. 별도 재시도 카운터
      // 없이 이것이 백오프가 된다.
      const second = await service.recoverUnsentCharges();
      expect(second.scanned).toBe(0);
      expect(adminTx.calls).toHaveLength(1);
    });

    it('확실한 실패는 FAILED 로 확정되어 다시 집히지 않는다', async () => {
      const id = await stale();
      adminTx.failure = 'REVERTED';

      const result = await service.recoverUnsentCharges();

      expect(result).toEqual({ scanned: 1, recovered: 0, failed: 1 });
      expect((await rowOf(id)).status).toBe('FAILED');

      const second = await service.recoverUnsentCharges();
      expect(second.scanned).toBe(0);
    });

    it('한 건이 실패해도 나머지 후보를 계속 처리한다', async () => {
      await stale();
      await stale();
      adminTx.failure = 'CHAIN_UNREACHABLE';

      const result = await service.recoverUnsentCharges();

      // 앞 건에서 멈추면 체인이 잠깐 흔들릴 때 뒤 건이 임계값만큼 더 기다린다.
      expect(result.scanned).toBe(2);
      expect(adminTx.calls).toHaveLength(2);
    });
  });
});
