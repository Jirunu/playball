import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { CHAIN_PORT } from '../src/clients/chain/chain.port';
import { MAX_BIGINT } from '../src/common/bigint-range';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';

/**
 * 이벤트 상세 조회와 배당률 파생 (S15P21A503-181, Slice 1.3.1).
 *
 * ## 이 스펙만 볼 수 있는 것
 *
 * 파생 산식 자체(비율·배당률·센티널)는 `betting-events.service.spec.ts` 가 목으로 이미 덮었고
 * **수수료율은 공용 벡터와 대조**한다. 여기서 보려는 것은 그 계산이 아니라 **실 DB 와 HTTP
 * 경계에서만 드러나는 것들**이다.
 *
 * 1. **`groupBy` 가 실제 스키마에서 도는가** — 목은 어떤 인자로 불렀는지만 말해 준다.
 *    거절 건이 정말 빠지는지는 진짜 행을 넣어 봐야 안다
 * 2. **잘못된 `id` 가 400 인가 500 인가** — `BigInt('abc')` 가 서비스까지 흘러가면 500 이 된다.
 *    `BIGINT` 범위를 넘는 값도 드라이버까지 가면 500 이다(-277 이 겪은 자리)
 * 3. **비로그인·만료 토큰으로 열리는가** — `@Public()` 은 가드가 실제로 읽어야 동작한다
 * 4. **목록의 `id` 로 상세를 부를 수 있는가** — 두 응답이 같은 식별자를 쓴다는 약속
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

/** `.env.test` 의 값. 화면 마감 = `closesAt` − 이 값(초). */
const CLOSE_MARGIN_SECONDS = 15;

const ADMIN = {
  loginId: 'e2e-detail-admin',
  nickname: 'e2e상세관리자',
  walletAddress: '0x00000000000000000000000000000000000e2e81',
  role: 'ADMIN',
};

const MEMBER = {
  loginId: 'e2e-detail-user',
  nickname: 'e2e상세일반',
  walletAddress: '0x00000000000000000000000000000000000e2e82',
  role: 'USER',
};

type ErrorBody = { success: false; error: { code: string } };

type DetailOption = {
  optionIndex: number;
  label: string;
  pool: string;
  poolShareBp: number;
  oddsBp: string;
};

type Detail = {
  id: string;
  title: string;
  status: string;
  totalPool: string;
  options: DetailOption[];
  oddsBlockNumber: string | null;
};

function asDetail(response: request.Response): Detail {
  return (response.body as { data: Detail }).data;
}

function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('이벤트 상세 조회 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let chain: MockChainAdapter;
  let memberToken: string;
  let adminId: bigint;
  let bettorId: bigint;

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
    const member = await seedUser(MEMBER);
    bettorId = member.id;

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
        passwordHash: hashPassword(PASSWORD),
        nickname: user.nickname,
        role: user.role,
        walletAddress: user.walletAddress,
        address: '서울특별시 강남구 테헤란로 1',
        email: `${user.loginId}@example.com`,
        phone: '010-0000-0181',
      },
      select: { id: true },
    });
  }

  /** FK 순서대로 지운다. */
  async function clearEvents(): Promise<void> {
    await prisma.bet.deleteMany({});
    await prisma.bettingOption.deleteMany({});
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
  async function seedEvent(
    key = '1',
    overrides: {
      status?: string;
      closesAt?: Date;
      chainEventId?: string;
    } = {},
  ): Promise<bigint> {
    const projection = {
      chainId: 31337,
      txHash: `0x${key.padStart(64, '0')}`,
      logIndex: 0,
      blockNumber: 1n,
    };
    const closesAt = overrides.closesAt ?? secondsFromNow(3600);

    const event = await prisma.bettingEvent.create({
      data: {
        // 인덱서가 채우는 값과 같은 모양이어야 배당 조회가 실제 경로를 탄다.
        chainEventId: overrides.chainEventId ?? key,
        category: 'KBO',
        title: `9/5 두산 vs LG (${key})`,
        description: null,
        startsAt: new Date(closesAt.getTime() + 1_800_000),
        metadataHash: `0x${key.padStart(64, 'f')}`,
        minBet: 1000n,
        maxBet: 100000n,
        closesAt,
        status: overrides.status ?? 'OPEN',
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
   * 베팅 한 건을 직접 넣는다.
   *
   * 접수 API 를 거치지 않는다 — 서명·잔액·논스가 필요하고, 그 경로는 -185 가 이미 덮었다.
   * 여기서 필요한 것은 **`status` 가 다른 행들이 집계에 어떻게 잡히는가**뿐이다.
   *
   * `walletAddress` 를 건마다 다르게 만든다. `UNIQUE(eventId, walletAddress)` 와
   * `UNIQUE(walletAddress, nonce)` 가 걸려 있어 같은 값이면 두 번째 INSERT 가 깨진다.
   */
  async function seedBet(
    eventId: bigint,
    optionIndex: number,
    amount: bigint,
    status: string,
    seq: number,
  ): Promise<void> {
    await prisma.bet.create({
      data: {
        eventId,
        userId: bettorId,
        walletAddress: `0x${seq.toString().padStart(40, 'b')}`,
        optionIndex,
        amount,
        status,
        signature: `0x${'c'.repeat(130)}`,
        nonce: seq.toString(),
        deadline: secondsFromNow(3600),
      },
    });
  }

  /** 지금부터 초 단위로 떨어진 시각. 고정 시각을 쓰면 시간이 지나 과거가 된다. */
  function secondsFromNow(seconds: number): Date {
    return new Date(Date.now() + seconds * 1000);
  }

  function get(id: string, token?: string) {
    const call = request(app.getHttpServer()).get(`${PATH}/${id}`);
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  describe('로그인 없이 조회된다', () => {
    it('토큰이 없어도 200 이다', async () => {
      const id = await seedEvent();

      const response = await get(id.toString()).expect(200);

      expect(asDetail(response).id).toBe(id.toString());
    });

    // 프론트는 토큰이 있으면 모든 요청에 자동으로 싣는다(`fe/src/app/api/client.ts`).
    // 여기서 토큰을 검사하면 만료된 토큰을 가진 사람이 상세조차 못 본다.
    it('깨진 토큰이 딸려 와도 200 이다', async () => {
      const id = await seedEvent();

      await get(id.toString(), 'this.is.not.a.jwt').expect(200);
    });

    it('일반 회원도 200 이다', async () => {
      const id = await seedEvent();

      await get(id.toString(), memberToken).expect(200);
    });
  });

  describe('풀 집계', () => {
    // 목은 "어떤 조건으로 물었나" 까지만 보여 준다 — 그 조건이 실제 스키마에서 의도대로
    // 도는지는 진짜 행이 있어야 보인다. 확정만 세야 온체인 풀과 같아진다.
    it('확정만 세고 접수·거절은 빼고 센다', async () => {
      const id = await seedEvent();
      await seedBet(id, 0, 20000n, 'CONFIRMED', 1);
      await seedBet(id, 0, 5000n, 'QUEUED', 2);
      await seedBet(id, 0, 90000n, 'REJECTED', 3);
      await seedBet(id, 1, 10000n, 'CONFIRMED', 4);

      const detail = asDetail(await get(id.toString()).expect(200));

      expect(detail.totalPool).toBe('30000');
      expect(detail.options.map((option) => option.pool)).toEqual([
        '20000',
        '10000',
      ]);
    });

    it('선택지별 비율은 DB 풀에서, 배당률은 온체인 조회값에서 낸다', async () => {
      const id = await seedEvent('7');
      await seedBet(id, 0, 20000n, 'CONFIRMED', 5);
      await seedBet(id, 1, 10000n, 'CONFIRMED', 6);
      // 컨트랙트가 돌려줄 값. 순풀은 서버가 계산하지 않는다.
      chain.setPreviewOdds(7n, 0, {
        available: true,
        netPool: 28500n,
        optionPool: 20000n,
      });
      chain.setPreviewOdds(7n, 1, {
        available: true,
        netPool: 28500n,
        optionPool: 10000n,
      });

      const detail = asDetail(await get(id.toString()).expect(200));

      expect(detail.options[0]).toMatchObject({
        poolShareBp: 6666,
        oddsBp: '14250', // 28500 × 10000 / 20000
      });
      expect(detail.options[1]).toMatchObject({
        poolShareBp: 3333,
        oddsBp: '28500', // 28500 × 10000 / 10000
      });
      expect(detail.oddsBlockNumber).toBe('0');
    });

    it('베팅이 없으면 풀은 0 이고 배당률은 센티널 "0" 이다', async () => {
      const id = await seedEvent();

      const detail = asDetail(await get(id.toString()).expect(200));

      expect(detail.totalPool).toBe('0');
      expect(detail.options.map((option) => option.oddsBp)).toEqual(['0', '0']);
    });

    // `BigInt('seed-1')` 이 서비스까지 흘러가면 500 이 된다. 물어볼 대상이 아니다.
    it('온체인 번호가 아닌 이벤트도 500 이 아니라 센티널로 답한다', async () => {
      const id = await seedEvent('3', { chainEventId: 'seed-1' });

      const detail = asDetail(await get(id.toString()).expect(200));

      expect(detail.options.map((option) => option.oddsBp)).toEqual(['0', '0']);
      // 조회 실패가 아니므로 블록 번호는 남는다.
      expect(detail.oddsBlockNumber).toBe('0');
    });
  });

  describe('오류', () => {
    it('없는 이벤트는 404 NOT_FOUND 다', async () => {
      const response = await get('999999999').expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    // BigInt('abc') 가 서비스까지 흘러가면 잘못된 입력이 500 으로 나간다.
    // 앞자리 0 과 0 자체도 막는다 — 시퀀스가 1부터라 같은 줄을 가리키는 표기가 여럿이면
    // 로그에서 대조하기 어려워진다.
    it.each(['abc', '0', '007', '-1', '1.5'])(
      'id 가 "%s" 면 400 VALIDATION_FAILED 다',
      async (id) => {
        const response = await get(id).expect(400);

        expect(asError(response).error.code).toBe(
          ERROR_CODES.VALIDATION_FAILED,
        );
      },
    );

    // 형식은 정수라 400 이 아니다. 그대로 조회에 넣으면 드라이버가 던져 500 이 되므로
    // 조회 전에 막고, 가리킬 수 있는 경기가 없다는 결론이 같은 404 로 답한다.
    it('BIGINT 범위를 넘는 id 는 500 이 아니라 404 다', async () => {
      const response = await get((MAX_BIGINT + 1n).toString()).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });
  });

  describe('목록과의 약속', () => {
    // 목록이 준 id 로 상세를 부를 수 없으면 "목록에서 이벤트를 선택한다" 가 성립하지 않는다.
    it('목록 응답의 id 로 상세를 조회할 수 있다', async () => {
      await seedEvent('7');

      const list = await request(app.getHttpServer()).get(PATH).expect(200);
      const [item] = (list.body as { data: { items: { id: string }[] } }).data
        .items;

      const detail = asDetail(await get(item?.id ?? '').expect(200));

      expect(detail.id).toBe(item?.id);
    });

    // 상세와 목록이 다른 상태를 말하면 목록에서 "참가 가능" 을 보고 들어온 사람이 혼란스럽다.
    it('화면 마감이 지난 OPEN 을 목록과 같이 CLOSED 로 판정한다', async () => {
      const id = await seedEvent('8', {
        status: 'OPEN',
        // 화면 마감 = closesAt − 15초. 그것이 이미 지나도록 마감을 앞당긴다.
        closesAt: secondsFromNow(CLOSE_MARGIN_SECONDS - 1),
      });

      const detail = asDetail(await get(id.toString()).expect(200));

      expect(detail.status).toBe('CLOSED');
    });
  });
});
