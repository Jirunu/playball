// 서버가 아는 지갑(바인딩)과 브라우저가 쓰는 지갑(연결)을 대조한다.
//
// 둘은 다른 것이고 자주 어긋난다. 로그인만 하고 MetaMask 를 안 열었거나, 열었는데 다른
// 계정을 선택해 뒀거나, 아예 다른 브라우저일 수 있다. 베팅에서 트랜잭션을 보내는 것은
// **MetaMask 에 선택된 계정**이므로, 어긋난 사실을 미리 알려야 한다.

import type { WalletStatus } from '@/features/wallet'

export type WalletBindingState =
  /** 지갑 확장이 없다. */
  | { kind: 'NOT_INSTALLED' }
  /** 확장은 있는데 이 사이트에 연결돼 있지 않다. */
  | { kind: 'DISCONNECTED' }
  /** 연결됐고 등록된 지갑과 같다. */
  | { kind: 'MATCHED' }
  /** 연결됐는데 등록된 지갑이 아니다. 이 상태로 베팅하면 엉뚱한 지갑이 서명한다. */
  | { kind: 'MISMATCHED'; connectedAddress: string }

/**
 * 주소 비교는 **소문자로** 한다.
 *
 * 서버는 소문자로 저장하고 MetaMask 는 체크섬 표기(대소문자 섞임)로 준다.
 * 그대로 비교하면 같은 지갑인데 다르다고 판정한다.
 */
export function resolveWalletBinding(
  boundAddress: string,
  status: WalletStatus,
): WalletBindingState {
  if (status.kind === 'NOT_INSTALLED') return { kind: 'NOT_INSTALLED' }
  if (status.kind === 'DISCONNECTED') return { kind: 'DISCONNECTED' }

  return status.address.toLowerCase() === boundAddress.toLowerCase()
    ? { kind: 'MATCHED' }
    : { kind: 'MISMATCHED', connectedAddress: status.address }
}
