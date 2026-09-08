/**
 * @file 최종 확정 판정 규칙
 * @description 관측한 블록과 현재 체인 상태를 비교해 확정 여부를 결정하는 순수 함수. 판정 규칙의 유일한 정의 위치다.
 */

import type { Finality } from './finality.port';

/** 판정에 필요한 사실들. 조회는 어댑터가 하고, 해석은 이 파일이 한다. */
export interface FinalityFacts {
  /** 판정 대상 블록 번호 */
  blockNumber: bigint;
  /** 관측 당시 기록한 블록 해시 */
  recordedHash: string;
  /** 지금 그 높이에 있는 블록의 해시 */
  currentHash: string;
  /** 체인의 최신 블록 번호 */
  latestBlockNumber: bigint;
  /** 확정으로 볼 확인 수 (`CHAIN_CONFIRMATIONS`) */
  confirmations: number;
}

/**
 * 관측한 블록의 최종 확정 여부를 판정한다.
 *
 * 규칙은 두 단계다.
 *
 * 1. **해시가 다르면 즉시 `REORGED`** — 깊이와 무관하다. 그 높이에 다른 블록이 있다는 것은
 *    기록된 블록이 체인에서 빠졌다는 뜻이고, 확인 수가 아무리 쌓여도 되살아나지 않는다.
 * 2. 해시가 같으면 깊이를 본다. 확인 수를 채우면 `FINAL`, 모자라면 `PENDING`.
 *
 * ⚠️ **`UNKNOWN` 은 이 함수가 돌려주지 않는다.** 그것은 *"사실을 얻지 못했다"* 는 뜻이라
 * 판정이 아니라 조회의 결과이고, 어댑터가 인자를 채우지 못한 시점에 결정된다.
 *
 * @param facts - 조회로 얻은 사실들
 * @returns `FINAL` · `PENDING` · `REORGED` 중 하나
 */
export function decideFinality(
  facts: FinalityFacts,
): Exclude<Finality, 'UNKNOWN'> {
  const { blockNumber, recordedHash, currentHash, latestBlockNumber } = facts;

  // 해시 비교는 대소문자를 무시한다. 노드와 기록 시점의 표기가 다를 수 있고, 그 차이를
  // 재조직으로 오판하면 정상 충전이 영구 보류된다.
  if (recordedHash.toLowerCase() !== currentHash.toLowerCase()) {
    return 'REORGED';
  }

  const depth = latestBlockNumber - blockNumber;
  return depth >= BigInt(facts.confirmations) ? 'FINAL' : 'PENDING';
}
