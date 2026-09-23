import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CHARGE_AMOUNT_MIN } from '@app/shared';
import { AppModule } from '../src/app.module';
import { reserveForBet } from '../src/balance/ledger';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';
import { ChargeMintWorker } from '../src/modules/point-transactions/charge-mint.worker';

/**
 * 검증 완료 충전의 포인트 선지급 (S15P21A503-356).
 *
 * ## 이 파일이 보는 것
 *
 * `point-charge.e2e-spec.ts` 는 충전 API 전체를 본다. 이 파일은 **선지급이 만든 것**만
 * 본다 — 한도, 동시 요청, 그리고 `GET /users/{userId}/balance` 가 두 가용액을 갈라 말하는지.
 *
 * 목으로는 확인할 수 없는 것이 셋이다.
 *
 * 1. **한도 판정이 조건부 갱신 한 문장인가** — 목은 SQL 이 실제로 무엇을 하는지 모른다.
 *    컬럼명을 틀려도 통과한다(원장 모듈이 `$executeRaw` 를 쓰는 대가다)
 * 2. **동시 요청 둘이 한도를 함께 넘지 못하는가** — 트랜잭션 격리는 실 DB 에만 있다
 * 3. **가용 베팅액과 가용 인출액이 실제로 갈라지는가** — 355 까지는 `softBalance` 가
 *    항상 0 이라 두 값이 같은 수로 붕괴해 있었다. **이 티켓이 그것을 처음 갈라놓는다**
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 *
 * 한도값은 `.env.test` 가 `SOFT_BALANCE_MAX_PER_USER=1000000` ·
 * `SOFT_PENDING_MAX_COUNT=5` 로 고정한다. 로컬 `be/.env` 를 다르게 둔 사람만 실패하는
 * 일을 막기 위해 명시적으로 적어 둔 값이다.
 */

const PASSWORD = 'password1234!';
const CHARGE_PATH = '/api/v1/point-transactions/charges';

const MEMBER = {
  loginId: 'e2e-soft-grant-user',
  nickname: 'e2e선지급',
  walletAddress: '0x00000000000000000000000000000000000e3560',
};

/** `.env.test` 가 고정한 한도. 이 파일의 여러 케이스가 이 값에 기댄다. */
const SOFT_MAX = 1_000_000n;
const PENDING_MAX = 5;
/**
 * 일일 충전 한도 (S15P21A503-648 · 649).
 *
 * ⚠️ **프로덕션 기본값(10만)이 아니라 일부러 크게 잡은 값이다.** 이 한도는 같은 KST 날짜
 * 안에서 누적되므로, 기본값을 넣으면 앞선 케이스가 하루치를 먹고 뒤 케이스가 줄줄이 한도
 * 초과로 떨어진다. 한도 판정 자체는 `balance-ledger.integration-spec.ts` 가 본다.
 */
const DAILY_MAX = 100_000_000n;
/**
 * 건수 상한을 보는 케이스들이 쓰는 금액 (S15P21A503-660).
 *
 * 예전에는 `100n` 같은 아무 값이나 썼는데, 건당 하한이 생기면서 **범위 밖 금액은 400 으로
 * 끊긴다.** 금액 자체는 그 케이스들의 관심사가 아니므로 하한을 그대로 쓴다 — 숫자를 다시
 * 적으면 하한이 바뀔 때 또 깨진다.
 */
const SMALL = BigInt(CHARGE_AMOUNT_MIN);

type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = { success: false; error: { code: string } };

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('충전 선지급 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let userId: bigint;
  /**
   * 잔액 조회 경로 (S15P21A503-409).
   * 경로에 `userId` 가 들어가서 사용자를 만든 뒤에야 정해진다 — 그래서 상수가 아니다.
   */
  let BALANCE_PATH: string;
  /** 프로필 조회 경로. 같은 이유로 상수가 아니다. */
  let PROFILE_PATH: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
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
        address: '서울특별시 강남구 테헤란로 3',
        email: `${MEMBER.loginId}@example.com`,
        phone: '010-0000-0356',
      },
      select: { id: true },
    });
    userId = member.id;
    PROFILE_PATH = `/api/v1/users/${userId}`;
    BALANCE_PATH = `${PROFILE_PATH}/balance`;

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
    await prisma.pointTransaction.deleteMany({ where: { userId } });
    // 베팅도 지운다. 예약을 가진 줄을 남긴 채 사용자 칸만 0 으로 되돌리면 불변식
    // I4(`softReserved = Σ reservedSoft`)가 깨진 상태에서 다음 케이스가 시작된다.
    await prisma.bet.deleteMany({ where: { userId } });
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

  /** 외래 키 순서대로 지운다 — 베팅 → 경기 → 원장 → 사용자. */
  async function cleanUp(): Promise<void> {
    const owner = { user: { loginId: MEMBER.loginId } };

    await prisma.bet.deleteMany({ where: owner });
    await prisma.bettingEvent.deleteMany({
      where: { creator: { loginId: MEMBER.loginId } },
    });
    await prisma.pointTransaction.deleteMany({ where: owner });
    await prisma.user.deleteMany({ where: { loginId: MEMBER.loginId } });
  }

  function charge(amount: bigint, paymentId?: string) {
    return request(app.getHttpServer())
      .post(CHARGE_PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({
        paymentId:
          paymentId ?? `soft-${Math.random().toString(36).slice(2, 12)}`,
        amount: amount.toString(),
        paymentResult: 'SUCCESS',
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

  function readBalance() {
    return request(app.getHttpServer())
      .get(BALANCE_PATH)
      .set('Authorization', `Bearer ${token}`);
  }

  async function columns() {
    return prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        softBalance: true,
        hardBalance: true,
        softReserved: true,
        hardReserved: true,
      },
    });
  }

  describe('선지급', () => {
    it('결제 검증 직후 Soft 가 늘고 출처가 원장 줄에 남는다', async () => {
      const response = await charge(1000n).expect(201);
      await settleMint();

      expect(await columns()).toMatchObject({
        softBalance: 1000n,
        hardBalance: 0n,
      });

      const row = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: BigInt(asSuccess(response).data.id as string) },
        select: { softGranted: true, status: true },
      });
      // 불변식 I3 — `softBalance` 는 미확정 충전들의 `softGranted` 합이다.
      expect(row).toEqual({ softGranted: 1000n, status: 'PAID' });
    });

    it('여러 건을 충전하면 Soft 가 합산된다', async () => {
      await charge(1000n).expect(201);
      await charge(2500n).expect(201);
      await settleMint();

      expect((await columns()).softBalance).toBe(3500n);
    });

    // 🔴 완료 기준 *"재요청에 중복 지급이 없다"*.
    it('같은 paymentId 로 재요청하면 409 이고 Soft 가 두 번 늘지 않는다', async () => {
      const paymentId = 'soft-duplicated-once';

      await charge(1000n, paymentId).expect(201);
      const second = await charge(1000n, paymentId).expect(409);
      await settleMint();

      expect(asError(second).error.code).toBe(
        ERROR_CODES.CHARGE_PAYMENT_DUPLICATED,
      );
      expect((await columns()).softBalance).toBe(1000n);
    });

    // 🔴 완료 기준 *"동시 요청에 중복 지급이 없다"*.
    it('동시 요청 두 건이 각각 정확히 한 번만 지급된다', async () => {
      const results = await Promise.all([charge(1000n), charge(2000n)]);
      await settleMint();

      expect(results.map((r) => r.status)).toEqual([201, 201]);
      expect((await columns()).softBalance).toBe(3000n);
    });
  });

  /**
   * 한도 (정책 §5-3).
   *
   * **상한은 장애 시 손실의 상한이다.** 체인이 죽어 있는 동안 Soft 는 계속 쌓이는데,
   * 상한이 없으면 확정 실패 시 회수할 금액이 무한이고 그 사이 그 Soft 로 접수된 베팅이
   * 전부 죽는다.
   */
  describe('한도 초과', () => {
    /**
     * ⚠️ **S15P21A503-660 이후 한 건으로는 이 한도를 넘길 수 없다.**
     *
     * 건당 상한(`CHARGE_AMOUNT_MAX`)이 Soft 총액 상한과 같은 `1,000,000` 이라,
     * `SOFT_MAX + 1` 짜리 요청은 여기 오기 전에 **400 으로 끊긴다.** 그래서 **누적**으로
     * 넘긴다 — 상한만큼 한 번, 그 위에 조금 더.
     *
     * 이것은 테스트 편의가 아니라 실제 동작이다. 두 한도가 같은 값인 한, 단일 충전으로
     * Soft 한도에 걸리는 경로는 존재하지 않는다.
     */
    it('Soft 총액 상한을 넘으면 FAILED 로 남기고 지급하지 않는다', async () => {
      await charge(SOFT_MAX).expect(201);

      const response = await charge(SMALL).expect(201);
      await settleMint();

      const data = asSuccess(response).data;
      expect(data.status).toBe('FAILED');
      // 운영이 환불 대상을 찾는 질의가 `LIKE 'REFUND_REQUIRED:%'` 다(정책 §5-2).
      expect(data.failReason).toMatch(/^REFUND_REQUIRED: SOFT_LIMIT_EXCEEDED/);
      // 거절된 건은 한 푼도 더하지 않는다 — 앞선 충전분 그대로다.
      expect((await columns()).softBalance).toBe(SOFT_MAX);
    });

    it('미확정 충전 건수 상한까지는 지급하고 그 다음을 거절한다', async () => {
      for (let i = 0; i < PENDING_MAX; i += 1) {
        const allowed = await charge(SMALL).expect(201);
        expect(asSuccess(allowed).data.status).toBe('PAID');
      }
      await settleMint();

      // 🔴 상한이 5 면 5건까지 지급된다. 원장 모듈이 자기 줄을 세면 4건에서 막혀
      // 설정값과 실제 허용치가 어긋난다(S15P21A503-356 이 고친 off-by-one).
      expect((await columns()).softBalance).toBe(SMALL * BigInt(PENDING_MAX));

      const rejected = await charge(SMALL).expect(201);
      await settleMint();

      expect(asSuccess(rejected).data.failReason).toMatch(
        /^REFUND_REQUIRED: SOFT_PENDING_LIMIT_EXCEEDED/,
      );
      expect((await columns()).softBalance).toBe(SMALL * BigInt(PENDING_MAX));
    });

    // 결제는 이미 승인된 뒤 API 가 호출된다. 롤백하면 "돈은 받았는데 기록이 없는" 상태가
    // 되고, 같은 paymentId 로 재시도하면 그 사이 확정이 진행됐다면 이번엔 통과한다.
    it('거절해도 원장 줄은 남는다 — 되감지 않는다', async () => {
      // 위와 같은 이유로 누적해서 넘긴다 (S15P21A503-660).
      await charge(SOFT_MAX).expect(201);

      const response = await charge(SMALL).expect(201);
      await settleMint();

      const row = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: BigInt(asSuccess(response).data.id as string) },
        select: { status: true, softGranted: true },
      });
      expect(row).toEqual({ status: 'FAILED', softGranted: 0n });
    });

    // 총액 상한 근처에서 동시에 들어오면, 조건부 갱신 한 문장이 아니면 둘 다 통과한다.
    it('동시 요청이 총액 상한을 함께 넘지 못한다', async () => {
      const half = SOFT_MAX / 2n + 1n;

      const results = await Promise.all([charge(half), charge(half)]);
      await settleMint();

      const granted = results.filter(
        (r) => (asSuccess(r).data.status as string) === 'PAID',
      );
      expect(granted).toHaveLength(1);
      expect((await columns()).softBalance).toBeLessThanOrEqual(SOFT_MAX);
    });
  });

  /**
   * 잔액 전용 조회 (정책 §7-2).
   *
   * 폴링 대상이라 `GET /users/{userId}` 와 분리했다 — 그쪽은 이메일·전화번호·주소를 함께 돌려주므로
   * 몇 초마다 개인정보를 다시 내보내게 된다.
   */
  describe('GET /users/{userId}/balance', () => {
    it('토큰이 없으면 401 이다', async () => {
      const response = await request(app.getHttpServer())
        .get(BALANCE_PATH)
        .expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    it('열네 필드를 봉투에 담아 돌려준다 — 금액은 문자열, 건수는 숫자', async () => {
      await charge(1000n).expect(201);
      await settleMint();

      const data = asSuccess(await readBalance().expect(200)).data;
      // 시각만 떼어 낸다 — 매 실행마다 달라서 상수로 비교할 수 없다. 나머지는 **정확히
      // 일치**여야 한다(필드가 하나 더 붙거나 빠지면 걸린다).
      const { dailyChargeResetAt, ...fixed } = data;

      expect(fixed).toEqual({
        pointBalance: '1000',
        softBalance: '1000',
        hardBalance: '0',
        softReserved: '0',
        hardReserved: '0',
        availableForBet: '1000',
        availableForWithdraw: '0',
        softLimit: SOFT_MAX.toString(),
        softPendingCount: 1,
        softPendingLimit: PENDING_MAX,
        // S15P21A503-649. 방금 1000 을 충전했으므로 그만큼 잡히고 잔여가 그만큼 줄어야 한다.
        dailyChargeLimit: DAILY_MAX.toString(),
        dailyCharged: '1000',
        dailyChargeRemaining: (DAILY_MAX - 1000n).toString(),
      });
      expect(dailyChargeResetAt as string).toMatch(/T15:00:00\.000Z$/);
    });

    /**
     * 🔴 **KST 자정은 UTC 로 언제나 전날 15:00 이다.** 서버 TZ 나 로컬 시간 메서드가 섞여
     * 들어가면 이 자리가 `00:00` 이나 `06:00` 으로 나온다 — 그러면 화면이 "오전 9시에
     * 초기화된다"고 안내하게 된다. 값을 `kstNextDayStart` 로 다시 계산해 비교하면 구현과
     * 같은 함수를 쓰는 셈이라 아무것도 검증하지 못하므로, **불변 성질**을 본다.
     */
    it('리셋 시각이 KST 자정이고 미래다', async () => {
      const data = asSuccess(await readBalance().expect(200)).data;
      const resetAt = data.dailyChargeResetAt as string;

      expect(resetAt).toMatch(/T15:00:00\.000Z$/);
      expect(new Date(resetAt).getTime()).toBeGreaterThan(Date.now());
      // 하루를 넘겨 잡으면 사용자가 하루 더 기다리라는 안내를 받는다.
      expect(new Date(resetAt).getTime() - Date.now()).toBeLessThanOrEqual(
        24 * 60 * 60 * 1000,
      );
    });

    /**
     * 화면의 1차 방어가 서버 판정과 **같은 답**을 내는지 본다. 잔여가 줄지 않으면 화면은
     * 계속 "충전 가능"이라고 말하고, 그 결제는 서버에서 거절돼 환불 대상이 된다.
     */
    it('충전할수록 오늘 사용액이 쌓이고 잔여가 그만큼 준다', async () => {
      await charge(1000n).expect(201);
      await charge(2500n).expect(201);

      const data = asSuccess(await readBalance().expect(200)).data;

      expect(data.dailyCharged).toBe('3500');
      expect(data.dailyChargeRemaining).toBe((DAILY_MAX - 3500n).toString());
    });

    // 🔴 이 스펙이 이 설계의 핵심을 지킨다. 두 값이 같아지면 Soft 로 인출이 열렸다는 뜻이다.
    it('선지급만 있으면 베팅은 되고 인출은 안 된다', async () => {
      await charge(5000n).expect(201);
      await settleMint();

      const data = asSuccess(await readBalance().expect(200)).data;

      expect(data.availableForBet).toBe('5000');
      // 체인에 없는 토큰은 소각할 수 없다. 이 값이 0 이 아니면 인출이 온체인에서 거절된다.
      expect(data.availableForWithdraw).toBe('0');
    });

    it('GET /users/{userId} 의 pointBalance 와 같은 수를 말한다', async () => {
      await charge(1234n).expect(201);
      await settleMint();

      const profile = asSuccess(
        await request(app.getHttpServer())
          .get(PROFILE_PATH)
          .set('Authorization', `Bearer ${token}`)
          .expect(200),
      ).data;
      const balance = asSuccess(await readBalance().expect(200)).data;

      // 정본이 둘이 되면 화면이 새로고침마다 다른 잔액을 본다(정책 §7-2).
      expect(balance.pointBalance).toBe(profile.pointBalance);
    });

    it('예약은 총액에서 빠진다 — 총액에 더해지지 않는다', async () => {
      await charge(1000n).expect(201);
      await settleMint();

      // 베팅 접수가 만드는 예약을 원장 모듈로 직접 만든다. 접수 API 는 경기·서명이
      // 필요하고 그 경로는 S15P21A503-360 의 소유다 — 여기서 보려는 것은 **예약이
      // 이 응답에 어떻게 나타나는가** 하나다.
      const bet = await seedQueuedBet(300n);
      await prisma.$transaction((tx) => reserveForBet(tx, userId, bet, 300n));

      const data = asSuccess(await readBalance().expect(200)).data;

      expect(data.softBalance).toBe('1000');
      expect(data.softReserved).toBe('300');
      // 1300 이 되면 예약을 더하는 값으로 읽은 것이다.
      expect(data.availableForBet).toBe('700');
    });

    it('미확정 건수를 그때그때 센다', async () => {
      await charge(SMALL).expect(201);
      await charge(SMALL).expect(201);
      await settleMint();

      const data = asSuccess(await readBalance().expect(200)).data;

      expect(data.softPendingCount).toBe(2);
    });
  });

  /**
   * 예약이 붙을 베팅 행을 만든다.
   *
   * 경기 하나를 함께 만든다 — `bets.eventId` 가 외래 키다. 접수 API 를 태우지 않는 이유는
   * 위 케이스의 주석에 있다.
   */
  async function seedQueuedBet(amount: bigint): Promise<bigint> {
    const now = Date.now();
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: `soft-grant-${now.toString()}`,
        metadataHash: `0x${'ab'.repeat(32)}`,
        title: `선지급 예약 확인 ${now.toString()}`,
        category: 'KBO',
        status: 'OPEN',
        startsAt: new Date(now + 86_400_000),
        closesAt: new Date(now + 82_800_000),
        minBet: 1n,
        maxBet: 1_000_000n,
        createdBy: userId,
        chainId: 31337,
        txHash: `0x${now.toString(16).padStart(64, '0')}`,
        logIndex: 0,
        blockNumber: 1n,
      },
      select: { id: true },
    });

    const bet = await prisma.bet.create({
      data: {
        eventId: event.id,
        userId,
        walletAddress: MEMBER.walletAddress,
        optionIndex: 0,
        amount,
        status: 'QUEUED',
        signature: `0x${'1'.repeat(130)}`,
        nonce: now.toString(),
        deadline: new Date(now + 3_600_000),
      },
      select: { id: true },
    });

    return bet.id;
  }
});
