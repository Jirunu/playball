import { useEffect, useState } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { resolveWalletBinding, type WalletBindingState } from '@/features/auth/lib/walletBinding'
import {
  connectWallet,
  getWalletStatus,
  requestAccountSelection,
  subscribeToAccountChange,
  WALLET_ERROR_CODES,
  WalletError,
  type WalletStatus,
} from '@/features/wallet'

/**
 * 등록된 지갑(서버)과 지금 연결된 지갑(브라우저)의 대조 상태.
 *
 * `WalletBindingStatus` 가 혼자 들고 있던 상태를 훅으로 뺐다 — 충전 화면(S15P21A503-286)이
 * 결제 버튼 위에 같은 판정으로 경고를 띄워야 하는데, 컴포넌트 안에 있으면 조회·구독
 * 코드를 그쪽에 한 벌 더 써야 했다.
 *
 * 한 화면에서 이 훅을 두 번 부르는 것은 괜찮다. 두 인스턴스가 같은 `accountsChanged`
 * 이벤트에서 파생되므로 값이 갈라지지 않는다. 늘어나는 것은 가벼운 `eth_accounts` 조회
 * 하나와 리스너 하나뿐이다.
 */
export type WalletBindingView = {
  /**
   * 조회가 끝나기 전에는 `null`.
   *
   * `DISCONNECTED` 로 뭉치지 않는다 — "연결 안 됨" 을 먼저 보여줬다가 바뀌면 사용자가
   * 없는 문제를 걱정한다.
   */
  binding: WalletBindingState | null
  error: ErrorView | null
  /** 연결 요청. 창을 띄우므로 사용자 조작에서만 부른다. */
  connect(): Promise<void>
  /**
   * 계정 전환 요청. 선택 창을 띄우므로 사용자 조작에서만 부른다.
   *
   * 이미 연결된 지갑에는 `connect` 가 듣지 않는다 — 창 없이 지금 계정을 그대로 돌려준다.
   * 불일치를 푸는 버튼은 이쪽이다.
   */
  switchAccount(): Promise<void>
  /** 연결·전환 요청이 열려 있는 동안 참. 둘은 같이 뜨지 않으므로 한 값으로 둔다. */
  isConnecting: boolean
}

export function useWalletBinding(boundAddress: string): WalletBindingView {
  const [status, setStatus] = useState<WalletStatus | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [isConnecting, setIsConnecting] = useState(false)

  useEffect(() => {
    let alive = true

    // 창을 띄우지 않는 조회다. 화면 진입 시 불러도 사용자를 붙잡지 않는다.
    void getWalletStatus()
      .then((value) => {
        if (alive) setStatus(value)
      })
      .catch((cause: unknown) => {
        if (alive) setError(toErrorView(cause, '지갑 상태를 확인하지 못했습니다.'))
      })

    // MetaMask 에서 계정을 바꾸면 화면을 다시 열지 않아도 반영된다.
    const unsubscribe = subscribeToAccountChange((address) => {
      if (!alive) return
      setStatus(address === null ? { kind: 'DISCONNECTED' } : { kind: 'CONNECTED', address })
    })

    return () => {
      alive = false
      unsubscribe()
    }
  }, [])

  // 연결과 전환은 부르는 provider 메서드와 실패 문구만 다르다. 창 대기·거부 처리는 같다.
  const openWallet = async (request: () => Promise<string>, fallback: string) => {
    if (isConnecting) return
    setIsConnecting(true)
    setError(null)
    try {
      setStatus({ kind: 'CONNECTED', address: await request() })
    } catch (cause) {
      // 거부는 오류가 아니라 사용자 선택이다. 방금 스스로 누른 취소를 되돌려주지 않는다.
      if (cause instanceof WalletError && cause.code === WALLET_ERROR_CODES.USER_REJECTED) return
      setError(toErrorView(cause, fallback))
    } finally {
      setIsConnecting(false)
    }
  }

  return {
    binding: status === null ? null : resolveWalletBinding(boundAddress, status),
    error,
    connect: () => openWallet(connectWallet, '지갑을 연결하지 못했습니다.'),
    switchAccount: () => openWallet(requestAccountSelection, '계정을 전환하지 못했습니다.'),
    isConnecting,
  }
}
