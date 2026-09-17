/**
 * @file ai-retry.ts
 * @description AI 호출 하나를 지수 백오프로 다시 시도한다 (S15P21A503-546).
 *
 * ## 왜 클래스도 provider 도 아닌가
 *
 * 상태가 없고 주입할 의존성도 없다. 부르는 쪽(수집 잡)이 이미 `AiPort` 를 주입받고 있고,
 * 여기서 필요한 것은 *"몇 번 · 얼마 간격"* 두 숫자뿐이다. 그 둘은 부르는 쪽이 env 에서
 * 읽어 넘긴다 — **재시도 정책은 클라이언트가 아니라 부르는 쪽의 것**이기 때문이다.
 *
 * 챗봇(`askQuestion`)이 그 이유다. 어댑터 안에 재시도를 넣으면 **사용자가 화면에서 기다리는
 * 요청의 상한이 3배가 된다.** 수집 잡은 자정에 도는 배치라 몇 분을 더 써도 되지만 챗봇은
 * 아니다. 같은 포트를 두 성격이 공유하므로, 정책은 부르는 자리에서 고른다.
 *
 * ## 무엇을 재시도하고 무엇을 안 하나
 *
 * **`AiError` 만 재시도한다.** `AiError` 는 연결 실패·타임아웃·5xx·응답 형식 불일치를
 * 구분하지 않는데(`ai.port.ts` 의 `AiError` 주석 — *"대응이 전부 같다"*), 그 넷은 전부
 * *"다시 불러 볼 값이 있는"* 실패다. 404(모르는 팀명)처럼 다시 불러도 같을 실패가 섞여
 * 있지만, 상한이 3회라 대가가 작고 분류를 새로 만드는 대가가 더 크다.
 *
 * 🔴 **그 밖의 예외는 첫 시도에서 그대로 던진다.** 부르는 쪽에서 이런 것들이 섞여 온다.
 *
 * | | 다시 부르면 |
 * |---|---|
 * | zod 파싱 실패 (`ZodError`) | 같은 값이 같은 자리에서 또 깨진다 |
 * | `P2002` (이미 저장됨) | 중복이 중복인 것은 변하지 않는다 |
 * | 프로그래밍 오류 (`TypeError` 등) | 세 번 반복되고 원인만 늦게 드러난다 |
 */

import { AiError } from './ai.port';

/** 한 AI 호출의 인내심. */
export interface AiRetryOptions {
  /** 최대 시도 횟수. `1` 이면 재시도하지 않는다 */
  maxAttempts: number;
  /** 첫 재시도까지의 대기 (ms). 시도마다 2배가 된다 */
  baseDelayMs: number;
}

/**
 * `call` 을 최대 `maxAttempts` 번 시도한다.
 *
 * 대기는 `baseDelayMs × 2^(n-1)` 이다. **지터를 넣지 않는다** — 부르는 쪽이 경기를 순차로
 * 도는 단일 프로세스라 같은 순간에 재시도가 겹칠 상대가 없다.
 *
 * @param call 시도할 AI 호출
 * @param options 시도 횟수와 간격
 * @param onRetry 재시도 직전에 부른다. 로그를 남기는 자리다
 * @returns 성공한 시도의 결과
 * @throws 마지막 시도의 `AiError`, 또는 재시도 대상이 아닌 예외를 첫 시도에서 그대로
 */
export async function retryAiCall<T>(
  call: () => Promise<T>,
  options: AiRetryOptions,
  onRetry?: (attempt: number, delayMs: number, error: AiError) => void,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof AiError) || attempt >= options.maxAttempts) {
        throw error;
      }

      const delayMs = options.baseDelayMs * 2 ** (attempt - 1);
      onRetry?.(attempt, delayMs, error);
      await sleep(delayMs);
    }
  }
}

/** 재시도 사이의 대기. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
