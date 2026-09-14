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
 * 응모 이벤트 목록·상세 조회 (Slice 2.1.1 · 2.2.1).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `raffle-events.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 못 보는 것이 넷이다.
 *
 * 1. **선택적 인증이 실제로 도는가** — 비로그인 통과 / 유효 토큰 주입 / 잘못된 토큰 401.
 *    전역 가드를 건드린 변경이라 실물 확인이 필요하다
 * 2. **집계가 진짜 합계인가** — 목은 groupBy 결과를 지어낸다. 복수 투입한 사용자의 합이
 *    맞는지는 실 DB 라야 보인다
 * 3. **응답이 봉투에 담겨 나가는가** — 인터셉터는 목 밖에 있다
 * 4. **`ValidationPipe` 가 쿼리·경로 파라미터를 거르는가**
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const PASSWORD = 'password1234!';
const PATH = '/api/v1/raffle-events';

const ADMIN = {
  loginId: 'e2e-raffle-list-admin',
  nickname: 'e2e응모조회관리자',
  walletAddress: '0x00000000000000000000000000000000000e2e91',
  role: 'ADMIN',
};

const MEMBER = {
  loginId: 'e2e-raffle-list-user',
  nickname: 'e2e응모조회일반',
  walletAddress: '0x00000000000000000000000000000000000e2e92',
  role: 'USER',
};

const OPEN_TITLE = 'e2e 진행 중 응모';
const STALE_TITLE = 'e2e 마감 지난 응모';
/** id 가 BIGINT 상한 그 자체인 이벤트. 경계가 **통과**하는지 보려면 실재해야 한다. */
const BOUNDARY_TITLE = 'e2e 응모 경계 id';
/** `BIGINT` 최댓값. 이 값 자체는 컬럼에 들어간다. */
const MAX_BIGINT_ID = 9223372036854775807n;
const TITLES = [OPEN_TITLE, STALE_TITLE, BOUNDARY_TITLE];

function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 3_600_000);
}

type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = { success: false; error: { code: string; requestId: string } };

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

type Item = Record<string, unknown>;

function itemsOf(response: request.Response): Item[] {
  return asSuccess(response).data.items as Item[];
}

function findByTitle(items: Item[], title: string): Item {
  const found = items.find((item) => item.title === title);
  if (found === undefined) throw new Error(`${title} 이 목록에 없다`);
  return found;
}

describe('응모 이벤트 목록·상세 조회 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let memberToken: string;
  let adminId: bigint;
  let memberId: bigint;
  let openEventId: bigint;
  let staleEventId: bigint;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    await cleanUp();

    adminId = (await seedUser(ADMIN)).id;
    memberId = (await seedUser(MEMBER)).id;
    memberToken = await issueToken(MEMBER.loginId);

    await seedEvents();
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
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
        phone: '010-0000-0201',
        mileageBalance: 1200n,
      },
      select: { id: true },
    });
  }

  /**
   * 두 이벤트를 만든다.
   *
   * **마감이 지난 `OPEN` 행이 이 스펙의 핵심 표본이다.** 시드에는 그런 행이 없고, 마감 잡을
   * 두지 않기로 해서 저장값은 영영 `OPEN` 으로 남는다 — 파생 `CLOSED` 는 여기서만 확인된다.
   */
  async function seedEvents(): Promise<void> {
    const open = await prisma.raffleEvent.create({
      data: {
        title: OPEN_TITLE,
        opensAt: hoursFromNow(-1),
        closesAt: hoursFromNow(24),
        entryPrice: 100n,
        status: 'OPEN',
        createdBy: adminId,
        prizes: { create: { rank: 1, name: 'e2e 굿즈', quantity: 3 } },
      },
    });
    openEventId = open.id;

    const stale = await prisma.raffleEvent.create({
      data: {
        title: STALE_TITLE,
        opensAt: hoursFromNow(-48),
        closesAt: hoursFromNow(-24),
        entryPrice: 200n,
        status: 'OPEN',
        createdBy: adminId,
        prizes: { create: { rank: 1, name: 'e2e 시즌권', quantity: 1 } },
      },
    });
    staleEventId = stale.id;

    // id 를 직접 지정한다. 시퀀스는 이 값 근처까지 오지 않으므로 충돌하지 않는다.
    await prisma.raffleEvent.create({
      data: {
        id: MAX_BIGINT_ID,
        title: BOUNDARY_TITLE,
        opensAt: hoursFromNow(-1),
        closesAt: hoursFromNow(24),
        entryPrice: 100n,
        status: 'OPEN',
        createdBy: adminId,
        prizes: { create: { rank: 1, name: 'e2e 경계 상품', quantity: 1 } },
      },
    });

    // 같은 사람이 두 줄 넣는다. 합계(2+3=5)와 줄 수(2)가 달라야 집계가 검증된다.
    await prisma.raffleEntry.createMany({
      data: [
        {
          requestId: 'e2e-raffle-list-1',
          raffleEventId: open.id,
          userId: memberId,
          quantity: 2,
        },
        {
          requestId: 'e2e-raffle-list-2',
          raffleEventId: open.id,
          userId: memberId,
          quantity: 3,
        },
        {
          requestId: 'e2e-raffle-list-3',
          raffleEventId: open.id,
          userId: adminId,
          quantity: 4,
        },
      ],
    });
  }

  async function cleanUp(): Promise<void> {
    await prisma.raffleEntry.deleteMany({
      where: { requestId: { startsWith: 'e2e-raffle-list-' } },
    });
    await prisma.rafflePrize.deleteMany({
      where: { raffleEvent: { title: { in: TITLES } } },
    });
    await prisma.raffleEvent.deleteMany({ where: { title: { in: TITLES } } });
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

  function get(path: string, token?: string) {
    const call = request(app.getHttpServer()).get(path);
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  describe('선택적 인증', () => {
    it('비로그인도 목록을 볼 수 있다', async () => {
      const response = await get(`${PATH}?size=100`).expect(200);

      expect(itemsOf(response).length).toBeGreaterThan(0);
    });

    it('비로그인이면 개인 필드가 null 이다', async () => {
      const response = await get(`${PATH}?size=100`).expect(200);
      const item = findByTitle(itemsOf(response), OPEN_TITLE);

      // 0 이 아니라 null 이다 — 0 은 "로그인했고 안 넣음" 이라는 다른 뜻이다.
      expect(item.myEntries).toBeNull();
      expect(asSuccess(response).data.myMileageBalance).toBeNull();
    });

    it('로그인하면 개인 필드가 채워진다', async () => {
      const response = await get(`${PATH}?size=100`, memberToken).expect(200);
      const item = findByTitle(itemsOf(response), OPEN_TITLE);

      expect(item.myEntries).toBe(5);
      expect(asSuccess(response).data.myMileageBalance).toBe('1200');
    });

    /**
     * **이 검사가 이 파일에서 가장 중요하다.**
     *
     * 잘못된 토큰을 익명으로 떨어뜨리면 세션이 끊긴 사용자가 개인 필드만 빈 화면을 보고
     * "내 응모 기록이 사라졌다" 로 읽는다. 401 이어야 원인이 드러난다.
     */
    it('토큰이 위조됐으면 익명이 아니라 401 이다', async () => {
      // 헤더에 실을 값이라 ASCII 여야 한다 — 한글을 넣으면 요청을 만들다 터진다.
      const response = await get(PATH, 'forged.jwt.value').expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });
  });

  describe('상태를 조회 시점에 판정한다', () => {
    it('마감이 지난 OPEN 행은 CLOSED 로 나온다', async () => {
      const response = await get(`${PATH}?size=100`).expect(200);

      expect(findByTitle(itemsOf(response), STALE_TITLE).status).toBe('CLOSED');
      // 저장값은 그대로 OPEN 이다. 마감 잡이 없어 DB 는 바뀌지 않는다.
      const stored = await prisma.raffleEvent.findUnique({
        where: { id: staleEventId },
        select: { status: true },
      });
      expect(stored?.status).toBe('OPEN');
    });

    it('status=OPEN 은 마감이 지난 것을 빼고 준다', async () => {
      const response = await get(`${PATH}?size=100&status=OPEN`).expect(200);
      const titles = itemsOf(response).map((item) => item.title);

      expect(titles).toContain(OPEN_TITLE);
      expect(titles).not.toContain(STALE_TITLE);
    });

    it('status=CLOSED 는 마감이 지난 OPEN 행을 준다', async () => {
      const response = await get(`${PATH}?size=100&status=CLOSED`).expect(200);
      const titles = itemsOf(response).map((item) => item.title);

      expect(titles).toContain(STALE_TITLE);
      expect(titles).not.toContain(OPEN_TITLE);
    });
  });

  describe('집계는 줄 수가 아니라 quantity 의 합이다', () => {
    it('총 엔트리는 모든 사용자의 합이다', async () => {
      const response = await get(`${PATH}?size=100`).expect(200);

      // 회원 2+3, 관리자 4 = 9. 줄 수를 셌다면 3 이 나온다.
      expect(findByTitle(itemsOf(response), OPEN_TITLE).totalEntries).toBe(9);
    });

    it('엔트리가 없는 이벤트는 0 이다', async () => {
      const response = await get(`${PATH}?size=100`, memberToken).expect(200);
      const item = findByTitle(itemsOf(response), STALE_TITLE);

      expect(item.totalEntries).toBe(0);
      // 로그인했고 안 넣었으므로 null 이 아니라 0 이다.
      expect(item.myEntries).toBe(0);
    });
  });

  describe('상세 조회', () => {
    it('목록 항목과 같은 모양을 돌려준다', async () => {
      const response = await get(
        `${PATH}/${openEventId.toString()}`,
        memberToken,
      ).expect(200);
      const data = asSuccess(response).data;

      expect(data).toMatchObject({
        id: openEventId.toString(),
        title: OPEN_TITLE,
        status: 'OPEN',
        entryPrice: '100',
        totalEntries: 9,
        myEntries: 5,
      });
      expect(data.prize).toMatchObject({ rank: 1, quantity: 3 });
    });

    it('없는 이벤트는 404 다', async () => {
      const response = await get(`${PATH}/99999999`).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('id 가 정수 문자열이 아니면 400 이다', async () => {
      // BigInt('abc') 가 서비스까지 흘러가면 500 이 된다. 파라미터 DTO 가 여기서 막는다.
      await get(`${PATH}/abc`).expect(400);
      await get(`${PATH}/0`).expect(400);
      await get(`${PATH}/007`).expect(400);
    });

    /**
     * 🔴 형식 검사만으로는 못 막는 값 (S15P21A503-469, 감사 RAF-01).
     *
     * 위 테스트가 막는 것은 *"정수 문자열이 아닌 것"* 이다. `9223372036854775808` 은
     * **정수 문자열이 맞아서 통과하고** `BigInt` 변환도 성공하는데, `BIGINT` 컬럼 범위를
     * 넘어 조회에서 드라이버가 던졌다 — **400 도 404 도 아닌 500** 이었다.
     *
     * **자릿수 검사로는 대체할 수 없다.** 이 값은 19자리이고 유효한 id 도 19자리일 수 있다.
     */
    it('🔴 id 가 BIGINT 를 넘으면 500 이 아니라 404 다', async () => {
      const response = await get(`${PATH}/9223372036854775808`).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    /**
     * 🔴 **경계 id 의 이벤트를 실제로 만들어 두고 200 을 받는다.**
     *
     * 처음에는 *"상한 id 도 404 다"* 로 썼는데 **그 단정은 경계를 검증하지 못한다** —
     * 없는 id 도 404 라서, 가드를 `>` 에서 `>=` 로 바꿔도 답이 똑같다(변이로 실측:
     * 0건 실패). 경계가 **통과한다**는 것을 보려면 통과했을 때만 나오는 결과,
     * 즉 그 이벤트의 200 응답을 받아야 한다.
     */
    it('🔴 BIGINT 상한 그 자체는 통과한다 — 경계는 포함이다', async () => {
      const response = await get(`${PATH}/${MAX_BIGINT_ID.toString()}`).expect(
        200,
      );

      expect(asSuccess(response).data).toMatchObject({
        id: MAX_BIGINT_ID.toString(),
        title: BOUNDARY_TITLE,
      });
    });
  });

  describe('쿼리 검증', () => {
    it('page 나 size 가 규칙을 벗어나면 400 이다', async () => {
      await get(`${PATH}?page=0`).expect(400);
      await get(`${PATH}?size=101`).expect(400);
      await get(`${PATH}?status=없는상태`).expect(400);
    });

    // forbidNonWhitelisted 다 — 오타를 조용히 삼키지 않는다.
    it('정의되지 않은 파라미터를 보내면 400 이다', async () => {
      await get(`${PATH}?sort=oldest`).expect(400);
    });

    it('기본 페이지 정보를 돌려준다', async () => {
      const response = await get(PATH).expect(200);
      const data = asSuccess(response).data;

      expect(data.page).toBe(1);
      expect(data.size).toBe(20);
      expect(typeof data.totalElements).toBe('number');
    });
  });
});
