import { useEffect, useRef, useState } from 'react'

import {
  connectWallet,
  getCurrentChainId,
  getWalletStatus,
  isSupportedChain,
  requestNetworkSwitch,
  subscribeToAccountChange,
  subscribeToChainChange,
  targetChain,
  toChecksumAddress,
  type WalletStatus,
} from '@/features/wallet'
import { ACCENT_BUTTON, SECONDARY_BUTTON } from '@/features/auth/components/buttonStyles'

const METAMASK_DOWNLOAD_URL = 'https://metamask.io/download/'

type SignupWalletStepProps = {
  walletAddress: string | null
  onConnected: (address: string | null) => void
  onContinue: () => void
  onBack: () => void
}

export default function SignupWalletStep({
  walletAddress,
  onConnected,
  onContinue,
  onBack,
}: SignupWalletStepProps) {
  // null 은 "아직 조회 중". 미설치와 미연결을 구분해야 해서 boolean 으로는 부족하다.
  const [status, setStatus] = useState<WalletStatus | null>(null)
  const [chainId, setChainId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const busyLockRef = useRef(false)

  // 진입 시 한 번 조회한다. eth_accounts 는 창을 띄우지 않으므로 사용자를 놀라게 하지 않는다.
  useEffect(() => {
    let isActive = true

    const readWallet = async () => {
      try {
        const next = await getWalletStatus()
        if (!isActive) return
        setStatus(next)
        onConnected(next.kind === 'CONNECTED' ? next.address : null)

        if (next.kind !== 'CONNECTED') return
        const currentChainId = await getCurrentChainId()
        if (isActive) setChainId(currentChainId)
      } catch (cause) {
        if (!isActive) return
        setStatus({ kind: 'DISCONNECTED' })
        setError(cause instanceof Error ? cause.message : '지갑 상태를 확인하지 못했습니다.')
      }
    }

    void readWallet()
    return () => {
      isActive = false
    }
  }, [onConnected])

  // 사용자가 MetaMask 에서 계정을 바꾸면 따라간다.
  // 1계정 1지갑이라, 바인딩할 지갑이 아닌 계정으로 서명하는 상황을 여기서 잡아야 한다.
  useEffect(() => {
    return subscribeToAccountChange((address) => {
      setStatus(address === null ? { kind: 'DISCONNECTED' } : { kind: 'CONNECTED', address })
      onConnected(address)
      setError(null)
    })
  }, [onConnected])

  useEffect(() => {
    return subscribeToChainChange((next) => {
      setChainId(next)
      setError(null)
    })
  }, [])

  /** 지갑을 부르는 동작은 전부 이 래퍼를 거친다. 연속 클릭과 오류 문구 처리가 같다. */
  const runWalletAction = async (action: () => Promise<void>) => {
    if (busyLockRef.current) return
    busyLockRef.current = true
    setIsBusy(true)
    setError(null)
    try {
      await action()
    } catch (cause) {
      // WalletError 가 코드별 문구를 이미 들고 있어 화면이 다시 분기할 이유가 없다.
      setError(cause instanceof Error ? cause.message : '요청을 처리하지 못했습니다.')
    } finally {
      busyLockRef.current = false
      setIsBusy(false)
    }
  }

  const handleConnect = () =>
    runWalletAction(async () => {
      const address = await connectWallet()
      setStatus({ kind: 'CONNECTED', address })
      onConnected(address)
      setChainId(await getCurrentChainId())
    })

  const handleSwitchNetwork = () =>
    runWalletAction(async () => {
      await requestNetworkSwitch()
      setChainId(await getCurrentChainId())
    })

  const errorMessage =
    error === null ? null : (
      <p className="text-body-sm break-words text-failed" role="alert">
        {error}
      </p>
    )

  const isWrongNetwork =
    status?.kind === 'CONNECTED' && chainId !== null && !isSupportedChain(chainId)

  /*
   * 상태마다 주 액션이 다르지만 화면에는 하나만 둔다 (§6: 화면당 accent 1개).
   * 버튼을 상태 블록 안에 흩어 두면 되돌아가기와 같은 줄에 세울 수 없어, 여기서 하나로 고른다.
   *
   * 화살표는 **단계를 옮기는 버튼에만** 붙인다. "지갑 연결"·"네트워크 전환" 은 MetaMask
   * 창을 띄우는 동작이지 다음 단계로 가는 것이 아니다 — 화살표를 붙이면 거짓말이 된다.
   */
  const primaryAction =
    status?.kind === 'DISCONNECTED' ? (
      <button className={ACCENT_BUTTON} disabled={isBusy} onClick={handleConnect} type="button">
        {isBusy ? '연결하는 중…' : '지갑 연결'}
      </button>
    ) : isWrongNetwork ? (
      <button
        className={ACCENT_BUTTON}
        disabled={isBusy}
        onClick={handleSwitchNetwork}
        type="button"
      >
        {isBusy ? '전환하는 중…' : `${targetChain.name} 으로 전환`}
      </button>
    ) : status?.kind === 'CONNECTED' ? (
      <button
        className={ACCENT_BUTTON}
        disabled={isBusy || walletAddress === null}
        onClick={onContinue}
        type="button"
      >
        서명 <span aria-hidden="true">→</span>
      </button>
    ) : null

  return (
    <section className="space-y-4" aria-live="polite">
      <h2 className="text-h3 break-words">MetaMask 지갑을 연결해주세요.</h2>

      {status === null ? <p className="text-n-400">지갑 상태를 확인하는 중입니다…</p> : null}

      {status?.kind === 'NOT_INSTALLED' ? (
        <div className="space-y-3">
          <p className="break-words text-n-400">
            MetaMask 가 설치되어 있지 않습니다. 설치한 뒤 이 화면을 새로 고쳐 주세요.
          </p>
          <a
            className="inline-block font-medium text-navy-l1 underline outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            href={METAMASK_DOWNLOAD_URL}
            rel="noreferrer noopener"
            target="_blank"
          >
            MetaMask 설치 페이지 열기
          </a>
        </div>
      ) : null}

      {status?.kind === 'DISCONNECTED' ? (
        <p className="break-words text-n-400">
          가입에는 지갑 주소가 필요합니다. MetaMask 에서 사용할 계정을 선택해 주세요.
        </p>
      ) : null}

      {status?.kind === 'CONNECTED' ? (
        <div className="space-y-4">
          <div className="space-y-1">
            <p className="text-body-sm font-medium">연결된 지갑 주소</p>
            {/* 축약하지 않는다. 사용자가 자기 지갑이 맞는지 대조하는 화면이다. */}
            <p className="rounded-md bg-n-50 px-3 py-2 font-mono text-body-sm break-all">
              {toChecksumAddress(status.address)}
            </p>
          </div>

          {isWrongNetwork ? (
            <p className="break-words text-failed">
              지원하지 않는 네트워크에 연결되어 있습니다. {targetChain.name} 으로 전환해야 다음
              단계로 갈 수 있습니다.
            </p>
          ) : (
            <p className="break-words text-n-400">다음 서명 단계에서 지갑의 소유권을 인증합니다.</p>
          )}
        </div>
      ) : null}

      {errorMessage}

      {/* 되돌아가기는 왼쪽 끝, 진행은 오른쪽 끝. 읽는 방향과 진행 방향이 같아진다. */}
      <div className="flex justify-between gap-2">
        <button className={SECONDARY_BUTTON} onClick={onBack} type="button">
          <span aria-hidden="true">←</span> 정보 입력
        </button>
        {primaryAction}
      </div>
    </section>
  )
}
