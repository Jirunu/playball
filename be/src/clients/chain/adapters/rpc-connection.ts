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
}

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
 */
export const DEFAULT_WRITE_RPC_OPTIONS: Readonly<RpcConnectionOptions> = {
  timeoutMs: 30_000,
  maxAttempts: 1,
};

/**
 * 타임아웃과 재시도 상한이 걸린 RPC 연결을 만든다.
 *
 * `JsonRpcProvider` 의 첫 인자로 문자열 대신 이것을 넘긴다.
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
  request.setThrottleParams({ maxAttempts: options.maxAttempts });

  return request;
}
