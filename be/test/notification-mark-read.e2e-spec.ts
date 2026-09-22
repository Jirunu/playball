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
 * 알림 읽음 처리 (S15P21A503-877, 에픽 -869).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 유닛 스펙(`notifications.service.spec.ts`)이 보는 것은 **쿼리를 어떻게 만드는가**다.
 * 목 Prisma 는 `where` 를 실행하지 않으므로 완료 기준 두 문장이 **실제로 지켜지는지**는
 * 거기서 보이지 않는다.
 *
 * | 완료 기준 | 여기서 보는 것 |
 * |---|---|
 * | 남의 알림은 바꾸지 못한다 | 404 가 나오고 **그 알림의 `readAt` 이 여전히 `null`** 이다 |
 * | 다시 호출해도 결과가 같다 | 두 번 불러 **`readAt` 문자열이 글자 그대로 같다** |
 *
 * 그 밖에 목 밖에 있는 것들:
 *
 * 1. 전역 `SelfOnlyGuard` 가 이 `PATCH` 에도 걸리는가 (컨트롤러에 `@UseGuards` 가 없다)
 * 2. 없는 알림과 남의 알림이 **구별되지 않는가** — 응답이 같아야 한다
 * 3. 200 응답이 봉투에 싸이고 BIGINT 가 문자열로 직렬화되는가
 * 4. 읽음 처리가 목록의 `unreadCount` 에 반영되는가 (두 엔드포인트가 같은 칸을 본다)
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
  loginId: 'e2e-notifread-user',
  nickname: 'e2e읽음일반',
  walletAddress: '0x00000000000000000000000000000000000e2e31',
  address: '서울특별시 송파구 올림픽로 25',
  email: 'e2e-notifread-user@example.com',
  phone: '010-0000-0031',
};

const OTHER = {
  loginId: 'e2e-notifread-other',
  nickname: 'e2e읽음타인',
  walletAddress: '0x00000000000000000000000000000000000e2e32',
  address: '인천광역시 미추홀구 매소홀로 618',
  email: 'e2e-notifread-other@example.com',
  phone: '010-0000-0032',
};

const LOGIN_IDS = [MEMBER.loginId, OTHER.loginId];

const EVENT_TITLE = 'e2e 읽음 처리 경기';
const EVENT_STARTS_AT = '2026-09-23T09:30:00.000Z';
/** 어떤 사용자의 것도 아닌 id. 남의 알림과 응답이 같아야 한다. */
const MISSING_NOTIFICATION_ID = '987654321';

type Item = {
  id: string;
  type: string;
  targetId: string;
  targetTitle: string | null;
  targetDate: string | null;
  readAt: string | null;
  createdAt: string;
};
type SuccessBody = { success: true; data: Item };
type ErrorBody = { success: false; error: { code: string } };

function asItem(response: request.Response): Item {
  return (response.body as SuccessBody).data;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('알림 읽음 처리 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let memberId: bigint;
  let otherId: bigint;
  let eventId: bigint;

  /** 안 읽은 내 알림 (`CHARGE_FAILED`). 대상 이름이 없는 종류다. */
  let unreadId: bigint;
  /** 안 읽은 내 알림 (`EVENT_CANCELLED`). 응답에 이름·날짜가 실려야 한다. */
  let unreadWithTargetId: bigint;
  /** 이미 읽힌 채로 시작하는 내 알림. 멱등을 여기서 본다. */
  let alreadyReadId: bigint;
  /** 남의 알림. 어떤 호출로도 `readAt` 이 채워지면 안 된다. */
  let othersId: bigint;

  /** 이미 읽힌 알림에 처음부터 박혀 있는 시각. 이 값이 **바뀌면 안 된다.** */
  const ALREADY_READ_AT = new Date('2026-09-22T04:00:00.000Z');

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
    eventId = await seedEvent();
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
        chainEventId: 'e2e-notifread-event-1',
        category: 'BASEBALL',
        title: EVENT_TITLE,
        status: 'CANCELLED',
        startsAt: new Date(EVENT_STARTS_AT),
        closesAt: new Date('2026-09-23T09:20:00.000Z'),
        metadataHash: `0x${'d'.repeat(64)}`,
        minBet: 100n,
        maxBet: 10_000n,
        createdBy: memberId,
        chainId: 31337,
        txHash: `0x${'e'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 4n,
      },
      select: { id: true },
    });
    return event.id;
  }

  async function seedNotifications(): Promise<void> {
    const at = (minutes: number) => new Date(Date.UTC(2026, 8, 22, 5, minutes));

    unreadId = (
      await prisma.notification.create({
        data: {
          userId: memberId,
          type: 'CHARGE_FAILED',
          targetId: 11n,
          createdAt: at(1),
        },
        select: { id: true },
      })
    ).id;

    unreadWithTargetId = (
      await prisma.notification.create({
        data: {
          userId: memberId,
          type: 'EVENT_CANCELLED',
          targetId: eventId,
          createdAt: at(2),
        },
        select: { id: true },
      })
    ).id;

    alreadyReadId = (
      await prisma.notification.create({
        data: {
          userId: memberId,
          type: 'WITHDRAWAL_FAILED',
          targetId: 12n,
          readAt: ALREADY_READ_AT,
          createdAt: at(3),
        },
        select: { id: true },
      })
    ).id;

    othersId = (
      await prisma.notification.create({
        data: {
          userId: otherId,
          type: 'EVENT_CANCELLED',
          targetId: eventId,
          createdAt: at(4),
        },
        select: { id: true },
      })
    ).id;
  }

  async function issueToken(loginId: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId, password: PASSWORD })
      .expect(200);

    return (response.body as { data: { accessToken: string } }).data
      .accessToken;
  }

  /** 내 경로로 그 알림을 읽음 처리한다. */
  function markRead(notificationId: bigint | string) {
    return request(app.getHttpServer())
      .patch(
        `/api/v1/users/${memberId}/notifications/${notificationId.toString()}/read`,
      )
      .set('Authorization', `Bearer ${token}`);
  }

  /** DB 의 `readAt` 을 직접 본다 — 응답이 아니라 실제로 바뀌었는지 확인할 때 쓴다. */
  async function readAtOf(notificationId: bigint): Promise<Date | null> {
    const row = await prisma.notification.findUniqueOrThrow({
      where: { id: notificationId },
      select: { readAt: true },
    });
    return row.readAt;
  }

  // ─────────────────────────────────────────────────────────
  // 인증 · 소유권
  // ─────────────────────────────────────────────────────────

  it('토큰이 없으면 401 이다', async () => {
    const response = await request(app.getHttpServer())
      .patch(`/api/v1/users/${memberId}/notifications/${unreadId}/read`)
      .expect(401);

    expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
  });

  it('남의 userId 는 403 이다 — 컨트롤러에 가드가 없어도 전역이 잡는다', async () => {
    const response = await request(app.getHttpServer())
      .patch(`/api/v1/users/${otherId}/notifications/${othersId}/read`)
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
    // 🔴 가드가 던졌으니 DB 는 건드려지지 않았어야 한다.
    expect(await readAtOf(othersId)).toBeNull();
  });

  it('notificationId 가 형식에 맞지 않으면 400 이다', async () => {
    const response = await markRead('abc').expect(400);

    expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  // ─────────────────────────────────────────────────────────
  // 완료 기준 ① — 남의 알림은 바꾸지 못한다
  // ─────────────────────────────────────────────────────────

  it('🔴 내 userId 로 불러도 남의 알림 id 는 404 이고, 그 알림은 안 읽음 그대로다', async () => {
    // `SelfOnlyGuard` 는 이 조합을 보지 못한다 — 경로의 userId 가 본인이기 때문이다.
    const response = await markRead(othersId).expect(404);

    expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    // 🔴 응답만 404 이고 실제로는 갱신됐다면 완료 기준이 깨진 것이다.
    expect(await readAtOf(othersId)).toBeNull();
  });

  it('🔴 없는 알림 id 도 같은 404 다 — 남의 알림과 구별되지 않는다', async () => {
    const response = await markRead(MISSING_NOTIFICATION_ID).expect(404);

    expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
  });

  it('🔴 BIGINT 를 넘는 id 도 500 이 아니라 같은 404 다', async () => {
    // 형식은 멀쩡해서 정규식을 통과하고 BigInt 변환도 성공한다. 그대로 쿼리에 넣으면
    // 드라이버가 던져 500 이 나간다 (`bigint-range.ts`).
    const response = await markRead('99999999999999999999').expect(404);

    expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
  });

  // ─────────────────────────────────────────────────────────
  // 읽음 처리 · 응답 모양
  // ─────────────────────────────────────────────────────────

  it('안 읽은 알림을 읽음으로 바꾸고 수정된 줄을 돌려준다', async () => {
    expect(await readAtOf(unreadId)).toBeNull();

    const item = asItem(await markRead(unreadId).expect(200));

    expect(item.id).toBe(unreadId.toString());
    expect(item.readAt).toEqual(expect.any(String));
    // 응답의 시각과 DB 의 시각이 같아야 한다 — 봉투만 그럴듯한 경우를 거른다.
    expect(await readAtOf(unreadId)).toEqual(new Date(item.readAt ?? ''));
  });

  it('대상이 있는 종류는 targetTitle · targetDate 도 함께 온다 — 목록 항목과 같은 모양이다', async () => {
    const item = asItem(await markRead(unreadWithTargetId).expect(200));

    expect(item).toMatchObject({
      type: 'EVENT_CANCELLED',
      targetId: eventId.toString(),
      targetTitle: EVENT_TITLE,
      targetDate: EVENT_STARTS_AT,
    });
  });

  it('BIGINT 는 문자열로 직렬화된다', async () => {
    const item = asItem(await markRead(unreadId).expect(200));

    expect(typeof item.id).toBe('string');
    expect(typeof item.targetId).toBe('string');
  });

  // ─────────────────────────────────────────────────────────
  // 완료 기준 ② — 다시 호출해도 결과가 같다
  // ─────────────────────────────────────────────────────────

  it('🔴 이미 읽은 알림을 다시 불러도 200 이고 처음 읽은 시각이 그대로다', async () => {
    const item = asItem(await markRead(alreadyReadId).expect(200));

    // 무조건 `now()` 를 쓰면 여기서 시각이 갱신된다.
    expect(item.readAt).toBe(ALREADY_READ_AT.toISOString());
    expect(await readAtOf(alreadyReadId)).toEqual(ALREADY_READ_AT);
  });

  it('🔴 같은 알림을 연달아 두 번 불러도 두 응답의 readAt 이 글자 그대로 같다', async () => {
    const first = asItem(await markRead(unreadId).expect(200));
    const second = asItem(await markRead(unreadId).expect(200));

    expect(second.readAt).toBe(first.readAt);
  });

  // ─────────────────────────────────────────────────────────
  // 목록과의 연결
  // ─────────────────────────────────────────────────────────

  it('읽음 처리가 목록의 unreadCount 에 반영된다', async () => {
    const list = () =>
      request(app.getHttpServer())
        .get(`/api/v1/users/${memberId}/notifications?size=100`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

    const unreadCount = async (): Promise<number> =>
      ((await list()).body as { data: { unreadCount: number } }).data
        .unreadCount;

    const before = await unreadCount();

    // 앞선 케이스들이 내 알림 셋을 모두 읽음으로 만들어 뒀다. 새로 한 줄을 넣어 센다.
    const fresh = await prisma.notification.create({
      data: { userId: memberId, type: 'CHARGE_FAILED', targetId: 99n },
      select: { id: true },
    });

    expect(await unreadCount()).toBe(before + 1);

    await markRead(fresh.id).expect(200);

    expect(await unreadCount()).toBe(before);
  });
});
