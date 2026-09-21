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
  | { step: 'gpu:get'; jobId: string };

interface UpdateWhere {
  id?: bigint;
  status?: string;
  gpuJobId?: unknown;
  createdAt?: { lt: Date };
}

/** 조회 패스가 돌려줄 행. */
interface PollRow {
  id: bigint;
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
  pollSelect: () => Record<string, unknown>;
}

function makeWorker(
  options: { poll?: PollRow[]; updateCount?: number } = {},
): Harness {
  const steps: Step[] = [];
  const { poll = [], updateCount = 1 } = options;

  const prisma = {
    nftMint: {
      findMany: (args: {
        where: Record<string, unknown>;
        select: unknown;
      }): Promise<unknown[]> => {
        steps.push({ step: 'poll', where: args.where, select: args.select });
        return Promise.resolve(poll);
      },
      updateMany: (args: {
        where: UpdateWhere;
        data: Record<string, unknown>;
      }): Promise<{ count: number }> => {
        steps.push({ step: 'update', where: args.where, data: args.data });
        // 고아 정리는 조건부 일괄 UPDATE 다. 기본값 0 이어야 다른 검사의 집계가
        // 흔들리지 않는다 — 고아 검사만 따로 count 를 준다.
        const isOrphanSweep = args.where.id === undefined;
        return Promise.resolve({ count: isOrphanSweep ? 0 : updateCount });
      },
    },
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
