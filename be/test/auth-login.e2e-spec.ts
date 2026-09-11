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
 * 로그인·로그아웃 HTTP 경계 검사 (S15P21A503-170).
 *
 * ## 왜 유닛 테스트로 부족한가
 *
 * `auth.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 확인할 수 없는 것이 둘 있다.
 *
 * 1. **`tokenVersion` 이 실제 컬럼에 반영되는가** — 마이그레이션이 빠져 있어도 목은 통과한다
 * 2. **응답이 봉투에 담겨 프론트가 아는 모양으로 나가는가** — 인터셉터·필터는 목 밖에 있다
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * 스키마가 없으면 실패한다. `docs/SETUP.md` 의 절차대로 한 번 넣어 둔다.
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

/** 시드와 겹치지 않는 전용 계정. 이 파일이 만들고 이 파일이 지운다. */
const LOGIN_ID = 'e2e-login-user';
const NICKNAME = 'e2e로그인유저';
const WALLET = '0x00000000000000000000000000000000000e2e01';
const PASSWORD = 'password1234!';

/**
 * supertest 의 `body` 는 `any` 다. 읽는 자리마다 `any` 가 새면 검사가 타입 없이 통과하므로
 * 여기서 한 번만 좁힌다. `toMatchObject` 로 보는 곳은 좁힐 필요가 없다.
 */
type LogInBody = {
  success: true;
  data: { user: Record<string, unknown>; accessToken: string };
};
type ErrorBody = {
  success: false;
  // requestId 는 모든 에러 응답에 실린다(S15P21A503-232).
  error: { code: string; message?: string; requestId: string };
};

function asLogIn(response: request.Response): LogInBody {
  return response.body as LogInBody;
}

function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

/** 서명을 확인하지 않고 페이로드만 들여다본다 — 클레임이 실렸는지만 보면 된다. */
function readClaims(token: string): Record<string, unknown> {
  const [, payload] = token.split('.');
  if (payload === undefined) throw new Error('토큰 형식이 아니다');

  return JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf8'),
  ) as Record<string, unknown>;
}

describe('로그인·로그아웃 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    // main.ts 와 같은 함수로 설정한다. 손으로 복제하면 운영과 다른 앱을 검사하게 된다.
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);

    // 앞선 실행이 중간에 죽었을 수 있다. 지우고 시작한다.
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
    await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: await hashPassword(PASSWORD),
        nickname: NICKNAME,
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e@example.com',
        phone: '010-0000-0001',
      },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
    await app.close();
  });

  async function logIn(password: string, loginId: string = LOGIN_ID) {
    return request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId, password });
  }

  it('아이디·비밀번호가 맞으면 봉투에 담긴 유저와 토큰이 나온다', async () => {
    const response = await logIn(PASSWORD);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      data: {
        user: {
          nickname: NICKNAME,
          walletAddress: WALLET,
          role: 'USER',
        },
      },
    });
    // 프론트 parseAuthUser 가 문자열을 요구한다 — BIGINT 라 number 로 나가면 안 된다.
    expect(typeof asLogIn(response).data.user.userId).toBe('string');
    expect(typeof asLogIn(response).data.accessToken).toBe('string');
  });

  it('해시가 응답에 새지 않는다', async () => {
    const response = await logIn(PASSWORD);

    expect(JSON.stringify(response.body)).not.toContain('scrypt');
  });

  // 둘이 조금이라도 다르면 응답만 보고 아이디 존재 여부를 알 수 있다.
  it('없는 아이디와 틀린 비밀번호의 응답이 같다', async () => {
    const missing = await logIn(PASSWORD, 'e2e-nobody-here');
    const wrong = await logIn('definitely-wrong');

    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);

    // requestId 는 요청마다 다른 것이 정상이라(S15P21A503-232) 봉투를 통째로 비교할 수
    // 없다. **그것만 빼고 전부 같아야 한다** — 이 테스트가 지키는 것은 "응답만 보고
    // 아이디 존재 여부를 알 수 없다" 이고, 매 요청 달라지는 값은 그 단서가 되지 않는다.
    const distinguishable = (response: request.Response) => {
      const { code, message } = asError(response).error;
      return { code, message };
    };

    expect(distinguishable(missing)).toEqual(distinguishable(wrong));
    // 두 id 가 실제로 서로 다른지도 확인한다 — 같으면 재사용되고 있다는 뜻이다.
    expect(asError(missing).error.requestId).not.toBe(
      asError(wrong).error.requestId,
    );
    expect(asError(missing).error.code).toBe(ERROR_CODES.INVALID_CREDENTIALS);
  });

  it('빈 비밀번호는 검증에서 막힌다', async () => {
    const response = await logIn('');

    expect(response.status).toBe(400);
    expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('Bearer 토큰 없이 로그아웃하면 401 이다', async () => {
    const response = await request(app.getHttpServer()).post(
      '/api/v1/auth/log-out',
    );

    expect(response.status).toBe(401);
    expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
  });

  // 위조는 만료와 달리 사유를 알려 주지 않는다 — UNAUTHORIZED 그대로다.
  it('위조된 토큰으로 로그아웃하면 401 이다', async () => {
    const issued = asLogIn(await logIn(PASSWORD)).data.accessToken;

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/log-out')
      .set('Authorization', `Bearer ${issued}x`);

    expect(response.status).toBe(401);
  });

  // 이 티켓의 핵심이다. 컬럼이 없거나 increment 가 안 걸리면 여기서 드러난다.
  it('로그아웃하면 users.tokenVersion 이 실제로 1 오르고, 다음 토큰에 반영된다', async () => {
    const before = asLogIn(await logIn(PASSWORD)).data.accessToken;
    expect(readClaims(before).tokenVersion).toBe(0);

    const logOut = await request(app.getHttpServer())
      .post('/api/v1/auth/log-out')
      .set('Authorization', `Bearer ${before}`);

    expect(logOut.status).toBe(200);
    // 돌려줄 것이 없어도 본문은 있어야 한다 — 프론트가 항상 json() 을 시도한다.
    expect(logOut.body).toEqual({ success: true, data: null });

    const stored = await prisma.user.findUnique({
      where: { loginId: LOGIN_ID },
      select: { tokenVersion: true },
    });
    expect(stored?.tokenVersion).toBe(1);

    const after = asLogIn(await logIn(PASSWORD)).data.accessToken;
    expect(readClaims(after).tokenVersion).toBe(1);
  });

  /**
   * 같은 토큰으로 두 번 로그아웃하면 두 번째는 401 이어야 한다.
   *
   * 통과하지 않으면 **죽은 토큰으로 정상 사용자를 계속 튕겨낼 수 있다** —
   * 유출된 옛 토큰으로 로그아웃을 반복하면 그 사이 재로그인한 세션이 매번 끊긴다.
   */
  it('같은 토큰으로 다시 로그아웃하면 401 이고 tokenVersion 이 더 오르지 않는다', async () => {
    const token = asLogIn(await logIn(PASSWORD)).data.accessToken;
    const logOut = () =>
      request(app.getHttpServer())
        .post('/api/v1/auth/log-out')
        .set('Authorization', `Bearer ${token}`);

    expect((await logOut()).status).toBe(200);

    const versionAfterFirst = await prisma.user.findUnique({
      where: { loginId: LOGIN_ID },
      select: { tokenVersion: true },
    });

    const second = await logOut();
    expect(second.status).toBe(401);
    // 171 이 전역 가드를 붙이면서 코드가 바뀌었다 — 가드가 tokenVersion 대조에서 먼저
    // 걸러 내고, "이미 끝난 세션" 이므로 UNAUTHORIZED 가 아니라 TOKEN_EXPIRED 다.
    expect(asError(second).error.code).toBe(ERROR_CODES.TOKEN_EXPIRED);

    const versionAfterSecond = await prisma.user.findUnique({
      where: { loginId: LOGIN_ID },
      select: { tokenVersion: true },
    });
    expect(versionAfterSecond?.tokenVersion).toBe(
      versionAfterFirst?.tokenVersion,
    );
  });
});
