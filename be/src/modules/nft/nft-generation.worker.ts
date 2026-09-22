/**
 * @file nft-generation.worker.ts
 * @description GPU 가 만든 카드 이미지를 받아 DECIDING 으로 옮기고, 실패·타임아웃·고아 행을 정리한다.
 *              확정 실패는 그 사용자에게 알림 한 줄을 남긴다 (S15P21A503-893).
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NFT_MINT_STATUSES } from '@app/shared';
import { GPU_PORT, type GpuPort } from '../../clients/gpu/gpu.port';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { appendNotification } from '../../notifications/notification-log';

// 문자열 리터럴을 직접 쓰지 않는다 — `@app/shared` 가 상태값의 단일 정본이다.
const GENERATING = NFT_MINT_STATUSES[0];
const DECIDING = NFT_MINT_STATUSES[1];
const FAILED = NFT_MINT_STATUSES[4];

/** 한 틱에 훑는 상한. 다른 NFT 워커와 같은 값이다. */
const BATCH_SIZE = 20;

/** 실패 사유 문자열의 컬럼 상한. `generationFailReason` 이 `VARCHAR(200)` 이다. */
const FAIL_REASON_MAX = 200;

const MS_PER_SECOND = 1_000;

/** `data:<mime>;base64,<payload>` 에서 payload 를 떼어낸다. */
const DATA_URI_PATTERN = /^data:[^;,]+;base64,(.+)$/s;

/** 한 틱의 결과. */
export interface NftGenerationResult {
  /** 결과를 받아 `DECIDING` 으로 옮긴 건수 */
  done: number;
  /** 확정 실패로 끝낸 건수 (생성 실패 · 타임아웃 · 고아 행) */
  failed: number;
}

/** 조회 패스가 읽는 칸. 🔴 `Bytes` 를 넣지 않는다. */
const POLL_SELECT = {
  id: true,
  // 실패 알림을 받을 사람 (S15P21A503-893). `BigInt` 한 칸이라 조회가 무거워지지 않는다 —
  // 🔴 `Bytes` 를 넣지 않는다는 규칙은 그대로다.
  userId: true,
  gpuJobId: true,
  createdAt: true,
} as const;

/**
 * NFT 카드 이미지 생성 결과 수신기 (S15P21A503-759).
 *
 * ## 🔴 이 워커는 GPU 에 생성을 **맡기지 않는다**
 *
 * 맡기는 일은 업로드 요청이 그 자리에서 한다 (`NftMintsService.startGeneration`).
 * 원본 사진을 DB 에 두지 않기로 했기 때문이다 — 사진이 없으니 워커가 나중에 보낼 수도 없다.
 *
 * 그래서 이 워커가 하는 일은 **결과를 받아 오는 것**과 **끝나지 않은 행을 닫는 것** 둘이다.
 *
 * ```text
 * ① 조회 패스   gpuJobId ≠ NULL  →  DONE / FAILED / PENDING(상한 초과면 끊는다)
 * ② 고아 정리   gpuJobId = NULL  →  상한을 넘겼으면 FAILED
 * ```
 *
 * ## 왜 폴링인가
 *
 * **EC2 는 80·443 인바운드가 막혀 있어 GPU 가 우리를 부를 수 없다** (ADR-0014 §맥락 ④).
 * 계약(`ai_api_contract.md` §7-1)이 *"시작 요청 → 즉시 job_id → BE 가 주기 조회"* 로 정한
 * 이유이고, 호출은 **BE → GPU 한 방향으로만** 나간다.
 *
 * ## 고아 행이란
 *
 * 업로드 요청이 행을 넣고 `job_id` 를 적기 전에 프로세스가 죽은 경우다. `gpuJobId` 가
 * NULL 로 남는다.
 *
 * 🔴 **되살릴 수 없다.** 사진을 들고 있지 않아 다시 보낼 방법이 없다. 그대로 두면
 * `GENERATING` 이 부분 유니크(`nft_mints_user_active_unique`)를 잡고 있어 **그 사용자가
 * 영영 다시 올리지 못한다.** 그래서 상한 뒤 `FAILED` 로 닫아 문을 연다.
 *
 * ## 상태값을 새로 만들지 않았다
 *
 * 생성 중인 행은 전부 `GENERATING` 이고, 단계는 `gpuJobId` 의 NULL 여부로 읽는다 —
 * `nft-chain-send.worker.ts` 가 `mintRawTx` 로 한 것과 같다.
 *
 * 🔴 쪼개면 `nft_mints_user_active_unique`(`WHERE status IN ('GENERATING','DECIDING')`)를
 * 함께 고쳐야 하고, 빠뜨리면 사용자가 발행을 동시에 둘 시작할 수 있게 된다.
 *
 * ## 상한의 기준은 `createdAt` 이다
 *
 * 업로드와 GPU 시작이 **같은 요청 안에서** 끝나 둘의 간격이 1~2초다. 별도 시작 시각 칸을
 * 둘 이유가 없다 (-759 초안은 워커가 나중에 맡기는 구조라 필요했다).
 */
@Injectable()
export class NftGenerationWorker {
  private readonly logger = new Logger(NftGenerationWorker.name);

  private readonly timeoutSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(GPU_PORT) private readonly gpu: GpuPort,
    config: ConfigService<Env, true>,
  ) {
    this.timeoutSeconds = config.get('NFT_GENERATION_TIMEOUT_SECONDS', {
      infer: true,
    });
  }

  /**
   * 한 틱을 처리한다.
   *
   * @param now 기준 시각 (테스트 주입점)
   */
  async runOnce(now: Date = new Date()): Promise<NftGenerationResult> {
    const result: NftGenerationResult = { done: 0, failed: 0 };

    await this.collectResults(now, result);
    await this.failOrphans(now, result);

    return result;
  }

  /**
   * 조회 패스 — GPU 에 맡겨 둔 행의 결과를 가져온다.
   *
   * 오래 기다린 행부터 본다. 상한에 가까운 행이 뒤로 밀리면 그만큼 늦게 끊긴다.
   */
  private async collectResults(
    now: Date,
    result: NftGenerationResult,
  ): Promise<void> {
    const rows = await this.prisma.nftMint.findMany({
      where: { status: GENERATING, gpuJobId: { not: null } },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
      select: POLL_SELECT,
    });

    for (const row of rows) {
      // `gpuJobId: { not: null }` 로 걸렀지만 타입은 그것을 모른다.
      if (row.gpuJobId === null) continue;

      const outcome = await this.ask(row.gpuJobId);

      if (outcome === null) {
        // 호출 자체가 실패했다 — 일시적일 수 있으니 다음 틱에 다시 묻는다.
        // 🔴 다만 상한은 본다. GPU 가 계속 죽어 있으면 여기서 끊긴다.
        if (this.isExpired(row.createdAt, now)) {
          if (await this.fail(row, this.timeoutReason())) result.failed += 1;
        }
        continue;
      }

      if (outcome.status === 'DONE') {
        const image = decodeDataUri(outcome.image);
        if (image === null) {
          // 🔴 확정 실패다. 기다린다고 형식이 고쳐지지 않는다 — `decodeDataUri` 머리말.
          if (await this.fail(row, 'GPU 결과가 data URI 형식이 아니다')) {
            result.failed += 1;
          }
          continue;
        }
        if (await this.finish(row.id, image)) result.done += 1;
        continue;
      }

      if (outcome.status === 'FAILED') {
        // 🔴 재시도하지 않는다 (계약 §7-3). 같은 사진이면 또 실패할 가능성이 높고,
        //    무엇보다 우리에게 그 사진이 없다.
        if (await this.fail(row, `생성 실패 — ${outcome.error}`)) {
          result.failed += 1;
        }
        continue;
      }

      // PENDING — 상한을 넘겼으면 우리가 끊는다. GPU 에 취소 요청은 보내지 않는다
      // (상태 없는 폴링 구조라 필요 없고, 오래된 job 정리는 GPU TTL 몫이다 — 계약 §7-4).
      if (this.isExpired(row.createdAt, now)) {
        if (await this.fail(row, this.timeoutReason())) result.failed += 1;
      }
    }
  }

  /**
   * 고아 정리 — `job_id` 를 못 받은 채 남은 행을 닫는다.
   *
   * 업로드 요청이 행을 넣고 `job_id` 를 적기 전에 죽은 경우다. 🔴 **되살릴 사진이 없으므로
   * 재시도가 아니라 종료다.** 닫아야 부분 유니크가 풀려 사용자가 다시 올릴 수 있다.
   *
   * 조회 패스와 달리 **한 문장으로 끝난다** — 외부 호출이 없어 행마다 돌 이유가 없다.
   *
   * ## 🔴 `updateMany` 가 아니라 `updateManyAndReturn` 이다 (S15P21A503-893)
   *
   * 알림은 *"누구에게"* 가 필요한데 `updateMany` 는 **몇 건인지만** 돌려준다. 그렇다고
   * 후보를 먼저 `findMany` 하면 한 문장이던 정리가 행 수만큼 늘고, 읽고-나서-쓰는 창이
   * 새로 생긴다 — 워커 인스턴스가 둘이면 같은 행을 함께 집는다.
   *
   * `RETURNING` 은 **실제로 바꾼 행만** 돌려주므로 조건부 전이라는 성질이 그대로 남는다.
   * 다른 틱이 먼저 닫은 행은 애초에 목록에 없고, 그것이 여기서 중복 알림을 막는 전부다.
   * `bets.service.ts` 가 같은 이유로 쓰고 있다.
   */
  private async failOrphans(
    now: Date,
    result: NftGenerationResult,
  ): Promise<void> {
    const threshold = new Date(
      now.getTime() - this.timeoutSeconds * MS_PER_SECOND,
    );

    await this.prisma.$transaction(async (tx) => {
      const closed = await tx.nftMint.updateManyAndReturn({
        where: {
          status: GENERATING,
          gpuJobId: null,
          // 🔴 이 조건이 빠지면 **방금 INSERT 된 행을 그 자리에서 죽인다** — 업로드 요청이
          //    아직 ②③ 단계를 밟는 중이다.
          createdAt: { lt: threshold },
        },
        data: {
          status: FAILED,
          generationFailReason: '생성 요청이 접수되지 못했다 (job_id 없음)',
        },
        // 🔴 `Bytes` 를 부르지 않는다 — 조회 패스의 `POLL_SELECT` 와 같은 이유다.
        select: { id: true, userId: true },
      });

      if (closed.length === 0) return;

      // `appendNotification` 을 루프로 부르지 않는다. 고아가 여럿이면 `INSERT` 가 사람
      // 수만큼 왕복한다 — 취소 알림(S15P21A503-874)이 확정 베팅자 전원에게 남길 때 내린
      // 것과 같은 판단이고, `notifications` 는 문구를 담지 않아 넣을 값이 세 칸뿐이다.
      await tx.notification.createMany({
        data: closed.map((row) => ({
          userId: row.userId,
          type: 'NFT_GENERATION_FAILED',
          // 🔴 `nft_mints.id` 다 — 종류가 대상 표를 정한다(`notification-log.ts`).
          targetId: row.id,
          // `dedupeKey` 는 생략한다 — 기본값 `''` 이 곧 *"3튜플이 자연키"* 라는 뜻이고,
          // 재업로드는 `nftMint.create` 로 새 행을 만들어 여기가 그 경우다.
        })),
        // 🔴 **없으면 P2002 가 이 트랜잭션을 통째로 죽인다** (S15P21A503-902). 위
        // `updateManyAndReturn` 이 조건부라 새기 어렵지만, 터질 때 죽는 것이 알림이
        // 아니라 **고아 정리 전체**다. 이 경로만 `appendNotification` 을 우회한다.
        skipDuplicates: true,
      });

      this.logger.warn(`접수되지 못한 발행 ${closed.length.toString()}건 정리`);
      result.failed += closed.length;
    });
  }

  /** 상태를 묻는다. **호출 실패는 `null`** 이다 — 생성 실패(`FAILED`)와 다른 것이다. */
  private async ask(
    jobId: string,
  ): Promise<Awaited<ReturnType<GpuPort['getGeneration']>> | null> {
    try {
      return await this.gpu.getGeneration(jobId);
    } catch (error) {
      this.logger.warn(
        `GPU 상태 조회 실패 — job=${jobId} ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /**
   * 결과를 저장하고 `DECIDING` 으로 옮긴다.
   *
   * 🔴 **`where` 의 `status: GENERATING` 이 멱등의 전부다.** 다른 틱이 이미 옮겼거나
   * 사용자가 그 사이 지웠으면 `count` 가 0 이고, 조용히 넘어간다.
   */
  private async finish(
    id: bigint,
    image: Uint8Array<ArrayBuffer>,
  ): Promise<boolean> {
    const moved = await this.prisma.nftMint.updateMany({
      where: { id, status: GENERATING },
      data: { generatedImage: image, status: DECIDING },
    });
    return moved.count > 0;
  }

  /**
   * 확정 실패로 끝낸다.
   *
   * 🔴 **`FAILED` 여야 한다.** `nft_mints_user_active_unique` 의 조건
   * (`GENERATING`·`DECIDING`) **밖**이라 이 전이가 그 사용자의 재업로드를 푼다. 우리가
   * 사진을 들고 있지 않아 재시도는 사용자만 할 수 있고, 그 문이 열려야 한다.
   * `EXPIRED` 는 만료 배치(-763)의 값이라 뜻이 겹친다.
   *
   * ## 🔴 실패를 사용자에게 알리는 곳이 여기다 (S15P21A503-893)
   *
   * GPU 실패·형식 위반·상한 초과 세 갈래가 전부 이 메서드로 모이므로 호출부마다 붙이지 않고
   * 한 곳에 둔다. 우리는 원본 사진을 들고 있지 않아 **재시도를 대신 해 줄 수 없다** — 다시
   * 올리는 일은 사용자만 할 수 있고, 그러려면 실패했다는 사실이 가야 한다.
   *
   * **중복을 막는 것은 아래 `count === 0` 가드다.** `appendNotification` 은 중복을 막지 않고
   * 부르는 만큼 줄을 늘리며 DB 에도 막을 제약이 없다(`notification-log.ts` 의 경고).
   * ⚠️ 가드 밖으로 나가면 **폴링 주기마다 같은 사람에게 줄이 쌓인다.**
   *
   * 전이와 알림이 **한 트랜잭션**이어야 한다. 갈라지면 행은 `FAILED` 인데 알림이 없는 줄이
   * 남고, 그 행은 다음 틱의 후보(`status: GENERATING`)가 아니라 **영영 복구되지 않는다.**
   *
   * @param row 닫을 행. `userId` 는 알림을 받을 사람이다
   */
  private async fail(
    row: { id: bigint; userId: bigint },
    reason: string,
  ): Promise<boolean> {
    const closed = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.nftMint.updateMany({
        where: { id: row.id, status: GENERATING },
        data: {
          status: FAILED,
          generationFailReason: reason.slice(0, FAIL_REASON_MAX),
        },
      });

      // 이미 누가 닫았거나 사용자가 그 사이 지웠다. 알림도 남기지 않는다.
      if (moved.count === 0) return false;

      await appendNotification(tx, {
        userId: row.userId,
        type: 'NFT_GENERATION_FAILED',
        targetId: row.id,
      });
      return true;
    });

    if (closed) {
      this.logger.log(`생성 실패로 끝냄 — mint=${row.id.toString()} ${reason}`);
    }
    return closed;
  }

  /** 상한을 넘겼는가. 기준은 업로드 시각이다 (클래스 머리말). */
  private isExpired(createdAt: Date, now: Date): boolean {
    return (
      now.getTime() - createdAt.getTime() > this.timeoutSeconds * MS_PER_SECOND
    );
  }

  private timeoutReason(): string {
    return `생성 상한 ${this.timeoutSeconds.toString()}초 초과`;
  }
}

/**
 * `data:<mime>;base64,<payload>` 에서 바이트를 꺼낸다. 형식이 아니면 `null`.
 *
 * 형식 위반을 **확정 실패로 다루는 이유**는 기다린다고 달라지지 않아서다. 포트 쪽
 * `GpuError` 로 올리면 상한(3분)까지 같은 응답을 되묻다가 같은 결론에 닿는다.
 */
function decodeDataUri(value: string): Uint8Array<ArrayBuffer> | null {
  const matched = DATA_URI_PATTERN.exec(value);
  if (matched === null) return null;

  const payload = matched[1];
  if (payload === undefined) return null;

  // `Buffer` 는 `Uint8Array<ArrayBufferLike>` 이고 Prisma 의 `Bytes` 는
  // `Uint8Array<ArrayBuffer>` 라 그대로 대입되지 않는다. 복사가 한 번 일어나고,
  // 그것이 타입을 좁히는 가장 단순한 방법이다.
  const bytes = Buffer.from(payload, 'base64');
  return bytes.byteLength > 0 ? new Uint8Array(bytes) : null;
}
