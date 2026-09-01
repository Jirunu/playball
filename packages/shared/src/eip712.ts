// EIP-712 서명 도메인.
//
// 도메인의 name·version 은 **컨트랙트의 EIP712Domain 과 글자 하나까지 같아야 한다.**
// 다르면 서명 검증이 조용히 실패한다 — 서명은 만들어지고 컨트랙트만 거부한다.
//
// S15P21A503-153 에서 함수 시그니처를 먼저 선언했던 것과 같은 방식으로, 이쪽이 값을 정하고
// S15P21A503-151(컨트랙트 스텁)이 맞추기로 했었다. **-151 이 머지되면서 실제로 맞췄다** —
// contracts/contracts/PredictionMarket.sol 의 주석이 아래 두 상수를 출처로 명시하고 같은
// 값을 적어 두었다. 임시값이 아니라 양쪽이 합의를 마친 확정값이다.
// 이 값을 바꾸면 이미 배포된 컨트랙트의 서명이 전부 무효가 되므로 바꾸지 않는다.
//
// 대상 흐름은 셋이다 — 베팅(배치) · 수령 · 인출. 배치로 묶이는 것은 베팅뿐이지만
// EIP-712 서명 + 백엔드 대납 구조는 셋이 같으므로 도메인을 공유한다.

/** 컨트랙트의 EIP712Domain name 과 일치해야 한다. */
export const EIP712_DOMAIN_NAME = 'PredictionMarket';

/** 컨트랙트의 EIP712Domain version 과 일치해야 한다. */
export const EIP712_DOMAIN_VERSION = '1';

export interface Eip712Domain {
  name: string;
  version: string;
  chainId: number;
  /** PredictionMarket 주소. 체인·배포마다 달라지므로 상수가 아니다. */
  verifyingContract: string;
}

/**
 * 서명·검증에 넘길 도메인 객체를 만든다.
 *
 * name·version 을 호출부가 적지 않게 하는 것이 목적이다. 양쪽에서 문자열을 직접 적으면
 * 한쪽 오타를 타입이 못 잡는다.
 */
export function buildEip712Domain(
  chainId: number,
  verifyingContract: string,
): Eip712Domain {
  return {
    name: EIP712_DOMAIN_NAME,
    version: EIP712_DOMAIN_VERSION,
    chainId,
    verifyingContract,
  };
}
