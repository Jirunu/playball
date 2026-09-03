import { useEffect, useState } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { resolveWalletBinding, type WalletBindingState } from '@/features/auth/lib/walletBinding'
import {
  connectWallet,
  getWalletStatus,
  subscribeToAccountChange,
  toChecksumAddress,
  WALLET_ERROR_CODES,
  WalletError,
  type WalletStatus,
} from '@/features/wallet'

const CONNECT_BUTTON =
  'mt-2 rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60'

type WalletBindingStatusProps = {
  /** 서버에 등록된 지갑 주소 (소문자). */
  boundAddress: string
}

export default function WalletBindingStatus({ boundAddress }: WalletBindingStatusProps) {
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

  const handleConnect = async () => {
    if (isConnecting) return
    setIsConnecting(true)
    setError(null)
    try {
      const address = await connectWallet()
      setStatus({ kind: 'CONNECTED', address })
    } catch (cause) {
      // 거부는 오류가 아니라 사용자 선택이다. 방금 스스로 누른 취소를 되돌려주지 않는다.
      if (cause instanceof WalletError && cause.code === WALLET_ERROR_CODES.USER_REJECTED) return
      setError(toErrorView(cause, '지갑을 연결하지 못했습니다.'))
    } finally {
      setIsConnecting(false)
    }
  }

  if (error !== null) {
    return (
      <div className="mt-3" role="alert">
        <p className="text-body-sm break-words text-failed">{error.message}</p>
        {error.requestId === undefined ? null : (
          <p className="mt-1 text-body-sm break-all text-failed">오류 번호: {error.requestId}</p>
        )}
      </div>
    )
  }

  // 조회 중에는 아무것도 그리지 않는다. "연결 안 됨" 을 먼저 보여줬다가 바뀌면
  // 사용자가 없는 문제를 걱정하게 된다.
  if (status === null) return null

  const binding: WalletBindingState = resolveWalletBinding(boundAddress, status)

  if (binding.kind === 'MATCHED') {
    return <p className="mt-3 text-body-sm text-n-400">이 브라우저에 연결되어 있습니다.</p>
  }

  if (binding.kind === 'MISMATCHED') {
    return (
      // 나머지 상태는 "아직 안 했다" 지만 이건 **잘못된 지갑으로 무언가를 할 수 있는**
      // 상태다. 지금 화면은 읽기 전용이라 피해가 없지만 베팅에서 드러난다.
      <div className="mt-3 rounded-md border border-failed bg-failed-bg p-3" role="alert">
        <p className="text-body-sm font-medium break-words text-failed">
          등록된 지갑과 다른 지갑이 연결되어 있습니다.
        </p>
        <p className="mt-1 text-body-sm break-all text-failed">
          연결된 주소:{' '}
          <span className="font-mono">{toChecksumAddress(binding.connectedAddress)}</span>
        </p>
        {/*
          연결 버튼을 두지 않는다. eth_requestAccounts 는 이미 연결된 상태에서 계정을
          바꿔 주지 않는다. 눌러도 아무 일이 없는 버튼은 사용자를 속이는 셈이다.
        */}
        <p className="mt-2 text-body-sm break-words text-failed">
          MetaMask 에서 등록된 지갑으로 계정을 전환해 주세요.
        </p>
      </div>
    )
  }

  if (binding.kind === 'DISCONNECTED') {
    return (
      <div className="mt-3">
        <p className="text-body-sm break-words text-n-400">
          이 브라우저에 연결되어 있지 않습니다. 지갑이 필요한 기능을 쓸 때 연결하면 됩니다.
        </p>
        <button
          className={CONNECT_BUTTON}
          disabled={isConnecting}
          onClick={handleConnect}
          type="button"
        >
          {isConnecting ? '연결 요청 중…' : '지갑 연결하기'}
        </button>
      </div>
    )
  }

  return (
    <p className="mt-3 text-body-sm break-words text-n-400">
      이 브라우저에 MetaMask 가 설치되어 있지 않습니다. 등록된 지갑은 그대로 유지됩니다.
    </p>
  )
}
