/**
 * @file 베팅 EIP-712 서명 유틸 (Bet EIP-712 Signature)
 * @description 서명할 문서를 조립하고, 돌아온 서명에서 서명자 주소를 되뽑는 순수 함수들.
 * 컨트랙트가 하는 계산을 접수 시점에 미리 해서 조용한 온체인 거절을 400 으로 앞당긴다.
 */

import { verifyTypedData, type TypedDataField } from 'ethers';
import {
  BET_EIP712_TYPES,
  buildEip712Domain,
  type BetSignaturePayload,
  type Eip712Domain,
} from '@app/shared';

/**
 * mock 모드에서 쓰는 자리표시자 주소. **`rpc` 모드에서는 절대 쓰이지 않는다** —
 * `env.schema.ts` 의 refine 이 *"`CHAIN_ADAPTER=rpc` 면 `CHAIN_MARKET_ADDRESS` 필수"* 를
 * 강제하므로, 실제 체인에 붙는 순간 진짜 주소가 없으면 부팅이 실패한다.
 *
 * **왜 폴백을 두나.** 서명 도메인에는 마켓 주소가 필요한데 그 값은 `rpc` 일 때만 필수라,
 * mock 으로 도는 로컬·CI 에는 없다. 필수로 올리면 팀원 전원이 각자 `.env` 를 고쳐야 하고,
 * `.env.example` 은 *"주소는 직접 적지 말고 `contracts/deployments/<chainId>.json` 에서
 * 읽어온다"* 로 이미 하드코딩을 금지하고 있다 — 배포마다 주소가 바뀌기 때문이다.
 *
 * mock 에는 대조할 체인이 없다. **FE 와 BE 가 같은 문자열만 쓰면 검증이 성립하고**,
 * 그 문자열은 서명 재료 발급 API 가 내려주므로 자동으로 같아진다.
 *
 * 🔴 **이 값을 `env.schema` 의 `default` 로 옮기면 안 된다.** 그러면 *"rpc 면 필수"* 검사가
 * 항상 통과해 **진짜 체인에 가짜 주소로 붙는 사고**가 난다. 반드시 여기서 `??` 로 메운다.
 *
 * 티켓 번호(185)를 끝에 박아 두어 로그·서명 문서에서 가짜임이 바로 드러나게 했다.
 */
export const MOCK_VERIFYING_CONTRACT =
  '0x0000000000000000000000000000000000000185';

/**
 * `eth_signTypedData_v4` 가 요구하는 도메인 타입 정의.
 *
 * **컨트랙트의 `_DOMAIN_TYPEHASH` 와 이름·타입·순서가 같아야 한다** —
 * `EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)`
 * (`contracts/contracts/PredictionMarket.sol`). 하나만 어긋나도 도메인 분리자가 달라져
 * 컨트랙트가 모든 서명을 `SIGNATURE_INVALID` 로 거절한다.
 */
const EIP712_DOMAIN_FIELDS: TypedDataField[] = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

/**
 * ethers 에 넘길 타입 정의. `@app/shared` 의 `as const` 를 펼쳐 가변 배열로 만든다.
 *
 * **`EIP712Domain` 이 없다.** ethers 는 primaryType 을 "참조되지 않는 유일한 타입" 으로
 * 추론하므로, 도메인을 함께 넣으면 후보가 둘이 되어 던진다. 지갑에 보내는 문서
 * ({@link buildSigningPayload})에는 반대로 **있어야** 한다 — 요구 조건이 서로 다르다.
 */
export const BET_SIGNING_TYPES: Record<string, TypedDataField[]> = {
  Bet: [...BET_EIP712_TYPES.Bet],
};

/** 지갑이 그대로 받을 수 있는 서명 문서. */
export interface BetSigningPayload {
  primaryType: 'Bet';
  domain: Eip712Domain;
  types: Record<string, TypedDataField[]>;
  message: BetSignaturePayload;
}

/**
 * 서명 도메인을 만든다.
 *
 * @param chainId 체인 ID (`CHAIN_ID`)
 * @param marketAddress `CHAIN_MARKET_ADDRESS`. 없으면 mock 자리표시자를 쓴다
 * @returns EIP-712 도메인
 */
export function buildBetDomain(
  chainId: number,
  marketAddress: string | undefined,
): Eip712Domain {
  return buildEip712Domain(chainId, marketAddress ?? MOCK_VERIFYING_CONTRACT);
}

/**
 * 지갑에 그대로 넘길 수 있는 서명 문서를 조립한다.
 *
 * **`types` 에 `EIP712Domain` 을 넣는다.** 프론트의 지갑 코드는 라이브러리를 끼지 않고
 * `provider.request({ method: 'eth_signTypedData_v4' })` 로 직접 말을 거는데
 * (`fe/src/features/wallet/lib/messageSigning.ts`), 그 규격은 이 항목을 요구한다.
 * 빠지면 **지갑이 서명 창을 띄우지 않는다.**
 *
 * @param domain 서명 도메인
 * @param message 서명할 값
 * @returns 서명 문서
 */
export function buildSigningPayload(
  domain: Eip712Domain,
  message: BetSignaturePayload,
): BetSigningPayload {
  return {
    primaryType: 'Bet',
    domain,
    types: { EIP712Domain: EIP712_DOMAIN_FIELDS, ...BET_SIGNING_TYPES },
    message,
  };
}

/**
 * 서명에서 서명자 주소를 되뽑는다. 컨트랙트의 `_recoverBetSigner` 와 같은 계산이다.
 *
 * **소문자로 돌려준다** — 저장·비교는 소문자로 통일돼 있다
 * (`common/auth/authenticated-user.ts` · `indexer/handlers/bet.ts`).
 *
 * 형식이 깨진 서명은 ethers 가 던진다. 그것을 그대로 흘려보내면 **잘못된 입력이 500 으로
 * 나가므로** 여기서 `null` 로 바꿔 호출부가 400 으로 답하게 한다.
 *
 * @param domain 서명 도메인
 * @param message 서명 대상 값
 * @param signature 사용자가 만든 서명
 * @returns 소문자 서명자 주소, 되뽑을 수 없으면 `null`
 */
export function recoverBetSigner(
  domain: Eip712Domain,
  message: BetSignaturePayload,
  signature: string,
): string | null {
  try {
    return verifyTypedData(
      domain,
      BET_SIGNING_TYPES,
      message,
      signature,
    ).toLowerCase();
  } catch {
    return null;
  }
}
