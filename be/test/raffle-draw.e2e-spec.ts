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
 * 응모 추첨 실행 (Slice 2.4.1 / S15P21A503-203).
 *
 * 실 DB(`db-test`, 5443)에서 관리자 인가, 마감 시각 판정,
 * 가중 추첨과 1인 1당첨, 단일 트랜잭션 상태 전이 및 감사 로그 저장을 검증한다.
 */

const PASSWORD = 'password1234!';
const ADMIN_DRAW_PATH = (id: string | bigint | number) =>
  `/api/v1/admin/raffle-events/${id}/draw`;

const ADMIN = {
  loginId: 'e2e-draw-admin',
  nickname: 'e2e추첨관리자',
  walletAddress: '0x00000000000000000000000000000000000e2ed1',
  role: 'ADMIN',
};

const USER1 = {
  loginId: 'e2e-draw-user1',
  nickname: 'e2e추첨유저1',
  walletAddress: '0x00000000000000000000000000000000000e2ed2',
  role: 'USER',
};

const USER2 = {
  loginId: 'e2e-draw-user2',
  nickname: 'e2e추첨유저2',
  walletAddress: '0x00000000000000000000000000000000000e2ed3',
  role: 'USER',
};

const USER3 = {
  loginId: 'e2e-draw-user3',
  nickname: 'e2e추첨유저3',
  walletAddress: '0x00000000000000000000000000000000000e2ed4',
  role: 'USER',
};

const CLOSED_TITLE = 'e2e 추첨 마감 이벤트';
const OPEN_TITLE = 'e2e 추첨 진행중 이벤트';
const EMPTY_TITLE = 'e2e 추첨 무참여 이벤트';
const TITLES = [CLOSED_TITLE, OPEN_TITLE, EMPTY_TITLE];

function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 3_600_000);
}

type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = { success: false; error: { code: string; message: string } };

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('응모 추첨 실행 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let userToken: string;
  let adminId: bigint;
  let user1Id: bigint;
  let user2Id: bigint;
  let user3Id: bigint;
  let closedId: bigint;
  let openId: bigint;
  let emptyId: bigint;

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
    user1Id = (await seedUser(USER1)).id;
    user2Id = (await seedUser(USER2)).id;
    user3Id = (await seedUser(USER3)).id;

    adminToken = await issueToken(ADMIN.loginId);
    userToken = await issueToken(USER1.loginId);

    // 1. 정상 추첨 대상: 마감된 이벤트 (정원 2명)
    closedId = await seedEvent(
      CLOSED_TITLE,
      hoursFromNow(-48),
      hoursFromNow(-1),
      2,
    );

    // user1 은 두 번 투입 (누적 30장), user2 는 10장, user3 은 5장
    await seedEntry(closedId, user1Id, 'seed-draw-entry-1', 20);
    await seedEntry(closedId, user1Id, 'seed-draw-entry-2', 10);
    await seedEntry(closedId, user2Id, 'seed-draw-entry-3', 10);
    await seedEntry(closedId, user3Id, 'seed-draw-entry-4', 5);

    // 2. 마감 전 진행 중인 이벤트
    openId = await seedEvent(OPEN_TITLE, hoursFromNow(-1), hoursFromNow(24), 1);

    // 3. 참여자가 없는 마감 이벤트
    emptyId = await seedEvent(
      EMPTY_TITLE,
      hoursFromNow(-24),
      hoursFromNow(-2),
      1,
    );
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
        phone: '010-1234-5678',
        mileageBalance: 10000n,
      },
      select: { id: true },
    });
  }

  async function seedEvent(
    title: string,
    opensAt: Date,
    closesAt: Date,
    prizeQuantity: number,
  ): Promise<bigint> {
    const created = await prisma.raffleEvent.create({
      data: {
        title,
        opensAt,
        closesAt,
        entryPrice: 100n,
        status: 'OPEN',
        createdBy: adminId,
        prizes: {
          create: {
            rank: 1,
            name: `${title} 상품`,
            quantity: prizeQuantity,
          },
        },
      },
    });
    return created.id;
  }

  async function seedEntry(
    eventId: bigint,
    userId: bigint,
    requestId: string,
    quantity: number,
  ) {
    return prisma.raffleEntry.create({
      data: {
        raffleEventId: eventId,
        userId,
        requestId,
        quantity,
      },
    });
  }

  async function cleanUp(): Promise<void> {
    await prisma.raffleWinner.deleteMany({
      where: { raffleEvent: { title: { in: TITLES } } },
    });
    await prisma.raffleEntry.deleteMany({
      where: { raffleEvent: { title: { in: TITLES } } },
    });
    await prisma.rafflePrize.deleteMany({
      where: { raffleEvent: { title: { in: TITLES } } },
    });
    await prisma.raffleEvent.deleteMany({ where: { title: { in: TITLES } } });
    await prisma.user.deleteMany({
      where: {
        loginId: {
          in: [ADMIN.loginId, USER1.loginId, USER2.loginId, USER3.loginId],
        },
      },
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

  describe('인가 및 검증', () => {
    it('인증 토큰이 없으면 401 UNAUTHORIZED 를 반환한다', async () => {
      const res = await request(app.getHttpServer())
        .post(ADMIN_DRAW_PATH(closedId))
        .expect(401);

      expect(asError(res).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    it('일반 사용자 토큰이면 403 FORBIDDEN 을 반환한다', async () => {
      const res = await request(app.getHttpServer())
        .post(ADMIN_DRAW_PATH(closedId))
        .set('Authorization', `Bearer ${userToken}`)
        .expect(403);

      expect(asError(res).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('이벤트 ID 형식이 숫자가 아니면 400 VALIDATION_FAILED 를 반환한다', async () => {
      const res = await request(app.getHttpServer())
        .post(ADMIN_DRAW_PATH('abc'))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);

      expect(asError(res).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('존재하지 않는 이벤트 ID 이면 404 NOT_FOUND 를 반환한다', async () => {
      const res = await request(app.getHttpServer())
        .post(ADMIN_DRAW_PATH(99999999))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);

      expect(asError(res).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    // 🔴 S15P21A503-469 (감사 RAF-01). 관리자 경로도 같은 파라미터 DTO 를 쓴다 —
    // 네 엔드포인트가 전부 열려 있었고, 이 자리만 빼면 가드가 반쪽이 된다.
    it('🔴 ID 가 BIGINT 를 넘으면 500 이 아니라 같은 404 다', async () => {
      const res = await request(app.getHttpServer())
        .post(ADMIN_DRAW_PATH('9223372036854775808'))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);

      expect(asError(res).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('아직 마감되지 않은 이벤트는 409 RAFFLE_NOT_CLOSED 를 반환한다', async () => {
      const res = await request(app.getHttpServer())
        .post(ADMIN_DRAW_PATH(openId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(409);

      const error = asError(res).error;
      expect(error.code).toBe(ERROR_CODES.RAFFLE_NOT_CLOSED);
      expect(error.message).toBe('아직 응모가 마감되지 않았습니다.');
    });
  });

  describe('정상 추첨 실행 및 감사 로그', () => {
    it('마감된 이벤트를 정상 추첨하고 감사 로그와 당첨자를 저장한다', async () => {
      const res = await request(app.getHttpServer())
        .post(ADMIN_DRAW_PATH(closedId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      const body = asSuccess(res);
      expect(body.success).toBe(true);

      const data = body.data;
      expect(data.id).toBe(closedId.toString());
      expect(data.status).toBe('DRAWN');
      expect(data.totalParticipants).toBe(3);
      expect(data.totalEntries).toBe(45);
      expect(data.totalWinners).toBe(2);

      // 감사 로그 검증
      expect(data.randomValue).toMatch(/^0x[0-9a-f]{64}$/);
      expect(data.formula).toContain('가중 추첨');
      expect(data.drawnAt).toBeDefined();

      // 당첨자 검증 (1인 1당첨)
      const winners = data.winners as Array<{
        userId: string;
        nickname: string;
        rank: number;
      }>;
      expect(winners).toHaveLength(2);
      expect(new Set(winners.map((w) => w.userId)).size).toBe(2);
      expect(winners.every((w) => w.rank === 1)).toBe(true);
      expect(winners.every((w) => typeof w.nickname === 'string')).toBe(true);

      // DB 저장 확인
      const dbEvent = await prisma.raffleEvent.findUniqueOrThrow({
        where: { id: closedId },
      });
      expect(dbEvent.status).toBe('DRAWN');
      expect(dbEvent.randomValue).toBe(data.randomValue);
      expect(dbEvent.formula).toBe(data.formula);
      expect(dbEvent.drawnAt).toBeDefined();

      const dbWinners = await prisma.raffleWinner.findMany({
        where: { raffleEventId: closedId },
      });
      expect(dbWinners).toHaveLength(2);
      expect(dbWinners.every((w) => w.rank === 1)).toBe(true);
    });

    it('이미 추첨이 끝난 이벤트에 다시 추첨을 시도하면 409 RAFFLE_ALREADY_DRAWN 를 반환한다', async () => {
      const res = await request(app.getHttpServer())
        .post(ADMIN_DRAW_PATH(closedId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(409);

      const error = asError(res).error;
      expect(error.code).toBe(ERROR_CODES.RAFFLE_ALREADY_DRAWN);
      expect(error.message).toBe('이미 추첨이 끝난 이벤트입니다.');
    });

    it('참여자가 0명인 마감 이벤트는 당첨자 0명으로 정상 DRAWN 처리된다', async () => {
      const res = await request(app.getHttpServer())
        .post(ADMIN_DRAW_PATH(emptyId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      const data = asSuccess(res).data;
      expect(data.status).toBe('DRAWN');
      expect(data.totalParticipants).toBe(0);
      expect(data.totalWinners).toBe(0);
      expect(data.winners).toEqual([]);
      expect(data.randomValue).toMatch(/^0x[0-9a-f]{64}$/);

      const dbEvent = await prisma.raffleEvent.findUniqueOrThrow({
        where: { id: emptyId },
      });
      expect(dbEvent.status).toBe('DRAWN');

      const dbWinners = await prisma.raffleWinner.findMany({
        where: { raffleEventId: emptyId },
      });
      expect(dbWinners).toHaveLength(0);
    });
  });
});
