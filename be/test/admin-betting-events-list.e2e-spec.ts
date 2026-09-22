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
 * 관리자 이벤트 목록 조회 (S15P21A503-285, Slice 1.1.3).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `betting-events.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 못 보는 것이 넷이다.
 *
 * 1. **전역 인증 가드와 `AdminGuard` 가 실제로 막는가** — 관리자 API 라 열려 있으면 사고다
 * 2. **`ValidationPipe` 가 쿼리를 실제로 거르는가** — `size` 상한과, 정의되지 않은
 *    파라미터를 보냈을 때 400 인지(`forbidNonWhitelisted`)
 * 3. **응답이 봉투에 담겨 프론트가 아는 모양으로 나가는가** — 인터셉터는 목 밖에 있다.
 *    `parseBettingEvent` 가 검사하는 타입과 하나라도 다르면 화면이 통째로 안 뜨는데,
 *    서버는 200 을 냈으므로 서버 로그에는 아무것도 안 남는다
 * 4. **파생 판정이 실제 컬럼 위에서 도는가** — 목은 `where` 를 해석하지 않는다
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const PATH = '/api/v1/admin/betting-events';

/** `.env.test` 의 값. 화면 마감 = `closesAt` − 이 값(초). */
const CLOSE_MARGIN_SECONDS = 15;

const ADMIN = {
  loginId: 'e2e-list-event-admin',
  nickname: 'e2e목록관리자',
  walletAddress: '0x00000000000000000000000000000000000e2e85',
  role: 'ADMIN',
};

const MEMBER = {
  loginId: 'e2e-list-event-user',
  nickname: 'e2e목록일반',
  walletAddress: '0x00000000000000000000000000000000000e2e84',
  role: 'USER',
};

type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = { success: false; error: { code: string; requestId: string } };

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

type PageData = {
  items: Record<string, unknown>[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
};

function asPage(response: request.Response): PageData {
  return asSuccess(response).data as unknown as PageData;
}

describe('관리자 이벤트 목록 조회 (e2e)', () => {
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
    await clearEvents();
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
        phone: '010-0000-0285',
      },
      select: { id: true },
    });
  }

  /**
   * FK 순서대로 지운다.
   *
   * 확정·취소 요청은 FK 가 없어(S15P21A503-325) 이벤트를 지워도 남는다. `chainEventId` 가
   * UNIQUE 라 남겨 두면 다음 테스트의 seed 가 P2002 로 터진다.
   */
  async function clearEvents(): Promise<void> {
    await prisma.bettingOption.deleteMany({});
    await prisma.bettingEvent.deleteMany({});
    await prisma.eventFinalizationRequest.deleteMany({});
  }

  async function cleanUp(): Promise<void> {
    await clearEvents();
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

  /**
   * 인덱서를 거치지 않고 프로젝션 행을 직접 만든다.
   *
   * 이 스펙이 보려는 것은 **읽는 쪽**이라 어떻게 들어왔는지는 상관이 없다. 인덱서를 태우면
   * 체인 로그까지 짜야 해서 확인하려는 것과 무관한 부품이 늘어난다.
   */
  async function seedEvent(overrides: {
    key: string;
    status: string;
    closesAt: Date;
    /** 경기 시작. 기본은 실제 관계와 같은 `closesAt + 30분`(= 아직 시작 전)이다. */
    startsAt?: Date;
    createdAt?: Date;
  }): Promise<void> {
    const projection = {
      chainId: 31337,
      txHash: `0x${overrides.key.padStart(64, '0')}`,
      logIndex: 0,
      blockNumber: 1n,
    };

    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: `e2e-285-${overrides.key}`,
        category: 'KBO',
        title: `9/5 두산 vs LG (${overrides.key})`,
        description: null,
        startsAt:
          overrides.startsAt ??
          new Date(overrides.closesAt.getTime() + 1_800_000),
        metadataHash: `0x${overrides.key.padStart(64, 'f')}`,
        minBet: 1000n,
        maxBet: 100000n,
        closesAt: overrides.closesAt,
        status: overrides.status,
        createdBy: adminId,
        ...(overrides.createdAt ? { createdAt: overrides.createdAt } : {}),
        ...projection,
      },
      select: { id: true },
    });

    await prisma.bettingOption.createMany({
      data: [
        {
          eventId: event.id,
          optionIndex: 0,
          label: '두산 베어스',
          ...projection,
        },
        {
          eventId: event.id,
          optionIndex: 1,
          label: 'LG 트윈스',
          ...projection,
        },
      ],
    });
  }

  /** 지금부터 초 단위로 떨어진 시각. 고정 시각을 쓰면 시간이 지나 과거가 된다. */
  function secondsFromNow(seconds: number): Date {
    return new Date(Date.now() + seconds * 1000);
  }

  function get(token: string | undefined, query = '') {
    const call = request(app.getHttpServer()).get(`${PATH}${query}`);
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  describe('관리자만 부를 수 있다', () => {
    it('토큰이 없으면 401 이다', async () => {
      const response = await get(undefined).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    // 인증은 통과하는데 인가에서 막히는 경로다. 이 줄이 없으면 일반 회원이 관리자 목록을 본다.
    it('일반 회원이면 403 FORBIDDEN 이다', async () => {
      const response = await get(memberToken).expect(403);

      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });
  });

  describe('조회에 성공하면', () => {
    it('봉투 안에 페이지 정보가 함께 온다', async () => {
      const response = await get(adminToken).expect(200);

      expect(asSuccess(response).success).toBe(true);
      expect(asPage(response)).toEqual({
        items: [],
        page: 1,
        size: 20,
        totalElements: 0,
        // 0건이면 0이다. 1이면 화면이 "1페이지 중 1페이지" 라면서 목록은 비어 있게 된다.
        totalPages: 0,
        // 빈 페이지에도 조회 기준 블록은 온다. null 은 "못 물어봤다" 라는 다른 뜻이다.
        oddsBlockNumber: '0',
      });
    });

    // 프론트 parseBettingEvent 와 같은 조건이다. 하나라도 어긋나면 목록 전체가 안 뜬다.
    it('프론트 파서가 요구하는 타입 그대로 내려준다', async () => {
      await seedEvent({
        key: '1',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const response = await get(adminToken).expect(200);
      const item = asPage(response).items[0] ?? {};

      expect(typeof item.id).toBe('string');
      expect(typeof item.title).toBe('string');
      expect(item.description).toBeNull();
      expect(typeof item.category).toBe('string');
      expect(typeof item.status).toBe('string');
      expect(typeof item.startsAt).toBe('string');
      expect(typeof item.closesAt).toBe('string');
      expect(typeof item.displayClosesAt).toBe('string');
      expect(typeof item.minBet).toBe('string');
      expect(typeof item.maxBet).toBe('string');
      expect(typeof item.createdAt).toBe('string');
      // 카드 표시용 칸 둘 (S15P21A503-553). 베팅도 연결된 경기도 없는 이벤트다.
      expect(item.participantCount).toBe(0);
      expect(item.game).toBeNull();
      // 선택지 번호와 지분만 number 다. 문자열로 바꾸면 파서가 던진다.
      // 목 체인에는 온체인 풀이 없어 배당률은 센티널이 온다.
      expect(item.options).toEqual([
        {
          optionIndex: 0,
          label: '두산 베어스',
          oddsBp: '0',
          pool: '0',
          poolShareBp: 0,
        },
        {
          optionIndex: 1,
          label: 'LG 트윈스',
          oddsBp: '0',
          pool: '0',
          poolShareBp: 0,
        },
      ]);
    });

    it('displayClosesAt 이 closesAt 보다 여유 상수만큼 앞선다', async () => {
      await seedEvent({
        key: '2',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const response = await get(adminToken).expect(200);
      const item = asPage(response).items[0] ?? {};

      const gap =
        new Date(item.closesAt as string).getTime() -
        new Date(item.displayClosesAt as string).getTime();
      expect(gap).toBe(CLOSE_MARGIN_SECONDS * 1000);
    });

    it('최신순으로 돌려준다', async () => {
      await seedEvent({
        key: '3',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
        createdAt: new Date('2026-09-01T00:00:00.000Z'),
      });
      await seedEvent({
        key: '4',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
        createdAt: new Date('2026-09-02T00:00:00.000Z'),
      });

      const response = await get(adminToken).expect(200);
      const titles = asPage(response).items.map((item) => item.title);

      expect(titles).toEqual(['9/5 두산 vs LG (4)', '9/5 두산 vs LG (3)']);
    });
  });

  /**
   * 마감 잡(`closeExpiredEvents`)이 폴링 주기만큼 늦게 도는 구간을 목록이 메운다.
   * 스케줄러는 `NODE_ENV=test` 에서 뜨지 않으므로, 여기 남아 있는 `OPEN` 행은
   * **잡이 아직 안 닫은 상태 그대로**다 — 파생 판정만이 이것을 `CLOSED` 로 만든다.
   *
   * ## 공개 목록과 기준이 다르다 (S15P21A503-789)
   *
   * 관리자 목록은 **온체인 마감(`closesAt`)** 으로 판정한다. 공개 목록이 쓰는 화면 마감
   * (`closesAt − CLOSE_MARGIN_SECONDS`)으로 판정하면 마감 직전 구간에서 `CLOSED` 라고
   * 내주는데 결과 확정은 409 로 거절된다. 공개 목록 쪽 판정은
   * `betting-events-list.e2e-spec.ts` 가 그대로 지킨다.
   */
  describe('상태를 온체인 마감으로 판정한다', () => {
    it('화면 마감이 지나도 온체인 마감 전이면 OPEN 이다', async () => {
      await seedEvent({
        key: '5',
        status: 'OPEN',
        // 화면 마감은 지났고 온체인 마감은 아직이다 — 이 티켓이 뒤집은 구간.
        closesAt: secondsFromNow(CLOSE_MARGIN_SECONDS - 5),
      });

      const response = await get(adminToken).expect(200);

      expect(asPage(response).items[0]?.status).toBe('OPEN');
    });

    it('온체인 마감이 지난 OPEN 은 CLOSED 로 나온다', async () => {
      await seedEvent({
        key: '5b',
        status: 'OPEN',
        closesAt: secondsFromNow(-5),
      });

      const response = await get(adminToken).expect(200);

      expect(asPage(response).items[0]?.status).toBe('CLOSED');
    });

    it('마감 한참 전이면 OPEN 그대로다', async () => {
      await seedEvent({
        key: '6',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const response = await get(adminToken).expect(200);

      expect(asPage(response).items[0]?.status).toBe('OPEN');
    });

    // 체인 로그가 정한 결론이라 시각으로 뒤집지 않는다.
    it('마감이 지나도 SETTLED 는 그대로다', async () => {
      await seedEvent({
        key: '7',
        status: 'SETTLED',
        closesAt: new Date('2020-01-01T00:00:00.000Z'),
      });

      const response = await get(adminToken).expect(200);

      expect(asPage(response).items[0]?.status).toBe('SETTLED');
    });
  });

  /** 필터가 표시와 다른 기준을 쓰면 `?status=OPEN` 결과에 `CLOSED` 항목이 섞인다. */
  describe('필터도 온체인 마감 기준이다', () => {
    beforeEach(async () => {
      await seedEvent({
        key: '8',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      // 화면 마감만 지난 행. 관리자에게는 아직 OPEN 이다.
      await seedEvent({
        key: '9',
        status: 'OPEN',
        closesAt: secondsFromNow(CLOSE_MARGIN_SECONDS - 5),
      });
      // 온체인 마감까지 지난 행. 이것만 CLOSED 다.
      await seedEvent({
        key: '10',
        status: 'OPEN',
        closesAt: secondsFromNow(-5),
      });
    });

    it('status=OPEN 은 화면 마감만 지난 행을 포함한다', async () => {
      const response = await get(adminToken, '?status=OPEN').expect(200);
      const page = asPage(response);

      expect(page.totalElements).toBe(2);
      expect(page.items.map((item) => item.title).sort()).toEqual([
        '9/5 두산 vs LG (8)',
        '9/5 두산 vs LG (9)',
      ]);
    });

    it('status=CLOSED 는 온체인 마감이 지난 행만 센다', async () => {
      const response = await get(adminToken, '?status=CLOSED').expect(200);
      const page = asPage(response);

      expect(page.totalElements).toBe(1);
      expect(page.items[0]?.title).toBe('9/5 두산 vs LG (10)');
      expect(page.items[0]?.status).toBe('CLOSED');
    });

    it('생략하면 전 상태를 돌려준다', async () => {
      const response = await get(adminToken).expect(200);

      expect(asPage(response).totalElements).toBe(3);
    });
  });

  describe('쿼리가 규칙을 벗어나면 400 이다', () => {
    it.each([
      ['?page=0', 'page 는 1부터다'],
      ['?page=-1', '음수'],
      ['?size=0', 'size 는 1 이상'],
      ['?size=101', '상한 100 초과'],
      ['?size=abc', '정수가 아님'],
      ['?status=SCHEDULED', '상태 4종에 없는 값'],
      // forbidNonWhitelisted. 이름을 잘못 안 클라이언트가 조용히 기본값으로 돌지 않게 한다.
      ['?pageSize=20', '정의되지 않은 파라미터'],
    ])('%s — %s', async (query) => {
      const response = await get(adminToken, query).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  /**
   * 체인 반영을 기다리는 확정·취소 요청 (S15P21A503-325).
   *
   * 관리자가 화면을 새로고침해도 자기가 요청을 보냈다는 사실이 남아 있어야 한다.
   */
  describe('반영 대기 중인 확정·취소 요청', () => {
    const TX_HASH = `0x${'a'.repeat(64)}`;

    /** 인덱서를 거치지 않고 요청 행을 직접 만든다. 결합 키는 `chainEventId` 다. */
    async function seedRequest(key: string, kind: 'SETTLE' | 'CANCEL') {
      await prisma.eventFinalizationRequest.create({
        data: {
          chainEventId: `e2e-285-${key}`,
          kind,
          winningOptionIndex: kind === 'SETTLE' ? 1 : null,
          chainId: 31337,
          txHash: TX_HASH,
          nonce: 7,
        },
      });
    }

    it('요청이 있으면 항목에 실려 온다 — nonce 는 문자열이다', async () => {
      await seedEvent({
        key: '1',
        status: 'OPEN',
        closesAt: secondsFromNow(-60),
      });
      await seedRequest('1', 'SETTLE');

      const response = await get(adminToken).expect(200);

      const pending = asPage(response).items[0]?.pendingFinalization as {
        requestedAt: unknown;
      };

      expect(pending).toMatchObject({
        kind: 'SETTLE',
        winningOptionIndex: 1,
        chainId: 31337,
        txHash: TX_HASH,
        // 접수증과 같은 규칙으로 문자열이다.
        nonce: '7',
      });
      expect(typeof pending.requestedAt).toBe('string');
    });

    // 완료 기준: "인덱서가 반영하면 그 표시가 사라진다".
    it.each(['SETTLED', 'CANCELLED'])(
      '%s 로 반영되면 행이 남아 있어도 null 이 된다',
      async (status) => {
        await seedEvent({ key: '2', status, closesAt: secondsFromNow(-60) });
        await seedRequest('2', 'SETTLE');

        const response = await get(adminToken).expect(200);

        expect(asPage(response).items[0]?.pendingFinalization).toBeNull();
      },
    );

    it('요청이 없으면 null 이다 — 필드를 생략하지 않는다', async () => {
      await seedEvent({
        key: '3',
        status: 'OPEN',
        closesAt: secondsFromNow(-60),
      });

      const response = await get(adminToken).expect(200);

      expect(asPage(response).items[0]).toHaveProperty(
        'pendingFinalization',
        null,
      );
    });

    // 취소는 마감 전에도 가능하다. 체인에 박히지도 않은 관리자의 의도가 공개 목록에 실리면
    // 확정되지 않은 사실로 일반 사용자의 판단이 바뀐다.
    it('공개 목록에는 그 칸이 아예 없다', async () => {
      await seedEvent({
        key: '4',
        status: 'OPEN',
        closesAt: secondsFromNow(-60),
      });
      await seedRequest('4', 'CANCEL');

      const response = await request(app.getHttpServer())
        .get('/api/v1/betting-events')
        .expect(200);

      expect(asPage(response).items[0]).not.toHaveProperty(
        'pendingFinalization',
      );
    });
  });

  /**
   * 「결과 확정」 버튼이 여는 판정 (S15P21A503-806).
   *
   * 화면이 `status` 로 이 판정을 하면 **여유 구간 동안 버튼이 떠 있고 누르면 409
   * `EVENT_NOT_CLOSED`** 가 된다. 릴레이어 마감 잡이 화면 마감에 저장값을 먼저 `CLOSED` 로
   * 바꾸기 때문이다 — 목으로는 이 조합을 만들 수 있지만 **응답 계약으로 못 박는 것은
   * 여기서만 된다.**
   */
  describe('결산 가능 여부를 온체인 마감으로만 답한다', () => {
    it('릴레이어가 미리 닫은 여유 구간은 CLOSED 이면서 settleable 이 false 다', async () => {
      await seedEvent({
        key: '9',
        // 릴레이어가 화면 마감에 저장값을 바꿔 둔 상태를 그대로 만든다.
        status: 'CLOSED',
        closesAt: secondsFromNow(CLOSE_MARGIN_SECONDS - 5),
      });

      const response = await get(adminToken).expect(200);
      const item = asPage(response).items[0] ?? {};

      // 🔴 이 두 줄이 같은 항목에 있는 것이 정상이다 — "베팅은 닫혔고 확정은 아직".
      expect(item.status).toBe('CLOSED');
      expect(item.settleable).toBe(false);
    });

    it('온체인 마감과 경기 시작이 지나면 true 가 된다', async () => {
      await seedEvent({
        key: '9b',
        status: 'CLOSED',
        closesAt: secondsFromNow(-5),
        startsAt: secondsFromNow(-1),
      });

      const response = await get(adminToken).expect(200);

      expect(asPage(response).items[0]?.settleable).toBe(true);
    });

    // 🔴 확정 가드가 경기 시작까지 본다 (S15P21A503-781). 이 구간에 버튼이 뜨면 누르는
    // 순간 409 EVENT_NOT_STARTED 다 — 45초가 아니라 30분짜리 어긋남이 된다.
    it('마감은 지났어도 경기 시작 전이면 false 다', async () => {
      await seedEvent({
        key: '9e',
        status: 'CLOSED',
        closesAt: secondsFromNow(-5),
        startsAt: secondsFromNow(1800),
      });

      const response = await get(adminToken).expect(200);

      expect(asPage(response).items[0]?.settleable).toBe(false);
    });

    it('마감이 지났어도 SETTLED 는 false 다', async () => {
      await seedEvent({
        key: '9c',
        status: 'SETTLED',
        closesAt: secondsFromNow(-3600),
      });

      const response = await get(adminToken).expect(200);

      expect(asPage(response).items[0]?.settleable).toBe(false);
    });

    // 공개 목록이 여는 다음 동작은 베팅이지 확정이 아니다.
    it('공개 목록에는 그 칸이 아예 없다', async () => {
      await seedEvent({
        key: '9d',
        status: 'OPEN',
        closesAt: secondsFromNow(-60),
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/betting-events')
        .expect(200);

      expect(asPage(response).items[0]).not.toHaveProperty('settleable');
    });
  });
});
