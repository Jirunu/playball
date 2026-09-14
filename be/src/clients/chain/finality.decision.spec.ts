import { decideFinality, type FinalityFacts } from './finality.decision';

/**
 * 판정 규칙의 **경계**를 본다.
 *
 * 규칙이 단순해 보여도 두 조건의 **우선순위**가 결과를 바꾼다 — 해시가 다른데 경계만 보고
 * `PENDING` 을 돌려주면 재조직이 "조금 더 기다리면 되는 상태" 로 취급되어 영구 보류된다.
 *
 * ⚠️ **경계값은 `최신 − 확인 수` 로 읽어도 되고 `finalized` 번호로 읽어도 된다**
 * (S15P21A503-430). 아래 픽스처는 옛 규칙의 `최신 105 · 확인 수 5` 와 같은 경계 100 이다 —
 * 두 식이 동치라 기대값이 전환 전후로 하나도 바뀌지 않는다.
 */

const RECORDED_HASH = `0x${'a'.repeat(64)}`;
const OTHER_HASH = `0x${'b'.repeat(64)}`;

function facts(over: Partial<FinalityFacts> = {}): FinalityFacts {
  return {
    blockNumber: 100n,
    recordedHash: RECORDED_HASH,
    currentHash: RECORDED_HASH,
    finalityBoundary: 100n,
    ...over,
  };
}

describe('decideFinality', () => {
  describe('해시가 같을 때는 확정 경계가 정한다', () => {
    it('경계와 정확히 같으면 FINAL', () => {
      expect(decideFinality(facts({ finalityBoundary: 100n }))).toBe('FINAL');
    });

    it('경계보다 아래면 FINAL', () => {
      expect(decideFinality(facts({ finalityBoundary: 994n }))).toBe('FINAL');
    });

    it('경계를 한 블록 넘으면 PENDING', () => {
      expect(decideFinality(facts({ finalityBoundary: 99n }))).toBe('PENDING');
    });

    it('경계가 최신 블록과 같으면 관측 즉시 FINAL — 확인 수 0 인 로컬 hardhat 설정', () => {
      expect(decideFinality(facts({ finalityBoundary: 100n }))).toBe('FINAL');
    });
  });

  describe('해시가 다르면 경계와 무관하게 REORGED', () => {
    it('경계보다 한참 아래여도 REORGED', () => {
      expect(
        decideFinality(
          facts({ currentHash: OTHER_HASH, finalityBoundary: 994n }),
        ),
      ).toBe('REORGED');
    });

    /**
     * 🔴 **우선순위가 뒤집히면 안 된다.** 경계를 먼저 보면 이 경우가 `PENDING` 이 되고,
     * 그 블록은 다시 쌓이지 않으므로 충전이 영원히 판정을 기다린다.
     */
    it('경계를 넘었을 때도 PENDING 이 아니라 REORGED', () => {
      expect(
        decideFinality(
          facts({ currentHash: OTHER_HASH, finalityBoundary: 96n }),
        ),
      ).toBe('REORGED');
    });
  });

  it('해시 표기의 대소문자 차이를 재조직으로 오판하지 않는다', () => {
    expect(
      decideFinality(
        facts({
          recordedHash: `0x${'A'.repeat(64)}`,
          currentHash: `0x${'a'.repeat(64)}`,
        }),
      ),
    ).toBe('FINAL');
  });
});
