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
 * 응모 추첨 결과 조회 (Slice 2.5.1 / S15P21A503-204).
 *
 * 실 DB(`db-test`, 5443)에서 추첨 전 이벤트 차단, 비로그인 공개 조회,
 * 당첨자/낙첨자/미참여자 개인별 결과(당첨 확정 정보 은닉) 조회를 검증한다.
 */

const PASSWORD = 'password1234!';
const RESULT_PATH = (id: string | bigint | number) =>
  `/api/v1/raffle-events/${id}/result`;

const ADMIN = {
  loginId: 'e2e-result-admin',
  nickname: 'e2e결과관리자',
  walletAddress: '0x00000000000000000000000000000000000e2er1',
  role: 'ADMIN',
};

const WINNER_USER = {
  loginId: 'e2e-result-winner',
  nickname: 'e2e당첨유저',
  walletAddress: '0x00000000000000000000000000000000000e2er2',
  role: 'USER',
};

const LOSER_USER = {
  loginId: 'e2e-result-loser',
  nickname: 'e2e낙첨유저',
  walletAddress: '0x00000000000000000000000000000000000e2er3',
  role: 'USER',
};

const NON_PARTICIPANT = {
  loginId: 'e2e-result-non',
  nickname: 'e2e미참여유저',
  walletAddress: '0x00000000000000000000000000000000000e2er4',
  role: 'USER',
};

const DRAWN_TITLE = 'e2e 결과 추첨완료 이벤트';
const OPEN_TITLE = 'e2e 결과 진행중 이벤트';
const EMPTY_DRAWN_TITLE = 'e2e 결과 무참여 추첨완료 이벤트';
const TITLES = [DRAWN_TITLE, OPEN_TITLE, EMPTY_DRAWN_TITLE];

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

describe('응모 추첨 결과 조회 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let winnerToken: string;
  let loserToken: string;
  let nonParticipantToken: string;
  let adminId: bigint;
  let winnerId: bigint;
  let loserId: bigint;
  let drawnId: bigint;
  let openId: bigint;
  let emptyDrawnId: bigint;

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
    winnerId = (await seedUser(WINNER_USER)).id;
    loserId = (await seedUser(LOSER_USER)).id;
    await seedUser(NON_PARTICIPANT);

    winnerToken = await issueToken(WINNER_USER.loginId);
    loserToken = await issueToken(LOSER_USER.loginId);
    nonParticipantToken = await issueToken(NON_PARTICIPANT.loginId);

    // 1. 추첨 완료된 이벤트 (DRAWN)
    drawnId = await seedDrawnEvent(DRAWN_TITLE, 1);

    // winner 는 2회 투입(총 30장), loser 는 1회 투입(10장)
    await seedEntry(drawnId, winnerId, 'seed-result-entry-1', 20);
    await seedEntry(drawnId, winnerId, 'seed-result-entry-2', 10);
    await seedEntry(drawnId, loserId, 'seed-result-entry-3', 10);

    // winnerId 만 당첨자로 등록
    await prisma.raffleWinner.create({
      data: {
        raffleEventId: drawnId,
        userId: winnerId,
        rank: 1,
      },
    });

    // 2. 추첨 전 진행 중인 이벤트 (OPEN)
    openId = await seedOpenEvent(OPEN_TITLE);

    // 3. 참여자 0명인 추첨 완료 이벤트 (DRAWN, 당첨자 없음)
    emptyDrawnId = await seedDrawnEvent(EMPTY_DRAWN_TITLE, 1);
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
        phone: '010-9999-8888',
        mileageBalance: 10000n,
      },
      select: { id: true },
    });
  }

  async function seedDrawnEvent(
    title: string,
    prizeQuantity: number,
  ): Promise<bigint> {
    const created = await prisma.raffleEvent.create({
      data: {
        title,
        opensAt: hoursFromNow(-72),
        closesAt: hoursFromNow(-24),
        entryPrice: 100n,
        status: 'DRAWN',
        randomValue: `0x${'b2'.repeat(32)}`,
        formula:
          '가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)',
        drawnAt: hoursFromNow(-23),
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

  async function seedOpenEvent(title: string): Promise<bigint> {
    const created = await prisma.raffleEvent.create({
      data: {
        title,
        opensAt: hoursFromNow(-24),
        closesAt: hoursFromNow(24),
        entryPrice: 100n,
        status: 'OPEN',
        createdBy: adminId,
        prizes: {
          create: {
            rank: 1,
            name: `${title} 상품`,
            quantity: 1,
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
          in: [
            ADMIN.loginId,
            WINNER_USER.loginId,
            LOSER_USER.loginId,
            NON_PARTICIPANT.loginId,
          ],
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

  describe('예외 및 유효성 검증', () => {
    it('이벤트 ID 형식이 숫자가 아니면 400 VALIDATION_FAILED 를 반환한다', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH('abc'))
        .expect(400);

      expect(asError(res).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('존재하지 않는 이벤트 ID 이면 404 NOT_FOUND 를 반환한다', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH(99999999))
        .expect(404);

      expect(asError(res).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    // 🔴 S15P21A503-469 (감사 RAF-01). 형식은 통과하지만 BIGINT 컬럼에 안 들어가는 값이다.
    // 가드가 없으면 드라이버가 던져 **500** 이 나갔다. 위 404 와 **응답이 같아야** 한다 —
    // 다르면 그 차이만으로 ID 대의 존재 여부가 새어 나간다.
    it('🔴 ID 가 BIGINT 를 넘으면 500 이 아니라 같은 404 다', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH('9223372036854775808'))
        .expect(404);

      expect(asError(res).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('BIGINT 상한 그 자체는 통과해 같은 404 가 된다 — 경계는 포함이다', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH('9223372036854775807'))
        .expect(404);

      expect(asError(res).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('추첨 전(OPEN 등)인 이벤트의 결과 조회는 409 RAFFLE_NOT_DRAWN 를 반환한다', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH(openId))
        .expect(409);

      const error = asError(res).error;
      expect(error.code).toBe(ERROR_CODES.RAFFLE_NOT_DRAWN);
      expect(error.message).toBe('아직 추첨이 진행되지 않은 이벤트입니다.');
    });

    it('잘못되거나 위조된 토큰을 보내면 401 UNAUTHORIZED 를 반환한다', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH(drawnId))
        .set('Authorization', 'Bearer invalid-token')
        .expect(401);

      expect(asError(res).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });
  });

  describe('정상 결과 조회', () => {
    it('비로그인 사용자는 당첨자 명단을 보고 myResult 는 null 이다', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH(drawnId))
        .expect(200);

      const body = asSuccess(res);
      expect(body.success).toBe(true);

      const data = body.data;
      expect(data.id).toBe(drawnId.toString());
      expect(data.status).toBe('DRAWN');
      expect(data.totalEntries).toBe(40);
      expect(data.totalWinners).toBe(1);

      // 공개 당첨자 명단 (닉네임만 노출, 민감정보 없음)
      const winners = data.winners as Array<{ rank: number; nickname: string }>;
      expect(winners).toEqual([{ rank: 1, nickname: WINNER_USER.nickname }]);
      expect(data.myResult).toBeNull();

      // 감사 로그 노출 확인
      expect(data.randomValue).toBe(`0x${'b2'.repeat(32)}`);
      expect(data.formula).toContain('가중 추첨');
      expect(data.drawnAt).toBeDefined();
    });

    it('당첨자는 isWinner true 이고 prize 에 상품 정보가 실린다', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH(drawnId))
        .set('Authorization', `Bearer ${winnerToken}`)
        .expect(200);

      const data = asSuccess(res).data;
      expect(data.myResult).toEqual({
        isEntered: true,
        myEntries: 30,
        isWinner: true,
        prize: {
          rank: 1,
          name: `${DRAWN_TITLE} 상품`,
        },
      });
    });

    it('낙첨자는 isWinner false 이고 prize 는 null 이다 (당첨 확정 정보 은닉)', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH(drawnId))
        .set('Authorization', `Bearer ${loserToken}`)
        .expect(200);

      const data = asSuccess(res).data;
      expect(data.myResult).toEqual({
        isEntered: true,
        myEntries: 10,
        isWinner: false,
        prize: null,
      });
    });

    it('미참여자는 isEntered false 이고 prize 는 null 이다 (당첨 확정 정보 은닉)', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH(drawnId))
        .set('Authorization', `Bearer ${nonParticipantToken}`)
        .expect(200);

      const data = asSuccess(res).data;
      expect(data.myResult).toEqual({
        isEntered: false,
        myEntries: 0,
        isWinner: false,
        prize: null,
      });
    });

    it('참여자가 0명인 추첨 완료 이벤트는 200 OK 와 함께 빈 당첨자 목록을 돌려준다', async () => {
      const res = await request(app.getHttpServer())
        .get(RESULT_PATH(emptyDrawnId))
        .expect(200);

      const data = asSuccess(res).data;
      expect(data.status).toBe('DRAWN');
      expect(data.totalEntries).toBe(0);
      expect(data.totalWinners).toBe(0);
      expect(data.winners).toEqual([]);
    });
  });
});
