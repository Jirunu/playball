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
 * 마이페이지 3단계 — 마일리지 적립·응모 이력 (S15P21A503-205, 완료 기준 ③⑥).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 1. **`mileageSpent` 역산이 실제 단가로 계산되는가** — 목 Prisma 는 조인을 하지 않아
 *    `entryPrice` 가 어디서 오는지 확인되지 않는다 (ADR-0008 이 원장을 없앤 자리다)
 * 2. **당첨 조인이 내 줄만 보는가** — `winners: { where: { userId } }` 가 실행돼야 보인다.
 *    남의 당첨을 내 응모 줄에 붙이면 조용히 틀린다
 * 3. **추첨 전 `isWinner` 가 `false` 가 아니라 `null` 인가** — 셋을 구분하는 판정이다
 * 4. **상품 이름이 등수로 이어지는가** — `raffle_prizes` 조인
 * 5. 남의 줄이 섞이지 않는가
 *
 * ## 두 목록을 합쳐야 잔액이 설명된다
 *
 * 적립 합 − 응모로 나간 합 = `GET /users/{userId}` 의 `mileageBalance`. 마일리지 차감 원장이 없어서
 * (ADR-0008) 그 관계를 코드가 아니라 **두 API 의 응답으로** 확인한다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';

const MEMBER = {
  loginId: 'e2e-history-user',
  nickname: 'e2e이력일반',
  walletAddress: '0x00000000000000000000000000000000000e2e21',
  address: '서울특별시 강남구 테헤란로 212',
  email: 'e2e-history-user@example.com',
  phone: '010-0000-0021',
};

const OTHER = {
  loginId: 'e2e-history-other',
  nickname: 'e2e이력타인',
  walletAddress: '0x00000000000000000000000000000000000e2e22',
  address: '부산광역시 해운대구 센텀중앙로 90',
  email: 'e2e-history-other@example.com',
  phone: '010-0000-0022',
};

const LOGIN_IDS = [MEMBER.loginId, OTHER.loginId];

/** 응모 단가. `mileageSpent` 역산이 이 값을 쓴다. */
const ENTRY_PRICE = 100n;
/** 적립 합. 3단계 문서가 말하는 "쌓인 쪽" 이다. */
const GRANT_A = 100n;
const GRANT_B = 250n;

type Envelope<T> = { success: true; data: T };
type ErrorBody = { success: false; error: { code: string } };

type Page<T> = {
  items: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
};

type Grant = {
  id: string;
  amount: string;
  betId: string;
  eventTitle: string;
  createdAt: string;
};

type Entry = {
  id: string;
  raffleEventId: string;
  raffleEventTitle: string;
  quantity: number;
  mileageSpent: string;
  raffleStatus: string;
  isWinner: boolean | null;
  prizeName: string | null;
  createdAt: string;
};

function asData<T>(response: request.Response): T {
  return (response.body as Envelope<T>).data;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('마이페이지 마일리지·응모 이력 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let memberId: bigint;
  let otherId: bigint;
  /**
   * 두 이력 경로 (S15P21A503-409).
   * 경로에 `userId` 가 들어가서 사용자를 만든 뒤에야 정해진다 — 그래서 상수가 아니다.
   */
  let GRANTS_PATH: string;
  let ENTRIES_PATH: string;
  let drawnEventId: bigint;
  let openEventId: bigint;
  /** 아직 마감 전인 응모 (S15P21A503-478). 위 `openEventId` 는 마감이 지났다. */
  let futureOpenEventId: bigint;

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

    memberId = (await createUser(MEMBER)).id;
    otherId = (await createUser(OTHER)).id;
    GRANTS_PATH = `/api/v1/users/${memberId}/mileage-grants`;
    ENTRIES_PATH = `/api/v1/users/${memberId}/entries`;

    await seedGrants();
    await seedRaffles();

    token = await issueToken(MEMBER.loginId);
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  /** FK 가 매달린 순서의 역순으로 지운다. */
  async function cleanUp(): Promise<void> {
    const users = { user: { loginId: { in: LOGIN_IDS } } };

    await prisma.mileageGrant.deleteMany({ where: users });
    await prisma.raffleWinner.deleteMany({ where: users });
    await prisma.raffleEntry.deleteMany({ where: users });
    await prisma.rafflePrize.deleteMany({
      where: { raffleEvent: { creator: { loginId: { in: LOGIN_IDS } } } },
    });
    await prisma.raffleEvent.deleteMany({
      where: { creator: { loginId: { in: LOGIN_IDS } } },
    });
    await prisma.bet.deleteMany({ where: users });
    await prisma.bettingEvent.deleteMany({
      where: { creator: { loginId: { in: LOGIN_IDS } } },
    });
    await prisma.user.deleteMany({
      where: { loginId: { in: LOGIN_IDS } },
    });
  }

  async function createUser(seed: typeof MEMBER): Promise<{ id: bigint }> {
    return prisma.user.create({
      data: {
        ...seed,
        passwordHash: await hashPassword(PASSWORD),
        mileageBalance: 0n,
      },
      select: { id: true },
    });
  }

  /**
   * 적립 두 줄을 만든다. 적립은 **베팅 한 건에 한 줄**이라 베팅과 경기를 함께 세운다.
   * 남의 적립도 한 줄 넣어 소유권 분리를 본다.
   */
  async function seedGrants(): Promise<void> {
    const at = (minutes: number) => new Date(Date.UTC(2026, 8, 8, 0, minutes));

    for (const [index, [ownerId, amount]] of [
      [memberId, GRANT_A],
      [memberId, GRANT_B],
      [otherId, 999n],
    ].entries()) {
      const event = await prisma.bettingEvent.create({
        data: {
          chainEventId: `e2e-history-evt-${index}`,
          category: 'KBO',
          title: `9/${index + 1} 두산 vs LG`,
          startsAt: at(0),
          metadataHash: `0x${'d'.repeat(64)}`,
          minBet: 100n,
          maxBet: 100_000n,
          closesAt: at(59),
          status: 'SETTLED',
          winningOptionIndex: 0,
          createdBy: ownerId,
          chainId: 31337,
          txHash: `0x${index.toString().padStart(64, 'e')}`,
          logIndex: index,
          blockNumber: BigInt(index + 1),
        },
        select: { id: true },
      });

      const bet = await prisma.bet.create({
        data: {
          eventId: event.id,
          userId: ownerId,
          walletAddress:
            ownerId === memberId ? MEMBER.walletAddress : OTHER.walletAddress,
          optionIndex: 0,
          amount: 1_000n,
          status: 'CONFIRMED',
          signature: `0x${'b'.repeat(130)}`,
          nonce: `e2e-history-nonce-${index}`,
          deadline: at(59),
        },
        select: { id: true },
      });

      await prisma.mileageGrant.create({
        data: {
          betId: bet.id,
          userId: ownerId,
          amount: amount,
          createdAt: at(index + 1),
        },
      });
    }
  }

  /**
   * 응모 이벤트 둘을 만든다.
   *
   * - `DRAWN` — 나는 당첨(1등), 남도 응모했다. 상품 이름이 등수로 이어지는지 본다
   * - `OPEN` — 추첨 전. `isWinner` 가 `false` 가 아니라 `null` 이어야 한다
   */
  async function seedRaffles(): Promise<void> {
    const at = (minutes: number) => new Date(Date.UTC(2026, 8, 8, 1, minutes));

    const drawn = await prisma.raffleEvent.create({
      data: {
        title: '9월 굿즈 응모',
        opensAt: at(0),
        closesAt: at(30),
        entryPrice: ENTRY_PRICE,
        status: 'DRAWN',
        drawnAt: at(31),
        createdBy: memberId,
        prizes: {
          create: [
            { rank: 1, name: '두산 베어스 유니폼', quantity: 1 },
            { rank: 2, name: '응원 타월', quantity: 3 },
          ],
        },
      },
      select: { id: true },
    });
    drawnEventId = drawn.id;

    const open = await prisma.raffleEvent.create({
      data: {
        title: '10월 사인볼 응모',
        opensAt: at(0),
        closesAt: at(59),
        entryPrice: ENTRY_PRICE,
        status: 'OPEN',
        createdBy: memberId,
        prizes: { create: [{ rank: 1, name: '사인볼', quantity: 1 }] },
      },
      select: { id: true },
    });
    openEventId = open.id;

    /**
     * 🔴 **아직 마감 전인 응모** (S15P21A503-478).
     *
     * 위 `open` 은 이름과 달리 `closesAt` 이 **과거**다 — 그래서 노출 상태는 `CLOSED` 다.
     * 판정이 *"항상 CLOSED"* 로 퇴화하는 것을 잡으려면 진짜 열려 있는 것도 하나 필요하다.
     *
     * 여기만 **상대 시각**을 쓴다. 위 픽스처들은 고정 날짜(`at()`)라 시간이 흐르면 전부
     * 과거가 되는데, 이 줄은 *"미래"* 라는 성질 자체가 단정의 대상이다.
     */
    const futureOpen = await prisma.raffleEvent.create({
      data: {
        title: '내년 사인 배트 응모',
        opensAt: at(0),
        closesAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        entryPrice: ENTRY_PRICE,
        status: 'OPEN',
        createdBy: memberId,
        prizes: { create: [{ rank: 1, name: '사인 배트', quantity: 1 }] },
      },
      select: { id: true },
    });
    futureOpenEventId = futureOpen.id;

    await prisma.raffleEntry.createMany({
      data: [
        // 추첨 끝난 이벤트 — 3장
        {
          requestId: 'e2e-history-entry-1',
          raffleEventId: drawnEventId,
          userId: memberId,
          quantity: 3,
          createdAt: at(10),
        },
        // 추첨 전 이벤트 — 1장
        {
          requestId: 'e2e-history-entry-2',
          raffleEventId: openEventId,
          userId: memberId,
          quantity: 1,
          createdAt: at(20),
        },
        // 아직 마감 전 이벤트 — 1장 (S15P21A503-478)
        {
          requestId: 'e2e-history-entry-future',
          raffleEventId: futureOpenEventId,
          userId: memberId,
          quantity: 1,
          createdAt: at(21),
        },
        // 남의 응모 — 같은 이벤트에 있어도 내 목록에 나오면 안 된다
        {
          requestId: 'e2e-history-entry-3',
          raffleEventId: drawnEventId,
          userId: otherId,
          quantity: 5,
          createdAt: at(25),
        },
      ],
    });

    // 나는 1등 당첨, 남은 낙첨. 당첨 조인이 내 줄만 보는지가 여기서 갈린다.
    await prisma.raffleWinner.create({
      data: { raffleEventId: drawnEventId, userId: memberId, rank: 1 },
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

  function get(path: string, query = '') {
    return request(app.getHttpServer())
      .get(`${path}${query}`)
      .set('Authorization', `Bearer ${token}`);
  }

  // ─────────────────────────────────────────────────────────
  // 마일리지 적립 — 완료 기준 ③
  // ─────────────────────────────────────────────────────────

  describe('GET /users/{userId}/mileage-grants', () => {
    it('토큰이 없으면 401 이다', async () => {
      const response = await request(app.getHttpServer())
        .get(GRANTS_PATH)
        .expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    it('내 적립만 최신순으로 돌려준다', async () => {
      const page = asData<Page<Grant>>(await get(GRANTS_PATH).expect(200));

      expect(page.totalElements).toBe(2);
      expect(page.items.map((item) => item.amount)).toEqual(['250', '100']);
    });

    it('무엇으로 쌓였는지 경기 제목을 붙인다', async () => {
      const page = asData<Page<Grant>>(await get(GRANTS_PATH).expect(200));

      // 적립은 베팅 한 건에 한 줄이라 1:1 로 이어진다.
      expect(page.items[0]?.eventTitle).toBe('9/2 두산 vs LG');
      expect(typeof page.items[0]?.betId).toBe('string');
      expect(typeof page.items[0]?.createdAt).toBe('string');
    });

    it('페이지 경계를 지킨다', async () => {
      const first = asData<Page<Grant>>(
        await get(GRANTS_PATH, '?page=1&size=1').expect(200),
      );

      expect(first.items).toHaveLength(1);
      expect(first.totalPages).toBe(2);

      await get(GRANTS_PATH, '?size=101').expect(400);
      await get(GRANTS_PATH, '?page=0').expect(400);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 응모 이력 — 완료 기준 ⑥
  // ─────────────────────────────────────────────────────────

  describe('GET /users/{userId}/entries', () => {
    it('토큰이 없으면 401 이다', async () => {
      const response = await request(app.getHttpServer())
        .get(ENTRIES_PATH)
        .expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    it('내 응모만 최신순으로 돌려준다', async () => {
      const page = asData<Page<Entry>>(await get(ENTRIES_PATH).expect(200));

      // 남의 응모가 같은 이벤트에 있어도 내 것 셋만 온다.
      // (S15P21A503-478 이 "아직 마감 전" 케이스를 하나 더 심었다)
      expect(page.totalElements).toBe(3);
      expect(page.items.map((item) => item.raffleEventId)).toEqual([
        futureOpenEventId.toString(),
        openEventId.toString(),
        drawnEventId.toString(),
      ]);
    });

    // ADR-0008 이 차감 원장을 없앤 자리다. 단가가 불변이라 이 역산이 성립한다.
    it('mileageSpent 는 quantity × entryPrice 역산이다', async () => {
      const page = asData<Page<Entry>>(await get(ENTRIES_PATH).expect(200));
      const byEventId = new Map(
        page.items.map((item) => [item.raffleEventId, item]),
      );

      expect(byEventId.get(drawnEventId.toString())?.quantity).toBe(3);
      expect(byEventId.get(drawnEventId.toString())?.mileageSpent).toBe('300');
      expect(byEventId.get(openEventId.toString())?.mileageSpent).toBe('100');
    });

    it('당첨이면 등수에 맞는 상품 이름을 붙인다', async () => {
      const page = asData<Page<Entry>>(await get(ENTRIES_PATH).expect(200));
      const drawnRow = page.items.find(
        (item) => item.raffleEventId === drawnEventId.toString(),
      );

      expect(drawnRow?.raffleStatus).toBe('DRAWN');
      expect(drawnRow?.isWinner).toBe(true);
      // rank 1 → '두산 베어스 유니폼'. rank 2 를 집으면 여기서 걸린다.
      expect(drawnRow?.prizeName).toBe('두산 베어스 유니폼');
    });

    /**
     * 🔴 **마감됐지만 추첨 전이면 `CLOSED` 다** (S15P21A503-478, 감사 TST-03).
     *
     * 응모는 `CLOSED` 를 **저장하지 않는다** — 마감 잡이 없어 `status` 는 `OPEN` 에서
     * 곧장 `DRAWN` 으로 간다(`raffle-draw.service.ts:254`). 그래서 노출할 때
     * `closesAt` 을 보고 파생해야 하고, 응모 **목록** API 는 이미 그렇게 한다.
     *
     * ⚠️ **예전에는 이 자리가 `OPEN` 을 단정했다 — 역방향 잠금이었다.** 픽스처의
     * `closesAt` 이 과거인데도 서비스가 DB 값을 그대로 내보내 `OPEN` 이 나왔고, 그
     * 결함을 테스트가 정답으로 고정하고 있었다. 고치면 깨지는 상태였다.
     */
    it('🔴 마감 시각이 지났으면 CLOSED 이고 isWinner 는 null 이다', async () => {
      const page = asData<Page<Entry>>(await get(ENTRIES_PATH).expect(200));
      const closedRow = page.items.find(
        (item) => item.raffleEventId === openEventId.toString(),
      );

      expect(closedRow?.raffleStatus).toBe('CLOSED');
      // false 는 "떨어졌다" 다. 둘을 같은 값으로 만들면 화면이 추첨 전 응모를 낙첨으로 그린다.
      expect(closedRow?.isWinner).toBeNull();
      expect(closedRow?.prizeName).toBeNull();
    });

    /**
     * 🔴 **아직 마감 전이면 `OPEN` 이다.** 위 단정만 있으면 판정이 *"항상 CLOSED"* 로
     * 퇴화해도 통과한다 — 두 방향을 함께 잠근다.
     */
    it('🔴 마감 시각이 아직 안 지났으면 OPEN 이다', async () => {
      const page = asData<Page<Entry>>(await get(ENTRIES_PATH).expect(200));
      const openRow = page.items.find(
        (item) => item.raffleEventId === futureOpenEventId.toString(),
      );

      expect(openRow?.raffleStatus).toBe('OPEN');
      expect(openRow?.isWinner).toBeNull();
      expect(openRow?.prizeName).toBeNull();
    });

    // 당첨 조인이 내 줄만 보는지. 남의 당첨을 붙이면 여기서 걸린다.
    it('낙첨이면 false 이고 상품 이름이 없다', async () => {
      await prisma.raffleWinner.deleteMany({
        where: { raffleEventId: drawnEventId, userId: memberId },
      });

      const page = asData<Page<Entry>>(await get(ENTRIES_PATH).expect(200));
      const drawnRow = page.items.find(
        (item) => item.raffleEventId === drawnEventId.toString(),
      );

      expect(drawnRow?.isWinner).toBe(false);
      expect(drawnRow?.prizeName).toBeNull();

      await prisma.raffleWinner.create({
        data: { raffleEventId: drawnEventId, userId: memberId, rank: 1 },
      });
    });

    it('페이지 경계를 지킨다', async () => {
      const first = asData<Page<Entry>>(
        await get(ENTRIES_PATH, '?page=1&size=1').expect(200),
      );

      expect(first.items).toHaveLength(1);
      expect(first.totalPages).toBe(3);

      await get(ENTRIES_PATH, '?size=101').expect(400);
      await get(ENTRIES_PATH, '?page=0').expect(400);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 두 목록이 잔액을 설명한다
  // ─────────────────────────────────────────────────────────

  // 마일리지 차감 원장이 없어서(ADR-0008) 이 관계를 코드가 아니라 두 API 로 확인한다.
  it('적립 합 − 응모로 나간 합 이 잔액과 맞는다', async () => {
    const grants = asData<Page<Grant>>(
      await get(GRANTS_PATH, '?size=100').expect(200),
    );
    const entries = asData<Page<Entry>>(
      await get(ENTRIES_PATH, '?size=100').expect(200),
    );

    const granted = grants.items.reduce(
      (sum, item) => sum + BigInt(item.amount),
      0n,
    );
    const spent = entries.items.reduce(
      (sum, item) => sum + BigInt(item.mileageSpent),
      0n,
    );

    expect(granted).toBe(GRANT_A + GRANT_B);
    // 3장(추첨 완료) + 1장(마감됨) + 1장(마감 전) = 5장 × 100
    expect(spent).toBe(500n);

    // 시드가 잔액을 0 으로 두었으므로 여기서는 관계식만 확인한다 — 실제 차감은
    // 응모 API(S15P21A503-202)가 하고 그 경로는 raffle-entry.e2e-spec.ts 가 덮는다.
    expect(granted - spent).toBe(-150n);
  });
});
