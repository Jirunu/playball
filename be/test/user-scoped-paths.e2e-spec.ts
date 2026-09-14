import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AllowOtherUsers } from '../src/common/auth/allow-other-users.decorator';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';

/**
 * 본인 조회 경로의 인가 매트릭스 (S15P21A503-409).
 *
 * ## 왜 경로별로 나눠 쓰지 않고 표로 도는가
 *
 * 대상 경로가 아홉이고 케이스가 여섯이라 손으로 쓰면 블록이 54개가 된다. **그중 하나를
 * 빠뜨린 것이 곧 취약점이다** — 인가가 빠진 경로는 조용히 200 을 준다. 목록 하나로 강제해
 * 경로가 늘어날 때 표에 줄을 더하는 것 말고는 방법이 없게 만든다.
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 1. **가드가 아홉 경로에 실제로 걸려 있는가** — `self-only.guard.spec.ts` 는 가드 자체만
 *    본다. `@UseGuards` 를 한 컨트롤러에서 빠뜨려도 유닛은 전부 통과한다
 * 2. **가드가 파이프보다 먼저 도는가** — `/users/abc/...` 가 403 이 아니라 400 이어야 한다.
 *    실행 순서는 Nest 런타임이 정하므로 앱을 띄워야 보인다
 * 3. **단건 DTO 의 `userId` 칸이 화이트리스트를 통과시키는가** — 전역 `ValidationPipe` 가
 *    `forbidNonWhitelisted: true` 라, 칸이 빠지면 **정상 요청이 400 이 된다.** 파이프는 목 밖이다
 * 4. **옛 `/me` 경로가 실제로 닫혔는가** — 라우터 등록 결과다
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';

const MEMBER = {
  loginId: 'e2e-scope-user',
  nickname: 'e2e범위일반',
  walletAddress: '0x00000000000000000000000000000000000e2e41',
  address: '서울특별시 강남구 테헤란로 231',
  email: 'e2e-scope-user@example.com',
  phone: '010-0000-0041',
};

const OTHER = {
  loginId: 'e2e-scope-other',
  nickname: 'e2e범위타인',
  walletAddress: '0x00000000000000000000000000000000000e2e42',
  address: '부산광역시 해운대구 센텀중앙로 91',
  email: 'e2e-scope-other@example.com',
  phone: '010-0000-0042',
};

const ADMIN = {
  loginId: 'e2e-scope-admin',
  nickname: 'e2e범위관리자',
  walletAddress: '0x00000000000000000000000000000000000e2e43',
  address: '대전광역시 유성구 대학로 99',
  email: 'e2e-scope-admin@example.com',
  phone: '010-0000-0043',
};

const LOGIN_IDS = [MEMBER.loginId, OTHER.loginId, ADMIN.loginId];

/**
 * 전환 대상 경로 아홉. `{id}` 자리는 본인의 `users.id` 로 채운다.
 *
 * `/balance` 는 S15P21A503-356 이 나중에 붙인 것이라 계획 시점에는 없었다 —
 * 409 티켓이 *"착수 시 추가된 balance 등 경로도 전수 확인"* 이라고 대비해 둔 그 경로다.
 *
 * 단건 둘(`claims/{eventId}` · `withdrawals/{id}`)은 **가리키는 자원이 없어도 된다.**
 * 여기서 보는 것은 인가이고, 인가는 자원 조회보다 먼저 끝난다 — 본인 경로로 부르면
 * 200 이 아니라 404 가 나오는 것이 정상이고 그것도 "가드를 통과했다" 는 뜻이다.
 */
const TARGETS = [
  { name: '프로필', suffix: '', ownOk: 200 },
  { name: '잔액', suffix: '/balance', ownOk: 200 },
  { name: '마일리지 적립 내역', suffix: '/mileage-grants', ownOk: 200 },
  { name: '수령 현황 목록', suffix: '/claims', ownOk: 200 },
  { name: '수령 단건', suffix: '/claims/999999', ownOk: 404 },
  { name: '포인트 원장', suffix: '/point-transactions', ownOk: 200 },
  { name: '인출 목록', suffix: '/withdrawals', ownOk: 200 },
  { name: '인출 단건', suffix: '/withdrawals/999999', ownOk: 404 },
  { name: '응모 이력', suffix: '/entries', ownOk: 200 },
] as const;

/** 옛 경로. 전환 후에는 하나도 남지 않아야 한다. */
const REMOVED_PATHS = [
  '/api/v1/me',
  '/api/v1/me/balance',
  '/api/v1/me/mileage-grants',
  '/api/v1/me/claims',
  '/api/v1/me/point-transactions',
  '/api/v1/me/withdrawals',
  '/api/v1/me/entries',
];

type ErrorBody = { success: false; error: { code: string } };

function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

/**
 * 🔴 **소유권 검사를 아무것도 붙이지 않은 라우트** (S15P21A503-480).
 *
 * 완료 기준이 요구하는 *"검사를 붙이지 않은 새 라우트"* 를 그대로 만든다 — 여섯 번째
 * 컨트롤러를 만들며 `@UseGuards` 한 줄을 빠뜨린 사람이 정확히 이 모양을 만든다.
 *
 * 전역화 **전에는 남의 `userId` 로 불러도 200** 이다(재현). 전역화 뒤에는 403 이어야 한다.
 *
 * ⚠️ **프로덕션 코드에 두지 않는다.** 여기서만 선언해 테스트 모듈에 얹는다 —
 * `Test.createTestingModule({ imports: [AppModule], controllers: [...] })` 로 올리면
 * `AppModule` 의 전역 가드가 그대로 적용된다.
 */
@Controller('users/:userId/probe-default-guard')
class ProbeDefaultGuardController {
  @Get('test')
  getTest(): { ok: true } {
    return { ok: true };
  }

  /** 명시적 예외. 이것만 타인 `userId` 로도 통과해야 한다. */
  @Get('allowed-other')
  @AllowOtherUsers()
  getAllowedOther(): { ok: true } {
    return { ok: true };
  }
}

describe('본인 조회 경로 인가 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let adminToken: string;
  let memberId: bigint;
  let otherId: bigint;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      // 🔴 소유권 검사를 붙이지 않은 라우트 (S15P21A503-480). 위 클래스 주석 참고.
      controllers: [ProbeDefaultGuardController],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    // main.ts 와 같은 함수로 설정한다. 손으로 복제하면 운영과 다른 앱을 검사하게 된다.
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    await cleanUp();

    memberId = (await createUser(MEMBER)).id;
    otherId = (await createUser(OTHER)).id;
    await createUser(ADMIN, 'ADMIN');

    token = await issueToken(MEMBER.loginId);
    adminToken = await issueToken(ADMIN.loginId);
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  async function cleanUp(): Promise<void> {
    await prisma.user.deleteMany({ where: { loginId: { in: LOGIN_IDS } } });
  }

  async function createUser(
    seed: typeof MEMBER,
    role = 'USER',
  ): Promise<{ id: bigint }> {
    return prisma.user.create({
      data: { ...seed, role, passwordHash: await hashPassword(PASSWORD) },
      select: { id: true },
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

  function get(path: string, bearer?: string) {
    const call = request(app.getHttpServer()).get(path);
    return bearer === undefined
      ? call
      : call.set('Authorization', `Bearer ${bearer}`);
  }

  /** `/api/v1/users/{id}{suffix}` */
  function url(id: bigint | string, suffix: string): string {
    return `/api/v1/users/${id}${suffix}`;
  }

  describe.each(TARGETS)('$name (…$suffix)', ({ suffix, ownOk }) => {
    it('토큰이 없으면 401 이다', async () => {
      // 인가보다 인증이 먼저다. 순서가 뒤집히면 비로그인이 403 을 받는다.
      const response = await get(url(memberId, suffix)).expect(401);
      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    it('본인 ID 로는 가드를 통과한다', async () => {
      // 단건 둘은 가리킬 자원이 없어 404 다. 그것도 가드를 지났다는 뜻이다.
      await get(url(memberId, suffix), token).expect(ownOk);
    });

    it('존재하는 타인의 ID 는 403 FORBIDDEN 이다', async () => {
      const response = await get(url(otherId, suffix), token).expect(403);
      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('존재하지 않는 ID 도 404 가 아니라 403 이다', async () => {
      // 404 를 주면 연속된 정수 ID 를 훑는 것만으로 가입 여부를 알아낼 수 있다.
      const response = await get(url('999999999', suffix), token).expect(403);
      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('형식이 틀린 ID 는 403 이 아니라 400 이다', async () => {
      // 가드가 파이프보다 먼저 돌기 때문에 형식 판정을 가드가 직접 한다.
      // 이 단언이 그 순서를 잠근다 — 뒤집히면 여기서 403 이 나온다.
      const response = await get(url('abc', suffix), token).expect(400);
      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('관리자도 타인 조회는 403 이다', async () => {
      // 완료 기준: 관리자에게 별도 권한 정책을 두지 않는다.
      const response = await get(url(memberId, suffix), adminToken).expect(403);
      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });
  });

  describe('본인 경로 아래의 남의 자원은 403 이 아니라 404 다', () => {
    // 단건 ID 가 연속된 정수라, 403 을 주면 그 번호의 자원이 존재한다는 사실이 샌다.
    // 소유권 판정은 가드가 아니라 서비스가 하고, 그 결론이 404 다.
    it('없는 수령 건은 404 다', async () => {
      const response = await get(url(memberId, '/claims/999999'), token).expect(
        404,
      );
      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('없는 인출 건은 404 다', async () => {
      const response = await get(
        url(memberId, '/withdrawals/999999'),
        token,
      ).expect(404);
      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });
  });

  describe('필터·페이지네이션 검증은 그대로 산다', () => {
    // 인가가 앞에 붙었다고 기존 400 이 사라지면 안 된다.
    it('본인 경로에서도 page 범위 밖은 400 이다', async () => {
      const response = await get(
        `${url(memberId, '/claims')}?page=0`,
        token,
      ).expect(400);
      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('본인 경로에서 정상 쿼리는 200 이다', async () => {
      await get(`${url(memberId, '/claims')}?page=1&size=5`, token).expect(200);
    });
  });

  describe('옛 /me 경로는 남지 않는다', () => {
    it.each(REMOVED_PATHS)('%s 는 404 다', async (path) => {
      // 호환 경로를 두지 않기로 했다. 남아 있으면 인가가 없는 입구가 하나 사는 것이다.
      await get(path, token).expect(404);
    });
  });

  /**
   * 🔴 **완료 기준 그 자체** (S15P21A503-480).
   *
   * 위 `TARGETS` 표는 **오늘 존재하는 경로**만 본다. 그래서 *"새 경로를 만들 때 이 표에도
   * 줄을 더하는 것을 잊지 않는다"* 라는 사람의 기억력이 마지막 방어선이었다 — 잊는 것이
   * 정확히 막으려는 사고다.
   *
   * 여기서는 **아무 가드도 붙이지 않은 라우트**(`ProbeDefaultGuardController`)를 얹어,
   * 기억력에 기대지 않고도 막히는지 본다.
   */
  describe('🔴 가드를 붙이지 않은 새 라우트도 기본으로 막힌다', () => {
    const PROBE = '/probe-default-guard/test';

    it('본인 ID 로는 통과한다', async () => {
      await get(url(memberId, PROBE), token).expect(200);
    });

    it('🔴 남의 userId 로 접근하면 403 이다 — 가드를 붙이지 않았는데도', async () => {
      const response = await get(url(otherId, PROBE), token).expect(403);

      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('형식이 틀린 ID 는 403 이 아니라 400 이다 — 가드가 파이프보다 먼저 돈다', async () => {
      const response = await get(url('abc', PROBE), token).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    /**
     * 예외 수단이 실제로 동작해야 기본값이 살아남는다 — 없으면 정당한 라우트가
     * **전역 가드를 지우는 것 말고 방법이 없어진다.**
     */
    it('@AllowOtherUsers() 를 명시한 라우트는 남의 userId 로도 통과한다', async () => {
      await get(url(otherId, '/probe-default-guard/allowed-other'), token) //
        .expect(200);
    });
  });
});
