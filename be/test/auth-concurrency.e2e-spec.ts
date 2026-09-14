import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';

/**
 * 🔴 동시 로그인 중에도 서버가 응답하는가 (S15P21A503-482, 감사 AUTH-02).
 *
 * ## 완료 기준이 요구하는 것
 *
 * > 동시 로그인 요청 중에도 다른 엔드포인트가 응답하는지 확인한다.
 *
 * scrypt 는 **의도적으로 느린 연산**이고 실측 33ms 다. 동기로 돌리면 그동안 Node 이벤트
 * 루프가 완전히 멈춰 **다른 엔드포인트가 하나도 응답하지 않는다.** 로그인·가입은
 * `@Public()` 이고 483(레이트리밋)이 아직 없어 요청을 몰아넣는 것을 막는 것이 없다.
 *
 * ## 이 파일은 보조다
 *
 * 주 단정은 `src/modules/auth/password.spec.ts` 의 타이머 틱 계측이다 — *"0 이냐 아니냐"*
 * 라 경계가 뚜렷하다. 여기서는 **실제 HTTP 왕복**으로 같은 성질을 본다. 시계에 기대므로
 * 임계를 넉넉히 잡는다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const LOGIN_ID = 'e2e-concurrency-user';
const PASSWORD = 'password1234!';
const WALLET = '0x00000000000000000000000000000000000e2e09';

/** 동시에 던질 로그인 요청 수. 동기였다면 33ms × 이 수만큼 루프가 멈춘다. */
const CONCURRENT_LOGINS = 20;

/**
 * `/health` 가 이 시간 안에 답해야 한다.
 *
 * 동기 시절이라면 최소 `33ms × 20 = 660ms` 를 기다려야 했다. 임계를 그 절반 아래로 두되
 * CI 부하를 감안해 넉넉히 잡는다 — **이 테스트가 잡으려는 것은 "수백 ms 대 수 초" 의
 * 차이**이지 정밀한 응답 시간이 아니다.
 */
const HEALTH_BUDGET_MS = 400;

describe('동시 로그인 중 서버 응답성 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    // 🔴 **여기서 직접 listen 한다** (S15P21A503-476 에서 CI 가 깨져 알게 됐다).
    //
    // `init()` 만 하면 서버가 듣지 않는 상태라, `request(app.getHttpServer())` 를 부를 때
    // supertest 가 **자기가** `listen(0)` 을 건다. 그리고 그렇게 서버를 만든 첫 요청은
    // **자기 응답이 끝나는 순간 그 서버를 `close()` 한다** — 나머지 19건이 아직 날아가는
    // 중인데. 그래서 이 파일에서만, 그것도 부하가 높을 때만 `ECONNRESET` 이 난다.
    //
    // 다른 e2e 스펙은 요청을 하나씩 보내므로 이 경합이 생기지 않는다. **동시에 던지는
    // 것이 목적인 이 파일만 해당된다.**
    //
    // 실측: 동시 수를 300 으로 넓히면 이 줄이 없을 때 `ECONNRESET` 이 재현되고, 이 줄을
    // 넣으면 사라진다. 다만 실제 값(20)에서는 로컬에서 재현되지 않아 **CI 실패의 원인으로
    // 확정된 것은 아니다** — 같은 증상이 다시 나오면 이 주석부터 의심한다.
    await app.listen(0);

    prisma = app.get(PrismaService);

    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
    await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: await hashPassword(PASSWORD),
        nickname: 'e2e동시성',
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 9',
        email: 'e2e-concurrency@example.com',
        phone: '010-0000-0009',
      },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
    await app.close();
  });

  /**
   * ⚠️ **요청마다 IP 를 다르게 준다** (S15P21A503-483 이 들어온 뒤 필요해졌다).
   *
   * 483 이 로그인에 IP당 상한을 걸었다. 한 IP 로 20건을 던지면 상한을 넘긴 요청이 429 로
   * 끊겨 **해싱까지 도달하지 못하고**, 그러면 이 파일이 재려던 *"동시 해싱 중 응답성"* 을
   * 아예 측정하지 못한다.
   *
   * 실제로도 동시 로그인 20건은 **서로 다른 사용자**다. IP 를 나누는 것이 시나리오에
   * 더 가깝다.
   */
  const logIn = (seq: number) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .set('X-Forwarded-For', `198.51.100.${seq}`)
      .send({ loginId: LOGIN_ID, password: PASSWORD });

  /**
   * 🔴 **완료 기준.** 로그인 20건을 동시에 던져 두고 그동안 `/health` 를 부른다.
   *
   * 동기 해싱이었다면 헬스체크가 로그인 20건이 **전부 끝날 때까지** 기다린다 — 이벤트
   * 루프가 멈춰 있어 요청을 받아 줄 수조차 없기 때문이다.
   */
  it('🔴 로그인 20건이 도는 동안에도 health 가 즉시 응답한다 (S15P21A503-482)', async () => {
    const logins = Array.from({ length: CONCURRENT_LOGINS }, (_, i) =>
      logIn(i + 1),
    );

    // 로그인들이 실제로 서버에 도달할 틈을 준다. 안 주면 health 가 먼저 끝나 버려
    // 아무것도 증명하지 못한다.
    await new Promise((resolve) => setTimeout(resolve, 20));

    const startedAt = Date.now();
    const health = await request(app.getHttpServer()).get('/api/v1/health');
    const elapsed = Date.now() - startedAt;

    expect(health.status).toBe(200);
    expect(elapsed).toBeLessThan(HEALTH_BUDGET_MS);

    // 로그인들도 정상적으로 끝나야 한다 — 응답성만 얻고 기능이 깨지면 의미가 없다.
    const results = await Promise.all(logins);
    for (const result of results) expect(result.status).toBe(200);
  }, 30_000);

  /**
   * 없는 계정으로도 해싱이 돈다(계정 열거 방어). 그래서 **공격자는 유효한 계정을 알
   * 필요조차 없다** — 이 경로도 루프를 막지 않아야 한다.
   */
  it('🔴 없는 계정 로그인 20건 중에도 health 가 즉시 응답한다', async () => {
    const failures = Array.from({ length: CONCURRENT_LOGINS }, (_, i) =>
      request(app.getHttpServer())
        .post('/api/v1/auth/log-in')
        // 위와 같은 이유로 IP 를 나눈다. 대역을 달리해 앞 테스트와도 겹치지 않게 한다.
        .set('X-Forwarded-For', `198.51.100.${100 + i}`)
        .send({ loginId: 'e2e-nobody-here', password: PASSWORD }),
    );

    await new Promise((resolve) => setTimeout(resolve, 20));

    const startedAt = Date.now();
    const health = await request(app.getHttpServer()).get('/api/v1/health');
    const elapsed = Date.now() - startedAt;

    expect(health.status).toBe(200);
    expect(elapsed).toBeLessThan(HEALTH_BUDGET_MS);

    const results = await Promise.all(failures);
    for (const result of results) expect(result.status).toBe(401);
  }, 30_000);
});
