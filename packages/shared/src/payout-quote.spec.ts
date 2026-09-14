/**
 * @file payout-quote.spec.ts
 * @description 예상 수령액 견적 산식 단위 테스트.
 * 컨트랙트 `claimFor` 와 같은 정수 연산이 나오는지, 내림 위치가 어긋나지 않는지 고정한다.
 */

import { overpromisesAgainstChain, quotePayout } from './payout-quote';

describe('quotePayout', () => {
  /**
   * `packages/test-vectors/payout/preview.json` 스냅샷 A 의 풀에 금액을 얹은 표.
   *
   * 벡터 파일을 직접 읽지 않는 이유: 그 파일은 `amount` 없는 `previewOdds` 의 정답표이고
   * 여기서 필요한 것은 **금액을 더한 뒤**의 값이라 대응하는 열이 없다. 대신 출발 풀을
   * 벡터와 같게 맞춰 두 문서가 같은 판을 말하게 한다.
   */
  it.each([
    // [설명, 전체 풀, 선택지 풀, 금액, 수령액, 배당률]
    [
      '스냅샷 A 선택지0 에 5000 을 더한다',
      30_000n,
      20_000n,
      5_000n,
      6_650n,
      13_300n,
    ],
    [
      '같은 판의 반대 선택지는 배당이 높다',
      30_000n,
      10_000n,
      5_000n,
      11_083n,
      22_166n,
    ],
  ])('%s', (_name, totalPool, optionPool, amount, payout, oddsBp) => {
    expect(quotePayout(totalPool, optionPool, amount)).toEqual({
      expectedPayout: payout,
      oddsBp,
    });
  });

  it('내림은 마지막 한 번만 한다 — 수수료를 따로 빼면 1 이 어긋난다', () => {
    // 전체 10001 에 1 을 더해 10002.
    //   컨트랙트: 10002 - (10002 - floor(10002 × 95/100)) = 9501
    //   잘못된 식: 10002 - floor(10002 × 5/100)          = 9502   ← 어느 장부에도 없는 1
    //
    // 선택지 풀 5000 + 1 = 5001 로 나누면 그 1 이 배당률에서 드러난다.
    //   9501 → floor(95010000 / 5001) = 18998
    //   9502 → floor(95020000 / 5001) = 19000
    expect(quotePayout(10_001n, 5_000n, 1n).oddsBp).toBe(18_998n);
  });

  it('아무도 걸지 않은 판에 처음 걸면 수수료만큼 원금보다 적다', () => {
    // 참여자가 나뿐이어도 5% 는 빠진다. 이것은 버그가 아니라 컨트랙트의 규칙이다.
    expect(quotePayout(0n, 0n, 5_000n)).toEqual({
      expectedPayout: 4_750n,
      oddsBp: 9_500n,
    });
  });

  it('상대 선택지에 돈이 몰릴수록 배당이 오른다', () => {
    const small = quotePayout(20_000n, 10_000n, 5_000n).oddsBp;
    const large = quotePayout(50_000n, 10_000n, 5_000n).oddsBp;

    expect(large).toBeGreaterThan(small);
  });

  it('내 금액이 커질수록 내 배당은 내려간다', () => {
    const small = quotePayout(30_000n, 20_000n, 1_000n).oddsBp;
    const large = quotePayout(30_000n, 20_000n, 10_000n).oddsBp;

    expect(large).toBeLessThan(small);
  });

  it('Number 로 새지 않는다 — 안전 정수를 넘는 풀에서도 정확하다', () => {
    const huge = 10n ** 30n;

    expect(quotePayout(huge, huge, huge)).toEqual({
      expectedPayout: (huge * 19n) / 20n,
      oddsBp: 9_500n,
    });
  });
});

describe('overpromisesAgainstChain', () => {
  it('DB 가 체인과 같으면 통과한다', () => {
    // floor(30000 × 95/100) = 28500
    expect(overpromisesAgainstChain(30_000n, 28_500n)).toBe(false);
  });

  it('DB 가 뒤처진 상태(인덱서 지연)는 통과한다', () => {
    // 체인에는 더 많은 베팅이 반영돼 netPool 이 크다. 정상이므로 견적을 낸다.
    expect(overpromisesAgainstChain(30_000n, 38_000n)).toBe(false);
  });

  it('서버 순풀이 체인보다 크면 잡는다 — 산식이 갈라진 상태다', () => {
    // 컨트랙트 수수료가 10% 로 바뀌었다면 체인의 netPool 은 27000 이다.
    expect(overpromisesAgainstChain(30_000n, 27_000n)).toBe(true);
  });

  it('빈 풀에서는 양쪽 다 0 이라 통과한다', () => {
    expect(overpromisesAgainstChain(0n, 0n)).toBe(false);
  });
});
