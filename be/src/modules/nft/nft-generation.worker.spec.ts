import { NFT_MINT_STATUSES } from '@app/shared';
import type { GpuGenerationResult, GpuPort } from '../../clients/gpu/gpu.port';
import { GpuError } from '../../clients/gpu/gpu.port';
import { NftGenerationWorker } from './nft-generation.worker';

/**
 * NFT 이미지 생성 결과 수신 워커 (S15P21A503-759).
 *
 * ## 이 파일이 지키는 것
 *
 * | | 왜 위험한가 |
 * |---|---|
 * | `where.status = GENERATING` | 빠지면 **멱등이 깨진다** — 이미 `DECIDING` 인 행을 다시 덮는다 |
 * | `select` 에 `Bytes` 없음 | 들어가면 틱마다 이미지 수 MB × 20행이 메모리에 올라온다 |
 * | 상한 경계 | 넉넉하면 사용자를 세워 두고, 짧으면 정상 생성을 끊는다 |
 * | 고아 정리의 `createdAt` 조건 | 빠지면 **방금 INSERT 된 행을 그 자리에서 죽인다** |
 * | 알림이 전이 가드 **안쪽** (S15P21A503-893) | 밖으로 새면 폴링 주기마다 같은 사람에게 줄이 쌓인다 |
 *
 * ## ⚠️ 이 워커는 GPU 에 생성을 **맡기지 않는다**
 *
 * 맡기는 일은 업로드 요청이 그 자리에서 한다(`nft-mints.service.ts`). 원본 사진을 DB 에
 * 두지 않기로 해서, 워커에게는 나중에 보낼 사진이 없다.
 *
 * 🔴 **가짜는 포트 인터페이스를 구현한다.** 실어댑터를 import 하면
 * `.dependency-cruiser.cjs` 의 `ports-only-no-adapter-import` 가 `.spec.ts` 까지 검사해
 * 걸린다.
 */

const GENERATING = NFT_MINT_STATUSES[0];
const DECIDING = NFT_MINT_STATUSES[1];
const FAILED = NFT_MINT_STATUSES[4];

const TIMEOUT_SECONDS = 180;
const NOW = new Date('2026-09-21T10:00:00.000Z');

const RESULT_PNG = 'data:image/png;base64,aGVsbG8=';

/** 목이 관찰한 한 걸음. */
type Step =
  | { step: 'poll'; where: Record<string, unknown>; select: unknown }
  | { step: 'update'; where: UpdateWhere; data: Record<string, unknown> }
  | { step: 'notify'; rows: NotifyRow[] }
  | { step: 'gpu:get'; jobId: string };

interface UpdateWhere {
  id?: bigint;
  status?: string;
  gpuJobId?: unknown;
  createdAt?: { lt: Date };
}

/** 적재된 알림 한 줄 (S15P21A503-893). */
interface NotifyRow {
  userId: bigint;
  type: string;
  targetId: bigint;
  /** 단건 경로(`appendNotification`)만 명시한다. 일괄 경로는 스키마 기본값에 맡긴다. */
  dedupeKey?: string;
}

/** 폴 픽스처가 `userId` 를 적지 않으면 이 사람이다. */
const OWNER = 42n;

/** 조회 패스가 돌려줄 행. */
interface PollRow {
  id: bigint;
  /** 생략하면 {@link OWNER}. 알림 검사에서만 의미가 있다 */
  userId?: bigint;
  gpuJobId: string | null;
  createdAt: Date;
}

class FakeGpu implements GpuPort {
  constructor(private readonly steps: Step[]) {}

  /** `getGeneration` 이 돌려줄 값. `null` 이면 호출 자체가 실패한 것으로 만든다. */
  outcome: GpuGenerationResult | null = { status: 'PENDING' };

  startGeneration(): Promise<string> {
    // 🔴 워커는 생성을 맡기지 않는다. 불리면 그 자체가 회귀다.
    return Promise.reject(
      new Error('워커가 startGeneration 을 불렀다 — 업로드 요청의 몫이다'),
    );
  }

  getGeneration(jobId: string): Promise<GpuGenerationResult> {
    this.steps.push({ step: 'gpu:get', jobId });
    if (this.outcome === null) {
      return Promise.reject(new GpuError('GPU 에 닿지 못했다'));
    }
    return Promise.resolve(this.outcome);
  }
}

interface Harness {
  worker: NftGenerationWorker;
  gpu: FakeGpu;
  steps: Step[];
  updates: () => { where: UpdateWhere; data: Record<string, unknown> }[];
  /** 적재된 알림 전부 (단건·일괄을 구분하지 않는다). */
  notifications: () => NotifyRow[];
  pollSelect: () => Record<string, unknown>;
}

function makeWorker(
  options: {
    poll?: PollRow[];
    updateCount?: number;
    /** 고아 정리가 실제로 닫은 행 (S15P21A503-893). 기본은 0건 */
    orphans?: { id: bigint; userId: bigint }[];
  } = {},
): Harness {
  const steps: Step[] = [];
  const { poll = [], updateCount = 1, orphans = [] } = options;

  const client = {
    nftMint: {
      findMany: (args: {
        where: Record<string, unknown>;
        select: unknown;
      }): Promise<unknown[]> => {
        steps.push({ step: 'poll', where: args.where, select: args.select });
        return Promise.resolve(poll.map((row) => ({ userId: OWNER, ...row })));
      },
      updateMany: (args: {
        where: UpdateWhere;
        data: Record<string, unknown>;
      }): Promise<{ count: number }> => {
        steps.push({ step: 'update', where: args.where, data: args.data });
        return Promise.resolve({ count: updateCount });
      },
      /**
       * 고아 정리 전용이다 — 조건부 일괄 UPDATE 가 **닫은 행을 돌려준다**.
       * 기본값이 빈 배열이어야 다른 검사의 집계가 흔들리지 않는다.
       */
      updateManyAndReturn: (args: {
        where: UpdateWhere;
        data: Record<string, unknown>;
      }): Promise<{ id: bigint; userId: bigint }[]> => {
        steps.push({ step: 'update', where: args.where, data: args.data });
        return Promise.resolve(orphans);
      },
    },
    notification: {
      // 단건(`appendNotification`)·일괄(고아 정리) **둘 다** 이 경로다
      // (S15P21A503-902). `create` 를 두지 않는 것이 의도다 — 중복에서 P2002 가 나면
      // 트랜잭션 전체가 죽으므로 적재는 `ON CONFLICT DO NOTHING` 으로만 들어와야 하고,
      // 누가 `create` 로 되돌리면 여기서 즉시 터진다.
      createMany: (args: { data: NotifyRow[] }): Promise<{ count: number }> => {
        steps.push({ step: 'notify', rows: args.data });
        return Promise.resolve({ count: args.data.length });
      },
    },
  };

  const prisma = {
    ...client,
    // 전이와 알림을 묶는다. 목은 같은 클라이언트를 그대로 넘긴다.
    $transaction: <T>(fn: (tx: typeof client) => Promise<T>): Promise<T> =>
      fn(client),
  };

  const gpu = new FakeGpu(steps);
  const config = {
    get: jest.fn((key: string) =>
      key === 'NFT_GENERATION_TIMEOUT_SECONDS' ? TIMEOUT_SECONDS : undefined,
    ),
  };

  return {
    worker: new NftGenerationWorker(prisma as never, gpu, config as never),
    gpu,
    steps,
    updates: () =>
      steps.filter((s): s is Extract<Step, { step: 'update' }> =>
        Boolean(s.step === 'update'),
      ),
    notifications: () =>
      steps
        .filter((s): s is Extract<Step, { step: 'notify' }> =>
          Boolean(s.step === 'notify'),
        )
        .flatMap((s) => s.rows),
    pollSelect: () => {
      const found = steps.find((s) => s.step === 'poll');
      if (found === undefined || !('select' in found)) {
        throw new Error('조회 패스가 돌지 않았다');
      }
      return found.select as Record<string, unknown>;
    },
  };
}

/** 행 단위 전이만 (고아 일괄 정리는 뺀다). */
function rowUpdates(h: Harness) {
  return h.updates().filter((u) => u.where.id !== undefined);
}

/** `seconds` 초 전 시각. */
function ago(seconds: number): Date {
  return new Date(NOW.getTime() - seconds * 1000);
}

describe('NftGenerationWorker.runOnce', () => {
  describe('결과 수신 (완료 기준 1)', () => {
    it('🔴 DONE 이면 이미지를 채우고 DECIDING 으로 옮긴다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });
      h.gpu.outcome = { status: 'DONE', image: RESULT_PNG };

      const result = await h.worker.runOnce(NOW);

      const [update] = rowUpdates(h);
      expect(update?.data.status).toBe(DECIDING);
      expect(update?.data.generatedImage).toBeInstanceOf(Uint8Array);
      expect(result.done).toBe(1);
    });

    /**
     * 🔴 **완료 기준 2 는 이제 구조가 지킨다.** 원본 사진이 DB 에 들어오지 않으므로
     * 비울 칸 자체가 없다 — 워커가 `sourceImage` 를 언급하면 그것이 회귀다.
     */
    it('🔴 원본 사진 칸을 건드리지 않는다 — 애초에 없다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });
      h.gpu.outcome = { status: 'DONE', image: RESULT_PNG };

      await h.worker.runOnce(NOW);

      for (const update of h.updates()) {
        expect(update.data).not.toHaveProperty('sourceImage');
      }
    });

    it('결과가 data URI 형식이 아니면 확정 실패로 끝낸다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });
      h.gpu.outcome = { status: 'DONE', image: '그냥 문자열' };

      const result = await h.worker.runOnce(NOW);

      expect(rowUpdates(h)[0]?.data.status).toBe(FAILED);
      expect(result.failed).toBe(1);
    });
  });

  describe('실패와 타임아웃 (완료 기준 3)', () => {
    it('🔴 GPU 가 FAILED 를 주면 재시도하지 않고 사유와 함께 끝낸다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });
      h.gpu.outcome = { status: 'FAILED', error: 'face not detected' };

      const result = await h.worker.runOnce(NOW);

      const [update] = rowUpdates(h);
      expect(update?.data.status).toBe(FAILED);
      expect(String(update?.data.generationFailReason)).toContain(
        'face not detected',
      );
      expect(result.failed).toBe(1);
    });

    it('🔴 상한을 넘긴 PENDING 은 타임아웃으로 끝낸다', async () => {
      const h = makeWorker({
        poll: [
          { id: 7n, gpuJobId: 'job-7', createdAt: ago(TIMEOUT_SECONDS + 1) },
        ],
      });
      h.gpu.outcome = { status: 'PENDING' };

      const result = await h.worker.runOnce(NOW);

      expect(rowUpdates(h)[0]?.data.status).toBe(FAILED);
      expect(String(rowUpdates(h)[0]?.data.generationFailReason)).toContain(
        '상한',
      );
      expect(result.failed).toBe(1);
    });

    /** 🔴 경계. 아직 상한 안이면 **손대지 않는다** — 정상 생성을 끊으면 안 된다. */
    it('🔴 상한 안의 PENDING 은 건드리지 않는다', async () => {
      const h = makeWorker({
        poll: [
          { id: 7n, gpuJobId: 'job-7', createdAt: ago(TIMEOUT_SECONDS - 1) },
        ],
      });
      h.gpu.outcome = { status: 'PENDING' };

      const result = await h.worker.runOnce(NOW);

      expect(rowUpdates(h)).toHaveLength(0);
      expect(result).toEqual({ done: 0, failed: 0 });
    });

    it('조회 호출이 실패해도 상한 안이면 그대로 둔다 — 일시적일 수 있다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });
      h.gpu.outcome = null;

      await h.worker.runOnce(NOW);

      expect(rowUpdates(h)).toHaveLength(0);
    });

    it('조회 호출이 계속 실패해도 상한을 넘기면 끊는다', async () => {
      const h = makeWorker({
        poll: [
          { id: 7n, gpuJobId: 'job-7', createdAt: ago(TIMEOUT_SECONDS + 1) },
        ],
      });
      h.gpu.outcome = null;

      await h.worker.runOnce(NOW);

      expect(rowUpdates(h)[0]?.data.status).toBe(FAILED);
    });
  });

  describe('멱등 (완료 기준 4)', () => {
    /**
     * 🔴 **이 조건이 멱등의 전부다.** 빠지면 다른 틱이 이미 옮긴 행을 다시 덮는다.
     */
    it('🔴 모든 전이가 status=GENERATING 인 행만 고른다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });
      h.gpu.outcome = { status: 'DONE', image: RESULT_PNG };

      await h.worker.runOnce(NOW);

      for (const update of h.updates()) {
        expect(update.where.status).toBe(GENERATING);
      }
    });

    it('이미 남이 처리한 행(count 0)은 집계하지 않는다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, gpuJobId: 'job-7', createdAt: ago(10) }],
        updateCount: 0,
      });
      h.gpu.outcome = { status: 'DONE', image: RESULT_PNG };

      const result = await h.worker.runOnce(NOW);

      expect(result.done).toBe(0);
    });
  });

  describe('고아 행 정리', () => {
    /**
     * 업로드 요청이 행을 넣고 `job_id` 를 적기 전에 죽은 경우다. 되살릴 사진이 없으므로
     * 닫아서 **부분 유니크를 푸는 것**이 목적이다 — 안 닫으면 그 사용자는 영영 못 올린다.
     */
    it('🔴 job_id 없는 행을 FAILED 로 닫는다', async () => {
      const h = makeWorker();

      await h.worker.runOnce(NOW);

      const sweep = h.updates().find((u) => u.where.id === undefined);
      expect(sweep?.where.gpuJobId).toBeNull();
      expect(sweep?.where.status).toBe(GENERATING);
      expect(sweep?.data.status).toBe(FAILED);
    });

    /**
     * 🔴 **이 조건이 빠지면 방금 INSERT 된 행을 그 자리에서 죽인다.** 업로드 요청이 아직
     * GPU 호출과 `job_id` 기록을 밟는 중이다 — 정상 경로가 통째로 깨진다.
     */
    it('🔴 상한이 지나지 않은 행은 건드리지 않는다 (createdAt 조건)', async () => {
      const h = makeWorker();

      await h.worker.runOnce(NOW);

      const sweep = h.updates().find((u) => u.where.id === undefined);
      expect(sweep?.where.createdAt?.lt.toISOString()).toBe(
        ago(TIMEOUT_SECONDS).toISOString(),
      );
    });
  });

  /**
   * 🔴 **중복 방지 장치는 전이 가드 그 자체다** (S15P21A503-893).
   *
   * `appendNotification` 은 중복을 막지 않고 부르는 만큼 줄을 늘린다
   * (`notification-log.ts` 의 경고). 워커는 몇 초마다 다시 도므로 **알림이 `count > 0`
   * 밖으로 새면 같은 사람에게 폴링 주기마다 줄이 쌓인다.** 아래 검사들이 그것을 잡는다.
   */
  describe('실패 알림 적재 (S15P21A503-893)', () => {
    it('🔴 GPU 가 FAILED 를 주면 그 사용자에게 한 줄 남긴다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, userId: 99n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });
      h.gpu.outcome = { status: 'FAILED', error: 'face not detected' };

      await h.worker.runOnce(NOW);

      expect(h.notifications()).toEqual([
        // 🔴 `targetId` 는 `nft_mints.id` 다 — 종류가 대상 표를 정한다.
        {
          userId: 99n,
          type: 'NFT_GENERATION_FAILED',
          targetId: 7n,
          // 재업로드는 새 행이라 3튜플이 곧 자연키다 (S15P21A503-902).
          dedupeKey: '',
        },
      ]);
    });

    it('결과 형식 위반에도 남긴다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, userId: 99n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });
      h.gpu.outcome = { status: 'DONE', image: '그냥 문자열' };

      await h.worker.runOnce(NOW);

      expect(h.notifications()).toHaveLength(1);
    });

    it('상한 초과에도 남긴다', async () => {
      const h = makeWorker({
        poll: [
          {
            id: 7n,
            userId: 99n,
            gpuJobId: 'job-7',
            createdAt: ago(TIMEOUT_SECONDS + 1),
          },
        ],
      });
      h.gpu.outcome = { status: 'PENDING' };

      await h.worker.runOnce(NOW);

      expect(h.notifications()).toHaveLength(1);
    });

    /** 🔴 완료 기준 전반부의 반대쪽 — 성공한 건에는 남으면 안 된다. */
    it('🔴 DECIDING 으로 성공한 건에는 남기지 않는다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });
      h.gpu.outcome = { status: 'DONE', image: RESULT_PNG };

      await h.worker.runOnce(NOW);

      expect(h.notifications()).toHaveLength(0);
    });

    /**
     * 🔴 **이 검사가 완료 기준 후반부 그 자체다.** `updateCount = 0` 은 다른 틱이 이미
     * 그 행을 닫았다는 뜻이다 — 알림이 가드 밖에 있으면 여기서 줄이 늘어난다.
     */
    it('🔴 이미 남이 닫은 행(count 0)에는 남기지 않는다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, userId: 99n, gpuJobId: 'job-7', createdAt: ago(10) }],
        updateCount: 0,
      });
      h.gpu.outcome = { status: 'FAILED', error: 'face not detected' };

      const result = await h.worker.runOnce(NOW);

      expect(h.notifications()).toHaveLength(0);
      expect(result.failed).toBe(0);
    });

    it('고아 정리는 실제로 닫은 행 수만큼 남긴다', async () => {
      const h = makeWorker({
        orphans: [
          { id: 1n, userId: 11n },
          { id: 2n, userId: 22n },
        ],
      });

      const result = await h.worker.runOnce(NOW);

      expect(h.notifications()).toEqual([
        { userId: 11n, type: 'NFT_GENERATION_FAILED', targetId: 1n },
        { userId: 22n, type: 'NFT_GENERATION_FAILED', targetId: 2n },
      ]);
      expect(result.failed).toBe(2);
    });

    it('🔴 고아가 없으면 빈 적재를 쏘지 않는다', async () => {
      const h = makeWorker();

      const result = await h.worker.runOnce(NOW);

      expect(h.steps.some((s) => s.step === 'notify')).toBe(false);
      expect(result.failed).toBe(0);
    });
  });

  describe('생성을 맡기지 않는다', () => {
    /**
     * 🔴 사진은 업로드 요청이 그 자리에서 넘긴다. 워커가 맡기려 들면 보낼 사진이 없어
     * 조용히 깨진다 — `FakeGpu.startGeneration` 이 던져서 잡는다.
     */
    it('🔴 워커는 GPU 에 생성을 시작시키지 않는다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });
      h.gpu.outcome = { status: 'DONE', image: RESULT_PNG };

      await expect(h.worker.runOnce(NOW)).resolves.toBeDefined();
    });
  });

  describe('이미지 바이트를 목록 조회로 끌어오지 않는다', () => {
    /**
     * 🔴 `select` 에 `Bytes` 가 들어가면 **틱마다(5초)** 이미지 수 MB × 배치가 메모리에
     * 올라온다 (`schema.prisma` 의 `NftMint` 주석).
     */
    it('🔴 조회 패스가 이미지 칸을 읽지 않는다', async () => {
      const h = makeWorker({
        poll: [{ id: 7n, gpuJobId: 'job-7', createdAt: ago(10) }],
      });

      await h.worker.runOnce(NOW);

      expect(h.pollSelect()).not.toHaveProperty('generatedImage');
    });
  });
});
