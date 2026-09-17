import { computeMetadataHash } from '@app/shared';
import {
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type CreateEventParams,
  type SentTx,
} from '../../clients/chain/admin-tx.port';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { EventCreationWorker } from './event-creation.worker';
import { PregameCollectWorker } from './pregame-collect.worker';

/**
 * 베팅 이벤트 생성 처리기 (S15P21A503-491).
 *
 * ## 이 스펙이 지키는 것은 **누구를 고르고 무엇을 보내는가**다
 *
 * 완료 기준 넷 중 셋이 여기서 보인다.
 *
 * | 완료 기준 | 어디서 |
 * |---|---|
 * | 취소·마감 지난 경기를 건너뛴다 | **여기** — 후보 조회 조건을 본다 |
 * | 한 경기가 실패해도 나머지는 진행된다 | **여기** — 첫 경기를 실패시키고 둘째를 본다 |
 * | 경기당 이벤트가 하나만 | 조회 조건은 여기, **실제 행 수는** `be/test/event-creation.integration-spec.ts` |
 *
 * 조회 조건을 값으로 직접 비교하는 이유는, 조건 하나가 빠져도 목 DB 는 아무 말 없이 후보를
 * 돌려주기 때문이다. 특히 `pendingMetadata: { none: {} }` 가 빠지면 **5분 뒤 틱이 온체인에
 * 이벤트를 하나 더 만든다** — 되돌릴 수 없는 종류의 버그라 조건 자체를 못 박는다.
 */

/** 판정 기준 시각 */
const NOW = new Date('2026-09-11T03:00:00.000Z');
/** KST 2026-09-11. `@db.Date` 는 UTC 자정으로 저장된다 */
const GAME_DATE = new Date(Date.UTC(2026, 8, 11));
/** KST 18:30 시작 */
const STARTS_AT = new Date('2026-09-11T09:30:00.000Z');

const ADMIN_ID = 42n;

class FakeAdminTx implements AdminTxPort {
  readonly calls: CreateEventParams[] = [];

  private nonce = 0;
  private failOn = new Map<string, AdminTxFailure>();

  /** `metadataHash` 로 지목해 실패시킨다. 경기 순서에 기대지 않기 위해서다. */
  failFor(metadataHash: string, failure: AdminTxFailure): void {
    this.failOn.set(metadataHash, failure);
  }

  createEvent(params: CreateEventParams): Promise<SentTx> {
    const failure = this.failOn.get(params.metadataHash);
    if (failure !== undefined) {
      return Promise.reject(new AdminTxError(failure));
    }

    this.calls.push(params);
    return Promise.resolve({
      chainId: 31337,
      txHash: `0x${'a'.repeat(64)}`,
      nonce: this.nonce++,
    });
  }

  /** 생성 잡은 아래 넷을 부르지 않는다. 불리면 그 자체가 버그라 던진다. */
  settle(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  cancel(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  signMint(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  broadcast(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  getMintReceipt(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }
}

function game(
  id: bigint,
  awayTeam: string,
  homeTeam: string,
  hasPreInfo = true,
) {
  return {
    id,
    gameDate: GAME_DATE,
    startsAt: STARTS_AT,
    awayTeam,
    homeTeam,
    aiContents: hasPreInfo ? [{ id: id * 10n }] : [],
  };
}

/** 그 경기로 워커가 계산할 해시. 실패를 지목하거나 전송 내용을 대조하는 데 쓴다. */
function hashOf(g: ReturnType<typeof game>): string {
  return computeMetadataHash({
    title: `9/11 ${g.awayTeam} vs ${g.homeTeam}`,
    description: null,
    labels: [g.awayTeam, g.homeTeam],
    startsAt: STARTS_AT,
  });
}

type Mocks = {
  worker: EventCreationWorker;
  adminTx: FakeAdminTx;
  findMany: jest.Mock;
  createPending: jest.Mock;
  updatePending: jest.Mock;
  deletePending: jest.Mock;
  collectOne: jest.Mock;
};

function createWorker(
  games: ReturnType<typeof game>[],
  admin: { id: bigint } | null = { id: ADMIN_ID },
): Mocks {
  const findMany = jest.fn().mockResolvedValue(games);
  const createPending = jest.fn().mockResolvedValue({ id: 1n });
  const updatePending = jest.fn().mockResolvedValue({ id: 1n });
  const deletePending = jest.fn().mockResolvedValue({ id: 1n });
  const findFirst = jest.fn().mockResolvedValue(admin);

  const prisma = {
    kboGame: { findMany },
    user: { findFirst },
    pendingEventMetadata: {
      create: createPending,
      update: updatePending,
      delete: deletePending,
    },
  } as unknown as PrismaService;

  const collectOne = jest.fn().mockResolvedValue('stored');
  const pregame = { collectOne } as unknown as PregameCollectWorker;
  const adminTx = new FakeAdminTx();

  return {
    worker: new EventCreationWorker(prisma, adminTx, pregame),
    adminTx,
    findMany,
    createPending,
    updatePending,
    deletePending,
    collectOne,
  };
}

/** `findMany` 에 넘어간 `where` 를 꺼낸다. */
function whereOf(findMany: jest.Mock): Record<string, unknown> {
  return (findMany.mock.calls[0] as [{ where: Record<string, unknown> }])[0]
    .where;
}

/** `pendingEventMetadata.create` 에 넘어간 `data` 를 꺼낸다. */
function dataOf(create: jest.Mock, index = 0): Record<string, unknown> {
  return (create.mock.calls[index] as [{ data: Record<string, unknown> }])[0]
    .data;
}

describe('EventCreationWorker', () => {
  describe('후보 선별', () => {
    it('예정 · 6시간 이내 · 마감 전 · 이벤트 없음 · 대기 줄 없음 인 경기만 고른다', async () => {
      const { worker, findMany } = createWorker([]);

      await worker.runOnce(NOW);

      expect(findMany).toHaveBeenCalledTimes(1);
      const where = whereOf(findMany);

      // 완료 기준 — 취소된 경기를 건너뛴다. FINISHED 는 아래 시각 조건이 함께 막는다.
      expect(where.status).toBe('SCHEDULED');
      expect(where.startsAt).toEqual({
        // 생성 리드타임 6시간이 지났다 (NOW + 6h)
        lte: new Date('2026-09-11T09:00:00.000Z'),
        // 완료 기준 — 마감(시작 30분 전)이 아직 안 지났다 (NOW + 30m)
        gt: new Date('2026-09-11T03:30:00.000Z'),
      });
      expect(where.bettingEventId).toBeNull();
      // 🔴 완료 기준 "경기당 하나" 를 지키는 조건. 빠지면 다음 틱이 이벤트를 더 만든다.
      expect(where.pendingMetadata).toEqual({ none: {} });
    });

    it('후보가 없으면 관리자도 찾지 않고 아무것도 보내지 않는다', async () => {
      const { worker, adminTx, createPending } = createWorker([]);

      const result = await worker.runOnce(NOW);

      expect(createPending).not.toHaveBeenCalled();
      expect(adminTx.calls).toHaveLength(0);
      expect(result).toEqual({ created: 0, failed: 0 });
    });
  });

  describe('관리자 계정', () => {
    it('없으면 회차를 통째로 건너뛴다', async () => {
      const { worker, adminTx, createPending } = createWorker(
        [game(1n, '두산', 'LG'), game(2n, 'KIA', '삼성')],
        null,
      );

      const result = await worker.runOnce(NOW);

      // 경기마다 같은 실패를 반복해 봐야 로그만 늘어난다.
      expect(createPending).not.toHaveBeenCalled();
      expect(adminTx.calls).toHaveLength(0);
      expect(result).toEqual({ created: 0, failed: 2 });
    });

    it('찾은 관리자를 대기 줄의 createdBy 로 쓴다', async () => {
      const { worker, createPending } = createWorker([game(1n, '두산', 'LG')]);

      await worker.runOnce(NOW);

      expect(dataOf(createPending).createdBy).toBe(ADMIN_ID);
    });
  });

  describe('대기 줄과 전송', () => {
    it('gameId 를 적는다 — 인덱서가 이 값을 따라가 경기에 이벤트를 연결한다', async () => {
      const { worker, createPending } = createWorker([game(7n, '두산', 'LG')]);

      await worker.runOnce(NOW);

      // ★ 이 워커가 존재하는 이유 (S15P21A503-488).
      expect(dataOf(createPending).gameId).toBe(7n);
    });

    it('제목 · 라벨 · 카테고리 · 해시를 규약대로 만든다', async () => {
      const target = game(1n, '두산', 'LG');
      const { worker, createPending } = createWorker([target]);

      await worker.runOnce(NOW);

      const data = dataOf(createPending);
      // gameDate(KST 달력)에서 뽑는다. startsAt 을 쓰면 UTC 변환에서 날짜가 밀린다.
      expect(data.title).toBe('9/11 두산 vs LG');
      // 배열 순서가 곧 optionIndex. 원정이 0 번이다.
      expect(data.labels).toBe(JSON.stringify(['두산', 'LG']));
      expect(data.category).toBe('KBO');
      expect(data.description).toBeNull();
      expect(data.startsAt).toEqual(STARTS_AT);
      // 🔴 관리자 생성 API 와 같은 해시 규약을 쓴다. 한쪽이 바뀌면 양쪽을 함께 바꿔야 한다.
      expect(data.metadataHash).toBe(hashOf(target));
    });

    it('마감은 경기 시작 30분 전이고 선택지는 둘이다', async () => {
      const target = game(1n, '두산', 'LG');
      const { worker, adminTx } = createWorker([target]);

      await worker.runOnce(NOW);

      expect(adminTx.calls).toEqual([
        {
          metadataHash: hashOf(target),
          closesAt: new Date('2026-09-11T09:00:00.000Z'),
          optionCount: 2,
          minAmount: 1_000n,
          maxAmount: 100_000n,
        },
      ]);
    });

    it('전송된 chainId · txHash 를 대기 줄에 기록한다', async () => {
      const target = game(1n, '두산', 'LG');
      const { worker, updatePending } = createWorker([target]);

      const result = await worker.runOnce(NOW);

      expect(updatePending).toHaveBeenCalledWith({
        where: { metadataHash: hashOf(target) },
        data: { chainId: 31337, txHash: `0x${'a'.repeat(64)}` },
      });
      expect(result).toEqual({ created: 1, failed: 0 });
    });

    it('기록에 실패해도 전송은 성공으로 센다', async () => {
      const { worker, updatePending } = createWorker([game(1n, '두산', 'LG')]);
      updatePending.mockRejectedValue(new Error('DB 연결 끊김'));

      const result = await worker.runOnce(NOW);

      // 잃는 것은 추적 정보뿐이다. 트랜잭션은 이미 나갔다.
      expect(result).toEqual({ created: 1, failed: 0 });
    });
  });

  describe('사전 정보 선행 수집', () => {
    it('없으면 이벤트보다 먼저 수집한다', async () => {
      const order: string[] = [];
      const { worker, collectOne, createPending } = createWorker([
        game(5n, '두산', 'LG', false),
      ]);
      collectOne.mockImplementation(() => {
        order.push('collect');
        return Promise.resolve('stored');
      });
      createPending.mockImplementation(() => {
        order.push('pending');
        return Promise.resolve({ id: 1n });
      });

      await worker.runOnce(NOW);

      // 수집은 경기당 한 번뿐이다. 이벤트만 먼저 만들면 그 경기는 영영 못 받는다.
      expect(order).toEqual(['collect', 'pending']);
      // ⚠️ `storeEmpty` 가 조용히 빠지면 여기가 유일하게 잡는 자리다 (S15P21A503-549).
      // 이 경로에는 다음 회차가 없어서, 최근 전적이 비었다고 저장을 막으면 그 경기는
      // 사전 정보가 통째로 0 이 된다.
      expect(collectOne).toHaveBeenCalledWith(
        expect.objectContaining({ id: 5n, awayTeam: '두산', homeTeam: 'LG' }),
        { storeEmpty: true },
      );
    });

    it('이미 있으면 부르지 않는다', async () => {
      const { worker, collectOne } = createWorker([game(1n, '두산', 'LG')]);

      await worker.runOnce(NOW);

      expect(collectOne).not.toHaveBeenCalled();
    });

    it('수집이 실패해도 이벤트는 만든다', async () => {
      const target = game(1n, '두산', 'LG', false);
      const { worker, adminTx, collectOne } = createWorker([target]);
      // `collectOne` 은 AI 실패를 스스로 삼키고 'failed' 를 돌려준다 — 던지지 않는다.
      collectOne.mockResolvedValue('failed');

      const result = await worker.runOnce(NOW);

      // 정보가 비는 것보다 베팅 자체가 안 열리는 쪽이 나쁘다. 여기서 멈추면 다음 틱에
      // 다시 시도하다 마감(시작 30분 전)을 넘겨 영영 안 만들어진다.
      expect(adminTx.calls).toHaveLength(1);
      expect(adminTx.calls[0]?.metadataHash).toBe(hashOf(target));
      expect(result).toEqual({ created: 1, failed: 0 });
    });
  });

  describe('실패 격리 — 완료 기준 4', () => {
    it('한 경기가 실패해도 나머지는 진행된다', async () => {
      const first = game(1n, '두산', 'LG');
      const second = game(2n, 'KIA', '삼성');
      const { worker, adminTx } = createWorker([first, second]);
      adminTx.failFor(hashOf(first), 'CHAIN_UNREACHABLE');

      const result = await worker.runOnce(NOW);

      expect(adminTx.calls).toHaveLength(1);
      expect(adminTx.calls[0]?.metadataHash).toBe(hashOf(second));
      expect(result).toEqual({ created: 1, failed: 1 });
    });

    describe('대기 줄 정리', () => {
      it.each(['REVERTED', 'INSUFFICIENT_GAS_FUNDS'] as const)(
        '%s 이면 지운다 — 다음 틱이 다시 시도한다',
        async (failure) => {
          const target = game(1n, '두산', 'LG');
          const { worker, adminTx, deletePending } = createWorker([target]);
          adminTx.failFor(hashOf(target), failure);

          await worker.runOnce(NOW);

          expect(deletePending).toHaveBeenCalledWith({
            where: { metadataHash: hashOf(target) },
          });
        },
      );

      it.each(['CHAIN_UNREACHABLE', 'NONCE_CONFLICT', 'UNKNOWN'] as const)(
        '%s 이면 남긴다 — 갔는지 모르는 트랜잭션의 짝을 지우면 안 된다',
        async (failure) => {
          const target = game(1n, '두산', 'LG');
          const { worker, adminTx, deletePending } = createWorker([target]);
          adminTx.failFor(hashOf(target), failure);

          await worker.runOnce(NOW);

          // 남은 줄은 GET /admin/betting-events/pending 장기 잔류 목록에 뜬다.
          expect(deletePending).not.toHaveBeenCalled();
        },
      );
    });

    it('같은 메타데이터가 이미 있으면 건너뛴다 (관리자가 손으로 만든 이벤트)', async () => {
      const { worker, adminTx, createPending } = createWorker([
        game(1n, '두산', 'LG'),
      ]);
      createPending.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('중복', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      const result = await worker.runOnce(NOW);

      expect(adminTx.calls).toHaveLength(0);
      expect(result).toEqual({ created: 0, failed: 1 });
    });
  });
});
