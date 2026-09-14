import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';

/**
 * 관리자 응모 이벤트 등록 (Slice 2.0.1).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `raffle-events.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 못 보는 것이 넷이다.
 *
 * 1. **전역 인증 가드와 `AdminGuard` 가 실제로 막는가** — 관리자 API 라 열리면 바로 사고다
 * 2. **`ValidationPipe` 가 요청을 실제로 거르는가** — 특히 중첩 객체(`prize`)의 검증과
 *    정의되지 않은 필드를 보냈을 때 400 인지(`forbidNonWhitelisted`)
 * 3. **응답이 봉투에 담겨 나가는가** — 인터셉터는 목 밖에 있다
 * 4. **이벤트와 상품이 정말 한 트랜잭션인가** — 목은 원자성을 모른다
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const PATH = '/api/v1/admin/raffle-events';

const ADMIN = {
  loginId: 'e2e-raffle-admin',
  nickname: 'e2e응모관리자',
  walletAddress: '0x00000000000000000000000000000000000e2e88',
  role: 'ADMIN',
};

const MEMBER = {
  loginId: 'e2e-raffle-user',
  nickname: 'e2e응모일반',
  walletAddress: '0x00000000000000000000000000000000000e2e89',
  role: 'USER',
};

const TITLE = '9월 KBO 굿즈 응모';

/** 고정 시각이 아니라 현재 기준으로 미래를 만든다 — 시간이 지나도 과거가 되지 않게. */
function futureIso(hoursFromNow: number): string {
  return new Date(Date.now() + hoursFromNow * 3_600_000).toISOString();
}

const OPENS_AT = futureIso(1);
const CLOSES_AT = futureIso(24);

function body(overrides: Record<string, unknown> = {}) {
  return {
    title: TITLE,
    opensAt: OPENS_AT,
    closesAt: CLOSES_AT,
    entryPrice: '100',
    prize: { name: 'KBO 구단 굿즈 세트', quantity: 3 },
    ...overrides,
  };
}

type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = {
  success: false;
  error: {
    code: string;
    message?: string;
    details?: { field: string; reasons: string[] }[];
    requestId: string;
  };
};

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('관리자 응모 이벤트 등록 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let memberToken: string;
  let adminId: bigint;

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

    // 가입 API 는 role 을 받지 않는다. 그래서 관리자 계정은 시드로만 만들 수 있다.
    const admin = await seedUser(ADMIN);
    adminId = admin.id;
    await seedUser(MEMBER);

    adminToken = await issueToken(ADMIN.loginId);
    memberToken = await issueToken(MEMBER.loginId);
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  beforeEach(async () => {
    await clearRaffles();
  });

  async function seedUser(user: typeof ADMIN) {
    return prisma.user.create({
      data: {
        loginId: user.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: user.nickname,
        role: user.role,
        walletAddress: user.walletAddress,
        address: '서울특별시 강남구 테헤란로 1',
        email: `${user.loginId}@example.com`,
        phone: '010-0000-0200',
      },
      select: { id: true },
    });
  }

  /** FK 순서대로 지운다. 이 스펙이 만드는 것은 이벤트와 상품뿐이다. */
  async function clearRaffles(): Promise<void> {
    await prisma.rafflePrize.deleteMany({
      where: { name: { contains: 'KBO' } },
    });
    await prisma.raffleEvent.deleteMany({ where: { createdBy: adminId } });
  }

  async function cleanUp(): Promise<void> {
    await prisma.rafflePrize.deleteMany({
      where: { name: { contains: 'KBO' } },
    });
    await prisma.raffleEvent.deleteMany({ where: { title: TITLE } });
    await prisma.user.deleteMany({
      where: { loginId: { in: [ADMIN.loginId, MEMBER.loginId] } },
    });
  }

  async function issueToken(loginId: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId, password: PASSWORD })
      .expect(200);

    return (response.body as { data: { accessToken: string } }).data
      .accessToken;
  }

  function post(token: string | undefined, payload: Record<string, unknown>) {
    const call = request(app.getHttpServer()).post(PATH).send(payload);
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  describe('관리자만 부를 수 있다', () => {
    it('토큰이 없으면 401 이다', async () => {
      const response = await post(undefined, body()).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    // 인증은 통과하는데 인가에서 막히는 경로다. 이 줄이 없으면 일반 회원이 이벤트를 만든다.
    it('일반 회원이면 403 FORBIDDEN 이고 아무것도 만들어지지 않는다', async () => {
      const response = await post(memberToken, body()).expect(403);

      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(await prisma.raffleEvent.count({ where: { title: TITLE } })).toBe(
        0,
      );
    });
  });

  describe('생성에 성공하면', () => {
    it('201 로 이벤트와 상품을 함께 돌려준다', async () => {
      const response = await post(adminToken, body()).expect(201);
      const data = asSuccess(response).data;

      // 체인을 거치지 않으므로 접수증이 아니라 완성된 자원이 실린다.
      expect(data).not.toHaveProperty('txHash');
      expect(data.status).toBe('OPEN');
      // BigInt 는 문자열이다. number 로 내보내면 정밀도를 잃는다.
      expect(typeof data.id).toBe('string');
      expect(data.entryPrice).toBe('100');
      expect(data.prize).toMatchObject({
        rank: 1,
        name: 'KBO 구단 굿즈 세트',
        quantity: 3,
        description: null,
        imageUrl: null,
      });
    });

    it('이벤트와 상품이 DB 에 함께 남는다', async () => {
      await post(adminToken, body()).expect(201);

      const saved = await prisma.raffleEvent.findFirst({
        where: { title: TITLE },
        include: { prizes: true },
      });

      expect(saved).not.toBeNull();
      expect(saved?.createdBy).toBe(adminId);
      expect(saved?.entryPrice).toBe(100n);
      // 상품이 없으면 추첨이 뽑을 대상을 찾지 못한다. 원자성이 여기서 드러난다.
      expect(saved?.prizes).toHaveLength(1);
      expect(saved?.prizes[0]?.rank).toBe(1);
    });

    it('부가 정보를 주면 그대로 저장한다', async () => {
      const response = await post(
        adminToken,
        body({
          prize: {
            name: 'KBO 구단 굿즈 세트',
            quantity: 2,
            description: '구단 모자와 유니폼',
            imageUrl: 'https://cdn.example.com/a.png',
          },
        }),
      ).expect(201);

      expect(asSuccess(response).data.prize).toMatchObject({
        description: '구단 모자와 유니폼',
        imageUrl: 'https://cdn.example.com/a.png',
      });
    });
  });

  describe('입력이 잘못되면 400 이다', () => {
    it('마감이 과거면 어느 필드가 왜 틀렸는지 알린다', async () => {
      const response = await post(
        adminToken,
        body({ opensAt: futureIso(-48), closesAt: futureIso(-24) }),
      ).expect(400);

      const error = asError(response).error;
      expect(error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(error.details).toContainEqual({
        field: 'closesAt',
        reasons: ['closesAt must be in the future'],
      });
      expect(await prisma.raffleEvent.count({ where: { title: TITLE } })).toBe(
        0,
      );
    });

    it('시작이 마감보다 뒤면 거절한다', async () => {
      const response = await post(
        adminToken,
        body({ opensAt: futureIso(48), closesAt: futureIso(24) }),
      ).expect(400);

      expect(asError(response).error.details).toContainEqual({
        field: 'opensAt',
        reasons: ['opensAt must be earlier than closesAt'],
      });
    });

    it('시각에 UTC 오프셋이 없으면 거절한다', async () => {
      // 오프셋이 없으면 서버 시간대에 따라 다른 시각으로 해석된다.
      await post(adminToken, body({ closesAt: '2026-09-12T00:00:00' })).expect(
        400,
      );
    });

    it('마일리지가 0 이거나 정수 문자열이 아니면 거절한다', async () => {
      await post(adminToken, body({ entryPrice: '0' })).expect(400);
      await post(adminToken, body({ entryPrice: 100 })).expect(400);
    });

    it('상품이 없거나 당첨 인원이 0 이면 거절한다', async () => {
      await post(adminToken, body({ prize: undefined })).expect(400);
      await post(
        adminToken,
        body({ prize: { name: 'KBO 굿즈', quantity: 0 } }),
      ).expect(400);
    });

    // forbidNonWhitelisted 다 — 오타를 조용히 삼키지 않는다. 중첩 객체 안까지 본다.
    it('정의되지 않은 필드를 보내면 거절한다', async () => {
      await post(adminToken, body({ category: 'KBO' })).expect(400);
      await post(
        adminToken,
        body({ prize: { name: 'KBO 굿즈', quantity: 1, rank: 2 } }),
      ).expect(400);
    });

    /**
     * 컬럼이 담을 수 없는 값 (S15P21A503-469, 감사 RAF-01 · RAF-04).
     *
     * 형식 검사만으로는 막지 못한다 — `entryPrice` 의 `@Matches` 는 자릿수를 세지 않고,
     * **자릿수로는 정확히 막을 수도 없다**(19자리 `9223372036854775808` 도 넘친다).
     * 통과시키면 `BIGINT`·`Int` 컬럼 INSERT 에서 드라이버가 던져 **500** 이 나간다.
     */
    it('🔴 entryPrice 가 BIGINT 를 넘으면 500 이 아니라 400 이고 사유를 알린다', async () => {
      const response = await post(
        adminToken,
        body({ entryPrice: '9223372036854775808' }),
      ).expect(400);

      const error = asError(response).error;
      expect(error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(error.details).toContainEqual({
        field: 'entryPrice',
        reasons: ['entryPrice must not exceed 9223372036854775807'],
      });
      expect(await prisma.raffleEvent.count({ where: { title: TITLE } })).toBe(
        0,
      );
    });

    it('entryPrice 가 BIGINT 상한 그 자체면 통과한다 — 경계는 포함이다', async () => {
      await post(
        adminToken,
        body({ entryPrice: '9223372036854775807' }),
      ).expect(201);
    });

    it('🔴 당첨 인원이 상한을 넘으면 400 이다', async () => {
      await post(
        adminToken,
        body({ prize: { name: 'KBO 굿즈', quantity: 10_001 } }),
      ).expect(400);
    });

    it('당첨 인원 상한 그 자체는 통과한다 — 경계는 포함이다', async () => {
      await post(
        adminToken,
        body({ prize: { name: 'KBO 굿즈', quantity: 10_000 } }),
      ).expect(201);
    });
  });
});
