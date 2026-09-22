/**
 * @file HttpPinataAdapter
 * @description Pinata v3 API 연동 어댑터. 민팅 이미지를 공개 IPFS 에 올리고 경합 정리용 삭제를 수행한다.
 */

import { z } from 'zod';
import { PinataError, type PinataPort, type PinnedFile } from '../pinata.port';

/** 업로드 엔드포인트. 조회·삭제와 **호스트가 다르다** (`pinata_integration.md` §3). */
const UPLOAD_URL = 'https://uploads.pinata.cloud/v3/files';

/** 삭제 엔드포인트 앞부분. `public` 은 업로드 때 지정한 network 와 짝이다. */
const DELETE_URL_PREFIX = 'https://api.pinata.cloud/v3/files/public/';

/** 오류 메시지에 실을 응답 본문 길이. AI 어댑터와 같은 규칙이다. */
const ERROR_BODY_CHARS = 200;

/**
 * 업로드 응답에서 **우리가 쓰는 두 값만** 검증한다.
 *
 * Pinata 는 이름·크기·생성시각 등을 더 주지만 쓰지 않는다. 모르는 키는 zod 가 잘라낸다.
 */
const uploadResponseSchema = z.object({
  data: z.object({
    cid: z.string().min(1),
    id: z.string().min(1),
  }),
});

/**
 * Pinata v3 연동 어댑터.
 *
 * ## 🔴 토큰은 헤더에만 있다
 *
 * `jwt` 는 `Authorization` 헤더를 만들 때만 쓰이고 **메시지·로그 어디에도 넣지 않는다.**
 * 저장소에 마스킹 헬퍼가 없어서(`be/src/common` 전체에 0건) *"가린다"* 가 아니라
 * *"애초에 넣지 않는다"* 로 지킨다. `http-pinata.adapter.spec.ts` 의 마지막 describe 가
 * 그것을 테스트로 못 박는다 — 실패 메시지에 요청 객체를 한 번이라도 실으면 깨진다.
 *
 * ## SDK 를 쓰지 않는다
 *
 * 호출이 업로드·삭제 둘뿐이고 요청·응답 모양이 `pinata_integration.md` 에 고정돼 있다.
 * 새 의존성이 얻는 것이 없다 (CLAUDE.md §3).
 */
export class HttpPinataAdapter implements PinataPort {
  constructor(
    private readonly jwt: string,
    private readonly timeoutMs: number,
  ) {}

  /**
   * 이미지를 공개 네트워크에 올린다.
   *
   * 🔴 **`network=public` 이 빠지면 안 된다.** Pinata 기본값이 `private` 이라, 빠뜨리면
   * **업로드는 성공하는데 게이트웨이로 읽히지 않는다.** 예외도 경고도 없고 화면에서야
   * 드러난다 (`pinata_integration.md` §3).
   */
  async upload(image: Uint8Array, fileName: string): Promise<PinnedFile> {
    // `Uint8Array` 의 기본 타입 인자가 `ArrayBufferLike` 라 `BlobPart`
    // (= `ArrayBufferView<ArrayBuffer>`)와 어긋난다. 실제로 `SharedArrayBuffer` 가 올 일은
    // 없지만 타입만으로는 그것을 알 수 없다. **복사하지 않고** 같은 메모리를 가리키는 뷰를
    // 만들어 좁힌다 — 이미지가 수 MB 라 복사본을 만들 이유가 없다.
    const view = new Uint8Array(
      image.buffer as ArrayBuffer,
      image.byteOffset,
      image.byteLength,
    );

    const form = new FormData();
    form.append('file', new File([view], fileName, { type: 'image/png' }));
    form.append('network', 'public');

    const response = await this.send(UPLOAD_URL, '업로드', {
      method: 'POST',
      body: form,
    });

    if (!response.ok) {
      throw await this.httpError(response, '업로드', UPLOAD_URL);
    }

    const payload: unknown = await response.json().catch((cause: unknown) => {
      throw new PinataError('Pinata 업로드 응답이 JSON 이 아니다', { cause });
    });

    const parsed = uploadResponseSchema.safeParse(payload);
    if (!parsed.success) {
      // 🔴 여기서 끊는다. 통과시키면 `undefined` 가 DB 관문까지 흘러가 훨씬 나중에,
      // 훨씬 이상한 모양으로 터진다.
      throw new PinataError(
        `Pinata 업로드 응답 형식 불일치 — ${z
          .prettifyError(parsed.error)
          .slice(0, ERROR_BODY_CHARS)}`,
      );
    }

    return { cid: parsed.data.data.cid, id: parsed.data.data.id };
  }

  /**
   * 파일을 지운다. **이미 없으면 성공으로 본다.**
   *
   * ## 404 만 삼킨다
   *
   * 삭제는 *"그 파일이 없기를 바라는 것"* 이고 이미 없으면 목적이 달성된 것이다. 경합 정리
   * 경로에서 두 번 불릴 수 있어 더 그렇다.
   *
   * 🔴 **그 외는 던진다.** 401(토큰 만료)·429(한도)까지 조용히 넘기면 **정리가 안 되고
   * 있다는 사실 자체를 모른다** — 무료 한도(파일 500개)가 쓰레기로 차는 길이다.
   */
  async remove(fileId: string): Promise<void> {
    const url = `${DELETE_URL_PREFIX}${encodeURIComponent(fileId)}`;

    const response = await this.send(url, '삭제', { method: 'DELETE' });

    if (response.status === 404) return;
    if (!response.ok) {
      throw await this.httpError(response, '삭제', url);
    }
  }

  /**
   * 타임아웃을 걸어 호출한다. **응답 상태는 보지 않는다** — 호출자가 본다.
   *
   * `AbortSignal.timeout` 이 발화하면 `fetch` 가 거절하므로 연결 실패와 같은 자리에서
   * 잡힌다. 둘의 대응이 같아서 나누지 않는다(AI 어댑터와 같은 판단).
   *
   * ⚠️ `catch` 가 **`init` 을 메시지에 넣지 않는다.** 넣으면 헤더의 토큰이 함께 찍힌다.
   */
  private async send(
    url: string,
    label: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        headers: { Authorization: `Bearer ${this.jwt}` },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (cause) {
      throw new PinataError(
        `Pinata ${label} 호출이 닿지 못했다 — ${url} (timeout ${this.timeoutMs}ms) ${String(cause)}`,
        { cause },
      );
    }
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
  ): Promise<PinataError> {
    const body = await response.text().catch(() => '');
    return new PinataError(
      `Pinata ${label} 실패 — HTTP ${response.status} ${url} ${body.slice(0, ERROR_BODY_CHARS)}`,
    );
  }
}
