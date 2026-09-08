import { decideFinality, type FinalityFacts } from './finality.decision';

/**
 * 판정 규칙의 **경계**를 본다.
 *
 * 규칙이 단순해 보여도 두 조건의 **우선순위**가 결과를 바꾼다 — 해시가 다른데 깊이만 보고
 * `PENDING` 을 돌려주면 재조직이 "조금 더 기다리면 되는 상태" 로 취급되어 영구 보류된다.
 */

const RECORDED_HASH = `0x${'a'.repeat(64)}`;
const OTHER_HASH = `0x${'b'.repeat(64)}`;

function facts(over: Partial<FinalityFacts> = {}): FinalityFacts {
  return {
    blockNumber: 100n,
    recordedHash: RECORDED_HASH,
    currentHash: RECORDED_HASH,
    latestBlockNumber: 105n,
    confirmations: 5,
    ...over,
  };
}

describe('decideFinality', () => {
  describe('해시가 같을 때는 깊이가 정한다', () => {
    it('확인 수를 정확히 채우면 FINAL', () => {
      expect(decideFinality(facts({ latestBlockNumber: 105n }))).toBe('FINAL');
    });

    it('확인 수를 넘기면 FINAL', () => {
      expect(decideFinality(facts({ latestBlockNumber: 999n }))).toBe('FINAL');
    });

    it('한 블록 모자라면 PENDING', () => {
      expect(decideFinality(facts({ latestBlockNumber: 104n }))).toBe(
        'PENDING',
      );
    });

    it('확인 수가 0 이면 관측 즉시 FINAL — 로컬 hardhat 설정', () => {
      expect(
        decideFinality(facts({ confirmations: 0, latestBlockNumber: 100n })),
      ).toBe('FINAL');
    });
  });

  describe('해시가 다르면 깊이와 무관하게 REORGED', () => {
    it('충분히 깊어도 REORGED', () => {
      expect(
        decideFinality(
          facts({ currentHash: OTHER_HASH, latestBlockNumber: 999n }),
        ),
      ).toBe('REORGED');
    });

    /**
     * 🔴 **우선순위가 뒤집히면 안 된다.** 깊이를 먼저 보면 이 경우가 `PENDING` 이 되고,
     * 그 블록은 다시 쌓이지 않으므로 충전이 영원히 판정을 기다린다.
     */
    it('깊이가 모자랄 때도 PENDING 이 아니라 REORGED', () => {
      expect(
        decideFinality(
          facts({ currentHash: OTHER_HASH, latestBlockNumber: 101n }),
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
