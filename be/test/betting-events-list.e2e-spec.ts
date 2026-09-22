import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { CHAIN_PORT } from '../src/clients/chain/chain.port';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';

/**
 * 공개 이벤트 목록 조회 (S15P21A503-179, Slice 1.2.1 · 1.2.2).
 *
 * ## 이 스펙만 볼 수 있는 것 — "문"
 *
 * 목록 자체의 동작(상태 파생 · 필터 · 페이지 계산)은 S15P21A503-285 가 이미 덮었다
 * (`betting-events.service.spec.ts` 16개 + `admin-betting-events-list.e2e-spec.ts` 19개).
 * **같은 서비스 메서드라 여기서 다시 확인하지 않는다.**
 *
 * 이 티켓이 새로 만든 것은 `@Public()` 이 걸린 컨트롤러 하나이고, 확인할 것은 셋이다.
 *
 * 1. **비로그인이 실제로 통과하는가** — 전역 가드가 `@OptionalAuth()` 를 읽지 않으면
 *    비로그인 사용자는 401 을 받는다. 유닛으로는 가드가 목 밖이라 안 보인다
 * 2. **깨진 토큰이 401 인가** — S15P21A503-554 가 `@Public()` 을 걷어내면서 뒤집힌 동작이다.
 *    개인 필드(`myBetPlaced`)를 실으려면 토큰을 봐야 하고, 본 이상 만료·위조를 익명으로
 *    떨어뜨릴 수 없다
 * 3. **개인 칸이 조회자별로 갈리는가** — 목은 Prisma 를 지어내므로 실 DB 라야 보인다
 * 4. **응답이 관리자 목록과 같은가** — 두 경로가 같은 메서드를 부르는 것이 지금 설계다.
 *    나중에 누가 한쪽만 고치면 조용히 갈라지고, 그때 이 스펙이 깨진다
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const PATH = '/api/v1/betting-events';
const ADMIN_PATH = '/api/v1/admin/betting-events';

/** `.env.test` 의 값. 화면 마감 = `closesAt` − 이 값(초). */
const CLOSE_MARGIN_SECONDS = 15;

const ADMIN = {
  loginId: 'e2e-public-list-admin',
  nickname: 'e2e공개목록관리자',
  walletAddress: '0x00000000000000000000000000000000000e2e79',
  role: 'ADMIN',
};

const MEMBER = {
  loginId: 'e2e-public-list-user',
  nickname: 'e2e공개목록일반',
  walletAddress: '0x00000000000000000000000000000000000e2e78',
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
  oddsBlockNumber: string | null;
};

function asPage(response: request.Response): PageData {
  return asSuccess(response).data as unknown as PageData;
}

describe('공개 이벤트 목록 조회 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let chain: MockChainAdapter;
  let adminToken: string;
  let memberToken: string;
  let adminId: bigint;
  let memberId: bigint;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    // main.ts 와 같은 함수로 설정한다. 손으로 복제하면 운영과 다른 앱을 검사하게 된다.
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    // `.env.test` 이 CHAIN_ADAPTER=mock 이라 목이 온다. 배당은 심어야 나온다.
    chain = app.get<MockChainAdapter>(CHAIN_PORT);
    await cleanUp();

    const admin = await seedUser(ADMIN);
    adminId = admin.id;
    memberId = (await seedUser(MEMBER)).id;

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
        phone: '010-0000-0179',
      },
      select: { id: true },
    });
  }

  /** FK 순서대로 지운다. */
  async function clearEvents(): Promise<void> {
    await prisma.bet.deleteMany({});
    await prisma.bettingOption.deleteMany({});
    // 댓글이 이벤트를 Restrict 로 잡는다 — 이벤트보다 먼저 끊지 않으면 아래 deleteMany 가
    // FK 위반으로 죽고, 댓글을 심지 않은 뒤 스펙들까지 같이 넘어간다 (S15P21A503-809).
    await prisma.eventComment.deleteMany({});
    // 경기가 이벤트를 가리키므로 이벤트보다 먼저 끊는다 (S15P21A503-553).
    await prisma.kboGame.deleteMany({});
    await prisma.bettingEvent.deleteMany({});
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

  /** 인덱서를 거치지 않고 프로젝션 행을 직접 만든다 — 이 스펙이 보려는 것은 읽는 쪽이다. */
  async function seedEvent(overrides: {
    key: string;
    status: string;
    closesAt: Date;
  }): Promise<bigint> {
    const projection = {
      chainId: 31337,
      txHash: `0x${overrides.key.padStart(64, '0')}`,
      logIndex: 0,
      blockNumber: 1n,
    };

    const event = await prisma.bettingEvent.create({
      data: {
        // 인덱서가 채우는 값과 같은 모양이어야 배당 조회가 실제 경로를 탄다.
        chainEventId: overrides.key,
        category: 'KBO',
        title: `9/5 두산 vs LG (${overrides.key})`,
        description: null,
        startsAt: new Date(overrides.closesAt.getTime() + 1_800_000),
        metadataHash: `0x${overrides.key.padStart(64, 'f')}`,
        minBet: 1000n,
        maxBet: 100000n,
        closesAt: overrides.closesAt,
        status: overrides.status,
        createdBy: adminId,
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

    return event.id;
  }

  /**
   * 확정된 베팅 한 건을 심는다 (S15P21A503-553).
   *
   * 접수 API 를 거치지 않는다 — 이 스펙이 보려는 것은 **읽는 쪽**이고, 서명·논스·잔액까지
   * 실제로 태우면 목록과 무관한 실패가 섞인다. `@@unique([eventId, walletAddress])` 때문에
   * 한 이벤트에 지갑 하나당 한 번만 심을 수 있다 — 그것이 곧 참여 인원의 정의다.
   */
  async function seedBet(bet: {
    eventId: bigint;
    userId: bigint;
    walletAddress: string;
    optionIndex: number;
    amount: bigint;
    status: string;
  }): Promise<void> {
    await prisma.bet.create({
      data: {
        ...bet,
        signature: `0x${'1'.repeat(130)}`,
        // `@@unique([walletAddress, nonce])` 때문에 **지갑 안에서 유일해야 한다.**
        // 한 지갑이 여러 이벤트에 거는 스펙이 생겨(S15P21A503-584 정렬) 이벤트 id 를 섞는다.
        nonce: `${BigInt(bet.walletAddress) + bet.eventId}`,
        deadline: secondsFromNow(3600),
      },
    });
  }

  /**
   * 자동 생성 이벤트가 가리키는 경기 한 줄.
   *
   * `stadium` 은 AI 가 정식명으로 바꿔서 준 값이다 (S15P21A503-555). 팀명과 달리 축약명이
   * 아니다. **`null` 을 넘기면 AI 가 이 칸을 주기 전에 쌓인 과거 경기**가 된다 — 구장
   * 조건에서 빠지는 것이 의도인 행이다 (S15P21A503-635).
   *
   * ⚠️ `dayOffset` 은 **자연키를 피하려고** 있다. `@@unique([gameDate, awayTeam, homeTeam])`
   * 이라 팀을 고정한 채 같은 날에 두 줄을 심으면 걸린다 — 구장이 서로 다른 경기 여럿을
   * 심는 스펙(-635)이 그 경우다. 날짜를 하루씩 밀어 맞춘다.
   */
  async function seedGame(
    eventId: bigint,
    stadium: string | null = '잠실야구장',
    dayOffset = 0,
  ): Promise<void> {
    const shift = dayOffset * 86_400_000;

    await prisma.kboGame.create({
      data: {
        gameDate: new Date(
          new Date('2026-09-05T00:00:00.000Z').getTime() + shift,
        ),
        startsAt: new Date(
          new Date('2026-09-05T09:30:00.000Z').getTime() + shift,
        ),
        awayTeam: '한화',
        homeTeam: 'LG',
        status: 'SCHEDULED',
        stadium,
        bettingEventId: eventId,
      },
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

  describe('로그인 없이 조회된다', () => {
    // 이 티켓의 완료 기준이다. `@Public()` 을 빠뜨리면 전역 가드가 401 로 막는다.
    it('토큰이 없어도 200 이다', async () => {
      await seedEvent({
        key: '1',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const response = await get(undefined).expect(200);

      expect(asPage(response).totalElements).toBe(1);
    });

    /**
     * 🔴 S15P21A503-554 가 뒤집은 동작이다. 그 전에는 `@Public()` 이라 200 이었다.
     *
     * 프론트는 토큰이 있으면 모든 요청에 자동으로 싣는다(`fe/src/app/api/client.ts`).
     * 그래서 만료 토큰 사용자는 목록 대신 에러 박스를 보게 되는데, **401 을 받는 순간
     * `dropSession()` 이 토큰을 지우므로 "다시 시도" 한 번이면 200 이다.** 반대로 익명
     * 처리하면 상단 바는 로그인 상태인데 개인 칸만 비어, 세션이 끊긴 사실이 어디에도
     * 드러나지 않는다.
     */
    it('깨진 토큰이 딸려 오면 익명이 아니라 401 이다', async () => {
      const response = await request(app.getHttpServer())
        .get(PATH)
        // 헤더에 실을 값이라 ASCII 여야 한다 — 한글을 넣으면 요청을 만들다 터진다.
        .set('Authorization', 'Bearer this.is.not.a.jwt')
        .expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    // 관리자 경로와 달리 403 이 아니다. 인가를 걸지 않은 것이 의도임을 못 박는다.
    it('일반 회원도 200 이다', async () => {
      const response = await get(memberToken).expect(200);

      expect(asSuccess(response).success).toBe(true);
    });

    // 배당률은 참가 여부·로그인 여부와 무관한 값이다. 걸지 않은 사람도 판을 봐야 고른다.
    it('토큰이 없어도 팀별 배당률과 조회 기준 블록을 받는다', async () => {
      await seedEvent({
        key: '9',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      chain.setPreviewOdds(9n, 0, {
        available: true,
        netPool: 28500n,
        optionPool: 20000n,
      });
      chain.setPreviewOdds(9n, 1, {
        available: true,
        netPool: 28500n,
        optionPool: 10000n,
      });

      const page = asPage(await get(undefined).expect(200));
      const options = page.items[0]?.options as { oddsBp: string }[];

      expect(options.map((option) => option.oddsBp)).toEqual([
        '14250',
        '28500',
      ]);
      expect(page.oddsBlockNumber).toBe('0');
    });

    /**
     * 카드 표시용 칸 넷 (S15P21A503-553).
     *
     * **넷 다 개인 정보가 아니다** — 판이 어떻게 갈렸는지 · 몇 명이 붙었는지 · 어느 팀이
     * 홈인지는 걸지 않은 사람도 봐야 고른다. 그래서 비로그인 응답에 실린다.
     */
    it('토큰이 없어도 풀·지분·참여 인원·경기를 받는다', async () => {
      const eventId = await seedEvent({
        key: '11',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedGame(eventId);
      await seedBet({
        eventId,
        userId: adminId,
        walletAddress: ADMIN.walletAddress,
        optionIndex: 0,
        amount: 20000n,
        status: 'CONFIRMED',
      });
      await seedBet({
        eventId,
        userId: memberId,
        walletAddress: MEMBER.walletAddress,
        optionIndex: 1,
        amount: 10000n,
        status: 'CONFIRMED',
      });

      const page = asPage(await get(undefined).expect(200));
      const item = page.items[0] as {
        options: { pool: string; poolShareBp: number }[];
        participantCount: number;
        game: Record<string, unknown> | null;
      };

      expect(item.options).toEqual([
        expect.objectContaining({ pool: '20000', poolShareBp: 6666 }),
        expect.objectContaining({ pool: '10000', poolShareBp: 3333 }),
      ]);
      expect(item.participantCount).toBe(2);
      expect(item.game).toEqual(
        expect.objectContaining({
          gameDate: '2026-09-05',
          awayTeam: '한화',
          homeTeam: 'LG',
          status: 'SCHEDULED',
          stadium: '잠실야구장',
        }),
      );
    });

    // 접수(QUEUED)를 세면 "참여 1명인데 풀 0" 인 카드가 생기고 온체인 배당과도 어긋난다.
    it('접수 상태 베팅은 풀에도 참여 인원에도 들어가지 않는다', async () => {
      const eventId = await seedEvent({
        key: '12',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedBet({
        eventId,
        userId: memberId,
        walletAddress: MEMBER.walletAddress,
        optionIndex: 0,
        amount: 5000n,
        status: 'QUEUED',
      });

      const page = asPage(await get(undefined).expect(200));
      const item = page.items[0] as {
        options: { pool: string }[];
        participantCount: number;
      };

      expect(item.options.map((option) => option.pool)).toEqual(['0', '0']);
      expect(item.participantCount).toBe(0);
    });

    // 관리자가 손으로 만든 이벤트다. 이 null 이 카드에서 홈 표시를 그릴지 정하는 스위치다.
    it('연결된 경기가 없으면 game 이 null 이다', async () => {
      await seedEvent({
        key: '13',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const page = asPage(await get(undefined).expect(200));

      expect((page.items[0] as { game: unknown }).game).toBeNull();
    });
  });

  /**
   * 조회자의 참여 여부 (S15P21A503-554).
   *
   * 목(`betting-events.service.spec.ts`)은 Prisma 응답을 지어내므로 **어떤 상태가 실제로
   * 걸러지는지**를 못 본다. 여기서는 진짜 행을 심고 확인한다.
   */
  describe('myBetPlaced — 조회자가 걸었는지', () => {
    function myBetPlacedOf(page: PageData, eventId: bigint): unknown {
      const item = page.items.find((row) => row.id === eventId.toString());
      return (item as { myBetPlaced?: unknown } | undefined)?.myBetPlaced;
    }

    // "안 걸었다"(false)와 "모른다"(null)가 화면에서 달라야 한다. false 로 뭉개면
    // 비로그인 방문자의 카드가 전부 `베팅 가능` 으로 칠해진다.
    it('비로그인이면 null 이다', async () => {
      const eventId = await seedEvent({
        key: '20',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const page = asPage(await get(undefined).expect(200));

      expect(myBetPlacedOf(page, eventId)).toBeNull();
    });

    it('건 이벤트는 true, 안 건 이벤트는 false 다', async () => {
      const betOn = await seedEvent({
        key: '21',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      const untouched = await seedEvent({
        key: '22',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedBet({
        eventId: betOn,
        userId: memberId,
        walletAddress: MEMBER.walletAddress,
        optionIndex: 0,
        amount: 5000n,
        status: 'CONFIRMED',
      });

      const page = asPage(await get(memberToken).expect(200));

      expect(myBetPlacedOf(page, betOn)).toBe(true);
      expect(myBetPlacedOf(page, untouched)).toBe(false);
    });

    // 체인에 아직 없어도 사용자는 이미 걸었고 포인트도 예약돼 있다.
    // 같은 응답의 participantCount 는 이 건을 세지 않는다 — 기준이 다른 것이 의도다.
    it('접수(QUEUED) 상태도 true 다', async () => {
      const eventId = await seedEvent({
        key: '23',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedBet({
        eventId,
        userId: memberId,
        walletAddress: MEMBER.walletAddress,
        optionIndex: 0,
        amount: 5000n,
        status: 'QUEUED',
      });

      const page = asPage(await get(memberToken).expect(200));
      const item = page.items.find((row) => row.id === eventId.toString());

      expect(item?.myBetPlaced).toBe(true);
      // 풀 기준과 갈리는 지점을 같은 응답에서 못 박는다.
      expect(item?.participantCount).toBe(0);
    });

    // 거절 행은 접수 경로가 제자리에서 재활용한다(S15P21A503-315).
    // `베팅 완료` 로 칠하면 다시 걸 수 있는 경기를 못 걸게 막는다.
    it('거절(REJECTED) 상태는 false 다', async () => {
      const eventId = await seedEvent({
        key: '24',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedBet({
        eventId,
        userId: memberId,
        walletAddress: MEMBER.walletAddress,
        optionIndex: 0,
        amount: 5000n,
        status: 'REJECTED',
      });

      const page = asPage(await get(memberToken).expect(200));

      expect(myBetPlacedOf(page, eventId)).toBe(false);
    });

    // 남이 건 것을 내 것으로 세면 안 된다.
    it('남의 베팅은 내 칸을 채우지 않는다', async () => {
      const eventId = await seedEvent({
        key: '25',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedBet({
        eventId,
        userId: adminId,
        walletAddress: ADMIN.walletAddress,
        optionIndex: 0,
        amount: 5000n,
        status: 'CONFIRMED',
      });

      const page = asPage(await get(memberToken).expect(200));

      expect(myBetPlacedOf(page, eventId)).toBe(false);
    });
  });

  /**
   * `mine` — 참여 여부로 거르기 (S15P21A503-634).
   *
   * 단위 스펙은 Prisma 를 목으로 두고 **`where` 가 옳게 조립되는지**만 본다. 여기서 보는
   * 것은 그 조건이 **실제 DB 에서 무엇을 돌려주는지**다 — `some`/`none` 이 내는
   * `EXISTS`/`NOT EXISTS` 가 상태 조건까지 안쪽에 담고 있는지는 목으로 증명되지 않는다.
   *
   * **`totalElements` 를 매번 함께 본다.** FE 가 이 필터를 요청한 이유가 *"한 쪽만 걸러내면
   * 건수와 쪽 수가 거짓말이 된다"* 였고, 그 약속은 `count` 가 같은 `where` 를 볼 때만 지켜진다.
   */
  describe('mine — 참여 여부로 거르기', () => {
    /** 안 건 것 · 확정 · 접수 · 거절 넷을 심는다. 앞의 셋이 판정 기준을 가른다. */
    async function seedFourEvents() {
      const [untouched, confirmed, queued, rejected] = await Promise.all([
        seedEvent({
          key: '30',
          status: 'OPEN',
          closesAt: secondsFromNow(3600),
        }),
        seedEvent({
          key: '31',
          status: 'OPEN',
          closesAt: secondsFromNow(3600),
        }),
        seedEvent({
          key: '32',
          status: 'OPEN',
          closesAt: secondsFromNow(3600),
        }),
        seedEvent({
          key: '33',
          status: 'OPEN',
          closesAt: secondsFromNow(3600),
        }),
      ]);

      for (const [eventId, status] of [
        [confirmed, 'CONFIRMED'],
        [queued, 'QUEUED'],
        [rejected, 'REJECTED'],
      ] as const) {
        await seedBet({
          eventId,
          userId: memberId,
          walletAddress: MEMBER.walletAddress,
          optionIndex: 0,
          amount: 5000n,
          status,
        });
      }

      return { untouched, confirmed, queued, rejected };
    }

    function idsOf(page: PageData): string[] {
      return page.items.map((row) => row.id as string).sort();
    }

    // 접수도 "걸었다" 다 — 체인에 없어도 사용자는 이미 걸었고 포인트가 예약돼 있다.
    it('placed 는 확정·접수만 돌려준다', async () => {
      const { confirmed, queued } = await seedFourEvents();

      const page = asPage(await get(memberToken, '?mine=placed').expect(200));

      expect(idsOf(page)).toEqual(
        [confirmed.toString(), queued.toString()].sort(),
      );
      expect(page.totalElements).toBe(2);
    });

    // 거절 행은 재접수가 제자리에서 재활용하므로(S15P21A503-315) 아직 걸 수 있는 경기다.
    // 같은 응답의 myBetPlaced 도 false 라, 필터와 도장이 여기서 함께 증명된다.
    it('unplaced 는 안 건 것과 거절만 남은 것을 돌려준다', async () => {
      const { untouched, rejected } = await seedFourEvents();

      const page = asPage(await get(memberToken, '?mine=unplaced').expect(200));

      expect(idsOf(page)).toEqual(
        [untouched.toString(), rejected.toString()].sort(),
      );
      expect(page.totalElements).toBe(2);
      expect(page.items.every((row) => row.myBetPlaced === false)).toBe(true);
    });

    // 남의 베팅으로 내 목록이 걸러지면 "안 건 경기" 에서 걸 수 있는 경기가 사라진다.
    it('남의 베팅은 내 필터에 걸리지 않는다', async () => {
      const eventId = await seedEvent({
        key: '34',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedBet({
        eventId,
        userId: adminId,
        walletAddress: ADMIN.walletAddress,
        optionIndex: 0,
        amount: 5000n,
        status: 'CONFIRMED',
      });

      const placed = asPage(await get(memberToken, '?mine=placed').expect(200));
      const unplaced = asPage(
        await get(memberToken, '?mine=unplaced').expect(200),
      );

      expect(placed.totalElements).toBe(0);
      expect(idsOf(unplaced)).toEqual([eventId.toString()]);
    });

    // 스프레드로 조각을 합치는 구조라, 열쇠가 겹치면 한쪽이 조용히 사라진다.
    it('다른 조건과 AND 로 묶인다', async () => {
      const { untouched } = await seedFourEvents();

      const page = asPage(
        await get(memberToken, '?mine=unplaced&status=OPEN&q=두산').expect(200),
      );

      // 넷 다 OPEN 이고 제목에 두산이 있다. mine 이 살아 있어야 둘로 좁혀진다.
      expect(page.totalElements).toBe(2);
      expect(idsOf(page)).toContain(untouched.toString());
    });

    /**
     * 401 이 아니라 400 이다. 401 은 이 저장소에서 *"세션이 끝났다"* 를 뜻해 프론트가
     * 토큰을 지우고 로그인 상태를 내린다 — 목록을 보던 멀쩡한 화면이 로그아웃된다.
     */
    it('비로그인 요청에 mine 이 오면 400 이다', async () => {
      const response = await get(undefined, '?mine=unplaced').expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    // DTO 의 값 집합 밖은 전역 ValidationPipe 가 막는다. 오타를 조용히 삼키지 않는다.
    it('값 집합 밖은 400 이다', async () => {
      const response = await get(memberToken, '?mine=all').expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  /**
   * 구장으로 거르기 (S15P21A503-635).
   *
   * 유닛 스펙은 Prisma 가 목이라 *"`where` 가 옳게 조립되는가"* 까지만 본다. 여기서 보는
   * 것은 **실 DB 가 무엇을 돌려주는가**다 — 특히 ① 공백을 넘은 부분 일치 ② `totalElements`
   * 가 같은 기준인지 ③ **빠지기로 한 둘이 실제로 빠지는지**.
   */
  describe('stadium — 구장으로 거르기', () => {
    /**
     * 구장이 서로 다른 넷 + 구장이 비어 있는 하나. 마지막이 "빠지기로 한" 행이다.
     *
     * `daejeon` 과 `incheon` 은 **별칭 둘을 검증하는 행**이다 — 정식명에 `대전` · `문학`
     * 이라는 글자가 남아 있지 않아 별칭이 없으면 못 찾는다.
     */
    async function seedStadiums() {
      const [jamsil, suwon, daejeon, incheon, unknown] = await Promise.all([
        seedEvent({
          key: '40',
          status: 'OPEN',
          closesAt: secondsFromNow(3600),
        }),
        seedEvent({
          key: '41',
          status: 'OPEN',
          closesAt: secondsFromNow(3600),
        }),
        seedEvent({
          key: '42',
          status: 'OPEN',
          closesAt: secondsFromNow(3600),
        }),
        seedEvent({
          key: '43',
          status: 'OPEN',
          closesAt: secondsFromNow(3600),
        }),
        seedEvent({
          key: '45',
          status: 'OPEN',
          closesAt: secondsFromNow(3600),
        }),
      ]);

      // 날짜를 하루씩 민다 — `@@unique([gameDate, awayTeam, homeTeam])` 때문이다.
      await seedGame(jamsil, '잠실야구장', 0);
      await seedGame(suwon, '수원KT위즈파크', 1);
      await seedGame(daejeon, '한화생명 볼파크', 2);
      await seedGame(incheon, '인천SSG랜더스필드', 4);
      await seedGame(unknown, null, 3);

      return { jamsil, suwon, daejeon, incheon, unknown };
    }

    function idsOf(page: PageData): string[] {
      return page.items.map((row) => row.id as string).sort();
    }

    // count 와 목록이 같은 조건을 봐야 "42건" 과 "1 / 6 쪽" 이 거짓말이 되지 않는다.
    it('구장으로 거르고 totalElements 도 같은 기준이다', async () => {
      const { jamsil } = await seedStadiums();

      const page = asPage(
        await get(undefined, '?stadium=잠실야구장').expect(200),
      );

      expect(idsOf(page)).toEqual([jamsil.toString()]);
      expect(page.totalElements).toBe(1);
    });

    // 사람이 입력창에 치는 값은 `잠실` 이지 `잠실야구장` 이 아니다.
    it('축약해서 쳐도 걸린다', async () => {
      const { jamsil } = await seedStadiums();

      const page = asPage(await get(undefined, '?stadium=잠실').expect(200));

      expect(idsOf(page)).toEqual([jamsil.toString()]);
    });

    /**
     * 저장값의 띄어쓰기에 규칙이 없다 — `잠실야구장`(붙임) · `한화생명 볼파크`(공백).
     * `contains` 는 저장값 쪽 공백을 지울 수 없어 입력을 쪼개 전부 포함을 요구한다.
     */
    it('공백을 무시한다', async () => {
      const { jamsil } = await seedStadiums();

      const page = asPage(
        await get(undefined, '?stadium=잠실 야구장').expect(200),
      );

      expect(idsOf(page)).toEqual([jamsil.toString()]);
    });

    // 토큰 AND 라 순서가 조건에 들어가지 않는다.
    it('토큰 순서를 가리지 않는다', async () => {
      const { jamsil } = await seedStadiums();

      const page = asPage(
        await get(undefined, '?stadium=야구장 잠실').expect(200),
      );

      expect(idsOf(page)).toEqual([jamsil.toString()]);
    });

    // 정식명에 영문이 섞여 있다 — `수원KT위즈파크` · `창원NC파크` · `인천SSG랜더스필드`.
    it('영문 대소문자를 가리지 않는다', async () => {
      const { suwon } = await seedStadiums();

      const page = asPage(await get(undefined, '?stadium=kt').expect(200));

      expect(idsOf(page)).toEqual([suwon.toString()]);
    });

    /**
     * 별칭이 없으면 **대체 경로가 아예 없는** 쪽이다. 정식명이 `한화생명 볼파크` 라
     * `대전` 이라는 글자가 값에 남아 있지 않다.
     */
    it('대전을 별칭으로 잇는다', async () => {
      const { daejeon } = await seedStadiums();

      const page = asPage(await get(undefined, '?stadium=대전').expect(200));

      expect(idsOf(page)).toEqual([daejeon.toString()]);
    });

    /**
     * 별칭 나머지 하나. 정식명이 `인천SSG랜더스필드` 라 `문학` 이라는 글자가 값에 없다.
     *
     * ⚠️ **개발 DB 에서는 이 갈래를 확인할 수 없었다** — 그 구장의 경기에 이벤트가 붙어
     * 있지 않아 어떤 검색어로도 0건이다. 그래서 실 DB 왕복은 여기서만 증명된다.
     */
    it('문학을 별칭으로 잇는다', async () => {
      const { incheon } = await seedStadiums();

      const page = asPage(await get(undefined, '?stadium=문학').expect(200));

      expect(idsOf(page)).toEqual([incheon.toString()]);
    });

    /**
     * 🔴 **의도된 누락이다.** 버그로 보고 "고치면" `-555` 가 과거분을 소급 입력하지 않기로
     * 한 판단을 되돌리게 된다. 구장이 비어 있는 행은 어떤 구장 조건에도 넣을 근거가 없다.
     */
    it('구장이 비어 있는 경기는 조건에서 빠진다', async () => {
      const { unknown } = await seedStadiums();

      const page = asPage(await get(undefined, '?stadium=잠실').expect(200));

      expect(idsOf(page)).not.toContain(unknown.toString());
    });

    /**
     * 🔴 **이것도 의도된 누락이다.** 관리자가 손으로 만든 이벤트에는 연결된 경기가 없어
     * 구장 정보 자체가 없다. 조건과 무관하게 항상 포함시키는 대안은 사용자가 건 조건을
     * 어기는 쪽이라 더 나쁘다.
     */
    it('연결된 경기가 없는 이벤트는 통째로 빠진다', async () => {
      await seedStadiums();
      const manual = await seedEvent({
        key: '44',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const page = asPage(await get(undefined, '?stadium=잠실').expect(200));

      expect(idsOf(page)).not.toContain(manual.toString());
    });

    // 걸지 않은 것과 같아야 한다. 조건을 걸면 경기 없는 이벤트가 통째로 사라진다.
    it('공백뿐인 입력은 거르지 않는다', async () => {
      const { unknown } = await seedStadiums();

      const page = asPage(await get(undefined, '?stadium=   ').expect(200));

      expect(idsOf(page)).toContain(unknown.toString());
    });

    // stadium 이 VarChar(50) 이라 그보다 긴 검색어는 어차피 0건이다.
    it('50자를 넘으면 400 이다', async () => {
      const response = await get(
        undefined,
        `?stadium=${'가'.repeat(51)}`,
      ).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  describe('관리자 목록과 관리자 전용 칸 둘만 다르다', () => {
    /**
     * 두 경로가 같은 페이지 조회를 공유하는 것이 지금 설계다(285 계획서 §3-6).
     * 나중에 누가 한쪽만 고치면 **조용히 갈라진다** — 그때 이 테스트가 깨진다.
     *
     * **두 칸은 의도적으로 다르다.** 둘 다 관리자 응답에만 있다.
     *
     * | 칸 | 왜 관리자에게만 |
     * |---|---|
     * | `pendingFinalization` (S15P21A503-325) | 취소는 마감 전에도 가능하다. 체인에 박히지도 않은 관리자의 의도가 로그인 없는 목록에 실리면 확정되지 않은 사실로 사용자의 판단이 바뀐다 |
     * | `settleable` (S15P21A503-806) | *"지금 「결과 확정」 을 눌러도 되는가"* 라, 그 버튼이 없는 공개 목록에서는 물을 일이 없는 값이다 |
     *
     * 🔴 **칸을 더할 때 이 목록도 같이 늘려야 한다.** 806 이 `settleable` 을 더하고 여기를
     * 놓쳐서 이 스펙이 빨간불이 됐다 — 덫이 제대로 울린 것이고, 고칠 것은 덫이 들고 있는
     * *"관리자 전용 칸 목록"* 이다.
     *
     * ⚠️ **공개 경로도 관리자 토큰으로 부른다** (S15P21A503-554). `myBetPlaced` 가 조회자에
     * 따라 갈리므로 비로그인 vs 관리자로 비교하면 그 칸 때문에 어긋난다 — 보려는 것은
     * *"같은 조회자에게 같은 본문이 나가는가"* 이지 조회자가 다를 때의 차이가 아니다.
     */
    it('그 칸들을 빼면 두 경로의 본문이 같다', async () => {
      await seedEvent({
        key: '2',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedEvent({
        key: '3',
        status: 'SETTLED',
        closesAt: secondsFromNow(-3600),
      });

      // ⚠️ 공개 목록에 `sort=createdAt` 을 명시한다 (S15P21A503-584). 두 경로의 **기본
      //    정렬이 다르므로**(공개 = 마감 임박순, 관리자 = 등록 최신순) 그냥 부르면 항목
      //    순서가 달라 본문이 어긋난다. 여기서 보려는 것은 정렬이 아니라 **같은 조회자에게
      //    같은 본문이 나가는가** 이므로 정렬을 맞춰 두고 비교한다.
      const publicResponse = await get(adminToken, '?sort=createdAt').expect(
        200,
      );
      const adminResponse = await request(app.getHttpServer())
        .get(ADMIN_PATH)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      const adminBody = adminResponse.body as {
        data: { items: Record<string, unknown>[] };
      };
      const stripped = {
        ...adminBody,
        data: {
          ...adminBody.data,
          items: adminBody.data.items.map((item) => {
            const stripped = { ...item };
            delete stripped.pendingFinalization;
            delete stripped.settleable;
            return stripped;
          }),
        },
      };

      expect(publicResponse.body).toEqual(stripped);
    });

    it('관리자 응답에만 그 칸들이 있다', async () => {
      await seedEvent({
        key: '2',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const publicResponse = await get(undefined).expect(200);
      const adminResponse = await request(app.getHttpServer())
        .get(ADMIN_PATH)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      const publicItem = (
        publicResponse.body as { data: { items: Record<string, unknown>[] } }
      ).data.items[0];
      const adminItem = (
        adminResponse.body as { data: { items: Record<string, unknown>[] } }
      ).data.items[0];

      expect(publicItem).not.toHaveProperty('pendingFinalization');
      expect(adminItem).toHaveProperty('pendingFinalization', null);
      // 마감이 한 시간 남은 이벤트라 확정 가드를 아직 통과하지 못한다 (S15P21A503-806).
      expect(publicItem).not.toHaveProperty('settleable');
      expect(adminItem).toHaveProperty('settleable', false);
    });
  });

  /**
   * 목록 동작 자체는 285 가 덮는다. 여기서는 **이 경로에서도 같은 코드가 도는지**만 본다 —
   * 컨트롤러를 잘못 배선해 다른 메서드를 부르면 여기서 걸린다.
   */
  describe('목록 동작이 이 경로에서도 그대로다', () => {
    it('화면 마감이 지난 OPEN 은 CLOSED 로 나온다', async () => {
      await seedEvent({
        key: '4',
        status: 'OPEN',
        // 온체인 마감은 아직 안 지났지만 화면 마감은 지났다.
        closesAt: secondsFromNow(CLOSE_MARGIN_SECONDS - 5),
      });

      const response = await get(undefined).expect(200);

      expect(asPage(response).items[0]?.status).toBe('CLOSED');
    });

    // Slice 1.2.2 "참가 가능한 이벤트를 조회한다" 가 쓰는 경로다.
    it('?status=OPEN 이 참가 가능한 것만 돌려준다', async () => {
      await seedEvent({
        key: '5',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedEvent({
        key: '6',
        status: 'OPEN',
        closesAt: secondsFromNow(CLOSE_MARGIN_SECONDS - 5),
      });

      const response = await get(undefined, '?status=OPEN').expect(200);
      const page = asPage(response);

      expect(page.totalElements).toBe(1);
      expect(page.items[0]?.title).toBe('9/5 두산 vs LG (5)');
    });

    it('size 상한을 넘기면 400 이다', async () => {
      const response = await get(undefined, '?size=101').expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  /**
   * 마감 임박순 기본 정렬 (S15P21A503-584).
   *
   * **여기가 유일한 증명 자리다.** 서비스 스펙은 Prisma 를 목으로 막아 `orderBy` 인자까지만
   * 확인할 수 있고, 그룹을 둘로 갈라 이어 붙인 결과가 실제로 그 순서인지는 DB 가 있어야
   * 보인다. 참여자 수 동률 키(관계 집계 정렬)는 이 저장소에서 처음 쓰는 기능이라 더욱 그렇다.
   */
  describe('마감 임박순으로 내려준다', () => {
    it('참여 가능한 것이 먼저 오고 그 안에서 마감이 임박한 순이다', async () => {
      // 마감이 먼 것을 **먼저** 심는다 — 등록순으로 정렬하면 이 순서가 그대로 나온다.
      await seedEvent({
        key: '30',
        status: 'OPEN',
        closesAt: secondsFromNow(7200),
      });
      await seedEvent({
        key: '31',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedEvent({
        key: '32',
        status: 'SETTLED',
        closesAt: secondsFromNow(-3600),
      });

      const page = asPage(await get(undefined).expect(200));

      expect(page.items.map((item) => item.title)).toEqual([
        '9/5 두산 vs LG (31)', // 1시간 뒤 마감
        '9/5 두산 vs LG (30)', // 2시간 뒤 마감
        '9/5 두산 vs LG (32)', // 참여 불가 — 뒤로 간다
      ]);
    });

    // 화면 마감이 지난 OPEN 행을 저장값으로 정렬하면 참여 가능 그룹 맨 앞에 앉는다.
    // 응답에 CLOSED 라고 적힌 카드가 1번째에 오는 상태다.
    it('화면 마감이 지난 OPEN 은 참여 가능 그룹에 끼지 않는다', async () => {
      await seedEvent({
        key: '33',
        status: 'OPEN',
        closesAt: secondsFromNow(CLOSE_MARGIN_SECONDS - 5),
      });
      await seedEvent({
        key: '34',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const page = asPage(await get(undefined).expect(200));

      expect(page.items.map((item) => item.title)).toEqual([
        '9/5 두산 vs LG (34)',
        '9/5 두산 vs LG (33)',
      ]);
      expect(page.items[0]?.status).toBe('OPEN');
    });

    /**
     * KBO 는 같은 시각에 여러 경기가 시작한다. `closesAt = startsAt − 30분` 이라 그 경기들의
     * 마감은 **정확히 같고**, 동률 순서를 정해 두지 않으면 DB 가 매번 다르게 준다.
     */
    it('마감이 같으면 참여자가 많은 쪽이 위다', async () => {
      const closesAt = secondsFromNow(3600);
      const twoBettors = await seedEvent({
        key: '35',
        status: 'OPEN',
        closesAt,
      });
      await seedEvent({ key: '36', status: 'OPEN', closesAt });
      const oneBettor = await seedEvent({
        key: '37',
        status: 'OPEN',
        closesAt,
      });

      await seedBet({
        eventId: twoBettors,
        userId: adminId,
        walletAddress: ADMIN.walletAddress,
        optionIndex: 0,
        amount: 1000n,
        status: 'CONFIRMED',
      });
      await seedBet({
        eventId: twoBettors,
        userId: memberId,
        walletAddress: MEMBER.walletAddress,
        optionIndex: 0,
        amount: 1000n,
        status: 'CONFIRMED',
      });
      await seedBet({
        eventId: oneBettor,
        userId: memberId,
        walletAddress: MEMBER.walletAddress,
        optionIndex: 0,
        amount: 1000n,
        status: 'CONFIRMED',
      });

      const page = asPage(await get(undefined).expect(200));

      expect(page.items.map((item) => item.title)).toEqual([
        '9/5 두산 vs LG (35)', // 2명
        '9/5 두산 vs LG (37)', // 1명
        '9/5 두산 vs LG (36)', // 0명
      ]);
    });

    it('sort=createdAt 은 등록 최신순이다', async () => {
      await seedEvent({
        key: '38',
        status: 'OPEN',
        closesAt: secondsFromNow(7200),
      });
      await seedEvent({
        key: '39',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const page = asPage(await get(undefined, '?sort=createdAt').expect(200));

      expect(page.items.map((item) => item.title)).toEqual([
        '9/5 두산 vs LG (39)', // 나중에 등록된 것이 먼저
        '9/5 두산 vs LG (38)',
      ]);
    });

    it('정의되지 않은 sort 값은 400 이다', async () => {
      const response = await get(undefined, '?sort=title').expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  /**
   * 댓글 수 (S15P21A503-809).
   *
   * 카드에 `댓글 3개` 를 그리려고 더한 칸이다. 유닛이 **무엇을 물었는가**를 보므로 여기서
   * 볼 것은 하나 — **그 조건이 실제 DB 에서 댓글창 헤더와 같은 숫자를 내는가**다.
   * 소프트 삭제가 걸린 실 데이터라야 갈리는지가 보인다.
   */
  describe('댓글 수', () => {
    /** 댓글 API 를 거치지 않는다 — 여기서 보려는 것은 **세는 쪽**이다. 욕설 필터·인증은 남의 스펙이다. */
    async function seedComment(
      eventId: bigint,
      body: string,
      deleted = false,
    ): Promise<void> {
      await prisma.eventComment.create({
        data: {
          eventId,
          userId: memberId,
          body,
          deletedAt: deleted ? new Date() : null,
        },
      });
    }

    it('살아 있는 댓글만 센다', async () => {
      const eventId = await seedEvent({
        key: '40',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedComment(eventId, '오늘 선발 누구야');
      await seedComment(eventId, '지운 댓글', true);

      const page = asPage(await get(undefined).expect(200));

      expect(page.items[0]?.commentCount).toBe(1);
    });

    /*
      🔴 완료 기준 2번. 두 API 를 실제로 불러 **값끼리** 비교한다 — 상수로 단언하면 나중에
      한쪽 기준만 바뀌어도 둘 다 초록이다.

      ⚠️ `items.length` 와는 비교하지 않는다. 그쪽은 지워진 댓글도 묘비로 실어(743) 2줄이
      오는 것이 정상이고, 카드가 맞춰야 할 상대는 헤더의 `totalCount` 다.
    */
    it('댓글 목록의 totalCount 와 같은 값이다', async () => {
      const eventId = await seedEvent({
        key: '41',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });
      await seedComment(eventId, '살아 있는 댓글 1');
      await seedComment(eventId, '살아 있는 댓글 2');
      await seedComment(eventId, '지운 댓글', true);

      const page = asPage(await get(undefined).expect(200));
      const comments = await request(app.getHttpServer())
        .get(`${PATH}/${eventId}/comments`)
        .expect(200);
      const { items, totalCount } = asSuccess(comments).data as unknown as {
        items: unknown[];
        totalCount: number;
      };

      expect(page.items[0]?.commentCount).toBe(totalCount);
      // 묘비까지 실리는 목록 길이와는 원래 다르다는 것도 같이 박아 둔다.
      expect(items).toHaveLength(3);
    });

    it('댓글이 없는 이벤트는 0 이다 (null 이 아니다)', async () => {
      await seedEvent({
        key: '42',
        status: 'OPEN',
        closesAt: secondsFromNow(3600),
      });

      const page = asPage(await get(undefined).expect(200));

      expect(page.items[0]?.commentCount).toBe(0);
    });
  });
});
