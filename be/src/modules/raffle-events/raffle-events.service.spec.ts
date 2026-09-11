import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { CreateRaffleEventRequestDto } from './dto/create-raffle-event.request.dto';
import { RaffleEventsService } from './raffle-events.service';

/**
 * 관리자 응모 이벤트 생성 서비스.
 *
 * Prisma 는 목이다. 여기서 보려는 것은 **무엇을 어떤 값으로 넘기는가**와 **정합성 검증이
 * 무엇을 거르는가**이고 둘 다 DB 없이 확인된다. 실제 컬럼·가드·봉투는
 * `be/test/admin-raffle-event-create.e2e-spec.ts` 가 본다.
 */

const OPENS_AT = '2026-09-05T00:00:00+09:00';
const CLOSES_AT = '2026-09-12T00:00:00+09:00';

function request(
  overrides: Partial<CreateRaffleEventRequestDto> = {},
): CreateRaffleEventRequestDto {
  return {
    title: '9월 KBO 굿즈 응모',
    opensAt: OPENS_AT,
    closesAt: CLOSES_AT,
    entryPrice: '100',
    prize: { name: 'KBO 구단 굿즈 세트', quantity: 3 },
    ...overrides,
  };
}

/** Prisma 가 돌려주는 모양. `include: { prizes: true }` 라 상품이 배열로 온다. */
const CREATED_ROW = {
  id: 12n,
  title: '9월 KBO 굿즈 응모',
  status: 'OPEN',
  opensAt: new Date(OPENS_AT),
  closesAt: new Date(CLOSES_AT),
  entryPrice: 100n,
  createdAt: new Date('2026-09-01T05:12:00.000Z'),
  prizes: [
    {
      id: 4n,
      rank: 1,
      name: 'KBO 구단 굿즈 세트',
      quantity: 3,
      description: null,
      imageUrl: null,
    },
  ],
};

function createService(): { service: RaffleEventsService; create: jest.Mock } {
  const create = jest.fn().mockResolvedValue(CREATED_ROW);
  const prisma = { raffleEvent: { create } } as unknown as PrismaService;

  return { service: new RaffleEventsService(prisma), create };
}

type CreateArgs = {
  data: Record<string, unknown> & {
    prizes: { create: Record<string, unknown> };
  };
  include: unknown;
};

/** create 에 넘어간 인자. 목이라 호출 자체가 없으면 여기서 터진다. */
function createArgs(create: jest.Mock): CreateArgs {
  const calls = create.mock.calls as CreateArgs[][];
  return calls[0][0];
}

/* ── 조회 ── */

const VIEWER: AuthenticatedUser = {
  userId: '7',
  nickname: '유저07',
  walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  role: 'USER',
  tokenVersion: 0,
};

/** 마감이 지나지 않은 OPEN 행. 저장값은 OPEN 이고 파생도 OPEN 이다. */
const OPEN_ROW = { ...CREATED_ROW, id: 12n, closesAt: new Date(CLOSES_AT) };

/** 마감이 지난 OPEN 행. 저장값은 OPEN 인데 파생은 CLOSED 여야 한다. */
const STALE_ROW = {
  ...CREATED_ROW,
  id: 13n,
  status: 'OPEN',
  closesAt: new Date('2026-08-01T00:00:00+09:00'),
};

type ListMocks = {
  service: RaffleEventsService;
  findMany: jest.Mock;
  count: jest.Mock;
  groupBy: jest.Mock;
  findUniqueOrThrow: jest.Mock;
  findUnique: jest.Mock;
};

function createListService(rows: unknown[] = [OPEN_ROW]): ListMocks {
  const findMany = jest.fn().mockResolvedValue(rows);
  const count = jest.fn().mockResolvedValue(rows.length);
  const groupBy = jest.fn().mockResolvedValue([]);
  const findUniqueOrThrow = jest
    .fn()
    .mockResolvedValue({ mileageBalance: 1200n });
  const findUnique = jest.fn().mockResolvedValue(rows[0] ?? null);

  const prisma = {
    raffleEvent: { findMany, count, findUnique },
    raffleEntry: { groupBy },
    user: { findUniqueOrThrow },
  } as unknown as PrismaService;

  return {
    service: new RaffleEventsService(prisma),
    findMany,
    count,
    groupBy,
    findUniqueOrThrow,
    findUnique,
  };
}

/** groupBy 에 넘어간 where 조건. */
function groupByWhere(groupBy: jest.Mock): Record<string, unknown> {
  const calls = groupBy.mock.calls as { where: Record<string, unknown> }[][];
  return calls[0][0].where;
}

type WhereArg = {
  status?: string;
  closesAt?: { gt?: Date; lte?: Date };
};

/** findMany 에 넘어간 where 조건. */
function findManyWhere(findMany: jest.Mock): WhereArg {
  const calls = findMany.mock.calls as { where: WhereArg }[][];
  return calls[0][0].where;
}

describe('RaffleEventsService.createEvent', () => {
  // 마감이 과거면 검증에 걸리므로 시각을 요청값 이전으로 고정한다.
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('생성에 성공하면', () => {
    it('이벤트와 상품을 한 번의 중첩 생성으로 만든다', async () => {
      const { service, create } = createService();

      await service.createEvent('7', request());

      // 호출이 하나여야 트랜잭션이 하나다. 둘로 나뉘면 상품 없는 이벤트가 남을 수 있다.
      expect(create).toHaveBeenCalledTimes(1);
      expect(createArgs(create).data.prizes).toEqual({
        create: {
          rank: 1,
          name: 'KBO 구단 굿즈 세트',
          quantity: 3,
          description: undefined,
          imageUrl: undefined,
        },
      });
    });

    it('상태를 OPEN 으로 저장한다', async () => {
      const { service, create } = createService();

      await service.createEvent('7', request());

      // 마감은 저장하지 않는다 — 조회 시점에 closesAt 으로 판정한다.
      expect(createArgs(create).data.status).toBe('OPEN');
    });

    it('마일리지와 생성자를 BigInt 로 바꿔 넘긴다', async () => {
      const { service, create } = createService();

      await service.createEvent('7', request({ entryPrice: '100' }));

      const { data } = createArgs(create);
      expect(data.entryPrice).toBe(100n);
      expect(data.createdBy).toBe(7n);
    });

    it('BigInt 는 문자열로, 시각은 ISO 로 돌려준다', async () => {
      const { service } = createService();

      const result = await service.createEvent('7', request());

      expect(result).toEqual({
        id: '12',
        title: '9월 KBO 굿즈 응모',
        status: 'OPEN',
        opensAt: new Date(OPENS_AT).toISOString(),
        closesAt: new Date(CLOSES_AT).toISOString(),
        entryPrice: '100',
        prize: {
          id: '4',
          rank: 1,
          name: 'KBO 구단 굿즈 세트',
          quantity: 3,
          description: null,
          imageUrl: null,
        },
        createdAt: '2026-09-01T05:12:00.000Z',
      });
    });

    it('상품 부가 정보를 주면 그대로 넘긴다', async () => {
      const { service, create } = createService();

      await service.createEvent(
        '7',
        request({
          prize: {
            name: 'KBO 구단 굿즈 세트',
            quantity: 3,
            description: '구단 모자와 유니폼',
            imageUrl: 'https://cdn.example.com/a.png',
          },
        }),
      );

      expect(createArgs(create).data.prizes).toEqual({
        create: {
          rank: 1,
          name: 'KBO 구단 굿즈 세트',
          quantity: 3,
          description: '구단 모자와 유니폼',
          imageUrl: 'https://cdn.example.com/a.png',
        },
      });
    });
  });

  describe('시각이 어긋나면 거절한다', () => {
    it('마감이 과거면 VALIDATION_FAILED 다', async () => {
      const { service, create } = createService();

      const attempt = service.createEvent(
        '7',
        request({
          opensAt: '2026-08-01T00:00:00+09:00',
          closesAt: '2026-08-20T00:00:00+09:00',
        }),
      );

      await expect(attempt).rejects.toBeInstanceOf(AppException);
      await expect(attempt).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_FAILED,
        details: [
          { field: 'closesAt', reasons: ['closesAt must be in the future'] },
        ],
      });
      // 검증이 DB 앞에 서야 잘못된 요청이 행을 남기지 않는다.
      expect(create).not.toHaveBeenCalled();
    });

    it('시작이 마감보다 뒤면 VALIDATION_FAILED 다', async () => {
      const { service, create } = createService();

      const attempt = service.createEvent(
        '7',
        request({ opensAt: CLOSES_AT, closesAt: OPENS_AT }),
      );

      await expect(attempt).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_FAILED,
        details: [
          {
            field: 'opensAt',
            reasons: ['opensAt must be earlier than closesAt'],
          },
        ],
      });
      expect(create).not.toHaveBeenCalled();
    });

    it('시작과 마감이 같아도 거절한다', async () => {
      const { service } = createService();

      const attempt = service.createEvent(
        '7',
        request({ opensAt: CLOSES_AT, closesAt: CLOSES_AT }),
      );

      await expect(attempt).rejects.toBeInstanceOf(AppException);
    });

    it('둘 다 어긋나면 사유를 함께 싣는다', async () => {
      const { service } = createService();

      // 마감이 과거이면서 시작이 그보다 뒤인 요청이다.
      const attempt = service.createEvent(
        '7',
        request({
          opensAt: '2026-08-20T00:00:00+09:00',
          closesAt: '2026-08-01T00:00:00+09:00',
        }),
      );

      await expect(attempt).rejects.toMatchObject({
        details: [
          { field: 'closesAt', reasons: ['closesAt must be in the future'] },
          {
            field: 'opensAt',
            reasons: ['opensAt must be earlier than closesAt'],
          },
        ],
      });
    });
  });
});

describe('RaffleEventsService.listEvents', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('상태를 조회 시점에 판정한다', () => {
    it('마감이 지난 OPEN 행은 CLOSED 로 내보낸다', async () => {
      const { service } = createListService([STALE_ROW]);

      const result = await service.listEvents(null, {});

      // 저장값은 OPEN 이다. 마감 잡이 없어 DB 는 영영 OPEN 으로 남는다.
      expect(STALE_ROW.status).toBe('OPEN');
      expect(result.items[0].status).toBe('CLOSED');
    });

    it('마감 전이면 저장값 그대로다', async () => {
      const { service } = createListService([OPEN_ROW]);

      const result = await service.listEvents(null, {});

      expect(result.items[0].status).toBe('OPEN');
    });
  });

  describe('상태 필터도 파생 기준으로 건다', () => {
    it('OPEN 은 마감이 남은 것만 고른다', async () => {
      const { service, findMany } = createListService();

      await service.listEvents(null, { status: 'OPEN' });

      const where = findManyWhere(findMany);
      expect(where.status).toBe('OPEN');
      expect(where.closesAt?.gt).toBeInstanceOf(Date);
      expect(where.closesAt?.lte).toBeUndefined();
    });

    it('CLOSED 는 저장값이 아니라 마감이 지난 OPEN 을 고른다', async () => {
      const { service, findMany } = createListService();

      await service.listEvents(null, { status: 'CLOSED' });

      // 저장값에 CLOSED 가 없으므로 OR 이 필요 없다. status 는 여전히 OPEN 을 찾는다.
      const where = findManyWhere(findMany);
      expect(where.status).toBe('OPEN');
      expect(where.closesAt?.lte).toBeInstanceOf(Date);
      expect(where.closesAt?.gt).toBeUndefined();
    });

    it('생략하면 전 상태를 돌려준다', async () => {
      const { service, findMany } = createListService();

      await service.listEvents(null, {});

      expect(findManyWhere(findMany)).toEqual({});
    });
  });

  describe('엔트리는 줄 수가 아니라 quantity 의 합이다', () => {
    it('groupBy 합계를 항목에 채운다', async () => {
      const { service, groupBy } = createListService([OPEN_ROW]);
      groupBy.mockResolvedValue([
        { raffleEventId: 12n, _sum: { quantity: 7 } },
      ]);

      const result = await service.listEvents(null, {});

      expect(result.items[0].totalEntries).toBe(7);
    });

    it('엔트리가 없는 이벤트는 0 으로 채운다', async () => {
      const { service } = createListService([OPEN_ROW]);

      const result = await service.listEvents(null, {});

      // groupBy 결과에 안 나오는 이벤트다. undefined 가 새어 나가면 안 된다.
      expect(result.items[0].totalEntries).toBe(0);
    });

    it('현재 페이지의 이벤트로만 집계 범위를 좁힌다', async () => {
      const { service, groupBy } = createListService([OPEN_ROW]);

      await service.listEvents(null, {});

      expect(groupByWhere(groupBy)).toMatchObject({
        raffleEventId: { in: [12n] },
      });
    });
  });

  describe('개인 필드는 로그인했을 때만 채운다', () => {
    it('비로그인이면 myEntries 와 myMileageBalance 가 null 이다', async () => {
      const { service, findUniqueOrThrow } = createListService();

      const result = await service.listEvents(null, {});

      // 0 이 아니라 null 이다 — 0 은 "로그인했고 안 넣음" 이라는 다른 뜻이다.
      expect(result.items[0].myEntries).toBeNull();
      expect(result.myMileageBalance).toBeNull();
      expect(findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('로그인했고 안 넣었으면 myEntries 가 0 이다', async () => {
      const { service } = createListService();

      const result = await service.listEvents(VIEWER, {});

      expect(result.items[0].myEntries).toBe(0);
    });

    it('로그인하면 마일리지 잔액을 문자열로 동봉한다', async () => {
      const { service } = createListService();

      const result = await service.listEvents(VIEWER, {});

      expect(result.myMileageBalance).toBe('1200');
    });

    it('내 엔트리 집계는 userId 로 좁힌다', async () => {
      const { service, groupBy } = createListService();

      await service.listEvents(VIEWER, {});

      // 전체 집계와 내 집계 두 번 부른다. 두 번째가 userId 로 좁힌 쪽이다.
      expect(groupBy).toHaveBeenCalledTimes(2);
      const calls = groupBy.mock.calls as {
        where: Record<string, unknown>;
      }[][];
      expect(calls[1][0].where).toMatchObject({ userId: 7n });
    });
  });

  describe('페이지 정보', () => {
    it('0건이면 totalPages 가 0 이다', async () => {
      const { service } = createListService([]);

      const result = await service.listEvents(null, {});

      // 1 로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비어 있는 상태가 된다.
      expect(result.totalPages).toBe(0);
      expect(result.items).toEqual([]);
    });

    it('조회 결과가 없으면 집계를 아예 돌리지 않는다', async () => {
      const { service, groupBy } = createListService([]);

      await service.listEvents(null, {});

      expect(groupBy).not.toHaveBeenCalled();
    });

    it('기본 페이지와 크기를 적용한다', async () => {
      const { service, findMany } = createListService();

      const result = await service.listEvents(null, {});

      const args = (
        findMany.mock.calls as { skip: number; take: number }[][]
      )[0][0];
      expect(args).toMatchObject({ skip: 0, take: 20 });
      expect(result.page).toBe(1);
      expect(result.size).toBe(20);
    });
  });
});

describe('RaffleEventsService.getEvent', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('없는 이벤트면 404 NOT_FOUND 다', async () => {
    const { service, findUnique } = createListService();
    findUnique.mockResolvedValue(null);

    const attempt = service.getEvent(null, 99n);

    await expect(attempt).rejects.toBeInstanceOf(AppException);
    await expect(attempt).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
    });
  });

  it('목록 항목과 같은 모양을 돌려준다', async () => {
    const { service } = createListService([OPEN_ROW]);

    const result = await service.getEvent(VIEWER, 12n);

    expect(result).toMatchObject({
      id: '12',
      status: 'OPEN',
      entryPrice: '100',
      totalEntries: 0,
      myEntries: 0,
    });
    expect(result.prize).toMatchObject({ rank: 1, quantity: 3 });
  });

  it('상세도 마감이 지나면 CLOSED 로 판정한다', async () => {
    const { service, findUnique } = createListService();
    findUnique.mockResolvedValue(STALE_ROW);

    const result = await service.getEvent(null, 13n);

    expect(result.status).toBe('CLOSED');
    expect(result.myEntries).toBeNull();
  });
});

const DRAWN_ROW = {
  id: 12n,
  title: '8월 잠실 시즌권 응모',
  status: 'DRAWN',
  opensAt: new Date('2026-08-01T00:00:00.000Z'),
  closesAt: new Date('2026-08-20T00:00:00.000Z'),
  drawnAt: new Date('2026-08-21T09:00:00.000Z'),
  randomValue:
    '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
  formula:
    '가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)',
  entryPrice: 100n,
  createdAt: new Date('2026-08-01T00:00:00.000Z'),
  prizes: [
    {
      id: 4n,
      rank: 1,
      name: '잠실 야구장 시즌권',
      quantity: 2,
      description: null,
      imageUrl: null,
    },
  ],
};

type ResultMocks = {
  service: RaffleEventsService;
  findEvent: jest.Mock;
  findWinners: jest.Mock;
  aggregateEntries: jest.Mock;
  findMyWinner: jest.Mock;
};

function createResultService(eventRow: unknown = DRAWN_ROW): ResultMocks {
  const findEvent = jest.fn().mockResolvedValue(eventRow);
  const findWinners = jest.fn().mockResolvedValue([]);
  const aggregateEntries = jest
    .fn()
    .mockResolvedValue({ _sum: { quantity: 0 } });
  const findMyWinner = jest.fn().mockResolvedValue(null);

  const prisma = {
    raffleEvent: { findUnique: findEvent },
    raffleWinner: { findMany: findWinners, findUnique: findMyWinner },
    raffleEntry: { aggregate: aggregateEntries },
  } as unknown as PrismaService;

  return {
    service: new RaffleEventsService(prisma),
    findEvent,
    findWinners,
    aggregateEntries,
    findMyWinner,
  };
}

describe('RaffleEventsService.getEventResult', () => {
  it('없는 이벤트면 404 NOT_FOUND 다', async () => {
    const { service, findEvent } = createResultService();
    findEvent.mockResolvedValue(null);

    const attempt = service.getEventResult(null, 99n);

    await expect(attempt).rejects.toBeInstanceOf(AppException);
    await expect(attempt).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
    });
  });

  it('추첨 전인(OPEN 등) 이벤트면 409 RAFFLE_NOT_DRAWN 다', async () => {
    const { service, findEvent } = createResultService();
    findEvent.mockResolvedValue(OPEN_ROW); // status: 'OPEN'

    const attempt = service.getEventResult(null, 12n);

    await expect(attempt).rejects.toBeInstanceOf(AppException);
    await expect(attempt).rejects.toMatchObject({
      code: ERROR_CODES.RAFFLE_NOT_DRAWN,
    });
  });

  it('비로그인 조회는 당첨자 명단을 돌려주고 myResult 는 null 이다', async () => {
    const { service, findWinners, aggregateEntries } = createResultService();
    findWinners.mockResolvedValue([
      { rank: 1, user: { nickname: '유저1' } },
      { rank: 1, user: { nickname: '유저2' } },
    ]);
    aggregateEntries.mockResolvedValue({ _sum: { quantity: 45 } });

    const result = await service.getEventResult(null, 12n);

    expect(result.id).toBe('12');
    expect(result.status).toBe('DRAWN');
    expect(result.totalEntries).toBe(45);
    expect(result.totalWinners).toBe(2);
    expect(result.winners).toEqual([
      { rank: 1, nickname: '유저1' },
      { rank: 1, nickname: '유저2' },
    ]);
    expect(result.myResult).toBeNull();
    expect(result.randomValue).toBe(DRAWN_ROW.randomValue);
    expect(result.formula).toBe(DRAWN_ROW.formula);
  });

  it('미참여 로그인 유저는 isEntered false, isWinner false 이고 prize 는 null 이다', async () => {
    const { service, aggregateEntries, findMyWinner } = createResultService();
    aggregateEntries.mockResolvedValueOnce({ _sum: { quantity: 10 } }); // 전체
    aggregateEntries.mockResolvedValueOnce({ _sum: { quantity: 0 } }); // 내 엔트리
    findMyWinner.mockResolvedValue(null);

    const result = await service.getEventResult(VIEWER, 12n);

    expect(result.myResult).toEqual({
      isEntered: false,
      myEntries: 0,
      isWinner: false,
      prize: null,
    });
  });

  it('낙첨된 로그인 유저는 isEntered true, isWinner false 이고 prize 는 null 이다', async () => {
    const { service, aggregateEntries, findMyWinner } = createResultService();
    aggregateEntries.mockResolvedValueOnce({ _sum: { quantity: 50 } }); // 전체
    aggregateEntries.mockResolvedValueOnce({ _sum: { quantity: 5 } }); // 내 엔트리
    findMyWinner.mockResolvedValue(null);

    const result = await service.getEventResult(VIEWER, 12n);

    expect(result.myResult).toEqual({
      isEntered: true,
      myEntries: 5,
      isWinner: false,
      prize: null,
    });
  });

  it('당첨된 로그인 유저는 isWinner true 이고 prize 에 상품 정보가 실린다', async () => {
    const { service, aggregateEntries, findMyWinner } = createResultService();
    aggregateEntries.mockResolvedValueOnce({ _sum: { quantity: 50 } }); // 전체
    aggregateEntries.mockResolvedValueOnce({ _sum: { quantity: 10 } }); // 내 엔트리
    findMyWinner.mockResolvedValue({
      id: 1n,
      raffleEventId: 12n,
      userId: 7n,
      rank: 1,
    });

    const result = await service.getEventResult(VIEWER, 12n);

    expect(result.myResult).toEqual({
      isEntered: true,
      myEntries: 10,
      isWinner: true,
      prize: {
        rank: 1,
        name: '잠실 야구장 시즌권',
      },
    });
  });
});
