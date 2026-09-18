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
 * 베팅 이벤트 댓글 (S15P21A503-723).
 *
 * ## 이 스펙만 볼 수 있는 것
 *
 * 쿼리 모양과 `hasMore` 경계는 `comments.service.spec.ts` 가 목으로 덮었다. 여기서 보려는
 * 것은 **실 DB 와 HTTP 경계에서만 드러나는 것들**이다.
 *
 * 1. **가드 배선** — `@OptionalAuth()` 를 클래스가 아니라 GET 메서드에만 붙였다.
 *    잘못 붙이면 **작성까지 비로그인에 열린다**. 401·403 이 여기서만 확인된다
 * 2. **`mine` 이 실제로 채워지는가** — 토큰을 실은 요청에서만 `true` 가 나온다.
 *    `@ApiBearerAuth()` 를 빠뜨리면 Swagger 에서 조용히 늘 `false` 가 되는 자리다
 * 3. 🔴 **사용자 삭제가 FK 로 막히지 않는가** — e2e 42개 파일이 `user.deleteMany` 로
 *    정리하므로, `onDelete: Cascade` 가 없으면 **댓글을 만든 스펙이 전부 깨진다**.
 *    `UserConsent` 주석이 예고한 함정이다
 * 4. **소프트 삭제가 세 조회에서 다르게 보이는가** — 목록에는 **묘비로 남고**,
 *    `totalCount` 에서는 빠지고, `deletedIds` 에도 나온다 (S15P21A503-743 에서 첫 항목이
 *    "목록에서 빠지고" 에서 뒤집혔다). 실 DB 가 아니면 셋이 함께 도는 것을 못 본다
 * 5. **클린봇이 400 을 내고 행이 안 생기는가**
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ⚠️ **레이트리밋은 여기서 검증되지 않는다.** `.env.test` 가
 * `THROTTLE_DEFAULT_LIMIT=100000` 으로 상한을 꺼 두기 때문이다(그래야 e2e 175건이 429 로
 * 깨지지 않는다 — `app.module.ts` 주석). `@Throttle` 값이 실제로 충분한지는 `be/.env`
 * 기본값으로 띄워 손으로 확인한다.
 */

const PASSWORD = 'password1234!';
const EVENT_PATH = (eventId: bigint | string) =>
  `/api/v1/betting-events/${eventId.toString()}/comments`;
const COMMENT_PATH = (commentId: string) => `/api/v1/comments/${commentId}`;

const CHAIN_EVENT_ID = 'e2e-comments-7723';

const AUTHOR = {
  loginId: 'e2e-comment-author',
  nickname: 'e2e댓글작성자',
  walletAddress: '0x00000000000000000000000000000000000e2e91',
};
const OTHER = {
  loginId: 'e2e-comment-other',
  nickname: 'e2e댓글타인',
  walletAddress: '0x00000000000000000000000000000000000e2e92',
};

type ErrorBody = { success: false; error: { code: string } };
type CommentItem = {
  id: string;
  /** 묘비에는 없다 (S15P21A503-743) */
  author?: { userId: string; nickname: string };
  body: string;
  createdAt: string;
  mine: boolean;
  deleted: boolean;
};
type Page = {
  items: CommentItem[];
  deletedIds?: string[];
  totalCount: number;
  hasMore?: boolean;
};

describe('베팅 이벤트 댓글 (Real DB: 5443)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  let authorId: bigint;
  let otherId: bigint;
  let authorToken: string;
  let otherToken: string;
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

    authorId = (await seedUser(AUTHOR)).id;
    otherId = (await seedUser(OTHER)).id;
    authorToken = await issueToken(AUTHOR.loginId);
    otherToken = await issueToken(OTHER.loginId);
    eventId = await seedEvent();
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  beforeEach(async () => {
    await prisma.eventComment.deleteMany({ where: { eventId } });
  });

  async function cleanUp(): Promise<void> {
    await prisma.eventComment.deleteMany({
      where: { user: { loginId: { in: [AUTHOR.loginId, OTHER.loginId] } } },
    });
    await prisma.bettingOption.deleteMany({
      where: { event: { chainEventId: CHAIN_EVENT_ID } },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: CHAIN_EVENT_ID },
    });
    await prisma.user.deleteMany({
      where: { loginId: { in: [AUTHOR.loginId, OTHER.loginId] } },
    });
  }

  async function seedUser(user: typeof AUTHOR) {
    return prisma.user.create({
      data: {
        loginId: user.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: user.nickname,
        role: 'USER',
        walletAddress: user.walletAddress,
        address: '서울특별시 강남구 테헤란로 1',
        email: `${user.loginId}@example.com`,
        phone: '010-0000-0723',
      },
      select: { id: true },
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

  /** 인덱서를 거치지 않고 프로젝션 행을 직접 만든다 — 이 스펙이 보려는 것은 댓글이다. */
  async function seedEvent(): Promise<bigint> {
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: CHAIN_EVENT_ID,
        category: 'BASEBALL',
        title: 'e2e 댓글 경기',
        status: 'OPEN',
        startsAt: new Date('2026-09-20T09:00:00.000Z'),
        closesAt: new Date('2026-09-20T08:50:00.000Z'),
        metadataHash: `0x${'c'.repeat(64)}`,
        minBet: 100n,
        maxBet: 10000n,
        createdBy: authorId,
        chainId: 31337,
        txHash: `0x${'d'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 3n,
      },
      select: { id: true },
    });
    return event.id;
  }

  /** 댓글을 직접 심는다. 순서가 중요한 케이스에서 `POST` 왕복을 줄인다. */
  async function seedComment(body: string, userId = authorId): Promise<bigint> {
    const row = await prisma.eventComment.create({
      data: { eventId, userId, body },
      select: { id: true },
    });
    return row.id;
  }

  function get(query = '') {
    return request(app.getHttpServer()).get(`${EVENT_PATH(eventId)}${query}`);
  }

  describe('조회 — 비로그인에 열려 있다', () => {
    it('토큰 없이 200 이고 mine 이 전부 false 다', async () => {
      await seedComment('라인업 올라왔어요');

      const response = await get().expect(200);
      const page = (response.body as { data: Page }).data;

      expect(page.items).toHaveLength(1);
      expect(page.items[0]?.mine).toBe(false);
      expect(page.totalCount).toBe(1);
    });

    /*
      🔴 `@ApiBearerAuth()` 를 빠뜨리면 Swagger UI 가 토큰을 안 실어 이 값이 늘 false 로
      보인다 — S15P21A503-634 에서 `myBetPlaced` 가 실제로 그랬고 아무도 몰랐다.
      여기서는 supertest 가 헤더를 직접 실으므로 **가드 배선 자체**를 본다.
    */
    it('토큰을 실으면 내 댓글만 mine=true 다', async () => {
      await seedComment('내가 쓴 것', authorId);
      await seedComment('남이 쓴 것', otherId);

      const response = await get()
        .set('Authorization', `Bearer ${authorToken}`)
        .expect(200);
      const page = (response.body as { data: Page }).data;

      const mine = Object.fromEntries(
        page.items.map((item) => [item.body, item.mine]),
      );
      expect(mine).toEqual({ '내가 쓴 것': true, '남이 쓴 것': false });
    });

    it('작성자 응답에 walletAddress 가 없다', async () => {
      await seedComment('지갑 주소가 새면 안 된다');

      const response = await get().expect(200);
      expect(JSON.stringify(response.body)).not.toContain(
        AUTHOR.walletAddress.toLowerCase(),
      );
    });

    it('깨진 토큰은 익명이 아니라 401 이다', async () => {
      await get().set('Authorization', 'Bearer not-a-token').expect(401);
    });
  });

  describe('조회 파라미터', () => {
    it('after 와 before 를 함께 주면 400 이다', async () => {
      const response = await get('?after=1&before=2').expect(400);
      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.VALIDATION_FAILED,
      );
    });

    /*
      전역 `forbidNonWhitelisted: true` 가 지킨다. 설계 원안의 `refresh=1` 을 없앴으므로
      그것을 보내면 거절되는 것이 맞다 — 조용히 무시되면 프론트가 못 알아챈다.
    */
    it('정의되지 않은 파라미터(refresh 포함)는 400 이다', async () => {
      await get('?refresh=1').expect(400);
      await get('?page=1').expect(400);
    });

    it('size 가 상한을 넘으면 400 이다', async () => {
      await get('?size=101').expect(400);
    });

    it('형식이 틀린 커서는 400 이다', async () => {
      await get('?after=abc').expect(400);
      await get('?before=007').expect(400);
    });

    it('없는 이벤트의 목록은 빈 배열이다', async () => {
      const response = await request(app.getHttpServer())
        .get(EVENT_PATH(999_999_999n))
        .expect(200);

      const page = (response.body as { data: Page }).data;
      expect(page.items).toEqual([]);
      expect(page.totalCount).toBe(0);
    });
  });

  describe('커서 모드', () => {
    it('after 는 그보다 새 것만 주고 hasMore 를 안 싣는다', async () => {
      const first = await seedComment('첫 번째');
      await seedComment('두 번째');

      const response = await get(`?after=${first.toString()}`).expect(200);
      const page = (response.body as { data: Page }).data;

      expect(page.items.map((item) => item.body)).toEqual(['두 번째']);
      expect(page.hasMore).toBeUndefined();
      expect(page.deletedIds).toEqual([]);
    });

    it('before 는 그보다 오래된 것만 준다', async () => {
      await seedComment('첫 번째');
      const second = await seedComment('두 번째');

      const response = await get(`?before=${second.toString()}`).expect(200);
      const page = (response.body as { data: Page }).data;
      expect(page.items.map((item) => item.body)).toEqual(['첫 번째']);
    });

    it('items 는 id 내림차순이다 (화면 순서와 무관하다)', async () => {
      await seedComment('오래된 것');
      await seedComment('새 것');

      const response = await get().expect(200);
      const page = (response.body as { data: Page }).data;
      expect(page.items.map((item) => item.body)).toEqual([
        '새 것',
        '오래된 것',
      ]);
    });

    it('hasMore 는 남은 게 정확히 size 개일 때 false 다', async () => {
      await seedComment('하나');
      await seedComment('둘');

      const exact = await get('?size=2').expect(200);
      expect((exact.body as { data: Page }).data.hasMore).toBe(false);

      const partial = await get('?size=1').expect(200);
      expect((partial.body as { data: Page }).data.hasMore).toBe(true);
    });
  });

  describe('작성 — 로그인이 필요하다', () => {
    /*
      🔴 `@OptionalAuth()` 를 클래스 단위로 붙이면 여기가 201 이 된다. GET 메서드에만
      붙였는지를 이 한 줄이 지킨다.
    */
    it('비로그인 작성은 401 이다', async () => {
      await request(app.getHttpServer())
        .post(EVENT_PATH(eventId))
        .send({ body: '비로그인이 쓰면 안 된다' })
        .expect(401);
    });

    it('로그인하면 201 이고 mine=true 로 돌아온다', async () => {
      const response = await request(app.getHttpServer())
        .post(EVENT_PATH(eventId))
        .set('Authorization', `Bearer ${authorToken}`)
        .send({ body: '오늘 개잘하네' })
        .expect(201);

      const item = (response.body as { data: CommentItem }).data;
      expect(item.body).toBe('오늘 개잘하네');
      expect(item.mine).toBe(true);
      // 작성 응답은 절대 묘비일 수 없다 — `author` 가 선택 필드지만 여기서는 항상 있다.
      expect(item.deleted).toBe(false);
      expect(item.author?.nickname).toBe(AUTHOR.nickname);
    });

    it('앞뒤 공백을 잘라서 저장한다', async () => {
      const response = await request(app.getHttpServer())
        .post(EVENT_PATH(eventId))
        .set('Authorization', `Bearer ${authorToken}`)
        .send({ body: '  공백이 붙어 있다  ' })
        .expect(201);

      expect((response.body as { data: CommentItem }).data.body).toBe(
        '공백이 붙어 있다',
      );
    });

    it('빈 본문과 공백만 있는 본문은 400 이다', async () => {
      for (const body of ['', '   ']) {
        await request(app.getHttpServer())
          .post(EVENT_PATH(eventId))
          .set('Authorization', `Bearer ${authorToken}`)
          .send({ body })
          .expect(400);
      }
    });

    it('201자는 400 이다', async () => {
      await request(app.getHttpServer())
        .post(EVENT_PATH(eventId))
        .set('Authorization', `Bearer ${authorToken}`)
        .send({ body: '가'.repeat(201) })
        .expect(400);
    });

    it('없는 이벤트에 쓰면 404 다', async () => {
      const response = await request(app.getHttpServer())
        .post(EVENT_PATH(999_999_999n))
        .set('Authorization', `Bearer ${authorToken}`)
        .send({ body: '없는 경기' })
        .expect(404);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NOT_FOUND,
      );
    });
  });

  describe('🔴 클린봇', () => {
    it('부적절한 표현은 400 이고 행이 생기지 않는다', async () => {
      const response = await request(app.getHttpServer())
        .post(EVENT_PATH(eventId))
        .set('Authorization', `Bearer ${authorToken}`)
        .send({ body: '씨발 뭐야' })
        .expect(400);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.COMMENT_PROFANITY_DETECTED,
      );
      expect(await prisma.eventComment.count({ where: { eventId } })).toBe(0);
    });

    /*
      야구 응원 어휘는 일상 대화보다 거칠다. 오탐 목록의 정본은
      `src/modules/comments/lib/profanity.spec.ts` 이고, 여기서는 **HTTP 경계까지
      살아서 통과하는지**만 본다.
    */
    it('정상 응원 문구는 통과한다', async () => {
      for (const body of ['불펜 개터졌다', '타격 미쳤네', '역전 가자!!']) {
        await request(app.getHttpServer())
          .post(EVENT_PATH(eventId))
          .set('Authorization', `Bearer ${authorToken}`)
          .send({ body })
          .expect(201);
      }
    });
  });

  describe('삭제 — 본인 것만', () => {
    it('남의 댓글은 403 이다', async () => {
      const id = await seedComment('내 댓글', authorId);

      const response = await request(app.getHttpServer())
        .delete(COMMENT_PATH(id.toString()))
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(403);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.FORBIDDEN,
      );
    });

    it('비로그인 삭제는 401 이다', async () => {
      const id = await seedComment('내 댓글');
      await request(app.getHttpServer())
        .delete(COMMENT_PATH(id.toString()))
        .expect(401);
    });

    it('없는 댓글은 COMMENT_NOT_FOUND 다 (공통 NOT_FOUND 가 아니다)', async () => {
      const response = await request(app.getHttpServer())
        .delete(COMMENT_PATH('999999999'))
        .set('Authorization', `Bearer ${authorToken}`)
        .expect(404);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.COMMENT_NOT_FOUND,
      );
    });

    it('내 댓글은 204 이고 두 번째는 404 다', async () => {
      const id = await seedComment('지울 것');

      await request(app.getHttpServer())
        .delete(COMMENT_PATH(id.toString()))
        .set('Authorization', `Bearer ${authorToken}`)
        .expect(204);

      await request(app.getHttpServer())
        .delete(COMMENT_PATH(id.toString()))
        .set('Authorization', `Bearer ${authorToken}`)
        .expect(404);
    });
  });

  describe('🔴 소프트 삭제 — 세 조회에서 다르게 보인다', () => {
    /*
      🔴 **목록에는 남고 `totalCount` 에서만 빠진다** (S15P21A503-743).

      723 은 목록에서도 뺐다. 그러면 화면에서 상자가 통째로 사라지며 목록이 위로 당겨져
      읽던 자리가 밀린다. 지금은 자리를 지키는 **묘비**가 된다.
    */
    it('목록에는 묘비로 남고 totalCount 에서만 빠진다', async () => {
      const kept = await seedComment('남는 것');
      const removed = await seedComment('지울 것');

      await request(app.getHttpServer())
        .delete(COMMENT_PATH(removed.toString()))
        .set('Authorization', `Bearer ${authorToken}`)
        .expect(204);

      const list = await get().expect(200);
      const listPage = (list.body as { data: Page }).data;

      // id 내림차순이라 나중에 쓴(그리고 지운) 것이 앞이다.
      expect(listPage.items.map((item) => item.deleted)).toEqual([true, false]);
      expect(listPage.items.map((item) => item.body)).toEqual(['', '남는 것']);
      expect(listPage.totalCount).toBe(1);

      /*
        폴링은 같은 삭제를 **두 경로로** 알린다 — `removed` 가 `after` 보다 새로워서
        `items` 에 묘비로도 오고 `deletedIds` 에도 낀다. 화면은 둘 다 "묘비로 만들라" 로
        해석하므로 멱등이다. 막지 않는다.
      */
      const poll = await get(`?after=${kept.toString()}`).expect(200);
      const pollPage = (poll.body as { data: Page }).data;
      expect(pollPage.deletedIds).toEqual([removed.toString()]);
      expect(pollPage.items.map((item) => item.deleted)).toEqual([true]);
    });

    it('남이 지운 묘비는 mine 이 false 다', async () => {
      const removed = await seedComment('남이 지울 것');

      await request(app.getHttpServer())
        .delete(COMMENT_PATH(removed.toString()))
        .set('Authorization', `Bearer ${authorToken}`)
        .expect(204);

      // 작성자가 아닌 사람의 토큰으로 본다.
      const list = await request(app.getHttpServer())
        .get(EVENT_PATH(eventId))
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(200);

      const [item] = (list.body as { data: Page }).data.items;
      expect(item?.deleted).toBe(true);
      expect(item?.mine).toBe(false);
    });

    it('before 조회에도 묘비가 실린다', async () => {
      const removed = await seedComment('지울 것');
      const newest = await seedComment('가장 새 것');

      await request(app.getHttpServer())
        .delete(COMMENT_PATH(removed.toString()))
        .set('Authorization', `Bearer ${authorToken}`)
        .expect(204);

      const page = await get(`?before=${newest.toString()}`).expect(200);
      const items = (page.body as { data: Page }).data.items;
      expect(items.map((item) => item.deleted)).toEqual([true]);
    });

    /*
      🔴 **이 검사가 이 티켓의 핵심이다.**

      행은 DB 에 그대로 남는다(다음 케이스가 그것을 본다). 그러니 새지 않는 유일한 근거는
      `toItem` 이 응답 직전에 끊는다는 것뿐이다 — 그 한 곳이 뚫리면 세 모드가 **동시에**
      샌다. 그래서 필드가 아니라 **응답 JSON 전체**를 문자열로 훑는다.
    */
    it('지워진 본문·닉네임이 응답 어디에도 없다', async () => {
      const removed = await seedComment('지워질 비밀 문장');

      await request(app.getHttpServer())
        .delete(COMMENT_PATH(removed.toString()))
        .set('Authorization', `Bearer ${authorToken}`)
        .expect(204);

      // 작성자 본인으로 조회한다 — mine 경로까지 같이 막히는지 보려면 이쪽이어야 한다.
      const list = await request(app.getHttpServer())
        .get(EVENT_PATH(eventId))
        .set('Authorization', `Bearer ${authorToken}`)
        .expect(200);

      const raw = JSON.stringify(list.body);
      expect(raw).not.toContain('지워질 비밀 문장');
      expect(raw).not.toContain(AUTHOR.nickname);

      const [item] = (list.body as { data: Page }).data.items;
      expect(item).toBeDefined();
      expect('author' in (item as object)).toBe(false);
      /*
        🔴 **`mine` 만은 실린다** (S15P21A503-745). 화면이 말풍선 좌우·색을 이 값으로
        정하므로 빼면 내가 지운 댓글이 새로고침 후 반대편으로 건너간다. `author` 와 달리
        **남에게는 늘 `false`** 라 밖으로 나가는 정보가 늘지 않는다.
      */
      expect(item?.mine).toBe(true);
    });

    it('행 자체는 남는다 — 물리 삭제가 아니다', async () => {
      const id = await seedComment('지울 것');
      await request(app.getHttpServer())
        .delete(COMMENT_PATH(id.toString()))
        .set('Authorization', `Bearer ${authorToken}`)
        .expect(204);

      const row = await prisma.eventComment.findUnique({
        where: { id },
        select: { deletedAt: true, body: true },
      });
      expect(row?.deletedAt).toBeInstanceOf(Date);
      expect(row?.body).toBe('지울 것');
    });
  });

  /**
   * 🔴 **`onDelete: Cascade` 가 없으면 e2e 42개 파일의 정리 패턴이 깨진다.**
   *
   * 그 스펙들은 `prisma.user.deleteMany` 로 사용자를 직접 지운다. 기본값 `Restrict` 면
   * 댓글이 붙은 사용자는 못 지워 **FK 위반으로 정리가 실패한다** — `UserConsent.user`
   * 주석 ② 가 *"가입 API 를 쓰는 스펙이 생길 때마다 같은 함정을 다시 만난다"* 고 예고한
   * 경우가 이것이다.
   *
   * 반대로 **이벤트는 `Restrict` 여야 한다** — 댓글이 붙은 이벤트가 지워지면 안 되고,
   * 인덱서의 `resetProjections` 도 같은 판단으로 그 삭제를 막는다
   * (`replay.integration-spec.ts`).
   */
  describe('🔴 FK 방향이 관계마다 다르다', () => {
    it('댓글을 쓴 사용자는 삭제할 수 있다 (Cascade)', async () => {
      const temp = await seedUser({
        loginId: 'e2e-comment-cascade',
        nickname: 'e2e댓글캐스케이드',
        walletAddress: '0x00000000000000000000000000000000000e2e93',
      });
      await prisma.eventComment.create({
        data: { eventId, userId: temp.id, body: '곧 지워질 사용자' },
      });

      await expect(
        prisma.user.deleteMany({ where: { id: temp.id } }),
      ).resolves.toEqual({ count: 1 });

      // 댓글도 함께 사라진다.
      expect(
        await prisma.eventComment.count({ where: { userId: temp.id } }),
      ).toBe(0);
    });

    it('댓글이 달린 이벤트는 삭제할 수 없다 (Restrict)', async () => {
      await seedComment('이 이벤트를 지키는 댓글');

      await expect(
        prisma.bettingEvent.delete({ where: { id: eventId } }),
      ).rejects.toThrow();
    });
  });
});
