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
