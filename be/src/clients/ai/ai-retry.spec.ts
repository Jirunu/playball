/**
 * @file ai-retry.spec.ts
 * @description 재시도 대상 판별과 백오프 간격 (S15P21A503-546).
 */

import { retryAiCall } from './ai-retry';
import { AiError } from './ai.port';

const OPTIONS = { maxAttempts: 3, baseDelayMs: 2000 };

describe('retryAiCall', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('첫 시도가 성공하면 다시 부르지 않는다', async () => {
    const call = jest.fn().mockResolvedValue('ok');

    await expect(retryAiCall(call, OPTIONS)).resolves.toBe('ok');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('AiError 뒤 재시도가 성공하면 그 값을 돌려준다', async () => {
    const call = jest
      .fn()
      .mockRejectedValueOnce(new AiError('502 Bad Gateway'))
      .mockResolvedValue('ok');

    const result = retryAiCall(call, OPTIONS);
    await jest.advanceTimersByTimeAsync(2000);

    await expect(result).resolves.toBe('ok');
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('대기가 시도마다 2배가 된다', async () => {
    const call = jest.fn().mockRejectedValue(new AiError('timeout'));
    const delays: number[] = [];

    const result = retryAiCall(call, OPTIONS, (_attempt, delayMs) =>
      delays.push(delayMs),
    );
    result.catch(() => undefined); // 아래에서 따로 검증한다
    await jest.advanceTimersByTimeAsync(2000 + 4000);

    await expect(result).rejects.toThrow(AiError);
    expect(delays).toEqual([2000, 4000]);
  });

  it('시도를 소진하면 마지막 AiError 를 던진다', async () => {
    const call = jest
      .fn()
      .mockRejectedValueOnce(new AiError('첫 번째'))
      .mockRejectedValueOnce(new AiError('두 번째'))
      .mockRejectedValue(new AiError('마지막'));

    const result = retryAiCall(call, OPTIONS);
    result.catch(() => undefined);
    await jest.advanceTimersByTimeAsync(2000 + 4000);

    await expect(result).rejects.toThrow('마지막');
    expect(call).toHaveBeenCalledTimes(3);
  });

  // 🔴 재시도해도 결과가 같은 실패들이다. 삼키면 원인만 늦게 드러난다.
  it('AiError 가 아닌 예외는 첫 시도에서 그대로 던진다', async () => {
    const call = jest.fn().mockRejectedValue(new TypeError('버그'));

    await expect(retryAiCall(call, OPTIONS)).rejects.toThrow(TypeError);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('maxAttempts 가 1 이면 재시도하지 않는다', async () => {
    const call = jest.fn().mockRejectedValue(new AiError('502'));

    await expect(
      retryAiCall(call, { maxAttempts: 1, baseDelayMs: 2000 }),
    ).rejects.toThrow(AiError);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('onRetry 는 재시도 직전에만 불린다 — 마지막 실패에는 불리지 않는다', async () => {
    const call = jest.fn().mockRejectedValue(new AiError('502'));
    const onRetry = jest.fn();

    const result = retryAiCall(call, OPTIONS, onRetry);
    result.catch(() => undefined);
    await jest.advanceTimersByTimeAsync(2000 + 4000);
    await expect(result).rejects.toThrow(AiError);

    // 시도 3회 = 재시도 2회. 3회차 실패는 알릴 자리가 아니라 던질 자리다.
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenNthCalledWith(1, 1, 2000, expect.any(AiError));
  });
});
