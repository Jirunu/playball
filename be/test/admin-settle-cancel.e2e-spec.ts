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
 * 관리자 결과 확정·취소 (S15P21A503-191, Slice 1.5.1 · 1.5.2).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `betting-events.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 못 보는 것이 넷이다.
 *
 * 1. **전역 인증 가드와 `AdminGuard` 가 실제로 막는가** — 관리자 API 라 열려 있으면
 *    아무나 남의 경기를 정산한다
 * 2. **`ValidationPipe` 가 본문·경로를 실제로 거르는가** — 특히 정의되지 않은 필드를
 *    보냈을 때 400 인지(`forbidNonWhitelisted`)
 * 3. **응답이 봉투에 담겨 나가는가**, 그리고 **상태 코드가 202 인가**
 * 4. **정말로 DB 를 안 바꾸는가** — 목은 "안 불렀다" 까지만 말한다. 실 DB 로 봐야
 *    `status`·`settledAt`·`cancelledAt` 이 그대로인 것이 확인된다
 *
 * 체인은 `CHAIN_ADAPTER=mock`(`.env.test`)이라 실제로 나가지 않는다. 그래서 이 스펙은
 * **인덱서 이후**를 보지 않는다 — 상태 전이는 `settle.integration-spec.ts` 가 본다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const BASE = '/api/v1/admin/betting-events';

const ADMIN = {
  loginId: 'e2e-settle-admin',
  nickname: 'e2e정산관리자',
  walletAddress: '0x00000000000000000000000000000000000e2e91',
  role: 'ADMIN',
};

const MEMBER = {
  loginId: 'e2e-settle-user',
  nickname: 'e2e정산일반',
  walletAddress: '0x00000000000000000000000000000000000e2e90',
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

describe('관리자 결과 확정·취소 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let memberToken: string;
  let adminId: bigint;

  /** 매 테스트에서 새로 만드는 대상 이벤트의 DB id. */
  let eventId: bigint;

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
    // 기본은 "마감도 경기 시작도 지난 OPEN" — 확정과 취소 둘 다 통과하는 상태다.
    // 확정 가드가 둘 다 보므로(S15P21A503-781) 마감만 지난 상태로는 확정이 통과하지 않는다.
    eventId = await seedEvent({
      closesAt: secondsFromNow(-60),
      startsAt: secondsFromNow(-30),
    });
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
        phone: '010-0000-0191',
      },
      select: { id: true },
    });
  }

  /**
   * FK 순서대로 지운다.
   *
   * 확정·취소 요청은 FK 가 없어(S15P21A503-325) 이벤트를 지워도 남는다. `chainEventId` 가
   * UNIQUE 라 지우지 않으면 **다음 테스트의 기록이 조용히 건너뛰어진다** — 두 번째 요청을
   * 덮지 않는 설계라 예외도 나지 않는다.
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
   * **`chainEventId` 는 십진수 문자열이어야 한다** — 서비스가 이 값을 `BigInt` 로 되돌려
   * 컨트랙트에 넘긴다. 실제로도 RPC 어댑터가 `uint256` 을 `toString()` 해서 넣는다.
   */
  async function seedEvent(overrides: {
    closesAt: Date;
    /** 경기 시작. 기본은 실제 관계와 같은 `closesAt + 30분`(= 아직 시작 전)이다. */
    startsAt?: Date;
    status?: string;
    optionCount?: number;
    chainEventId?: string;
  }): Promise<bigint> {
    const projection = {
      chainId: 31337,
      txHash: `0x${'1'.repeat(64)}`,
      logIndex: 0,
      blockNumber: 1n,
    };

    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: overrides.chainEventId ?? '42',
        category: 'KBO',
        title: '9/5 두산 vs LG',
        description: null,
        startsAt:
          overrides.startsAt ??
          new Date(overrides.closesAt.getTime() + 1_800_000),
        metadataHash: `0x${'f'.repeat(64)}`,
        minBet: 1000n,
        maxBet: 100000n,
        closesAt: overrides.closesAt,
        status: overrides.status ?? 'OPEN',
        createdBy: adminId,
        ...projection,
      },
      select: { id: true },
    });

    const labels = ['두산 베어스', 'LG 트윈스'];
    await prisma.bettingOption.createMany({
      data: labels
        .slice(0, overrides.optionCount ?? labels.length)
        .map((label, optionIndex) => ({
          eventId: event.id,
          optionIndex,
          label,
          ...projection,
        })),
    });

    return event.id;
  }

  /** 지금부터 초 단위로 떨어진 시각. 고정 시각을 쓰면 시간이 지나 과거가 된다. */
  function secondsFromNow(seconds: number): Date {
    return new Date(Date.now() + seconds * 1000);
  }

  function settle(
    token: string | undefined,
    id: bigint | string = eventId,
    payload: Record<string, unknown> = { winningOptionIndex: 0 },
  ) {
    const call = request(app.getHttpServer())
      .post(`${BASE}/${id.toString()}/settlement`)
      .send(payload);
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  function cancel(token: string | undefined, id: bigint | string = eventId) {
    const call = request(app.getHttpServer()).post(
      `${BASE}/${id.toString()}/cancellation`,
    );
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  /** 확정·취소가 건드리면 안 되는 컬럼들. */
  async function finalizationColumns() {
    return prisma.bettingEvent.findUnique({
      where: { id: eventId },
      select: {
        status: true,
        winningOptionIndex: true,
        settledAt: true,
        cancelledAt: true,
      },
    });
  }

  describe('관리자만 부를 수 있다', () => {
    it('토큰이 없으면 401 이다', async () => {
      const settleResponse = await settle(undefined).expect(401);
      const cancelResponse = await cancel(undefined).expect(401);

      expect(asError(settleResponse).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
      expect(asError(cancelResponse).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    // 인증은 통과하는데 인가에서 막히는 경로다. 이 줄이 없으면 일반 회원이 경기를 정산한다.
    it('일반 회원이면 403 FORBIDDEN 이다', async () => {
      const settleResponse = await settle(memberToken).expect(403);
      const cancelResponse = await cancel(memberToken).expect(403);

      expect(asError(settleResponse).error.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(asError(cancelResponse).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });
  });

  describe('확정에 성공하면', () => {
    it('202 로 chainId·txHash·nonce 를 돌려준다 — nonce 는 문자열이다', async () => {
      const response = await settle(adminToken).expect(202);
      const data = asSuccess(response).data;

      expect(typeof data.chainId).toBe('number');
      expect(typeof data.txHash).toBe('string');
      expect(typeof data.nonce).toBe('string');
    });

    // 티켓 완료 기준 그 자체다: "DB 상태 전이는 인덱서 로그 확인 후에만 일어난다".
    it('이벤트 상태를 바꾸지 않는다', async () => {
      const before = await finalizationColumns();

      await settle(adminToken).expect(202);

      expect(await finalizationColumns()).toEqual(before);
      expect(before).toMatchObject({
        status: 'OPEN',
        winningOptionIndex: null,
        settledAt: null,
        cancelledAt: null,
      });
    });
  });

  describe('취소에 성공하면', () => {
    it('202 로 접수증을 돌려준다', async () => {
      const response = await cancel(adminToken).expect(202);

      expect(typeof asSuccess(response).data.txHash).toBe('string');
    });

    it('이벤트 상태를 바꾸지 않는다', async () => {
      const before = await finalizationColumns();

      await cancel(adminToken).expect(202);

      expect(await finalizationColumns()).toEqual(before);
    });

    // 경기 연기·우천 취소는 마감 전에 결정된다. 컨트랙트도 이 경우를 허용한다.
    it('아직 마감되지 않은 경기도 취소된다', async () => {
      await clearEvents();
      eventId = await seedEvent({ closesAt: secondsFromNow(3600) });

      await cancel(adminToken).expect(202);
    });
  });

  /**
   * 요청 사실 기록 (S15P21A503-325).
   *
   * 유닛은 "무엇을 인자로 불렀나" 까지만 본다. **UNIQUE 제약이 실제로 두 번째 요청을
   * 막는가**는 실 DB 라야 확인된다.
   */
  describe('전송한 요청을 남긴다', () => {
    /** 대상 이벤트의 요청 행. 없으면 `null`. */
    async function storedRequest() {
      return prisma.eventFinalizationRequest.findUnique({
        where: { chainEventId: '42' },
      });
    }

    it('확정 요청은 접수증과 같은 해시·논스로 남는다', async () => {
      const response = await settle(adminToken, eventId, {
        winningOptionIndex: 1,
      }).expect(202);
      const receipt = asSuccess(response).data;

      expect(await storedRequest()).toMatchObject({
        chainEventId: '42',
        kind: 'SETTLE',
        winningOptionIndex: 1,
        chainId: receipt.chainId,
        txHash: receipt.txHash,
        nonce: Number(receipt.nonce),
      });
    });

    it('취소 요청은 winningOptionIndex 가 null 이다', async () => {
      await cancel(adminToken).expect(202);

      expect(await storedRequest()).toMatchObject({
        kind: 'CANCEL',
        winningOptionIndex: null,
      });
    });

    // 관리자 지갑은 논스를 순차 배정하므로 결과를 정하는 것은 언제나 첫 트랜잭션이다.
    // 마지막 해시로 덮으면 체인에 물어볼 대상을 틀리게 알려주게 된다.
    it('두 번 보내도 첫 요청이 그대로 남고 접수증은 두 번째 것이 나간다', async () => {
      const first = asSuccess(await settle(adminToken).expect(202)).data;
      const second = asSuccess(await settle(adminToken).expect(202)).data;

      expect(second.nonce).not.toBe(first.nonce);
      expect(await storedRequest()).toMatchObject({
        nonce: Number(first.nonce),
      });
    });

    // 전송이 안 됐는데 기록이 남으면 관리자가 보낸 적 없는 해시를 체인에 묻게 된다.
    it('전송 전에 걸러진 요청은 남기지 않는다', async () => {
      await settle(adminToken, eventId, { winningOptionIndex: 9 }).expect(422);

      expect(await storedRequest()).toBeNull();
    });
  });

  describe('종결된 경기는 더 손댈 수 없다', () => {
    it.each(['SETTLED', 'CANCELLED'])(
      '%s 상태면 확정·취소 둘 다 409 EVENT_ALREADY_FINALIZED 다',
      async (status) => {
        await clearEvents();
        eventId = await seedEvent({ closesAt: secondsFromNow(-60), status });

        const settleResponse = await settle(adminToken).expect(409);
        const cancelResponse = await cancel(adminToken).expect(409);

        expect(asError(settleResponse).error.code).toBe(
          ERROR_CODES.EVENT_ALREADY_FINALIZED,
        );
        expect(asError(cancelResponse).error.code).toBe(
          ERROR_CODES.EVENT_ALREADY_FINALIZED,
        );
      },
    );
  });

  describe('마감 전에는 확정할 수 없다', () => {
    it('온체인 마감 전이면 409 EVENT_NOT_CLOSED 다', async () => {
      await clearEvents();
      eventId = await seedEvent({ closesAt: secondsFromNow(3600) });

      const response = await settle(adminToken).expect(409);

      expect(asError(response).error.code).toBe(ERROR_CODES.EVENT_NOT_CLOSED);
    });

    // 목록·상세는 이 구간을 이미 CLOSED 로 보여준다. 그래도 컨트랙트는 아직 안 받는다.
    it('화면 마감은 지났지만 온체인 마감 전이면 여전히 409 다', async () => {
      await clearEvents();
      // `.env.test` 의 여유 구간(15초)보다 가까운 미래.
      eventId = await seedEvent({ closesAt: secondsFromNow(5) });

      const response = await settle(adminToken).expect(409);

      expect(asError(response).error.code).toBe(ERROR_CODES.EVENT_NOT_CLOSED);
    });
  });

  /**
   * 경기 시작 전 확정 차단 (S15P21A503-781).
   *
   * `closesAt = startsAt − 30분` 이라 마감만 보던 때는 **결과가 나오기 30분 전부터** 승리
   * 선택지를 박을 수 있었다. 두 요청이 같은 이벤트에서 갈리는 것이 이 티켓의 완료 기준이라
   * 응답 계약으로 못 박는다.
   */
  describe('경기 시작 전에는 확정만 막는다', () => {
    beforeEach(async () => {
      await clearEvents();
      eventId = await seedEvent({
        closesAt: secondsFromNow(-60),
        startsAt: secondsFromNow(1800),
      });
    });

    it('확정 요청은 409 EVENT_NOT_STARTED 다', async () => {
      const response = await settle(adminToken).expect(409);

      expect(asError(response).error.code).toBe(ERROR_CODES.EVENT_NOT_STARTED);
    });

    // 우천 취소·연기가 결정되는 구간이 바로 여기다. 같이 막으면 할 수 있는 일이 없어진다.
    it('같은 이벤트의 취소 요청은 그대로 접수된다', async () => {
      await cancel(adminToken).expect(202);
    });
  });

  describe('요청 값을 거른다', () => {
    it('선언되지 않은 선택지 번호는 422 EVENT_INVALID_OPTION 이다', async () => {
      const response = await settle(adminToken, eventId, {
        winningOptionIndex: 2,
      }).expect(422);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.EVENT_INVALID_OPTION,
      );
    });

    it.each([
      ['본문이 비었다', {}],
      ['정수가 아니다', { winningOptionIndex: '0' }],
      ['음수다', { winningOptionIndex: -1 }],
      ['정의되지 않은 필드가 있다', { winningOptionIndex: 0, reason: '우천' }],
    ])('%s 면 400 VALIDATION_FAILED 다', async (_, payload) => {
      const response = await settle(adminToken, eventId, payload).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it.each(['abc', '0', '007'])(
      'id 가 %s 면 400 VALIDATION_FAILED 다',
      async (id) => {
        const response = await settle(adminToken, id).expect(400);

        expect(asError(response).error.code).toBe(
          ERROR_CODES.VALIDATION_FAILED,
        );
      },
    );
  });

  // 로컬 시드(`be/prisma/seed.ts`)가 `seed-1` 같은 값을 직접 넣는다. 수동 확인에서 그 줄에
  // 취소를 걸었더니 `BigInt('seed-1')` 이 던져 500 이 나갔다.
  describe('체인에서 오지 않은 줄은 409 다', () => {
    it('chainEventId 가 십진수가 아니면 409 EVENT_NOT_ON_CHAIN 이다 — 500 이 아니다', async () => {
      await clearEvents();
      eventId = await seedEvent({
        closesAt: secondsFromNow(-60),
        chainEventId: 'seed-1',
      });

      const settleResponse = await settle(adminToken).expect(409);
      const cancelResponse = await cancel(adminToken).expect(409);

      expect(asError(settleResponse).error.code).toBe(
        ERROR_CODES.EVENT_NOT_ON_CHAIN,
      );
      expect(asError(cancelResponse).error.code).toBe(
        ERROR_CODES.EVENT_NOT_ON_CHAIN,
      );
    });
  });

  describe('없는 경기는 404 다', () => {
    it('그 id 의 이벤트가 없으면 404 NOT_FOUND 다', async () => {
      const missing = (eventId + 1000n).toString();

      const settleResponse = await settle(adminToken, missing).expect(404);
      const cancelResponse = await cancel(adminToken, missing).expect(404);

      expect(asError(settleResponse).error.code).toBe(ERROR_CODES.NOT_FOUND);
      expect(asError(cancelResponse).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    // 형식은 정수라 400 이 아니다. 가리킬 수 있는 행이 없다는 결론은 조회 실패와 같다.
    it('BIGINT 범위를 넘는 id 도 404 다', async () => {
      const tooLarge = (2n ** 63n).toString();

      await settle(adminToken, tooLarge).expect(404);
      await cancel(adminToken, tooLarge).expect(404);
    });
  });
});
