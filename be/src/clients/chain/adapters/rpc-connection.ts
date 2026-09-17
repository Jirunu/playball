/**
 * @file rpc-connection.ts
 * @description RPC 연결의 타임아웃과 재시도 상한을 한 자리에서 정한다 (S15P21A503-455, 감사 CHN-08).
 *
 * ## 왜 별도 모듈인가
 *
 * `JsonRpcProvider` 를 만드는 곳이 **넷**이다(체인 조회·확정 판정·관리자 전송·릴레이어
 * 전송). 값을 각자 들면 한쪽만 고쳐도 아무도 모른다 — `ethers-error.ts` 가 정확히 그
 * 이유로 만들어졌고, 감사가 근본 원인 A 로 묶은 🔴 8건이 거기서 나왔다.
 *
 * ## 왜 `FetchRequest` 인가
 *
 * 타임아웃은 `JsonRpcApiProviderOptions` 가 **아니라** `FetchRequest` 에 있다. URL 을
 * 문자열로 넘기면 손댈 방법이 없어, ethers 기본값이 그대로 정책이 됐다.
 *
 * ```js
 * // ethers 6.17.0 · utils/fetch.js
 * const MAX_ATTEMPTS = 12;
 * this.#timeout = 300000;   // 5분
 * ```
 *
 * ## `timeout` 은 재시도 전체의 마감시각이다
 *
 * ```js
 * send() { return this.#send(0, getTime() + this.timeout, …); }   // 한 번 계산
 * async #send(attempt, expires, …) {
 *   if (attempt >= maxAttempts) { … }
 *   assert(getTime() <= expires, "timeout", "TIMEOUT", …);
 * }
 * ```
 *
 * `expires` 를 진입 시 한 번 계산하고 모든 재시도가 그 마감을 공유한다. **그래서 이 값
 * 하나가 "한 RPC 호출이 재시도까지 포함해 최대 얼마"를 정한다.**
 *
 * ⚠️ **틱 전체를 묶지는 않는다.** 한 틱이 RPC 를 순차로 여러 번 부르면 그만큼 곱해진다
 * (`recoverStrandedBets` 는 최대 20회). 그 예산은 이 티켓의 범위 밖이다.
 */

import { FetchRequest } from 'ethers';

/** 한 RPC 연결의 인내심. */
export interface RpcConnectionOptions {
  /** 한 호출이 재시도까지 포함해 기다릴 최대 시간 (ms) */
  timeoutMs: number;
  /** 최대 시도 횟수. `1` 이면 재시도하지 않는다 */
  maxAttempts: number;
  /**
   * 429 재시도 대기의 기준값 (ms). 시도마다 2배가 된다. 생략하면
   * {@link DEFAULT_BACKOFF_BASE_MS}.
   */
  backoffBaseMs?: number;
  /** 한 번의 대기 상한 (ms). 생략하면 {@link DEFAULT_BACKOFF_CAP_MS} */
  backoffCapMs?: number;
}

/**
 * 429 재시도의 첫 대기 기준 (ms).
 *
 * **Alchemy 의 제한이 *초당* 300 CU 다.** 재시도가 의미를 가지려면 다음 1초 창으로
 * 넘어가야 하므로 1초를 기준으로 잡았다. env 로 빼지 않은 것은 의도다 — 바꿀 사람이
 * 없는 값에 설정 키를 만들지 않는다(CLAUDE.md §2-2). 테스트는 인자로 주입한다.
 */
const DEFAULT_BACKOFF_BASE_MS = 1_000;

/**
 * 한 번의 대기 상한 (ms).
 *
 * ⚠️ **`timeoutMs` 안에서 골라야 한다.** 대기도 `expires` 마감을 함께 쓰기 때문이다.
 * 읽기 기본값으로 계산하면 — 시도 3회이므로 대기는 두 번(attempt 0·1)이고
 * 최악이 `1,000 + 2,000 = 3,000ms` 다. 읽기 마감 10,000ms 안에 요청 3회가 들어간다.
 */
const DEFAULT_BACKOFF_CAP_MS = 4_000;

/**
 * **읽기** 기본값 — 조회는 실패해도 다음 틱이 다시 읽으면 그만이라 짧게 끊는다.
 *
 * 인덱서 폴링 주기가 3초다. 그 몇 배 안쪽이어야 정체된 노드가 틱을 오래 붙잡지 않는다.
 */
export const DEFAULT_READ_RPC_OPTIONS: Readonly<RpcConnectionOptions> = {
  timeoutMs: 10_000,
  maxAttempts: 3,
};

/**
 * **쓰기** 기본값 — 읽기보다 관대하고, **재시도하지 않는다.**
 *
 * 🔴 전송 중 타임아웃은 *"실패"* 가 아니라 **"갔는지 모른다"** 다. `classifyEthersError` 가
 * 그것을 `CHAIN_UNREACHABLE` 로 옮기는데, 그 값은 `RESTORE_ON`·`FAIL_LEDGER_ON` 어디에도
 * 없어 원장 줄이 미결로 남아 복구 루틴을 기다린다. **짧게 잡으면 "느린 성공"을 "모르는
 * 상태"로 바꾼다** — 그건 개선이 아니다.
 *
 * 🔴 `maxAttempts: 1` 인 이유는 더 분명하다. ethers 의 재시도는 스로틀(429) 응답에 걸리는데,
 * 노드가 `eth_sendRawTransaction` 을 **받고 나서** 429 를 주면 같은 서명본을 다시 보낸다.
 * 이 저장소는 그 지점에서 여러 번 데었다(`mintRawTx` 의 이중 민팅 주석, S15P21A503-479 의
 * 논스 겹침). **재전송은 원장을 보고 판단하는 복구 루틴의 일**이지 HTTP 계층이 몰래 할
 * 일이 아니다.
 *
 * ✅ S15P21A503-608 이 `retryFunc` 을 붙였지만 **이 값은 그대로 1 이다.** 그 훅은 상한에
 * 도달하면 기다리지도 않고 `false` 를 주므로, 상한 1 에서는 **두 번째 요청이 나가지
 * 않는다.** `rpc-connection.spec.ts` 의 `hits === 1` 이 그것을 실측한다.
 */
export const DEFAULT_WRITE_RPC_OPTIONS: Readonly<RpcConnectionOptions> = {
  timeoutMs: 30_000,
  maxAttempts: 1,
};

/**
 * `Retry-After` 헤더를 밀리초로 읽는다. **초 단위다** (RFC 9110 §10.2.3).
 *
 * 🔴 **ethers 는 이것을 밀리초로 읽는다** — `delay = parseInt(retryAfter)` 뒤에
 * `setTimeout(resolve, delay)` 다. 즉 `Retry-After: 1` 에 **1ms** 를 기다리고, 그 값이
 * 계산된 백오프를 **덮어쓴다.** 서버가 친절할수록 더 빨리 다시 때리는 셈이다.
 *
 * ethers 가 인식하는 형태(`^[1-9][0-9]*$`)만 받는다. HTTP-date 형식은 다루지 않는다 —
 * 레이트리밋 응답에서 그 형태를 쓰는 게이트웨이를 본 적이 없고, 안 맞으면 `null` 이
 * 나와 지수 백오프로 떨어질 뿐이라 누락이 파괴적이지 않다.
 *
 * @returns 밀리초, 또는 헤더가 없거나 형식이 다르면 `null`
 */
function parseRetryAfterMs(header: unknown): number | null {
  if (typeof header !== 'string' || !/^[1-9][0-9]*$/.test(header)) return null;
  return Number(header) * 1_000;
}

/**
 * `attempt` 번째 재시도 전에 기다릴 시간.
 *
 * ## 🔴 ethers 의 공식이 0 으로 붕괴한다
 *
 * ```js
 * delay = slotInterval * Math.trunc(Math.random() * Math.pow(2, attempt));
 * ```
 *
 * `attempt` 가 0 이면 `trunc(0.0‥0.99)` 라 **항상 0** 이다. 1 이면 0 또는 1. 즉 읽기
 * 3회가 최악의 경우 **250ms 안에 전부 나간다** — Alchemy 의 제한이 *초당* 이므로 세 번
 * 다 같은 창에 들어가 세 번 다 429 를 받는다. 재시도가 있는데 아무 일도 안 하는 셈이다.
 *
 * ## 그래서 절반은 고정, 절반만 지터다
 *
 * `capped/2 + random × capped/2` — 범위가 `[capped/2, capped)` 라 **0 이 될 수 없고**
 * 상한도 넘지 않는다. 고정 절반이 *"다음 창까지 확실히 기다린다"* 를 보장하고, 지터
 * 절반이 동시에 실패한 요청들을 흩는다.
 *
 * 🔴 **지터가 필요한 이유는 `ai-retry.ts` 와 반대다.** 그쪽은 *"부르는 쪽이 경기를 순차로
 * 도는 단일 프로세스라 겹칠 상대가 없다"* 며 지터를 뺐다. 여기는 인덱서·릴레이어·확정
 * 판정 워커가 **동시에** 같은 노드를 두드린다 — 지터가 없으면 셋이 같은 시각에 다시 몰려
 * 재시도가 레이트리밋을 재생산한다.
 */
function calculateBackoffMs(
  attempt: number,
  retryAfterHeader: unknown,
  options: RpcConnectionOptions,
): number {
  const capMs = options.backoffCapMs ?? DEFAULT_BACKOFF_CAP_MS;

  // 서버가 직접 알려 준 값이 우리 추측보다 낫다. 다만 상한은 지킨다.
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
  if (retryAfterMs !== null) return Math.min(retryAfterMs, capMs);

  const baseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
  const capped = Math.min(baseMs * 2 ** attempt, capMs);

  return capped / 2 + Math.random() * (capped / 2);
}

/** 재시도 사이의 대기. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 타임아웃과 429 재시도 정책이 걸린 RPC 연결을 만든다.
 *
 * `JsonRpcProvider` 의 첫 인자로 문자열 대신 이것을 넘긴다.
 *
 * ## 🔴 대기를 ethers 에 맡기지 않는다 (S15P21A503-608)
 *
 * `retryFunc` 은 429 마다 불리고 `false` 를 주면 재시도를 멈춘다. `true` 를 주기 **전에**
 * 우리가 직접 기다리면 {@link calculateBackoffMs} 의 0 붕괴 문제와
 * {@link parseRetryAfterMs} 의 초/ms 오독을 **둘 다** 비켜 간다.
 *
 * `slotInterval: 0` 이 ethers 의 추가 대기를 0 으로 만든다(`0 × trunc(...) = 0`).
 *
 * ⚠️ **`Retry-After` 경로만은 못 막는다.** 헤더가 있으면 ethers 가 우리 대기 위에
 * `parseInt(Retry-After)` **밀리초**를 더한다. 지우려 해도 안 된다 —
 * `FetchResponse` 의 게터가 매번 사본을 준다(`get headers() { return Object.assign({}, …) }`)
 * 고 `#headers` 는 private 다. 다만 초를 ms 로 읽는 그 버그 덕분에 `Retry-After: 1` 이
 * **1ms** 라 실질적으로 무해하다.
 *
 * ## 🔴 상한에 닿으면 기다리지 않고 `false` 를 준다
 *
 * 두 가지를 동시에 한다.
 *
 * 1. **마지막 요청 뒤에 헛되이 기다리지 않는다.**
 * 2. **429 라는 사실을 살려 보낸다.** ethers 가 자기 루프에서 상한을 만나면
 *    `makeServerError(...)` 로 상태코드를 **599** 로 바꿔 버린다. `false` 로 먼저
 *    빠져나오면 원본 429 응답이 그대로 올라가고, `assertOk()` 가 그것을
 *    `error.response.statusCode` 에 실어 던진다 — `ethers-error.ts` 가 그 값으로
 *    `RATE_LIMITED` 를 가려낸다.
 *
 * @param rpcUrl 노드 엔드포인트
 * @param options 인내심 설정
 * @returns 설정이 실린 `FetchRequest`
 */
export function createRpcConnection(
  rpcUrl: string,
  options: RpcConnectionOptions,
): FetchRequest {
  const request = new FetchRequest(rpcUrl);

  request.timeout = options.timeoutMs;
  request.setThrottleParams({
    maxAttempts: options.maxAttempts,
    slotInterval: 0,
  });

  request.retryFunc = async (_req, response, attempt) => {
    if (attempt + 1 >= options.maxAttempts) return false;

    await sleep(
      calculateBackoffMs(attempt, response.headers['retry-after'], options),
    );

    return true;
  };

  return request;
}
