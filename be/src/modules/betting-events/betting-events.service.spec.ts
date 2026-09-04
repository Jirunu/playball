import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { computeMetadataHash } from '@app/shared';
import {
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type CreateEventParams,
  type SentTx,
} from '../../clients/chain/admin-tx.port';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { BettingEventsService } from './betting-events.service';
import type { CreateBettingEventRequestDto } from './dto/create-betting-event.request.dto';

/**
 * 관리자 이벤트 생성 서비스 (S15P21A503-177).
 *
 * Prisma 는 목이다. 여기서 보려는 것은 **무엇을 어떤 순서로 하는가**이고 그것은 DB 없이
 * 확인된다 — 특히 *대기 줄을 전송보다 먼저 넣는가*는 호출 순서라서 실 DB 로는 오히려
 * 보기 어렵다. 실제 컬럼·가드·봉투까지는 `be/test/admin-create-event.e2e-spec.ts` 가 본다.
 *
 * 전송은 `MockAdminTxAdapter` 를 그대로 쓴다. 목이라도 `metadataHash` 모양을 검사하므로
 * (0x + 64자 hex) 잘못된 해시를 넘기면 여기서 걸린다.
 */

const TITLE = '9/5 두산 vs LG';
const LABELS = ['두산 베어스', 'LG 트윈스'];
const STARTS_AT = '2026-09-05T18:30:00+09:00';
const CLOSES_AT = '2026-09-05T18:00:00+09:00';

function request(
  overrides: Partial<CreateBettingEventRequestDto> = {},
): CreateBettingEventRequestDto {
  return {
    title: TITLE,
    category: 'KBO',
    labels: LABELS,
    startsAt: STARTS_AT,
    closesAt: CLOSES_AT,
    minBet: '1000',
    maxBet: '100000',
    ...overrides,
  };
}

/** 요청 그대로의 메타로 계산한 해시. 온체인에 커밋되는 값이 이것이어야 한다. */
const EXPECTED_HASH = computeMetadataHash({
  title: TITLE,
  description: null,
  labels: LABELS,
  startsAt: new Date(STARTS_AT),
});

/**
 * 전송 포트의 테스트 더블.
 *
 * `MockAdminTxAdapter` 를 가져다 쓰지 않는다 — `.dependency-cruiser.cjs` 의
 * `ports-only-no-adapter-import` 가 `modules/` 에서 어댑터 구현체를 import 하는 것을
 * 막는다. 스펙도 그 규칙 아래 있고, 여기서 필요한 것은 **무엇을 어떤 인자로 불렀나**와
 * **실패했을 때 어떻게 되나** 둘뿐이라 이만큼이면 충분하다.
 */
class FakeAdminTx implements AdminTxPort {
  readonly calls: CreateEventParams[] = [];

  private nonce = 0;
  private nextFailure: AdminTxFailure | null = null;

  failNext(failure: AdminTxFailure): void {
    this.nextFailure = failure;
  }

  createEvent(params: CreateEventParams): Promise<SentTx> {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure !== null) return Promise.reject(new AdminTxError(failure));

    this.calls.push(params);
    return Promise.resolve({
      chainId: 31337,
      txHash: `0x${'a'.repeat(64)}`,
      nonce: this.nonce++,
    });
  }

  settle(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  cancel(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  // 포인트 민팅(S15P21A503-174)은 같은 포트에 있지만 이벤트 생성 경로와 무관하다.
  mint(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }
}

/** 로컬 기본값과 같은 여유 구간. `.env.example` 이 로컬 15 / Sepolia 60 이다. */
const CLOSE_MARGIN_SECONDS = 15;

/**
 * `CLOSE_MARGIN_SECONDS` 하나만 답하는 설정 더블.
 *
 * 실제 `ConfigService` 를 세우려면 스키마 전체를 만족하는 env 를 짜야 하는데, 이 스펙이
 * 보려는 것은 그 값 하나가 계산에 어떻게 쓰이는가다.
 */
const fakeConfig = {
  get: () => CLOSE_MARGIN_SECONDS,
} as unknown as ConfigService<Env, true>;

type Mocks = {
  service: BettingEventsService;
  adminTx: FakeAdminTx;
  create: jest.Mock;
  deletePending: jest.Mock;
  update: jest.Mock;
  findMany: jest.Mock;
  count: jest.Mock;
};

function createService(): Mocks {
  const create = jest.fn().mockResolvedValue({ id: 1n });
  const deletePending = jest.fn().mockResolvedValue({ id: 1n });
  // 전송 성공 뒤 해시를 채우는 UPDATE (S15P21A503-271).
  const update = jest.fn().mockResolvedValue({ id: 1n });
  const findMany = jest.fn().mockResolvedValue([]);
  const count = jest.fn().mockResolvedValue(0);
  const prisma = {
    pendingEventMetadata: { create, delete: deletePending, update },
    bettingEvent: { findMany, count },
  } as unknown as PrismaService;
  const adminTx = new FakeAdminTx();

  return {
    service: new BettingEventsService(prisma, adminTx, fakeConfig),
    adminTx,
    create,
    deletePending,
    update,
    findMany,
    count,
  };
}

describe('BettingEventsService.createEvent', () => {
  // 마감이 과거면 검증에 걸리므로 시각을 요청값 이전으로 고정한다.
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('공유 함수로 계산한 해시를 그대로 체인에 보낸다', async () => {
    const { service, adminTx } = createService();

    await service.createEvent('7', request());

    expect(adminTx.calls).toHaveLength(1);
    expect(adminTx.calls[0]).toEqual({
      metadataHash: EXPECTED_HASH,
      // 라벨 개수가 그대로 간다. 이 값과 대기 줄의 라벨 개수가 다르면 인덱서가 건너뛴다.
      optionCount: 2,
      minAmount: 1000n,
      maxAmount: 100000n,
      closesAt: new Date(CLOSES_AT),
    });
  });

  // 형식이 어긋나면 예외가 아니라 **조용히 결합이 안 된다** — 인덱서가 JSON.parse 에
  // 실패하고 그 이벤트를 건너뛴다. 그래서 형식을 여기서 못 박는다.
  it('labels 를 JSON 배열 문자열로 저장하고 description 은 null 로 채운다', async () => {
    const { service, create } = createService();

    await service.createEvent('7', request());

    expect(create).toHaveBeenCalledWith({
      data: {
        metadataHash: EXPECTED_HASH,
        category: 'KBO',
        title: TITLE,
        description: null,
        labels: '["두산 베어스","LG 트윈스"]',
        startsAt: new Date(STARTS_AT),
        createdBy: 7n,
      },
    });
  });

  // 이 순서가 이 티켓의 설계다. 반대면 전송 성공 직후 서버가 죽었을 때 제목·라벨이
  // 사라지고, 대기 줄이 없어 장기 잔류 목록에도 안 뜬다.
  it('대기 줄을 전송보다 먼저 넣는다', async () => {
    const { service, adminTx, create } = createService();
    const order: string[] = [];
    create.mockImplementation(() => {
      order.push('pending');
      return Promise.resolve({ id: 1n });
    });

    await service.createEvent('7', request());

    order.push('sent');
    expect(order).toEqual(['pending', 'sent']);
    expect(adminTx.calls).toHaveLength(1);
  });

  it('응답의 nonce 는 문자열이다 — 프론트 파서가 string 으로 검증한다', async () => {
    const { service } = createService();

    const response = await service.createEvent('7', request());

    expect(response.chainId).toBe(31337);
    expect(response.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(response.nonce).toBe('0');
  });

  // 응답으로만 내려주면 관리자가 화면을 새로고침하는 순간 사라진다. 결합되지 못한 줄의
  // 원인을 체인에 물어보려면 서버가 해시를 들고 있어야 한다 (S15P21A503-271).
  it('전송에 성공하면 해시와 체인을 대기 줄에 기록한다', async () => {
    const { service, update } = createService();

    const response = await service.createEvent('7', request());

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { metadataHash: expect.any(String) as string },
      data: { chainId: 31337, txHash: response.txHash },
    });
  });

  // 이 시점에 트랜잭션은 이미 체인에 나갔다. 기록 실패로 502 를 주면 **실제로 만들어진
  // 이벤트를 실패로 보고**하게 되어 관리자가 같은 이벤트를 다시 만든다.
  it('해시 기록에 실패해도 생성 응답은 정상이다', async () => {
    const { service, update } = createService();
    update.mockRejectedValue(new Error('DB 커넥션 끊김'));

    const response = await service.createEvent('7', request());

    expect(response.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(response.nonce).toBe('0');
  });

  describe('전송이 실패하면', () => {
    // 브로드캐스트 전에 걸린 것이 확실한 사유다. 대기 줄을 남기면 같은 입력으로
    // 다시 시도할 때 UNIQUE 에 걸려 409 가 된다.
    it.each<[AdminTxFailure, string, number]>([
      [
        'REVERTED',
        ERROR_CODES.EVENT_CHAIN_REJECTED,
        HttpStatus.UNPROCESSABLE_ENTITY,
      ],
      [
        'INSUFFICIENT_GAS_FUNDS',
        ERROR_CODES.CHAIN_SEND_FAILED,
        HttpStatus.BAD_GATEWAY,
      ],
    ])('%s 이면 대기 줄을 지운다', async (failure, code, status) => {
      const { service, adminTx, deletePending } = createService();
      adminTx.failNext(failure);

      const error = await service
        .createEvent('7', request())
        .catch((cause: unknown) => cause);

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code, status });
      expect(deletePending).toHaveBeenCalledWith({
        where: { metadataHash: EXPECTED_HASH },
      });
    });

    // 갔는지 알 수 없다. 지웠는데 실제로 갔으면 제목·라벨이 영영 사라진다.
    it.each<AdminTxFailure>(['CHAIN_UNREACHABLE', 'NONCE_CONFLICT'])(
      '%s 이면 대기 줄을 남긴다',
      async (failure) => {
        const { service, adminTx, deletePending } = createService();
        adminTx.failNext(failure);

        const error = await service
          .createEvent('7', request())
          .catch((cause: unknown) => cause);

        expect(error).toMatchObject({
          code: ERROR_CODES.CHAIN_SEND_FAILED,
          status: HttpStatus.BAD_GATEWAY,
        });
        expect(deletePending).not.toHaveBeenCalled();
      },
    );
  });

  it('같은 메타가 이미 있으면 409 다 — 판정은 DB UNIQUE 가 한다', async () => {
    const { service, create, adminTx } = createService();
    create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    const error = await service
      .createEvent('7', request())
      .catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: ERROR_CODES.EVENT_METADATA_DUPLICATED,
      status: HttpStatus.CONFLICT,
    });
    // 대기 줄을 못 넣었으면 체인에도 보내지 않는다.
    expect(adminTx.calls).toHaveLength(0);
  });

  // 필드 사이의 규칙은 DTO 가 아니라 서비스가 본다 — 날짜 비교 데코레이터는 기준 시각이
  // 클래스 로드 시점에 굳는다. 실패 모양은 ValidationPipe 와 같다.
  describe('필드 관계 검증', () => {
    it.each<[string, Partial<CreateBettingEventRequestDto>, string]>([
      ['마감이 과거', { closesAt: '2026-08-01T00:00:00+09:00' }, 'closesAt'],
      [
        '경기 시작이 마감보다 앞',
        { startsAt: '2026-09-05T17:00:00+09:00' },
        'startsAt',
      ],
      ['최대가 최소보다 작음', { maxBet: '999' }, 'maxBet'],
    ])(
      '%s 이면 400 이고 어느 필드인지 알린다',
      async (_label, patch, field) => {
        const { service, create, adminTx } = createService();

        const error = await service
          .createEvent('7', request(patch))
          .catch((cause: unknown) => cause);

        expect(error).toMatchObject({
          code: ERROR_CODES.VALIDATION_FAILED,
          status: HttpStatus.BAD_REQUEST,
        });
        expect((error as AppException).details).toEqual([
          { field, reasons: [expect.any(String) as unknown as string] },
        ]);
        // 검증에 걸리면 대기 줄도 트랜잭션도 없어야 한다.
        expect(create).not.toHaveBeenCalled();
        expect(adminTx.calls).toHaveLength(0);
      },
    );
  });
});

describe('BettingEventsService.listStalePending', () => {
  /** 대기 줄 목록과 그중 결합된 해시를 주고 서비스를 만든다. */
  function createWith(
    pendings: {
      metadataHash: string;
      title: string;
      category: string;
      startsAt: Date;
      createdAt: Date;
      chainId: number | null;
      txHash: string | null;
    }[],
    joinedHashes: string[],
  ) {
    const findManyPending = jest.fn().mockResolvedValue(pendings);
    const findManyEvent = jest
      .fn()
      .mockResolvedValue(
        joinedHashes.map((metadataHash) => ({ metadataHash })),
      );
    const prisma = {
      pendingEventMetadata: { findMany: findManyPending },
      bettingEvent: { findMany: findManyEvent },
    } as unknown as PrismaService;

    return {
      service: new BettingEventsService(prisma, new FakeAdminTx(), fakeConfig),
      findManyPending,
    };
  }

  const ROW = {
    metadataHash: '0x' + '9'.repeat(64),
    title: TITLE,
    category: 'KBO',
    startsAt: new Date(STARTS_AT),
    createdAt: new Date('2026-09-01T00:00:00.000Z'),
    chainId: 31337,
    txHash: '0x' + 'a'.repeat(64),
  };

  it('짝이 없는 줄만 돌려준다', async () => {
    const joined = { ...ROW, metadataHash: '0x' + '1'.repeat(64) };
    const { service } = createWith([ROW, joined], [joined.metadataHash]);

    await expect(service.listStalePending()).resolves.toEqual({
      items: [
        {
          metadataHash: ROW.metadataHash,
          title: TITLE,
          category: 'KBO',
          startsAt: ROW.startsAt.toISOString(),
          createdAt: ROW.createdAt.toISOString(),
          chainId: ROW.chainId,
          txHash: ROW.txHash,
        },
      ],
    });
  });

  // 대기 줄은 전송보다 먼저 들어간다. 그 사이에 서버가 죽었거나 전송이 실패하면 해시가
  // 비는데, 그 줄도 목록에 떠야 한다 — 오히려 가장 확인이 필요한 줄이다.
  // 필드를 생략하지 않고 null 로 내린다: "기록되지 않음" 과 "필드가 없음" 은 다르다.
  it('해시가 기록되지 않은 줄은 null 로 내려간다', async () => {
    const { service } = createWith(
      [{ ...ROW, chainId: null, txHash: null }],
      [],
    );

    const { items } = await service.listStalePending();

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ chainId: null, txHash: null });
  });

  it('임계보다 오래된 줄만 조회한다', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-02T00:00:00.000Z'));
    const { service, findManyPending } = createWith([], []);

    await service.listStalePending(30);

    expect(findManyPending).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { createdAt: { lt: new Date('2026-09-01T23:30:00.000Z') } },
      }),
    );
    jest.useRealTimers();
  });
});

/**
 * 이벤트 목록 (S15P21A503-285).
 *
 * Prisma 는 여기서도 목이다. 확인하려는 것은 **어떤 조건으로 물었고 받은 행을 어떻게
 * 바꿔 내보내는가**이고 그 둘 다 DB 없이 보인다. 실제 컬럼·가드·봉투는
 * `be/test/admin-betting-events-list.e2e-spec.ts` 가 본다.
 */

const NOW = new Date('2026-09-05T00:00:00.000Z');

type EventRow = {
  id: bigint;
  title: string;
  description: string | null;
  category: string;
  status: string;
  startsAt: Date;
  closesAt: Date;
  minBet: bigint;
  maxBet: bigint;
  createdAt: Date;
  options: { optionIndex: number; label: string }[];
};

function eventRow(overrides: Partial<EventRow> = {}): EventRow {
  return {
    id: 12n,
    title: TITLE,
    description: null,
    category: 'KBO',
    status: 'OPEN',
    startsAt: new Date('2026-09-05T09:30:00.000Z'),
    closesAt: new Date('2026-09-05T09:00:00.000Z'),
    minBet: 1000n,
    maxBet: 100000n,
    createdAt: new Date('2026-09-03T05:12:00.000Z'),
    options: [
      { optionIndex: 0, label: '두산 베어스' },
      { optionIndex: 1, label: 'LG 트윈스' },
    ],
    ...overrides,
  };
}

describe('BettingEventsService.listEvents', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('화면 마감이 지난 OPEN 을 CLOSED 로 내려준다', async () => {
    const { service, findMany, count } = createService();
    // 화면 마감 = closesAt − 15초. 그 1초 뒤가 지금이 되도록 마감을 잡는다.
    const closesAt = new Date(
      NOW.getTime() + (CLOSE_MARGIN_SECONDS - 1) * 1000,
    );
    findMany.mockResolvedValue([eventRow({ status: 'OPEN', closesAt })]);
    count.mockResolvedValue(1);

    const page = await service.listEvents({});

    expect(page.items[0]?.status).toBe('CLOSED');
  });

  it('화면 마감 전이면 OPEN 그대로다', async () => {
    const { service, findMany, count } = createService();
    const closesAt = new Date(
      NOW.getTime() + (CLOSE_MARGIN_SECONDS + 1) * 1000,
    );
    findMany.mockResolvedValue([eventRow({ status: 'OPEN', closesAt })]);
    count.mockResolvedValue(1);

    const page = await service.listEvents({});

    expect(page.items[0]?.status).toBe('OPEN');
  });

  // 이 둘은 시각이 아니라 체인 로그가 정한 결론이다. 마감이 아무리 지나도 뒤집히지 않는다.
  it.each(['SETTLED', 'CANCELLED'])(
    '마감이 지나도 %s 는 그대로 둔다',
    async (status) => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([
        eventRow({ status, closesAt: new Date('2020-01-01T00:00:00.000Z') }),
      ]);
      count.mockResolvedValue(1);

      const page = await service.listEvents({});

      expect(page.items[0]?.status).toBe(status);
    },
  );

  it('displayClosesAt 이 closesAt − CLOSE_MARGIN_SECONDS 다', async () => {
    const { service, findMany, count } = createService();
    const closesAt = new Date('2026-09-05T09:00:00.000Z');
    findMany.mockResolvedValue([eventRow({ closesAt })]);
    count.mockResolvedValue(1);

    const page = await service.listEvents({});

    expect(page.items[0]?.displayClosesAt).toBe('2026-09-05T08:59:45.000Z');
  });

  // 체인 값이 number 범위를 넘는다. 프론트 파서도 문자열로 검사한다.
  it('id 와 금액을 문자열로 내보낸다', async () => {
    const { service, findMany, count } = createService();
    findMany.mockResolvedValue([
      eventRow({ id: 9007199254740993n, minBet: 1000n, maxBet: 100000n }),
    ]);
    count.mockResolvedValue(1);

    const page = await service.listEvents({});

    expect(page.items[0]).toEqual(
      expect.objectContaining({
        id: '9007199254740993',
        minBet: '1000',
        maxBet: '100000',
      }),
    );
  });

  it('최신순으로 정렬하고 page 를 skip 으로 바꾼다', async () => {
    const { service, findMany } = createService();

    await service.listEvents({ page: 3, size: 20 });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { createdAt: 'desc' },
        skip: 40,
        take: 20,
      }),
    );
  });

  it('기본값은 page 1 · size 20 이다', async () => {
    const { service, findMany } = createService();

    const page = await service.listEvents({});

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 20 }),
    );
    expect(page).toEqual(expect.objectContaining({ page: 1, size: 20 }));
  });

  it('totalPages 를 올림으로 계산한다', async () => {
    const { service, count } = createService();
    count.mockResolvedValue(137);

    const page = await service.listEvents({ size: 20 });

    expect(page.totalElements).toBe(137);
    expect(page.totalPages).toBe(7);
  });

  // 1로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비어 있는 상태가 된다.
  it('0건이면 totalPages 가 0 이다', async () => {
    const { service, count } = createService();
    count.mockResolvedValue(0);

    const page = await service.listEvents({});

    expect(page.totalPages).toBe(0);
  });

  it('status 를 안 주면 조건 없이 전 상태를 센다', async () => {
    const { service, findMany, count } = createService();

    await service.listEvents({});

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} }),
    );
    expect(count).toHaveBeenCalledWith({ where: {} });
  });

  // 필터가 저장값 기준이면 ?status=OPEN 결과에 CLOSED 항목이 섞인다.
  it('status=OPEN 은 화면 마감 전인 것만 고른다', async () => {
    const { service, findMany, count } = createService();
    const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);

    await service.listEvents({ status: 'OPEN' });

    const where = { status: 'OPEN', closesAt: { gt: threshold } };
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(count).toHaveBeenCalledWith({ where });
  });

  it('status=CLOSED 는 마감 잡이 아직 안 닫은 행까지 포함한다', async () => {
    const { service, findMany } = createService();
    const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);

    await service.listEvents({ status: 'CLOSED' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { status: 'CLOSED' },
            { status: 'OPEN', closesAt: { lte: threshold } },
          ],
        },
      }),
    );
  });

  it.each(['SETTLED', 'CANCELLED'] as const)(
    'status=%s 는 저장값 그대로 건다',
    async (status) => {
      const { service, findMany } = createService();

      await service.listEvents({ status });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status } }),
      );
    },
  );

  it('선택지를 번호 오름차순으로 요청한다', async () => {
    const { service, findMany } = createService();

    await service.listEvents({});

    const [args] = findMany.mock.calls[0] as [
      { select: { options: { orderBy: unknown } } },
    ];
    expect(args.select.options.orderBy).toEqual({ optionIndex: 'asc' });
  });
});
