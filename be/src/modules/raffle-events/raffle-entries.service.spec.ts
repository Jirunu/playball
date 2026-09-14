import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { RaffleEntriesService } from './raffle-entries.service';

/**
 * 응모 투입 서비스.
 *
 * Prisma 는 목이다. 여기서 보려는 것은 **무엇을 어떤 순서로 하는가** — 특히 *멱등 선조회가
 * 차감보다 앞에 서는가* 는 호출 순서라서 실 DB 로는 오히려 보기 어렵다.
 * 실제 잔액 변화와 트랜잭션 원자성은 `be/test/raffle-entry.e2e-spec.ts` 가 본다.
 */

const USER: AuthenticatedUser = {
  userId: '7',
  nickname: '유저07',
  walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  role: 'USER',
  tokenVersion: 0,
};

const EVENT_ID = 12n;
const REQUEST_ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

/** 진행 중인 이벤트. 1엔트리 100 마일리지. */
const OPEN_EVENT = {
  id: EVENT_ID,
  status: 'OPEN',
  opensAt: new Date('2026-08-30T00:00:00.000Z'),
  closesAt: new Date('2026-09-10T00:00:00.000Z'),
  entryPrice: 100n,
};

const ENTRY_ROW = {
  id: 31n,
  raffleEventId: EVENT_ID,
  userId: 7n,
  quantity: 3,
  createdAt: new Date('2026-09-01T05:12:00.000Z'),
};

function request(
  overrides: Partial<{ requestId: string; quantity: number }> = {},
) {
  return { requestId: REQUEST_ID, quantity: 3, ...overrides };
}

type Mocks = {
  service: RaffleEntriesService;
  findEvent: jest.Mock;
  findEntry: jest.Mock;
  updateMany: jest.Mock;
  createEntry: jest.Mock;
  aggregate: jest.Mock;
};

function createService(
  options: {
    event?: typeof OPEN_EVENT | null;
    existingEntry?: typeof ENTRY_ROW | null;
    deductedCount?: number;
    /** 적립이 던질 오류. 선조회를 지나온 뒤의 멱등키 충돌(P2002)을 만들 때 쓴다. */
    createRejectsWith?: unknown;
  } = {},
): Mocks {
  const findEvent = jest
    .fn()
    .mockResolvedValue(
      options.event === undefined ? OPEN_EVENT : options.event,
    );
  const findEntry = jest.fn().mockResolvedValue(options.existingEntry ?? null);
  const updateMany = jest
    .fn()
    .mockResolvedValue({ count: options.deductedCount ?? 1 });
  const createEntry =
    options.createRejectsWith === undefined
      ? jest.fn().mockResolvedValue(ENTRY_ROW)
      : jest.fn().mockRejectedValue(options.createRejectsWith);
  const aggregate = jest.fn().mockResolvedValue({ _sum: { quantity: 5 } });
  const findUniqueOrThrow = jest
    .fn()
    .mockResolvedValue({ mileageBalance: 900n });

  const client = {
    raffleEvent: { findUnique: findEvent },
    raffleEntry: {
      findUnique: findEntry,
      create: createEntry,
      aggregate,
    },
    user: { updateMany, findUniqueOrThrow },
  };

  const prisma = {
    ...client,
    // 트랜잭션 콜백에 같은 목을 넘긴다 — 이 스펙은 격리가 아니라 호출 순서를 본다.
    $transaction: (fn: (tx: unknown) => unknown) => fn(client),
  } as unknown as PrismaService;

  return {
    service: new RaffleEntriesService(prisma),
    findEvent,
    findEntry,
    updateMany,
    createEntry,
    aggregate,
  };
}

describe('RaffleEntriesService.createEntry', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('투입에 성공하면', () => {
    it('잔액 조건을 건 채로 차감한다', async () => {
      const { service, updateMany } = createService();

      await service.createEntry(USER, EVENT_ID, request());

      // 조건 없이 차감하면 동시 요청 둘이 같은 잔액을 읽어 둘 다 통과한다.
      // 판정과 차감이 한 문장이어야 DB 가 직렬화한다.
      const args = (
        updateMany.mock.calls as { where: unknown; data: unknown }[][]
      )[0][0];
      expect(args.where).toEqual({
        id: 7n,
        mileageBalance: { gte: 300n },
      });
      expect(args.data).toEqual({ mileageBalance: { decrement: 300n } });
    });

    it('차감액은 entryPrice 와 수량의 곱이다', async () => {
      const { service, updateMany } = createService();

      await service.createEntry(USER, EVENT_ID, request({ quantity: 7 }));

      const args = (updateMany.mock.calls as { data: unknown }[][])[0][0];
      expect(args.data).toEqual({ mileageBalance: { decrement: 700n } });
    });

    it('멱등키와 수량을 그대로 적립한다', async () => {
      const { service, createEntry } = createService();

      await service.createEntry(USER, EVENT_ID, request());

      const args = (createEntry.mock.calls as { data: unknown }[][])[0][0];
      expect(args.data).toEqual({
        requestId: REQUEST_ID,
        raffleEventId: EVENT_ID,
        userId: 7n,
        quantity: 3,
      });
    });

    it('차감 후 잔액과 누적 수량을 돌려준다', async () => {
      const { service } = createService();

      const result = await service.createEntry(USER, EVENT_ID, request());

      expect(result).toEqual({
        id: '31',
        raffleEventId: '12',
        quantity: 3,
        spentMileage: '300',
        // 투입은 즉시 확정이라 이 값이 곧 최신 잔액이다.
        myMileageBalance: '900',
        myEntries: 5,
        createdAt: '2026-09-01T05:12:00.000Z',
      });
    });
  });

  describe('멱등 재시도', () => {
    /**
     * **이 검사가 이 파일에서 가장 중요하다.**
     *
     * 선조회가 차감 뒤에 있으면, 앞선 투입으로 잔액이 바닥난 사용자가 재시도했을 때
     * 잔액 부족(422)이 먼저 터진다 — 실제로는 이미 성공한 요청인데도.
     */
    it('같은 요청이면 차감 없이 앞선 결과를 돌려준다', async () => {
      const { service, updateMany, createEntry } = createService({
        existingEntry: ENTRY_ROW,
      });

      const result = await service.createEntry(USER, EVENT_ID, request());

      expect(updateMany).not.toHaveBeenCalled();
      expect(createEntry).not.toHaveBeenCalled();
      expect(result.id).toBe('31');
      expect(result.spentMileage).toBe('300');
    });

    it('잔액이 0 이어도 재시도가 성공한다', async () => {
      // 차감이 먼저 돌면 여기서 422 가 난다. 선조회가 앞에 있어야 통과한다.
      const { service } = createService({
        existingEntry: ENTRY_ROW,
        deductedCount: 0,
      });

      await expect(
        service.createEntry(USER, EVENT_ID, request()),
      ).resolves.toMatchObject({ id: '31' });
    });

    it.each([
      ['남의 키', { ...ENTRY_ROW, userId: 99n }],
      ['다른 이벤트', { ...ENTRY_ROW, raffleEventId: 99n }],
      ['수량이 다름', { ...ENTRY_ROW, quantity: 1 }],
    ])('%s 이면 409 로 막는다', async (_label, existing) => {
      const { service, updateMany } = createService({
        existingEntry: existing,
      });

      const attempt = service.createEntry(USER, EVENT_ID, request());

      await expect(attempt).rejects.toMatchObject({
        code: ERROR_CODES.RAFFLE_REQUEST_ID_REUSED,
      });
      expect(updateMany).not.toHaveBeenCalled();
    });

    /**
     * 선조회를 지나온 **뒤에** 같은 키가 들어온 경우 — 같은 요청을 동시에 두 번 보낸 것이다.
     *
     * 앞의 `assertSameRequest` 충돌과 **코드가 갈려야 한다.** 그쪽은 다른 내용이 이미 그 키를
     * 썼다는 뜻이라 화면을 새로 열어야 하지만, 이쪽은 잠시 뒤 같은 키로 다시 보내면 앞선
     * 엔트리가 그대로 돌아온다. 하나로 묶으면 화면이 재시도하면 될 사용자에게 키를 새로
     * 만들게 해서 중복 투입 쪽으로 민다.
     */
    it('선조회 뒤에 같은 키가 들어오면(P2002) 재시도 가능한 코드로 막는다', async () => {
      const { service, createEntry } = createService({
        createRejectsWith: new Prisma.PrismaClientKnownRequestError(
          'Unique constraint failed',
          {
            code: 'P2002',
            clientVersion: 'test',
            meta: { target: ['requestId'] },
          },
        ),
      });

      await expect(
        service.createEntry(USER, EVENT_ID, request()),
      ).rejects.toMatchObject({
        code: ERROR_CODES.RAFFLE_ENTRY_IN_PROGRESS,
      });
      expect(createEntry).toHaveBeenCalled();
    });

    // P2002 가 아닌 오류는 삼키지 않는다. 삼키면 진짜 장애가 409 로 둔갑한다.
    it('적립이 다른 이유로 실패하면 그대로 올려보낸다', async () => {
      const { service } = createService({
        createRejectsWith: new Error('connection lost'),
      });

      await expect(
        service.createEntry(USER, EVENT_ID, request()),
      ).rejects.toThrow('connection lost');
    });
  });

  describe('투입할 수 없는 상태면 거절한다', () => {
    it('이벤트가 없으면 404 다', async () => {
      const { service } = createService({ event: null });

      await expect(
        service.createEntry(USER, EVENT_ID, request()),
      ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
    });

    it('아직 시작 전이면 409 다', async () => {
      const { service, updateMany } = createService({
        event: { ...OPEN_EVENT, opensAt: new Date('2026-09-05T00:00:00.000Z') },
      });

      await expect(
        service.createEntry(USER, EVENT_ID, request()),
      ).rejects.toMatchObject({ code: ERROR_CODES.RAFFLE_NOT_OPENED });
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('마감이 지났으면 409 다', async () => {
      const { service } = createService({
        event: {
          ...OPEN_EVENT,
          closesAt: new Date('2026-08-31T00:00:00.000Z'),
        },
      });

      await expect(
        service.createEntry(USER, EVENT_ID, request()),
      ).rejects.toMatchObject({ code: ERROR_CODES.RAFFLE_CLOSED });
    });

    // 저장값이 DRAWN 이면 추첨이 끝난 것이다. 마감 판정과 달리 이건 상태로 본다 —
    // DRAWN 은 실제로 저장되는 값이다.
    it('추첨이 끝났으면 409 다', async () => {
      const { service } = createService({
        event: { ...OPEN_EVENT, status: 'DRAWN' },
      });

      await expect(
        service.createEntry(USER, EVENT_ID, request()),
      ).rejects.toMatchObject({ code: ERROR_CODES.RAFFLE_ALREADY_DRAWN });
    });

    it('마일리지가 모자라면 422 다', async () => {
      const { service, createEntry } = createService({ deductedCount: 0 });

      const attempt = service.createEntry(USER, EVENT_ID, request());

      await expect(attempt).rejects.toBeInstanceOf(AppException);
      await expect(attempt).rejects.toMatchObject({
        code: ERROR_CODES.UNPROCESSABLE_ENTITY,
      });
      // 차감이 실패했으면 엔트리도 만들지 않는다.
      expect(createEntry).not.toHaveBeenCalled();
    });
  });
});
