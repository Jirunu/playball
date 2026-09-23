import { HttpStatus } from '@nestjs/common';
import type { NotificationType } from '@app/shared';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from './notifications.service';

/**
 * 알림 조회 서비스 (S15P21A503-876).
 *
 * Prisma 는 목이다. 여기서 보려는 것은 **어떤 쿼리를 만드는가**이고, 이 티켓에서 가장 틀리기
 * 쉬운 자리가 그것이다:
 *
 * 1. `after`/`before` 의 유무가 모드를 정한다 — 커서 방향이 뒤집히기 쉽다
 * 2. `hasMore` 는 `size + 1` 로 조회해 넘치는지로 판정한다 (경계에서 어긋나기 쉽다)
 * 3. 두 집계는 **커서 조건을 빼고** 전체를 센다 (배지가 묶음 기준이 되면 조용히 틀린다)
 * 4. 대상 조회를 **종류별로 묶어 최대 2회**만 낸다 (N+1 이 되기 쉽다)
 * 5. 대상 맥락의 키가 `type:targetId` 다 — `targetId` 만 쓰면 표가 달라도 숫자가 겹친다
 *
 * 실제 컬럼·가드·봉투는 `be/test/my-notifications.e2e-spec.ts` 가 본다.
 */

const USER_ID = 7n;

function viewer(userId = '7'): AuthenticatedUser {
  return {
    userId,
    nickname: '타이거즈팬',
    walletAddress: '0xabc',
    role: 'USER',
    tokenVersion: 0,
  };
}

/** 알림 행 하나. `rowSelect` 가 뽑아 오는 모양이다. */
function row(id: bigint, type: NotificationType, targetId: bigint) {
  return {
    id,
    type,
    targetId,
    readAt: null,
    createdAt: new Date('2026-09-22T05:00:00.000Z'),
  };
}

type Mocks = {
  findMany: jest.Mock;
  count: jest.Mock;
  updateMany: jest.Mock;
  findFirst: jest.Mock;
  betFindMany: jest.Mock;
  eventFindMany: jest.Mock;
};

function build(): { service: NotificationsService; mocks: Mocks } {
  const mocks: Mocks = {
    findMany: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    findFirst: jest.fn().mockResolvedValue(null),
    betFindMany: jest.fn().mockResolvedValue([]),
    eventFindMany: jest.fn().mockResolvedValue([]),
  };

  const prisma = {
    notification: {
      findMany: mocks.findMany,
      count: mocks.count,
      updateMany: mocks.updateMany,
      findFirst: mocks.findFirst,
    },
    bet: { findMany: mocks.betFindMany },
    bettingEvent: { findMany: mocks.eventFindMany },
  } as unknown as PrismaService;

  return { service: new NotificationsService(prisma), mocks };
}

/** 목록 쿼리의 인자. 집계와 섞이지 않게 `findMany` 첫 호출만 본다. */
function listArgs(mocks: Mocks): {
  where: Record<string, unknown>;
  orderBy: unknown;
  take: number;
} {
  const [args] = mocks.findMany.mock.calls[0] as [
    { where: Record<string, unknown>; orderBy: unknown; take: number },
  ];
  return args;
}

describe('NotificationsService', () => {
  describe('모드는 after/before 의 유무가 정한다', () => {
    it('최초 진입은 커서 없이 내 알림만 최신순으로 조회한다', async () => {
      const { service, mocks } = build();
      await service.listMyNotifications(viewer(), { size: 20 });

      const args = listArgs(mocks);
      expect(args.where).toEqual({ userId: USER_ID });
      expect(args.orderBy).toEqual({ id: 'desc' });
    });

    it('before 는 그 id 보다 오래된 것만 본다', async () => {
      const { service, mocks } = build();
      await service.listMyNotifications(viewer(), { before: '1004' });

      expect(listArgs(mocks).where).toEqual({
        userId: USER_ID,
        id: { lt: 1004n },
      });
    });

    it('after 는 그 id 보다 새 것만 본다', async () => {
      const { service, mocks } = build();
      await service.listMyNotifications(viewer(), { after: '1024' });

      expect(listArgs(mocks).where).toEqual({
        userId: USER_ID,
        id: { gt: 1024n },
      });
    });

    it('after 와 before 를 함께 주면 400 이다', async () => {
      const { service, mocks } = build();

      await expect(
        service.listMyNotifications(viewer(), {
          after: '1024',
          before: '1004',
        }),
      ).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_FAILED,
        status: HttpStatus.BAD_REQUEST,
      });
      // 판정이 조회보다 먼저다 — 400 인데 DB 를 두드리면 안 된다.
      expect(mocks.findMany).not.toHaveBeenCalled();
      expect(mocks.count).not.toHaveBeenCalled();
    });

    it('폴링에는 hasMore 가 없다 — 과거 방향 정보라 무관하다', async () => {
      const { service } = build();
      const page = await service.listMyNotifications(viewer(), {
        after: '1024',
      });

      expect(page.hasMore).toBeUndefined();
    });
  });

  describe('hasMore 는 size + 1 로 판정한다', () => {
    it('size 보다 한 건 더 조회한다', async () => {
      const { service, mocks } = build();
      await service.listMyNotifications(viewer(), { size: 20 });

      expect(listArgs(mocks).take).toBe(21);
    });

    it('넘치면 true 이고 넘친 한 건은 잘라낸다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValue([
        row(3n, 'CHARGE_FAILED', 1n),
        row(2n, 'CHARGE_FAILED', 2n),
        row(1n, 'CHARGE_FAILED', 3n),
      ]);

      const page = await service.listMyNotifications(viewer(), { size: 2 });

      expect(page.hasMore).toBe(true);
      expect(page.items.map((item) => item.id)).toEqual(['3', '2']);
    });

    it('🔴 남은 것이 정확히 size 개면 false 다 — 여기서 한 번 어긋나기 쉽다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValue([
        row(3n, 'CHARGE_FAILED', 1n),
        row(2n, 'CHARGE_FAILED', 2n),
      ]);

      const page = await service.listMyNotifications(viewer(), { size: 2 });

      expect(page.hasMore).toBe(false);
    });
  });

  describe('집계는 커서와 무관하게 내 알림 전체 기준이다', () => {
    it('totalCount 와 unreadCount 를 각각 센다', async () => {
      const { service, mocks } = build();
      mocks.count
        .mockResolvedValueOnce(42) // totalCount
        .mockResolvedValueOnce(4); // unreadCount

      const page = await service.listMyNotifications(viewer(), {
        before: '1004',
      });

      expect(page.totalCount).toBe(42);
      expect(page.unreadCount).toBe(4);

      // 🔴 커서(`before`)가 집계 조건에 새어 들어가면 안 된다 — 배지가 묶음 기준이 된다.
      const wheres = mocks.count.mock.calls.map(
        ([args]: [{ where: Record<string, unknown> }]) => args.where,
      );
      expect(wheres).toEqual([
        { userId: USER_ID },
        { userId: USER_ID, readAt: null },
      ]);
    });

    it('폴링 응답에도 두 개수가 실린다 — 새 알림이 오면 배지가 따라 올라야 한다', async () => {
      const { service, mocks } = build();
      mocks.count.mockResolvedValueOnce(43).mockResolvedValueOnce(5);

      const page = await service.listMyNotifications(viewer(), {
        after: '1024',
      });

      expect(page.totalCount).toBe(43);
      expect(page.unreadCount).toBe(5);
    });
  });

  describe('targetTitle · targetDate — 종류가 조인할 표를 고른다', () => {
    const START = new Date('2026-09-23T09:30:00.000Z');

    it('EVENT_CANCELLED 는 이벤트의 제목·시작 시각을 싣는다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValue([row(10n, 'EVENT_CANCELLED', 7n)]);
      mocks.eventFindMany.mockResolvedValue([
        { id: 7n, title: 'KIA vs 두산', startsAt: START },
      ]);

      const page = await service.listMyNotifications(viewer(), {});

      expect(page.items[0]).toMatchObject({
        targetTitle: 'KIA vs 두산',
        targetDate: START.toISOString(),
      });
    });

    it('BET_REJECTED 는 베팅이 속한 이벤트를 통해 싣는다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValue([row(11n, 'BET_REJECTED', 55n)]);
      mocks.betFindMany.mockResolvedValue([
        { id: 55n, event: { title: 'LG vs 한화', startsAt: START } },
      ]);

      const page = await service.listMyNotifications(viewer(), {});

      expect(page.items[0]).toMatchObject({
        targetTitle: 'LG vs 한화',
        targetDate: START.toISOString(),
      });
    });

    it.each<NotificationType>([
      'CHARGE_FAILED',
      'WITHDRAWAL_FAILED',
      'NFT_GENERATION_FAILED',
    ])('%s 는 이름이 없어 두 칸이 null 이다', async (type) => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValue([row(12n, type, 3n)]);

      const page = await service.listMyNotifications(viewer(), {});

      expect(page.items[0]).toMatchObject({
        targetTitle: null,
        targetDate: null,
      });
      // 읽어 봐야 넣을 값이 없는 표라 아예 조회하지 않는다.
      expect(mocks.betFindMany).not.toHaveBeenCalled();
      expect(mocks.eventFindMany).not.toHaveBeenCalled();
    });

    it('🔴 대상이 지워진 알림도 줄은 그대로 나오고 두 칸만 null 이다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValue([row(13n, 'EVENT_CANCELLED', 999n)]);
      mocks.eventFindMany.mockResolvedValue([]); // 고아 참조

      const page = await service.listMyNotifications(viewer(), {});

      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({
        targetId: '999',
        targetTitle: null,
        targetDate: null,
      });
    });

    it('🔴 종류가 다르면 targetId 가 겹쳐도 서로의 제목을 가져가지 않는다', async () => {
      const { service, mocks } = build();
      // 같은 숫자 7 이지만 하나는 bets.id, 하나는 betting_events.id 다.
      mocks.findMany.mockResolvedValue([
        row(20n, 'EVENT_CANCELLED', 7n),
        row(19n, 'BET_REJECTED', 7n),
      ]);
      mocks.eventFindMany.mockResolvedValue([
        { id: 7n, title: '이벤트 제목', startsAt: START },
      ]);
      mocks.betFindMany.mockResolvedValue([
        { id: 7n, event: { title: '베팅이 속한 이벤트', startsAt: START } },
      ]);

      const page = await service.listMyNotifications(viewer(), {});

      expect(page.items[0]?.targetTitle).toBe('이벤트 제목');
      expect(page.items[1]?.targetTitle).toBe('베팅이 속한 이벤트');
    });
  });

  describe('🔴 N+1 을 만들지 않는다', () => {
    it('같은 종류가 여러 건이어도 대상 조회는 종류마다 한 번이다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValue([
        row(30n, 'EVENT_CANCELLED', 1n),
        row(29n, 'EVENT_CANCELLED', 2n),
        row(28n, 'EVENT_CANCELLED', 3n),
        row(27n, 'BET_REJECTED', 4n),
        row(26n, 'BET_REJECTED', 5n),
      ]);

      await service.listMyNotifications(viewer(), {});

      expect(mocks.eventFindMany).toHaveBeenCalledTimes(1);
      expect(mocks.betFindMany).toHaveBeenCalledTimes(1);

      const [eventArgs] = mocks.eventFindMany.mock.calls[0] as [
        { where: { id: { in: bigint[] } } },
      ];
      expect(eventArgs.where.id.in).toEqual([1n, 2n, 3n]);
    });

    it('같은 대상을 가리키는 알림이 여럿이면 id 를 한 번만 묻는다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValue([
        row(31n, 'EVENT_CANCELLED', 9n),
        row(30n, 'EVENT_CANCELLED', 9n),
      ]);

      await service.listMyNotifications(viewer(), {});

      const [args] = mocks.eventFindMany.mock.calls[0] as [
        { where: { id: { in: bigint[] } } },
      ];
      expect(args.where.id.in).toEqual([9n]);
    });
  });

  describe('직렬화', () => {
    it('id 와 targetId 는 문자열이고 시각은 ISO 8601 이다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValue([
        {
          ...row(9007199254740993n, 'CHARGE_FAILED', 9007199254740995n),
          readAt: new Date('2026-09-22T06:00:00.000Z'),
        },
      ]);

      const page = await service.listMyNotifications(viewer(), {});

      // 🔴 number 로 파싱하면 정밀도가 깨지는 크기다. 문자열이어야 한다.
      expect(page.items[0]).toEqual({
        id: '9007199254740993',
        type: 'CHARGE_FAILED',
        targetId: '9007199254740995',
        targetTitle: null,
        targetDate: null,
        readAt: '2026-09-22T06:00:00.000Z',
        createdAt: '2026-09-22T05:00:00.000Z',
      });
    });

    it('안 읽은 알림의 readAt 은 null 이다', async () => {
      const { service, mocks } = build();
      mocks.findMany.mockResolvedValue([row(1n, 'CHARGE_FAILED', 1n)]);

      const page = await service.listMyNotifications(viewer(), {});

      expect(page.items[0]?.readAt).toBeNull();
    });
  });

  it('0건이면 빈 배열과 0 이 온다', async () => {
    const { service } = build();
    const page = await service.listMyNotifications(viewer(), {});

    expect(page).toEqual({
      items: [],
      totalCount: 0,
      unreadCount: 0,
      hasMore: false,
    });
  });

  it('AppException 으로 던진다 — 전역 필터가 봉투로 바꾸는 타입이다', async () => {
    const { service } = build();

    await expect(
      service.listMyNotifications(viewer(), { after: '1', before: '2' }),
    ).rejects.toBeInstanceOf(AppException);
  });

  /**
   * 읽음 처리 (S15P21A503-877).
   *
   * 완료 기준 두 문장이 각각 **쿼리 한 조각**에 걸려 있다. 목 Prisma 로는 `where` 가 실제로
   * 거르는 것을 볼 수 없으므로, 여기서는 **그 조각을 빠뜨리지 않았는지**를 본다.
   *
   * | 완료 기준 | 걸린 조각 |
   * |---|---|
   * | 남의 알림은 바꾸지 못한다 | `where.userId` |
   * | 다시 호출해도 결과가 같다 | `where.readAt: null` |
   *
   * 실제로 남의 알림이 안 바뀌는지·시각이 안 덮이는지는
   * `be/test/notification-mark-read.e2e-spec.ts` 가 실 DB 로 본다.
   */
  describe('markAsRead (S15P21A503-877)', () => {
    const READ_AT = new Date('2026-09-22T06:00:00.000Z');

    /** 읽음 처리 뒤 다시 읽은 행. `rowSelect` 모양이다. */
    function readRow(id = 1025n) {
      return { ...row(id, 'CHARGE_FAILED', 3n), readAt: READ_AT };
    }

    it('🔴 갱신 조건에 userId 와 readAt: null 이 함께 들어간다', async () => {
      const { service, mocks } = build();
      mocks.findFirst.mockResolvedValue(readRow());

      await service.markAsRead(viewer(), 1025n);

      const [args] = mocks.updateMany.mock.calls[0] as [
        { where: Record<string, unknown>; data: { readAt: Date } },
      ];
      // userId 가 빠지면 남의 알림이 바뀌고, readAt 이 빠지면 읽은 시각이 덮인다.
      expect(args.where).toEqual({ id: 1025n, userId: USER_ID, readAt: null });
      expect(args.data.readAt).toBeInstanceOf(Date);
    });

    it('🔴 다시 읽는 조회도 내 알림으로 한정한다 — 남의 줄을 응답에 실으면 안 된다', async () => {
      const { service, mocks } = build();
      mocks.findFirst.mockResolvedValue(readRow());

      await service.markAsRead(viewer(), 1025n);

      const [args] = mocks.findFirst.mock.calls[0] as [
        { where: Record<string, unknown> },
      ];
      expect(args.where).toEqual({ id: 1025n, userId: USER_ID });
    });

    it('목록 항목과 같은 모양을 돌려준다 — 화면이 그 줄을 갈아 끼운다', async () => {
      const { service, mocks } = build();
      mocks.findFirst.mockResolvedValue(readRow());

      const item = await service.markAsRead(viewer(), 1025n);

      expect(item).toEqual({
        id: '1025',
        type: 'CHARGE_FAILED',
        targetId: '3',
        targetTitle: null,
        targetDate: null,
        readAt: READ_AT.toISOString(),
        createdAt: '2026-09-22T05:00:00.000Z',
      });
    });

    it('대상이 있는 종류는 targetTitle · targetDate 도 채워서 돌려준다', async () => {
      const { service, mocks } = build();
      const START = new Date('2026-09-23T09:30:00.000Z');
      mocks.findFirst.mockResolvedValue({
        ...row(30n, 'EVENT_CANCELLED', 7n),
        readAt: READ_AT,
      });
      mocks.eventFindMany.mockResolvedValue([
        { id: 7n, title: 'KIA vs 두산', startsAt: START },
      ]);

      const item = await service.markAsRead(viewer(), 30n);

      expect(item).toMatchObject({
        targetTitle: 'KIA vs 두산',
        targetDate: START.toISOString(),
      });
    });

    it('🔴 이미 읽은 알림은 0건 갱신이어도 성공이고 처음 읽은 시각이 온다', async () => {
      const { service, mocks } = build();
      mocks.updateMany.mockResolvedValue({ count: 0 }); // readAt 이 이미 차 있었다
      mocks.findFirst.mockResolvedValue(readRow());

      const item = await service.markAsRead(viewer(), 1025n);

      // 갱신 건수로 분기하지 않는다 — 0건이라고 404 가 되면 두 번째 호출이 실패한다.
      expect(item.readAt).toBe(READ_AT.toISOString());
    });

    it('남의 알림이거나 없으면 404 NOT_FOUND 다 — 둘이 구별되지 않는다', async () => {
      const { service, mocks } = build();
      mocks.updateMany.mockResolvedValue({ count: 0 });
      mocks.findFirst.mockResolvedValue(null);

      await expect(service.markAsRead(viewer(), 999n)).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
        status: HttpStatus.NOT_FOUND,
      });
    });

    it('AppException 으로 던진다 — 전역 필터가 봉투로 바꾸는 타입이다', async () => {
      const { service, mocks } = build();
      mocks.findFirst.mockResolvedValue(null);

      await expect(service.markAsRead(viewer(), 999n)).rejects.toBeInstanceOf(
        AppException,
      );
    });
  });
});
