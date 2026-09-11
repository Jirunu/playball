/**
 * @file getlogs-range.ts
 * @description `eth_getLogs` 응답 상한 거절을 만나면 조회 범위를 반으로 갈라 다시 묻는다 (S15P21A503-456).
 *
 * ## 왜 별도 모듈인가
 *
 * 어댑터 메서드 안에 재귀를 넣으면 검증할 때 `JsonRpcProvider` 를 통째로 흉내 내야 한다.
 * 조회 한 번을 콜백으로 받으면 **재귀 규칙과 상한 판정만 따로** 볼 수 있고, 어댑터 스펙은
 * *"배선이 됐는가"* 만 보면 된다.
 */

import type { Logger } from '@nestjs/common';

/**
 * 반분 재귀의 기본 깊이 상한.
 *
 * `INDEXER_BATCH_BLOCKS` 기본값 500 을 6번 나누면 한 구간이 약 7블록이다. 공개 RPC 의
 * 상한이 보통 *"결과 10,000건"* · *"범위 2,000블록"* 수준이라 한두 번이면 통과하고,
 * 7블록까지 좁히고도 안 되면 *"이 노드로는 안 된다"* 로 보는 것이 사실에 가깝다.
 *
 * ⚠️ **이 값이 폭주의 상한이기도 하다.** 상한이 아닌 오류를 상한으로 잘못 봤을 때 헛
 * 호출은 이진 트리 노드 수(`2^(깊이+1) − 1`)로 묶인다.
 */
export const DEFAULT_MAX_HALVING_DEPTH = 6;

/**
 * 명백한 네트워크·소켓 장애 코드. **이것들은 상한으로 보지 않는다.**
 *
 * 🔴 죽은 노드에 범위를 쪼개 가며 다시 묻는 것은 순수한 낭비다. `classifyEthersError` 가
 * 이 코드들을 `CHAIN_UNREACHABLE` 로 옮기는데, 그 분류를 그대로 반분 조건에 쓰면 **노드가
 * 죽었을 때도 범위를 쪼갠다** — 그래서 이 모듈은 그 함수를 재사용하지 않고 먼저 쳐낸다.
 */
const NETWORK_FAILURE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ETIMEDOUT',
  'NETWORK_ERROR',
  'TIMEOUT',
]);

/**
 * 상한 거절을 알리는 JSON-RPC 오류 코드.
 *
 * `-32005` 는 Infura·Alchemy 의 *limit exceeded* 다. 일부 노드는 범위 초과를 잘못된
 * 파라미터(`-32602`)나 잘못된 요청(`-32600`)으로 답한다.
 */
const LIMIT_RPC_CODES = new Set([-32005, -32602, -32600]);

/**
 * 상한 거절 메시지에 흔히 들어가는 문구. **짧게 유지한다.**
 *
 * 길어질수록 상한이 아닌 오류를 삼킬 확률이 오른다. 문구를 더하려면 실제로 그 문구를 준
 * 노드를 확인하고 더한다.
 */
const LIMIT_MESSAGE_KEYWORDS = [
  'more than', // "query returned more than 10000 results"
  'block range', // "block range is too wide", "exceeds max block range"
  'response size', // "response size exceeded"
  'limit exceeded',
  'range too large',
];

/** 오류 객체에서 문자열 속성을 안전하게 꺼낸다. */
function readString(source: unknown, key: string): string | undefined {
  if (typeof source !== 'object' || source === null) return undefined;
  const value = (source as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

/** 오류 객체에서 중첩된 값을 안전하게 꺼낸다. */
function readNested(source: unknown, key: string): unknown {
  if (typeof source !== 'object' || source === null) return undefined;
  return (source as Record<string, unknown>)[key];
}

/**
 * 이 오류가 *"결과가 너무 많다"* 또는 *"범위가 너무 넓다"* 인가.
 *
 * ## 🔴 넓게 보되, 네트워크 장애는 먼저 쳐낸다
 *
 * 틀렸을 때의 대가가 **비대칭**이라 이렇게 정했다.
 *
 * | 오판 | 결과 |
 * |---|---|
 * | 상한인데 못 알아봄 | **지금과 같다** — 영구 정지. 잃을 것이 없다 |
 * | 상한이 아닌데 상한으로 봄 | 헛 호출 몇 번 뒤 던진다. {@link DEFAULT_MAX_HALVING_DEPTH} 가 그 대가를 묶는다 |
 *
 * 그래서 코드와 문구 중 **하나라도 맞으면** 상한으로 본다. 다만 그 관대함이 죽은 노드까지
 * 덮으면 안 되므로 {@link NETWORK_FAILURE_CODES} 를 먼저 배제한다.
 *
 * @param error 조회가 던진 오류
 * @returns 범위를 나눠 다시 물어볼 만한 거절이면 true
 */
export function isRangeTooLargeError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;

  // ① 죽은 노드에는 다시 묻지 않는다.
  const ethersCode = readString(error, 'code');
  if (ethersCode !== undefined && NETWORK_FAILURE_CODES.has(ethersCode)) {
    return false;
  }

  // ② JSON-RPC 코드. ethers 는 노드가 준 원본을 `error` 또는 `info.error` 에 담는다.
  const inner = readNested(error, 'error');
  const infoInner = readNested(readNested(error, 'info'), 'error');
  const candidates = [
    readNested(inner, 'code'),
    readNested(infoInner, 'code'),
    readNested(error, 'code'),
  ];
  if (candidates.some((c) => typeof c === 'number' && LIMIT_RPC_CODES.has(c))) {
    return true;
  }

  // ③ 문구. 여러 자리에 흩어져 오므로 모아서 한 번에 본다.
  const message = [
    readString(error, 'message'),
    readString(error, 'shortMessage'),
    readString(inner, 'message'),
    readString(infoInner, 'message'),
  ]
    .filter((m): m is string => m !== undefined)
    .join(' ')
    .toLowerCase();

  return LIMIT_MESSAGE_KEYWORDS.some((keyword) => message.includes(keyword));
}

/**
 * 상한에 걸리면 범위를 반으로 갈라 다시 묻고, 결과를 이어 붙인다.
 *
 * ## 분기
 *
 * | 상황 | 동작 |
 * |---|---|
 * | 성공 | 그대로 돌려준다 — **평시에는 조회가 한 번뿐이다** |
 * | 상한 + 나눌 수 있음 | 왼쪽 → 오른쪽 **순차** 재귀 |
 * | 상한 + `from === to` | 🔴 던진다. 한 블록은 더 못 쪼갠다 |
 * | 상한 + 깊이 도달 | 🔴 어디까지 좁혔는지 남기고 던진다 |
 * | 그 밖의 오류 | 🔴 **즉시** 던진다. 나누지 않는다 |
 *
 * ## 왜 `Promise.all` 이 아니라 순차인가
 *
 * 1. 결과가 블록 순서대로 쌓인다 (호출자가 정렬하더라도, 뒤집힌 배열을 돌려주는 것은 그
 *    자체로 놀랍다)
 * 2. **이미 거절한 노드에 동시 부하를 두 배로 주지 않는다**
 * 3. 왼쪽이 깊이 초과로 던지면 오른쪽은 아예 부르지 않는다
 *
 * ## 부분 성공을 돌려주지 않는다
 *
 * 오른쪽이 실패하면 왼쪽 결과까지 버리고 던진다. 절반만 돌려주면 호출자는 그것이 전부인
 * 줄 알고 **커서를 전진시킨다** — 그 구간의 이벤트가 조용히 사라진다.
 *
 * @param fetch 한 구간을 조회하는 함수
 * @param from 시작 블록 (포함)
 * @param to 끝 블록 (포함)
 * @param maxDepth 반분 깊이 상한
 * @param depth 현재 깊이 (재귀 내부용)
 * @param logger 있으면 반분·소진을 남긴다
 * @returns 모든 구간의 결과를 블록 순서로 이어 붙인 배열
 */
export async function fetchLogsByHalving<T>(
  fetch: (from: bigint, to: bigint) => Promise<T[]>,
  from: bigint,
  to: bigint,
  maxDepth: number = DEFAULT_MAX_HALVING_DEPTH,
  depth = 0,
  logger?: Logger,
): Promise<T[]> {
  if (from > to) return [];

  try {
    return await fetch(from, to);
  } catch (error) {
    // 🔴 상한이 아니면 나누지 않는다. 이 한 줄이 죽은 노드 폭주를 막는다.
    if (!isRangeTooLargeError(error)) throw error;

    if (from === to || depth >= maxDepth) {
      logger?.error(
        `getLogs 반분을 더 진행할 수 없다 (깊이 ${depth}/${maxDepth}) — ` +
          `[${from}, ${to}] ${to - from + 1n}블록에서도 상한 거절. ` +
          `INDEXER_BATCH_BLOCKS 를 낮추는 것을 검토하라.`,
      );
      throw error;
    }

    const mid = from + (to - from) / 2n;

    logger?.warn(
      `getLogs 상한 거절 — [${from}, ${to}] (깊이 ${depth}) 를 ` +
        `[${from}, ${mid}] · [${mid + 1n}, ${to}] 로 나눠 다시 묻는다.`,
    );

    const left = await fetchLogsByHalving(
      fetch,
      from,
      mid,
      maxDepth,
      depth + 1,
      logger,
    );
    const right = await fetchLogsByHalving(
      fetch,
      mid + 1n,
      to,
      maxDepth,
      depth + 1,
      logger,
    );

    return [...left, ...right];
  }
}
