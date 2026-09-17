import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { CONSENT_VERSIONS } from '@app/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';

/**
 * 전역 인증 가드와 세션 조회 (S15P21A503-171).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `jwt-auth.guard.spec.ts` 는 가드 클래스만 직접 부른다. 그래서 **가드가 실제로 전역에
 * 등록됐는지**, **어느 엔드포인트가 열려 있는지**를 확인하지 못한다. 등록을 빠뜨려도
 * 유닛은 전부 통과한다. 그 둘이 여기서 드러난다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const LOGIN_ID = 'e2e-guard-user';
const NICKNAME = 'e2e가드유저';
const WALLET = '0x00000000000000000000000000000000000e2e02';
const PASSWORD = 'password1234!';

type LogInBody = {
  success: true;
  data: { user: Record<string, unknown>; accessToken: string };
};
type ErrorBody = {
  success: false;
  error: { code: string; message?: string; requestId: string };
};
type SessionBody = { success: true; data: Record<string, unknown> };

function asLogIn(response: request.Response): LogInBody {
  return response.body as LogInBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}
function asSession(response: request.Response): SessionBody {
  return response.body as SessionBody;
}

describe('인증 가드와 세션 조회 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);

    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
    await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: await hashPassword(PASSWORD),
        nickname: NICKNAME,
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 2',
        email: 'e2e-guard@example.com',
        phone: '010-0000-0002',
      },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
    await app.close();
  });

  async function issueToken(): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId: LOGIN_ID, password: PASSWORD });

    return asLogIn(response).data.accessToken;
  }

  function getSession(token?: string) {
    const call = request(app.getHttpServer()).get('/api/v1/auth/session');
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  /**
   * 공개 엔드포인트 다섯. **가드가 전역이라 여기가 깨지면 앱 전체가 잠긴다.**
   *
   * 이벤트 목록·상세(S15P21A503-179 · 181)는 아직 없다. 만들 때 `@Public()` 을 붙이고
   * 이 표에 더한다.
   */
  describe('공개 엔드포인트는 토큰 없이 열린다', () => {
    it('GET /health', async () => {
      const response = await request(app.getHttpServer()).get('/api/v1/health');
      expect(response.status).toBe(200);
    });

    it('GET /auth/availability', async () => {
      const response = await request(app.getHttpServer()).get(
        '/api/v1/auth/availability?field=loginId&value=e2e-nobody',
      );
      expect(response.status).toBe(200);
    });

    it('POST /auth/wallet-nonce', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/wallet-nonce')
        .send({ walletAddress: WALLET });
      expect(response.status).toBe(200);
    });

    // 400 이면 "가드는 통과했고 본문 검증에서 걸렸다" 는 뜻이다. 401 이 아닌 것이 요점이다.
    it('POST /auth/sign-up (가드를 통과해 검증까지 간다)', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/sign-up')
        .send({});
      expect(response.status).toBe(400);
    });

    /**
     * 🔴 S15P21A503-481 (감사 AUTH-01) — 조작된 논스로 **누구나 500 을 만들 수 있었다.**
     *
     * `Number.isInteger(1e20)` 은 true 라 정수 검사를 통과하고, `new Date(1e20 * 1000)`
     * 은 `NaN` 이다. `NaN <= now` 가 false 라 **만료 검사까지 빠져나간 뒤** 문구 조립의
     * `toISOString()` 이 `RangeError` 를 던졌다.
     *
     * **500 은 서버 잘못이라는 뜻이다.** 잘못된 입력은 400 이어야 하고, 비인증
     * 엔드포인트라 인증 없이 오류를 유발할 수 있다는 점이 이 결함을 위험하게 만든다.
     */
    it.each([
      ['Date 범위를 넘는 exp', 'aaa.1e20.bbb'],
      ['음수로 범위를 넘는 exp', 'aaa.-1e20.bbb'],
      ['Date 상한에 걸친 exp — KST 시프트에서 넘친다', 'aaa.8640000000000.bbb'],
      ['안전 정수를 넘는 exp', 'aaa.99999999999999999999.bbb'],
      ['Infinity 로 파싱되는 exp', 'aaa.1e309.bbb'],
    ])(
      '🔴 조작된 논스(%s)에 500 이 아니라 400 을 준다',
      async (_label, nonce) => {
        const response = await request(app.getHttpServer())
          .post('/api/v1/auth/sign-up')
          .send({
            loginId: 'e2e-guard-hostile',
            password: 'Passw0rd!23',
            nickname: '적대적입력',
            walletAddress: WALLET,
            address: '서울시 강남구',
            email: 'hostile@example.com',
            phone: '01000000000',
            // 🔴 **빠뜨리면 이 검사가 공허해진다** (S15P21A503-722). 동의가 없으면
            // ValidationPipe 가 먼저 400 을 내고 **논스는 파싱조차 되지 않는다** —
            // 기대값 400 은 그대로 통과하지만 AUTH-01 회귀는 아무것도 검증하지 못한다.
            agreedTermsVersion: CONSENT_VERSIONS.TERMS_OF_SERVICE,
            agreedPrivacyVersion: CONSENT_VERSIONS.PRIVACY_COLLECTION,
            nonce,
            walletSignature: `0x${'11'.repeat(65)}`,
          });

        // 🔴 여기가 요점이다 — 5xx 가 아니다.
        expect(response.status).toBe(400);
      },
    );

    it('POST /auth/log-in', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/log-in')
        .send({ loginId: LOGIN_ID, password: PASSWORD });
      expect(response.status).toBe(200);
    });

    /**
     * ⚠️ **이 라우트는 더 이상 `@Public()` 이 아니다** (S15P21A503-554). 클래스가
     * `@OptionalAuth()` 로 바뀌어 **토큰이 없을 때만** 익명으로 통과한다 — 깨진 토큰을
     * 실어 보내면 401 이고, 그 확인은 `betting-events-list.e2e-spec.ts` 에 있다.
     *
     * 여기서 지키는 약속은 **"토큰 없이도 열린다"** 하나다. 그것이 깨지면 비로그인
     * 방문자가 목록조차 못 본다.
     */
    // S15P21A503-496 이 같은 컨트롤러 경로(`/betting-events`)에 로그인 라우트를 더했다.
    // 그 라우트들은 별도 컨트롤러라 아래 잠금 목록에 그대로 남아 있어야 한다.
    it('GET /betting-events (토큰 없이 열린다)', async () => {
      const response = await request(app.getHttpServer()).get(
        '/api/v1/betting-events',
      );

      expect(response.status).toBe(200);
    });

    it('만료·위조된 토큰이 실려 와도 공개 엔드포인트는 열린다', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/health')
        // 헤더 값은 ASCII 여야 한다 — 한글을 넣으면 Node 가 ERR_INVALID_CHAR 로 던진다.
        .set('Authorization', 'Bearer not.a.valid.token');

      expect(response.status).toBe(200);
    });
  });

  describe('그 밖의 엔드포인트는 기본이 잠금이다', () => {
    it.each([
      ['GET', '/api/v1/auth/session'],
      ['POST', '/api/v1/auth/log-out'],
      // 🔴 같은 `/betting-events` 경로인데 이 셋만 잠겨 있어야 한다
      // (S15P21A503-496 · -182). 공개 컨트롤러는 클래스 단위 `@Public()` 이라 거기에
      // 라우트를 더하면 공개가 된다 — 별도 컨트롤러로 뺀 이유가 이것이고, 되돌아가면
      // 여기서만 잡힌다. 사전 정보는 경기당 한 번 만든 완성 브리핑이 무인증 GET 하나로
      // 나가는 형태가 되고, 챗봇은 질문 수만큼 LLM 비용이 든다.
      ['GET', '/api/v1/betting-events/1/relay'],
      ['GET', '/api/v1/betting-events/1/pregame-brief'],
      ['POST', '/api/v1/betting-events/1/ai-questions'],
    ])('%s %s 는 토큰 없이 401 이다', async (method, path) => {
      const response =
        method === 'GET'
          ? await request(app.getHttpServer()).get(path)
          : await request(app.getHttpServer()).post(path);

      expect(response.status).toBe(401);
      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
      // 232 가 넣은 값. 가드가 낸 401 에도 실려야 문의를 로그로 추적할 수 있다.
      expect(typeof asError(response).error.requestId).toBe('string');
    });

    it('위조된 토큰은 UNAUTHORIZED 다 — 사유를 알려 주지 않는다', async () => {
      const response = await getSession((await issueToken()) + 'x');

      expect(response.status).toBe(401);
      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });
  });

  describe('세션 조회', () => {
    it('유효한 토큰이면 인증 컨텍스트 네 필드가 나온다', async () => {
      const response = await getSession(await issueToken());

      expect(response.status).toBe(200);
      expect(asSession(response).data).toEqual({
        userId: expect.any(String) as unknown,
        nickname: NICKNAME,
        walletAddress: WALLET,
        role: 'USER',
      });
    });

    // tokenVersion 은 내부 값이다. 응답 DTO 에 없으므로 새어 나가면 안 된다.
    it('tokenVersion 을 응답에 담지 않는다', async () => {
      const response = await getSession(await issueToken());

      expect(JSON.stringify(response.body)).not.toContain('tokenVersion');
    });
  });

  /**
   * **이 티켓의 존재 이유다.**
   *
   * 170 은 로그아웃이 `tokenVersion` 을 올리게 만들었지만 그것을 대조하는 곳이 없었다.
   * 여기가 통과해야 Slice 0.1.7 의 *"로그아웃 후 보호된 API 를 호출할 수 없다"* 가 성립한다.
   */
  describe('로그아웃한 토큰은 차단된다', () => {
    it('로그아웃 후 같은 토큰으로 세션을 조회하면 TOKEN_EXPIRED 다', async () => {
      const token = await issueToken();
      expect((await getSession(token)).status).toBe(200);

      await request(app.getHttpServer())
        .post('/api/v1/auth/log-out')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const after = await getSession(token);
      expect(after.status).toBe(401);
      expect(asError(after).error.code).toBe(ERROR_CODES.TOKEN_EXPIRED);
    });

    /**
     * 무효화 범위가 **계정 전체**라는 것을 고정한다.
     * 기기 단위로 끊으려면 폐기 목록 테이블이 필요한데 두지 않기로 했다(170 티켓 댓글).
     */
    it('한 기기에서 로그아웃하면 다른 기기의 토큰도 끊긴다', async () => {
      const deviceA = await issueToken();
      const deviceB = await issueToken();

      await request(app.getHttpServer())
        .post('/api/v1/auth/log-out')
        .set('Authorization', `Bearer ${deviceA}`)
        .expect(200);

      const b = await getSession(deviceB);
      expect(b.status).toBe(401);
      expect(asError(b).error.code).toBe(ERROR_CODES.TOKEN_EXPIRED);
    });

    it('로그아웃 후 다시 로그인하면 새 토큰은 통과한다', async () => {
      const old = await issueToken();
      await request(app.getHttpServer())
        .post('/api/v1/auth/log-out')
        .set('Authorization', `Bearer ${old}`)
        .expect(200);

      expect((await getSession(await issueToken())).status).toBe(200);
    });
  });

  // 가드는 Nest 라우트에만 걸린다. Swagger 는 SwaggerModule 이 붙인 Express 미들웨어라
  // 거치지 않는데, **그 사실을 코드로 확인해 둔다** — 막히면 팀 전체가 문서를 못 본다.
  it('Swagger 문서는 가드의 영향을 받지 않는다', async () => {
    const response = await request(app.getHttpServer()).get(
      '/api/v1/docs-json',
    );

    // e2e 는 main.ts 를 실행하지 않아 문서가 등록돼 있지 않다.
    // 확인하는 것은 "가드가 401 로 막지 않는다" 이므로 404 면 충분하다.
    expect(response.status).not.toBe(401);
  });
});
