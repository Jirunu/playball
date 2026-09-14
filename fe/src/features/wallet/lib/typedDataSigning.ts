// EIP-712 타입 데이터 서명(eth_signTypedData_v4). 베팅·수령·인출이 쓴다.
//
// personal_sign(messageSigning.ts)과 목적이 다르다. 그쪽은 "이 지갑의 주인이다" 를 증명하는
// 문구 한 줄이고, 이쪽은 **사용자가 승인하는 내용**(이벤트·선택지·금액·논스·만료)이 지갑
// 창에 항목별로 표시되어야 하는 구조화된 값이다.
//
// ⚠️ 문서를 손대지 않는다. 값을 다시 만들거나 표기만 바꿔도 지갑은 불평 없이 서명해 주고,
// 실패는 수십 초 뒤 온체인 거절로만 드러난다.

import { verifyTypedData } from 'ethers'

import {
  getEthereumProvider,
  getProviderErrorCode,
  toWalletError,
} from '@/features/wallet/lib/ethereum'
import {
  WALLET_ERROR_CODES,
  WalletError,
  type TypedDataDocument,
} from '@/features/wallet/model/types'

/** EIP-1193. 사용자가 창에서 거부했다. */
const USER_REJECTED = 4001

/**
 * 서버가 준 서명 문서에 서명한다.
 *
 * **`params` 순서가 `[주소, JSON 문자열]` 로 `personal_sign`(`[문구, 주소]`)과 반대다.**
 * 뒤바꾸면 지갑이 거절한다.
 *
 * `requestFromWallet` 을 쓰지 않는다. 그 함수는 4001 을 `USER_REJECTED`("지갑 연결을
 * 취소했습니다")로 옮기는데, 이미 연결한 사람에게 나갈 문구가 아니다 — `signMessage` 가
 * 같은 이유로 provider 를 직접 부른다.
 *
 * 문서의 `types.EIP712Domain` 을 **그대로 넘긴다.** 지갑이 도메인을 해석하는 데 필요하다.
 */
export async function signTypedData(
  address: string,
  document: TypedDataDocument,
): Promise<string> {
  const provider = getEthereumProvider()
  if (provider === null) throw new WalletError(WALLET_ERROR_CODES.NOT_INSTALLED)

  let signature: unknown
  try {
    signature = await provider.request({
      method: 'eth_signTypedData_v4',
      params: [address, JSON.stringify(document)],
    })
  } catch (cause) {
    if (getProviderErrorCode(cause) === USER_REJECTED) {
      throw new WalletError(WALLET_ERROR_CODES.SIGNATURE_REJECTED)
    }
    throw toWalletError(cause)
  }

  if (typeof signature !== 'string' || signature.length === 0) {
    throw new WalletError(WALLET_ERROR_CODES.UNKNOWN, '서명 결과를 읽지 못했습니다.')
  }
  return signature
}

/**
 * 서명에서 서명자 주소를 되뽑는다. 소문자로 돌려준다.
 *
 * **왜 필요한가.** 서명자가 바인딩 지갑과 다르면 서버가 400 SIGNATURE_INVALID 로 막는다.
 * 접수까지 갔다가 거절당하는 것보다 여기서 잡는 편이 낫다.
 *
 * ⚠️ **"서명 창이 열린 사이 계정을 바꾸면 그 계정으로 서명된다" 는 틀린 전제였다**
 * (S15P21A503-391 에서 실제 MetaMask 로 확인). `eth_signTypedData_v4` 는 `params[0]` 으로
 * 넘긴 주소로 서명하며, 활성 계정을 바꿔도 서명자는 그대로다 — 창 상단에 표시되는 계정도
 * 요청한 쪽이다.
 *
 * 그래도 이 검사를 남긴다. **지갑이 MetaMask 하나가 아니고**, 다른 구현이 활성 계정으로
 * 서명해 버리면 그 서명이 서버까지 가서야 걸린다. 되뽑는 비용은 한 번의 서명 검증뿐이다.
 *
 * 🔴 **여기서는 `EIP712Domain` 을 뺀다.** ethers 는 주 타입을 "참조되지 않는 유일한 타입"
 * 으로 추론하는데, 도메인이 함께 있으면 후보가 둘이 되어 **던진다.** 지갑에 넘길 때는 반대로
 * 있어야 한다 — 요구 조건이 정반대인 두 자리라 여기서 처리하고 호출부가 기억하지 않게 한다.
 * (백엔드 `bet-signature.ts` 가 같은 이유로 타입 상수를 두 벌 들고 있다.)
 */
export function recoverTypedDataSigner(
  document: TypedDataDocument,
  signature: string,
): string {
  const types = { ...document.types }
  delete types.EIP712Domain

  try {
    // ethers 는 값 객체를 Record 로 받는다. TypedDataDocument 의 message 가 `object` 인
    // 것은 interface(BetSignaturePayload)를 담기 위해서라, 이 경계에서 한 번만 좁힌다.
    return verifyTypedData(
      document.domain,
      types,
      document.message as Record<string, unknown>,
      signature,
    ).toLowerCase()
  } catch {
    throw new WalletError(WALLET_ERROR_CODES.SIGNATURE_MALFORMED)
  }
}
