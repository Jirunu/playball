import { randomBytes, toBigInt } from 'ethers';

// EIP-712 서명 재사용을 막는 논스.
//
// **순차가 아니어도 된다.** 컨트랙트가 비트맵으로 "이 값을 썼는지" 만 판정하기 때문이다
// (S15P21A503-183). 순차 논스는 만료로 버려진 값이 다음 요청을 막는데, 비트맵은 그렇지 않다.
// 그래서 여기서는 그냥 임의 uint256 을 뽑는다 — 발급 순서를 기억할 상태가 필요 없다.

/**
 * 논스 하나를 발급한다. uint256 을 10진 문자열로 돌려준다.
 *
 * 문자열인 이유: uint256 최대값은 10진수 78자리라 number 로 표현할 수 없다.
 * DB 의 `nonce VarChar(78)` 이 이 폭에 맞춰져 있다.
 */
export function issueNonce(): string {
  return toBigInt(randomBytes(32)).toString();
}
