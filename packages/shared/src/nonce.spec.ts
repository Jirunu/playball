import { issueNonce } from './nonce';

// 합의 가이드 D6 이 8바이트로 정했다. uint256 컬럼에 들어가지만 값은 uint64 범위다.
const MAX_UINT64 = (1n << 64n) - 1n;

describe('issueNonce', () => {
  it('10진 문자열을 돌려준다', () => {
    // uint256 최대값은 10진수 78자리라 number 로는 표현할 수 없다.
    expect(issueNonce()).toMatch(/^[0-9]+$/);
  });

  it('uint64 범위 안이고 VarChar(78) 에 들어간다', () => {
    for (let i = 0; i < 1_000; i++) {
      const nonce = issueNonce();

      // 컬럼 폭은 uint256 기준(78자)이라 여유가 크다. 값은 20자 이하다.
      expect(nonce.length).toBeLessThanOrEqual(78);
      expect(BigInt(nonce)).toBeLessThanOrEqual(MAX_UINT64);
    }
  });

  it('10,000개를 뽑아도 중복이 없다', () => {
    // 순차가 아니라 임의값이므로 충돌 가능성이 이 함수의 유일한 위험이다.
    // 2^64 공간에서 1만 개면 충돌 확률은 무시할 수준이지만,
    // 엔트로피 소스를 잘못 바꾸면 여기서 바로 드러난다.
    const nonces = new Set<string>();
    for (let i = 0; i < 10_000; i++) nonces.add(issueNonce());

    expect(nonces.size).toBe(10_000);
  });

  it('연속 호출이 순차적이지 않다', () => {
    // 비트맵 논스라 순차일 필요가 없다(-183). 순차로 보이면 누군가
    // 카운터로 바꿔 놓은 것이고, 그러면 만료 값이 다음 요청을 막는 문제가 돌아온다.
    const [a, b] = [issueNonce(), issueNonce()];

    expect(BigInt(b) - BigInt(a)).not.toBe(1n);
  });
});
