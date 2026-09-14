import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';

/**
 * 응모 투입 (Slice 2.3.1 · 2.3.2).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `raffle-entries.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 못 보는 것이 넷이다.
 *
 * 1. **잔액이 실제로 줄어드는가** — 목은 `updateMany` 호출 모양만 본다
 * 2. **차감과 적립이 정말 한 트랜잭션인가** — 실패했을 때 되감기는지는 실 DB 라야 보인다
 * 3. **`-201` 조회의 집계가 따라 오르는가** — 두 모듈의 접합부다
 * 4. **가드와 `ValidationPipe` 가 실제로 막는가**
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const PASSWORD = 'password1234!';
const EVENTS_PATH = '/api/v1/raffle-events';

const ADMIN = {
  loginId: 'e2e-entry-admin',
  nickname: 'e2e투입관리자',
  walletAddress: '0x00000000000000000000000000000000000e2ea1',
  role: 'ADMIN',
};

const MEMBER = {
  loginId: 'e2e-entry-user',
  nickname: 'e2e투입일반',
  walletAddress: '0x00000000000000000000000000000000000e2ea2',
  role: 'USER',
};

const OTHER = {
  loginId: 'e2e-entry-other',
  nickname: 'e2e투입타인',
  walletAddress: '0x00000000000000000000000000000000000e2ea3',
  role: 'USER',
};

const OPEN_TITLE = 'e2e 투입 진행 중';
const CLOSED_TITLE = 'e2e 투입 마감';
const UPCOMING_TITLE = 'e2e 투입 시작 전';
/** 단가 1 짜리 이벤트. 잔액 검사를 통과한 채 큰 수량이 컬럼까지 가는 경로를 만든다 (S15P21A503-469). */
const CHEAP_TITLE = 'e2e 투입 단가1';
const TITLES = [OPEN_TITLE, CLOSED_TITLE, UPCOMING_TITLE, CHEAP_TITLE];

/** 1엔트리 100. 회원 잔액 1000 이라 10 엔트리까지 넣을 수 있다. */
const ENTRY_PRICE = 100n;
const START_BALANCE = 1000n;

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

describe('응모 투입 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let memberToken: string;
  let otherToken: string;
  let adminId: bigint;
  let memberId: bigint;
  let openId: bigint;
  let closedId: bigint;
  let upcomingId: bigint;
  let cheapId: bigint;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    await cleanUp();

    adminId = (await seedUser(ADMIN, 0n)).id;
    memberId = (await seedUser(MEMBER, START_BALANCE)).id;
    await seedUser(OTHER, START_BALANCE);

    memberToken = await issueToken(MEMBER.loginId);
    otherToken = await issueToken(OTHER.loginId);

    openId = await seedEvent(OPEN_TITLE, hoursFromNow(-1), hoursFromNow(24));
    closedId = await seedEvent(
      CLOSED_TITLE,
      hoursFromNow(-48),
      hoursFromNow(-24),
    );
    upcomingId = await seedEvent(
      UPCOMING_TITLE,
      hoursFromNow(24),
      hoursFromNow(48),
    );
    cheapId = await seedEvent(
      CHEAP_TITLE,
      hoursFromNow(-1),
      hoursFromNow(24),
      1n,
    );
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  // 잔액과 엔트리를 매번 되돌린다. 앞선 테스트의 차감이 남으면 잔액 단언이 흔들린다.
  beforeEach(async () => {
    await prisma.raffleEntry.deleteMany({
      where: { raffleEventId: { in: [openId, closedId, upcomingId, cheapId] } },
    });
    await prisma.user.update({
      where: { id: memberId },
      data: { mileageBalance: START_BALANCE },
    });
  });

  async function seedUser(user: typeof ADMIN, mileage: bigint) {
    return prisma.user.create({
      data: {
        loginId: user.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: user.nickname,
        role: user.role,
        walletAddress: user.walletAddress,
        address: '서울특별시 강남구 테헤란로 1',
        email: `${user.loginId}@example.com`,
        phone: '010-0000-0202',
        mileageBalance: mileage,
      },
      select: { id: true },
    });
  }

  async function seedEvent(
    title: string,
    opensAt: Date,
    closesAt: Date,
    entryPrice: bigint = ENTRY_PRICE,
  ): Promise<bigint> {
    const created = await prisma.raffleEvent.create({
      data: {
        title,
        opensAt,
        closesAt,
        entryPrice,
        status: 'OPEN',
        createdBy: adminId,
        prizes: { create: { rank: 1, name: 'e2e 상품', quantity: 1 } },
      },
    });
    return created.id;
  }

  async function cleanUp(): Promise<void> {
    await prisma.raffleEntry.deleteMany({
      where: { raffleEvent: { title: { in: TITLES } } },
    });
    await prisma.rafflePrize.deleteMany({
      where: { raffleEvent: { title: { in: TITLES } } },
    });
    await prisma.raffleEvent.deleteMany({ where: { title: { in: TITLES } } });
    await prisma.user.deleteMany({
      where: {
        loginId: { in: [ADMIN.loginId, MEMBER.loginId, OTHER.loginId] },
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

  function enter(
    eventId: bigint,
    payload: Record<string, unknown>,
    token?: string,
  ) {
    const call = request(app.getHttpServer())
      .post(`${EVENTS_PATH}/${eventId.toString()}/entries`)
      .send(payload);
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  async function mileageOf(id: bigint): Promise<bigint> {
    const found = await prisma.user.findUniqueOrThrow({
      where: { id },
      select: { mileageBalance: true },
    });
    return found.mileageBalance;
  }

  describe('투입에 성공하면', () => {
    it('201 로 차감된 잔액을 돌려준다', async () => {
      const response = await enter(
        openId,
        { requestId: randomUUID(), quantity: 3 },
        memberToken,
      ).expect(201);

      const data = asSuccess(response).data;
      expect(data.quantity).toBe(3);
      expect(data.spentMileage).toBe('300');
      // 투입은 즉시 확정이라 응답의 잔액이 곧 최신 잔액이다.
      expect(data.myMileageBalance).toBe('700');
      expect(data.myEntries).toBe(3);
    });

    it('DB 잔액이 실제로 줄어든다', async () => {
      await enter(
        openId,
        { requestId: randomUUID(), quantity: 2 },
        memberToken,
      ).expect(201);

      expect(await mileageOf(memberId)).toBe(800n);
    });

    it('같은 이벤트에 여러 번 넣을 수 있다', async () => {
      // UNIQUE(raffleEventId, userId) 가 없는 것이 의도다.
      await enter(
        openId,
        { requestId: randomUUID(), quantity: 2 },
        memberToken,
      ).expect(201);
      const second = await enter(
        openId,
        { requestId: randomUUID(), quantity: 3 },
        memberToken,
      ).expect(201);

      expect(asSuccess(second).data.myEntries).toBe(5);
      expect(await mileageOf(memberId)).toBe(500n);
    });

    // 두 모듈의 접합부다. -201 이 SUM(quantity) 로 세는지 여기서 드러난다.
    it('조회 API 의 집계가 따라 오른다', async () => {
      await enter(
        openId,
        { requestId: randomUUID(), quantity: 2 },
        memberToken,
      ).expect(201);
      await enter(
        openId,
        { requestId: randomUUID(), quantity: 3 },
        memberToken,
      ).expect(201);

      const detail = await request(app.getHttpServer())
        .get(`${EVENTS_PATH}/${openId.toString()}`)
        .set('Authorization', `Bearer ${memberToken}`)
        .expect(200);

      // 줄 수는 2 인데 합계는 5 다.
      expect(asSuccess(detail).data.totalEntries).toBe(5);
      expect(asSuccess(detail).data.myEntries).toBe(5);
    });
  });

  describe('멱등 재시도', () => {
    /**
     * **이 검사가 이 파일에서 가장 중요하다.**
     *
     * 네트워크가 끊겨 응답을 못 받은 화면이 그대로 다시 보내는 상황이다.
     * 이중 차감이 나면 사용자 자산이 사라진다.
     */
    it('같은 requestId 를 다시 보내도 두 번 차감되지 않는다', async () => {
      const requestId = randomUUID();

      const first = await enter(
        openId,
        { requestId, quantity: 3 },
        memberToken,
      ).expect(201);
      const retry = await enter(
        openId,
        { requestId, quantity: 3 },
        memberToken,
      ).expect(201);

      expect(asSuccess(retry).data.id).toBe(asSuccess(first).data.id);
      expect(await mileageOf(memberId)).toBe(700n);
      expect(
        await prisma.raffleEntry.count({ where: { raffleEventId: openId } }),
      ).toBe(1);
    });

    it('잔액이 모자라도 재시도는 성공한다', async () => {
      const requestId = randomUUID();

      // 잔액을 전부 쓴다.
      await enter(openId, { requestId, quantity: 10 }, memberToken).expect(201);
      expect(await mileageOf(memberId)).toBe(0n);

      // 차감이 선조회보다 앞에 있으면 여기서 422 가 난다.
      await enter(openId, { requestId, quantity: 10 }, memberToken).expect(201);
    });

    it('남이 쓴 requestId 면 409 다', async () => {
      const requestId = randomUUID();
      await enter(openId, { requestId, quantity: 2 }, memberToken).expect(201);

      const response = await enter(
        openId,
        { requestId, quantity: 2 },
        otherToken,
      ).expect(409);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.RAFFLE_REQUEST_ID_REUSED,
      );
    });

    it('같은 키로 수량을 바꿔 보내면 409 다', async () => {
      const requestId = randomUUID();
      await enter(openId, { requestId, quantity: 2 }, memberToken).expect(201);

      await enter(openId, { requestId, quantity: 5 }, memberToken).expect(409);
      // 앞선 차감만 남아야 한다.
      expect(await mileageOf(memberId)).toBe(800n);
    });
  });

  describe('투입할 수 없는 상태', () => {
    it('마감된 이벤트는 409 다', async () => {
      const response = await enter(
        closedId,
        { requestId: randomUUID(), quantity: 1 },
        memberToken,
      ).expect(409);

      expect(asError(response).error.code).toBe(ERROR_CODES.RAFFLE_CLOSED);
      // 거절됐으면 차감도 없어야 한다.
      expect(await mileageOf(memberId)).toBe(START_BALANCE);
    });

    it('아직 시작 전이면 409 다', async () => {
      await enter(
        upcomingId,
        { requestId: randomUUID(), quantity: 1 },
        memberToken,
      ).expect(409);
    });

    it('마일리지가 모자라면 422 이고 아무것도 남지 않는다', async () => {
      const response = await enter(
        openId,
        { requestId: randomUUID(), quantity: 11 },
        memberToken,
      ).expect(422);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.UNPROCESSABLE_ENTITY,
      );
      // 트랜잭션이 되감겼는지 — 잔액도 엔트리도 그대로여야 한다.
      expect(await mileageOf(memberId)).toBe(START_BALANCE);
      expect(
        await prisma.raffleEntry.count({ where: { raffleEventId: openId } }),
      ).toBe(0);
    });

    it('없는 이벤트는 404 다', async () => {
      await enter(
        99999999n,
        { requestId: randomUUID(), quantity: 1 },
        memberToken,
      ).expect(404);
    });
  });

  describe('인증과 검증', () => {
    it('비로그인이면 401 이다', async () => {
      const response = await enter(openId, {
        requestId: randomUUID(),
        quantity: 1,
      }).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    it('requestId 가 UUID 가 아니면 400 이다', async () => {
      await enter(
        openId,
        { requestId: 'not-a-uuid', quantity: 1 },
        memberToken,
      ).expect(400);
    });

    it('quantity 가 1 미만이면 400 이다', async () => {
      await enter(
        openId,
        { requestId: randomUUID(), quantity: 0 },
        memberToken,
      ).expect(400);
    });

    // forbidNonWhitelisted 다 — 오타를 조용히 삼키지 않는다.
    it('정의되지 않은 필드를 보내면 400 이다', async () => {
      await enter(
        openId,
        { requestId: randomUUID(), quantity: 1, userId: '1' },
        memberToken,
      ).expect(400);
    });
  });

  /**
   * 컬럼이 담을 수 없는 값에 5xx 를 주지 않는다 (S15P21A503-469, 감사 RAF-01 · RAF-04).
   *
   * ## 왜 형식 검사만으로는 못 막나
   *
   * `{id}` 는 `@Matches(/^[1-9]\d*$/)` 로, `quantity` 는 `@IsInt() @Min(1)` 로 **형식만**
   * 본다. 둘 다 통과한 값이 컬럼 범위를 넘으면 드라이버가 던져 **500** 이 나가고,
   * `fe/src/app/api/client.ts` 는 그것을 공용 `INTERNAL_ERROR` 문구로 바꾼다 — 화면은
   * 무엇을 고쳐야 할지 알 수 없다.
   *
   * ## 응답 코드가 둘로 갈리는 이유
   *
   * `common/bigint-range.ts` 가 정해 두었다 — **경로 `id` 는 404**(*"그런 줄이 존재할 수
   * 없다"* = 조회 실패와 결론이 같다), **입력 값은 400**(담을 수 없는 값을 보낸 오류).
   */
  describe('컬럼 범위를 넘는 입력 (S15P21A503-469)', () => {
    /** `BIGINT` 최댓값 + 1. 자릿수는 19 로 같아서 자릿수 검사로는 못 막는다. */
    const OVER_BIGINT = '9223372036854775808';
    /** 경계 그 자체. 이쪽은 통과해서 "그런 이벤트 없음" 404 가 되어야 한다. */
    const MAX_BIGINT_ID = '9223372036854775807';

    function enterRaw(rawId: string, payload: Record<string, unknown>) {
      return request(app.getHttpServer())
        .post(`${EVENTS_PATH}/${rawId}/entries`)
        .set('Authorization', `Bearer ${memberToken}`)
        .send(payload);
    }

    it('🔴 BIGINT 를 넘는 {id} 는 500 이 아니라 404 다', async () => {
      const response = await enterRaw(OVER_BIGINT, {
        requestId: randomUUID(),
        quantity: 1,
      }).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('BIGINT 상한 그 자체는 통과해 같은 404 가 된다 — 경계는 포함이다', async () => {
      // 통과해서 조회까지 가고, 그런 이벤트가 없어서 404 다. 가드가 만든 404 와
      // 응답 모양이 같아야 "존재 여부를 흘리지 않는다" 가 성립한다.
      const response = await enterRaw(MAX_BIGINT_ID, {
        requestId: randomUUID(),
        quantity: 1,
      }).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('🔴 quantity 상한을 넘기면 400 이다', async () => {
      await enter(
        openId,
        { requestId: randomUUID(), quantity: 10_001 },
        memberToken,
      ).expect(400);
    });

    it('quantity 상한 그 자체는 형식 검사를 통과한다 — 경계는 포함이다', async () => {
      // 잔액(1000)으로는 못 사므로 422 다. **400 이 아닌 것**이 확인하려는 바다 —
      // 상한 검사에 걸리지 않고 도메인 판정까지 갔다는 뜻이다.
      await enter(
        openId,
        { requestId: randomUUID(), quantity: 10_000 },
        memberToken,
      ).expect(422);
    });

    it('🔴 잔액이 충분해도 Int 컬럼을 넘기는 quantity 는 500 이 아니라 400 이다', async () => {
      // 감사 RAF-04 가 지목한 경로다. 단가가 1 이고 잔액이 넉넉하면
      // `mileageBalance >= cost` 를 통과해 `raffleEntry.create` 까지 가는데,
      // 거기 `quantity` 는 Int(int32) 다 — 30억을 넣으려다 던진다.
      await prisma.user.update({
        where: { id: memberId },
        data: { mileageBalance: 5_000_000_000n },
      });

      await enter(
        cheapId,
        { requestId: randomUUID(), quantity: 3_000_000_000 },
        memberToken,
      ).expect(400);

      // 차감이 남지 않았는지도 본다 — 트랜잭션이 되감겨야 한다.
      expect(await mileageOf(memberId)).toBe(5_000_000_000n);
    });
  });
});
