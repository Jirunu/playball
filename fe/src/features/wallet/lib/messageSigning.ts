// 개인 서명(personal_sign). 지갑의 주인임을 증명하는 유일한 수단이다.
//
// 주소는 공개 정보라 요청 바디에 남의 주소를 적어 보낼 수 있다. 서명은 개인키가 있어야만
// 만들 수 있고, 서버가 서명에서 주소를 역산해 대조한다.
//
// EIP-712 타입 서명이 아니다. @app/shared 의 buildEip712Domain 은 베팅·수령·인출용이고,
// 회원가입 논스는 그 셋에 없어서 컨트랙트 주소가 필요 없다.

import { verifyMessage } from 'ethers'

import {
  getEthereumProvider,
  getProviderErrorCode,
  toWalletError,
} from '@/features/wallet/lib/ethereum'
import { WALLET_ERROR_CODES, WalletError } from '@/features/wallet/model/types'

/** EIP-1193. 사용자가 창에서 거부했다. */
const USER_REJECTED = 4001

/**
 * 서버가 준 문구에 서명한다.
 *
 * **message 를 그대로 넘긴다.** 다듬거나 앞뒤를 붙이지 않는다 — 한 글자만 달라도 서버가
 * 복구한 주소가 달라져 검증이 실패한다. 그 실패는 이 단계가 아니라 가입 제출에서야 드러난다.
 *
 * 거부는 SIGNATURE_REJECTED 로 던진다. provider 는 연결 거부와 똑같이 4001 을 주는데,
 * 공용 매핑을 그대로 쓰면 "지갑 연결을 취소했습니다"라는 틀린 문구가 나간다.
 */
export async function signMessage(address: string, message: string): Promise<string> {
  const provider = getEthereumProvider()
  if (provider === null) throw new WalletError(WALLET_ERROR_CODES.NOT_INSTALLED)

  let signature: unknown
  try {
    // personal_sign 의 파라미터 순서는 [문구, 주소] 다. 뒤바꾸면 지갑이 거절한다.
    signature = await provider.request({ method: 'personal_sign', params: [message, address] })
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
 * 서명에서 서명자 주소를 되뽑는다.
 *
 * 서명은 개인키로만 만들 수 있고, 거꾸로 서명에서 주소를 복구할 수 있다. 서버가 소유권을
 * 확인하는 방법이 이것이고, 프론트도 같은 계산으로 **확정적인 실패를 미리 잡을 수 있다.**
 *
 * "검증되었습니다" 라고 말하려는 것이 아니다 — 논스 만료나 서버 시크릿은 프론트가 모른다.
 * 다만 서명자가 연결된 주소와 다르면 서버가 어떻게 판단하든 통과할 수 없으므로,
 * 그 실패만 미리 알려준다.
 *
 * 소문자로 돌려준다. 저장·비교는 소문자, 체크섬 표기는 화면에서만 쓴다.
 */
export function recoverSigner(message: string, signature: string): string {
  try {
    return verifyMessage(message, signature).toLowerCase()
  } catch {
    throw new WalletError(WALLET_ERROR_CODES.SIGNATURE_MALFORMED)
  }
}
