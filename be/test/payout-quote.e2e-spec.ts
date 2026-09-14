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
 * 예상 수령액 견적 조회 (S15P21A503-319, Slice 1.4.1).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 1. **네 갈래 구분이 실제 HTTP 로 나오는가** — 완료 기준 ②. 없는 이벤트 404 · 없는 선택지
 *    400 · 마감 409 · 금액 범위 422 가 봉투에 실려 나오는지
 * 2. **쿼리스트링 검증이 도는가** — `optionIndex` 는 문자열로 도착해 `@Type(() => Number)`
 *    변환을 거친다. 목 서비스로는 이 변환이 보이지 않는다
 * 3. **인증 가드가 서 있는가** — 전역 가드라 컨트롤러 코드에 흔적이 없다
 *
 * 체인은 `CHAIN_ADAPTER=mock`(`.env.test`)이라 `previewOdds` 가 항상 산정 불가로 답한다.
 * 그래서 **로컬 개발과 같은 조건**이 되고, 여기서 확인하는 것은 "그때 무엇을 답하는가" 다 —
 * 온체인 값이 실린 계산은 `bets.service.spec.ts` 와 `payout-quote.spec.ts` 가 본다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const QUOTES_PATH = '/api/v1/bets/quotes';

const MEMBER = {
  loginId: 'e2e-quote-user',
  nickname: 'e2e견적일반',
  walletAddress: '0x00000000000000000000000000000000003190a1',
};

const MIN_BET = 1_000n;
const MAX_BET = 100_000n;

/**
 * 이 파일이 만드는 이벤트만 지운다 — 다른 e2e 파일과 DB 를 공유한다.
 *
 * ⚠️ **새 이벤트를 만들면 반드시 여기 등록한다.**
 */
const CHAIN_EVENT_IDS = ['931901', '931902', 'seed-319'];

type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = { success: false; error: { code: string } };

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('예상 수령액 견적 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let userId: bigint;
  /** 베팅을 받는 기본 이벤트. */
  let eventId: bigint;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    await cleanUp();

    const member = await prisma.user.create({
      data: {
        loginId: MEMBER.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: MEMBER.nickname,
        walletAddress: MEMBER.walletAddress,
        address: '서울특별시 강남구 테헤란로 1',
        email: `${MEMBER.loginId}@example.com`,
        phone: '010-0000-0319',
      },
      select: { id: true },
    });
    userId = member.id;

    const logIn = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId: MEMBER.loginId, password: PASSWORD })
      .expect(200);
    token = (logIn.body as { data: { accessToken: string } }).data.accessToken;
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  beforeEach(async () => {
    await removeEvents();
    eventId = await createEvent(CHAIN_EVENT_IDS[0]);
  });

  /**
   * 이 파일이 만든 베팅·이벤트를 지운다.
   *
   * **순서가 있다.** `bets` 와 `betting_options` 의 외래 키가 `ON DELETE RESTRICT` 라
   * 이벤트를 먼저 지우려 하면 제약에 걸린다.
   */
  async function removeEvents(): Promise<void> {
    await prisma.bet.deleteMany({
      where: { walletAddress: MEMBER.walletAddress },
    });
    await prisma.bettingOption.deleteMany({
      where: { event: { chainEventId: { in: CHAIN_EVENT_IDS } } },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: { in: CHAIN_EVENT_IDS } },
    });
  }

  async function cleanUp(): Promise<void> {
    await removeEvents();
    await prisma.user.deleteMany({ where: { loginId: MEMBER.loginId } });
  }

  /**
   * 견적을 낼 수 있는 이벤트를 만든다.
   *
   * 관리자 생성 API 를 쓰지 않는다 — 그쪽은 체인 전송을 거쳐 인덱서가 행을 만든다
   * (S15P21A503-177·178). 견적이 읽는 것은 이 행뿐이다.
   */
  async function createEvent(
    chainEventId: string,
    overrides: { closesAt?: Date; status?: string } = {},
  ): Promise<bigint> {
    const suffix = chainEventId.slice(-4);
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId,
        category: 'KBO',
        title: `e2e 견적 ${chainEventId}`,
        startsAt: new Date(Date.now() + 3_600_000),
        metadataHash: `0x${suffix.padStart(64, '3')}`,
        minBet: MIN_BET,
        maxBet: MAX_BET,
        closesAt: overrides.closesAt ?? new Date(Date.now() + 3_600_000),
        status: overrides.status ?? 'OPEN',
        createdBy: userId,
        chainId: 31337,
        txHash: `0x${suffix.padStart(64, '4')}`,
        logIndex: 0,
        blockNumber: 1n,
        options: {
          create: [0, 1].map((optionIndex) => ({
            optionIndex,
            label: optionIndex === 0 ? '두산 베어스' : 'LG 트윈스',
            chainId: 31337,
            txHash: `0x${suffix.padStart(64, '4')}`,
            logIndex: optionIndex,
            blockNumber: 1n,
          })),
        },
      },
      select: { id: true },
    });
    return event.id;
  }

  /** 인덱서가 확정으로 넘긴 베팅 한 건을 심는다. */
  async function placeConfirmedBet(
    targetEventId: bigint,
    optionIndex: number,
    amount: bigint,
  ): Promise<void> {
    await prisma.bet.create({
      data: {
        eventId: targetEventId,
        walletAddress: MEMBER.walletAddress,
        userId,
        optionIndex,
        amount,
        status: 'CONFIRMED',
        signature: `0x${'5'.repeat(130)}`,
        nonce: `${targetEventId}${optionIndex}`,
        deadline: new Date(Date.now() + 3_600_000),
      },
    });
  }

  // 비로그인은 `null` 로 나타낸다. `undefined` 를 넘기면 기본값(토큰)이 그대로 쓰여
  // **인증 검사가 도는 것처럼 보이는 통과**가 된다.
  function get(query: Record<string, string>, auth: string | null = token) {
    const call = request(app.getHttpServer()).get(QUOTES_PATH).query(query);
    return auth === null ? call : call.set('Authorization', `Bearer ${auth}`);
  }

  /** 기본 이벤트에 대한 정상 요청. 개별 테스트가 필요한 값만 바꾼다. */
  function query(overrides: Record<string, string> = {}) {
    return {
      eventId: eventId.toString(),
      optionIndex: '0',
      amount: '5000',
      ...overrides,
    };
  }

  describe('정상', () => {
    it('아무도 걸지 않은 판의 첫 참여자에게 원금 미만을 답한다', async () => {
      const response = await get(query()).expect(200);

      // 참여자가 나뿐이면 수수료 5% 가 그대로 빠진다. 이것은 컨트랙트의 규칙이다.
      expect(asSuccess(response).data).toMatchObject({
        eventId: eventId.toString(),
        optionIndex: 0,
        amount: '5000',
        available: true,
        expectedPayout: '4750',
        oddsBp: '9500',
      });
    });

    it('요청값을 되울려 늦게 온 응답을 버릴 수 있게 한다', async () => {
      const response = await get(query({ amount: '7000' })).expect(200);

      expect(asSuccess(response).data).toMatchObject({
        optionIndex: 0,
        amount: '7000',
      });
    });

    it('체인이 모르는 풀이 DB 에 있으면 금액을 비운다', async () => {
      // mock 체인은 어떤 이벤트도 모른다. 그 상태에서 DB 풀로만 계산하면 분모가 빠져
      // 터무니없이 후한 숫자가 나온다.
      await placeConfirmedBet(eventId, 0, 20_000n);

      const response = await get(query()).expect(200);

      expect(asSuccess(response).data).toMatchObject({
        available: false,
        expectedPayout: null,
        oddsBp: null,
        oddsBlockNumber: null,
      });
    });

    it('온체인 이벤트가 아니면 금액을 비운다', async () => {
      const seedEventId = await createEvent('seed-319');

      const response = await get(
        query({ eventId: seedEventId.toString() }),
      ).expect(200);

      expect(asSuccess(response).data).toMatchObject({ available: false });
    });
  });

  describe('구분 응답', () => {
    it('없는 경기는 404 다', async () => {
      const response = await get(query({ eventId: '99999999' })).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('없는 선택지는 400 이다', async () => {
      const response = await get(query({ optionIndex: '7' })).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('마감된 경기는 409 다 — 접수 API 와 같은 코드다', async () => {
      const closedEventId = await createEvent(CHAIN_EVENT_IDS[1], {
        closesAt: new Date(Date.now() - 1_000),
      });

      const response = await get(
        query({ eventId: closedEventId.toString() }),
      ).expect(409);

      expect(asError(response).error.code).toBe(ERROR_CODES.BET_EVENT_CLOSED);
    });

    it('금액이 범위 밖이면 422 이고 경계를 함께 알려 준다', async () => {
      const response = await get(query({ amount: '999' })).expect(422);

      expect(asError(response).error).toMatchObject({
        code: ERROR_CODES.BET_AMOUNT_OUT_OF_RANGE,
        details: { minBet: MIN_BET.toString(), maxBet: MAX_BET.toString() },
      });
    });

    it('형식이 틀린 금액은 400 이다', async () => {
      const response = await get(query({ amount: '05000' })).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  it('로그인하지 않으면 401 이다', async () => {
    await get(query(), null).expect(401);
  });
});
