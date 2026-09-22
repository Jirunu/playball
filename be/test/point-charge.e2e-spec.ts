import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CHARGE_AMOUNT_MAX, CHARGE_AMOUNT_MIN } from '@app/shared';
import { BALANCE_SELECT, availableForBet } from '../src/balance/ledger';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import type { NormalizedChainEvent } from '../src/clients/chain/chain.port';
import type { Prisma } from '../src/generated/prisma/client';
import { handleTransfer } from '../src/indexer/handlers/transfer';
import { MintFinalityService } from '../src/indexer/mint-finality.service';
import { hashPassword } from '../src/modules/auth/password';
import { ChargeMintWorker } from '../src/modules/point-transactions/charge-mint.worker';
import { minted } from './fixtures/chain-events';

/**
 * 포인트 충전 (S15P21A503-174, Slice 1.0.1 ~ 1.0.4).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `point-transactions.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 못 보는 것이 넷이다.
 *
 * 1. **전역 인증 가드가 실제로 막는가** — 등록이 잘못되면 유닛은 통과하는데 엔드포인트가
 *    열리고, 남의 지갑으로 포인트가 생긴다
 * 2. **`ValidationPipe` 가 요청을 실제로 거르는가** — 특히 정의되지 않은 필드(400)
 * 3. **중복 판정을 DB UNIQUE 가 하는가** — 목은 제약을 모른다. **완료 기준 ②가 이것이다**
 * 4. **민팅 확정 핸들러가 이 API 가 만든 줄을 실제로 찾아가는가** — 아래 마지막 describe
 *
 * 4번이 이 파일의 핵심이다. S15P21A503-175 는 `(userId, CHARGE, PAID, amount)` 로 짝을
 * 찾는데 **그 조건 어디에도 외래 키가 없다.** 어긋나도 예외가 아니라 `warn` 한 줄만 남고
 * 잔액이 조용히 안 는다. 두 티켓의 계약을 실제 행으로 맞대 보는 곳이 여기뿐이다.
 *
 * 체인은 `CHAIN_ADAPTER=mock`(`.env.test`)이라 실제로 나가지 않는다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const PATH = '/api/v1/point-transactions/charges';

const MEMBER = {
  loginId: 'e2e-charge-user',
  nickname: 'e2e충전일반',
  // 니블에 a~f 가 있어야 체크섬 표기와 소문자가 달라진다 — 픽스처가 그 조건을 요구한다.
  walletAddress: '0x00000000000000000000000000000000000e2e74',
};

/** 단건 조회가 **남의 줄을 못 읽는지** 보려면 남이 필요하다 (S15P21A503-277). */
const OUTSIDER = {
  loginId: 'e2e-charge-outsider',
  nickname: 'e2e충전타인',
  walletAddress: '0x00000000000000000000000000000000000e2e77',
};

const LOGIN_IDS = [MEMBER.loginId, OUTSIDER.loginId];

const AMOUNT = 10_000n;

type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = { success: false; error: { code: string; requestId: string } };

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('포인트 충전 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let userId: bigint;
  let outsiderId: bigint;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    // main.ts 와 같은 함수로 설정한다. 손으로 복제하면 운영과 다른 앱을 검사하게 된다.
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    await cleanUp();

    const member = await prisma.user.create({
      data: {
        loginId: MEMBER.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: MEMBER.nickname,
        walletAddress: MEMBER.walletAddress,
        address: '서울특별시 강남구 테헤란로 1',
        email: `${MEMBER.loginId}@example.com`,
        phone: '010-0000-0174',
      },
      select: { id: true },
    });
    userId = member.id;

    const outsider = await prisma.user.create({
      data: {
        loginId: OUTSIDER.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: OUTSIDER.nickname,
        walletAddress: OUTSIDER.walletAddress,
        address: '서울특별시 강남구 테헤란로 2',
        email: `${OUTSIDER.loginId}@example.com`,
        phone: '010-0000-0277',
      },
      select: { id: true },
    });
    outsiderId = outsider.id;

    const logIn = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId: MEMBER.loginId, password: PASSWORD })
      .expect(200);
    token = (logIn.body as { data: { accessToken: string } }).data.accessToken;
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  beforeEach(async () => {
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: { in: LOGIN_IDS } } },
    });
    // 잔액 네 칸을 되돌린다 — 선지급(S15P21A503-356)이 Soft 를, 확정이 Hard 를 올린다.
    await prisma.user.updateMany({
      where: { loginId: { in: LOGIN_IDS } },
      data: {
        softBalance: 0n,
        hardBalance: 0n,
        softReserved: 0n,
        hardReserved: 0n,
      },
    });
  });

  async function cleanUp(): Promise<void> {
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: { in: LOGIN_IDS } } },
    });
    await prisma.user.deleteMany({ where: { loginId: { in: LOGIN_IDS } } });
  }

  function post(auth: string | undefined, payload: Record<string, unknown>) {
    const call = request(app.getHttpServer()).post(PATH).send(payload);
    return auth === undefined
      ? call
      : call.set('Authorization', `Bearer ${auth}`);
  }

  function body(overrides: Record<string, unknown> = {}) {
    return {
      paymentId: `mock-pay-${Math.random().toString(36).slice(2, 12)}`,
      amount: AMOUNT.toString(),
      paymentResult: 'SUCCESS',
      ...overrides,
    };
  }

  async function balanceOf(): Promise<bigint> {
    return availableForBet(await balances());
  }

  /**
   * 잔액 네 칸. 선지급이 들어온 뒤로는 **가용 베팅액만 보면 부족하다** — Soft 와 Hard 가
   * 갈라지므로, "선지급됐지만 아직 확정 전" 과 "확정됐다" 를 그 값 하나로 구분할 수 없다.
   */
  async function balances(): Promise<{
    softBalance: bigint;
    hardBalance: bigint;
    softReserved: bigint;
    hardReserved: bigint;
  }> {
    return prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: BALANCE_SELECT,
    });
  }

  /**
   * 민팅 전송 처리기를 한 틱 돌린다 (S15P21A503-357).
   *
   * 충전 API 는 **체인을 부르지 않는다.** 전송은 워커가 폴링으로 집어 가고, 테스트 환경에서는
   * 스케줄러가 뜨지 않으므로(NODE_ENV 가드) 스펙이 직접 한 틱을 돌려야 한다. 폴링을 켜고
   * 기다리면 간헐 실패가 된다.
   */
  const settleMint = () => app.get(ChargeMintWorker).runOnce();

  /**
   * 인덱서 틱 한 번을 흉내낸다 — 원장(`chain_events`) 적재와 핸들러 실행을 한 트랜잭션에서.
   *
   * **원장 적재를 빼면 확정 판정이 재조직 기준선(블록 해시)을 찾을 수 없다** (S15P21A503-358).
   * 실제 인덱서는 언제나 둘을 함께 하므로(`IndexerService.tick`), 여기서도 함께 해야 같은
   * 상황이 된다. 재실행에서도 걸리지 않도록 적재는 인덱서와 같은 `skipDuplicates` 를 쓴다.
   */
  async function indexMint(event: NormalizedChainEvent): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await tx.chainEvent.createMany({
        data: [
          {
            chainId: event.chainId,
            blockNumber: event.blockNumber,
            blockHash: event.blockHash,
            txHash: event.txHash,
            logIndex: event.logIndex,
            address: event.address,
            eventName: event.eventName,
            args: event.args as Prisma.InputJsonObject,
          },
        ],
        skipDuplicates: true,
      });
      await handleTransfer(tx, event);
    });
  }

  /** 민팅 최종 확정 판정 틱. 목 판정 어댑터의 기본값이 `FINAL` 이다. */
  const judgeFinality = () => app.get(MintFinalityService).tick();

  describe('로그인한 사용자만 부를 수 있다', () => {
    it('토큰이 없으면 401 이다', async () => {
      // `@Public()` 을 안 붙인 것이 인증이다. 열려 있으면 남의 지갑으로 민팅이 가능해진다.
      const response = await post(undefined, body()).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });
  });

  describe('요청 검증', () => {
    it.each([
      ['금액이 0', { amount: '0' }],
      ['금액이 음수', { amount: '-1' }],
      ['금액이 소수', { amount: '1.5' }],
      // 형식은 멀쩡한 정수라 정규식을 통과하고 BigInt 변환도 성공한다. 그대로 INSERT 하면
      // point_transactions.amount 의 BIGINT 범위를 벗어나 500 이 난다 (S15P21A503-306).
      ['금액이 BIGINT 범위 초과', { amount: '99999999999999999999' }],
      // 건당 상·하한 (S15P21A503-660). 접수한 뒤 누적 한도에서 떨어지면 결과가
      // REFUND_REQUIRED: 로 남아 사람이 환불을 확인해야 한다 — 그 전에 끊는다.
      [
        '금액이 건당 하한 미만',
        { amount: (BigInt(CHARGE_AMOUNT_MIN) - 1n).toString() },
      ],
      [
        '금액이 건당 상한 초과',
        { amount: (BigInt(CHARGE_AMOUNT_MAX) + 1n).toString() },
      ],
      ['결제 결과가 목록 밖', { paymentResult: 'PENDING' }],
      ['결제 식별자가 빈 문자열', { paymentId: '' }],
    ])('%s 이면 400 이다', async (_label, overrides) => {
      const response = await post(token, body(overrides)).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    /**
     * 🔴 **400 과 `REFUND_REQUIRED:` 는 다른 실패다.** 건당 범위 밖은 원장 줄을 만들지
     * 않고, 누적 한도 초과는 줄을 만든 뒤 `FAILED` 로 남긴다(201). 화면이나 운영이 둘을
     * 같게 다루면 환불 대상을 놓치거나 없는 대상을 찾는다.
     */
    it('건당 범위 밖은 원장 줄을 만들지 않는다', async () => {
      const where = { paymentId: 'mock-pay-out-of-range' };
      await post(
        token,
        body({
          ...where,
          amount: (BigInt(CHARGE_AMOUNT_MAX) + 1n).toString(),
        }),
      ).expect(400);

      expect(await prisma.pointTransaction.count({ where })).toBe(0);
    });

    it('정의되지 않은 필드를 보내면 400 이다', async () => {
      // 지갑 주소를 실어 보내는 시도가 여기서 막힌다 — 대상은 토큰 주인의 지갑뿐이다.
      const response = await post(
        token,
        body({ walletAddress: `0x${'9'.repeat(40)}` }),
      ).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  describe('결제 성공', () => {
    it('201 로 PAID 를 돌려주고 트랜잭션 해시를 원장에 남긴다 — 완료 기준 ③', async () => {
      const response = await post(token, body()).expect(201);
      const data = asSuccess(response).data;

      // 🔴 체인 좌표는 응답에 없다 — 전송을 기다리지 않기 때문이다(S15P21A503-356).
      expect(data).toMatchObject({
        status: 'PAID',
        amount: AMOUNT.toString(),
        chainId: null,
        txHash: null,
        failReason: null,
      });
      // ID 는 문자열이다(api_convention §5). number 로 나가면 BIGINT 정밀도를 잃는다.
      expect(typeof data.id).toBe('string');

      await settleMint();

      // **응답에 없어도 DB 에는 남아야 한다.** 남지 않으면 확정이 안 왔을 때 무엇을
      // 물어볼지 알 수 없고, 복구 루틴이 "안 나갔다" 로 오판해 재전송한다.
      const row = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: BigInt(data.id as string) },
      });
      expect(row.txHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(row.chainId).toBe(31337);
      expect(row.direction).toBe('CHARGE');
    });

    it('체인 좌표 중 logIndex·blockNumber 는 비워 둔다 — 인덱서 영역이다', async () => {
      const response = await post(token, body()).expect(201);
      await settleMint();

      const row = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: BigInt(asSuccess(response).data.id as string) },
      });

      // 그 좌표가 곧 "이 민팅 로그를 이미 반영했다" 는 표시다. 미리 채우면 확정 핸들러의
      // 멱등 가드가 오작동한다.
      expect(row.logIndex).toBeNull();
      expect(row.blockNumber).toBeNull();
    });

    // 🔴 S15P21A503-356 이 이 단정을 뒤집었다. 예전에는 아무 칸도 늘지 않았다.
    it('결제 성공으로 Soft 는 늘고 Hard 는 늘지 않는다', async () => {
      await post(token, body()).expect(201);
      await settleMint();

      const balance = await balances();

      // Hard 를 늘리면 민팅 실패 시 DB 잔액이 체인 `balanceOf` 보다 앞서 나가고,
      // 사용자가 인출을 요청하면 체인이 거절한다. Soft 는 인출에 쓰이지 않아 안전하다.
      expect(balance.hardBalance).toBe(0n);
      expect(balance.softBalance).toBe(AMOUNT);
      // 선지급된 Soft 로 베팅 접수는 된다 — 그것이 선반영의 목적이다.
      expect(await balanceOf()).toBe(AMOUNT);
    });

    it('원장 줄에 선지급 출처(softGranted)가 남는다', async () => {
      const response = await post(token, body()).expect(201);
      await settleMint();

      const row = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: BigInt(asSuccess(response).data.id as string) },
      });

      // 불변식 I3 — `softBalance` 는 미확정 충전들의 `softGranted` 합이다. 이 칸이 비면
      // 회수·확정이 얼마를 되돌려야 하는지 알 수 없다.
      expect(row.softGranted).toBe(AMOUNT);
    });
  });

  describe('결제 거절 — 완료 기준 ①', () => {
    it('201 로 FAILED 를 돌려주고 사유를 남긴다', async () => {
      const response = await post(
        token,
        body({ paymentResult: 'REJECTED', failReason: '카드 한도 초과' }),
      ).expect(201);

      expect(asSuccess(response).data).toMatchObject({
        status: 'FAILED',
        failReason: '카드 한도 초과',
        chainId: null,
        txHash: null,
      });
    });

    // 🔴 완료 기준 *"검증 거절 시 Soft 를 지급하지 않는다"* (S15P21A503-356).
    it('포인트가 지급되지 않고 PAID 줄도 생기지 않는다', async () => {
      await post(token, body({ paymentResult: 'REJECTED' })).expect(201);

      expect(await balanceOf()).toBe(0n);
      expect((await balances()).softBalance).toBe(0n);
      // PAID 줄이 남으면 확정 핸들러가 엉뚱한 민팅을 여기에 붙일 수 있다.
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'PAID' },
        }),
      ).toBe(0);
    });
  });

  describe('중복 결제 — 완료 기준 ②', () => {
    it('같은 paymentId 로 두 번 보내면 두 번째가 409 이고 줄은 하나뿐이다', async () => {
      const payload = body();

      await post(token, payload).expect(201);
      const second = await post(token, payload).expect(409);

      expect(asError(second).error.code).toBe(
        ERROR_CODES.CHARGE_PAYMENT_DUPLICATED,
      );
      // 판정은 애플리케이션이 아니라 DB UNIQUE 가 한다. 줄이 둘이면 민팅도 둘이다.
      expect(await prisma.pointTransaction.count({ where: { userId } })).toBe(
        1,
      );
    });

    it('결제 식별자가 다르면 두 건 다 받는다', async () => {
      await post(token, body()).expect(201);
      await post(token, body()).expect(201);

      // 같은 금액을 연달아 충전하는 것은 정상 사용이다. 막으면 안 된다.
      expect(await prisma.pointTransaction.count({ where: { userId } })).toBe(
        2,
      );
    });
  });

  // 이 파일이 있는 이유. 두 티켓의 계약이 실제 행에서 맞는지 본다.
  describe('민팅 확정 핸들러(S15P21A503-175)와 결합된다', () => {
    /**
     * 확정은 두 단계다 (S15P21A503-358) — 핸들러가 로그를 이 API 가 만든 줄에 **연결**하고,
     * 최종 확정 판정이 통과한 뒤에야 완료 처리와 잔액 반영이 일어난다.
     */
    it('충전 줄에 민팅이 연결되고, 확정 판정을 통과할 때 Soft 가 Hard 로 바뀐다', async () => {
      const created = await post(token, body()).expect(201);
      const id = BigInt(asSuccess(created).data.id as string);
      await settleMint();

      // 체인이 뱉을 로그. 지갑도 금액도 API 가 보낸 그대로다.
      const event = {
        ...minted({ to: MEMBER.walletAddress, value: AMOUNT }),
        blockNumber: 1n,
      };
      await indexMint(event);

      const linked = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id },
      });
      // 인덱서가 실제 로그 좌표로 덮는다 — API 가 넣었던 제출 해시가 아니다.
      expect(linked.txHash).toBe(event.txHash);
      expect(linked.logIndex).toBe(0);
      // 아직 확정이 아니다. 여기서 Hard 가 늘면 재조직을 되돌릴 방법이 없다.
      expect(linked.status).toBe('PAID');
      expect(await balances()).toMatchObject({
        softBalance: AMOUNT,
        hardBalance: 0n,
      });

      await judgeFinality();

      const confirmed = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id },
      });
      expect(confirmed.status).toBe('COMPLETED');

      // 🔴 불변식 I6 — 전환은 **이동이지 지급이 아니다.** 총액이 변하면 같은 결제로 두 번
      // 지급된 것이다. 선지급이 들어온 뒤로 이 단정이 실질을 갖는다.
      expect(await balances()).toMatchObject({
        softBalance: 0n,
        hardBalance: AMOUNT,
      });
      expect(await balanceOf()).toBe(AMOUNT);
      expect(confirmed.softGranted).toBe(0n);

      // 🔴 완료 기준 후반부 — *"`COMPLETED` 로 끝난 건에는 남지 않는다"*
      // (S15P21A503-872). 실패 알림은 실패한 줄에만 붙는다. 성공 경로에 새면 알림함이
      // 거짓말을 하고, 사용자가 들어오지도 않은 문제로 문의하게 된다.
      expect(await prisma.notification.count({ where: { userId } })).toBe(0);
    });

    it('금액이 다르면 붙지 않는다 — Hard 도 안 는다', async () => {
      await post(token, body()).expect(201);
      await settleMint();

      const event = {
        // 1 만 달라도 짝이 아니다. 수수료·반올림을 넣으면 이렇게 된다.
        ...minted({ to: MEMBER.walletAddress, value: AMOUNT + 1n }),
        blockNumber: 1n,
      };
      await indexMint(event);
      await judgeFinality();

      // Soft 는 선지급된 채로 남는다 — 확정을 아직 기다리는 것이 사실이다.
      expect(await balances()).toMatchObject({
        softBalance: AMOUNT,
        hardBalance: 0n,
      });
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'PAID' },
        }),
      ).toBe(1);
    });

    it('거절된 줄에는 민팅이 붙지 않는다', async () => {
      await post(token, body({ paymentResult: 'REJECTED' })).expect(201);

      const event = {
        ...minted({ to: MEMBER.walletAddress, value: AMOUNT }),
        blockNumber: 1n,
      };
      await indexMint(event);
      await judgeFinality();

      // 결제가 거절됐는데 민팅 로그가 온 것은 사고다. 조용히 완료 처리하면 그 사고가 묻힌다.
      expect(await balanceOf()).toBe(0n);
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'COMPLETED' },
        }),
      ).toBe(0);
    });
  });

  /**
   * 충전 건 단건 조회 (S15P21A503-277).
   *
   * **화면이 "충전 완료" 를 말할 수 있는 근거가 이 응답 하나다.** 유닛이 못 보는 것은
   * 셋이다 — 경로 파라미터를 `ValidationPipe` 가 실제로 거르는가, 남의 줄이 정말 안
   * 읽히는가, 그리고 **인덱서가 `COMPLETED` 로 바꾼 것이 이 응답에 실제로 나타나는가.**
   */
  describe('충전 건 단건 조회', () => {
    function get(auth: string | undefined, id: string) {
      const call = request(app.getHttpServer()).get(`${PATH}/${id}`);
      return auth === undefined
        ? call
        : call.set('Authorization', `Bearer ${auth}`);
    }

    /** 충전을 하나 만들고 그 `id` 를 준다. */
    async function createCharge(): Promise<string> {
      const response = await post(token, body()).expect(201);
      return asSuccess(response).data.id as string;
    }

    it('토큰이 없으면 401 이다', async () => {
      const id = await createCharge();

      const response = await get(undefined, id).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    it.each([['abc'], ['0'], ['-1'], ['007'], ['1.5']])(
      'id 가 %s 이면 400 이다',
      async (id) => {
        // BigInt('abc') 는 SyntaxError 를 던진다. 파이프가 막지 않으면 500 으로 나간다.
        const response = await get(token, id).expect(400);

        expect(asError(response).error.code).toBe(
          ERROR_CODES.VALIDATION_FAILED,
        );
      },
    );

    it('신청 응답과 같은 값을 돌려주고, 해시는 여기에서만 보인다', async () => {
      const created = await post(token, body()).expect(201);
      const posted = asSuccess(created).data;
      await settleMint();

      const response = await get(token, posted.id as string).expect(200);
      const fetched = asSuccess(response).data;

      // 화면이 두 응답을 같은 렌더러로 처리한다. 필드가 갈라지면 변환 코드가 한 벌 더 생긴다.
      expect(fetched).toMatchObject({
        id: posted.id,
        status: 'PAID',
        amount: AMOUNT.toString(),
        failReason: null,
      });
      expect(typeof fetched.createdAt).toBe('string');

      // 🔴 **이 조회가 해시를 아는 유일한 경로다** — 신청 응답은 전송을 기다리지 않아
      // 언제나 `null` 이다(S15P21A503-356).
      expect(posted.txHash).toBeNull();
      expect(fetched.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    });

    it('거절 건은 FAILED 와 사유를 돌려준다', async () => {
      const created = await post(
        token,
        body({ paymentResult: 'REJECTED', failReason: '카드 한도 초과' }),
      ).expect(201);

      const response = await get(
        token,
        asSuccess(created).data.id as string,
      ).expect(200);

      expect(asSuccess(response).data).toMatchObject({
        status: 'FAILED',
        failReason: '카드 한도 초과',
        txHash: null,
      });
    });

    it('없는 id 는 404 다', async () => {
      const response = await get(token, '99999999').expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('🔴 int64 를 넘는 id 도 404 다 — 500 이 아니다', async () => {
      // 형식은 멀쩡한 정수라 @Matches 를 통과하고 BigInt 변환도 성공한다. 그대로
      // 넘기면 Postgres BIGINT 범위를 벗어나 드라이버가 던지고 **500 으로 나간다.**
      // 잘못된 입력이 5xx 가 되면 화면은 서버 장애로 읽고 재시도한다.
      const response = await get(token, '99999999999999999999').expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('남의 충전 건도 404 다 — 403 이 아니다', async () => {
      const others = await prisma.pointTransaction.create({
        data: {
          userId: outsiderId,
          direction: 'CHARGE',
          amount: AMOUNT,
          status: 'PAID',
          paymentId: `mock-pay-outsider-${Date.now()}`,
        },
        select: { id: true },
      });

      const response = await get(token, others.id.toString()).expect(404);

      // 403 이면 "그 번호의 결제가 존재한다" 가 새어 나간다. 없는 줄과 구분되면 안 된다.
      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('인출 줄은 충전 경로로 읽히지 않는다', async () => {
      const withdrawal = await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'WITHDRAW',
          amount: AMOUNT,
          // 인출은 상태 집합이 다르다 — BURNED 가 있고 PAID 가 없다.
          status: 'BURNED',
        },
        select: { id: true },
      });

      const response = await get(token, withdrawal.id.toString()).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('🔴 민팅 확정이 이 응답에 나타난다 — 화면이 완료를 말하는 근거', async () => {
      const id = await createCharge();
      await settleMint();

      const before = await get(token, id).expect(200);
      expect(asSuccess(before).data.status).toBe('PAID');

      const event = {
        ...minted({ to: MEMBER.walletAddress, value: AMOUNT }),
        blockNumber: 1n,
      };
      await indexMint(event);
      await judgeFinality();

      const after = await get(token, id).expect(200);
      expect(asSuccess(after).data.status).toBe('COMPLETED');

      // 잔액은 이 응답이 아니라 `GET /users/{userId}/balance` 가 말한다. 두 곳이 말하면 어긋난다.
      expect(asSuccess(after).data.pointBalance).toBeUndefined();
      expect(await balanceOf()).toBe(AMOUNT);
    });
  });
});
