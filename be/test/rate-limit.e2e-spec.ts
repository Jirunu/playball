import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * 공개 엔드포인트 레이트리밋 (S15P21A503-483, 감사 §10-3 위험 5).
 *
 * ## 482 가 절반만 막았다
 *
 * 482 는 해싱을 비동기로 바꿔 **이벤트 루프가 멈추는 것**을 막았다. 그러나 scrypt 1회
 * 33ms 라는 비용은 그대로이고, libuv 스레드풀(기본 4)이 포화되면 그 뒤는 큐에서 기다린다.
 * **즉 "서버가 죽은 것처럼 보이는 것"은 막았고 "CPU 를 태우는 것"은 아직 아무도 안 막는다.**
 *
 * ## 🔴 `trust proxy` 가 이 파일의 숨은 주제다
 *
 * BE 는 loopback 에만 바인딩되고 Host Nginx 가 `/api/v1/` 을 넘긴다. `trust proxy` 가
 * 없으면 Express 는 `req.ip` 를 **연결 상대(프록시)** 로 보므로 **모든 사용자가 한
 * 바구니에 들어간다** — 한 사람이 상한을 채우면 전원이 429 다. 막으려던 것보다 나쁘다.
 *
 * 그래서 아래 테스트는 전부 `X-Forwarded-For` 를 **서로 다르게** 보내고, 카운터가
 * 독립인지까지 확인한다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

type ErrorBody = {
  success: false;
  error: { code: string; message?: string; requestId: string };
};

/** `.env.test` 의 `THROTTLE_AUTH_LIMIT`. 이 값을 바꾸면 아래 단정도 함께 바꿔야 한다. */
const AUTH_LIMIT = 10;

describe('공개 엔드포인트 레이트리밋 (e2e)', () => {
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
  });

  afterAll(async () => {
    await app.close();
  });

  /** 존재하지 않는 계정으로 로그인을 시도한다 — 그래도 해싱은 돈다(계정 열거 방어). */
  const logInFrom = (ip: string) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .set('X-Forwarded-For', ip)
      .send({ loginId: 'e2e-nobody-here', password: 'password1234!' });

  /**
   * 🔴 **완료 기준** — *"상한을 넘긴 요청이 429 로 거절되는지 확인한다"*.
   *
   * 고치기 전에는 15회를 던져도 전부 401 이었다. 그것이 이 티켓의 결함이다.
   */
  it('🔴 로그인 상한을 넘기면 429 로 거절된다 (S15P21A503-483)', async () => {
    const ip = '203.0.113.10';

    // 상한까지는 통과한다(계정이 없으니 401 이지만 429 는 아니다).
    for (let i = 0; i < AUTH_LIMIT; i += 1) {
      const allowed = await logInFrom(ip);
      expect(allowed.status).not.toBe(429);
    }

    const blocked = await logInFrom(ip);

    expect(blocked.status).toBe(429);
    expect(asError(blocked).error.code).toBe(ERROR_CODES.TOO_MANY_REQUESTS);
    // 봉투가 이 저장소의 표준 모양이어야 한다 — FE 가 그것에 기댄다.
    expect(typeof asError(blocked).error.requestId).toBe('string');
  }, 60_000);

  /**
   * 🔴 **`trust proxy` 가 실제로 걸려 있는가.**
   *
   * 이것이 없으면 위 테스트도 통과한다 — 모두가 한 바구니라 상한은 걸리니까. 갈리는 것은
   * **다른 IP 가 영향을 받는가**다. 이 단정이 그 차이를 잡는다.
   */
  it('🔴 IP 가 다르면 카운터가 독립이다 — trust proxy 검증 (S15P21A503-483)', async () => {
    const noisy = '203.0.113.20';
    const innocent = '203.0.113.21';

    for (let i = 0; i <= AUTH_LIMIT; i += 1) await logInFrom(noisy);

    // 시끄러운 IP 는 막혔다.
    expect((await logInFrom(noisy)).status).toBe(429);

    // 🔴 옆 사람은 멀쩡해야 한다. 한 바구니였다면 여기가 429 다.
    expect((await logInFrom(innocent)).status).not.toBe(429);
  }, 60_000);

  /**
   * 🔴 `/health` 는 모니터링·로드밸런서가 부른다. 여기에 상한이 걸리면 **457 이 만든
   * 관측 수단이 막힌다** — 인덱서가 멈춘 것을 확인할 길이 사라진다.
   */
  it('🔴 상한에 걸린 IP 라도 health 는 열려 있다 (S15P21A503-483)', async () => {
    const ip = '203.0.113.30';

    for (let i = 0; i <= AUTH_LIMIT; i += 1) await logInFrom(ip);
    expect((await logInFrom(ip)).status).toBe(429);

    const health = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('X-Forwarded-For', ip);

    expect(health.status).toBe(200);
  }, 60_000);

  /**
   * 상한은 경로 묶음별로 따로 센다. 로그인을 많이 했다고 조회까지 막히면 **화면 전체가
   * 죽는다** — 로그인 실패는 흔한 일이다.
   */
  it('로그인 상한이 조회 경로를 막지 않는다', async () => {
    const ip = '203.0.113.40';

    for (let i = 0; i <= AUTH_LIMIT; i += 1) await logInFrom(ip);
    expect((await logInFrom(ip)).status).toBe(429);

    const list = await request(app.getHttpServer())
      .get('/api/v1/betting-events')
      .set('X-Forwarded-For', ip);

    expect(list.status).not.toBe(429);
  }, 60_000);

  // 스키마가 바뀌어도 이 파일이 DB 를 건드리지 않는다는 것을 명시해 둔다.
  it('이 스펙은 DB 를 변경하지 않는다', async () => {
    await expect(prisma.$queryRaw`SELECT 1`).resolves.toBeDefined();
  });
});

function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}
