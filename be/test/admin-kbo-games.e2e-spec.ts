import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PRE_INFO_TYPE } from '../src/common/ai-content-types';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';
import { assessCreation } from '../src/modules/kbo-games/event-creation.rules';
import { EventCreationWorker } from '../src/modules/kbo-games/event-creation.worker';
import { EVENT_CREATION_LEAD_MS } from '../src/modules/kbo-games/kbo-games.constants';

/**
 * 관리자 경기 조회 · 이벤트 생성 (S15P21A503-862) · 수동 일정 수집 (S15P21A503-863).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `event-creation.rules.spec.ts` 는 판정 함수만 본다. 그래서 못 보는 것이 다섯이다.
 *
 * 1. **전역 인증 가드와 `AdminGuard` 가 실제로 막는가** — 관리자 API 라 뚫리면 바로 사고다
 * 2. **`ValidationPipe` 가 요청을 실제로 거르는가** (`forbidNonWhitelisted`)
 * 3. **`gameId` 가 대기 줄에 실제로 박히는가** — 🔴 **이 API 가 존재하는 이유 그 자체다.**
 *    이 칸이 비면 인덱서가 경기와 이벤트를 잇지 못해 AI 기능이 하나도 안 붙는데, 그 증상은
 *    *"챗봇이 왜 안 되지"* 로 나타나 **체인까지 원인을 파고들게 만든다**
 * 4. **경기당 이벤트 하나** — 실제 UNIQUE 가 지킨다. 목은 제약을 모른다
 * 5. **워커의 `where` 절과 판정 함수가 어긋나지 않는가** (아래 드리프트 검사)
 *
 * 체인은 `CHAIN_ADAPTER=mock`(`.env.test`)이라 실제로 나가지 않는다. **AI 도 마찬가지로
 * `AI_ADAPTER=fallback` 이라 빈 일정을 준다** — 수동 수집 블록이 `saved: 0` 만 보는 이유다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const PATH = '/api/v1/admin/kbo-games';

const ADMIN = {
  loginId: 'e2e-kbo-admin',
  nickname: 'e2e경기관리자',
  walletAddress: '0x00000000000000000000000000000000000e2e88',
  role: 'ADMIN',
};

const MEMBER = {
  loginId: 'e2e-kbo-user',
  nickname: 'e2e경기일반',
  walletAddress: '0x00000000000000000000000000000000000e2e89',
  role: 'USER',
};

/** 이 파일이 만들고 이 파일이 지우는 전용 팀명. 시드·다른 스펙과 겹치지 않게 둔다. */
const TEAM_PREFIX = 'e2e-kbo-';

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

type ErrorBody = {
  success: false;
  error: { code: string; message?: string; details?: unknown };
};
type GameItem = {
  gameId: string;
  gameDate: string;
  status: string;
  creatable: boolean;
  reason?: string;
};

function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}
function asGames(response: request.Response): GameItem[] {
  return (response.body as { data: { games: GameItem[] } }).data.games;
}
function asCollected(response: request.Response): {
  date: string;
  saved: number;
  skipped: number;
} {
  return (
    response.body as {
      data: { date: string; saved: number; skipped: number };
    }
  ).data;
}

/** KST 달력 날짜를 `@db.Date` 용 UTC 자정으로. 프로덕션 헬퍼와 같은 계산이다. */
function kstDate(at: Date): Date {
  const shifted = new Date(at.getTime() + 9 * HOUR);
  return new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
    ),
  );
}

describe('관리자 경기 조회·이벤트 생성 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let worker: EventCreationWorker;
  let adminToken: string;
  let memberToken: string;

  /**
   * 고정 시각이 아니라 **현재 기준**으로 만든다. 판정이 `new Date()` 를 쓰므로 고정 시각을
   * 쓰면 시간이 흐르면서 스펙이 스스로 깨진다.
   */
  const now = new Date();
  const today = kstDate(now);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    // main.ts 와 같은 함수로 설정한다. 손으로 복제하면 운영과 다른 앱을 검사하게 된다.
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    worker = app.get(EventCreationWorker);
    await cleanUp();

    // 가입 API 는 role 을 받지 않는다. 관리자 계정은 시드로만 만들 수 있다.
    await seedUser(ADMIN);
    await seedUser(MEMBER);

    adminToken = await issueToken(ADMIN.loginId);
    memberToken = await issueToken(MEMBER.loginId);
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  beforeEach(async () => {
    await clearGames();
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
        phone: '010-0000-0188',
      },
      select: { id: true },
    });
  }

  /** FK 순서대로 지운다. 이 파일이 만든 경기에 매달린 것만 지운다. */
  async function clearGames(): Promise<void> {
    const mine = { awayTeam: { startsWith: TEAM_PREFIX } };
    const rows = await prisma.kboGame.findMany({
      where: mine,
      select: { id: true },
    });
    const gameIds = rows.map((row) => row.id);

    await prisma.aiContent.deleteMany({ where: { gameId: { in: gameIds } } });
    await prisma.pendingEventMetadata.deleteMany({
      where: { gameId: { in: gameIds } },
    });
    await prisma.kboGame.deleteMany({ where: mine });
  }

  async function cleanUp(): Promise<void> {
    await clearGames();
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
   * 경기 한 줄을 심는다.
   *
   * `withPreInfo` 는 사전 정보를 미리 채워 생성 경로가 AI 를 부르지 않게 한다 — 이 스펙이
   * 보려는 것은 AI 수집이 아니라 대기 줄과 판정이다.
   */
  async function seedGame(options: {
    name: string;
    startsAt: Date;
    status?: string;
    gameDate?: Date;
    withPreInfo?: boolean;
  }): Promise<bigint> {
    const game = await prisma.kboGame.create({
      data: {
        gameDate: options.gameDate ?? today,
        startsAt: options.startsAt,
        awayTeam: `${TEAM_PREFIX}${options.name}-away`,
        homeTeam: `${TEAM_PREFIX}${options.name}-home`,
        status: options.status ?? 'SCHEDULED',
      },
      select: { id: true },
    });

    if (options.withPreInfo === true) {
      await prisma.aiContent.create({
        data: {
          type: PRE_INFO_TYPE,
          gameId: game.id,
          gameKey: game.id,
          content: '{}',
        },
      });
    }

    return game.id;
  }

  function get(token: string | undefined, query = '') {
    const call = request(app.getHttpServer()).get(`${PATH}${query}`);
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  function post(token: string | undefined, gameId: string) {
    const call = request(app.getHttpServer()).post(
      `${PATH}/${gameId}/betting-event`,
    );
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  /** 지금 만들 수 있는 경기 — 오늘, 마감까지 여유, 이벤트·대기 줄 없음 */
  function creatableGame(name: string) {
    return seedGame({
      name,
      startsAt: new Date(now.getTime() + 8 * HOUR),
      withPreInfo: true,
    });
  }

  /** 수동 일정 수집 (S15P21A503-863). `body` 를 생략하면 **아무것도 보내지 않는다.** */
  function collect(token: string | undefined, body?: Record<string, unknown>) {
    const call = request(app.getHttpServer()).post(`${PATH}/collections`);
    const authed =
      token === undefined ? call : call.set('Authorization', `Bearer ${token}`);

    return body === undefined ? authed : authed.send(body);
  }

  describe('관리자만 부를 수 있다', () => {
    it('토큰이 없으면 목록이 401 이다', async () => {
      const response = await get(undefined).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    // 인증은 통과하는데 인가에서 막히는 경로다. 이 줄이 없으면 일반 회원이 이벤트를 만든다.
    it('일반 회원이면 목록이 403 이다', async () => {
      const response = await get(memberToken).expect(403);

      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('일반 회원이면 생성이 403 이고 아무것도 만들어지지 않는다', async () => {
      const gameId = await creatableGame('guard');

      const response = await post(memberToken, gameId.toString()).expect(403);

      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
      await expect(
        prisma.pendingEventMetadata.count({ where: { gameId } }),
      ).resolves.toBe(0);
    });
  });

  describe('입력 검증', () => {
    it('정의되지 않은 쿼리 파라미터는 400 이다 — 오타를 조용히 삼키지 않는다', async () => {
      const response = await get(adminToken, '?dat=2026-09-22').expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('date 가 YYYY-MM-DD 가 아니면 400 이다', async () => {
      const response = await get(adminToken, '?date=2026%2F09%2F22').expect(
        400,
      );

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('🔴 달력에 없는 날짜는 400 이다 — 조용히 다른 날을 보여주지 않는다', async () => {
      // `new Date('2026-02-31T...')` 은 던지지 않고 3월 3일로 굴러간다.
      const response = await get(adminToken, '?date=2026-02-31').expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('gameId 형식이 틀리면 400 이다', async () => {
      const response = await post(adminToken, 'abc').expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('없는 경기는 404 다', async () => {
      const response = await post(adminToken, '99999999').expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });
  });

  /**
   * 수동 일정 수집 (S15P21A503-863).
   *
   * ⚠️ **여기서 `saved` 는 항상 0 이다.** `.env.test` 의 `AI_ADAPTER=fallback` 이고
   * `FallbackAiAdapter.fetchSchedule` 은 빈 일정을 돌려준다. 그래서 이 블록이 보는 것은
   * **HTTP 계약**(가드 · 입력 검증 · 응답 모양)이고, 실제로 행이 앉는지는
   * `schedule-collect.integration-spec.ts` 가 본다.
   */
  describe('수동 일정 수집', () => {
    it('토큰이 없으면 401 이다', async () => {
      const response = await collect(undefined).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    // 수집은 AI 를 부르는 경로다. 뚫리면 아무나 외부 호출을 일으킬 수 있다.
    it('일반 회원이면 403 이다', async () => {
      const response = await collect(memberToken).expect(403);

      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('정의되지 않은 칸은 400 이다 — 오타를 조용히 삼키지 않는다', async () => {
      // `dat` 를 무시하면 `date` 가 없는 셈이 되어 **오늘이 수집되는데** 관리자는 요청한
      // 날이 된 줄 안다.
      const response = await collect(adminToken, {
        dat: '2026-09-23',
      }).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('date 가 YYYY-MM-DD 가 아니면 400 이다', async () => {
      const response = await collect(adminToken, {
        date: '2026/09/23',
      }).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('🔴 달력에 없는 날짜는 400 이다 — 조용히 다른 날을 수집하지 않는다', async () => {
      const response = await collect(adminToken, {
        date: '2026-02-31',
      }).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('시킨 날짜를 그대로 응답에 싣는다', async () => {
      const response = await collect(adminToken, {
        date: '2026-12-25',
      }).expect(200);

      // 미래 날짜에 상한이 없다 — 막는 것은 -862 의 `TOO_EARLY` 판정이지 이 경로가 아니다.
      expect(asCollected(response)).toEqual({
        date: '2026-12-25',
        saved: 0,
        skipped: 0,
      });
    });

    it('🔴 바디를 아예 안 보내도 오늘로 수집한다', async () => {
      // `@Body()` 가 `undefined` 로 오면 `body.date` 에서 500 이 난다. 그 자리를 막는 줄이다.
      const response = await collect(adminToken).expect(200);

      expect(asCollected(response).date).toBe(today.toISOString().slice(0, 10));
    });

    it('빈 바디도 같은 답이다', async () => {
      const response = await collect(adminToken, {}).expect(200);

      expect(asCollected(response).date).toBe(today.toISOString().slice(0, 10));
    });
  });

  describe('목록', () => {
    it('만들 수 있는 경기는 reason 칸이 아예 없다', async () => {
      const gameId = await creatableGame('open');

      const games = asGames(await get(adminToken).expect(200));
      const mine = games.find((game) => game.gameId === gameId.toString());

      expect(mine?.creatable).toBe(true);
      expect(mine).not.toHaveProperty('reason');
    });

    it('만들 수 없는 경기도 담는다 — 취소 경기를 숨기지 않는다', async () => {
      const gameId = await seedGame({
        name: 'cancelled',
        startsAt: new Date(now.getTime() + 8 * HOUR),
        status: 'CANCELLED',
      });

      const games = asGames(await get(adminToken).expect(200));
      const mine = games.find((game) => game.gameId === gameId.toString());

      expect(mine?.creatable).toBe(false);
      expect(mine?.reason).toBe('NOT_SCHEDULED');
    });

    it('마감이 지난 경기는 CLOSE_PASSED 다', async () => {
      const gameId = await seedGame({
        name: 'closed',
        startsAt: new Date(now.getTime() + 10 * MINUTE),
      });

      const games = asGames(await get(adminToken).expect(200));

      expect(
        games.find((game) => game.gameId === gameId.toString())?.reason,
      ).toBe('CLOSE_PASSED');
    });

    it('내일 경기는 TOO_EARLY 다', async () => {
      const tomorrow = new Date(now.getTime() + 24 * HOUR);
      const gameId = await seedGame({
        name: 'tomorrow',
        gameDate: kstDate(tomorrow),
        startsAt: new Date(tomorrow.getTime() + 8 * HOUR),
      });

      const games = asGames(
        await get(
          adminToken,
          `?date=${kstDate(tomorrow).toISOString().slice(0, 10)}`,
        ).expect(200),
      );

      expect(
        games.find((game) => game.gameId === gameId.toString())?.reason,
      ).toBe('TOO_EARLY');
    });

    it('시작 시각 오름차순이다', async () => {
      const late = await seedGame({
        name: 'late',
        startsAt: new Date(now.getTime() + 10 * HOUR),
      });
      const early = await seedGame({
        name: 'early',
        startsAt: new Date(now.getTime() + 8 * HOUR),
      });

      const listed = asGames(await get(adminToken).expect(200))
        .map((game) => game.gameId)
        .filter((id) => id === late.toString() || id === early.toString());

      // 늦게 심었지만 시작이 이른 경기가 앞에 온다 — 등록순이 아니라 시작순이다.
      expect(listed).toEqual([early.toString(), late.toString()]);
    });
  });

  describe('생성', () => {
    it('202 로 접수하고 🔴 대기 줄에 gameId 를 박는다', async () => {
      const gameId = await creatableGame('create');

      const response = await post(adminToken, gameId.toString()).expect(202);
      const receipt = (
        response.body as {
          data: { metadataHash: string; txHash: string; nonce: string };
        }
      ).data;

      expect(receipt.txHash).toMatch(/^0x[0-9a-f]{64}$/i);
      expect(typeof receipt.nonce).toBe('string');

      const pending = await prisma.pendingEventMetadata.findUnique({
        where: { metadataHash: receipt.metadataHash },
      });

      // ★ 이 API 가 존재하는 이유. 이 칸이 비면 인덱서가 경기와 이벤트를 잇지 못한다.
      expect(pending?.gameId).toBe(gameId);
      expect(pending?.txHash).toBe(receipt.txHash);
    });

    it('요청한 관리자 본인을 createdBy 로 적는다 — 워커는 첫 관리자를 쓴다', async () => {
      const gameId = await creatableGame('created-by');
      const admin = await prisma.user.findUniqueOrThrow({
        where: { loginId: ADMIN.loginId },
        select: { id: true },
      });

      await post(adminToken, gameId.toString()).expect(202);

      const pending = await prisma.pendingEventMetadata.findFirstOrThrow({
        where: { gameId },
      });
      expect(pending.createdBy).toBe(admin.id);
    });

    it('두 번 보내도 대기 줄은 하나다 — 두 번째는 409 PENDING_EXISTS', async () => {
      const gameId = await creatableGame('dup');

      await post(adminToken, gameId.toString()).expect(202);
      const second = await post(adminToken, gameId.toString()).expect(409);

      expect(asError(second).error.code).toBe(
        ERROR_CODES.GAME_EVENT_NOT_CREATABLE,
      );
      expect(asError(second).error.details).toEqual({
        reason: 'PENDING_EXISTS',
      });
      await expect(
        prisma.pendingEventMetadata.count({ where: { gameId } }),
      ).resolves.toBe(1);
    });

    it('사전 정보가 없으면 먼저 수집한다 — 이벤트만 먼저 만들지 않는다', async () => {
      const gameId = await seedGame({
        name: 'pregame',
        startsAt: new Date(now.getTime() + 8 * HOUR),
        // 일부러 비워 둔다.
      });

      await post(adminToken, gameId.toString()).expect(202);

      // 수집이 실패해도(`AI_ADAPTER=fallback`) `storeEmpty` 로 줄은 남는다.
      await expect(
        prisma.aiContent.count({ where: { gameId, type: PRE_INFO_TYPE } }),
      ).resolves.toBe(1);
    });

    it('🔴 목록의 reason 과 거절 사유가 같은 값이다 — 완료 기준 3', async () => {
      const gameId = await seedGame({
        name: 'same-verdict',
        startsAt: new Date(now.getTime() + 10 * MINUTE),
      });

      const games = asGames(await get(adminToken).expect(200));
      const listed = games.find((game) => game.gameId === gameId.toString());
      const rejected = await post(adminToken, gameId.toString()).expect(409);

      expect(listed?.reason).toBe('CLOSE_PASSED');
      expect(asError(rejected).error.details).toEqual({
        reason: listed?.reason,
      });
    });
  });

  /**
   * 🔴 워커의 `where` 절과 판정 함수가 어긋나지 않는지 본다 (S15P21A503-862).
   *
   * 같은 네 조건이 **필터(워커)** 와 **판정 함수(API)** 로 두 벌 존재한다. 구조를 합치는
   * 대신 여기서 어긋남을 잡기로 했다 — 합치려면 잘 도는 워커 쿼리를 수술해야 하는데,
   * 어긋나서 생기는 것은 *"목록은 된다는데 POST 가 거절한다"* 는 혼란이지 되돌릴 수 없는
   * 사고가 아니기 때문이다 (경기당 하나는 대기 줄 UNIQUE 가 지킨다).
   *
   * **워커 쿼리를 베껴 쓰지 않는다.** 실제 `runOnce` 를 돌려 그 결과와 비교한다 — 베끼면
   * 검사 자체가 세 번째 사본이 되어 아무것도 못 잡는다.
   */
  describe('드리프트 검사 — 워커 where 절 vs 판정 함수', () => {
    it('워커가 집는 경기 == 판정이 creatable 이면서 리드타임 안에 든 경기', async () => {
      // 리드타임(6시간) 안 · 마감 전 → 워커도 API 도 만든다
      await seedGame({
        name: 'drift-in-window',
        startsAt: new Date(now.getTime() + 3 * HOUR),
        withPreInfo: true,
      });
      // 리드타임 밖 → API 만 만든다. **면제가 실제로 갈라지는 자리다**
      await seedGame({
        name: 'drift-far',
        startsAt: new Date(now.getTime() + 10 * HOUR),
        withPreInfo: true,
      });
      // 마감 지남 · 취소 → 양쪽 다 거른다
      await seedGame({
        name: 'drift-closed',
        startsAt: new Date(now.getTime() + 10 * MINUTE),
        withPreInfo: true,
      });
      await seedGame({
        name: 'drift-cancelled',
        startsAt: new Date(now.getTime() + 3 * HOUR),
        status: 'CANCELLED',
        withPreInfo: true,
      });

      const seeded = await prisma.kboGame.findMany({
        where: { awayTeam: { startsWith: TEAM_PREFIX } },
        include: { pendingMetadata: { select: { metadataHash: true } } },
      });

      // 판정 + 리드타임 = 워커가 집어야 하는 집합
      const expected = seeded
        .filter(
          (game) =>
            assessCreation(game, now).creatable &&
            game.startsAt.getTime() <= now.getTime() + EVENT_CREATION_LEAD_MS,
        )
        .map((game) => game.id.toString())
        .sort();

      await worker.runOnce(now);

      const actual = (
        await prisma.pendingEventMetadata.findMany({
          where: { gameId: { in: seeded.map((game) => game.id) } },
          select: { gameId: true },
        })
      )
        .map((row) => row.gameId?.toString())
        .filter((id): id is string => id !== undefined)
        .sort();

      expect(actual).toEqual(expected);
      // 조건이 전부 빠져 "아무것도 안 집는다" 로 통과하는 것을 막는다.
      expect(expected).toHaveLength(1);
    });
  });
});
