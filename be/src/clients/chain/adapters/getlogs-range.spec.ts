import type { Logger } from '@nestjs/common';
import {
  DEFAULT_MAX_HALVING_DEPTH,
  fetchLogsByHalving,
  isRangeTooLargeError,
} from './getlogs-range';

/**
 * 반분 규칙과 상한 판정 (S15P21A503-456).
 *
 * 어댑터가 실제로 이 함수를 쓰는지는 `rpc-chain.adapter.spec.ts` 가 본다. 여기서는
 * **규칙 자체**만 본다 — provider 없이 볼 수 있는 것이 순수 함수로 뺀 이유다.
 */

/** 노드가 상한으로 거절할 때의 오류 모양. */
function limitError(message = 'query returned more than 10000 results'): Error {
  return Object.assign(new Error(message), { code: 'SERVER_ERROR' });
}

/** 조회를 흉내 내며 어떤 구간이 요청됐는지 기록한다. */
function makeFetch(behavior: (from: bigint, to: bigint) => string[] | Error) {
  const ranges: Array<[bigint, bigint]> = [];
  const fetch = (from: bigint, to: bigint): Promise<string[]> => {
    ranges.push([from, to]);
    const result = behavior(from, to);
    return result instanceof Error
      ? Promise.reject(result)
      : Promise.resolve(result);
  };
  return { fetch, ranges };
}

describe('isRangeTooLargeError — 분류를 좁힌다', () => {
  it.each([
    ['결과 건수 초과 문구', limitError()],
    ['범위 초과 문구', limitError('block range is too wide')],
    ['응답 크기 초과 문구', limitError('response size exceeded 150MB')],
    [
      'JSON-RPC -32005',
      Object.assign(new Error('bad'), { error: { code: -32005 } }),
    ],
    [
      'info.error 에 실린 -32602',
      Object.assign(new Error('bad'), { info: { error: { code: -32602 } } }),
    ],
  ])('%s 는 상한으로 본다', (_label, error) => {
    expect(isRangeTooLargeError(error)).toBe(true);
  });

  /**
   * 🔴 **죽은 노드에는 다시 묻지 않는다.**
   *
   * `classifyEthersError` 는 이 코드들을 `CHAIN_UNREACHABLE` 로 옮긴다. 그 분류를 그대로
   * 반분 조건에 쓰면 **노드가 죽었을 때도 범위를 쪼갠다** — 응답도 못 하는 노드에 최대
   * 127번 더 묻는 셈이다. 그래서 이 모듈은 그 함수를 재사용하지 않고 먼저 쳐낸다.
   */
  it.each([
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'ETIMEDOUT',
    'NETWORK_ERROR',
    'TIMEOUT',
  ])('네트워크 장애 %s 는 상한이 아니다', (code) => {
    expect(
      isRangeTooLargeError(Object.assign(new Error('끊김'), { code })),
    ).toBe(false);
  });

  it('그 밖의 오류는 상한이 아니다', () => {
    expect(isRangeTooLargeError(new Error('무슨 일인지 모르겠다'))).toBe(false);
    expect(isRangeTooLargeError(null)).toBe(false);
    expect(isRangeTooLargeError('문자열')).toBe(false);
  });
});

describe('fetchLogsByHalving', () => {
  /**
   * 평시에 조회가 늘어나면 이 기능이 비용이 된다. **상한에 걸릴 때만** 나뉘어야 한다.
   */
  it('성공하면 한 번만 부른다', async () => {
    const { fetch, ranges } = makeFetch(() => ['a', 'b']);

    await expect(fetchLogsByHalving(fetch, 1n, 500n)).resolves.toEqual([
      'a',
      'b',
    ]);
    expect(ranges).toEqual([[1n, 500n]]);
  });

  /**
   * 🔴 **완료 기준** — *"상한 거절을 만나면 조회 범위를 반으로 나눠 재귀 조회한다"*.
   */
  it('🔴 상한이면 반으로 나눠 다시 묻는다', async () => {
    const { fetch, ranges } = makeFetch((from, to) =>
      from === 1n && to === 10n ? limitError() : [`${from}-${to}`],
    );

    await fetchLogsByHalving(fetch, 1n, 10n);

    expect(ranges).toEqual([
      [1n, 10n],
      [1n, 5n],
      [6n, 10n],
    ]);
  });

  /**
   * 🔴 **반쪽만 돌려주면 이벤트를 조용히 잃는다.** 호출자는 그것이 전부인 줄 알고 커서를
   * 전진시킨다.
   */
  it('🔴 나뉜 결과를 블록 순서대로 합쳐 돌려준다', async () => {
    const { fetch } = makeFetch((from, to) =>
      from === 1n && to === 10n ? limitError() : [`${from}-${to}`],
    );

    await expect(fetchLogsByHalving(fetch, 1n, 10n)).resolves.toEqual([
      '1-5',
      '6-10',
    ]);
  });

  it('여러 단계로 나뉘어도 전부 합쳐진다', async () => {
    // 4블록보다 넓으면 계속 거절한다 → 1~8 이 네 구간으로 쪼개진다.
    const { fetch } = makeFetch((from, to) =>
      to - from + 1n > 2n ? limitError() : [`${from}-${to}`],
    );

    await expect(fetchLogsByHalving(fetch, 1n, 8n)).resolves.toEqual([
      '1-2',
      '3-4',
      '5-6',
      '7-8',
    ]);
  });

  /**
   * 🔴 이 단정이 죽은 노드 폭주를 막는다. 상한이 아닌 오류에 나누기 시작하면 응답도 못
   * 하는 노드에 트리 전체를 물어보게 된다.
   */
  it('🔴 상한이 아닌 오류는 나누지 않고 그대로 던진다', async () => {
    const { fetch, ranges } = makeFetch(() =>
      Object.assign(new Error('끊김'), { code: 'ECONNREFUSED' }),
    );

    await expect(fetchLogsByHalving(fetch, 1n, 100n)).rejects.toThrow('끊김');
    expect(ranges).toHaveLength(1);
  });

  it('한 블록에서 상한이면 더 쪼개지 않고 던진다', async () => {
    const { fetch, ranges } = makeFetch(() => limitError());

    await expect(fetchLogsByHalving(fetch, 7n, 7n)).rejects.toThrow(
      'more than',
    );
    expect(ranges).toEqual([[7n, 7n]]);
  });

  /**
   * 🔴 **깊이 상한이 폭주를 묶는다.** 상한이 아닌 오류를 상한으로 잘못 봤을 때의 대가가
   * 이 수치로 한정된다 — 그래서 판정을 넓게 잡아도 안전하다.
   *
   * ## 최악 상한과 실제 호출 수는 다르다
   *
   * 이론적 최악은 완전 이진 트리(`2^(깊이+1) − 1`)지만, **모든 구간이 계속 거절당하는
   * 경우에는 그보다 훨씬 적다.** 순차 재귀라 왼쪽 가지가 깊이를 소진해 던지는 순간 그
   * 예외가 위로 전파되어 **오른쪽 가지는 아예 불리지 않기** 때문이다 — 가장 왼쪽 경로
   * `깊이 + 1` 번만 부르고 끝난다.
   *
   * 완전 트리에 가까워지는 것은 *"일부 구간은 통과하고 일부만 거절"* 인 경우이고, 그때는
   * 헛 호출이 아니라 **실제로 필요한 조회**다.
   */
  it('🔴 깊이를 넘으면 던지고, 호출 수가 상한 안에 머문다', async () => {
    const maxDepth = 3;
    const { fetch, ranges } = makeFetch(() => limitError());

    await expect(
      fetchLogsByHalving(fetch, 1n, 1000n, maxDepth),
    ).rejects.toThrow('more than');

    // 이론적 최악 = 깊이 0..3 완전 이진 트리 = 2^4 − 1 = 15
    expect(ranges.length).toBeLessThanOrEqual(2 ** (maxDepth + 1) - 1);
    // 전부 거절이면 가장 왼쪽 경로만 탄다 — 오른쪽은 불리지 않는다.
    expect(ranges).toEqual([
      [1n, 1000n],
      [1n, 500n],
      [1n, 250n],
      [1n, 125n],
    ]);
  });

  /**
   * 🔴 **부분 성공을 돌려주지 않는다.** 왼쪽이 성공해도 오른쪽이 실패하면 전부 버리고
   * 던진다 — 절반만 주면 호출자가 커서를 전진시켜 나머지를 영영 놓친다.
   */
  it('🔴 오른쪽이 실패하면 왼쪽 결과도 돌려주지 않는다', async () => {
    const { fetch } = makeFetch((from, to) => {
      if (from === 1n && to === 10n) return limitError();
      if (from === 1n) return ['왼쪽'];
      return Object.assign(new Error('오른쪽 끊김'), { code: 'ECONNREFUSED' });
    });

    await expect(fetchLogsByHalving(fetch, 1n, 10n)).rejects.toThrow(
      '오른쪽 끊김',
    );
  });

  it('from 이 to 보다 크면 아무것도 묻지 않는다', async () => {
    const { fetch, ranges } = makeFetch(() => ['안 불려야 한다']);

    await expect(fetchLogsByHalving(fetch, 10n, 9n)).resolves.toEqual([]);
    expect(ranges).toHaveLength(0);
  });

  it('깊이를 소진하면 어디까지 좁혔는지 남긴다', async () => {
    const error = jest.fn();
    const warn = jest.fn();
    const logger = { error, warn } as unknown as Logger;
    const { fetch } = makeFetch(() => limitError());

    await expect(
      fetchLogsByHalving(fetch, 1n, 4n, 1, 0, logger),
    ).rejects.toThrow('more than');

    // 운영이 INDEXER_BATCH_BLOCKS 를 얼마로 낮출지 정할 근거가 로그에 있어야 한다.
    expect(error).toHaveBeenCalled();
    const messages = (error.mock.calls as unknown[][]).map((call) =>
      String(call[0]),
    );
    expect(messages.join(' ')).toContain('INDEXER_BATCH_BLOCKS');
  });

  it('기본 깊이 상한이 6 이다', () => {
    expect(DEFAULT_MAX_HALVING_DEPTH).toBe(6);
  });
});
