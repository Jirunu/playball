/**
 * @file HttpGpuAdapter
 * @description NFT 이미지 생성 GPU 서버 연동 어댑터. 생성 시작 요청과 상태 폴링을 수행한다.
 */

import { z } from 'zod';
import {
  GpuError,
  type GpuGender,
  type GpuGenerationResult,
  type GpuPort,
} from '../gpu.port';

/** 생성 시작·조회 경로의 공통 앞부분 (`ai_api_contract.md` §7-2 · §7-3). */
const GENERATE_PATH = '/nft/generate';

/** 오류 메시지에 실을 응답 본문 길이. AI · Pinata 어댑터와 같은 규칙이다. */
const ERROR_BODY_CHARS = 200;

/**
 * 시작 응답. **`status` 는 읽지 않는다** — 계약상 항상 `PENDING` 이고, 우리가 쓰는 것은
 * `job_id` 하나다. 모르는 키는 zod 가 잘라낸다.
 */
const startResponseSchema = z.object({
  job_id: z.string().min(1),
});

/**
 * 조회 응답. `status` 로 갈리는 판별 유니온이다.
 *
 * 🔴 **`DONE` 인데 `image` 가 없는 응답을 통과시키지 않는다.** 통과시키면 `undefined` 가
 * `generatedImage` 까지 흘러가 훨씬 나중에, 훨씬 이상한 모양으로 터진다.
 */
const statusResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('PENDING') }),
  z.object({ status: z.literal('DONE'), image: z.string().min(1) }),
  z.object({ status: z.literal('FAILED'), error: z.string() }),
]);

/**
 * GPU 이미지 생성 서버 연동 어댑터 (S15P21A503-759).
 *
 * ## snake_case 를 여기서 끝낸다
 *
 * 계약(§7-2)의 본문은 `mint_id` · `team_key` 인데 포트는 camelCase 다. **경계에서 이름을
 * 바꾸는 것은 `clients/ai` 어댑터가 이미 하는 일**이고, 도메인 쪽이 외부 표기를 모르게 두는
 * 편이 맞다 — GPU 가 이름을 바꿔도 고칠 자리가 이 파일 하나다.
 *
 * ## SDK 를 쓰지 않는다
 *
 * 호출이 둘뿐이고 요청·응답 모양이 계약에 고정돼 있다. 새 의존성이 얻는 것이 없다
 * (CLAUDE.md §3). 저장소의 어댑터 넷이 전부 `fetch` + `AbortSignal.timeout` 조합이다.
 */
export class HttpGpuAdapter implements GpuPort {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly timeoutMs: number,
  ) {
    // 끝의 `/` 를 떼어 `${base}${path}` 조립이 `//` 를 만들지 않게 한다.
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  /**
   * 생성을 시작하고 `job_id` 를 받는다.
   *
   * ⚠️ **본문이 수 MB 다.** 사진 5MB 가 base64 로 부풀어 약 6.7MB JSON 이 나간다
   * (`nft-image-upload.ts` 의 `NFT_IMAGE_MAX_BYTES` 주석). 타임아웃을 AI 쪽 값이 아니라
   * `GPU_TIMEOUT_MS` 로 따로 두는 이유다.
   */
  async startGeneration(
    mintId: bigint,
    imageDataUri: string,
    teamKey: string,
    gender: GpuGender,
  ): Promise<string> {
    const url = `${this.baseUrl}${GENERATE_PATH}`;

    const response = await this.send(url, '생성 시작', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        // 🔴 `bigint` 는 `JSON.stringify` 가 던진다. 계약도 문자열 예시(`"7"`)다.
        mint_id: mintId.toString(),
        image: imageDataUri,
        team_key: teamKey,
        // 🔴 **빠지면 GPU 가 400 을 낸다** (S15P21A503-873). 계약 §7-2 의 필수 칸이고,
        //    그 400 은 여기서 `GpuError` 가 되어 발행 행이 곧바로 `FAILED` 로 닫힌다 —
        //    사용자에게는 "잠시 뒤 다시" 로 보이지만 다시 해도 결과가 같다.
        gender,
      }),
    });

    if (!response.ok) {
      throw await this.httpError(response, '생성 시작', url);
    }

    const parsed = startResponseSchema.safeParse(
      await this.json(response, '생성 시작'),
    );
    if (!parsed.success) {
      throw new GpuError(
        `GPU 생성 시작 응답 형식 불일치 — ${z
          .prettifyError(parsed.error)
          .slice(0, ERROR_BODY_CHARS)}`,
      );
    }

    return parsed.data.job_id;
  }

  /**
   * 생성 상태를 묻는다.
   *
   * ## 🔴 404 를 `FAILED` 로 바꾼다
   *
   * GPU 가 TTL 로 오래된 `job_id` 를 지우면 여기에 404 가 온다 — *"그 작업은 없다"* 이고
   * 더 기다려도 생기지 않는다. 호출 실패(`GpuError`)로 던지면 워커가 상한까지 3분을 더
   * 기다렸다 같은 결론에 닿을 뿐이라, 확정 실패로 바로 옮긴다.
   *
   * ⚠️ **계약에 없는 동작이다** (`ai_api_contract.md` §7-3 이 404 를 적지 않았다).
   * -753 담당자와 맞춰 계약에 한 줄 추가해야 한다.
   */
  async getGeneration(jobId: string): Promise<GpuGenerationResult> {
    const url = `${this.baseUrl}${GENERATE_PATH}/${encodeURIComponent(jobId)}`;

    const response = await this.send(url, '상태 조회', { method: 'GET' });

    if (response.status === 404) {
      return {
        status: 'FAILED',
        error: `GPU 가 job_id 를 모른다 (HTTP 404) — ${jobId}`,
      };
    }

    if (!response.ok) {
      throw await this.httpError(response, '상태 조회', url);
    }

    const parsed = statusResponseSchema.safeParse(
      await this.json(response, '상태 조회'),
    );
    if (!parsed.success) {
      throw new GpuError(
        `GPU 상태 조회 응답 형식 불일치 — ${z
          .prettifyError(parsed.error)
          .slice(0, ERROR_BODY_CHARS)}`,
      );
    }

    return parsed.data;
  }

  /**
   * 타임아웃을 걸어 호출한다. **응답 상태는 보지 않는다** — 호출자가 본다.
   *
   * `AbortSignal.timeout` 이 발화하면 `fetch` 가 거절하므로 연결 실패와 같은 자리에서
   * 잡힌다. 둘의 대응이 같아서 나누지 않는다 (AI · Pinata 어댑터와 같은 판단).
   *
   * ⚠️ `catch` 가 **`init` 을 메시지에 넣지 않는다.** 넣으면 사진 6.7MB 가 통째로 로그에
   * 찍힌다 — 얼굴 사진이라 더욱 안 된다.
   */
  private async send(
    url: string,
    label: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (cause) {
      throw new GpuError(
        `GPU ${label} 호출이 닿지 못했다 — ${url} (timeout ${this.timeoutMs}ms) ${String(cause)}`,
        { cause },
      );
    }
  }

  /** 본문을 JSON 으로 읽는다. 실패하면 형식 오류로 바꾼다. */
  private async json(response: Response, label: string): Promise<unknown> {
    return await response.json().catch((cause: unknown) => {
      throw new GpuError(`GPU ${label} 응답이 JSON 이 아니다`, { cause });
    });
  }

  /**
   * HTTP 실패를 오류로 바꾼다.
   *
   * 싣는 것은 **URL · 상태 코드 · 응답 본문**뿐이다. 요청 쪽은 아무것도 싣지 않는다.
   */
  private async httpError(
    response: Response,
    label: string,
    url: string,
  ): Promise<GpuError> {
    const body = await response.text().catch(() => '');
    return new GpuError(
      `GPU ${label} 실패 — HTTP ${response.status} ${url} ${body.slice(0, ERROR_BODY_CHARS)}`,
    );
  }
}
