import { HttpStatus } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { CommentsService } from './comments.service';

/**
 * 댓글 서비스 (S15P21A503-723).
 *
 * Prisma 는 목이다. 여기서 보려는 것은 **어떤 쿼리를 만드는가**이고, 그 셋이 이 티켓에서
 * 가장 틀리기 쉬운 자리다:
 *
 * 1. `deletedAt` 필터가 조회마다 다르다 — **댓글 수만** 거르고 목록·`deletedIds` 는 안 거른다
 *    (S15P21A503-743 에서 목록이 "거른다" 에서 "안 거른다" 로 뒤집혔다)
 * 2. `hasMore` 는 `size + 1` 로 조회해 넘치는지로 판정한다 (경계에서 어긋나기 쉽다)
 * 3. `after`/`before` 의 유무가 모드를 정한다
 *
 * 실제 컬럼·가드·봉투는 `be/test/event-comments.e2e-spec.ts` 가 본다.
 */

const EVENT_ID = 12n;

function viewer(userId = '7'): AuthenticatedUser {
  return {
    userId,
    nickname: '타이거즈팬',
    walletAddress: '0xabc',
    role: 'USER',
    tokenVersion: 0,
  };
}

/** 조회 행 하나. `toItem` 이 기대하는 모양이다. */
function row(id: bigint, userId = 7n) {
  return {
    id,
    body: `댓글 ${id.toString()}`,
    createdAt: new Date('2026-09-17T09:14:22.000Z'),
    deletedAt: null,
    userId,
    user: { id: userId, nickname: '타이거즈팬' },
  };
}

/** 지워진 행 하나. 응답에서 묘비가 되어야 한다 (S15P21A503-743). */
function deletedRow(id: bigint, userId = 7n) {
  return {
    ...row(id, userId),
    deletedAt: new Date('2026-09-17T10:00:00.000Z'),
  };
}

type Mocks = {
  findMany: jest.Mock;
  findUnique: jest.Mock;
  count: jest.Mock;
  create: jest.Mock;
  update: jest.Mock;
  eventCount: jest.Mock;
};

function build(): { service: CommentsService; mocks: Mocks } {
  const mocks: Mocks = {
    findMany: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn().mockResolvedValue(null),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn(),
    update: jest.fn().mockResolvedValue(undefined),
    eventCount: jest.fn().mockResolvedValue(1),
  };

  const prisma = {
    eventComment: {
      findMany: mocks.findMany,
      findUnique: mocks.findUnique,
      count: mocks.count,
      create: mocks.create,
      update: mocks.update,
    },
    bettingEvent: { count: mocks.eventCount },
  } as unknown as PrismaService;

  return { service: new CommentsService(prisma), mocks };
}

describe('CommentsService', () => {
  describe('list — 모드는 after/before 의 유무가 정한다', () => {
    it('최초 진입은 커서 없이 최신순으로 조회한다', async () => {
      const { service, mocks } = build();
      await service.list(EVENT_ID, { size: 20 }, null);

      const [args] = mocks.findMany.mock.calls[0] as [
        { where: Record<string, unknown>; orderBy: unknown; take: number },
      ];
      expect(args.where).toEqual({ eventId: EVENT_ID });
      expect(args.orderBy).toEqual({ id: 'desc' });
    });

    it('before 는 그 id 보다 오래된 것만 본다', async () => {
      const { service, mocks } = build();
      await service.list(EVENT_ID, { before: '1004' }, null);

      const [args] = mocks.findMany.mock.calls[0] as [
        { where: { id?: { lt?: bigint } } },
      ];
      expect(args.where.id).toEqual({ lt: 1004n });
    });

    it('after 는 그 id 보다 새 것만 본다', async () => {
      const { service, mocks } = build();
      await service.list(EVENT_ID, { after: '1024' }, null);

      const [args] = mocks.findMany.mock.calls[0] as [
        { where: { id?: { gt?: bigint } } },
      ];
      expect(args.where.id).toEqual({ gt: 1024n });
    });

    it('after 와 before 를 함께 주면 400 이다', async () => {
      const { service } = build();
      await expect(
        service.list(EVENT_ID, { after: '1', before: '2' }, null),
      ).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_FAILED,
        status: HttpStatus.BAD_REQUEST,
      });
    });
  });

  describe('🔴 deletedAt 필터가 조회마다 다르다', () => {
    /*
      🔴 **댓글 수만 거른다** (S15P21A503-743 에서 목록이 빠졌다).

      목록이 거르면 지워진 댓글이 화면에 도착조차 못 해서 묘비를 그릴 수 없다. 댓글 수는
      반대다 — 묘비까지 세면 "댓글 42개" 가 부푼다.
    */
    it('댓글 수만 지워진 것을 거르고, 목록은 안 거른다', async () => {
      const { service, mocks } = build();
      await service.list(EVENT_ID, {}, null);

      const [listArgs] = mocks.findMany.mock.calls[0] as [
        { where: { deletedAt?: unknown } },
      ];
      const [countArgs] = mocks.count.mock.calls[0] as [
        { where: { deletedAt?: unknown } },
      ];
      expect(listArgs.where).not.toHaveProperty('deletedAt');
      expect(countArgs.where.deletedAt).toBeNull();
    });

    it('after 폴링의 목록도 안 거른다', async () => {
      const { service, mocks } = build();
      await service.list(EVENT_ID, { after: '1024' }, null);

      const [listArgs] = mocks.findMany.mock.calls[0] as [
        { where: { deletedAt?: unknown } },
      ];
      expect(listArgs.where).not.toHaveProperty('deletedAt');
    });

    it('before 조회의 목록도 안 거른다', async () => {
      const { service, mocks } = build();
      await service.list(EVENT_ID, { before: '1004' }, null);

      const [listArgs] = mocks.findMany.mock.calls[0] as [
        { where: { deletedAt?: unknown } },
      ];
      expect(listArgs.where).not.toHaveProperty('deletedAt');
    });

    /*
      🔴 이 검사가 이 파일의 존재 이유다.

      `deletedAt` 조건을 넣으면 두 가지가 한꺼번에 깨진다.
      ① 지워진 행을 못 보므로 **삭제 반영이 조용히 멈춘다** (오류가 안 나서 아무도 모른다)
      ② `deletedAt` 은 인덱스 `(eventId, id DESC)` 에 없어 후처리 필터가 되므로,
         지워진 것이 드물수록 그 이벤트의 댓글을 **더 많이 훑는다**
    */
    it('deletedIds 조회는 deletedAt 으로 거르지 않고 최신 50행만 읽는다', async () => {
      const { service, mocks } = build();
      await service.list(EVENT_ID, { after: '1024' }, null);

      const [recentArgs] = mocks.findMany.mock.calls[1] as [
        { where: Record<string, unknown>; take: number },
      ];
      expect(recentArgs.where).toEqual({ eventId: EVENT_ID });
      expect(recentArgs.where).not.toHaveProperty('deletedAt');
      expect(recentArgs.take).toBe(50);
    });

    it('지워진 행의 id 만 deletedIds 로 나간다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
        { id: 1019n, deletedAt: new Date() },
        { id: 1021n, deletedAt: null },
      ]);

      const page = await service.list(EVENT_ID, { after: '1024' }, null);
      expect(page.deletedIds).toEqual(['1019']);
    });

    it('폴링 응답에는 hasMore 를 싣지 않는다', async () => {
      const { service } = build();
      const page = await service.list(EVENT_ID, { after: '1024' }, null);
      expect(page.hasMore).toBeUndefined();
    });

    it('최초·이전 조회 응답에는 deletedIds 를 싣지 않는다', async () => {
      const { service } = build();
      const page = await service.list(EVENT_ID, {}, null);
      expect(page.deletedIds).toBeUndefined();
    });
  });

  describe('🔴 hasMore 는 size + 1 로 판정한다', () => {
    it('size + 1 개를 조회한다', async () => {
      const { service, mocks } = build();
      await service.list(EVENT_ID, { size: 20 }, null);

      const [args] = mocks.findMany.mock.calls[0] as [{ take: number }];
      expect(args.take).toBe(21);
    });

    /*
      `items.length < size` 로 추론하면 여기서 어긋난다 — 남은 게 정확히 size 개일 때
      버튼이 그대로 있고, 눌렀을 때 0개가 온다.
    */
    it('정확히 size 개가 남았으면 hasMore 는 false 이고 size 개만 돌려준다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce(
        Array.from({ length: 3 }, (_, i) => row(BigInt(100 - i))),
      );

      const page = await service.list(EVENT_ID, { size: 3 }, null);
      expect(page.hasMore).toBe(false);
      expect(page.items).toHaveLength(3);
    });

    it('size 를 넘치면 hasMore 는 true 이고 넘친 행은 버린다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce(
        Array.from({ length: 4 }, (_, i) => row(BigInt(100 - i))),
      );

      const page = await service.list(EVENT_ID, { size: 3 }, null);
      expect(page.hasMore).toBe(true);
      expect(page.items).toHaveLength(3);
    });
  });

  describe('mine — 닉네임이 아니라 id 로 판정한다', () => {
    it('내 댓글만 true 다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([row(1n, 7n), row(2n, 9n)]);

      const page = await service.list(EVENT_ID, {}, viewer('7'));
      expect(page.items.map((item) => item.mine)).toEqual([true, false]);
    });

    it('비로그인이면 전부 false 다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([row(1n, 7n), row(2n, 9n)]);

      const page = await service.list(EVENT_ID, {}, null);
      expect(page.items.map((item) => item.mine)).toEqual([false, false]);
    });
  });

  describe('응답 필드', () => {
    it('id 를 문자열로 내보내고 walletAddress 를 싣지 않는다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([row(1025n, 7n)]);

      const page = await service.list(EVENT_ID, {}, null);
      const [item] = page.items;
      expect(item?.id).toBe('1025');
      expect(item?.author).toEqual({ userId: '7', nickname: '타이거즈팬' });
      expect(JSON.stringify(page)).not.toContain('walletAddress');
    });

    it('totalCount 는 살아 있는 댓글 수다', async () => {
      const { service, mocks } = build();
      mocks.count.mockResolvedValueOnce(42);

      const page = await service.list(EVENT_ID, {}, null);
      expect(page.totalCount).toBe(42);
    });
  });

  /*
    🔴 **지워진 본문이 밖으로 나가지 않는지** (S15P21A503-743).

    `toItem` 한 곳에서 끊으므로 세 모드가 같은 보장을 받는다. 그 한 곳이 뚫리면 세 모드가
    **동시에** 샌다 — 그래서 여기 검사가 촘촘하다.
  */
  describe('🔴 묘비 — 지워진 댓글은 내용 없이 실린다', () => {
    it('본문과 작성자가 응답에 없다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([deletedRow(1025n, 7n)]);

      const page = await service.list(EVENT_ID, {}, viewer('7'));
      const [item] = page.items;

      expect(item?.deleted).toBe(true);
      expect(item?.body).toBe('');
      expect(item?.author).toBeUndefined();
      expect(JSON.stringify(page)).not.toContain('댓글 1025');
      expect(JSON.stringify(page)).not.toContain('타이거즈팬');
    });

    /*
      🔴 **`mine` 만은 묘비에도 실린다** (S15P21A503-745 에서 743 의 `false` 고정을 풀었다).

      `author` 를 빼는 것과 모순처럼 보이지만 **노출 범위가 다르다** — `author` 는 모든
      조회자가 보고, `mine` 은 본인에게만 `true` 다. 남에게는 늘 `false` 라 밖으로 나가는
      정보가 늘지 않는다. 화면은 이 값으로 말풍선 좌우·색을 정하므로, 빼면 내가 지운
      댓글이 새로고침 후 반대편으로 건너간다.
    */
    it('내가 쓴 것이면 mine 이 true 다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([deletedRow(1025n, 7n)]);

      const page = await service.list(EVENT_ID, {}, viewer('7'));
      expect(page.items[0]?.mine).toBe(true);
    });

    it('남이 쓴 것이면 mine 이 false 다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([deletedRow(1025n, 9n)]);

      const page = await service.list(EVENT_ID, {}, viewer('7'));
      expect(page.items[0]?.mine).toBe(false);
    });

    it('비로그인이면 묘비도 전부 false 다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([deletedRow(1025n, 7n)]);

      const page = await service.list(EVENT_ID, {}, null);
      expect(page.items[0]?.mine).toBe(false);
    });

    it('mine 이 true 여도 본문·작성자는 여전히 안 나간다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([deletedRow(1025n, 7n)]);

      const page = await service.list(EVENT_ID, {}, viewer('7'));
      expect(page.items[0]?.body).toBe('');
      expect(page.items[0]?.author).toBeUndefined();
      expect(JSON.stringify(page)).not.toContain('댓글 1025');
    });

    it('id 와 작성 시각은 남는다 — 자리를 지켜야 한다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([deletedRow(1025n)]);

      const page = await service.list(EVENT_ID, {}, null);
      expect(page.items[0]?.id).toBe('1025');
      expect(page.items[0]?.createdAt).toBe('2026-09-17T09:14:22.000Z');
    });

    it('살아 있는 댓글은 deleted 가 false 다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([row(1025n)]);

      const page = await service.list(EVENT_ID, {}, null);
      expect(page.items[0]?.deleted).toBe(false);
    });

    it('묘비와 살아 있는 것이 섞여도 각각 맞게 나간다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValueOnce([deletedRow(1026n), row(1025n)]);

      const page = await service.list(EVENT_ID, {}, null);
      expect(page.items.map((item) => item.deleted)).toEqual([true, false]);
      expect(page.items.map((item) => item.body)).toEqual(['', '댓글 1025']);
    });
  });

  describe('create', () => {
    it('부적절한 표현은 400 이고 저장하지 않는다', async () => {
      const { service, mocks } = build();
      await expect(
        service.create(EVENT_ID, '씨발', viewer()),
      ).rejects.toMatchObject({
        code: ERROR_CODES.COMMENT_PROFANITY_DETECTED,
        status: HttpStatus.BAD_REQUEST,
      });
      expect(mocks.create).not.toHaveBeenCalled();
    });

    it('없는 이벤트면 404 다', async () => {
      const { service, mocks } = build();
      mocks.eventCount.mockResolvedValueOnce(0);

      await expect(
        service.create(EVENT_ID, '안녕하세요', viewer()),
      ).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
        status: HttpStatus.NOT_FOUND,
      });
      expect(mocks.create).not.toHaveBeenCalled();
    });

    it('정상 본문은 저장하고 방금 만든 줄을 mine=true · deleted=false 로 돌려준다', async () => {
      const { service, mocks } = build();
      mocks.create.mockResolvedValueOnce(row(1030n, 7n));

      const item = await service.create(EVENT_ID, '오늘 개잘하네', viewer('7'));
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { eventId: EVENT_ID, userId: 7n, body: '오늘 개잘하네' },
        }),
      );
      expect(item.mine).toBe(true);
      // 갓 만든 행이라 묘비일 수 없다 — 화면이 이 응답을 그대로 목록에 붙인다.
      expect(item.deleted).toBe(false);
      expect(item.author).toEqual({ userId: '7', nickname: '타이거즈팬' });
    });
  });

  describe('remove — 소프트 삭제다', () => {
    it('없는 댓글은 COMMENT_NOT_FOUND 다', async () => {
      const { service } = build();
      await expect(service.remove(1n, viewer())).rejects.toMatchObject({
        code: ERROR_CODES.COMMENT_NOT_FOUND,
        status: HttpStatus.NOT_FOUND,
      });
    });

    it('이미 지워진 댓글도 404 다 (403 이 아니다)', async () => {
      const { service, mocks } = build();
      mocks.findUnique.mockResolvedValueOnce({
        id: 1n,
        userId: 7n,
        deletedAt: new Date(),
      });

      await expect(service.remove(1n, viewer('7'))).rejects.toMatchObject({
        code: ERROR_CODES.COMMENT_NOT_FOUND,
      });
    });

    it('남의 댓글은 403 이다', async () => {
      const { service, mocks } = build();
      mocks.findUnique.mockResolvedValueOnce({
        id: 1n,
        userId: 9n,
        deletedAt: null,
      });

      await expect(service.remove(1n, viewer('7'))).rejects.toMatchObject({
        code: ERROR_CODES.FORBIDDEN,
        status: HttpStatus.FORBIDDEN,
      });
    });

    it('내 댓글은 지우지 않고 deletedAt 만 찍는다', async () => {
      const { service, mocks } = build();
      mocks.findUnique.mockResolvedValueOnce({
        id: 1n,
        userId: 7n,
        deletedAt: null,
      });

      await service.remove(1n, viewer('7'));
      const [args] = mocks.update.mock.calls[0] as [
        { where: unknown; data: { deletedAt: Date } },
      ];
      expect(args.where).toEqual({ id: 1n });
      expect(args.data.deletedAt).toBeInstanceOf(Date);
    });
  });

  it('AppException 으로 던진다 (Nest 기본 예외가 아니다)', async () => {
    const { service } = build();
    await expect(service.remove(1n, viewer())).rejects.toBeInstanceOf(
      AppException,
    );
  });
});
