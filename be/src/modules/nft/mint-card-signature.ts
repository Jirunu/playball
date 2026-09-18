/**
 * @file 발행 EIP-712 서명 유틸 (MintCard EIP-712 Signature)
 * @description 서명할 문서를 조립하고, 돌아온 서명에서 서명자 주소를 되뽑는 순수 함수들.
 */

import { verifyTypedData, type TypedDataField } from 'ethers';
import {
  MINT_CARD_EIP712_TYPES,
  buildPlayerCardEip712Domain,
  type Eip712Domain,
  type MintCardSignaturePayload,
} from '@app/shared';

/**
 * 발급하는 발행 서명의 유효 기간(초).
 *
 * 수령·인출과 같은 값이다. 서명 → 제출이 한 화면에서 수 초 안에 끝나므로 10분이면 넉넉하다.
 * 환경변수로 빼지 않는다 — 환경마다 달라야 할 이유가 없다(CLAUDE.md §2-2).
 */
export const MINT_SIGNATURE_TTL_SECONDS = 600;

/**
 * mock 모드에서 쓰는 자리표시자 주소. **`rpc` 모드에서는 절대 쓰이지 않는다** —
 * `env.schema.ts` 의 refine 이 *"`CHAIN_ADAPTER=rpc` 면 `CHAIN_PLAYER_CARD_ADDRESS` 필수"* 를
 * 강제하므로, 실제 체인에 붙는 순간 진짜 주소가 없으면 부팅이 실패한다.
 *
 * 규약은 수령(`claim-signature.ts`)·베팅과 같다 — **티켓 번호를 끝에 박아** 로그와 서명
 * 문서에서 가짜임이 바로 드러나게 한다.
 *
 * 🔴 **이 값을 `env.schema` 의 `default` 로 옮기면 안 된다.** 그러면 *"rpc 면 필수"* 검사가
 * 항상 통과해 **진짜 체인에 가짜 주소로 붙는 사고**가 난다.
 */
export const MOCK_PLAYER_CARD_ADDRESS =
  '0x0000000000000000000000000000000000000761';

/**
 * `eth_signTypedData_v4` 가 요구하는 도메인 타입 정의.
 *
 * 컨트랙트의 `_DOMAIN_TYPEHASH` 와 이름·타입·순서가 같아야 한다. 하나만 어긋나도
 * 도메인 분리자가 달라져 컨트랙트가 모든 서명을 거절한다.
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
 * 추론하므로, 도메인을 함께 넣으면 후보가 둘이 되어 던진다. 지갑에 보내는 문서에는
 * 반대로 **있어야** 한다.
 */
export const MINT_CARD_SIGNING_TYPES: Record<string, TypedDataField[]> = {
  MintCard: [...MINT_CARD_EIP712_TYPES.MintCard],
};

/** 지갑이 그대로 받을 수 있는 서명 문서. */
export interface MintCardSigningPayload {
  primaryType: 'MintCard';
  domain: Eip712Domain;
  types: Record<string, TypedDataField[]>;
  message: MintCardSignaturePayload;
}

/**
 * 서명 도메인을 만든다.
 *
 * 🔴 **`buildEip712Domain`(마켓용)이 아니라 `buildPlayerCardEip712Domain` 이다.** 둘은
 * `name`·`version` 이 다르다 — 바꿔 쓰면 서명이 전부 거부된다.
 *
 * @param chainId 체인 ID (`CHAIN_ID`)
 * @param playerCardAddress `CHAIN_PLAYER_CARD_ADDRESS`. 없으면 mock 자리표시자를 쓴다
 * @returns EIP-712 도메인
 */
export function buildMintCardDomain(
  chainId: number,
  playerCardAddress: string | undefined,
): Eip712Domain {
  return buildPlayerCardEip712Domain(
    chainId,
    playerCardAddress ?? MOCK_PLAYER_CARD_ADDRESS,
  );
}

/**
 * 지갑에 그대로 넘길 수 있는 서명 문서를 조립한다.
 *
 * **`types` 에 `EIP712Domain` 을 넣는다.** 프론트는 라이브러리를 끼지 않고
 * `provider.request({ method: 'eth_signTypedData_v4' })` 로 직접 말을 거는데, 그 규격이 이
 * 항목을 요구한다. 빠지면 **지갑이 서명 창을 띄우지 않는다.**
 *
 * @param domain 서명 도메인
 * @param message 서명할 값
 * @returns 서명 문서
 */
export function buildMintCardSigningPayload(
  domain: Eip712Domain,
  message: MintCardSignaturePayload,
): MintCardSigningPayload {
  return {
    primaryType: 'MintCard',
    domain,
    types: { EIP712Domain: EIP712_DOMAIN_FIELDS, ...MINT_CARD_SIGNING_TYPES },
    message,
  };
}

/**
 * 서명에서 서명자 주소를 되뽑는다. 컨트랙트의 `mintFor` ②서명 검사와 같은 계산이다.
 *
 * **소문자로 돌려준다** — 저장·비교는 소문자로 통일돼 있다.
 *
 * 형식이 깨진 서명은 ethers 가 던진다(`s` 가변성·`v` 범위 등). 그대로 흘려보내면 **잘못된
 * 입력이 500 으로 나가므로** 여기서 `null` 로 바꿔 호출부가 422 로 답하게 한다.
 *
 * @param domain 서명 도메인
 * @param message 서명 대상 값
 * @param signature 사용자가 만든 서명
 * @returns 소문자 서명자 주소, 되뽑을 수 없으면 `null`
 */
export function recoverMintCardSigner(
  domain: Eip712Domain,
  message: MintCardSignaturePayload,
  signature: string,
): string | null {
  try {
    return verifyTypedData(
      domain,
      MINT_CARD_SIGNING_TYPES,
      message,
      signature,
    ).toLowerCase();
  } catch {
    return null;
  }
}
