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
 * 내 알림 목록 (S15P21A503-876, 에픽 -869).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 1. **커서가 offset 문제를 실제로 푸는가** — 첫 묶음을 받은 **뒤에** 알림을 적재하고 다음
 *    묶음을 받는다. page 방식이면 이미 본 줄이 밀려서 다시 온다. 목 Prisma 는 `where` 를
 *    실행하지 않아 이 차이가 보이지 않는다
 * 2. **남의 알림이 섞이지 않는가** (완료 기준) — `where` 가 실행돼야 보인다
 * 3. **전역 `ValidationPipe` 가 무엇을 거절하는가** — `forbidNonWhitelisted: true` 라
 *    전환 전 FE 가 보내는 `page` 도 400 이다. 파이프는 목 밖에 있다
 * 4. **전역 `SelfOnlyGuard` 가 걸리는가** — 컨트롤러에 `@UseGuards` 가 없는 것이 정상인지
 * 5. **고아 참조가 500 이 아니라 `null` 인가** (완료 기준) — 실제 조인이 돌아야 안다
 * 6. **BIGINT 가 문자열로 직렬화되는가** — 봉투·인터셉터를 거쳐야 보인다
 *
 * ## 알림 줄은 Prisma 로 직접 시드한다
 *
 * 적재 경로(베팅 거절·충전 실패·이벤트 취소…)를 태우지 않는다. 여기서 보려는 것은 **조회
 * 축**이고, 적재는 `-871`·`-872`·`-874`·`-892`·`-893` 의 스펙이 이미 덮는다. 시드로 넣으면
 * 종류 5종과 고아 참조를 한 줄씩으로 세울 수 있다.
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
  loginId: 'e2e-notif-user',
  nickname: 'e2e알림일반',
  walletAddress: '0x00000000000000000000000000000000000e2e21',
  address: '서울특별시 강남구 테헤란로 212',
  email: 'e2e-notif-user@example.com',
  phone: '010-0000-0021',
};

const OTHER = {
  loginId: 'e2e-notif-other',
  nickname: 'e2e알림타인',
  walletAddress: '0x00000000000000000000000000000000000e2e22',
  address: '부산광역시 해운대구 센텀중앙로 90',
  email: 'e2e-notif-other@example.com',
  phone: '010-0000-0022',
};

const LOGIN_IDS = [MEMBER.loginId, OTHER.loginId];

const EVENT_TITLE = 'e2e 알림 경기';
const EVENT_STARTS_AT = '2026-09-23T09:30:00.000Z';
/** 어떤 표에도 없는 id. 고아 참조를 만든다 — 대상 표를 가로지르는 FK 가 없어 가능하다. */
const MISSING_TARGET_ID = 987654321n;

type Item = {
  id: string;
  type: string;
  targetId: string;
  targetTitle: string | null;
  targetDate: string | null;
  readAt: string | null;
  createdAt: string;
};
type Page = {
  items: Item[];
  totalCount: number;
  unreadCount: number;
  hasMore?: boolean;
};
type SuccessBody = { success: true; data: Page };
type ErrorBody = { success: false; error: { code: string } };

function asPage(response: request.Response): Page {
  return (response.body as SuccessBody).data;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('내 알림 목록 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let memberId: bigint;
  let otherId: bigint;
  let eventId: bigint;
  let betId: bigint;
  /** 경로에 `userId` 가 들어가서 사용자를 만든 뒤에야 정해진다 — 그래서 상수가 아니다. */
  let PATH: string;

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
    PATH = `/api/v1/users/${memberId}/notifications`;

    eventId = await seedEvent();
    betId = await seedBet();
    await seedNotifications();

    token = await issueToken(MEMBER.loginId);
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  /** FK 가 매달린 순서대로 지운다. 알림은 `onDelete: Cascade` 지만 명시적으로 먼저 지운다. */
  async function cleanUp(): Promise<void> {
    const where = { user: { loginId: { in: LOGIN_IDS } } };
    await prisma.notification.deleteMany({ where });
    await prisma.bet.deleteMany({ where });
    await prisma.bettingEvent.deleteMany({
      where: { creator: { loginId: { in: LOGIN_IDS } } },
    });
    await prisma.user.deleteMany({ where: { loginId: { in: LOGIN_IDS } } });
  }

  async function createUser(seed: typeof MEMBER): Promise<{ id: bigint }> {
    return prisma.user.create({
      data: { ...seed, passwordHash: await hashPassword(PASSWORD) },
      select: { id: true },
    });
  }

  async function seedEvent(): Promise<bigint> {
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: 'e2e-notif-event-1',
        category: 'BASEBALL',
        title: EVENT_TITLE,
        status: 'CANCELLED',
        startsAt: new Date(EVENT_STARTS_AT),
        closesAt: new Date('2026-09-23T09:20:00.000Z'),
        metadataHash: `0x${'a'.repeat(64)}`,
        minBet: 100n,
        maxBet: 10_000n,
        createdBy: memberId,
        chainId: 31337,
        txHash: `0x${'b'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 3n,
      },
      select: { id: true },
    });
    return event.id;
  }

  async function seedBet(): Promise<bigint> {
    const bet = await prisma.bet.create({
      data: {
        eventId,
        userId: memberId,
        walletAddress: MEMBER.walletAddress,
        optionIndex: 0,
        amount: 1_000n,
        status: 'REJECTED',
        signature: `0x${'c'.repeat(130)}`,
        nonce: '1',
        deadline: new Date('2026-09-23T09:00:00.000Z'),
      },
      select: { id: true },
    });
    return bet.id;
  }

  /**
   * 종류 5종 + 고아 참조 + 남의 알림을 세운다.
   *
   * **`createdAt` 을 손으로 벌려 놓는다** — 같은 트랜잭션에서 만들면 시각이 동률이 되어
   * 순서 검증이 우연히 통과한다. (정렬 키는 `id` 지만 두 값이 같은 방향인지도 함께 본다.)
   */
  async function seedNotifications(): Promise<void> {
    const at = (minutes: number) => new Date(Date.UTC(2026, 8, 22, 5, minutes));

    await prisma.notification.create({
      data: {
        userId: memberId,
        type: 'CHARGE_FAILED',
        targetId: 11n,
        createdAt: at(1),
      },
    });
    await prisma.notification.create({
      data: {
        userId: memberId,
        type: 'WITHDRAWAL_FAILED',
        targetId: 12n,
        createdAt: at(2),
      },
    });
    await prisma.notification.create({
      data: {
        userId: memberId,
        type: 'NFT_GENERATION_FAILED',
        targetId: 13n,
        // 읽은 알림 한 줄. `unreadCount` 가 전체 건수와 갈리는지 본다.
        readAt: at(9),
        createdAt: at(3),
      },
    });
    // 고아 참조 — 가리키는 이벤트가 없다. 줄은 나오고 두 칸만 `null` 이어야 한다.
    await prisma.notification.create({
      data: {
        userId: memberId,
        type: 'EVENT_CANCELLED',
        targetId: MISSING_TARGET_ID,
        createdAt: at(4),
      },
    });
    await prisma.notification.create({
      data: {
        userId: memberId,
        type: 'BET_REJECTED',
        targetId: betId,
        createdAt: at(5),
      },
    });
    await prisma.notification.create({
      data: {
        userId: memberId,
        type: 'EVENT_CANCELLED',
        targetId: eventId,
        createdAt: at(6),
      },
    });
    // 남의 알림 — 어떤 조건으로도 나오면 안 된다.
    await prisma.notification.create({
      data: {
        userId: otherId,
        type: 'EVENT_CANCELLED',
        targetId: eventId,
        createdAt: at(7),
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

  function list(query = '') {
    return request(app.getHttpServer())
      .get(`${PATH}${query}`)
      .set('Authorization', `Bearer ${token}`);
  }

  // ─────────────────────────────────────────────────────────
  // 인증 · 소유권
  // ─────────────────────────────────────────────────────────

  it('토큰이 없으면 401 이다', async () => {
    const response = await request(app.getHttpServer()).get(PATH).expect(401);
    expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
  });

  it('남의 userId 는 403 이다 — 컨트롤러에 가드가 없어도 전역이 잡는다', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/v1/users/${otherId}/notifications`)
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
  });

  it('존재하지 않는 userId 도 같은 403 이다 — 계정 존재 여부를 흘리지 않는다', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/users/99999999/notifications')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
  });

  // ─────────────────────────────────────────────────────────
  // 목록 · 소유 (완료 기준)
  // ─────────────────────────────────────────────────────────

  it('본인 알림만 최신순으로 온다', async () => {
    const page = asPage(await list().expect(200));

    expect(page.items).toHaveLength(6);
    expect(page.totalCount).toBe(6);

    const ids = page.items.map((item) => BigInt(item.id));
    expect([...ids].sort((a, b) => (a < b ? 1 : -1))).toEqual(ids);
  });

  it('🔴 남의 알림은 같은 대상을 가리켜도 섞이지 않는다', async () => {
    const page = asPage(await list('?size=100').expect(200));

    // 남의 줄도 `EVENT_CANCELLED`/같은 eventId 라 `where` 가 빠지면 7건이 된다.
    expect(page.items).toHaveLength(6);
  });

  it('안 읽음 개수는 읽은 줄을 뺀 값이다', async () => {
    const page = asPage(await list().expect(200));

    expect(page.unreadCount).toBe(5); // 6건 중 1건이 읽음
  });

  it('id 와 targetId 가 문자열로 직렬화된다', async () => {
    const page = asPage(await list().expect(200));
    const item = page.items[0];

    expect(typeof item?.id).toBe('string');
    expect(typeof item?.targetId).toBe('string');
  });

  // ─────────────────────────────────────────────────────────
  // targetTitle · targetDate (완료 기준)
  // ─────────────────────────────────────────────────────────

  describe('대상 이름·날짜', () => {
    function find(page: Page, type: string, targetId: string): Item {
      const item = page.items.find(
        (row) => row.type === type && row.targetId === targetId,
      );
      if (item === undefined) {
        throw new Error(`${type}/${targetId} 알림이 목록에 없다`);
      }
      return item;
    }

    it('EVENT_CANCELLED 는 이벤트 제목과 시작 시각을 싣는다', async () => {
      const page = asPage(await list('?size=100').expect(200));
      const item = find(page, 'EVENT_CANCELLED', eventId.toString());

      expect(item.targetTitle).toBe(EVENT_TITLE);
      expect(item.targetDate).toBe(EVENT_STARTS_AT);
    });

    it('BET_REJECTED 는 베팅이 속한 이벤트를 통해 싣는다', async () => {
      const page = asPage(await list('?size=100').expect(200));
      const item = find(page, 'BET_REJECTED', betId.toString());

      expect(item.targetTitle).toBe(EVENT_TITLE);
      expect(item.targetDate).toBe(EVENT_STARTS_AT);
    });

    it.each([
      ['CHARGE_FAILED', '11'],
      ['WITHDRAWAL_FAILED', '12'],
      ['NFT_GENERATION_FAILED', '13'],
    ])('%s 는 이름이 없어 두 칸이 null 이다', async (type, targetId) => {
      const page = asPage(await list('?size=100').expect(200));
      const item = find(page, type, targetId);

      expect(item.targetTitle).toBeNull();
      expect(item.targetDate).toBeNull();
    });

    it('🔴 대상이 없는 알림도 줄은 나오고 두 칸만 null 이다', async () => {
      const page = asPage(await list('?size=100').expect(200));
      const item = find(page, 'EVENT_CANCELLED', MISSING_TARGET_ID.toString());

      expect(item.targetTitle).toBeNull();
      expect(item.targetDate).toBeNull();
    });
  });

  // ─────────────────────────────────────────────────────────
  // 커서 (완료 기준)
  // ─────────────────────────────────────────────────────────

  describe('커서', () => {
    it('before 로 이어 받으면 겹침도 빠짐도 없다', async () => {
      const first = asPage(await list('?size=2').expect(200));
      expect(first.items).toHaveLength(2);
      expect(first.hasMore).toBe(true);

      const oldest = first.items[1]?.id;
      const second = asPage(await list(`?before=${oldest}&size=2`).expect(200));

      const firstIds = first.items.map((item) => item.id);
      const secondIds = second.items.map((item) => item.id);
      expect(firstIds.filter((id) => secondIds.includes(id))).toEqual([]);
      expect(second.items).toHaveLength(2);
    });

    it('마지막 묶음에서 hasMore 가 false 다', async () => {
      const page = asPage(await list('?size=100').expect(200));

      expect(page.items).toHaveLength(6);
      expect(page.hasMore).toBe(false);
    });

    it('🔴 첫 묶음 뒤에 새 알림이 적재돼도 이미 본 줄이 다시 오지 않는다', async () => {
      // 이 티켓이 page 를 버리고 커서로 간 이유가 이것이다.
      // page 방식이면 skip 이 밀려 첫 묶음의 마지막 줄이 둘째 묶음에 다시 실린다.
      const first = asPage(await list('?size=2').expect(200));
      const firstIds = first.items.map((item) => item.id);

      const inserted = await prisma.notification.create({
        data: { userId: memberId, type: 'CHARGE_FAILED', targetId: 99n },
        select: { id: true },
      });

      try {
        const oldest = first.items[1]?.id;
        const second = asPage(
          await list(`?before=${oldest}&size=2`).expect(200),
        );
        const secondIds = second.items.map((item) => item.id);

        expect(secondIds.filter((id) => firstIds.includes(id))).toEqual([]);
        // 새로 꽂힌 줄은 더 최신이라 과거 방향 묶음에 들어오지 않는다.
        expect(secondIds).not.toContain(inserted.id.toString());
      } finally {
        await prisma.notification.delete({ where: { id: inserted.id } });
      }
    });

    it('after 는 그보다 새 알림만 준다', async () => {
      const page = asPage(await list('?size=100').expect(200));
      const secondNewest = page.items[1]?.id;

      const polled = asPage(await list(`?after=${secondNewest}`).expect(200));

      expect(polled.items).toHaveLength(1);
      expect(polled.items[0]?.id).toBe(page.items[0]?.id);
    });

    it('새 알림이 없으면 폴링은 빈 배열이지만 개수는 최신값이다', async () => {
      const page = asPage(await list('?size=100').expect(200));
      const newest = page.items[0]?.id;

      const polled = asPage(await list(`?after=${newest}`).expect(200));

      expect(polled.items).toEqual([]);
      expect(polled.totalCount).toBe(6);
      expect(polled.unreadCount).toBe(5);
    });

    it('폴링 응답에는 hasMore 가 없다', async () => {
      const page = asPage(await list('?size=100').expect(200));
      const newest = page.items[0]?.id;

      const polled = asPage(await list(`?after=${newest}`).expect(200));

      expect(polled.hasMore).toBeUndefined();
    });

    it('두 개수는 커서와 무관하게 전체 기준이다', async () => {
      const page = asPage(await list('?size=1').expect(200));

      expect(page.items).toHaveLength(1);
      expect(page.totalCount).toBe(6);
      expect(page.unreadCount).toBe(5);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 검증 (400)
  // ─────────────────────────────────────────────────────────

  describe('잘못된 요청', () => {
    it.each(['?size=0', '?size=101', '?size=abc'])(
      '%s 는 400 이다',
      async (query) => {
        const response = await list(query).expect(400);
        expect(asError(response).error.code).toBe(
          ERROR_CODES.VALIDATION_FAILED,
        );
      },
    );

    it.each(['?after=0', '?after=01', '?before=-1', '?after=abc'])(
      '%s 는 400 이다 — 커서는 앞자리 0 없는 양의 정수다',
      async (query) => {
        const response = await list(query).expect(400);
        expect(asError(response).error.code).toBe(
          ERROR_CODES.VALIDATION_FAILED,
        );
      },
    );

    it('after 와 before 를 함께 주면 400 이다', async () => {
      const response = await list('?after=10&before=5').expect(400);
      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('🔴 page 는 400 이다 — 전환 전 FE 가 보내면 조용히 통하지 않는다', async () => {
      // `forbidNonWhitelisted: true` 라 정의되지 않은 파라미터가 거절된다.
      // S15P21A503-904 가 FE 를 커서로 옮길 때까지 이 400 이 그대로 보인다.
      const response = await list('?page=1&size=20').expect(400);
      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 0건
  // ─────────────────────────────────────────────────────────

  it('알림이 하나도 없으면 빈 배열과 0 이 온다', async () => {
    const otherToken = await issueToken(OTHER.loginId);
    await prisma.notification.deleteMany({ where: { userId: otherId } });

    const response = await request(app.getHttpServer())
      .get(`/api/v1/users/${otherId}/notifications`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);

    expect(asPage(response)).toEqual({
      items: [],
      totalCount: 0,
      unreadCount: 0,
      hasMore: false,
    });
  });
});
