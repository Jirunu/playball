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
 * 내 포인트 원장 목록 (S15P21A503-205 1단계, Slice 3.1.1).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 1. **전역 `ValidationPipe` 가 `asset`·`q` 를 통과시키는가** — 이 티켓이 그 둘을 받는
 *    이유가 `forbidNonWhitelisted: true` 다. DTO 에 칸이 빠지면 유닛은 통과하는데
 *    **화면에서 필터를 고르는 순간 400 이 나간다.** 파이프는 목 밖에 있다
 * 2. **겹칠 수 없는 필터 조합이 400 이 아니라 빈 목록인가** — `?status=PAID&direction=WITHDRAW`.
 *    목 Prisma 는 `where` 를 실행하지 않아 "빈 목록" 과 "조건이 안 걸림" 이 구분되지 않는다
 * 3. **`q` 가 실제로 좁히는가** — 부분 일치·대소문자 무시는 DB 가 판정한다
 * 4. **금액 검색이 BIGINT 범위를 넘겨도 500 이 아닌가** — 드라이버가 던지는 자리다
 * 5. **남의 줄이 섞이지 않는가** — `where` 가 실행돼야 보인다
 *
 * ## 원장 줄은 Prisma 로 직접 시드한다
 *
 * 충전·인출 접수 API 를 태우지 않는다. 여기서 보려는 것은 **조회 축**이고, 접수 경로는
 * `point-charge.e2e-spec.ts` 와 `withdrawal.e2e-spec.ts` 가 이미 덮는다. 시드로 넣으면
 * `PAID`·`BURNED` 처럼 정상 흐름에서 만들기 번거로운 상태도 한 줄로 세울 수 있다.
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
  loginId: 'e2e-ledger-user',
  nickname: 'e2e원장일반',
  walletAddress: '0x00000000000000000000000000000000000e2e11',
  address: '서울특별시 강남구 테헤란로 212',
  email: 'e2e-ledger-user@example.com',
  phone: '010-0000-0011',
};

const OTHER = {
  loginId: 'e2e-ledger-other',
  nickname: 'e2e원장타인',
  walletAddress: '0x00000000000000000000000000000000000e2e12',
  address: '부산광역시 해운대구 센텀중앙로 90',
  email: 'e2e-ledger-other@example.com',
  phone: '010-0000-0012',
};

const LOGIN_IDS = [MEMBER.loginId, OTHER.loginId];
const CHAIN_ID = 31337;

/** 대문자가 섞인 해시. `q` 가 대소문자를 무시하는지 보려고 일부러 이렇게 둔다. */
const CHARGE_TX =
  '0xAABBCCDD00000000000000000000000000000000000000000000000000000001';
const WITHDRAW_TX =
  '0xeeff112200000000000000000000000000000000000000000000000000000002';

type Item = {
  id: string;
  direction: string;
  status: string;
  amount: string;
  createdAt: string;
  chainId: number | null;
  txHash: string | null;
  failReason: string | null;
};
type Page = {
  items: Item[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
};
type SuccessBody = { success: true; data: Page };
type ErrorBody = { success: false; error: { code: string } };

function asPage(response: request.Response): Page {
  return (response.body as SuccessBody).data;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('내 포인트 원장 목록 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let memberId: bigint;
  let otherId: bigint;
  /**
   * 내 포인트 원장 경로 (S15P21A503-409).
   * 경로에 `userId` 가 들어가서 사용자를 만든 뒤에야 정해진다 — 그래서 상수가 아니다.
   */
  let PATH: string;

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

    memberId = (await createUser(MEMBER)).id;
    otherId = (await createUser(OTHER)).id;
    PATH = `/api/v1/users/${memberId}/point-transactions`;
    await seedLedger();

    token = await issueToken(MEMBER.loginId);
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  async function cleanUp(): Promise<void> {
    // 원장 줄은 FK 로 유저에 매달려 있어 먼저 지운다.
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: { in: LOGIN_IDS } } },
    });
    await prisma.user.deleteMany({
      where: { loginId: { in: LOGIN_IDS } },
    });
  }

  async function createUser(seed: typeof MEMBER): Promise<{ id: bigint }> {
    return prisma.user.create({
      data: { ...seed, passwordHash: await hashPassword(PASSWORD) },
      select: { id: true },
    });
  }

  /**
   * 다섯 줄을 세운다. **`createdAt` 을 손으로 벌려 놓는다** — 같은 트랜잭션에서 만들면
   * 최신순 정렬이 시각으로 갈리지 않아 순서 검증이 우연히 통과한다.
   */
  async function seedLedger(): Promise<void> {
    const at = (minutes: number) => new Date(Date.UTC(2026, 8, 8, 0, minutes));

    await prisma.pointTransaction.createMany({
      data: [
        // 1) 충전 완료 — `q` 의 금액·해시 검색이 둘 다 걸리는 줄
        {
          userId: memberId,
          direction: 'CHARGE',
          amount: 10_000n,
          status: 'COMPLETED',
          paymentId: 'e2e-ledger-pay-1',
          chainId: CHAIN_ID,
          txHash: CHARGE_TX,
          createdAt: at(1),
        },
        // 2) 충전 결제됨 — `PAID` 는 충전에만 있는 값이다
        {
          userId: memberId,
          direction: 'CHARGE',
          amount: 3_000n,
          status: 'PAID',
          paymentId: 'e2e-ledger-pay-2',
          createdAt: at(2),
        },
        // 3) 인출 처리 중 — 해시가 아직 없다. `null` 이 실패가 아니라는 것을 여기서 본다
        {
          userId: memberId,
          direction: 'WITHDRAW',
          amount: 5_000n,
          status: 'REQUESTED',
          createdAt: at(3),
        },
        // 4) 인출 실패 — `failReason` 이 실리는 줄
        {
          userId: memberId,
          direction: 'WITHDRAW',
          amount: 1_000n,
          status: 'FAILED',
          failReason: '체인이 인출 요청을 거절했습니다.',
          chainId: CHAIN_ID,
          txHash: WITHDRAW_TX,
          createdAt: at(4),
        },
        // 5) 남의 줄 — 어떤 조건으로도 나오면 안 된다
        {
          userId: otherId,
          direction: 'CHARGE',
          amount: 10_000n,
          status: 'COMPLETED',
          paymentId: 'e2e-ledger-pay-other',
          createdAt: at(5),
        },
      ],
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

  function list(query = '') {
    return request(app.getHttpServer())
      .get(`${PATH}${query}`)
      .set('Authorization', `Bearer ${token}`);
  }

  // ─────────────────────────────────────────────────────────
  // 인증·소유권
  // ─────────────────────────────────────────────────────────

  it('토큰이 없으면 401 이다', async () => {
    const response = await request(app.getHttpServer()).get(PATH).expect(401);

    expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
  });

  it('남의 줄은 어떤 조건으로도 섞이지 않는다', async () => {
    const page = asPage(await list().expect(200));

    expect(page.totalElements).toBe(4);
    // 남의 줄과 금액·상태가 같은 줄을 일부러 넣어 뒀다. userId 로만 갈린다.
    expect(page.items.filter((item) => item.amount === '10000')).toHaveLength(
      1,
    );
  });

  // ─────────────────────────────────────────────────────────
  // 방향 — 완료 기준 ②
  // ─────────────────────────────────────────────────────────

  it('빠진 축은 전체다 — 충전과 인출이 한 목록에 최신순으로 온다', async () => {
    const page = asPage(await list().expect(200));

    expect(page.items.map((item) => item.direction)).toEqual([
      'WITHDRAW',
      'WITHDRAW',
      'CHARGE',
      'CHARGE',
    ]);
    expect(page.items.map((item) => item.amount)).toEqual([
      '1000',
      '5000',
      '3000',
      '10000',
    ]);
  });

  it('방향으로 좁히면 그 방향만 온다', async () => {
    const page = asPage(await list('?direction=WITHDRAW').expect(200));

    expect(page.totalElements).toBe(2);
    expect(page.items.every((item) => item.direction === 'WITHDRAW')).toBe(
      true,
    );
  });

  it('실패 줄에 사유가 실리고, 안 보낸 줄의 해시는 null 이다', async () => {
    const page = asPage(await list('?direction=WITHDRAW').expect(200));
    const [failed, requested] = page.items;

    expect(failed?.failReason).toBe('체인이 인출 요청을 거절했습니다.');
    expect(failed?.chainId).toBe(CHAIN_ID);
    // null 은 실패가 아니다 — 그 판정은 status 가 한다.
    expect(requested?.status).toBe('REQUESTED');
    expect(requested?.txHash).toBeNull();
    expect(requested?.chainId).toBeNull();
    expect(requested?.failReason).toBeNull();
  });

  // ─────────────────────────────────────────────────────────
  // 상태 × 방향 — 겹칠 수 없는 조합은 빈 목록이다
  // ─────────────────────────────────────────────────────────

  it('상태만으로도 좁힌다', async () => {
    const page = asPage(await list('?status=PAID').expect(200));

    expect(page.totalElements).toBe(1);
    expect(page.items[0]?.direction).toBe('CHARGE');
  });

  // `PAID` 는 충전에만 있다. 400 을 내면 규칙이 둘이 된다 — 필터 축의 교집합이 비는 것은
  // 오류가 아니다.
  it('겹칠 수 없는 조합은 400 이 아니라 빈 목록이다', async () => {
    const page = asPage(
      await list('?status=PAID&direction=WITHDRAW').expect(200),
    );

    expect(page.items).toEqual([]);
    expect(page.totalElements).toBe(0);
    expect(page.totalPages).toBe(0);
  });

  it('집합 밖의 값은 400 이다', async () => {
    const response = await list('?status=FOO').expect(400);

    expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  // ─────────────────────────────────────────────────────────
  // asset — 안 받으면 화면이 깨지는 자리다
  // ─────────────────────────────────────────────────────────

  // DTO 에 칸이 없으면 전역 forbidNonWhitelisted 가 400 을 낸다. 이 테스트가 그 회귀를 막는다.
  it('asset=POINT 는 원장 전체와 같다', async () => {
    const page = asPage(await list('?asset=POINT').expect(200));

    expect(page.totalElements).toBe(4);
  });

  // 마일리지는 이 표에 줄이 없다(ADR-0008). 0건이 오답이 아니라 사실이고, 400 을 주면
  // 화면의 "준비 중" 자리에 오류 카드가 뜬다.
  it('asset=MILEAGE 는 200 + 빈 목록이다', async () => {
    const page = asPage(await list('?asset=MILEAGE').expect(200));

    expect(page.items).toEqual([]);
    expect(page.totalElements).toBe(0);
    expect(page.totalPages).toBe(0);
  });

  it('집합 밖의 asset 은 400 이다', async () => {
    const response = await list('?asset=FOO').expect(400);

    expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  // ─────────────────────────────────────────────────────────
  // q — 금액은 완전 일치, 해시는 부분 일치
  // ─────────────────────────────────────────────────────────

  it('숫자만 넣으면 금액 완전 일치로 좁힌다', async () => {
    const page = asPage(await list('?q=10000').expect(200));

    expect(page.totalElements).toBe(1);
    expect(page.items[0]?.amount).toBe('10000');
  });

  // 프론트의 로컬 검색은 부분 일치였다. 서버는 그 동작을 재현하지 않는다 — BIGINT 컬럼이라
  // 캐스팅이 필요하고, 그 한 조건 때문에 raw SQL 을 들이지 않았다.
  it('금액은 부분 일치가 아니다 — 100 으로 10000 을 찾을 수 없다', async () => {
    const page = asPage(await list('?q=100').expect(200));

    expect(page.items).toEqual([]);
  });

  it('해시는 부분 일치이고 대소문자를 무시한다', async () => {
    const upper = asPage(await list('?q=0xAABB').expect(200));
    const lower = asPage(await list('?q=0xaabb').expect(200));

    expect(upper.totalElements).toBe(1);
    expect(upper.items[0]?.txHash).toBe(CHARGE_TX);
    expect(lower.items).toEqual(upper.items);
  });

  it('검색어를 다른 축과 함께 걸 수 있다', async () => {
    const page = asPage(await list('?q=0x&direction=WITHDRAW').expect(200));

    expect(page.totalElements).toBe(1);
    expect(page.items[0]?.txHash).toBe(WITHDRAW_TX);
  });

  // 자릿수만 보면 통과하는 값이다. 조건을 그대로 넣으면 PostgreSQL BIGINT 범위를 벗어나
  // 드라이버가 던지고 500 이 나간다.
  it('BIGINT 범위를 넘는 검색어는 500 이 아니라 빈 목록이다', async () => {
    const page = asPage(await list('?q=99999999999999999999').expect(200));

    expect(page.items).toEqual([]);
    expect(page.totalElements).toBe(0);
  });

  // ─────────────────────────────────────────────────────────
  // 페이지 경계
  // ─────────────────────────────────────────────────────────

  it('페이지를 나눠 준다', async () => {
    const first = asPage(await list('?page=1&size=3').expect(200));
    const second = asPage(await list('?page=2&size=3').expect(200));

    expect(first.items).toHaveLength(3);
    expect(second.items).toHaveLength(1);
    expect(first.totalElements).toBe(4);
    expect(first.totalPages).toBe(2);
  });

  // 1 로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비게 되고, 쪽 버튼을 감출 근거가
  // 사라진다.
  it('0건이면 totalPages 도 0 이다', async () => {
    const page = asPage(await list('?status=BURNED').expect(200));

    expect(page.totalElements).toBe(0);
    expect(page.totalPages).toBe(0);
  });

  it.each([
    ['?size=101', 'size 상한'],
    ['?page=0', 'page 하한'],
  ])('%s 는 400 이다 (%s)', async (query) => {
    const response = await list(query).expect(400);

    expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });
});
