import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { computeMetadataHash } from '@app/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';

/**
 * 관리자 이벤트 생성 (S15P21A503-177, Slice 1.1.1 · 1.1.3).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `betting-events.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 못 보는 것이 넷이다.
 *
 * 1. **전역 인증 가드와 `AdminGuard` 가 실제로 막는가** — 등록이 잘못되면 유닛은 통과하는데
 *    엔드포인트가 열린다. 관리자 API 라 그게 바로 사고다
 * 2. **`ValidationPipe` 가 요청을 실제로 거르는가** — 특히 프론트가 안 보내는 필드를
 *    보냈을 때 400 인지(`forbidNonWhitelisted`)
 * 3. **응답이 봉투에 담겨 프론트가 아는 모양으로 나가는가** — 인터셉터는 목 밖에 있다
 * 4. **중복 판정을 DB UNIQUE 가 하는가** — 목은 제약을 모른다
 *
 * 체인은 `CHAIN_ADAPTER=mock`(`.env.test`)이라 실제로 나가지 않는다.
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

const ADMIN = {
  loginId: 'e2e-create-event-admin',
  nickname: 'e2e생성관리자',
  walletAddress: '0x00000000000000000000000000000000000e2e77',
  role: 'ADMIN',
};

const MEMBER = {
  loginId: 'e2e-create-event-user',
  nickname: 'e2e생성일반',
  walletAddress: '0x00000000000000000000000000000000000e2e76',
  role: 'USER',
};

const TITLE = '9/5 두산 베어스 vs LG 트윈스';
const LABELS = ['두산 베어스', 'LG 트윈스'];

/** 고정 시각이 아니라 현재 기준으로 미래를 만든다 — 시간이 지나도 과거가 되지 않게. */
function futureIso(hoursFromNow: number): string {
  return new Date(Date.now() + hoursFromNow * 3_600_000).toISOString();
}

const CLOSES_AT = futureIso(24);
const STARTS_AT = futureIso(25);

/**
 * 같은 시각을 유지한 채 오프셋 표기만 바꾼다 (S15P21A503-278).
 *
 * 시각까지 바꾸면 "마감이 경기 시작보다 앞" 같은 **다른 규칙**에 먼저 걸려, 오프셋 검증이
 * 도는지 확인할 수 없다. `futureIso()` 가 `toISOString()` 이라 항상 `Z` 로 끝난다.
 */
function reoffset(iso: string, suffix: string): string {
  return iso.replace(/Z$/, suffix);
}

function body(overrides: Record<string, unknown> = {}) {
  return {
    title: TITLE,
    category: 'KBO',
    labels: LABELS,
    startsAt: STARTS_AT,
    closesAt: CLOSES_AT,
    minBet: '1000',
    maxBet: '100000',
    ...overrides,
  };
}

type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = {
  success: false;
  error: {
    code: string;
    message?: string;
    details?: unknown;
    requestId: string;
  };
};

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('관리자 이벤트 생성 (e2e)', () => {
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

    // 가입 API 는 role 을 받지 않는다(아무나 ADMIN 이 되지 않게 한 것이다).
    // 그래서 관리자 계정은 시드로만 만들 수 있다.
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
        phone: '010-0000-0177',
      },
      select: { id: true },
    });
  }

  /** FK 순서대로 지운다. */
  async function clearEvents(): Promise<void> {
    await prisma.bettingOption.deleteMany({});
    await prisma.bettingEvent.deleteMany({});
    await prisma.pendingEventMetadata.deleteMany({});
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

  function post(token: string | undefined, payload: Record<string, unknown>) {
    const call = request(app.getHttpServer()).post(PATH).send(payload);
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  describe('관리자만 부를 수 있다', () => {
    it('토큰이 없으면 401 이다', async () => {
      const response = await post(undefined, body()).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    // 인증은 통과하는데 인가에서 막히는 경로다. 이 줄이 없으면 일반 회원이 이벤트를 만든다.
    it('일반 회원이면 403 FORBIDDEN 이다', async () => {
      const response = await post(memberToken, body()).expect(403);

      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(await prisma.pendingEventMetadata.count()).toBe(0);
    });
  });

  describe('생성에 성공하면', () => {
    it('202 로 chainId·txHash·nonce 를 돌려준다 — nonce 는 문자열이다', async () => {
      const response = await post(adminToken, body()).expect(202);
      const data = asSuccess(response).data;

      // 프론트 parseCreateResult 와 같은 조건이다. 하나라도 어긋나면 화면이 던진다.
      expect(typeof data.chainId).toBe('number');
      expect(typeof data.txHash).toBe('string');
      expect(typeof data.nonce).toBe('string');
      // 이벤트 번호는 채굴돼야 정해지므로 응답에 없다.
      expect(data).not.toHaveProperty('predictionEventId');
      expect(data).not.toHaveProperty('eventId');
    });

    it('대기 줄에 해시·종목·JSON 라벨을 남긴다', async () => {
      await post(adminToken, body()).expect(202);

      const pending = await prisma.pendingEventMetadata.findFirst();

      expect(pending).toMatchObject({
        metadataHash: computeMetadataHash({
          title: TITLE,
          description: null,
          labels: LABELS,
          startsAt: new Date(STARTS_AT),
        }),
        category: 'KBO',
        title: TITLE,
        description: null,
        // 인덱서가 JSON.parse 하는 형식이다. 다르면 조용히 결합이 안 된다.
        labels: '["두산 베어스","LG 트윈스"]',
        createdBy: adminId,
      });
    });

    // 응답으로만 내려주면 관리자가 화면을 새로고침하는 순간 사라진다. 결합되지 못한 줄의
    // 원인을 체인에 물어보려면 서버가 해시를 들고 있어야 한다 (S15P21A503-271).
    it('대기 줄에 전송한 트랜잭션 해시와 체인을 남긴다', async () => {
      const response = await post(adminToken, body()).expect(202);
      const data = asSuccess(response).data;

      const pending = await prisma.pendingEventMetadata.findFirstOrThrow();

      expect(pending.txHash).toBe(data.txHash);
      expect(pending.chainId).toBe(data.chainId);
    });
  });

  describe('입력 검증', () => {
    it.each<[string, Record<string, unknown>, string]>([
      ['선택지가 2개 미만', { labels: ['두산 베어스'] }, 'labels'],
      // 프론트 폼도 막지만 API 를 직접 부르면 통과했다. 라벨은 해시에 들어가 생성 후
      // 고칠 수 없어서, 같은 이름 둘이 박히면 되돌릴 방법이 없다.
      [
        '선택지가 서로 같음',
        { labels: ['두산 베어스', '두산 베어스'] },
        'labels',
      ],
      [
        '선택지가 공백만 다름',
        { labels: ['두산 베어스', '두산 베어스 '] },
        'labels',
      ],
      ['마감이 과거', { closesAt: '2020-01-01T00:00:00+09:00' }, 'closesAt'],
      ['경기 시작이 마감보다 앞', { startsAt: futureIso(23) }, 'startsAt'],
      // 오프셋이 없으면 new Date() 가 **서버의 로컬 시간대**로 해석한다. 개발자 PC
      // (Asia/Seoul)와 배포 컨테이너(UTC)가 같은 요청을 9시간 다른 시각으로 저장하고,
      // 아무 에러도 나지 않는다. startsAt 은 온체인 해시 재료라 되돌릴 수도 없다.
      [
        '마감에 오프셋이 없음',
        { closesAt: reoffset(CLOSES_AT, '') },
        'closesAt',
      ],
      [
        '경기 시작에 오프셋이 없음',
        { startsAt: reoffset(STARTS_AT, '') },
        'startsAt',
      ],
      // ES 명세가 규정한 오프셋은 `Z` 와 `±HH:MM` 뿐이다. 아래 셋은 명세 밖이라
      // 엔진이 받아 줄지 말지가 구현에 달려 있다.
      //   +09   → V8 이 Invalid Date 를 만든다. NaN 은 어떤 비교에도 false 를 주므로
      //           assertConsistent 의 검사를 전부 소리 없이 통과하고, 목 어댑터는
      //           metadataHash 형식만 보므로 **201 이 나갔다.** 실체인이면 그때서야
      //           BigInt(NaN) 이 RangeError 를 던진다
      //   +0900 → V8 은 받아 주지만 다른 런타임이 받는다는 보장이 없다
      //   z     → 마찬가지로 V8 만의 관용이다
      [
        '오프셋이 시간만 있음',
        { closesAt: reoffset(CLOSES_AT, '+09') },
        'closesAt',
      ],
      [
        '오프셋에 콜론이 없음',
        { closesAt: reoffset(CLOSES_AT, '+0900') },
        'closesAt',
      ],
      [
        '오프셋 Z 가 소문자',
        { closesAt: reoffset(CLOSES_AT, 'z') },
        'closesAt',
      ],
      // 시각이 아예 없다. new Date() 는 이걸 UTC 자정으로 읽는다 — 관리자가 의도한
      // 마감일 리 없다.
      ['날짜만 보냄', { closesAt: CLOSES_AT.slice(0, 10) }, 'closesAt'],
      ['최대가 최소보다 작음', { maxBet: '999' }, 'maxBet'],
      ['금액이 숫자 문자열이 아님', { minBet: '1000원' }, 'minBet'],
      // 형식은 멀쩡하다 — 정규식이 통과시킨다. 여기서 안 막으면 API 는 202 를 주고
      // 인덱서가 BIGINT 컬럼에 쓰다 멈춘다 (S15P21A503-311).
      ['금액이 BIGINT 상한 초과', { maxBet: '99999999999999999999' }, 'maxBet'],
    ])(
      '%s 이면 400 이고 details 에 필드가 실린다',
      async (_l, patch, field) => {
        const response = await post(adminToken, body(patch)).expect(400);
        const error = asError(response).error;

        expect(error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
        expect(error.details).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ field }) as unknown,
          ]),
        );
        expect(await prisma.pendingEventMetadata.count()).toBe(0);
      },
    );

    // 프론트 매퍼가 teamA·teamB 를 떼어내고 보내는 이유다. 조용히 무시되지 않는다.
    it('정의되지 않은 필드를 보내면 400 이다', async () => {
      const response = await post(adminToken, body({ teamA: '두산' })).expect(
        400,
      );

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  // 해시가 제목·설명·라벨·경기 시작 시각을 덮으므로 "완전히 같은 이벤트" 라는 뜻이다.
  it('같은 내용으로 두 번 만들면 두 번째는 409 다', async () => {
    await post(adminToken, body()).expect(202);

    const response = await post(adminToken, body()).expect(409);

    expect(asError(response).error.code).toBe(
      ERROR_CODES.EVENT_METADATA_DUPLICATED,
    );
    expect(await prisma.pendingEventMetadata.count()).toBe(1);
  });

  describe('장기 잔류 대기 건 조회', () => {
    function getPending(token: string | undefined, query = '') {
      const call = request(app.getHttpServer()).get(`${PATH}/pending${query}`);
      return token === undefined
        ? call
        : call.set('Authorization', `Bearer ${token}`);
    }

    /** 방금 만든 대기 줄을 "오래된" 것으로 만든다. 임계를 넘기려면 시각을 되돌려야 한다. */
    async function ageAll(): Promise<void> {
      await prisma.pendingEventMetadata.updateMany({
        data: { createdAt: new Date(Date.now() - 3_600_000) },
      });
    }

    it('관리자가 아니면 403 이다', async () => {
      await getPending(memberToken).expect(403);
    });

    it('방금 만든 건은 아직 나오지 않는다', async () => {
      await post(adminToken, body()).expect(202);

      const response = await getPending(adminToken).expect(200);

      expect(asSuccess(response).data).toEqual({ items: [] });
    });

    it('임계를 넘겼는데 짝이 없으면 나온다', async () => {
      await post(adminToken, body()).expect(202);
      await ageAll();

      const response = await getPending(adminToken).expect(200);
      const items = asSuccess(response).data.items as Record<string, unknown>[];

      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ title: TITLE, category: 'KBO' });
      // 이 값이 있어야 관리자가 체인에 직접 물어 원인을 가른다 (S15P21A503-271).
      // 없으면 "안 붙었다" 까지만 알고 그 다음이 없다.
      expect(items[0]).toMatchObject({
        chainId: expect.any(Number) as number,
        txHash: expect.stringMatching(/^0x[0-9a-f]{64}$/) as string,
      });
    });

    // 결합된 건은 정상이므로 빠져야 한다. 안 빠지면 이 화면이 소음이 되어 아무도 안 본다.
    it('betting_events 에 짝이 생기면 빠진다', async () => {
      await post(adminToken, body()).expect(202);
      await ageAll();
      const pending = await prisma.pendingEventMetadata.findFirstOrThrow();

      // 인덱서가 만들 줄을 대신 넣는다. 여기서 확인하려는 것은 결합 여부 판정이지
      // 인덱서 동작이 아니다 — 그쪽은 event-created.integration-spec.ts 가 본다.
      await prisma.bettingEvent.create({
        data: {
          chainEventId: '1',
          category: pending.category,
          title: pending.title,
          startsAt: pending.startsAt,
          metadataHash: pending.metadataHash,
          minBet: 1000n,
          maxBet: 100000n,
          closesAt: new Date(CLOSES_AT),
          status: 'OPEN',
          createdBy: adminId,
          chainId: 31337,
          txHash: '0x' + '1'.repeat(64),
          logIndex: 0,
          blockNumber: 1n,
        },
      });

      const response = await getPending(adminToken).expect(200);

      expect(asSuccess(response).data).toEqual({ items: [] });
    });

    it('staleMinutes 가 범위를 벗어나면 400 이다', async () => {
      const response = await getPending(adminToken, '?staleMinutes=0').expect(
        400,
      );

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });
});
