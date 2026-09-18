import { PinataError } from '../pinata.port';
import { HttpPinataAdapter } from './http-pinata.adapter';

// 🔴 **외부 호출을 한 건도 내지 않는다** (S15P21A503-716 완료 기준 5).
//
// 전역 `fetch` 를 통째로 가로챈다 — `http-ai.adapter.spec.ts` 와 같은 방식이다. 실제 Pinata
// 에 붙는 검증은 토큰이 필요하고 한도(파일 500개)를 소모하므로 자동 테스트에 둘 수 없다.

/** 실제 토큰처럼 생긴 문자열. 아래 "메시지에 안 샌다" 테스트가 이 값을 찾는다. */
const JWT = 'eyJhbGciOiJIUzI1NiJ9.test-secret-do-not-log.signature';
const TIMEOUT_MS = 30_000;

const IMAGE = new Uint8Array([0x89, 0x50, 0x4e, 0x47]); // PNG 매직넘버
const FILE_NAME = '42.png';

type FetchCall = { url: string; init: RequestInit };

/**
 * `fetch` 의 첫 인자는 세 모양이다. `String()` 으로 뭉개면 `Request` 가
 * `[object Request]` 가 되어 URL 단언이 조용히 무의미해진다.
 */
function toUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function mockFetch(impl: (call: FetchCall) => Promise<Response> | Response): {
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const call = { url: toUrl(input), init: init ?? {} };
      calls.push(call);
      return Promise.resolve(impl(call));
    });
  return { calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const adapter = (): HttpPinataAdapter => new HttpPinataAdapter(JWT, TIMEOUT_MS);

const UPLOAD_OK = {
  data: { cid: 'bafybeihgxdzljxb26q6nf3r3eif', id: '349f1bb2-5d59-4cab-9966' },
};

describe('HttpPinataAdapter', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('upload', () => {
    /**
     * 🔴 **이 한 줄이 완료 기준 1 이다.**
     *
     * Pinata 의 기본값이 `private` 이라 이 필드를 빠뜨리면 **업로드는 성공하는데 게이트웨이로
     * 읽히지 않는다.** 예외도 경고도 없고 **화면에서야 드러난다** — 그래서 코드가 아니라
     * 테스트가 지켜야 하는 값이다 (`pinata_integration.md` §3).
     */
    it('🔴 network=public 으로 보낸다 — 빠뜨리면 게이트웨이로 못 읽는다', async () => {
      const { calls } = mockFetch(() => jsonResponse(UPLOAD_OK));

      await adapter().upload(IMAGE, FILE_NAME);

      const body = calls[0]?.init.body;
      expect(body).toBeInstanceOf(FormData);
      expect((body as FormData).get('network')).toBe('public');
    });

    it('업로드 URL 과 메서드가 문서와 같다', async () => {
      const { calls } = mockFetch(() => jsonResponse(UPLOAD_OK));

      await adapter().upload(IMAGE, FILE_NAME);

      expect(calls[0]?.url).toBe('https://uploads.pinata.cloud/v3/files');
      expect(calls[0]?.init.method).toBe('POST');
    });

    it('파일을 준 이름으로 담아 보낸다', async () => {
      const { calls } = mockFetch(() => jsonResponse(UPLOAD_OK));

      await adapter().upload(IMAGE, FILE_NAME);

      const file = (calls[0]?.init.body as FormData).get('file');
      expect(file).toBeInstanceOf(File);
      expect((file as File).name).toBe(FILE_NAME);
      expect((file as File).size).toBe(IMAGE.byteLength);
    });

    /** 🔴 완료 기준 2 — 하나만 챙기면 나중에 그 파일을 지울 수 없다. */
    it('🔴 cid 와 파일 id 를 함께 돌려준다', async () => {
      mockFetch(() => jsonResponse(UPLOAD_OK));

      await expect(adapter().upload(IMAGE, FILE_NAME)).resolves.toEqual({
        cid: 'bafybeihgxdzljxb26q6nf3r3eif',
        id: '349f1bb2-5d59-4cab-9966',
      });
    });

    it('타임아웃 신호를 걸고 부른다', async () => {
      const { calls } = mockFetch(() => jsonResponse(UPLOAD_OK));

      await adapter().upload(IMAGE, FILE_NAME);

      expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
    });

    it('HTTP 오류면 PinataError 로 던진다', async () => {
      mockFetch(() => jsonResponse({ error: 'unauthorized' }, 401));

      await expect(adapter().upload(IMAGE, FILE_NAME)).rejects.toThrow(
        PinataError,
      );
    });

    it('연결 자체가 실패해도 PinataError 로 던진다', async () => {
      mockFetch(() => {
        throw new TypeError('fetch failed');
      });

      await expect(adapter().upload(IMAGE, FILE_NAME)).rejects.toThrow(
        PinataError,
      );
    });

    /**
     * 응답에 cid 나 id 가 없으면 **거기서 끊는다.** 통과시키면 `undefined` 가 DB 관문까지
     * 흘러가 훨씬 나중에, 훨씬 이상한 모양으로 터진다.
     */
    it('cid·id 가 없는 응답은 형식 불일치로 던진다', async () => {
      mockFetch(() => jsonResponse({ data: { cid: 'only-cid' } }));

      await expect(adapter().upload(IMAGE, FILE_NAME)).rejects.toThrow(
        PinataError,
      );
    });
  });

  describe('remove', () => {
    it('그 id 로 DELETE 를 보낸다', async () => {
      const { calls } = mockFetch(() => new Response(null, { status: 200 }));

      await adapter().remove('349f1bb2');

      expect(calls[0]?.url).toBe(
        'https://api.pinata.cloud/v3/files/public/349f1bb2',
      );
      expect(calls[0]?.init.method).toBe('DELETE');
    });

    /**
     * 🔴 **완료 기준 3.** 삭제는 *"그 파일이 없기를 바라는 것"* 이고 이미 없으면 목적이
     * 달성된 것이다. 경합 정리 경로에서 두 번 불릴 수 있어서 더 그렇다.
     */
    it('🔴 이미 지워진 파일(404)에는 던지지 않는다', async () => {
      mockFetch(() => new Response(null, { status: 404 }));

      await expect(adapter().remove('gone-already')).resolves.toBeUndefined();
    });

    /**
     * 🔴 **404 만 삼킨다.** 401(토큰 만료)·429(한도)까지 조용히 넘기면 **정리가 안 되고
     * 있다는 사실 자체를 모른다** — 무료 한도 500개가 쓰레기로 차는 길이다.
     */
    it('🔴 404 가 아닌 실패는 삼키지 않는다', async () => {
      mockFetch(() => new Response(null, { status: 401 }));

      await expect(adapter().remove('some-id')).rejects.toThrow(PinataError);
    });

    it('타임아웃 신호를 걸고 부른다', async () => {
      const { calls } = mockFetch(() => new Response(null, { status: 200 }));

      await adapter().remove('349f1bb2');

      expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
    });
  });

  /**
   * 🔴 **완료 기준 4.**
   *
   * 저장소에 비밀값 마스킹 헬퍼가 없다. 그래서 *"가린다"* 가 아니라 **"애초에 메시지에 넣지
   * 않는다"** 로 지키고, 그것을 여기서 못 박는다. 실패 메시지에 요청 객체(`init`·`headers`)를
   * 한 번이라도 실으면 이 테스트가 깨진다.
   */
  describe('🔴 PINATA_JWT 가 새지 않는다', () => {
    const leaks = async (run: () => Promise<unknown>): Promise<string> => {
      try {
        await run();
      } catch (error) {
        return error instanceof Error
          ? `${error.message} ${String(error.stack ?? '')}`
          : String(error);
      }
      throw new Error('던지지 않았다 — 이 테스트의 전제가 깨졌다');
    };

    it('업로드 실패 메시지에 토큰이 없다', async () => {
      mockFetch(() => jsonResponse({ error: 'unauthorized' }, 401));

      expect(
        await leaks(() => adapter().upload(IMAGE, FILE_NAME)),
      ).not.toContain(JWT);
    });

    it('연결 실패 메시지에 토큰이 없다', async () => {
      mockFetch(() => {
        throw new TypeError('fetch failed');
      });

      expect(
        await leaks(() => adapter().upload(IMAGE, FILE_NAME)),
      ).not.toContain(JWT);
    });

    it('삭제 실패 메시지에 토큰이 없다', async () => {
      mockFetch(() => new Response(null, { status: 500 }));

      expect(await leaks(() => adapter().remove('some-id'))).not.toContain(JWT);
    });

    /** 토큰은 헤더로는 **반드시** 나가야 한다 — 위 셋이 "아예 안 보낸다"로 통과하면 안 된다. */
    it('그래도 Authorization 헤더로는 나간다', async () => {
      const { calls } = mockFetch(() => jsonResponse(UPLOAD_OK));

      await adapter().upload(IMAGE, FILE_NAME);

      const headers = new Headers(calls[0]?.init.headers);
      expect(headers.get('authorization')).toBe(`Bearer ${JWT}`);
    });
  });
});
