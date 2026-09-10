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
  /**
   * **확정 경계** — 이 번호 이하의 블록은 확정으로 본다.
   *
   * 어디서 온 값인지는 이 함수가 알지 않는다. 어댑터가 두 방식 중 하나로 구한다
   * (S15P21A503-430).
   *
   * | 노드 | 경계 |
   * |---|---|
   * | `finalized` 태그 지원 | 그 태그가 가리키는 블록 번호 — **체인이 준 보증** |
   * | 미지원 (폴백) | `최신 − CHAIN_CONFIRMATIONS` — 우리가 정한 추측 |
   *
   * 폴백 식이 옛 규칙과 **정확히 같다**: `깊이 ≥ 확인 수` ⟺ `번호 ≤ 최신 − 확인 수`.
   * 그래서 두 방식을 이 숫자 하나로 접어도 폴백 노드의 판정 결과는 달라지지 않는다.
   */
  finalityBoundary: bigint;
}

/**
 * 관측한 블록의 최종 확정 여부를 판정한다.
 *
 * 규칙은 두 단계다.
 *
 * 1. **해시가 다르면 즉시 `REORGED`** — 경계와 무관하다. 그 높이에 다른 블록이 있다는 것은
 *    기록된 블록이 체인에서 빠졌다는 뜻이고, 블록이 아무리 쌓여도 되살아나지 않는다.
 * 2. 해시가 같으면 확정 경계와 견준다. 경계 이하면 `FINAL`, 넘으면 `PENDING`.
 *
 * ⚠️ **`finalized` 노드에서도 1번을 건너뛰지 않는다** (S15P21A503-430 요구사항 4).
 * 경계가 결정적이라는 것은 *"경계 이하는 뒤집히지 않는다"* 는 뜻이지 *"우리가 기록한 해시가
 * 그 블록의 것이 맞다"* 는 뜻이 아니다. 관측이 경계 위에서 이뤄졌다면 그 사이에 뒤집혔을 수
 * 있고, 그것을 잡는 것이 해시 대조다.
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
  const { blockNumber, recordedHash, currentHash, finalityBoundary } = facts;

  // 해시 비교는 대소문자를 무시한다. 노드와 기록 시점의 표기가 다를 수 있고, 그 차이를
  // 재조직으로 오판하면 정상 충전이 영구 보류된다.
  if (recordedHash.toLowerCase() !== currentHash.toLowerCase()) {
    return 'REORGED';
  }

  return blockNumber <= finalityBoundary ? 'FINAL' : 'PENDING';
}
