import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Wallet } from 'ethers';
import request from 'supertest';
import { BALANCE_SELECT, availableForWithdraw } from '../src/balance/ledger';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { CHAIN_PORT } from '../src/clients/chain/chain.port';
import type { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { WithdrawalsService } from '../src/modules/point-transactions/withdrawals.service';
import { handleTransfer } from '../src/indexer/handlers/transfer';
import { handleWithdrawn } from '../src/indexer/handlers/withdraw';
import { hashPassword } from '../src/modules/auth/password';
import { transfer, withdrawn, ZERO_ADDRESS } from './fixtures/chain-events';

/**
 * 포인트 인출 (S15P21A503-199, Slice 1.8.1).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 1. **조건부 차감이 진짜로 잔액을 깎는가** — 완료 기준 ②. 목 Prisma 는 `decrement` 를
 *    실행하지 않는다. 실제 컬럼이 줄어드는지는 DB 가 있어야 보인다
 * 2. 🔴 **소각 확정이 잔액을 두 번 깎지 않는가** — 완료 기준 ④. 이 티켓에서 가장 넣기 쉬운
 *    버그이고, 목으로는 "호출하지 않았다" 까지만 볼 수 있다
 * 3. **같은 로그가 두 번 와도 한 번만 반영되는가** — 인덱서 재시작·replay 는 설계된 동작이다
 * 4. **소각 `Transfer` 와 `Withdrawn` 이 이중 반영되지 않는가** — 두 로그가 한 트랜잭션에서
 *    함께 나온다
 * 5. **실패 복구가 잔액을 제자리로 돌리는가** — 완료 기준 ⑤
 *
 * 체인은 `CHAIN_ADAPTER=mock`(`.env.test`)이라 실제로 나가지 않는다. 서명은 진짜다 —
 * 서버가 내려준 도메인으로 테스트 지갑이 직접 서명한다.
 *
 * **인덱서 핸들러를 직접 부른다.** 폴러를 돌리지 않고 로그를 손으로 밀어 넣는 방식은
 * `claim.e2e-spec.ts` 와 같다 — 보려는 것은 "로그가 도착했을 때 무슨 일이 일어나는가" 다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const INTENTS_PATH = '/api/v1/point-transactions/withdrawals/intents';
const WITHDRAWALS_PATH = '/api/v1/point-transactions/withdrawals';

/** 하드햇 4·5번 계정 키. 공개된 테스트 키이며 로컬 체인 밖에서는 아무 의미가 없다. */
const MEMBER_KEY =
  '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a';
const OTHER_KEY =
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba';

const memberWallet = new Wallet(MEMBER_KEY);
const otherWallet = new Wallet(OTHER_KEY);
const MEMBER_ADDRESS = memberWallet.address.toLowerCase();
const OTHER_ADDRESS = otherWallet.address.toLowerCase();

const MEMBER = { loginId: 'e2e-withdraw-user', nickname: 'e2e인출일반' };
const OTHER = { loginId: 'e2e-withdraw-other', nickname: 'e2e인출타인' };
const LOGIN_IDS = [MEMBER.loginId, OTHER.loginId];

const CHAIN_ID = 31337;
const BALANCE = 10_000n;
const AMOUNT = 5_000n;

type SigningPayload = {
  domain: Record<string, unknown>;
  types: Record<string, Array<{ name: string; type: string }>>;
  message: {
    account: string;
    amount: string;
    nonce: string;
    deadline: number;
  };
};
type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = { success: false; error: { code: string } };

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

/** ethers 는 `EIP712Domain` 이 들어 있으면 주 타입 추론이 모호해져 던진다. */
function withoutDomainType(
  types: SigningPayload['types'],
): SigningPayload['types'] {
  return Object.fromEntries(
    Object.entries(types).filter(([name]) => name !== 'EIP712Domain'),
  );
}

describe('포인트 인출 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let otherToken: string;
  let userId: bigint;
  let otherUserId: bigint;
  /**
   * 내 인출 내역 경로 (S15P21A503-409).
   * 경로에 `userId` 가 들어가서 사용자를 만든 뒤에야 정해진다 — 그래서 상수가 아니다.
   */
  let MY_WITHDRAWALS_PATH: string;
  let withdrawals: WithdrawalsService;
  /** `.env.test` 가 `CHAIN_ADAPTER=mock` 이라 목 어댑터가 주입된다. */
  let chain: MockChainAdapter;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    withdrawals = app.get(WithdrawalsService);
    chain = app.get<MockChainAdapter>(CHAIN_PORT);
    await cleanUp();

    userId = await createUser(MEMBER, MEMBER_ADDRESS, '010-0000-0199');
    otherUserId = await createUser(OTHER, OTHER_ADDRESS, '010-0000-0200');
    MY_WITHDRAWALS_PATH = `/api/v1/users/${userId}/withdrawals`;

    token = await logIn(MEMBER.loginId);
    otherToken = await logIn(OTHER.loginId);
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  beforeEach(async () => {
    await prisma.pointTransaction.deleteMany({
      where: { userId: { in: [userId, otherUserId] } },
    });
    // 🔴 원장 줄과 함께 지운다 (S15P21A503-892). 사용자는 `beforeAll` 에 한 번 만들고
    // 계속 쓰므로, 여기서 안 지우면 앞 테스트가 남긴 실패 알림이 다음 테스트의 개수
    // 단정에 섞인다. (`cleanUp` 쪽은 사용자를 지워 `onDelete: Cascade` 가 함께 치운다.)
    await prisma.notification.deleteMany({
      where: { userId: { in: [userId, otherUserId] } },
    });
    // 🔴 네 칸을 **모두** 되돌린다. 옛 모델은 `pointBalance` 하나가 상태의 전부라 그 값만
    // 쓰면 초기화가 끝났지만, 새 모델은 앞 테스트가 남긴 예약이 `hardReserved` 에 남는다 —
    // 그러면 다음 테스트가 가용액 0(또는 음수)으로 시작한다.
    await prisma.user.updateMany({
      where: { id: { in: [userId, otherUserId] } },
      data: {
        softBalance: 0n,
        hardBalance: BALANCE,
        softReserved: 0n,
        hardReserved: 0n,
      },
    });
  });

  async function createUser(
    who: { loginId: string; nickname: string },
    walletAddress: string,
    phone: string,
  ): Promise<bigint> {
    const row = await prisma.user.create({
      data: {
        loginId: who.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: who.nickname,
        walletAddress,
        address: '서울특별시 강남구 테헤란로 1',
        email: `${who.loginId}@example.com`,
        phone,
      },
      select: { id: true },
    });
    return row.id;
  }

  async function logIn(loginId: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId, password: PASSWORD })
      .expect(200);
    return (response.body as { data: { accessToken: string } }).data
      .accessToken;
  }

  async function cleanUp(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { loginId: { in: LOGIN_IDS } },
      select: { id: true },
    });
    await prisma.pointTransaction.deleteMany({
      where: { userId: { in: users.map((u) => u.id) } },
    });
    await prisma.user.deleteMany({ where: { loginId: { in: LOGIN_IDS } } });
  }

  /** 서명 재료를 받아 진짜로 서명한다. 서버가 준 값을 한 글자도 고치지 않는다. */
  async function signWithdrawal(amount: bigint = AMOUNT): Promise<{
    amount: string;
    nonce: string;
    deadline: number;
    signature: string;
  }> {
    const response = await request(app.getHttpServer())
      .post(INTENTS_PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: amount.toString() })
      .expect(200);

    const payload = asSuccess(response).data as unknown as SigningPayload;
    const signature = await memberWallet.signTypedData(
      payload.domain,
      withoutDomainType(payload.types),
      payload.message,
    );

    return {
      amount: payload.message.amount,
      nonce: payload.message.nonce,
      deadline: payload.message.deadline,
      signature,
    };
  }

  /** 접수까지 마치고 원장 줄 ID 와 논스를 돌려준다. */
  async function requestWithdrawal(
    amount: bigint = AMOUNT,
  ): Promise<{ id: string; nonce: string }> {
    const signed = await signWithdrawal(amount);
    const response = await request(app.getHttpServer())
      .post(WITHDRAWALS_PATH)
      .set('Authorization', `Bearer ${token}`)
      .send(signed)
      .expect(201);

    return {
      id: asSuccess(response).data.id as string,
      nonce: signed.nonce,
    };
  }

  /** 온체인 로그가 도착한 상황을 만든다. 인덱서가 열어 주는 트랜잭션까지 흉내낸다. */
  async function deliverWithdrawnLog(
    nonce: string,
    amount: bigint = AMOUNT,
    txHash = `0x${'c'.repeat(64)}`,
  ): Promise<void> {
    const fixture = withdrawn({ user: MEMBER_ADDRESS, amount, nonce });

    await prisma.$transaction(async (tx) => {
      await handleWithdrawn(tx, {
        chainId: CHAIN_ID,
        blockNumber: 30n,
        blockHash: '0xb',
        txHash,
        logIndex: 1,
        address: '0xmarket',
        eventName: fixture.eventName,
        args: fixture.args,
      });
    });
  }

  /** 같은 트랜잭션이 함께 남기는 소각 `Transfer` 다. */
  async function deliverBurnTransferLog(
    amount: bigint = AMOUNT,
    txHash = `0x${'c'.repeat(64)}`,
  ): Promise<void> {
    const fixture = transfer({
      from: MEMBER_ADDRESS,
      to: ZERO_ADDRESS,
      value: amount,
    });

    await prisma.$transaction(async (tx) => {
      await handleTransfer(tx, {
        chainId: CHAIN_ID,
        blockNumber: 30n,
        blockHash: '0xb',
        txHash,
        logIndex: 0,
        address: '0xtoken',
        eventName: fixture.eventName,
        args: fixture.args,
      });
    });
  }

  async function readBalance(id: bigint = userId): Promise<bigint> {
    const row = await prisma.user.findUniqueOrThrow({
      where: { id },
      select: BALANCE_SELECT,
    });
    // 인출 접수도 차감이 아니라 Hard 예약이 됐다(S15P21A503-355). 인출 가능액이
    // 이 스펙이 보려는 값이다 — Soft 가 0 인 지금은 가용 베팅액과 같은 수다.
    return availableForWithdraw(row);
  }

  async function readLedger(id: string) {
    return prisma.pointTransaction.findUniqueOrThrow({
      where: { id: BigInt(id) },
      select: {
        status: true,
        direction: true,
        amount: true,
        nonce: true,
        txHash: true,
        blockNumber: true,
        // 609 의 만료 처리가 사유로만 구분된다 — 상태는 FAILED 를 재사용한다.
        failReason: true,
      },
    });
  }

  /** 이 사용자 앞으로 남은 알림 전부 (S15P21A503-892). */
  async function readNotifications(id: bigint = userId) {
    return prisma.notification.findMany({
      where: { userId: id },
      select: { type: true, targetId: true, readAt: true },
    });
  }

  // ─────────────────────────────────────────────────────────
  // 발급
  // ─────────────────────────────────────────────────────────

  describe('POST /point-transactions/withdrawals/intents', () => {
    it('지갑이 그대로 서명할 수 있는 문서를 주고, 잔액은 그대로다', async () => {
      const response = await request(app.getHttpServer())
        .post(INTENTS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send({ amount: AMOUNT.toString() })
        .expect(200);

      const payload = asSuccess(response).data as unknown as SigningPayload;
      expect(payload.message.account).toBe(MEMBER_ADDRESS);
      expect(payload.message.amount).toBe(AMOUNT.toString());
      expect(payload.types).toHaveProperty('EIP712Domain');

      // 발급은 아무것도 확정하지 않는다.
      expect(await readBalance()).toBe(BALANCE);
      expect(await prisma.pointTransaction.count({ where: { userId } })).toBe(
        0,
      );
    });

    it('잔액보다 많이 인출하려 하면 422 다', async () => {
      const response = await request(app.getHttpServer())
        .post(INTENTS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send({ amount: (BALANCE + 1n).toString() })
        .expect(422);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.WITHDRAW_INSUFFICIENT_BALANCE,
      );
    });

    it('토큰이 없으면 401 이다', async () => {
      await request(app.getHttpServer())
        .post(INTENTS_PATH)
        .send({ amount: AMOUNT.toString() })
        .expect(401);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 접수 — 완료 기준 ②③
  // ─────────────────────────────────────────────────────────

  describe('POST /point-transactions/withdrawals', () => {
    it('신청 즉시 잔액을 깎고 REQUESTED 줄을 남긴다', async () => {
      const { id, nonce } = await requestWithdrawal();

      expect(await readBalance()).toBe(BALANCE - AMOUNT);

      const row = await readLedger(id);
      expect(row.direction).toBe('WITHDRAW');
      expect(row.status).toBe('REQUESTED');
      expect(row.amount).toBe(AMOUNT);
      expect(row.nonce).toBe(nonce);
      // 🔴 **접수는 보내지 않는다** (S15P21A503-609). 좌표가 비어 있는 것이 곧
      // *"아직 배출 안 됐다"* 이고, 배출기의 후보 조건(`txHash` NULL)이기도 하다.
      expect(row.txHash).toBeNull();
      expect(row.blockNumber).toBeNull();
    });

    /**
     * 🔴 **큐가 실제로 흐르는지를 실 DB 로 본다** (S15P21A503-609).
     *
     * 단위 스펙은 배출 판단을 보지만, 접수가 남긴 행을 배출기가 **정말 집어 가는지**는
     * 같은 DB 를 거쳐야 알 수 있다. 접수의 `select` 와 배출의 `where` 가 어긋나면
     * 여기서만 잡힌다.
     */
    it('🔴 배출 틱이 돌면 그 줄에 좌표가 붙는다', async () => {
      const { id } = await requestWithdrawal();
      expect((await readLedger(id)).txHash).toBeNull();

      const result = await withdrawals.drainQueuedWithdrawals();

      expect(result).toMatchObject({ sent: 1, expired: 0 });
      const row = await readLedger(id);
      expect(row.txHash).not.toBeNull();
      expect(row.status).toBe('REQUESTED');
      // 잔액은 그대로다 — 실제 차감은 인덱서가 Withdrawn 을 볼 때다.
      expect(await readBalance()).toBe(BALANCE - AMOUNT);
    });

    /**
     * 🔴 **이 티켓이 새로 들이는 실패 모드다.**
     *
     * 사용자 서명의 마감은 10분이고 백엔드는 다시 서명할 수 없다. 마감이 지난 줄을
     * 보내면 컨트랙트가 되돌리고 릴레이어 가스만 탄다 — 보내지 않고 잠긴 가용 인출액을
     * 즉시 풀어 준다.
     */
    it('🔴 마감이 지난 접수는 보내지 않고 예약을 푼다', async () => {
      const { id } = await requestWithdrawal();

      // 서명 마감(10분)을 훌쩍 넘긴 시점에 배출한다.
      const result = await withdrawals.drainQueuedWithdrawals(
        new Date(Date.now() + 24 * 60 * 60 * 1000),
      );

      expect(result).toMatchObject({ sent: 0, expired: 1 });
      const row = await readLedger(id);
      expect(row.txHash).toBeNull();
      expect(row.status).toBe('FAILED');
      expect(row.failReason).toContain('서명 마감');
      // 잠겼던 가용 인출액이 돌아온다.
      expect(await readBalance()).toBe(BALANCE);

      // 🔴 **잔액이 제자리로 돌아온 것이 문제다** (S15P21A503-892). 사용자 눈에는 아무 일도
      // 없었던 것처럼 보이는데 실제로는 인출이 죽었고 다시 서명해야 한다. 그 사실을 전하는
      // 것이 이 알림 한 줄이다.
      const notices = await readNotifications();
      expect(notices).toHaveLength(1);
      expect(notices[0]?.type).toBe('WITHDRAWAL_FAILED');
      expect(notices[0]?.targetId).toBe(BigInt(id));
      // 안 읽음으로 시작한다.
      expect(notices[0]?.readAt).toBeNull();
    });

    /**
     * 🔴 **Soft 는 인출할 수 없다** (S15P21A503-361, 정책 §1-3(c)).
     *
     * 인출은 체인에 실재하는 토큰을 소각한다. Soft 는 결제만 확인됐을 뿐 체인에 아직 없는
     * 포인트라, 그것으로 소각을 시도하면 컨트랙트가 되돌린다. 그래서 접수 조건이
     * `amount <= hardBalance - hardReserved` **하나뿐**이고 Soft 는 아예 보지 않는다.
     *
     * 이 스펙의 다른 테스트는 사용자의 Soft 가 항상 0 이라 그 규칙을 볼 수 없었다.
     * 서비스가 `availableForWithdraw` 대신 `availableForBet` 을 써도 전부 통과한다.
     */
    it('🔴 Soft 만 있으면 인출할 수 없다 — 체인에 없는 토큰이다', async () => {
      await prisma.user.update({
        where: { id: userId },
        data: { hardBalance: 0n, softBalance: BALANCE },
      });

      const response = await request(app.getHttpServer())
        .post(INTENTS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send({ amount: AMOUNT.toString() })
        .expect(422);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.WITHDRAW_INSUFFICIENT_BALANCE,
      );
    });

    it('🔴 Soft 와 Hard 가 섞여 있으면 Hard 범위까지만 받는다', async () => {
      // 가용 인출액은 Hard 쪽 3000 뿐이다. 가용 베팅액(3000 + 7000)이 아니다.
      await prisma.user.update({
        where: { id: userId },
        data: { hardBalance: 3_000n, softBalance: 7_000n },
      });

      // Hard 를 넘어서면 거절된다.
      await request(app.getHttpServer())
        .post(INTENTS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send({ amount: '3001' })
        .expect(422);

      // Hard 범위 안이면 통과한다.
      await request(app.getHttpServer())
        .post(INTENTS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send({ amount: '3000' })
        .expect(200);
    });

    it('잔액을 넘는 금액은 422 이고 잔액도 원장도 그대로다', async () => {
      // 발급은 잔액이 있을 때 받아 두고, 그 사이 잔액이 빠진 상황을 만든다.
      const signed = await signWithdrawal();
      await prisma.user.update({
        where: { id: userId },
        data: { hardBalance: AMOUNT - 1n },
      });

      const response = await request(app.getHttpServer())
        .post(WITHDRAWALS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send(signed)
        .expect(422);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.WITHDRAW_INSUFFICIENT_BALANCE,
      );
      // 차감과 INSERT 가 한 트랜잭션이라 둘 다 남지 않는다.
      expect(await readBalance()).toBe(AMOUNT - 1n);
      expect(await prisma.pointTransaction.count({ where: { userId } })).toBe(
        0,
      );
    });

    it('금액을 고쳐 보내면 400 이고 잔액이 그대로다', async () => {
      const signed = await signWithdrawal();

      const response = await request(app.getHttpServer())
        .post(WITHDRAWALS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send({ ...signed, amount: '9999' })
        .expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.SIGNATURE_INVALID);
      expect(await readBalance()).toBe(BALANCE);
    });

    it('만료된 서명은 400 이다', async () => {
      const signed = await signWithdrawal();

      const response = await request(app.getHttpServer())
        .post(WITHDRAWALS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send({ ...signed, deadline: Math.floor(Date.now() / 1000) - 1 })
        .expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(await readBalance()).toBe(BALANCE);
    });

    /**
     * 🔴 **같은 논스로 두 줄이 생기면 인덱서가 영구히 멈춘다** (S15P21A503-446).
     *
     * 사용자가 인출 버튼을 두 번 누르면 서명된 페이로드가 그대로 재전송된다 — 논스도
     * 같다. 서명은 유효하므로 앞단 검증은 두 번 다 통과한다.
     *
     * ```text
     * REQUESTED 두 줄
     *   └─ 소각 로그 하나 도착
     *        └─ withdraw.ts 의 updateMany where 에 **두 줄이 모두** 매칭
     *             └─ 두 줄에 **같은** chainId·txHash·logIndex 를 쓴다
     *                  └─ @@unique([chainId, txHash, logIndex]) 위반 → P2002
     *                       └─ 인덱서 틱 전체 롤백 → **커서 영구 정지**
     * ```
     *
     * 걸리는 UNIQUE 는 논스 쪽이 아니라 **좌표 쪽**이다. 멈추는 것도 인출만이 아니다 —
     * 커서가 서면 충전 확정·베팅 확정·정산·수령이 전부 멈춘다.
     *
     * 온체인에서는 두 번째가 `NonceAlreadyUsed` 로 막히지만 **그것은 DB 에 이미 두 줄이
     * 생긴 뒤다.** 그래서 접수에서 끊는다.
     */
    it('🔴 같은 논스로 두 번 접수하면 두 번째가 409 다 (S15P21A503-446)', async () => {
      const signed = await signWithdrawal();

      await request(app.getHttpServer())
        .post(WITHDRAWALS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send(signed)
        .expect(201);

      const second = await request(app.getHttpServer())
        .post(WITHDRAWALS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send(signed)
        .expect(409);

      expect(asError(second).error.code).toBe(
        ERROR_CODES.WITHDRAW_NONCE_DUPLICATED,
      );

      // 줄이 정확히 하나다. 이것이 위 사슬의 출발점을 없앤다.
      expect(await prisma.pointTransaction.count({ where: { userId } })).toBe(
        1,
      );

      // 🔴 예약도 한 번만 잠겼다. `create` 가 먼저 터지므로 `reserveForWithdraw` 는
      // 불리지도 않는다 — 두 번 잠기면 사용자가 쓸 수 있는 Hard 가 근거 없이 준다.
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });
      expect(user.hardReserved).toBe(AMOUNT);
    });

    /**
     * 🔴 위 테스트와 짝이다 — **접수를 막은 것으로 끝이 아니라, 그 뒤 확정이 실제로
     * 정상 동작하는지**까지 본다 (S15P21A503-446).
     *
     * 중복이 막혀 줄이 하나뿐이므로 소각 로그가 와도 P2002 가 나지 않는다. 이 단정이
     * 없으면 *"접수는 막았는데 확정 경로는 확인 안 함"* 이 된다.
     */
    it('🔴 중복이 막힌 뒤 소각 로그가 와도 P2002 없이 확정된다 (S15P21A503-446)', async () => {
      const signed = await signWithdrawal();

      const first = await request(app.getHttpServer())
        .post(WITHDRAWALS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send(signed)
        .expect(201);

      await request(app.getHttpServer())
        .post(WITHDRAWALS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .send(signed)
        .expect(409);

      await expect(deliverWithdrawnLog(signed.nonce)).resolves.not.toThrow();

      const row = await readLedger(asSuccess(first).data.id as string);
      expect(row.status).toBe('COMPLETED');
    });
  });

  // ─────────────────────────────────────────────────────────
  // 소각 확정 — 완료 기준 ④. 이 파일의 핵심
  // ─────────────────────────────────────────────────────────

  describe('Withdrawn 로그 반영', () => {
    it('COMPLETED 로 넘기고 온체인 좌표를 적는다', async () => {
      const { id, nonce } = await requestWithdrawal();

      await deliverWithdrawnLog(nonce);

      const row = await readLedger(id);
      expect(row.status).toBe('COMPLETED');
      expect(row.txHash).toBe(`0x${'c'.repeat(64)}`);
      expect(row.blockNumber).toBe(30n);

      // 🔴 완료 기준 후반부 — *"성공한 건에는 알림이 남지 않는다"* (S15P21A503-892).
      // 성공 경로에 새면 알림함이 거짓말을 하고, 사용자가 들어오지도 않은 문제로 문의하게
      // 된다.
      expect(await readNotifications()).toHaveLength(0);
    });

    it('🔴 잔액을 두 번 깎지 않는다', async () => {
      const { nonce } = await requestWithdrawal();
      expect(await readBalance()).toBe(BALANCE - AMOUNT);

      await deliverWithdrawnLog(nonce);

      // 확정은 상태만 넘긴다. 여기서 또 깎으면 이 값이 BALANCE - 2*AMOUNT 가 된다.
      expect(await readBalance()).toBe(BALANCE - AMOUNT);
    });

    /**
     * 🔴 **소각 확정은 소비다** (S15P21A503-361, 정책 §2-2 신규 행).
     *
     * `hardBalance` 와 `hardReserved` 가 **같은 값만큼 함께** 준다. 접수는 잠그기만 했고,
     * 잔액이 실제로 나가는 자리는 여기 하나다.
     *
     * 위 *"두 번 깎지 않는다"* 는 가용액(`hard - hardReserved`)만 본다 — 소비를 통째로
     * 빠뜨려도 두 칸이 그대로라 가용액이 맞아 통과한다. 그러면 예약이 영원히 풀리지 않고
     * 사용자가 같은 Hard 를 다시 쓸 수 있다.
     */
    it('🔴 hardBalance 와 hardReserved 가 같은 값만큼 함께 준다', async () => {
      const { id, nonce } = await requestWithdrawal();

      const before = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });
      expect(before.hardBalance).toBe(BALANCE);
      expect(before.hardReserved).toBe(AMOUNT);

      await deliverWithdrawnLog(nonce);

      const after = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });
      expect(after.hardBalance).toBe(BALANCE - AMOUNT);
      expect(after.hardReserved).toBe(0n);
      // 원장 줄의 잠금도 함께 사라진다 — 집계는 미결 줄들의 합이다(I5).
      const ledgerRow = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: BigInt(id) },
        select: { reservedHard: true },
      });
      expect(ledgerRow.reservedHard).toBe(0n);
    });

    it('같은 로그가 두 번 와도 한 번만 반영된다', async () => {
      const { id, nonce } = await requestWithdrawal();

      await deliverWithdrawnLog(nonce);
      await deliverWithdrawnLog(nonce);

      expect(await readBalance()).toBe(BALANCE - AMOUNT);
      expect((await readLedger(id)).status).toBe('COMPLETED');
    });

    it('짝이 되는 소각 Transfer 가 함께 와도 이중 반영되지 않는다', async () => {
      const { id, nonce } = await requestWithdrawal();

      // 실제 트랜잭션에서는 Transfer 가 먼저(logIndex 0), Withdrawn 이 뒤(1)다.
      await deliverBurnTransferLog();
      await deliverWithdrawnLog(nonce);
      await deliverBurnTransferLog();

      expect(await readBalance()).toBe(BALANCE - AMOUNT);
      expect((await readLedger(id)).status).toBe('COMPLETED');
    });

    it('접수 기록이 없는 논스는 아무것도 바꾸지 않는다', async () => {
      await requestWithdrawal();
      const before = await readBalance();

      await deliverWithdrawnLog('99999999999999999999');

      expect(await readBalance()).toBe(before);
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'COMPLETED' },
        }),
      ).toBe(0);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 미전송 복구 — 완료 기준 ⑤의 나머지 절반
  // ─────────────────────────────────────────────────────────

  describe('recoverStrandedWithdrawals', () => {
    /**
     * 전송 성패가 불명인 채 남은 줄을 만든다.
     *
     * 실제로는 `CHAIN_UNREACHABLE` 로 던져서 생기는 모양이다 — 차감은 됐고 원장 줄은
     * `REQUESTED` 인데 `txHash` 가 비어 있다. 목 릴레이어에 실패를 주입하는 경로가
     * 앱 인스턴스 밖이라, 같은 결과 상태를 직접 만든다.
     */
    async function strandedRow(nonce: string): Promise<bigint> {
      const row = await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'WITHDRAW',
          amount: AMOUNT,
          status: 'REQUESTED',
          signature: `0x${'b'.repeat(130)}`,
          nonce,
          deadline: new Date(Date.now() + 600_000),
          // 접수는 **차감이 아니라 예약**이다 (S15P21A503-355). 미결 인출 줄은 자기가
          // 잠근 금액을 들고 있고, 사용자 집계는 그 합이다(I5).
          reservedHard: AMOUNT,
        },
        select: { id: true },
      });

      await prisma.user.update({
        where: { id: userId },
        data: { hardReserved: { increment: AMOUNT } },
      });

      return row.id;
    }

    /** 임계값을 확실히 넘긴 시각. `updatedAt` 을 조작하는 대신 기준 시각을 민다. */
    function wayLater(): Date {
      return new Date(Date.now() + 24 * 60 * 60 * 1000);
    }

    it('논스가 안 쓰인 건은 차감을 되돌리고 FAILED 로 확정한다', async () => {
      const id = await strandedRow('88880000000000000001');
      expect(await readBalance()).toBe(BALANCE - AMOUNT);

      const result = await withdrawals.recoverStrandedWithdrawals(wayLater());

      expect(result.restored).toBe(1);
      // 실제 컬럼이 제자리로 돌아왔다.
      expect(await readBalance()).toBe(BALANCE);
      expect((await readLedger(id.toString())).status).toBe('FAILED');

      // 완료 기준 전반부 — *"인출 원장이 `FAILED` 로 확정되면 해당 사용자 앞으로 알림 한
      // 줄이 남는다"* (S15P21A503-892).
      const notices = await readNotifications();
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({
        type: 'WITHDRAWAL_FAILED',
        // `targetId` 는 `point_transactions.id` 다. 사유는 싣지 않는다 — 화면이 이 id 로
        // 조인해 `failReason` 을 읽는다.
        targetId: id,
        readAt: null,
      });

      // 🔴 틱을 한 번 더 돌린다. 중복을 막는 것은 후보 질의의 `status: REQUESTED` 뿐이고
      // (`appendNotification` 은 부르는 만큼 늘리며 DB 에도 막을 제약이 없다), 그 가드가
      // 실제로 서는지는 두 번째 틱에서만 보인다.
      await withdrawals.recoverStrandedWithdrawals(wayLater());
      expect(await readNotifications()).toHaveLength(1);
    });

    it('🔴 논스가 이미 쓰인 건은 손대지 않는다 — 소각이 성사된 건이다', async () => {
      const nonce = '88880000000000000002';
      const id = await strandedRow(nonce);
      chain.markNonceUsed(MEMBER_ADDRESS, nonce);

      const result = await withdrawals.recoverStrandedWithdrawals(wayLater());

      expect(result.pendingOnChain).toBe(1);
      expect(result.restored).toBe(0);
      // 되돌리면 체인에 없는 포인트가 되살아난다.
      expect(await readBalance()).toBe(BALANCE - AMOUNT);
      expect((await readLedger(id.toString())).status).toBe('REQUESTED');
      // 완료 기준 후반부 — *"`REQUESTED` 로 남은 건에는 알림이 남지 않는다"*
      // (S15P21A503-892). 이 소각은 성사됐고 그 줄은 `COMPLETED` 로 간다.
      expect(await readNotifications()).toHaveLength(0);
    });

    it('🔴 txHash 가 있는 줄은 후보가 아니다 — 전송은 성공했다', async () => {
      const { id } = await requestWithdrawal();
      // 609 이후 좌표는 배출기가 붙인다. 접수만으로는 `txHash` 가 NULL 이라
      // 이 테스트의 전제(전송 성공)를 만들려면 한 틱 돌려야 한다.
      await withdrawals.drainQueuedWithdrawals();

      const result = await withdrawals.recoverStrandedWithdrawals(wayLater());

      expect(result.scanned).toBe(0);
      expect(await readBalance()).toBe(BALANCE - AMOUNT);
      expect((await readLedger(id)).status).toBe('REQUESTED');
    });

    it('임계값을 넘지 않은 건은 건드리지 않는다', async () => {
      await strandedRow('88880000000000000003');

      const result = await withdrawals.recoverStrandedWithdrawals(new Date());

      expect(result.scanned).toBe(0);
      expect(await readBalance()).toBe(BALANCE - AMOUNT);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 조회 — 완료 기준 ⑥
  // ─────────────────────────────────────────────────────────

  describe('GET /users/{userId}/withdrawals', () => {
    it('내 인출만 최신순으로 돌려주고 충전 줄은 섞이지 않는다', async () => {
      await requestWithdrawal(1_000n);
      await requestWithdrawal(2_000n);
      await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'CHARGE',
          amount: 7_000n,
          status: 'PAID',
          paymentId: 'e2e-withdraw-charge-1',
        },
      });

      const response = await request(app.getHttpServer())
        .get(MY_WITHDRAWALS_PATH)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const page = asSuccess(response).data as unknown as {
        items: { amount: string; recoverBy: string | null }[];
        totalElements: number;
        totalPages: number;
      };

      expect(page.totalElements).toBe(2);
      expect(page.totalPages).toBe(1);
      expect(page.items.map((item) => item.amount)).toEqual(['2000', '1000']);
      // 목록과 단건이 같은 변환기를 쓴다 — 한쪽에만 실리면 화면이 두 벌로 갈린다.
      expect(page.items.every((item) => item.recoverBy !== null)).toBe(true);
      // 잔액은 여기서 말하지 않는다 — 정본은 GET /users/{userId} 다.
      expect(asSuccess(response).data).not.toHaveProperty('pointBalance');
    });

    it('size 가 범위 밖이면 400 이다', async () => {
      await request(app.getHttpServer())
        .get(`${MY_WITHDRAWALS_PATH}?size=101`)
        .set('Authorization', `Bearer ${token}`)
        .expect(400);
    });
  });

  describe('GET /users/{userId}/withdrawals/{id}', () => {
    it('접수 → 확정 전이를 폴링으로 볼 수 있다', async () => {
      const { id, nonce } = await requestWithdrawal();

      const pending = await request(app.getHttpServer())
        .get(`${MY_WITHDRAWALS_PATH}/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(asSuccess(pending).data.status).toBe('REQUESTED');

      await deliverWithdrawnLog(nonce);

      const done = await request(app.getHttpServer())
        .get(`${MY_WITHDRAWALS_PATH}/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(asSuccess(done).data.status).toBe('COMPLETED');
    });

    it('🔴 안 나간 건은 회수 예정 시각을 주고, 나간 뒤에는 null 이다 (S15P21A503-613)', async () => {
      const { id, nonce } = await requestWithdrawal();

      // 예정 시각의 정본은 원장에 저장된 서명 마감이다. 응답이 그것을 그대로
      // 직렬화하는지 본다 — 상수를 다시 쓰면 계산식을 두 벌 갖게 된다.
      const stored = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: BigInt(id) },
        select: { deadline: true },
      });

      const pending = await request(app.getHttpServer())
        .get(`${MY_WITHDRAWALS_PATH}/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(asSuccess(pending).data.recoverBy).toBe(
        stored.deadline?.toISOString(),
      );

      await deliverWithdrawnLog(nonce);

      // 체인에 나가 확정된 뒤에는 풀 예약이 없다.
      const done = await request(app.getHttpServer())
        .get(`${MY_WITHDRAWALS_PATH}/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(asSuccess(done).data.recoverBy).toBeNull();
    });

    it('남의 줄은 403 이 아니라 404 다', async () => {
      const { id } = await requestWithdrawal();

      // 경로가 `/users/{userId}/withdrawals/{id}` 로 바뀌면서(S15P21A503-409) 이 상황을
      // 표현하는 방법이 달라졌다. 예전에는 `/me/withdrawals/{id}` 를 **남의 토큰으로**
      // 불렀는데, 지금 그렇게 하면 `SelfOnlyGuard` 가 경로 주인이 아니라며 403 을 낸다 —
      // 그건 이 검사가 보려던 것이 아니다.
      //
      // 보려는 것은 **자기 경로에서 남의 줄 번호를 가리켰을 때 존재가 새지 않는가** 이고,
      // 그 답이 404 다. `id` 가 연속된 정수라 403 을 주면 그 번호의 인출이 있다는 사실이
      // 드러난다.
      const response = await request(app.getHttpServer())
        .get(`/api/v1/users/${otherUserId}/withdrawals/${id}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('남의 경로로 부르면 그 앞단에서 403 이다', async () => {
      // 위 검사와 짝이다. 소유권 판정(404)과 경로 인가(403)가 서로 다른 층에 있고,
      // 인가가 먼저라는 것을 고정한다.
      const { id } = await requestWithdrawal();

      const response = await request(app.getHttpServer())
        .get(`${MY_WITHDRAWALS_PATH}/${id}`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(403);

      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('충전 줄의 id 를 넣어도 404 다', async () => {
      const charge = await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'CHARGE',
          amount: 7_000n,
          status: 'PAID',
          paymentId: 'e2e-withdraw-charge-2',
        },
        select: { id: true },
      });

      await request(app.getHttpServer())
        .get(`${MY_WITHDRAWALS_PATH}/${charge.id.toString()}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });

    it('BIGINT 범위를 넘는 id 는 500 이 아니라 404 다', async () => {
      await request(app.getHttpServer())
        .get(`${MY_WITHDRAWALS_PATH}/9223372036854775808`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });
});
