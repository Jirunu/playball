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
//
// 🔴 **이 파일이 원천이고, 거울이 하나 있다** (S15P21A503-558).
//    `packages/test-vectors/eip712/signing.json` 이 아래 상수를 그대로 옮겨 적은 JSON 이고,
//    컨트랙트 테스트(`contracts/test/PredictionMarket.ts`)가 그것으로 서명해 `.sol` 의
//    typehash 에 넣어 본다. contracts 는 `@app/shared` 를 의존성으로 갖지 않아 상수를
//    import 할 수 없으므로, 파일이 둘을 잇는다.
//    **여기를 고치면 그 JSON 도 같이 고쳐야 한다** — `eip712.spec.ts` 가 둘을 대조한다.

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

// ─────────────────────────────────────────────────────────────
// 베팅 서명 타입 — S15P21A503-184 가 확정했다
// ─────────────────────────────────────────────────────────────
//
// 도메인과 같은 이유로 여기 둔다. **컨트랙트의 _BET_TYPEHASH 와 필드 이름·타입·순서가
// 한 글자도 달라선 안 된다.** typehash 는 이 문자열의 keccak256 이라, 순서만 바뀌어도
// 다른 해시가 나오고 컨트랙트가 모든 서명을 SIGNATURE_INVALID 로 거절한다.
// 서명은 정상적으로 만들어지고 체인만 거부하므로 프론트에서는 원인이 보이지 않는다.
//
//   contracts/contracts/PredictionMarket.sol
//     Bet(uint256 eventId,address bettor,uint8 optionIndex,uint256 amount,uint256 nonce,uint64 deadline)
//
// signature 는 없다 — 서명 대상에 서명을 담을 수 없다. 나머지 여섯 필드는 전부 들어간다.
// 하나라도 빼면 릴레이어가 그 값을 바꿔 제출할 수 있다(금액을 빼면 금액을 고쳐 걸 수 있다).
//
// 수령(claimFor)의 타입은 S15P21A503-195 가, 인출(withdrawFor)의 타입은 S15P21A503-198 이
// 아래에 이어 정했다. 세 구조체가 도메인 하나를 공유한다.

/** ethers `signTypedData` 의 types 인자. primaryType 은 유일한 키인 `Bet` 로 추론된다. */
export const BET_EIP712_TYPES = {
  Bet: [
    { name: 'eventId', type: 'uint256' },
    { name: 'bettor', type: 'address' },
    { name: 'optionIndex', type: 'uint8' },
    { name: 'amount', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
  ],
} as const;

/**
 * 서명할 값. 필드 이름이 `BET_EIP712_TYPES` 와 일대일로 맞는다.
 *
 * uint256 세 개를 `string` 으로 받는 이유는 `nonce.ts` 와 같다 — uint256 은 10진수 78자리라
 * number 로 표현할 수 없고, `bets.nonce` 도 `VarChar(78)` 이다. `bigint` 도 되지만 DB·API 를
 * 오갈 때 직렬화가 필요해 문자열로 통일한다. ethers 는 둘 다 받는다.
 */
export interface BetSignaturePayload {
  eventId: string;
  bettor: string;
  optionIndex: number;
  amount: string;
  nonce: string;
  /** 유닉스 초. `bets.deadline` (Timestamptz)을 초로 환산한 값이다. */
  deadline: number;
}

// ─────────────────────────────────────────────────────────────
// 수령 서명 타입 — S15P21A503-195 가 확정했다
// ─────────────────────────────────────────────────────────────
//
// BET 와 같은 이유로 여기 둔다. **컨트랙트의 _CLAIM_TYPEHASH 와 필드 이름·타입·순서가
// 한 글자도 달라선 안 된다.**
//
//   contracts/contracts/PredictionMarket.sol
//     Claim(uint256 eventId,address bettor,uint256 nonce,uint64 deadline)
//
// **금액이 없다.** 지급액은 컨트랙트가 풀에서 계산하므로 사용자가 서명할 수 있는 값이 아니다.
// Bet 에 amount 가 있었던 것은 그것이 사용자가 정하는 값이고, 빼면 릴레이어가 금액을 고쳐
// 걸 수 있었기 때문이다. 수령에는 그 위험이 없다 — 릴레이어가 고를 수 있는 값은 eventId
// 뿐이고 그것은 서명 안에 있다.
//
// **배당인지 환불인지도 없다.** 컨트랙트가 이벤트 상태를 보고 Claimed / Refunded 로 나눈다.
// 사용자는 "이 이벤트에서 받겠다" 만 서명한다.

/** ethers `signTypedData` 의 types 인자. primaryType 은 유일한 키인 `Claim` 으로 추론된다. */
export const CLAIM_EIP712_TYPES = {
  Claim: [
    { name: 'eventId', type: 'uint256' },
    { name: 'bettor', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
  ],
} as const;

/**
 * 서명할 값. 필드 이름이 `CLAIM_EIP712_TYPES` 와 일대일로 맞는다.
 *
 * 문자열·숫자 선택은 `BetSignaturePayload` 와 같은 규칙이다.
 */
export interface ClaimSignaturePayload {
  eventId: string;
  bettor: string;
  /** 베팅과 같은 비트맵을 쓴다 — 계정별로 하나이고, 흐름별로 나뉘지 않는다. */
  nonce: string;
  /** 유닉스 초. */
  deadline: number;
}

// ─────────────────────────────────────────────────────────────
// 인출 서명 타입 — S15P21A503-198 이 확정했다
// ─────────────────────────────────────────────────────────────
//
// 앞의 둘과 같은 이유로 여기 둔다. **컨트랙트의 _WITHDRAW_TYPEHASH 와 필드 이름·타입·순서가
// 한 글자도 달라선 안 된다.**
//
//   contracts/contracts/PredictionMarket.sol
//     Withdraw(address account,uint256 amount,uint256 nonce,uint64 deadline)
//
// **금액이 있다.** Claim 에 없었던 것은 지급액을 컨트랙트가 풀에서 계산하기 때문이었다.
// 인출액은 사용자가 정하는 값이라 Bet 쪽에 가깝다 — 빼면 릴레이어가 금액을 고쳐 제출해
// 남의 잔액을 통째로 태울 수 있다.
//
// **eventId 가 없다.** 인출은 예측 이벤트와 무관하다. 계정과 잔액만 본다.
//
// **필드 이름이 bettor 가 아니라 account 다.** withdrawFor 의 파라미터 이름이 그것이다.
// 서명 대상은 그 함수의 인자이고, 이름이 달라지면 타입 문자열이 달라져 서명이 전부 거부된다.
//
// ⚠️ **재사용을 막는 것이 논스 하나뿐이다.** 수령은 이벤트당 한 번이라 컨트랙트가
//    _claimed 표식을 따로 들고 있지만, 인출에는 그런 상한이 없다 — 잔액이 남으면 몇 번이든
//    빼는 것이 정상이다. 따라서 **인출 요청마다 새 논스를 발급해야 한다**(nonce.ts).
//    같은 논스를 재사용하면 컨트랙트가 NonceAlreadyUsed 로 되돌린다.

/** ethers `signTypedData` 의 types 인자. primaryType 은 유일한 키인 `Withdraw` 로 추론된다. */
export const WITHDRAW_EIP712_TYPES = {
  Withdraw: [
    { name: 'account', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
  ],
} as const;

/**
 * 서명할 값. 필드 이름이 `WITHDRAW_EIP712_TYPES` 와 일대일로 맞는다.
 *
 * 문자열·숫자 선택은 `BetSignaturePayload` 와 같은 규칙이다.
 */
export interface WithdrawSignaturePayload {
  /** 인출하는 사람. 서명자와 같아야 하고, 컨트랙트가 복원 결과와 대조한다. */
  account: string;
  /** 소각할 포인트. 0 이면 컨트랙트가 `InvalidAmount` 로 되돌린다. */
  amount: string;
  /** 베팅·수령과 같은 비트맵을 쓴다. **인출마다 새 값이어야 한다** (위 주석). */
  nonce: string;
  /** 유닉스 초. */
  deadline: number;
}
