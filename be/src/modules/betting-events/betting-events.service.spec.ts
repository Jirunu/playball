import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { NO_WINNER_OPTION_INDEX, computeMetadataHash } from '@app/shared';
import {
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type CreateEventParams,
  type SentTx,
} from '../../clients/chain/admin-tx.port';
import type {
  ChainPort,
  NormalizedChainEvent,
  OddsQuery,
  PreviewOdds,
  WatchedAddress,
} from '../../clients/chain/chain.port';
import { ChainReadBreaker } from '../../clients/chain/chain-read-breaker';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { MAX_BIGINT } from '../../common/bigint-range';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { BettingEventsService } from './betting-events.service';
import {
  ODDS_UNAVAILABLE,
  type BettingEventDetailDto,
} from './dto/betting-event-detail.response.dto';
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
  /** 확정 전송 기록 (S15P21A503-191). 인자가 **온체인 ID** 인지 보는 것이 요점이다 */
  readonly settleCalls: { eventId: bigint; winningOption: number }[] = [];
  /** 취소 전송 기록 (S15P21A503-191) */
  readonly cancelCalls: { eventId: bigint }[] = [];

  private nonce = 0;
  private nextFailure: AdminTxFailure | null = null;

  failNext(failure: AdminTxFailure): void {
    this.nextFailure = failure;
  }

  // 충전 민팅은 이 서비스의 경로가 아니다 (S15P21A503-357 이 포트를 서명·전송으로 나눴다).
  signMint(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  broadcast(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  getMintReceipt(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  createEvent(params: CreateEventParams): Promise<SentTx> {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure !== null) return Promise.reject(new AdminTxError(failure));

    this.calls.push(params);
    return this.sent();
  }

  private sent(): Promise<SentTx> {
    return Promise.resolve({
      chainId: 31337,
      txHash: `0x${'a'.repeat(64)}`,
      nonce: this.nonce++,
    });
  }

  settle(eventId: bigint, winningOption: number): Promise<SentTx> {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure !== null) return Promise.reject(new AdminTxError(failure));

    this.settleCalls.push({ eventId, winningOption });
    return this.sent();
  }

  cancel(eventId: bigint): Promise<SentTx> {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure !== null) return Promise.reject(new AdminTxError(failure));

    this.cancelCalls.push({ eventId });
    return this.sent();
  }

  // 포인트 민팅(S15P21A503-174)은 같은 포트에 있지만 이벤트 생성 경로와 무관하다.
  mint(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }
}

/** DB 의 `id` 와 다른 값이어야 둘을 바꿔 넣는 실수가 드러난다. */
const CHAIN_EVENT_ID = 7n;

/** `fetchOdds` 가 읽었다고 답할 블록. 응답의 `oddsBlockNumber` 가 이 값이어야 한다. */
const ODDS_BLOCK = 1042n;

/** 산정 불가 반환값. 컨트랙트가 사유를 구분하지 않으므로 모든 불가 조건이 이 값이다. */
const UNAVAILABLE: PreviewOdds = {
  available: false,
  netPool: 0n,
  optionPool: 0n,
};

/** `ChainModule` 이 mock 모드에 내려 주는 것과 같은 주소 목록. */
const WATCHED: readonly WatchedAddress[] = [
  { label: 'market', address: 'mock-market' },
  { label: 'token', address: 'mock-token' },
];

/**
 * 체인 조회 포트 테스트 더블.
 *
 * 어댑터 구현체를 import 할 수 없어(`ports-only-no-adapter-import`) 직접 만든다.
 * **수수료 산식을 재현하지 않는다** — 돌려줄 세 값을 그대로 심고, 그 값의 출처는 공용 벡터다.
 */
class FakeChain implements ChainPort {
  /** 조회 자체가 실패하는 상황(체인 장애) */
  failing = false;
  /**
   * 묶음 조회 기록 — **한 번의 호출이 한 원소다** (S15P21A503-900).
   *
   * 예전에는 선택지마다 한 줄이 쌓였다(`previewOdds` N회). 지금은 `eth_call` 이 1건이므로
   * *"몇 번 불렀나"* 와 *"몇 쌍을 물었나"* 가 갈라진다 — 줄이려던 것이 앞쪽이라 둘을 따로 본다.
   */
  readonly previewManyCalls: {
    marketAddress: string;
    queries: readonly OddsQuery[];
    blockTag: bigint;
  }[] = [];

  private readonly results = new Map<string, PreviewOdds>();
  private blockCalls = 0;

  /** 조회 기준 블록을 몇 번 물었는가. 응답당 1회여야 한다 */
  get blockNumberCallCount(): number {
    return this.blockCalls;
  }

  /** 이번 응답이 물어본 (이벤트, 선택지) 쌍 전부. 호출이 여러 번이어도 이어 붙인다 */
  get queriedPairs(): readonly OddsQuery[] {
    return this.previewManyCalls.flatMap((call) => call.queries);
  }

  /** 기본 이벤트({@link CHAIN_EVENT_ID})의 한 선택지에 심는다. */
  seed(optionIndex: number, result: PreviewOdds): void {
    this.seedFor(CHAIN_EVENT_ID, optionIndex, result);
  }

  /**
   * **온체인 이벤트를 골라서** 심는다 (S15P21A503-900).
   *
   * 🔴 `seed` 만 있던 동안에는 모든 값이 `CHAIN_EVENT_ID` 에 붙어, *"이벤트 A 의 배당이 B 에
   * 붙었다"* 를 **만들 수가 없었다.** 묶음 조회는 인덱스가 유일한 연결 고리라 그 실수가 가장
   * 비싼데, 그것을 재현할 수단이 없던 것이다.
   */
  seedFor(eventId: bigint, optionIndex: number, result: PreviewOdds): void {
    this.results.set(`${eventId}:${optionIndex}`, result);
  }

  getLatestBlockNumber(): Promise<bigint> {
    this.blockCalls += 1;
    if (this.failing) return Promise.reject(new Error('RPC 끊김'));
    return Promise.resolve(ODDS_BLOCK);
  }

  /** 이 스펙의 서비스는 단건을 쓰지 않는다 — 견적 API 전용이다. */
  previewOdds(): Promise<PreviewOdds> {
    return Promise.reject(new Error('목록·상세는 묶음 조회를 쓴다'));
  }

  previewOddsMany(
    marketAddress: string,
    queries: readonly OddsQuery[],
    blockTag: bigint,
  ): Promise<PreviewOdds[]> {
    this.previewManyCalls.push({ marketAddress, queries, blockTag });
    return Promise.resolve(
      queries.map(
        (query) =>
          this.results.get(`${query.eventId}:${query.optionIndex}`) ??
          UNAVAILABLE,
      ),
    );
  }

  getEvents(): Promise<NormalizedChainEvent[]> {
    return Promise.resolve([]);
  }

  /** 이 스펙은 대사를 돌리지 않는다. 포트를 만족시키기 위한 최소 구현이다. */
  balanceOf(): Promise<bigint> {
    return Promise.resolve(0n);
  }

  isNonceUsed(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

/** 로컬 기본값과 같은 여유 구간. `.env.example` 이 로컬 15 / Sepolia 60 이다. */
const CLOSE_MARGIN_SECONDS = 15;

/**
 * 배당률 조회 한 번이 만들 수 있는 `eth_call` 상한 (S15P21A503-641).
 * 스키마 기본값과 같은 값을 쓴다 — 다르게 두면 스펙이 실제와 다른 경계를 보게 된다.
 */
const ODDS_MAX_CALLS = 200;

/**
 * 이 서비스가 읽는 설정 키만 답하는 더블.
 *
 * 실제 `ConfigService` 를 세우려면 스키마 전체를 만족하는 env 를 짜야 하는데, 이 스펙이
 * 보려는 것은 그 값들이 계산에 어떻게 쓰이는가다.
 *
 * ⚠️ **키가 빠지면 `undefined` 가 흘러간다.** 예전에는 어떤 키를 물어도 같은 값을 주는
 * 더블이었는데, 읽는 키가 둘이 되면서 그 방식이 통하지 않는다.
 */
const CONFIG_VALUES: Record<string, number> = {
  CLOSE_MARGIN_SECONDS,
  ODDS_MAX_CALLS,
};

const fakeConfig = {
  get: (key: string) => CONFIG_VALUES[key],
} as unknown as ConfigService<Env, true>;

/**
 * 관리자 목록을 부르는 조회자 (S15P21A503-554).
 *
 * 공개 목록과 관리자 목록이 같은 페이지 조회를 공유하므로 `myBetPlaced` 도 양쪽에 실린다.
 * 관리자 경로는 인증이 필수라 `null` 이 올 수 없다.
 */
const ADMIN_VIEWER: AuthenticatedUser = {
  userId: '7',
  nickname: '관리자',
  walletAddress: '0x00000000000000000000000000000000000000ad',
  role: 'ADMIN',
  tokenVersion: 0,
};

type Mocks = {
  service: BettingEventsService;
  adminTx: FakeAdminTx;
  chain: FakeChain;
  /** 체인 조회 차단기 (S15P21A503-901). 테스트마다 새 인스턴스다 */
  breaker: ChainReadBreaker;
  /** 차단기의 시계만 민다. `jest` 의 가짜 타이머와 별개다 — `createService` 주석 참고 */
  advanceBreakerClock: (ms: number) => void;
  create: jest.Mock;
  deletePending: jest.Mock;
  update: jest.Mock;
  findMany: jest.Mock;
  count: jest.Mock;
  transaction: jest.Mock;
  findUnique: jest.Mock;
  groupBy: jest.Mock;
  commentGroupBy: jest.Mock;
  betFindMany: jest.Mock;
  betFindFirst: jest.Mock;
  eventUpdate: jest.Mock;
  finalizationCreate: jest.Mock;
  finalizationFindMany: jest.Mock;
};

function createService(): Mocks {
  const create = jest.fn().mockResolvedValue({ id: 1n });
  const deletePending = jest.fn().mockResolvedValue({ id: 1n });
  // 전송 성공 뒤 해시를 채우는 UPDATE (S15P21A503-271).
  const update = jest.fn().mockResolvedValue({ id: 1n });
  const findMany = jest.fn().mockResolvedValue([]);
  const count = jest.fn().mockResolvedValue(0);
  // 상세 조회 (S15P21A503-181). 기본은 "이벤트 있음 · 베팅 없음" 이다.
  const findUnique = jest.fn().mockResolvedValue(null);
  const groupBy = jest.fn().mockResolvedValue([]);
  // 쪽 단위 댓글 수 집계 (S15P21A503-809). 기본은 "댓글 없음" 이라 목록을 부르는 기존
  // 스펙들이 그대로 통과한다. **이 목이 없으면 목록 스펙 전부가 undefined 로 죽는다.**
  const commentGroupBy = jest.fn().mockResolvedValue([]);
  // 조회자가 건 베팅 (S15P21A503-554). 기본은 "아무것도 안 걸었다" 다.
  const betFindMany = jest.fn().mockResolvedValue([]);
  // 상세 조회자 본인의 베팅 (S15P21A503-570). 기본은 "이 경기에 안 걸었다" 다.
  const betFindFirst = jest.fn().mockResolvedValue(null);
  // 확정·취소가 이벤트 행을 건드리지 않는다는 것을 단언하기 위해서만 있다 (S15P21A503-191).
  const eventUpdate = jest.fn().mockResolvedValue({ id: 1n });
  // 전송 성공 뒤 확정·취소 요청을 남기는 INSERT (S15P21A503-325).
  const finalizationCreate = jest.fn().mockResolvedValue({ id: 1n });
  const finalizationFindMany = jest.fn().mockResolvedValue([]);
  // 마감 임박순 목록이 네 쿼리를 한 스냅샷으로 묶는다 (S15P21A503-584). 실제 트랜잭션
  // 경계는 e2e 가 보고, 여기서는 같은 클라이언트로 콜백을 실행하며 **격리 수준이 실려
  // 나갔는지만** 인자로 확인한다.
  const transaction = jest.fn((run: (tx: unknown) => unknown) => run(prisma));
  const prisma = {
    pendingEventMetadata: { create, delete: deletePending, update },
    bettingEvent: { findMany, count, findUnique, update: eventUpdate },
    bet: { groupBy, findMany: betFindMany, findFirst: betFindFirst },
    eventComment: { groupBy: commentGroupBy },
    eventFinalizationRequest: {
      create: finalizationCreate,
      findMany: finalizationFindMany,
    },
    $transaction: transaction,
  } as unknown as PrismaService;
  const adminTx = new FakeAdminTx();
  const chain = new FakeChain();

  /*
    차단기를 **테스트마다 새로** 만든다 (S15P21A503-901). 공유하면 한 테스트에서 연 차단이
    다음 테스트로 새어 엉뚱한 곳이 깨진다.

    시계도 손으로 민다. 이 스펙은 `jest.useFakeTimers().setSystemTime(...)` 으로 시간을
    **고정**하므로, 차단기가 `Date.now()` 를 쓰면 쿨다운이 영원히 풀리지 않는다.
  */
  let breakerNow = NOW.getTime();
  const advanceBreakerClock = (ms: number) => {
    breakerNow += ms;
  };
  const breaker = new ChainReadBreaker(() => breakerNow);

  return {
    service: new BettingEventsService(
      prisma,
      adminTx,
      chain,
      WATCHED,
      fakeConfig,
      breaker,
    ),
    adminTx,
    chain,
    breaker,
    advanceBreakerClock,
    create,
    deletePending,
    update,
    findMany,
    count,
    transaction,
    findUnique,
    groupBy,
    commentGroupBy,
    betFindMany,
    betFindFirst,
    eventUpdate,
    finalizationCreate,
    finalizationFindMany,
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
    //
    // `UNKNOWN` 이 이 목록에 있는 것이 S15P21A503-442 의 요점이다. 예전에는 노드 다운·
    // 레이트리밋이 `REVERTED` 로 분류돼 **파괴 목록에 들어갔고**, 그래서 온체인엔 있고
    // DB 엔 없는 이벤트가 만들어졌다(감사 EVT-01).
    it.each<AdminTxFailure>(['CHAIN_UNREACHABLE', 'NONCE_CONFLICT', 'UNKNOWN'])(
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
      [
        '최대가 BIGINT 상한 초과',
        { maxBet: (MAX_BIGINT + 1n).toString() },
        'maxBet',
      ],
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

    // 두 필드를 각각 보는 이유가 이것이다 (S15P21A503-311). maxBet 만 검사해도 논리적으로는
    // 막히지만, 그러면 minBet 을 고칠 차례가 한 번 더 돌아온다.
    it('두 금액이 모두 BIGINT 상한을 넘으면 둘 다 알린다', async () => {
      const over = (MAX_BIGINT + 1n).toString();
      const { service, create, adminTx } = createService();

      const error = await service
        .createEvent('7', request({ minBet: over, maxBet: over }))
        .catch((cause: unknown) => cause);

      expect((error as AppException).details).toEqual([
        { field: 'minBet', reasons: [expect.any(String) as unknown as string] },
        { field: 'maxBet', reasons: [expect.any(String) as unknown as string] },
      ]);
      expect(create).not.toHaveBeenCalled();
      expect(adminTx.calls).toHaveLength(0);
    });

    // 경계는 통과해야 한다. 이 값이 막히면 인덱서가 쓸 수 있는 최댓값을 서버가 거부하는
    // 셈이라 가드가 한 칸 어긋난 것이다.
    it('상한값 자체는 통과해 체인까지 간다', async () => {
      const { service, adminTx } = createService();

      await service.createEvent(
        '7',
        request({ maxBet: MAX_BIGINT.toString() }),
      );

      expect(adminTx.calls).toHaveLength(1);
      expect(adminTx.calls[0]?.maxAmount).toBe(MAX_BIGINT);
    });
  });
});

/**
 * 장기 잔류 조회 (S15P21A503-201, 상한은 S15P21A503-469).
 *
 * ## 🔴 이 목에서 더는 볼 수 없게 된 것
 *
 * 예전에는 *"결합된 줄을 빼고 돌려준다"* 를 여기서 확인했다. 그 필터가 **JS 에 있었기
 * 때문**이다. 469 가 필터를 SQL(`NOT EXISTS`)로 내리면서 — `take` 를 결과 기준으로
 * 걸려면 그래야 했다 — **그 보증은 목으로 확인할 수 없게 됐다.** 목이 돌려주는 것은
 * 이미 걸러진 행이라, 여기서 무엇을 단정해도 SQL 이 맞는지는 말해 주지 못한다.
 *
 * 그래서 **필터 자체는 실 DB e2e 가 본다**(`admin-betting-events-list.e2e-spec.ts`).
 * 여기서는 목이 실제로 볼 수 있는 것만 남긴다 — 무엇을 물었고(임계·상한), 받은 행을
 * 어떻게 바꿔 내보내는가(매핑·`truncated`).
 */
describe('BettingEventsService.listStalePending', () => {
  /** raw 결과 행을 주고 서비스를 만든다. SQL 이 이미 걸러 준 행이라는 뜻이다. */
  function createWith(
    rows: {
      metadataHash: string;
      title: string;
      category: string;
      startsAt: Date;
      createdAt: Date;
      chainId: number | null;
      txHash: string | null;
    }[],
  ) {
    const queryRaw = jest.fn().mockResolvedValue(rows);
    const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;

    return {
      service: new BettingEventsService(
        prisma,
        new FakeAdminTx(),
        new FakeChain(),
        WATCHED,
        fakeConfig,
        // 이 경로는 배당을 읽지 않는다. 차단기는 생성자를 만족시키기 위한 것이다.
        new ChainReadBreaker(),
      ),
      queryRaw,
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

  it('받은 행을 그대로 응답 모양으로 바꾼다', async () => {
    const { service } = createWith([ROW]);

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
      truncated: false,
    });
  });

  // 대기 줄은 전송보다 먼저 들어간다. 그 사이에 서버가 죽었거나 전송이 실패하면 해시가
  // 비는데, 그 줄도 목록에 떠야 한다 — 오히려 가장 확인이 필요한 줄이다.
  // 필드를 생략하지 않고 null 로 내린다: "기록되지 않음" 과 "필드가 없음" 은 다르다.
  it('해시가 기록되지 않은 줄은 null 로 내려간다', async () => {
    const { service } = createWith([{ ...ROW, chainId: null, txHash: null }]);

    const { items } = await service.listStalePending();

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ chainId: null, txHash: null });
  });

  it('임계 시각과 상한 + 1 을 쿼리에 실어 보낸다', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-02T00:00:00.000Z'));
    const { service, queryRaw } = createWith([]);

    await service.listStalePending(30);

    // 태그드 템플릿이라 [strings, ...values] 로 들어온다.
    const [, threshold, limit] = queryRaw.mock.calls[0] as [
      unknown,
      Date,
      number,
    ];
    expect(threshold).toEqual(new Date('2026-09-01T23:30:00.000Z'));
    // 201 = 상한 200 + 1. "더 있는가" 를 COUNT 없이 판별하려고 한 줄 더 읽는다.
    expect(limit).toBe(201);

    jest.useRealTimers();
  });

  it('🔴 상한을 넘으면 잘라 내고 truncated 로 알린다', async () => {
    // 조용히 자르면 관리자는 200건을 보고 "다 봤다" 고 여긴다. 이 목록은
    // "체인에 못 올라간 건이 있는가" 를 묻는 자리라 모른다는 사실을 감추면 안 된다.
    const rows = Array.from({ length: 201 }, (_, i) => ({
      ...ROW,
      metadataHash: '0x' + String(i).padStart(64, '0'),
    }));
    const { service } = createWith(rows);

    const result = await service.listStalePending();

    expect(result.items).toHaveLength(200);
    expect(result.truncated).toBe(true);
  });

  it('상한 그 자체는 자르지 않는다 — 경계는 포함이다', async () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({
      ...ROW,
      metadataHash: '0x' + String(i).padStart(64, '0'),
    }));
    const { service } = createWith(rows);

    const result = await service.listStalePending();

    expect(result.items).toHaveLength(200);
    expect(result.truncated).toBe(false);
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
  chainEventId: string;
  title: string;
  description: string | null;
  category: string;
  status: string;
  // 정산 결과 (S15P21A503-823). 기본값 `null` 이 "아직 정산 전" 이라 기존 스펙은 그대로
  // 통과한다. 무승부는 `NO_WINNER_OPTION_INDEX`(255)가 그대로 들어온다.
  winningOptionIndex: number | null;
  startsAt: Date;
  closesAt: Date;
  minBet: bigint;
  maxBet: bigint;
  createdAt: Date;
  options: { optionIndex: number; label: string }[];
  // 자동 생성 이벤트에만 붙는다. 목록·상세가 같은 칸을 읽으므로(S15P21A503-553) 이 픽스처를
  // 양쪽이 함께 쓴다. 기본값 `null` 은 "관리자 수동 생성" 쪽을 기본으로 둔 것이다.
  kboGame: KboGameRow | null;
};

type KboGameRow = {
  id: bigint;
  gameDate: Date;
  startsAt: Date;
  awayTeam: string;
  homeTeam: string;
  status: string;
};

/** 연결된 경기 한 줄. `gameDate` 는 `@db.Date` 라 UTC 자정으로 온다. */
const KBO_GAME: KboGameRow = {
  id: 7n,
  gameDate: new Date('2026-09-05T00:00:00.000Z'),
  startsAt: new Date('2026-09-05T09:30:00.000Z'),
  awayTeam: '한화',
  homeTeam: 'LG',
  status: 'SCHEDULED',
};

function eventRow(overrides: Partial<EventRow> = {}): EventRow {
  return {
    id: 12n,
    chainEventId: CHAIN_EVENT_ID.toString(),
    title: TITLE,
    description: null,
    category: 'KBO',
    status: 'OPEN',
    winningOptionIndex: null,
    startsAt: new Date('2026-09-05T09:30:00.000Z'),
    closesAt: new Date('2026-09-05T09:00:00.000Z'),
    minBet: 1000n,
    maxBet: 100000n,
    createdAt: new Date('2026-09-03T05:12:00.000Z'),
    options: [
      { optionIndex: 0, label: '두산 베어스' },
      { optionIndex: 1, label: 'LG 트윈스' },
    ],
    kboGame: null,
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

    const page = await service.listEvents(null, {});

    expect(page.items[0]?.status).toBe('CLOSED');
  });

  // 목록에서 어느 경기를 열지 고르려면 판이 어떻게 갈렸는지가 카드에 있어야 한다.
  it('선택지마다 배당률을 싣고 조회 기준 블록을 함께 내려준다', async () => {
    const { service, findMany, count, chain } = createService();
    findMany.mockResolvedValue([eventRow()]);
    count.mockResolvedValue(1);
    chain.seed(0, { available: true, netPool: 28_500n, optionPool: 20_000n });
    chain.seed(1, { available: true, netPool: 28_500n, optionPool: 10_000n });

    const page = await service.listEvents(null, {});

    expect(page.items[0]?.options.map((option) => option.oddsBp)).toEqual([
      '14250',
      '28500',
    ]);
    expect(page.oddsBlockNumber).toBe(ODDS_BLOCK.toString());
  });

  // 여러 건을 한 블록으로 묶지 않으면 카드마다 다른 시점의 판을 보여주게 된다.
  it('한 페이지의 모든 이벤트를 같은 블록에서 한 번의 블록 조회로 읽는다', async () => {
    const { service, findMany, count, chain } = createService();
    findMany.mockResolvedValue([eventRow(), eventRow({ id: 13n })]);
    count.mockResolvedValue(2);

    await service.listEvents(null, {});

    expect(chain.blockNumberCallCount).toBe(1);
    // 🔴 이벤트 2 × 선택지 2 = 4쌍인데 **호출은 한 번**이다 (S15P21A503-900).
    expect(chain.previewManyCalls).toHaveLength(1);
    expect(chain.queriedPairs).toHaveLength(4);
    expect(
      chain.previewManyCalls.every((call) => call.blockTag === ODDS_BLOCK),
    ).toBe(true);
  });

  /**
   * 🔴 **묶음 조회에서 가장 비싼 실수** (S15P21A503-900).
   *
   * `previewOddsMany` 는 질의 순서 그대로 답하고, 반환값 안에는 어느 질의의 답인지 알려 주는
   * 것이 **없다**(세 값에 이벤트 번호가 없다). 인덱스가 유일한 연결 고리다.
   *
   * 짝이 한 칸이라도 밀리면 **다른 경기의 배당이 표시된다.** 타입도 통과하고 숫자도 그럴듯해
   * 화면으로는 잡히지 않는다 — 이 스펙이 유일한 그물이다.
   *
   * ⚠️ **네 칸에 서로 다른 값을 심는다.** 같은 값을 심으면 순서가 섞여도 통과한다.
   * ⚠️ **행마다 `chainEventId` 를 다르게 준다.** 기본값 하나로는 이벤트를 가를 수 없다.
   */
  it('🔴 이벤트가 여럿이어도 배당이 제 이벤트·제 선택지에 붙는다', async () => {
    const { service, findMany, count, chain } = createService();
    findMany.mockResolvedValue([
      eventRow({ id: 12n, chainEventId: '7' }),
      eventRow({ id: 13n, chainEventId: '8' }),
    ]);
    count.mockResolvedValue(2);

    // 분자를 네 칸 모두 다르게 둔다. 분모는 10,000 으로 고정해 배당이 분자만 따라가게 한다.
    chain.seedFor(7n, 0, {
      available: true,
      netPool: 11_000n,
      optionPool: 10_000n,
    });
    chain.seedFor(7n, 1, {
      available: true,
      netPool: 22_000n,
      optionPool: 10_000n,
    });
    chain.seedFor(8n, 0, {
      available: true,
      netPool: 33_000n,
      optionPool: 10_000n,
    });
    chain.seedFor(8n, 1, {
      available: true,
      netPool: 44_000n,
      optionPool: 10_000n,
    });

    const page = await service.listEvents(null, {});

    // 질의는 행 순서 × 선택지 순서 그대로여야 한다.
    expect(chain.queriedPairs).toEqual([
      { eventId: 7n, optionIndex: 0 },
      { eventId: 7n, optionIndex: 1 },
      { eventId: 8n, optionIndex: 0 },
      { eventId: 8n, optionIndex: 1 },
    ]);

    // 그리고 그 답이 각자의 카드·선택지에 그대로 꽂혀야 한다.
    expect(page.items[0]?.options.map((option) => option.oddsBp)).toEqual([
      '11000',
      '22000',
    ]);
    expect(page.items[1]?.options.map((option) => option.oddsBp)).toEqual([
      '33000',
      '44000',
    ]);
  });

  /**
   * 체인 조회 차단기 (S15P21A503-901).
   *
   * ## 무엇을 단언하나 — "빨라졌다" 가 아니라 **"안 불렀다"**
   *
   * 응답 시간은 목 위에서 재도 의미가 없다. 실제로 사는 것은 **RPC 요청이 나가지 않는 것**
   * 이고, 그것이 곧 대기 시간 0 이자 CU 0 이다. 그래서 호출 횟수를 본다.
   */
  describe('체인 조회 차단기', () => {
    /** 차단이 열릴 때까지 실패시킨다. 임계(3)와 같은 횟수다 */
    async function openBreaker(mocks: Mocks): Promise<void> {
      mocks.findMany.mockResolvedValue([eventRow()]);
      mocks.count.mockResolvedValue(1);
      mocks.chain.failing = true;

      for (let i = 0; i < 3; i += 1) await mocks.service.listEvents(null, {});
    }

    it('연속 실패로 차단이 열리면 체인을 아예 부르지 않는다', async () => {
      const mocks = createService();
      await openBreaker(mocks);

      const before = mocks.chain.blockNumberCallCount;
      // 체인이 되살아나도 차단 중에는 묻지 않는다 — 쿨다운이 지나야 다시 본다.
      mocks.chain.failing = false;

      const page = await mocks.service.listEvents(null, {});

      expect(mocks.chain.blockNumberCallCount).toBe(before);
      expect(mocks.chain.previewManyCalls).toHaveLength(0);
      // 그래도 목록은 정상 응답이다. 배당 칸만 비어 있다.
      expect(page.oddsBlockNumber).toBeNull();
      expect(page.items[0]?.title).toBe(TITLE);
      expect(page.items[0]?.options.map((option) => option.oddsBp)).toEqual([
        ODDS_UNAVAILABLE,
        ODDS_UNAVAILABLE,
      ]);
    });

    it('쿨다운이 지나면 다시 조회하고 성공하면 배당이 돌아온다', async () => {
      const mocks = createService();
      await openBreaker(mocks);
      const before = mocks.chain.blockNumberCallCount;

      mocks.chain.failing = false;
      mocks.chain.seed(0, {
        available: true,
        netPool: 28_500n,
        optionPool: 20_000n,
      });
      mocks.chain.seed(1, {
        available: true,
        netPool: 28_500n,
        optionPool: 10_000n,
      });
      mocks.advanceBreakerClock(30_000);

      const page = await mocks.service.listEvents(null, {});

      expect(mocks.chain.blockNumberCallCount).toBe(before + 1);
      expect(page.oddsBlockNumber).toBe(ODDS_BLOCK.toString());
      expect(page.items[0]?.options.map((option) => option.oddsBp)).toEqual([
        '14250',
        '28500',
      ]);
    });

    // 임계 미만에서 차단이 열리면 멀쩡한 체인에서도 배당이 자주 사라진다.
    it('한 번 실패한 것만으로는 차단하지 않는다', async () => {
      const { service, findMany, count, chain } = createService();
      findMany.mockResolvedValue([eventRow()]);
      count.mockResolvedValue(1);
      chain.failing = true;

      await service.listEvents(null, {});
      const before = chain.blockNumberCallCount;
      await service.listEvents(null, {});

      expect(chain.blockNumberCallCount).toBe(before + 1);
    });

    /**
     * 🔴 상한 초과는 **체인이 죽어서가 아니라 물어보면 안 되는 요청**이다. 실패로 세면
     * 선택지가 많은 페이지를 세 번 조회한 것만으로 멀쩡한 체인에 차단이 열린다.
     */
    it('상한 초과는 차단기를 열지 않는다', async () => {
      const { service, findMany, count, chain } = createService();
      const wide = eventRow({
        options: Array.from({ length: 201 }, (_, optionIndex) => ({
          optionIndex,
          label: `선택지 ${String(optionIndex)}`,
        })),
      });
      findMany.mockResolvedValue([wide]);
      count.mockResolvedValue(1);

      for (let i = 0; i < 3; i += 1) await service.listEvents(null, {});

      // 정상 페이지로 돌아오면 체인을 정상적으로 부른다.
      findMany.mockResolvedValue([eventRow()]);
      const page = await service.listEvents(null, {});

      expect(chain.blockNumberCallCount).toBe(1);
      expect(page.oddsBlockNumber).toBe(ODDS_BLOCK.toString());
    });
  });

  /**
   * 온체인 이벤트가 하나도 없으면 묶음을 부르지 않는다 (S15P21A503-900).
   *
   * 컨트랙트는 빈 배열에 빈 배열 셋을 돌려줄 뿐이라 답이 같은데, 429 로 막혀 있는 동안에는
   * 왕복 한 번도 아깝다. **그래도 `blockNumber` 는 묻는다** — 물어볼 대상이 없는 것은 조회
   * 실패가 아니라서, `oddsBlockNumber` 를 비우면 뜻이 달라진다.
   */
  it('온체인 이벤트가 없으면 묶음을 부르지 않되 블록은 묻는다', async () => {
    const { service, findMany, count, chain } = createService();
    findMany.mockResolvedValue([eventRow({ chainEventId: 'seed-1' })]);
    count.mockResolvedValue(1);

    const page = await service.listEvents(null, {});

    expect(chain.previewManyCalls).toHaveLength(0);
    expect(chain.blockNumberCallCount).toBe(1);
    expect(page.oddsBlockNumber).toBe(ODDS_BLOCK.toString());
    expect(page.items[0]?.options.map((option) => option.oddsBp)).toEqual([
      ODDS_UNAVAILABLE,
      ODDS_UNAVAILABLE,
    ]);
  });

  /**
   * 배당률 조회 질의 쌍 수 상한 (S15P21A503-641 도입 · S15P21A503-900 에서 의미 변경).
   *
   * ## 무엇을 막는 가드였고, 지금은 무엇을 막나
   *
   * 예전에는 `fetchOdds` 가 이벤트 × 선택지만큼 `previewOdds` 를 불러 **총 콜 수에 상한이
   * 없었다.** 페이지 상한 100(`MAX_SIZE`) × 선택지 최대 255(`@ArrayMaxSize(255)`) = 25,500 건.
   *
   * **지금은 몇 쌍이든 `eth_call` 이 1건이다**(ADR-0017 의 `previewOddsMany`). 그래서 이 가드가
   * 막는 것은 콜 수가 아니라 **노드의 `eth_call` 가스 상한**이다. 값과 동작은 그대로다.
   *
   * ## 넘으면 아예 묻지 않는다
   *
   * 기존 실패 경로(`ODDS_UNREACHABLE`)를 그대로 탄다 — 화면은 *"배당을 못 가져왔다"* 를
   * 이미 그릴 줄 안다. 느리게 성공하는 것보다 빠르게 비는 편이 낫다.
   */
  describe('배당률 조회 질의 쌍 수 상한', () => {
    /** 선택지 `count` 개짜리 이벤트 하나. 질의 쌍을 원하는 만큼 만든다. */
    const wideEvent = (id: bigint, count: number) =>
      eventRow({
        id,
        options: Array.from({ length: count }, (_, optionIndex) => ({
          optionIndex,
          label: `선택지 ${String(optionIndex)}`,
        })),
      });

    it('상한을 넘으면 배당률을 아예 묻지 않는다', async () => {
      const { service, findMany, count, chain } = createService();
      // 201 쌍 = 상한 200 + 1
      findMany.mockResolvedValue([wideEvent(12n, 201)]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      // 🔴 블록 번호조차 묻지 않는다 — 넘을 것을 아는데 왕복할 이유가 없다.
      expect(chain.blockNumberCallCount).toBe(0);
      expect(chain.previewManyCalls).toHaveLength(0);
      expect(page.oddsBlockNumber).toBeNull();
    });

    // 경계에서 한 칸 어긋나면 허용해야 할 페이지가 배당 없이 나간다.
    it('상한 정확히면 그대로 묻는다', async () => {
      const { service, findMany, count, chain } = createService();
      findMany.mockResolvedValue([wideEvent(12n, ODDS_MAX_CALLS)]);
      count.mockResolvedValue(1);

      await service.listEvents(null, {});

      // 200쌍이어도 호출은 한 번이다 — 그것이 이 티켓이 산 것이다.
      expect(chain.previewManyCalls).toHaveLength(1);
      expect(chain.queriedPairs).toHaveLength(ODDS_MAX_CALLS);
    });

    /**
     * 온체인 번호가 아닌 이벤트(시드 데이터 등)는 `fetchOdds` 가 애초에 묻지 않는다.
     * 그런 이벤트를 합계에 세면 **물어보지도 않을 쌍 때문에** 정상 페이지가 막힌다.
     */
    it('온체인 이벤트가 아니면 쌍 수에 세지 않는다', async () => {
      const { service, findMany, count, chain } = createService();
      findMany.mockResolvedValue([
        { ...wideEvent(12n, 300), chainEventId: 'seed-not-onchain' },
        wideEvent(13n, 2),
      ]);
      count.mockResolvedValue(2);

      await service.listEvents(null, {});

      // 온체인인 13n 의 2쌍만 센다 → 상한 안이라 정상 조회된다.
      expect(chain.queriedPairs).toHaveLength(2);
    });
  });

  it('체인 조회가 실패하면 blockNumber 를 비우고 목록은 그대로 내려준다', async () => {
    const { service, findMany, count, chain } = createService();
    findMany.mockResolvedValue([eventRow()]);
    count.mockResolvedValue(1);
    chain.failing = true;

    const page = await service.listEvents(null, {});

    expect(page.oddsBlockNumber).toBeNull();
    expect(page.items[0]?.options.map((option) => option.oddsBp)).toEqual([
      ODDS_UNAVAILABLE,
      ODDS_UNAVAILABLE,
    ]);
    expect(page.items[0]?.title).toBe(TITLE);
  });

  it('화면 마감 전이면 OPEN 그대로다', async () => {
    const { service, findMany, count } = createService();
    const closesAt = new Date(
      NOW.getTime() + (CLOSE_MARGIN_SECONDS + 1) * 1000,
    );
    findMany.mockResolvedValue([eventRow({ status: 'OPEN', closesAt })]);
    count.mockResolvedValue(1);

    const page = await service.listEvents(null, {});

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

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.status).toBe(status);
    },
  );

  it('displayClosesAt 이 closesAt − CLOSE_MARGIN_SECONDS 다', async () => {
    const { service, findMany, count } = createService();
    const closesAt = new Date('2026-09-05T09:00:00.000Z');
    findMany.mockResolvedValue([eventRow({ closesAt })]);
    count.mockResolvedValue(1);

    const page = await service.listEvents(null, {});

    expect(page.items[0]?.displayClosesAt).toBe('2026-09-05T08:59:45.000Z');
  });

  // 체인 값이 number 범위를 넘는다. 프론트 파서도 문자열로 검사한다.
  it('id 와 금액을 문자열로 내보낸다', async () => {
    const { service, findMany, count } = createService();
    findMany.mockResolvedValue([
      eventRow({ id: 9007199254740993n, minBet: 1000n, maxBet: 100000n }),
    ]);
    count.mockResolvedValue(1);

    const page = await service.listEvents(null, {});

    expect(page.items[0]).toEqual(
      expect.objectContaining({
        id: '9007199254740993',
        minBet: '1000',
        maxBet: '100000',
      }),
    );
  });

  // 기본 정렬은 마감 임박순으로 바뀌었다 (S15P21A503-584). 등록 최신순은 이제 명시해야 한다.
  it('sort=createdAt 은 등록 최신순으로 정렬하고 page 를 skip 으로 바꾼다', async () => {
    const { service, findMany } = createService();

    await service.listEvents(null, { page: 3, size: 20, sort: 'createdAt' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 40,
        take: 20,
      }),
    );
  });

  /**
   * 🔴 동률 키가 없으면 쪽 경계에서 카드가 중복·누락된다 (S15P21A503-600).
   *
   * 한 인덱서 틱이 한 트랜잭션이라 그 틱이 만든 행들의 `createdAt` 은 **밀리초까지 같다.**
   * 하루치 경기가 통째로 동률이므로, 유일한 칸을 2차 키로 주지 않으면 쪽마다 순서가 달라진다.
   */
  it('등록 최신순의 2차 키는 id 내림차순이다', async () => {
    const { service, findMany } = createService();

    await service.listEvents(null, { sort: 'createdAt' });

    const [args] = findMany.mock.calls[0] as [{ orderBy: unknown }];
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('기본값은 page 1 · size 20 이다', async () => {
    const { service, findMany } = createService();

    const page = await service.listEvents(null, { sort: 'createdAt' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 20 }),
    );
    expect(page).toEqual(expect.objectContaining({ page: 1, size: 20 }));
  });

  it('totalPages 를 올림으로 계산한다', async () => {
    const { service, count } = createService();
    count.mockResolvedValue(137);

    const page = await service.listEvents(null, { size: 20 });

    expect(page.totalElements).toBe(137);
    expect(page.totalPages).toBe(7);
  });

  // 1로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비어 있는 상태가 된다.
  it('0건이면 totalPages 가 0 이다', async () => {
    const { service, count } = createService();
    count.mockResolvedValue(0);

    const page = await service.listEvents(null, {});

    expect(page.totalPages).toBe(0);
  });

  /*
    아래 상태·키워드 필터 스펙들은 **`sort=createdAt` 을 명시해 단일 쿼리 경로에서 본다**
    (S15P21A503-584). 보려는 것은 where 조립이고 그것은 정렬과 무관한데, 기본 경로는 그룹을
    둘로 갈라 `{ AND: [기본필터, 참여가능] }` 형태로 감싸므로 기대값이 읽는 사람에게
    모순처럼 보인다. 그룹 경로에도 같은 필터가 걸린다는 것은 아래 별도 describe 에서 본다.
  */
  it('status 를 안 주면 조건 없이 전 상태를 센다', async () => {
    const { service, findMany, count } = createService();

    await service.listEvents(null, { sort: 'createdAt' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} }),
    );
    expect(count).toHaveBeenCalledWith({ where: {} });
  });

  // 필터가 저장값 기준이면 ?status=OPEN 결과에 CLOSED 항목이 섞인다.
  it('status=OPEN 은 화면 마감 전인 것만 고른다', async () => {
    const { service, findMany, count } = createService();
    const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);

    await service.listEvents(null, { status: 'OPEN', sort: 'createdAt' });

    const where = { status: 'OPEN', closesAt: { gt: threshold } };
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(count).toHaveBeenCalledWith({ where });
  });

  it('status=CLOSED 는 마감 잡이 아직 안 닫은 행까지 포함한다', async () => {
    const { service, findMany } = createService();
    const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);

    await service.listEvents(null, { status: 'CLOSED', sort: 'createdAt' });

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

  /**
   * 관리자 목록만 온체인 마감으로 판정한다 (S15P21A503-789).
   *
   * **여기서 보는 것은 필터·정렬이 표시와 같은 기준을 쓰는가**다. 기준이 갈리면
   * `?status=CLOSED` 로 부른 목록에 `OPEN` 이라고 적힌 카드가 실린다.
   */
  describe('관리자 목록의 마감 기준', () => {
    it('status=OPEN 은 온체인 마감 전인 것만 고른다 — 여유 구간을 빼지 않는다', async () => {
      const { service, findMany, count } = createService();

      await service.listEventsForAdmin(ADMIN_VIEWER, {
        status: 'OPEN',
        sort: 'createdAt',
      });

      const where = { status: 'OPEN', closesAt: { gt: NOW } };
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
      expect(count).toHaveBeenCalledWith({ where });
    });

    it('status=CLOSED 는 온체인 마감이 지난 행만 포함한다', async () => {
      const { service, findMany } = createService();

      await service.listEventsForAdmin(ADMIN_VIEWER, {
        status: 'CLOSED',
        sort: 'createdAt',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [
              { status: 'CLOSED' },
              { status: 'OPEN', closesAt: { lte: NOW } },
            ],
          },
        }),
      );
    });

    // 정렬이 표시와 다른 기준을 쓰면 "참여 가능" 그룹의 경계가 카드의 뱃지와 어긋난다.
    it('마감 임박순 정렬의 그룹 가르기도 온체인 마감을 쓴다', async () => {
      const { service, findMany, count } = createService();
      const participable = { status: 'OPEN', closesAt: { gt: NOW } };
      count.mockResolvedValueOnce(12).mockResolvedValueOnce(5);

      await service.listEventsForAdmin(ADMIN_VIEWER, {
        sort: 'closesAt',
        size: 8,
      });

      expect(findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ where: { AND: [{}, participable] } }),
      );
      expect(findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { AND: [{}, { NOT: participable }] },
        }),
      );
    });

    // 같은 질의를 공개 목록으로 부르면 지금 기준 그대로다 — 이 티켓이 바꾸지 않은 쪽.
    it('공개 목록은 화면 마감 기준 그대로다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, { status: 'OPEN', sort: 'createdAt' });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'OPEN',
            closesAt: {
              gt: new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000),
            },
          },
        }),
      );
    });
  });

  it.each(['SETTLED', 'CANCELLED'] as const)(
    'status=%s 는 저장값 그대로 건다',
    async (status) => {
      const { service, findMany } = createService();

      await service.listEvents(null, { status, sort: 'createdAt' });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status } }),
      );
    },
  );

  /**
   * 키워드·경기일 필터 (S15P21A503-583).
   *
   * 이 티켓이 하는 일은 **where 를 조립하는 것**이라 목으로 전부 보인다. 확인할 것은
   * 넷이다 — (1) 안 준 필터가 where 에 없는가, (2) KST 달력 날짜가 UTC 경계로 옳게
   * 바뀌는가, (3) 상태 필터와 **AND 로** 묶이는가, (4) `count` 와 `findMany` 가 같은
   * where 를 보는가. 마지막 것은 지금도 그렇지만 필터가 늘어 어긋날 여지가 생겼다.
   */
  describe('키워드·경기일 필터', () => {
    /** `from=2026-09-14` 의 하한. 그날 00:00 KST = 전날 15:00 UTC. */
    const FROM_GTE = new Date('2026-09-13T15:00:00.000Z');
    /** `to=2026-09-14` 의 상한. 다음 날 00:00 KST 미만 = 그날 15:00 UTC 미만. */
    const TO_LT = new Date('2026-09-14T15:00:00.000Z');

    it('q 를 제목 부분 일치로 걸고 대소문자를 가리지 않는다', async () => {
      const { service, findMany, count } = createService();

      await service.listEvents(null, { q: 'kia', sort: 'createdAt' });

      const where = { title: { contains: 'kia', mode: 'insensitive' } };
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
      expect(count).toHaveBeenCalledWith({ where });
    });

    // 카드에 날짜로 찍히는 값이 startsAt 이다. closesAt 으로 거르면 마감과 경기가 날짜
    // 경계를 넘는 이벤트에서 "9/14 로 검색했는데 09.15 카드가 나온다" 가 된다.
    it('from 단독이면 startsAt 하한만 건다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, { from: '2026-09-14', sort: 'createdAt' });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { startsAt: { gte: FROM_GTE } } }),
      );
    });

    it('to 단독이면 startsAt 상한만 건다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, { to: '2026-09-14', sort: 'createdAt' });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { startsAt: { lt: TO_LT } } }),
      );
    });

    // 같은 날짜를 양쪽에 주면 그 하루가 통째로 잡혀야 한다 — KST 양끝 포함이다.
    it('from 과 to 가 같으면 그날 하루를 KST 로 덮는다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, {
        from: '2026-09-14',
        to: '2026-09-14',
        sort: 'createdAt',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { startsAt: { gte: FROM_GTE, lt: TO_LT } },
        }),
      );
    });

    // 필터가 OR 로 읽히면 ?status=CLOSED&q=… 가 열린 이벤트까지 돌려준다.
    it('status 와 AND 로 묶인다 — 상태 조각 옆에 형제로 붙는다', async () => {
      const { service, findMany } = createService();
      const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);

      await service.listEvents(null, {
        status: 'CLOSED',
        q: '한화',
        from: '2026-09-14',
        sort: 'createdAt',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [
              { status: 'CLOSED' },
              { status: 'OPEN', closesAt: { lte: threshold } },
            ],
            title: { contains: '한화', mode: 'insensitive' },
            startsAt: { gte: FROM_GTE },
          },
        }),
      );
    });

    it('from > to 는 400 이다', async () => {
      const { service, findMany } = createService();

      const call = service.listEvents(null, {
        from: '2026-09-20',
        to: '2026-09-14',
      });

      await expect(call).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_FAILED,
        status: HttpStatus.BAD_REQUEST,
      });
      expect(findMany).not.toHaveBeenCalled();
    });

    // 모양(YYYY-MM-DD)은 DTO 정규식이 보지만, 달력에 없는 날짜는 거기서 안 걸린다.
    // Date.UTC 가 다음 달로 굴려 버리므로 조용히 엉뚱한 범위가 될 자리다.
    it('from 이 달력에 없는 날짜면 400 이다', async () => {
      const { service } = createService();

      const call = service.listEvents(null, { from: '2026-02-31' });

      await expect(call).rejects.toBeInstanceOf(AppException);
      await expect(call).rejects.toMatchObject({
        details: [{ field: 'from', reasons: ['from must be a real date'] }],
      });
    });

    it('to 가 달력에 없는 날짜면 400 이다', async () => {
      const { service } = createService();

      const call = service.listEvents(null, { to: '2026-13-01' });

      await expect(call).rejects.toMatchObject({
        details: [{ field: 'to', reasons: ['to must be a real date'] }],
      });
    });

    it('관리자 목록에도 같은 필터가 걸린다', async () => {
      const { service, findMany } = createService();

      await service.listEventsForAdmin(ADMIN_VIEWER, {
        q: '한화',
        from: '2026-09-14',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            title: { contains: '한화', mode: 'insensitive' },
            startsAt: { gte: FROM_GTE },
          },
        }),
      );
    });
  });

  /**
   * 내 참여 여부 필터 (S15P21A503-634).
   *
   * 아래 `내 참여 여부` 블록이 보는 것은 **응답의 `myBetPlaced` 칸**이고, 여기서 보는 것은
   * **거르는 조건**이다. 둘이 갈리면 *"참여 완료 도장이 찍힌 카드가 '안 건 것' 목록에 나오는"*
   * 화면이 되므로, 같은 상태 집합을 쓰는지 직접 대조하는 스펙을 아래에 둔다.
   */
  describe('내 참여 여부 필터', () => {
    const VIEWER: AuthenticatedUser = {
      userId: '42',
      nickname: '조회자',
      walletAddress: '0x00000000000000000000000000000000000000aa',
      role: 'USER',
      tokenVersion: 0,
    };

    /** 조회자의 "걸었다" 한 행. `userId` 는 BigInt 로 바뀌어 나가야 한다. */
    const MY_PLACED_BET = {
      userId: 42n,
      status: { in: ['QUEUED', 'CONFIRMED'] },
    };

    // count 가 같은 where 를 봐야 totalElements·totalPages 가 함께 맞는다. 한쪽만 걸리면
    // 목록은 걸러지는데 "42건" 과 "1 / 6 쪽" 이 그대로 남는다.
    it('placed 는 건 것만 남기고 건수도 같은 조건으로 센다', async () => {
      const { service, findMany, count } = createService();

      await service.listEvents(VIEWER, { mine: 'placed', sort: 'createdAt' });

      const where = { bets: { some: MY_PLACED_BET } };
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
      expect(count).toHaveBeenCalledWith({ where });
    });

    it('unplaced 는 안 건 것만 남기고 건수도 같은 조건으로 센다', async () => {
      const { service, findMany, count } = createService();

      await service.listEvents(VIEWER, { mine: 'unplaced', sort: 'createdAt' });

      const where = { bets: { none: MY_PLACED_BET } };
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
      expect(count).toHaveBeenCalledWith({ where });
    });

    /**
     * 이 스펙이 이 블록의 핵심이다. 상수를 두 벌 적어 두고 한쪽만 고치는 사고를 막는다 —
     * 거르는 조건과 도장을 찍는 조회가 **같은 상태 집합**을 쓰는지 값으로 대조한다.
     */
    it('거르는 기준이 myBetPlaced 를 읽는 기준과 같다', async () => {
      const { service, findMany, betFindMany } = createService();
      findMany.mockResolvedValue([eventRow()]);

      await service.listEvents(VIEWER, { mine: 'placed', sort: 'createdAt' });

      const [filterArgs] = findMany.mock.calls[0] as [
        { where: { bets: { some: { status: { in: string[] } } } } },
      ];
      const [stampArgs] = betFindMany.mock.calls[0] as [
        { where: { status: { in: string[] } } },
      ];

      const filterStatuses = filterArgs.where.bets.some.status.in;
      expect(filterStatuses).toEqual(stampArgs.where.status.in);
      expect(filterStatuses).not.toContain('REJECTED');
    });

    // 스프레드로 합치는 구조라 조각끼리 열쇠가 겹치면 뒤엣것이 앞엣것을 조용히 덮어쓴다.
    // status=CLOSED 는 최상위 `OR` 을 쓰는 유일한 갈래라 여기서 함께 건다.
    it('status · q · from 과 AND 로 묶이고 어느 조각도 덮어쓰지 않는다', async () => {
      const { service, findMany } = createService();
      const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);

      await service.listEvents(VIEWER, {
        status: 'CLOSED',
        q: '한화',
        from: '2026-09-14',
        mine: 'unplaced',
        sort: 'createdAt',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [
              { status: 'CLOSED' },
              { status: 'OPEN', closesAt: { lte: threshold } },
            ],
            title: { contains: '한화', mode: 'insensitive' },
            startsAt: { gte: new Date('2026-09-13T15:00:00.000Z') },
            bets: { none: MY_PLACED_BET },
          },
        }),
      );
    });

    // 기본 정렬 경로는 where 를 AND 로 한 겹 감싸 두 그룹으로 나눈다. 한쪽에만 걸리면
    // 참여 가능한 이벤트만 걸러지고 끝난 경기는 그대로 나온다.
    it('마감 임박순 경로에서도 두 그룹 모두에 걸린다', async () => {
      const { service, findMany, count } = createService();
      const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);
      const mine = { bets: { none: MY_PLACED_BET } };
      const participable = { status: 'OPEN', closesAt: { gt: threshold } };
      count.mockResolvedValueOnce(12).mockResolvedValueOnce(5);

      await service.listEvents(VIEWER, { mine: 'unplaced', size: 8 });

      expect(findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ where: { AND: [mine, participable] } }),
      );
      expect(findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { AND: [mine, { NOT: participable }] },
        }),
      );
    });

    /**
     * 401 이 아니라 400 이다. `UNAUTHORIZED` 401 은 이 저장소에서 *"세션이 끝났다"* 를 뜻해
     * 프론트가 로그인 상태를 내린다(S15P21A503-514) — 목록을 보던 멀쩡한 화면이 로그아웃된다.
     * 조건을 무시하거나 빈 목록을 주는 대안은 각각 "조용히 안 걸림" · "사실과 반대" 다.
     */
    it.each(['placed', 'unplaced'] as const)(
      '비로그인 요청에 mine=%s 가 오면 400 이다',
      async (mine) => {
        const { service, findMany, count } = createService();

        const call = service.listEvents(null, { mine });

        await expect(call).rejects.toBeInstanceOf(AppException);
        await expect(call).rejects.toMatchObject({
          code: ERROR_CODES.VALIDATION_FAILED,
          status: HttpStatus.BAD_REQUEST,
          details: [
            {
              field: 'mine',
              reasons: ['mine requires an authenticated request'],
            },
          ],
        });
        expect(findMany).not.toHaveBeenCalled();
        expect(count).not.toHaveBeenCalled();
      },
    );

    // mine 검사보다 비로그인 검사를 먼저 하면 로그인 안 한 사람이 목록을 아예 못 본다.
    it('비로그인이라도 mine 이 없으면 거르지 않는다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, { sort: 'createdAt' });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} }),
      );
    });

    // 두 경로가 같은 DTO 와 같은 페이지 조회를 공유한다. 여기서 "나" 는 이 관리자 본인이다.
    it('관리자 목록에도 같은 필터가 관리자 기준으로 걸린다', async () => {
      const { service, findMany } = createService();

      await service.listEventsForAdmin(ADMIN_VIEWER, {
        mine: 'placed',
        sort: 'createdAt',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            bets: {
              some: { userId: 7n, status: { in: ['QUEUED', 'CONFIRMED'] } },
            },
          },
        }),
      );
    });
  });

  /**
   * 구장 필터 (S15P21A503-635).
   *
   * 여기서 보는 것은 **`where` 가 옳게 조립되는가**다. 실 DB 가 무엇을 돌려주는지는
   * e2e 가 본다 (`betting-events-list.e2e-spec.ts`).
   */
  describe('구장 필터', () => {
    /** 다른 조건과 겹쳐 보는 스펙에만 쓴다. 구장 조건 자체는 로그인을 안 본다. */
    const VIEWER: AuthenticatedUser = {
      userId: '42',
      nickname: '조회자',
      walletAddress: '0x00000000000000000000000000000000000000aa',
      role: 'USER',
      tokenVersion: 0,
    };

    /** 토큰 하나를 거르는 조각. 부분 일치이고 대소문자를 가리지 않는다. */
    function contains(value: string) {
      return { stadium: { contains: value, mode: 'insensitive' } };
    }

    // count 가 같은 where 를 봐야 totalElements·totalPages 가 함께 맞는다.
    it('구장으로 거르고 건수도 같은 조건으로 센다', async () => {
      const { service, findMany, count } = createService();

      await service.listEvents(null, { stadium: '잠실', sort: 'createdAt' });

      const where = { kboGame: { is: { AND: [contains('잠실')] } } };
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
      expect(count).toHaveBeenCalledWith({ where });
    });

    /**
     * 저장값의 띄어쓰기에 규칙이 없다(`잠실야구장` · `한화생명 볼파크` ·
     * `광주-기아 챔피언스필드`). `contains` 는 저장값 쪽 공백을 지울 수 없으므로 입력을
     * 쪼개 **전부 포함**을 요구한다.
     */
    it('공백으로 쪼개 토큰 전부를 AND 로 요구한다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, {
        stadium: '잠실 야구장',
        sort: 'createdAt',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            kboGame: { is: { AND: [contains('잠실'), contains('야구장')] } },
          },
        }),
      );
    });

    // 토큰 AND 라 순서가 조건에 들어가지 않는다. 입력창에서 자연스러운 동작이다.
    it('토큰 순서를 가리지 않는다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, {
        stadium: '야구장 잠실',
        sort: 'createdAt',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            kboGame: { is: { AND: [contains('야구장'), contains('잠실')] } },
          },
        }),
      );
    });

    /**
     * 이 스펙이 이 블록의 핵심 하나다. 별칭을 **치환**으로 구현하면 원래 입력이 사라지는데,
     * 지금은 이름에 `대전` 이 든 구장이 없어 결과로는 드러나지 않는다. 값으로 대조한다.
     */
    it('별칭은 덮어쓰지 않고 OR 로 더한다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, { stadium: '대전', sort: 'createdAt' });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            kboGame: {
              is: {
                OR: [{ AND: [contains('대전')] }, contains('한화생명 볼파크')],
              },
            },
          },
        }),
      );
    });

    // 정식명에 `문학` 이 남지 않아(`인천SSG랜더스필드`) 별칭이 없으면 못 찾는 쪽이다.
    it('문학도 별칭으로 잇는다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, { stadium: '문학', sort: 'createdAt' });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            kboGame: {
              is: {
                OR: [
                  { AND: [contains('문학')] },
                  contains('인천SSG랜더스필드'),
                ],
              },
            },
          },
        }),
      );
    });

    // 나머지 일곱은 축약명이 정식명 안에 그대로 있어 별칭이 필요 없다.
    it('별칭이 없는 값은 OR 을 만들지 않는다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, { stadium: '고척', sort: 'createdAt' });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { kboGame: { is: { AND: [contains('고척')] } } },
        }),
      );
    });

    /**
     * ⚠️ 빈 입력에 조건을 걸면 **거르지 않는 것만 못하다.** `contains: ''` 는 모든 구장에
     * 걸리지만 `kboGame: { is: ... }` 가 **연결된 경기가 없는 이벤트를 통째로 제외**한다.
     */
    it('공백뿐인 입력은 조건을 아예 걸지 않는다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, { stadium: '   ', sort: 'createdAt' });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} }),
      );
    });

    /**
     * 열쇠가 덮어써졌다면 여기서 깨진다. `status=CLOSED` 는 최상위 `OR` 을 쓰는 갈래라
     * 스프레드 합성이 위험한 조합이고, 구장 조각의 `OR`·`AND` 는 `kboGame.is` **안쪽**이라
     * 형제와 겹치지 않아야 한다.
     */
    it('기존 조건들과 AND 로 묶이고 어느 것도 덮어쓰지 않는다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(VIEWER, {
        status: 'CLOSED',
        q: 'kia',
        from: '2026-09-14',
        mine: 'placed',
        stadium: '대전',
        sort: 'createdAt',
      });

      const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            // 상태 조각은 최상위 OR 을 쓴다. 이것이 살아 있어야 덮어쓰기가 없는 것이다.
            OR: [
              { status: 'CLOSED' },
              { status: 'OPEN', closesAt: { lte: threshold } },
            ],
            title: { contains: 'kia', mode: 'insensitive' },
            startsAt: { gte: new Date('2026-09-13T15:00:00.000Z') },
            bets: {
              some: { userId: 42n, status: { in: ['QUEUED', 'CONFIRMED'] } },
            },
            kboGame: {
              is: {
                OR: [{ AND: [contains('대전')] }, contains('한화생명 볼파크')],
              },
            },
          },
        }),
      );
    });

    // 두 경로가 같은 DTO 와 같은 페이지 조회를 공유한다.
    it('관리자 목록에도 같은 필터가 걸린다', async () => {
      const { service, findMany } = createService();

      await service.listEventsForAdmin(ADMIN_VIEWER, {
        stadium: '잠실',
        sort: 'createdAt',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { kboGame: { is: { AND: [contains('잠실')] } } },
        }),
      );
    });

    // 마감 임박순 경로는 where 를 AND 로 한 겹 감싸 두 그룹으로 나눈다. 한쪽에만 걸리면
    // 참여 가능한 이벤트만 걸러지고 끝난 경기는 그대로 나온다.
    it('마감 임박순 경로에서도 두 그룹 모두에 걸린다', async () => {
      const { service, findMany, count } = createService();
      const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);
      const stadium = { kboGame: { is: { AND: [contains('잠실')] } } };
      const participable = { status: 'OPEN', closesAt: { gt: threshold } };
      count.mockResolvedValueOnce(12).mockResolvedValueOnce(5);

      await service.listEvents(null, { stadium: '잠실', size: 8 });

      expect(findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ where: { AND: [stadium, participable] } }),
      );
      expect(findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { AND: [stadium, { NOT: participable }] },
        }),
      );
    });
  });

  /**
   * 마감 임박순 기본 정렬 (S15P21A503-584).
   *
   * *"참여 가능"* 이 컬럼이 아니라 파생값이라 Prisma `orderBy` 로 표현되지 않는다. 그래서
   * 그룹을 쿼리 둘로 가르는데, **여기서 보는 것은 그 두 쿼리가 옳게 만들어지는가**다 —
   * ⓐ 어느 그룹을 어떤 순서로 요청하는지 ⓑ 쪽이 두 그룹에 걸칠 때 skip·take 가 옳게
   * 갈리는지 ⓒ 필터가 양쪽 그룹에 다 걸리는지 ⓓ 네 쿼리가 한 스냅샷을 보는지.
   *
   * ⚠️ **DB 가 실제로 그 순서로 돌려주는지는 여기서 증명되지 않는다.** 특히 참여자 수
   * 동률 키(관계 집계 정렬)는 이 저장소에서 처음 쓰는 기능이라 e2e 가 따로 본다
   * (`betting-events-list.e2e-spec.ts`).
   */
  describe('마감 임박순 기본 정렬', () => {
    /** 참여 가능 조각. `?status=OPEN` 이 쓰는 것과 같은 모양이어야 한다. */
    function participable(threshold: Date) {
      return { status: 'OPEN', closesAt: { gt: threshold } };
    }

    /**
     * DB 가 쓰는 동률 키는 `id` 뿐이다. **참여자 수는 DB 로 정렬하지 않는다** — 조건을 걸 수
     * 없어 접수·거절까지 세어지기 때문이고, 조회 뒤 정확한 수로 다시 세운다(아래 재배열 스펙).
     */
    const TIE = [{ id: 'asc' }];

    it('참여 가능한 그룹을 마감 오름차순으로 먼저 읽는다', async () => {
      const { service, findMany, count } = createService();
      const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);
      count.mockResolvedValue(3);

      await service.listEvents(null, {});

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{}, participable(threshold)] },
          orderBy: [{ closesAt: 'asc' }, ...TIE],
          skip: 0,
          take: 3,
        }),
      );
    });

    // 나머지를 오름차순으로 두면 가장 오래전에 끝난 경기가 그 그룹 맨 앞에 온다.
    it('나머지 그룹은 마감 내림차순이고 참여 가능의 여집합이다', async () => {
      const { service, findMany, count } = createService();
      const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);
      // 참여 가능 0건 · 전체 5건 → 이 쪽은 나머지 그룹만으로 채워진다.
      count.mockResolvedValueOnce(5).mockResolvedValueOnce(0);

      await service.listEvents(null, { size: 8 });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [{}, { NOT: participable(threshold) }] },
          orderBy: [{ closesAt: 'desc' }, ...TIE],
          skip: 0,
          take: 8,
        }),
      );
    });

    it('쪽이 두 그룹에 걸치면 skip·take 를 나눠 요청한다', async () => {
      const { service, findMany, count } = createService();
      // 전체 12건 중 참여 가능 5건. 1쪽(8건)은 5 + 3 으로 갈린다.
      count.mockResolvedValueOnce(12).mockResolvedValueOnce(5);

      await service.listEvents(null, { size: 8 });

      expect(findMany).toHaveBeenCalledTimes(2);
      expect(findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ skip: 0, take: 5 }),
      );
      expect(findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ skip: 0, take: 3 }),
      );
    });

    it('쪽이 나머지 그룹 안에만 있으면 참여 가능 쿼리를 보내지 않는다', async () => {
      const { service, findMany, count } = createService();
      count.mockResolvedValueOnce(30).mockResolvedValueOnce(5);

      // 2쪽 = 8~15번째. 참여 가능 5건을 이미 지났다.
      await service.listEvents(null, { page: 2, size: 8 });

      expect(findMany).toHaveBeenCalledTimes(1);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 3, take: 8 }),
      );
    });

    it('마지막 쪽을 넘어가면 아무 쿼리도 보내지 않는다', async () => {
      const { service, findMany, count } = createService();
      count.mockResolvedValueOnce(3).mockResolvedValueOnce(3);

      const page = await service.listEvents(null, { page: 5, size: 8 });

      expect(findMany).not.toHaveBeenCalled();
      expect(page.items).toHaveLength(0);
      expect(page.totalElements).toBe(3);
    });

    // 필터를 한쪽 그룹에만 걸면 ?status=… 이나 ?q=… 가 반쪽짜리로 돈다.
    it('필터가 두 그룹 모두에 걸린다', async () => {
      const { service, findMany, count } = createService();
      const threshold = new Date(NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000);
      const base = { title: { contains: '한화', mode: 'insensitive' } };
      count.mockResolvedValueOnce(12).mockResolvedValueOnce(5);

      await service.listEvents(null, { q: '한화', size: 8 });

      expect(findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: { AND: [base, participable(threshold)] },
        }),
      );
      expect(findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { AND: [base, { NOT: participable(threshold) }] },
        }),
      );
    });

    // 두 조회 사이에 인덱서가 status 를 커밋하면 한 쪽에 같은 카드가 두 번 실린다.
    it('네 쿼리를 RepeatableRead 트랜잭션으로 묶는다', async () => {
      const { service, transaction } = createService();

      await service.listEvents(null, {});

      expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'RepeatableRead',
      });
    });

    /**
     * 조회 뒤 재배열 (S15P21A503-584).
     *
     * DB 는 마감·`id` 로만 세우고, **정확한 참여자 수를 손에 쥔 뒤** 마감이 같은 구간만 다시
     * 세운다. 접수·거절까지 세는 관계 집계로 정렬하면 *"2명 카드가 3명 카드 위"* 가 된다.
     */
    describe('마감이 같은 구간을 정확한 참여자 수로 다시 세운다', () => {
      const CLOSES_AT = new Date('2026-09-05T09:00:00.000Z');

      /** `bet.groupBy` 가 돌려주는 모양. `_count` 가 그 선택지에 건 행 수다. */
      function sumRow(eventId: bigint, count: number) {
        return {
          eventId,
          optionIndex: 0,
          _sum: { amount: 1000n },
          _count: count,
        };
      }

      it('참여자가 많은 쪽을 위로 올린다', async () => {
        const { service, findMany, count, groupBy } = createService();
        count.mockResolvedValue(3);
        // DB 는 id 순으로 준다 — 참여자 수는 이 순서와 무관하다.
        findMany.mockResolvedValue([
          eventRow({ id: 10n, closesAt: CLOSES_AT }),
          eventRow({ id: 11n, closesAt: CLOSES_AT }),
          eventRow({ id: 12n, closesAt: CLOSES_AT }),
        ]);
        groupBy.mockResolvedValue([sumRow(11n, 3), sumRow(12n, 1)]);

        const page = await service.listEvents(null, {});

        expect(page.items.map((item) => item.id)).toEqual(['11', '12', '10']);
        expect(page.items.map((item) => item.participantCount)).toEqual([
          3, 1, 0,
        ]);
      });

      // 마감이 다르면 참여자가 아무리 많아도 위로 올라오면 안 된다 — 마감 임박이 1차 기준이다.
      it('마감이 다르면 섞지 않는다', async () => {
        const { service, findMany, count, groupBy } = createService();
        count.mockResolvedValue(2);
        findMany.mockResolvedValue([
          eventRow({ id: 10n, closesAt: CLOSES_AT }),
          eventRow({
            id: 11n,
            closesAt: new Date(CLOSES_AT.getTime() + 60_000),
          }),
        ]);
        groupBy.mockResolvedValue([sumRow(11n, 5)]);

        const page = await service.listEvents(null, {});

        expect(page.items.map((item) => item.id)).toEqual(['10', '11']);
      });

      // 마감이 같아도 참여 가능한 것과 끝난 것은 다른 그룹이다. 그룹 경계를 넘으면 안 된다.
      it('그룹이 다르면 마감이 같아도 섞지 않는다', async () => {
        const { service, findMany, count, groupBy } = createService();
        count.mockResolvedValue(2);
        findMany.mockResolvedValue([
          eventRow({ id: 10n, status: 'OPEN', closesAt: CLOSES_AT }),
          eventRow({ id: 11n, status: 'SETTLED', closesAt: CLOSES_AT }),
        ]);
        groupBy.mockResolvedValue([sumRow(11n, 5)]);

        const page = await service.listEvents(null, {});

        expect(page.items.map((item) => item.id)).toEqual(['10', '11']);
      });

      it('sort=createdAt 에서는 재배열하지 않는다', async () => {
        const { service, findMany, count, groupBy } = createService();
        count.mockResolvedValue(2);
        findMany.mockResolvedValue([
          eventRow({ id: 10n, closesAt: CLOSES_AT }),
          eventRow({ id: 11n, closesAt: CLOSES_AT }),
        ]);
        groupBy.mockResolvedValue([sumRow(11n, 5)]);

        const page = await service.listEvents(null, { sort: 'createdAt' });

        expect(page.items.map((item) => item.id)).toEqual(['10', '11']);
      });
    });

    it('sort=createdAt 은 그룹을 가르지 않고 한 번만 조회한다', async () => {
      const { service, findMany, count, transaction } = createService();
      count.mockResolvedValue(3);

      await service.listEvents(null, { sort: 'createdAt' });

      expect(findMany).toHaveBeenCalledTimes(1);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      );
      expect(transaction).not.toHaveBeenCalled();
    });
  });

  it('선택지를 번호 오름차순으로 요청한다', async () => {
    const { service, findMany } = createService();

    await service.listEvents(null, { sort: 'createdAt' });

    const [args] = findMany.mock.calls[0] as [
      { select: { options: { orderBy: unknown } } },
    ];
    expect(args.select.options.orderBy).toEqual({ optionIndex: 'asc' });
  });

  /**
   * 카드 표시용 칸 넷 (S15P21A503-553).
   *
   * 목록 카드가 참여를 판단할 수 있으려면 판이 어떻게 갈렸는지(`poolShareBp`)와 몇 명이
   * 붙었는지(`participantCount`), 어느 팀이 홈인지(`game`)가 카드에 있어야 한다.
   * 여기서 보는 것은 **집계가 페이지당 한 번인가**와 **그 결과를 옳게 나눠 싣는가**다.
   */
  describe('카드 표시용 칸', () => {
    /** `bet.groupBy` 가 돌려주는 모양. `_count` 는 그 선택지에 건 행 수다. */
    function sumRow(
      eventId: bigint,
      optionIndex: number,
      amount: bigint,
      count: number,
    ) {
      return { eventId, optionIndex, _sum: { amount }, _count: count };
    }

    it('선택지에 pool 과 poolShareBp 를 상세와 같은 모양으로 싣는다', async () => {
      const { service, findMany, count, groupBy } = createService();
      findMany.mockResolvedValue([eventRow()]);
      count.mockResolvedValue(1);
      groupBy.mockResolvedValue([
        sumRow(12n, 0, 20_000n, 2),
        sumRow(12n, 1, 10_000n, 1),
      ]);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.options).toEqual([
        expect.objectContaining({ pool: '20000', poolShareBp: 6666 }),
        expect.objectContaining({ pool: '10000', poolShareBp: 3333 }),
      ]);
    });

    // 아무도 걸지 않은 선택지는 집계 결과에 아예 나오지 않는다. 그 자리가 비면 화면이
    // undefined 를 그린다.
    it('베팅이 없는 선택지는 pool 0 · poolShareBp 0 이다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([eventRow()]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.options).toEqual([
        expect.objectContaining({ pool: '0', poolShareBp: 0 }),
        expect.objectContaining({ pool: '0', poolShareBp: 0 }),
      ]);
    });

    // 1인 1이벤트 1회라 선택지별 행 수를 더하면 그것이 참여 인원이다.
    it('participantCount 는 선택지별 인원의 합이다', async () => {
      const { service, findMany, count, groupBy } = createService();
      findMany.mockResolvedValue([eventRow()]);
      count.mockResolvedValue(1);
      groupBy.mockResolvedValue([
        sumRow(12n, 0, 20_000n, 2),
        sumRow(12n, 1, 10_000n, 1),
      ]);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.participantCount).toBe(3);
    });

    it('베팅이 하나도 없으면 participantCount 는 0 이다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([eventRow()]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.participantCount).toBe(0);
    });

    // 접수(QUEUED)를 섞으면 "참여 1명인데 풀 0" 인 카드가 생기고 온체인 배당과도 어긋난다.
    it('확정만 세도록 상세와 같은 상태 조건으로 묻는다', async () => {
      const { service, findMany, count, groupBy } = createService();
      findMany.mockResolvedValue([eventRow()]);
      count.mockResolvedValue(1);

      await service.listEvents(null, {});

      expect(groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          by: ['eventId', 'optionIndex'],
          where: {
            eventId: { in: [12n] },
            status: { in: ['CONFIRMED'] },
          },
          _sum: { amount: true },
          _count: true,
        }),
      );
    });

    // 건마다 돌면 페이지당 최대 100회가 된다. 상세 DTO 주석이 걱정하던 비용이 그것이다.
    it('이벤트가 몇 건이든 집계 쿼리는 페이지당 한 번이다', async () => {
      const { service, findMany, count, groupBy } = createService();
      findMany.mockResolvedValue([
        eventRow({ id: 12n }),
        eventRow({ id: 13n }),
        eventRow({ id: 14n }),
      ]);
      count.mockResolvedValue(3);

      await service.listEvents(null, {});

      expect(groupBy).toHaveBeenCalledTimes(1);
      expect(groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            eventId: { in: [12n, 13n, 14n] },
            status: { in: ['CONFIRMED'] },
          },
        }),
      );
    });

    it('페이지가 비면 집계를 아예 묻지 않는다', async () => {
      const { service, findMany, count, groupBy } = createService();
      findMany.mockResolvedValue([]);
      count.mockResolvedValue(0);

      await service.listEvents(null, {});

      expect(groupBy).not.toHaveBeenCalled();
    });

    // 한 집계 결과를 여러 이벤트에 나눠 담는다. 섞이면 남의 판이 카드에 뜬다.
    it('집계 결과를 이벤트별로 갈라 담는다', async () => {
      const { service, findMany, count, groupBy } = createService();
      findMany.mockResolvedValue([
        eventRow({ id: 12n }),
        eventRow({ id: 13n }),
      ]);
      count.mockResolvedValue(2);
      groupBy.mockResolvedValue([
        sumRow(12n, 0, 20_000n, 2),
        sumRow(13n, 1, 5_000n, 1),
      ]);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.options.map((option) => option.pool)).toEqual([
        '20000',
        '0',
      ]);
      expect(page.items[1]?.options.map((option) => option.pool)).toEqual([
        '0',
        '5000',
      ]);
      expect(page.items.map((item) => item.participantCount)).toEqual([2, 1]);
    });

    it('연결된 경기를 상세와 같은 모양으로 싣는다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([eventRow({ kboGame: KBO_GAME })]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.game).toEqual({
        id: '7',
        // `@db.Date` 라 UTC 자정으로 오는 것을 달력 날짜로 자른다.
        gameDate: '2026-09-05',
        startsAt: '2026-09-05T09:30:00.000Z',
        awayTeam: '한화',
        homeTeam: 'LG',
        status: 'SCHEDULED',
      });
    });

    // 이 null 이 카드에서 홈/원정 표시를 그릴지 정하는 스위치다.
    it('관리자가 손으로 만든 이벤트의 game 은 null 이다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([eventRow({ kboGame: null })]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.game).toBeNull();
    });

    it('경기 7칸을 상세와 같게 요청한다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, { sort: 'createdAt' });

      const [args] = findMany.mock.calls[0] as [
        { select: { kboGame: { select: Record<string, boolean> } } },
      ];
      expect(args.select.kboGame.select).toEqual({
        id: true,
        gameDate: true,
        startsAt: true,
        awayTeam: true,
        homeTeam: true,
        status: true,
        stadium: true,
      });
    });

    /**
     * 댓글 수 (S15P21A503-809).
     *
     * 카드가 `댓글 3개` 를 그리려면 목록 응답에 그 수가 있어야 한다. 프론트가 이벤트마다
     * 댓글 API 를 부르면 한 쪽에 요청 20개가 나가므로, **쪽 단위로 한 번 세는가**와
     * **`totalCount` 와 같은 기준으로 세는가** 둘을 여기서 본다.
     */
    describe('댓글 수', () => {
      /** `eventComment.groupBy` 가 돌려주는 모양. `_count` 가 그 이벤트의 살아 있는 댓글 수다. */
      function commentRow(eventId: bigint, count: number) {
        return { eventId, _count: count };
      }

      it('이벤트별 댓글 수를 카드에 싣는다', async () => {
        const { service, findMany, count, commentGroupBy } = createService();
        findMany.mockResolvedValue([
          eventRow({ id: 12n }),
          eventRow({ id: 13n }),
        ]);
        count.mockResolvedValue(2);
        commentGroupBy.mockResolvedValue([
          commentRow(12n, 3),
          commentRow(13n, 1),
        ]);

        const page = await service.listEvents(null, {});

        expect(page.items.map((item) => item.commentCount)).toEqual([3, 1]);
      });

      // 댓글이 없는 이벤트는 집계 결과에 행이 아예 없다. 그 빈자리가 0 이어야 한다.
      it('집계에 없는 이벤트는 0 이다', async () => {
        const { service, findMany, count, commentGroupBy } = createService();
        findMany.mockResolvedValue([
          eventRow({ id: 12n }),
          eventRow({ id: 13n }),
        ]);
        count.mockResolvedValue(2);
        commentGroupBy.mockResolvedValue([commentRow(13n, 2)]);

        const page = await service.listEvents(null, {});

        expect(page.items.map((item) => item.commentCount)).toEqual([0, 2]);
      });

      /*
        🔴 지워진 댓글을 세면 카드의 숫자가 댓글창 헤더(`totalCount`)보다 커진다. 두 곳이
        같은 조건을 쓰는지는 **무엇을 물었는가**로만 확인된다 — 목이 돌려주는 수는 같기
        때문이다.
      */
      it('살아 있는 댓글만 세도록 totalCount 와 같은 조건으로 묻는다', async () => {
        const { service, findMany, count, commentGroupBy } = createService();
        findMany.mockResolvedValue([eventRow({ id: 12n })]);
        count.mockResolvedValue(1);

        await service.listEvents(null, {});

        expect(commentGroupBy).toHaveBeenCalledWith({
          by: ['eventId'],
          where: { eventId: { in: [12n] }, deletedAt: null },
          _count: true,
        });
      });

      // 이벤트마다 세면 한 쪽에 쿼리 20개다. 이 티켓이 없애려는 것이 그것이다.
      it('이벤트가 몇 건이든 댓글 집계는 페이지당 한 번이다', async () => {
        const { service, findMany, count, commentGroupBy } = createService();
        findMany.mockResolvedValue([
          eventRow({ id: 12n }),
          eventRow({ id: 13n }),
          eventRow({ id: 14n }),
        ]);
        count.mockResolvedValue(3);

        await service.listEvents(null, {});

        expect(commentGroupBy).toHaveBeenCalledTimes(1);
        expect(commentGroupBy).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { eventId: { in: [12n, 13n, 14n] }, deletedAt: null },
          }),
        );
      });

      it('페이지가 비면 댓글 집계를 아예 묻지 않는다', async () => {
        const { service, findMany, count, commentGroupBy } = createService();
        findMany.mockResolvedValue([]);
        count.mockResolvedValue(0);

        await service.listEvents(null, {});

        expect(commentGroupBy).not.toHaveBeenCalled();
      });
    });
  });

  /**
   * 조회자의 참여 여부 (S15P21A503-554).
   *
   * 여기서 보는 것은 **무엇을 어떤 조건으로 물었고 그 답을 어떻게 칸으로 바꾸는가**다.
   * 전역 가드가 실제로 토큰을 읽는지(비로그인 200 · 만료 401)는 목 밖이라
   * `be/test/betting-events-list.e2e-spec.ts` 가 본다.
   */
  describe('내 참여 여부', () => {
    const VIEWER: AuthenticatedUser = {
      userId: '42',
      nickname: '조회자',
      walletAddress: '0x00000000000000000000000000000000000000aa',
      role: 'USER',
      tokenVersion: 0,
    };

    // "안 걸었다"(false)와 "모른다"(null)가 화면에서 달라야 한다.
    it('비로그인이면 null 이고 베팅을 아예 묻지 않는다', async () => {
      const { service, findMany, count, betFindMany } = createService();
      findMany.mockResolvedValue([eventRow()]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.myBetPlaced).toBeNull();
      expect(betFindMany).not.toHaveBeenCalled();
    });

    it('건 이벤트는 true, 안 건 이벤트는 false 다', async () => {
      const { service, findMany, count, betFindMany } = createService();
      findMany.mockResolvedValue([
        eventRow({ id: 12n }),
        eventRow({ id: 13n }),
      ]);
      count.mockResolvedValue(2);
      betFindMany.mockResolvedValue([{ eventId: 13n }]);

      const page = await service.listEvents(VIEWER, {});

      expect(page.items[0]?.myBetPlaced).toBe(false);
      expect(page.items[1]?.myBetPlaced).toBe(true);
    });

    // 접수는 체인에 없어도 사용자는 이미 걸었다. 거절 행은 접수 경로가 재활용하므로
    // 다시 걸 수 있는 상태이고, `베팅 완료` 로 칠하면 걸 수 있는 경기를 막는다.
    it('접수·확정만 묻고 거절은 빼며 조회자 본인으로 좁힌다', async () => {
      const { service, findMany, count, betFindMany } = createService();
      findMany.mockResolvedValue([eventRow()]);
      count.mockResolvedValue(1);

      await service.listEvents(VIEWER, {});

      expect(betFindMany).toHaveBeenCalledWith({
        where: {
          userId: 42n,
          eventId: { in: [12n] },
          status: { in: ['QUEUED', 'CONFIRMED'] },
        },
        select: { eventId: true },
      });
    });

    // 건마다 돌면 페이지당 20회가 된다. 풀 집계가 지키는 기준과 같다.
    it('이벤트가 몇 건이든 조회는 페이지당 한 번이다', async () => {
      const { service, findMany, count, betFindMany } = createService();
      findMany.mockResolvedValue([
        eventRow({ id: 12n }),
        eventRow({ id: 13n }),
      ]);
      count.mockResolvedValue(2);

      await service.listEvents(VIEWER, {});

      expect(betFindMany).toHaveBeenCalledTimes(1);
    });

    it('페이지가 비면 로그인했어도 묻지 않는다', async () => {
      const { service, betFindMany } = createService();

      const page = await service.listEvents(VIEWER, {});

      expect(page.items).toHaveLength(0);
      expect(betFindMany).not.toHaveBeenCalled();
    });

    // 두 경로가 같은 페이지 조회를 공유하는 것이 설계다 (S15P21A503-285 계획서 §3-6).
    it('관리자 목록에도 같은 칸이 조회자 기준으로 실린다', async () => {
      const { service, findMany, count, betFindMany } = createService();
      findMany.mockResolvedValue([eventRow()]);
      count.mockResolvedValue(1);
      betFindMany.mockResolvedValue([{ eventId: 12n }]);

      const page = await service.listEventsForAdmin(ADMIN_VIEWER, {});

      expect(page.items[0]?.myBetPlaced).toBe(true);
    });
  });

  /**
   * 승리 선택지 번호 (S15P21A503-823).
   *
   * ## 여기서 지키려는 것
   *
   * 1. **`null` 과 `255` 가 다른 뜻으로 남는다** — 앞은 "아직 결과가 없다", 뒤는
   *    "결과가 나왔고 아무도 못 맞혔다" 다. 255 를 `null` 로 번역하면 화면이 정산이
   *    끝난 무승부 경기를 진행 중처럼 그린다
   * 2. **select 에서 빠지지 않는다** — 빠지면 `undefined` 가 되고 JSON 직렬화가 칸을
   *    통째로 버려, 타입은 초록인데 응답에만 없는 상태가 된다
   */
  describe('승리 선택지 번호', () => {
    it('정산 전이면 null 이다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([eventRow({ status: 'OPEN' })]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.winningOptionIndex).toBeNull();
    });

    it('정산됐으면 저장된 번호를 그대로 싣는다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([
        eventRow({ status: 'SETTLED', winningOptionIndex: 1 }),
      ]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.winningOptionIndex).toBe(1);
    });

    // 🔴 이 티켓의 핵심 회귀 테스트다. 255 는 `betting_options` 에 없는 번호라
    // "이상한 값" 으로 보여 번역을 끼워 넣기 쉽다 — 그러면 정산된 무승부 경기가
    // 정산 전(`null`)과 구분되지 않는다. 숫자를 직접 적지 않고 공유 상수로 단언해
    // 상수가 바뀌면 이 스펙도 함께 따라가게 한다.
    it('무승부는 예약 번호 그대로 나간다 — null 로 번역하지 않는다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([
        eventRow({
          status: 'SETTLED',
          winningOptionIndex: NO_WINNER_OPTION_INDEX,
        }),
      ]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.winningOptionIndex).toBe(NO_WINNER_OPTION_INDEX);
    });

    it('취소된 경기는 null 이다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([eventRow({ status: 'CANCELLED' })]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      expect(page.items[0]?.winningOptionIndex).toBeNull();
    });

    it('컬럼을 select 에 넣어 조회한다', async () => {
      const { service, findMany } = createService();

      await service.listEvents(null, { sort: 'createdAt' });

      const [args] = findMany.mock.calls[0] as [
        { select: Record<string, unknown> },
      ];
      expect(args.select.winningOptionIndex).toBe(true);
    });

    // 관리자 목록은 `toItem` 을 스프레드해 만든다. 최상위의 이 칸과
    // `pendingFinalization.winningOptionIndex` 는 **다른 값**이라 둘 다 실린다.
    it('관리자 목록에도 같은 칸이 실린다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([
        eventRow({ status: 'SETTLED', winningOptionIndex: 0 }),
      ]);
      count.mockResolvedValue(1);

      const page = await service.listEventsForAdmin(ADMIN_VIEWER, {});

      expect(page.items[0]?.winningOptionIndex).toBe(0);
    });
  });
});

/**
 * 이벤트 상세와 배당률 파생 (S15P21A503-181).
 *
 * Prisma 는 여기서도 목이다. 확인하려는 것은 **어떤 조건으로 물었고 그 합을 어떻게
 * 배당률로 바꾸는가**이고 그 둘 다 DB 없이 보인다. 실제 컬럼·가드·봉투는
 * `be/test/betting-event-detail.e2e-spec.ts` 가 본다.
 *
 * ## 수수료율은 이 파일도 서비스도 정하지 않는다
 *
 * 순풀은 컨트랙트가 계산해 돌려준다. 여기서 확인할 것은 **그 반환값을 표시용 배당률로
 * 옳게 바꾸는가**뿐이다. 기대값을 직접 적으면 컨트랙트가 바뀔 때 테스트까지 같이 틀린 채로
 * 통과하므로, 공용 벡터(`packages/test-vectors/payout/preview.json`)에서 가져온다 —
 * `contracts/test/PredictionMarket.ts` 가 같은 파일을 읽는다.
 */

interface PreviewVectorOption {
  optionIndex: number;
  optionPool: string;
  available: boolean;
  netPool: string;
  expectedOddsBp: string;
}

interface PreviewSnapshot {
  name: string;
  options: PreviewVectorOption[];
}

interface TerminalCase {
  name: string;
  options: { optionIndex: number; available: boolean }[];
}

const previewVectors = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../../../packages/test-vectors/payout/preview.json'),
    'utf8',
  ),
) as {
  snapshots: PreviewSnapshot[];
  terminalStates: { cases: TerminalCase[] };
};

/** 벡터의 한 선택지를 컨트랙트가 실제로 돌려줄 모양으로 바꾼다. */
function toReturnValue(option: PreviewVectorOption): PreviewOdds {
  // 산정 불가는 숫자를 싣지 않는다. 벡터의 netPool·optionPool 은 설명용 기록이다.
  if (!option.available) return UNAVAILABLE;

  return {
    available: true,
    netPool: BigInt(option.netPool),
    optionPool: BigInt(option.optionPool),
  };
}

/** 벡터 스냅샷의 선택지 수에 맞춘 이벤트 행. 라벨은 검증 대상이 아니다. */
function rowForSnapshot(options: { optionIndex: number }[]): EventRow {
  return eventRow({
    options: options.map((option) => ({
      optionIndex: option.optionIndex,
      label: `선택지 ${option.optionIndex}`,
    })),
  });
}

/** 선택지 2개에 각각 얼마가 걸린 상태로 상세를 조회한다. */
async function getDetail(
  pools: [bigint, bigint],
  overrides: Partial<EventRow> = {},
  seed: (chain: FakeChain) => void = () => undefined,
): Promise<BettingEventDetailDto> {
  const { service, findUnique, groupBy, chain } = createService();
  findUnique.mockResolvedValue(eventRow(overrides));
  groupBy.mockResolvedValue([
    { optionIndex: 0, _sum: { amount: pools[0] } },
    { optionIndex: 1, _sum: { amount: pools[1] } },
  ]);
  seed(chain);
  return service.getEvent('12', null);
}

describe('BettingEventsService.getEvent', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // 확정만 세야 온체인 풀과 같아진다. 접수(QUEUED)를 더하면 아직 체인에 없는 돈이 섞여
  // 예상 수령액(-317)과 어긋난다.
  it('확정만 세고 접수·거절은 세지 않는다', async () => {
    const { service, findUnique, groupBy } = createService();
    findUnique.mockResolvedValue(eventRow());

    await service.getEvent('12', null);

    expect(groupBy).toHaveBeenCalledWith({
      by: ['optionIndex'],
      where: { eventId: 12n, status: { in: ['CONFIRMED'] } },
      _sum: { amount: true },
    });
  });

  it('선택지별 풀과 그 합을 문자열로 내려준다', async () => {
    const detail = await getDetail([20000n, 10000n]);

    expect(detail.totalPool).toBe('30000');
    expect(detail.options.map((option) => option.pool)).toEqual([
      '20000',
      '10000',
    ]);
  });

  // 비율은 내림이라 합이 10000 이 안 될 수 있다(6666 + 3333 = 9999). 그것이 정상이다 —
  // 한쪽을 올려 맞추면 화면 숫자와 실제 지분이 어긋난다.
  it('풀 비율을 기준점 정수로 내림해서 내려준다', async () => {
    const detail = await getDetail([20000n, 10000n]);

    expect(detail.options.map((option) => option.poolShareBp)).toEqual([
      6666, 3333,
    ]);
  });

  it.each(previewVectors.snapshots)(
    '공용 벡터 "$name" 의 반환값을 그대로 표시용 배당률로 바꾼다',
    async (snapshot) => {
      const { service, findUnique, groupBy, chain } = createService();
      findUnique.mockResolvedValue(rowForSnapshot(snapshot.options));
      groupBy.mockResolvedValue([]);
      for (const option of snapshot.options) {
        chain.seed(option.optionIndex, toReturnValue(option));
      }

      const detail = await service.getEvent('12', null);

      // 기대값의 출처는 벡터다. 서비스가 수수료를 다시 계산하면 여기서 갈라진다.
      expect(detail.options.map((option) => option.oddsBp)).toEqual(
        snapshot.options.map((option) => option.expectedOddsBp),
      );
    },
  );

  // 컨트랙트는 취소·정산 후 패배 선택지도 같은 산정 불가로 답한다.
  it.each(previewVectors.terminalStates.cases)(
    '종결 상태 벡터 "$name" 에서 산정 불가인 선택지는 센티널이다',
    async (terminal) => {
      const { service, findUnique, groupBy, chain } = createService();
      findUnique.mockResolvedValue(rowForSnapshot(terminal.options));
      groupBy.mockResolvedValue([]);
      for (const option of terminal.options) {
        if (option.available) continue;
        chain.seed(option.optionIndex, UNAVAILABLE);
      }

      const detail = await service.getEvent('12', null);

      const unavailable = terminal.options
        .filter((option) => !option.available)
        .map((option) => option.optionIndex);
      for (const optionIndex of unavailable) {
        expect(detail.options[optionIndex]?.oddsBp).toBe(ODDS_UNAVAILABLE);
      }
    },
  );

  // 산정 불가일 때 컨트랙트는 숫자를 싣지 않기로 했다. 서버가 그 자리를 읽으면 안 된다.
  it('산정 불가면 함께 온 숫자를 쓰지 않고 센티널로 답한다', async () => {
    const detail = await getDetail([10000n, 10000n], {}, (chain) => {
      chain.seed(0, {
        available: false,
        netPool: 19_000n,
        optionPool: 10_000n,
      });
    });

    expect(detail.options[0]?.oddsBp).toBe(ODDS_UNAVAILABLE);
  });

  // 프론트가 이 값으로 "아직 배당 없음" 을 분기한다. 바꾸면 화면이 0배로 읽는다.
  it('아무도 걸지 않은 선택지의 배당률은 센티널 "0" 이다', async () => {
    const detail = await getDetail([10000n, 0n], {}, (chain) => {
      chain.seed(0, { available: true, netPool: 9_500n, optionPool: 10_000n });
    });

    expect(ODDS_UNAVAILABLE).toBe('0');
    expect(detail.options[0]?.oddsBp).toBe('9500');
    expect(detail.options[1]?.oddsBp).toBe(ODDS_UNAVAILABLE);
  });

  it('모든 선택지를 같은 블록에서 한 번의 조회로 읽는다', async () => {
    const { service, findUnique, groupBy, chain } = createService();
    findUnique.mockResolvedValue(eventRow());
    groupBy.mockResolvedValue([]);

    const detail = await service.getEvent('12', null);

    expect(detail.oddsBlockNumber).toBe(ODDS_BLOCK.toString());
    expect(chain.blockNumberCallCount).toBe(1);
    // 상세도 목록과 같은 `fetchOdds` 를 탄다 — 선택지 둘이 한 번의 `eth_call` 이다.
    expect(chain.previewManyCalls).toEqual([
      {
        marketAddress: 'mock-market',
        queries: [
          { eventId: CHAIN_EVENT_ID, optionIndex: 0 },
          { eventId: CHAIN_EVENT_ID, optionIndex: 1 },
        ],
        blockTag: ODDS_BLOCK,
      },
    ]);
  });

  // 값을 붙잡아 두면 체결이 반영되지 않는다. 서버에 캐시가 없다는 것을 고정한다.
  it('반환값이 바뀌면 다시 조회했을 때 배당률도 바뀐다', async () => {
    const before = await getDetail([1000n, 1000n], {}, (chain) => {
      chain.seed(0, { available: true, netPool: 1_900n, optionPool: 1_000n });
    });
    const after = await getDetail([3000n, 1000n], {}, (chain) => {
      chain.seed(0, { available: true, netPool: 3_800n, optionPool: 3_000n });
    });

    expect(before.options[0]?.oddsBp).toBe('19000');
    expect(after.options[0]?.oddsBp).toBe('12666');
  });

  // 배당 한 칸을 못 채운 것 때문에 상세 전체를 막지 않는다.
  it('체인 조회가 실패하면 blockNumber 를 비우고 나머지는 그대로 응답한다', async () => {
    const { service, findUnique, groupBy, chain } = createService();
    findUnique.mockResolvedValue(eventRow());
    groupBy.mockResolvedValue([
      { optionIndex: 0, _sum: { amount: 20000n } },
      { optionIndex: 1, _sum: { amount: 10000n } },
    ]);
    chain.failing = true;

    const detail = await service.getEvent('12', null);

    expect(detail.oddsBlockNumber).toBeNull();
    expect(detail.options.map((option) => option.oddsBp)).toEqual([
      ODDS_UNAVAILABLE,
      ODDS_UNAVAILABLE,
    ]);
    expect(detail.totalPool).toBe('30000');
    expect(detail.options[0]?.pool).toBe('20000');
  });

  // 시드 데이터의 `seed-1` 을 BigInt 로 바꾸면 던진다. 물어볼 대상이 아니다.
  it('온체인 번호가 아닌 이벤트는 조회하지 않고 센티널로 답한다', async () => {
    const { service, findUnique, groupBy, chain } = createService();
    findUnique.mockResolvedValue(eventRow({ chainEventId: 'seed-1' }));
    groupBy.mockResolvedValue([]);

    const detail = await service.getEvent('12', null);

    expect(chain.previewManyCalls).toEqual([]);
    // 조회 실패가 아니므로 블록 번호는 남는다.
    expect(detail.oddsBlockNumber).toBe(ODDS_BLOCK.toString());
    expect(detail.options.map((option) => option.oddsBp)).toEqual([
      ODDS_UNAVAILABLE,
      ODDS_UNAVAILABLE,
    ]);
  });

  it('베팅이 하나도 없으면 풀은 0, 비율은 0, 배당률은 전부 센티널이다', async () => {
    const { service, findUnique, groupBy } = createService();
    findUnique.mockResolvedValue(eventRow());
    groupBy.mockResolvedValue([]);

    const detail = await service.getEvent('12', null);

    expect(detail.totalPool).toBe('0');
    expect(detail.options.map((option) => option.poolShareBp)).toEqual([0, 0]);
    expect(detail.options.map((option) => option.oddsBp)).toEqual([
      ODDS_UNAVAILABLE,
      ODDS_UNAVAILABLE,
    ]);
  });

  // 이 칸 하나가 화면에서 AI 영역 넷을 그릴지 정하는 스위치다 (S15P21A503-492).
  // 값이 없으면 프론트가 할 수 있는 것은 네 API 를 불러 보고 404 를 받는 것뿐이고,
  // 그중 셋은 로그인 API 라 비로그인 방문자에게 401 → dropSession() 이 된다.
  describe('연결된 경기(`game`)', () => {
    it('자동 생성 이벤트에는 경기가 실린다', async () => {
      const detail = await getDetail([0n, 0n], { kboGame: KBO_GAME });

      expect(detail.game).toEqual({
        id: '7',
        gameDate: '2026-09-05',
        startsAt: '2026-09-05T09:30:00.000Z',
        awayTeam: '한화',
        homeTeam: 'LG',
        status: 'SCHEDULED',
      });
    });

    // `@db.Date` 를 그대로 ISO 로 내보내면 시각과 Z 가 붙는다. 화면이 그것을 현지 시각으로
    // 읽으면 **날짜가 하루 밀린다** — KST 는 UTC+9 라 자정이 전날 15시가 된다.
    it('`gameDate` 는 시각 없는 달력 날짜다', async () => {
      const detail = await getDetail([0n, 0n], { kboGame: KBO_GAME });

      expect(detail.game?.gameDate).toBe('2026-09-05');
    });

    // 완료 기준: "수동 생성 이벤트는 null 이다"
    it('관리자가 손으로 만든 이벤트는 `null` 이다', async () => {
      const detail = await getDetail([0n, 0n], { kboGame: null });

      expect(detail.game).toBeNull();
    });

    // 팀명 정규화는 AI 서버 몫이다. 변환 표를 BE 에 두면 팀 추가·개명 때 두 곳이 어긋난다.
    it('팀명을 스크래퍼 값 그대로 내보낸다', async () => {
      const detail = await getDetail([0n, 0n], {
        kboGame: { ...KBO_GAME, awayTeam: '두산', homeTeam: 'SSG' },
      });

      expect(detail.game?.awayTeam).toBe('두산');
      expect(detail.game?.homeTeam).toBe('SSG');
    });

    // 🔴 둘은 **다른 축이다.** 취소된 경기에 아직 OPEN 인 이벤트가 붙어 있는 조합이 실제로
    // 성립하고(S15P21A503-495), 한쪽으로 다른 쪽을 덮으면 그 상태를 화면이 놓친다.
    it('경기 상태가 이벤트 상태를 덮지 않는다', async () => {
      const detail = await getDetail([0n, 0n], {
        status: 'OPEN',
        kboGame: { ...KBO_GAME, status: 'CANCELLED' },
      });

      expect(detail.status).toBe('OPEN');
      expect(detail.game?.status).toBe('CANCELLED');
    });
  });

  // 상세와 목록이 다른 상태를 말하면 목록에서 "참가 가능" 을 보고 들어온 사람이 혼란스럽다.
  it('상태를 목록과 같은 기준으로 판정한다 — 화면 마감이 지난 OPEN 은 CLOSED 다', async () => {
    // 화면 마감 = closesAt − 15초. 그 1초 뒤가 지금이 되도록 마감을 잡는다.
    const closesAt = new Date(
      NOW.getTime() + CLOSE_MARGIN_SECONDS * 1000 - 1000,
    );

    const detail = await getDetail([0n, 0n], { status: 'OPEN', closesAt });

    expect(detail.status).toBe('CLOSED');
    expect(detail.displayClosesAt).toBe(
      new Date(closesAt.getTime() - CLOSE_MARGIN_SECONDS * 1000).toISOString(),
    );
  });

  it('없는 이벤트는 404 NOT_FOUND 다', async () => {
    const { service, findUnique } = createService();
    findUnique.mockResolvedValue(null);

    await expect(service.getEvent('12', null)).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
      status: HttpStatus.NOT_FOUND,
    });
  });

  // 조회에 그대로 넣으면 드라이버가 던져 500 이 된다(-277 과 같은 자리).
  it('BIGINT 범위를 넘는 id 는 조회하지 않고 404 로 답한다', async () => {
    const { service, findUnique } = createService();

    await expect(
      service.getEvent((MAX_BIGINT + 1n).toString(), null),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('선택지를 번호 오름차순으로 요청한다', async () => {
    const { service, findUnique } = createService();
    findUnique.mockResolvedValue(eventRow());

    await service.getEvent('12', null);

    const [args] = findUnique.mock.calls[0] as [
      { select: { options: { orderBy: unknown } } },
    ];
    expect(args.select.options.orderBy).toEqual({ optionIndex: 'asc' });
  });

  /**
   * 내 베팅과 예상 수령액 (S15P21A503-570).
   *
   * ## 여기서 지키려는 것
   *
   * 1. **확정 베팅에 내 금액을 두 번 세지 않는다** — 가장 쉽게 틀리는 자리다. 확정된 돈은
   *    이미 온체인 풀 안에 있어서, `bets/quotes` 의 산식을 그대로 가져다 쓰면 분모와 분자에
   *    같은 금액이 한 번 더 들어간다
   * 2. **접수 구간 값이 확정된 뒤에도 그대로다** — 값이 튀면 사용자는 서버가 말을 바꿨다고
   *    읽는다. 두 산식이 같은 판을 다른 시점에서 말한다는 것이 이 티켓의 전제다
   * 3. **낼 수 없으면 비운다** — 없는 숫자를 지어내느니 `null` 이다. 그때도 `amount` 는
   *    DB 값이라 남는다
   *
   * 전역 가드가 실제로 토큰을 읽는지는 목 밖이라 `be/test/betting-event-detail.e2e-spec.ts`
   * 가 본다.
   */
  describe('내 베팅', () => {
    const BETTOR: AuthenticatedUser = {
      userId: '42',
      nickname: '조회자',
      walletAddress: '0x00000000000000000000000000000000000000aa',
      role: 'USER',
      tokenVersion: 0,
    };

    /** 스냅샷 A — 전체 30000, 선택지0 에 20000. 벡터와 같은 판이다. */
    const SNAPSHOT_A: PreviewOdds = {
      available: true,
      netPool: 28_500n,
      optionPool: 20_000n,
    };

    /** 스냅샷 A 에 5000 이 선택지0 으로 확정된 뒤의 판. */
    const SNAPSHOT_A_PLUS_5000: PreviewOdds = {
      available: true,
      netPool: 33_250n,
      optionPool: 25_000n,
    };

    /**
     * 조회자가 베팅 한 건을 가진 채로 상세를 조회한다.
     *
     * @param bet 내 베팅. `null` 이면 안 건 것이다
     * @param pools 선택지 0·1 의 DB 확정 합
     * @param seed 체인에 심을 값
     * @param overrides 이벤트 행 덮어쓰기 (상태 분기용)
     */
    async function detailFor(
      bet: { optionIndex: number; amount: bigint; status: string } | null,
      pools: [bigint, bigint],
      seed: (chain: FakeChain) => void = () => undefined,
      overrides: Partial<EventRow> = {},
    ): Promise<BettingEventDetailDto> {
      const { service, findUnique, groupBy, betFindFirst, chain } =
        createService();
      findUnique.mockResolvedValue(eventRow(overrides));
      groupBy.mockResolvedValue([
        { optionIndex: 0, _sum: { amount: pools[0] } },
        { optionIndex: 1, _sum: { amount: pools[1] } },
      ]);
      betFindFirst.mockResolvedValue(bet);
      seed(chain);
      return service.getEvent('12', BETTOR);
    }

    // "안 걸었다" 와 "비로그인" 은 응답에서 같은 null 이지만, 서버가 하는 일은 다르다.
    it('비로그인이면 null 이고 베팅을 아예 묻지 않는다', async () => {
      const { service, findUnique, groupBy, betFindFirst } = createService();
      findUnique.mockResolvedValue(eventRow());
      groupBy.mockResolvedValue([]);

      const detail = await service.getEvent('12', null);

      expect(detail.myBet).toBeNull();
      expect(betFindFirst).not.toHaveBeenCalled();
    });

    it('로그인했지만 안 건 경기면 null 이다', async () => {
      const detail = await detailFor(null, [20_000n, 10_000n], (chain) => {
        chain.seed(0, SNAPSHOT_A);
      });

      expect(detail.myBet).toBeNull();
    });

    // 접수와 확정만 센다. 거절은 제자리에서 재활용되므로(-315) 다시 걸 수 있는 상태다.
    it('접수·확정만 내 베팅으로 센다', async () => {
      const { service, findUnique, groupBy, betFindFirst } = createService();
      findUnique.mockResolvedValue(eventRow());
      groupBy.mockResolvedValue([]);

      await service.getEvent('12', BETTOR);

      const [args] = betFindFirst.mock.calls[0] as [
        { where: { userId: bigint; eventId: bigint; status: unknown } },
      ];
      expect(args.where).toMatchObject({
        userId: 42n,
        eventId: 12n,
        status: { in: ['QUEUED', 'CONFIRMED'] },
      });
    });

    /**
     * 🔴 **이 티켓의 핵심 단언이다.**
     *
     *     전체 30000 · 선택지0 20000 (내 5000 포함) · 체인 netPool 28500
     *     5000 × 28500 ÷ 20000 = 7125
     *
     * 같은 입력을 `quotePayout` 에 넣으면 6650 이 나온다 — 내 5000 을 두 풀에 한 번 더
     * 더한 값이다. 그 숫자가 나오면 이중 계산이라는 뜻이므로 함께 단언한다.
     */
    it('확정 베팅은 내 금액을 더하지 않는다', async () => {
      const detail = await detailFor(
        { optionIndex: 0, amount: 5_000n, status: 'CONFIRMED' },
        [20_000n, 10_000n],
        (chain) => {
          chain.seed(0, SNAPSHOT_A);
        },
      );

      expect(detail.myBet).toEqual({
        optionIndex: 0,
        amount: '5000',
        estimatedPayout: '7125',
      });
      // 이중 계산의 값. 나오면 안 된다.
      expect(detail.myBet?.estimatedPayout).not.toBe('6650');
    });

    it('접수 베팅은 내 금액을 더한 가정으로 낸다', async () => {
      const detail = await detailFor(
        { optionIndex: 0, amount: 5_000n, status: 'QUEUED' },
        [20_000n, 10_000n],
        (chain) => {
          chain.seed(0, SNAPSHOT_A);
        },
      );

      expect(detail.myBet?.estimatedPayout).toBe('6650');
    });

    /**
     * 접수 때 가정한 판이 그대로 확정되면 **같은 값이 나와야 한다.** 어긋나면 사용자는
     * 체결되는 순간 금액이 바뀌는 것을 본다.
     *
     *     접수: 5000 × (30000+5000 − rake) ÷ (20000+5000) = 6650
     *     확정: 5000 ×  33250              ÷  25000       = 6650
     */
    it('접수 때 낸 값과 확정된 뒤의 값이 같다', async () => {
      const queued = await detailFor(
        { optionIndex: 0, amount: 5_000n, status: 'QUEUED' },
        [20_000n, 10_000n],
        (chain) => {
          chain.seed(0, SNAPSHOT_A);
        },
      );

      const confirmed = await detailFor(
        { optionIndex: 0, amount: 5_000n, status: 'CONFIRMED' },
        [25_000n, 10_000n],
        (chain) => {
          chain.seed(0, SNAPSHOT_A_PLUS_5000);
        },
      );

      expect(confirmed.myBet?.estimatedPayout).toBe(
        queued.myBet?.estimatedPayout,
      );
    });

    // `bets/quotes` 는 OPEN 이 아니면 409 로 거절한다. 이 칸은 그 자리를 메우는 것이라
    // 마감된 뒤에도 답해야 한다 — 결과를 기다리는 구간이 바로 궁금한 구간이다.
    it('마감된(CLOSED) 이벤트에서도 값이 나온다', async () => {
      const detail = await detailFor(
        { optionIndex: 0, amount: 5_000n, status: 'CONFIRMED' },
        [20_000n, 10_000n],
        (chain) => {
          chain.seed(0, SNAPSHOT_A);
        },
        { closesAt: new Date('2026-09-04T00:00:00.000Z') },
      );

      expect(detail.status).toBe('CLOSED');
      expect(detail.myBet?.estimatedPayout).toBe('7125');
    });

    // 배당 한 칸 때문에 상세 전체를 막지 않는 정책(-181)이 이 칸에도 그대로 적용된다.
    it('체인 조회가 실패해도 금액은 남고 예상 수령액만 null 이다', async () => {
      const detail = await detailFor(
        { optionIndex: 0, amount: 5_000n, status: 'CONFIRMED' },
        [20_000n, 10_000n],
        (chain) => {
          chain.failing = true;
        },
      );

      expect(detail.oddsBlockNumber).toBeNull();
      expect(detail.myBet).toEqual({
        optionIndex: 0,
        amount: '5000',
        estimatedPayout: null,
      });
    });

    // 체인이 그 선택지를 모른다는데 DB 에는 내 확정 베팅이 있다 — 성립할 수 없는 조합이고
    // 로컬 `CHAIN_ADAPTER=mock` 이 여기 걸린다. 없는 풀로 나누면 터무니없이 후해진다.
    it('체인이 모르는 확정 베팅이면 값을 내지 않는다', async () => {
      const detail = await detailFor(
        { optionIndex: 0, amount: 5_000n, status: 'CONFIRMED' },
        [20_000n, 10_000n],
      );

      expect(detail.myBet?.estimatedPayout).toBeNull();
    });

    // 환불은 원금이지 배당이 아니다. 컨트랙트도 취소된 이벤트의 산정을 거부한다.
    it('취소된 이벤트에서는 값을 내지 않는다', async () => {
      const detail = await detailFor(
        { optionIndex: 0, amount: 5_000n, status: 'CONFIRMED' },
        [20_000n, 10_000n],
        () => undefined,
        { status: 'CANCELLED' },
      );

      expect(detail.status).toBe('CANCELLED');
      expect(detail.myBet?.estimatedPayout).toBeNull();
    });

    // 정산·취소된 이벤트의 접수 베팅은 체인에 오르지 못한다. "확정된다면" 이라는 가정
    // 자체가 성립하지 않으므로 숫자를 내지 않는다.
    it('정산된 이벤트의 접수 베팅은 값을 내지 않는다', async () => {
      const detail = await detailFor(
        { optionIndex: 0, amount: 5_000n, status: 'QUEUED' },
        [20_000n, 10_000n],
        (chain) => {
          chain.seed(0, SNAPSHOT_A);
        },
        { status: 'SETTLED' },
      );

      expect(detail.myBet?.estimatedPayout).toBeNull();
    });

    // 체인 왕복을 늘리지 않는 것이 설계의 절반이다 — 선택지별 배당을 읽으면서 이미 받은
    // 값을 다시 쓴다. 늘어나면 상세 한 번에 RPC 가 선택지 수 + 1 이 된다.
    it('예상 수령액 때문에 체인을 더 부르지 않는다', async () => {
      const { service, findUnique, groupBy, betFindFirst, chain } =
        createService();
      findUnique.mockResolvedValue(eventRow());
      groupBy.mockResolvedValue([]);
      betFindFirst.mockResolvedValue({
        optionIndex: 0,
        amount: 5_000n,
        status: 'CONFIRMED',
      });
      chain.seed(0, SNAPSHOT_A);

      await service.getEvent('12', BETTOR);

      // 선택지 2개 = 2쌍. 내 선택지를 위한 추가 조회가 없다.
      expect(chain.queriedPairs).toHaveLength(2);
      expect(chain.blockNumberCallCount).toBe(1);
    });
  });

  /**
   * 승리 선택지 번호 (S15P21A503-823).
   *
   * 목록의 같은 이름 describe 와 **짝이다.** 두 응답이 같은 칸을 같은 규칙으로 실어야
   * 같은 경기를 카드에서 볼 때와 상세에서 볼 때 결과가 달라지지 않는다.
   */
  describe('승리 선택지 번호', () => {
    it('정산 전이면 null 이다', async () => {
      const detail = await getDetail([0n, 0n], { status: 'OPEN' });

      expect(detail.winningOptionIndex).toBeNull();
    });

    it('정산됐으면 저장된 번호를 그대로 싣는다', async () => {
      const detail = await getDetail([0n, 0n], {
        status: 'SETTLED',
        winningOptionIndex: 1,
      });

      expect(detail.winningOptionIndex).toBe(1);
    });

    // 🔴 목록 쪽과 같은 회귀 테스트다. 번역을 끼워 넣으면 정산된 무승부 경기가
    // 정산 전(`null`)과 구분되지 않는다.
    it('무승부는 예약 번호 그대로 나간다 — null 로 번역하지 않는다', async () => {
      const detail = await getDetail([0n, 0n], {
        status: 'SETTLED',
        winningOptionIndex: NO_WINNER_OPTION_INDEX,
      });

      expect(detail.winningOptionIndex).toBe(NO_WINNER_OPTION_INDEX);
    });

    it('컬럼을 select 에 넣어 조회한다', async () => {
      const { service, findUnique } = createService();
      findUnique.mockResolvedValue(eventRow());

      await service.getEvent('12', null);

      const [args] = findUnique.mock.calls[0] as [
        { select: Record<string, unknown> },
      ];
      expect(args.select.winningOptionIndex).toBe(true);
    });
  });
});

/**
 * 관리자 결과 확정·취소 (S15P21A503-191).
 *
 * 여기서 보려는 것은 셋이다.
 *
 * 1. **DB 의 `id` 가 온체인 ID 로 바뀌어 나가는가** — 화면은 `betting_events.id` 를 알고
 *    컨트랙트는 `chainEventId` 를 안다. 이 변환을 빼먹으면 **엉뚱한 경기가 정산된다**
 * 2. **DB 를 쓰지 않는가** — 티켓 완료 기준 그 자체다. 상태 전이는 인덱서만 한다
 * 3. **사전 검사가 체인에 보내기 전에 막는가** — 막지 못하면 가스를 태우고 오류가
 *    `EVENT_CHAIN_REJECTED` 로 뭉뚱그려진다
 */
describe('BettingEventsService 확정·취소', () => {
  /** 고정 현재 시각. 마감 전/후를 이 값 기준으로 만든다. */
  const NOW = new Date('2026-09-07T00:00:00.000Z');

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /**
   * 기본은 "마감도 경기 시작도 지난 OPEN 이벤트, 선택지 2개, 온체인 번호 42".
   *
   * `startsAt` 이 `closesAt` 보다 뒤인 것이 실제 순서다 (`closesAt = startsAt - 30분`).
   * 확정 가드가 둘 다 보므로(S15P21A503-781) 기본 픽스처는 **둘 다 지난** 상태여야 한다.
   */
  function finalizableRow(
    overrides: Partial<{
      chainEventId: string;
      status: string;
      startsAt: Date;
      closesAt: Date;
      options: { optionIndex: number }[];
    }> = {},
  ) {
    return {
      chainEventId: '42',
      status: 'OPEN',
      startsAt: new Date(NOW.getTime() - 30_000),
      closesAt: new Date(NOW.getTime() - 60_000),
      options: [{ optionIndex: 0 }, { optionIndex: 1 }],
      ...overrides,
    };
  }

  describe('settleEvent', () => {
    it('DB 의 id 가 아니라 온체인 ID 로 전송한다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(finalizableRow());

      await service.settleEvent('5', 1);

      expect(adminTx.settleCalls).toEqual([{ eventId: 42n, winningOption: 1 }]);
    });

    // 티켓 완료 기준: "DB 상태 전이는 인덱서 로그 확인 후에만 일어난다".
    it('이벤트 행을 쓰지 않는다', async () => {
      const { service, findUnique, eventUpdate } = createService();
      findUnique.mockResolvedValue(finalizableRow());

      await service.settleEvent('5', 0);

      expect(eventUpdate).not.toHaveBeenCalled();
    });

    it('접수증의 nonce 는 문자열이다', async () => {
      const { service, findUnique } = createService();
      findUnique.mockResolvedValue(finalizableRow());

      const receipt = await service.settleEvent('5', 0);

      expect(receipt).toEqual({
        chainId: 31337,
        txHash: `0x${'a'.repeat(64)}`,
        nonce: '0',
      });
    });

    it.each(['SETTLED', 'CANCELLED'])(
      '이미 %s 면 409 EVENT_ALREADY_FINALIZED 이고 체인에 보내지 않는다',
      async (status) => {
        const { service, adminTx, findUnique } = createService();
        findUnique.mockResolvedValue(finalizableRow({ status }));

        await expect(service.settleEvent('5', 0)).rejects.toMatchObject({
          code: ERROR_CODES.EVENT_ALREADY_FINALIZED,
          status: HttpStatus.CONFLICT,
        });
        expect(adminTx.settleCalls).toHaveLength(0);
      },
    );

    // 마감 전이면 경기 시작 전이기도 하다. **두 가드 중 이쪽이 먼저**라 답이 갈린다
    // (S15P21A503-781). 픽스처의 두 시각을 실제 순서대로 둬야 그 순서를 시험한다.
    it('온체인 마감 전이면 409 EVENT_NOT_CLOSED 이고 체인에 보내지 않는다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(
        finalizableRow({
          closesAt: new Date(NOW.getTime() + 60_000),
          startsAt: new Date(NOW.getTime() + 1_860_000),
        }),
      );

      await expect(service.settleEvent('5', 0)).rejects.toMatchObject({
        code: ERROR_CODES.EVENT_NOT_CLOSED,
        status: HttpStatus.CONFLICT,
      });
      expect(adminTx.settleCalls).toHaveLength(0);
    });

    // 목록·상세는 이 구간을 이미 `CLOSED` 로 보여준다. 그래도 컨트랙트는 아직 안 받는다 —
    // 화면 마감으로 판정하면 여기를 통과시키고 체인이 되돌리는 구간이 생긴다.
    it('화면 마감은 지났지만 온체인 마감 전이면 여전히 409 다', async () => {
      const { service, findUnique } = createService();
      findUnique.mockResolvedValue(
        // 여유 구간(15초)보다 가까운 미래 = 화면상 CLOSED, 온체인은 아직 OPEN
        finalizableRow({
          closesAt: new Date(NOW.getTime() + 10_000),
          startsAt: new Date(NOW.getTime() + 1_810_000),
        }),
      );

      await expect(service.settleEvent('5', 0)).rejects.toMatchObject({
        code: ERROR_CODES.EVENT_NOT_CLOSED,
      });
    });

    // 🔴 이 티켓의 회귀 테스트다 (S15P21A503-781). `closesAt = startsAt − 30분` 이라 마감만
    // 보면 **결과가 나오기 30분 전부터** 승리 선택지를 박을 수 있었다. 온체인 확정은
    // 되돌릴 수 없고 컨트랙트에는 `startsAt` 이 없어, 이 가드가 유일한 방어선이다.
    it('마감은 지났지만 경기 시작 전이면 409 EVENT_NOT_STARTED 이고 체인에 보내지 않는다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(
        finalizableRow({ startsAt: new Date(NOW.getTime() + 1_800_000) }),
      );

      await expect(service.settleEvent('5', 0)).rejects.toMatchObject({
        code: ERROR_CODES.EVENT_NOT_STARTED,
        status: HttpStatus.CONFLICT,
      });
      expect(adminTx.settleCalls).toHaveLength(0);
    });

    it('경기가 시작한 뒤에는 그대로 전송한다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(
        finalizableRow({ startsAt: new Date(NOW.getTime() - 1_000) }),
      );

      await service.settleEvent('5', 0);

      expect(adminTx.settleCalls).toHaveLength(1);
    });

    it('선언되지 않은 선택지 번호는 422 EVENT_INVALID_OPTION 이다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(finalizableRow());

      await expect(service.settleEvent('5', 2)).rejects.toMatchObject({
        code: ERROR_CODES.EVENT_INVALID_OPTION,
        status: HttpStatus.UNPROCESSABLE_ENTITY,
      });
      expect(adminTx.settleCalls).toHaveLength(0);
    });

    it('없는 이벤트는 404 NOT_FOUND 다', async () => {
      const { service, findUnique } = createService();
      findUnique.mockResolvedValue(null);

      await expect(service.settleEvent('5', 0)).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
        status: HttpStatus.NOT_FOUND,
      });
    });

    it('BIGINT 범위를 넘는 id 는 조회하지 않고 404 로 답한다', async () => {
      const { service, findUnique } = createService();

      await expect(
        service.settleEvent((MAX_BIGINT + 1n).toString(), 0),
      ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
      expect(findUnique).not.toHaveBeenCalled();
    });

    // 409 다 — 값 검사(EVENT_INVALID_OPTION)를 먼저 하므로 여기까지 오는 되돌림은
    // 리소스 상태뿐이고, 관리자가 할 일은 목록 새로고침이다 (S15P21A503-196 에서 422 → 409).
    // 생성 경로는 여전히 422 다: 그쪽 되돌림은 우리가 못 걸러낸 입력 오류다.
    it('체인이 되돌리면 409 EVENT_CHAIN_REJECTED 다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(finalizableRow());
      adminTx.failNext('REVERTED');

      await expect(service.settleEvent('5', 0)).rejects.toMatchObject({
        code: ERROR_CODES.EVENT_CHAIN_REJECTED,
        status: HttpStatus.CONFLICT,
      });
    });

    it('체인에 닿지 못하면 502 CHAIN_SEND_FAILED 다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(finalizableRow());
      adminTx.failNext('CHAIN_UNREACHABLE');

      await expect(service.settleEvent('5', 0)).rejects.toMatchObject({
        code: ERROR_CODES.CHAIN_SEND_FAILED,
        status: HttpStatus.BAD_GATEWAY,
      });
    });

    // 실제로 500 이 났던 자리다 (수동 확인). 시드가 `seed-1` 을 직접 넣는데
    // `BigInt('seed-1')` 이 던진다. 검사가 없으면 스택이 그대로 500 으로 나간다.
    it('chainEventId 가 십진수가 아니면 409 EVENT_NOT_ON_CHAIN 이고 체인에 보내지 않는다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(finalizableRow({ chainEventId: 'seed-1' }));

      await expect(service.settleEvent('5', 0)).rejects.toMatchObject({
        code: ERROR_CODES.EVENT_NOT_ON_CHAIN,
        status: HttpStatus.CONFLICT,
      });
      expect(adminTx.settleCalls).toHaveLength(0);
    });

    // 정산에는 지울 대기 줄이 없다. 생성 경로의 정리 로직이 딸려 오면 남의 줄을 지운다.
    it('전송이 실패해도 대기 줄을 지우지 않는다', async () => {
      const { service, adminTx, findUnique, deletePending } = createService();
      findUnique.mockResolvedValue(finalizableRow());
      adminTx.failNext('REVERTED');

      await expect(service.settleEvent('5', 0)).rejects.toBeDefined();
      expect(deletePending).not.toHaveBeenCalled();
    });
  });

  describe('cancelEvent', () => {
    it('온체인 ID 로 전송한다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(finalizableRow());

      await service.cancelEvent('5');

      expect(adminTx.cancelCalls).toEqual([{ eventId: 42n }]);
    });

    // 경기 연기·우천 취소는 마감 전에 결정된다. 컨트랙트의 `cancel` 도 마감을 보지 않는다.
    it('온체인 마감 전이어도 취소된다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(
        finalizableRow({
          closesAt: new Date(NOW.getTime() + 3_600_000),
          startsAt: new Date(NOW.getTime() + 5_400_000),
        }),
      );

      await service.cancelEvent('5');

      expect(adminTx.cancelCalls).toEqual([{ eventId: 42n }]);
    });

    // 확정을 막는 구간(S15P21A503-781)에서도 취소는 열려 있어야 한다. 우천 취소·연기는
    // 바로 이 구간에 결정되는 일이라, 같이 막으면 그 상황에서 할 수 있는 일이 없어진다.
    it('마감은 지났지만 경기 시작 전이어도 취소된다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(
        finalizableRow({ startsAt: new Date(NOW.getTime() + 1_800_000) }),
      );

      await service.cancelEvent('5');

      expect(adminTx.cancelCalls).toEqual([{ eventId: 42n }]);
    });

    it('이벤트 행을 쓰지 않는다', async () => {
      const { service, findUnique, eventUpdate } = createService();
      findUnique.mockResolvedValue(finalizableRow());

      await service.cancelEvent('5');

      expect(eventUpdate).not.toHaveBeenCalled();
    });

    it.each(['SETTLED', 'CANCELLED'])(
      '이미 %s 면 409 EVENT_ALREADY_FINALIZED 이고 체인에 보내지 않는다',
      async (status) => {
        const { service, adminTx, findUnique } = createService();
        findUnique.mockResolvedValue(finalizableRow({ status }));

        await expect(service.cancelEvent('5')).rejects.toMatchObject({
          code: ERROR_CODES.EVENT_ALREADY_FINALIZED,
          status: HttpStatus.CONFLICT,
        });
        expect(adminTx.cancelCalls).toHaveLength(0);
      },
    );

    it('없는 이벤트는 404 NOT_FOUND 다', async () => {
      const { service, findUnique } = createService();
      findUnique.mockResolvedValue(null);

      await expect(service.cancelEvent('5')).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
      });
    });

    it('chainEventId 가 십진수가 아니면 409 EVENT_NOT_ON_CHAIN 이다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(finalizableRow({ chainEventId: 'seed-1' }));

      await expect(service.cancelEvent('5')).rejects.toMatchObject({
        code: ERROR_CODES.EVENT_NOT_ON_CHAIN,
        status: HttpStatus.CONFLICT,
      });
      expect(adminTx.cancelCalls).toHaveLength(0);
    });

    it('체인에 닿지 못하면 502 CHAIN_SEND_FAILED 다', async () => {
      const { service, adminTx, findUnique } = createService();
      findUnique.mockResolvedValue(finalizableRow());
      adminTx.failNext('CHAIN_UNREACHABLE');

      await expect(service.cancelEvent('5')).rejects.toMatchObject({
        code: ERROR_CODES.CHAIN_SEND_FAILED,
        status: HttpStatus.BAD_GATEWAY,
      });
    });
  });
});

/**
 * 확정·취소 요청 기록 (S15P21A503-325).
 *
 * 보려는 것은 **언제 무엇을 쓰는가**다 — 전송보다 뒤인지, 실패하면 안 쓰는지, 두 번째
 * 요청이 첫 행을 덮지 않는지. 실제 UNIQUE 제약과 목록 노출은
 * `be/test/admin-settle-cancel.e2e-spec.ts` 와 `be/test/admin-betting-events-list.e2e-spec.ts`
 * 가 본다.
 */
describe('BettingEventsService 확정·취소 요청 기록', () => {
  const NOW = new Date('2026-09-07T00:00:00.000Z');

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function finalizableRow(overrides: Partial<{ status: string }> = {}) {
    return {
      chainEventId: '42',
      status: 'OPEN',
      startsAt: new Date(NOW.getTime() - 30_000),
      closesAt: new Date(NOW.getTime() - 60_000),
      options: [{ optionIndex: 0 }, { optionIndex: 1 }],
      ...overrides,
    };
  }

  it('확정 요청을 전송한 트랜잭션 정보와 함께 남긴다', async () => {
    const { service, findUnique, finalizationCreate } = createService();
    findUnique.mockResolvedValue(finalizableRow());

    await service.settleEvent('5', 1);

    expect(finalizationCreate).toHaveBeenCalledWith({
      data: {
        chainEventId: '42',
        kind: 'SETTLE',
        winningOptionIndex: 1,
        chainId: 31337,
        txHash: `0x${'a'.repeat(64)}`,
        nonce: 0,
      },
    });
  });

  it('취소 요청은 winningOptionIndex 가 null 이다', async () => {
    const { service, findUnique, finalizationCreate } = createService();
    findUnique.mockResolvedValue(finalizableRow());

    await service.cancelEvent('5');

    expect(finalizationCreate).toHaveBeenCalledWith({
      data: {
        chainEventId: '42',
        kind: 'CANCEL',
        winningOptionIndex: null,
        chainId: 31337,
        txHash: `0x${'a'.repeat(64)}`,
        nonce: 0,
      },
    });
  });

  // 순서가 반대면 보내지도 않은 요청이 기록에 남는다.
  it('전송이 실패하면 아무것도 쓰지 않는다', async () => {
    const { service, adminTx, findUnique, finalizationCreate } =
      createService();
    findUnique.mockResolvedValue(finalizableRow());
    adminTx.failNext('CHAIN_UNREACHABLE');

    await expect(service.settleEvent('5', 0)).rejects.toBeInstanceOf(
      AppException,
    );
    expect(finalizationCreate).not.toHaveBeenCalled();
  });

  // 전송은 이미 끝났다. 여기서 502 를 돌려주면 관리자가 "안 갔구나" 로 읽고 다시 누른다 —
  // 막으려던 일이 그대로 일어난다.
  it('기록에 실패해도 접수증은 정상으로 나간다', async () => {
    const { service, findUnique, finalizationCreate } = createService();
    findUnique.mockResolvedValue(finalizableRow());
    finalizationCreate.mockRejectedValue(new Error('DB 끊김'));

    const receipt = await service.settleEvent('5', 0);

    expect(receipt).toEqual({
      chainId: 31337,
      txHash: `0x${'a'.repeat(64)}`,
      nonce: '0',
    });
  });

  // 관리자 지갑은 논스를 순차 배정하므로 결과를 정하는 것은 언제나 첫 트랜잭션이다.
  // 마지막 해시로 덮으면 체인에 물어볼 대상을 틀리게 알려주게 된다.
  it('두 번째 요청의 UNIQUE 위반은 정상 경로다 — 덮지 않고 접수증만 돌려준다', async () => {
    const { service, findUnique, finalizationCreate } = createService();
    findUnique.mockResolvedValue(finalizableRow());
    finalizationCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('중복', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    const receipt = await service.settleEvent('5', 0);

    expect(receipt.txHash).toBe(`0x${'a'.repeat(64)}`);
  });
});

/**
 * 관리자 목록의 확정·취소 요청 노출 (S15P21A503-325).
 */
describe('BettingEventsService.listEventsForAdmin', () => {
  const NOW = new Date('2026-09-07T00:00:00.000Z');
  const REQUESTED_AT = new Date('2026-09-07T00:00:00.000Z');

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /** 목록 한 행. 기본은 마감이 지난 OPEN(= 화면상 CLOSED). */
  function listRow(
    overrides: Partial<{ status: string; startsAt: Date; closesAt: Date }> = {},
  ) {
    return {
      id: 5n,
      chainEventId: '42',
      title: TITLE,
      description: null,
      category: 'KBO',
      status: 'OPEN',
      // 마감도 경기 시작도 지난 상태가 기본이다 — 확정 가드가 둘 다 본다
      // (S15P21A503-781). `settleable` 이 그 가드와 같은 조건을 쓴다.
      startsAt: new Date(NOW.getTime() - 30_000),
      closesAt: new Date(NOW.getTime() - 60_000),
      minBet: 1000n,
      maxBet: 100000n,
      createdAt: NOW,
      options: [{ optionIndex: 0, label: LABELS[0] }],
      // 목록 select 가 상세와 같은 칸을 고른다 (S15P21A503-553). 관리자 목록도 같은
      // 조회를 공유하므로 이 픽스처에도 있어야 실제 행과 모양이 같다.
      kboGame: null,
      ...overrides,
    };
  }

  /** 저장된 요청 한 줄. */
  const storedRequest = {
    chainEventId: '42',
    kind: 'SETTLE',
    winningOptionIndex: 1,
    chainId: 31337,
    txHash: `0x${'a'.repeat(64)}`,
    nonce: 7,
    requestedAt: REQUESTED_AT,
  };

  it('반영 전이면 요청을 실어 내려준다', async () => {
    const { service, findMany, count, finalizationFindMany } = createService();
    findMany.mockResolvedValue([listRow()]);
    count.mockResolvedValue(1);
    finalizationFindMany.mockResolvedValue([storedRequest]);

    const page = await service.listEventsForAdmin(ADMIN_VIEWER, {});

    expect(page.items[0]?.pendingFinalization).toEqual({
      kind: 'SETTLE',
      winningOptionIndex: 1,
      chainId: 31337,
      txHash: `0x${'a'.repeat(64)}`,
      nonce: '7',
      requestedAt: REQUESTED_AT.toISOString(),
    });
  });

  // 완료 기준: "인덱서가 반영하면 그 표시가 사라진다". 행을 지워서가 아니라 판정으로 한다.
  it.each(['SETTLED', 'CANCELLED'])(
    '저장 상태가 %s 면 행이 남아 있어도 null 이다',
    async (status) => {
      const { service, findMany, count, finalizationFindMany } =
        createService();
      findMany.mockResolvedValue([listRow({ status })]);
      count.mockResolvedValue(1);
      finalizationFindMany.mockResolvedValue([storedRequest]);

      const page = await service.listEventsForAdmin(ADMIN_VIEWER, {});

      expect(page.items[0]?.pendingFinalization).toBeNull();
    },
  );

  it('요청이 없으면 null 이다 — 필드를 생략하지 않는다', async () => {
    const { service, findMany, count } = createService();
    findMany.mockResolvedValue([listRow()]);
    count.mockResolvedValue(1);

    const page = await service.listEventsForAdmin(ADMIN_VIEWER, {});

    expect(page.items[0]).toHaveProperty('pendingFinalization', null);
  });

  // FK 가 아니라 chainEventId 결합이라는 것 — replay 가 betting_events 행을 지우므로
  // FK 를 걸 수 없다 (S15P21A503-263).
  it('이번 페이지의 chainEventId 로만 요청을 읽는다', async () => {
    const { service, findMany, count, finalizationFindMany } = createService();
    findMany.mockResolvedValue([listRow(), listRow({ status: 'OPEN' })]);
    count.mockResolvedValue(2);

    await service.listEventsForAdmin(ADMIN_VIEWER, {});

    expect(finalizationFindMany).toHaveBeenCalledWith({
      where: { chainEventId: { in: ['42', '42'] } },
    });
  });

  it('행이 없으면 요청 조회를 아예 하지 않는다', async () => {
    const { service, findMany, count, finalizationFindMany } = createService();
    findMany.mockResolvedValue([]);
    count.mockResolvedValue(0);

    await service.listEventsForAdmin(ADMIN_VIEWER, {});

    expect(finalizationFindMany).not.toHaveBeenCalled();
  });

  // 공개 목록에 관리자 운영 의도가 실리면 안 된다 — 취소는 마감 전에도 가능하다.
  it('공개 목록에는 그 칸이 없다', async () => {
    const { service, findMany, count, finalizationFindMany } = createService();
    findMany.mockResolvedValue([listRow()]);
    count.mockResolvedValue(1);
    finalizationFindMany.mockResolvedValue([storedRequest]);

    const page = await service.listEvents(null, {});

    expect(page.items[0]).not.toHaveProperty('pendingFinalization');
    expect(finalizationFindMany).not.toHaveBeenCalled();
  });

  // 「결과 확정」 버튼이 이 칸으로 열린다. `status` 로는 답이 안 나오는 구간이 있다
  // (릴레이어가 화면 마감에 저장값을 먼저 CLOSED 로 바꾼다) — S15P21A503-806.
  describe('결산 가능 판정 (settleable)', () => {
    // 🔴 이 티켓의 회귀 테스트다. 저장값은 이미 CLOSED 인데 온체인 마감은 아직인 구간 —
    // 예전에는 버튼이 떠 있고 누르면 409 EVENT_NOT_CLOSED 였다.
    it('릴레이어가 미리 닫은 여유 구간은 CLOSED 이면서 settleable 이 false 다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([
        listRow({
          status: 'CLOSED',
          closesAt: new Date(NOW.getTime() + 15_000),
        }),
      ]);
      count.mockResolvedValue(1);

      const page = await service.listEventsForAdmin(ADMIN_VIEWER, {});

      expect(page.items[0]?.status).toBe('CLOSED');
      expect(page.items[0]?.settleable).toBe(false);
    });

    it('온체인 마감이 지났으면 저장값이 OPEN 이어도 true 다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([listRow()]); // 기본 픽스처가 마감 지난 OPEN 이다
      count.mockResolvedValue(1);

      const page = await service.listEventsForAdmin(ADMIN_VIEWER, {});

      expect(page.items[0]?.settleable).toBe(true);
    });

    // 🔴 781 회귀. 마감이 지나도 경기 시작 전이면 버튼이 뜨면 안 된다 — 뜨는 순간 누르면
    // 409 EVENT_NOT_STARTED 인 30분짜리 구간이 생긴다.
    it('마감은 지났지만 경기 시작 전이면 false 다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([
        listRow({ startsAt: new Date(NOW.getTime() + 1_800_000) }),
      ]);
      count.mockResolvedValue(1);

      const page = await service.listEventsForAdmin(ADMIN_VIEWER, {});

      expect(page.items[0]?.status).toBe('CLOSED');
      expect(page.items[0]?.settleable).toBe(false);
    });

    it('온체인 마감이 지난 CLOSED 도 true 다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([listRow({ status: 'CLOSED' })]);
      count.mockResolvedValue(1);

      const page = await service.listEventsForAdmin(ADMIN_VIEWER, {});

      expect(page.items[0]?.settleable).toBe(true);
    });

    it.each(['SETTLED', 'CANCELLED'])(
      '%s 는 마감이 지났어도 false 다',
      async (status) => {
        const { service, findMany, count } = createService();
        findMany.mockResolvedValue([listRow({ status })]);
        count.mockResolvedValue(1);

        const page = await service.listEventsForAdmin(ADMIN_VIEWER, {});

        expect(page.items[0]?.settleable).toBe(false);
      },
    );

    // 공개 목록이 여는 다음 동작은 베팅이지 확정이 아니다. 이 질문을 하지 않는다.
    it('공개 목록에는 그 칸이 없다', async () => {
      const { service, findMany, count } = createService();
      findMany.mockResolvedValue([listRow()]);
      count.mockResolvedValue(1);

      const page = await service.listEvents(null, {});

      expect(page.items[0]).not.toHaveProperty('settleable');
    });
  });
});
