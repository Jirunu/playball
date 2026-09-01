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

const METAMASK_DOWNLOAD_URL = 'https://metamask.io/download/'

const PRIMARY_BUTTON =
  'w-full rounded-md bg-slate-900 px-4 py-2.5 font-medium text-white outline-none hover:bg-slate-700 focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto'
const SECONDARY_BUTTON =
  'w-full rounded-md border border-slate-300 bg-white px-4 py-2.5 font-medium outline-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto'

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
      <p className="text-sm break-words text-red-700" role="alert">
        {error}
      </p>
    )

  return (
    <section className="space-y-4" aria-live="polite">
      <h2 className="text-lg font-semibold">지갑 연결</h2>

      {status === null ? <p className="text-slate-600">지갑 상태를 확인하는 중입니다…</p> : null}

      {status?.kind === 'NOT_INSTALLED' ? (
        <div className="space-y-3">
          <p className="break-words text-slate-600">
            MetaMask 가 설치되어 있지 않습니다. 설치한 뒤 이 화면을 새로 고쳐 주세요.
          </p>
          <a
            className="inline-block font-medium text-indigo-600 underline outline-none hover:text-indigo-700 focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2"
            href={METAMASK_DOWNLOAD_URL}
            rel="noreferrer noopener"
            target="_blank"
          >
            MetaMask 설치 페이지 열기
          </a>
        </div>
      ) : null}

      {status?.kind === 'DISCONNECTED' ? (
        <div className="space-y-3">
          <p className="break-words text-slate-600">
            가입에는 지갑 주소가 필요합니다. MetaMask 에서 사용할 계정을 선택해 주세요.
          </p>
          {errorMessage}
          <button
            className={PRIMARY_BUTTON}
            disabled={isBusy}
            onClick={handleConnect}
            type="button"
          >
            {isBusy ? '연결하는 중…' : '지갑 연결'}
          </button>
        </div>
      ) : null}

      {status?.kind === 'CONNECTED' ? (
        <div className="space-y-4">
          <div className="space-y-1">
            <p className="text-sm font-medium">연결된 지갑 주소</p>
            {/* 축약하지 않는다. 사용자가 자기 지갑이 맞는지 대조하는 화면이다. */}
            <p className="rounded-md bg-slate-50 px-3 py-2 font-mono text-sm break-all">
              {toChecksumAddress(status.address)}
            </p>
          </div>

          {chainId !== null && !isSupportedChain(chainId) ? (
            <div className="space-y-3">
              <p className="break-words text-red-700">
                지원하지 않는 네트워크에 연결되어 있습니다. {targetChain.name} 으로 전환해야 다음
                단계로 갈 수 있습니다.
              </p>
              {errorMessage}
              <button
                className={PRIMARY_BUTTON}
                disabled={isBusy}
                onClick={handleSwitchNetwork}
                type="button"
              >
                {isBusy ? '전환하는 중…' : `${targetChain.name} 으로 전환`}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="break-words text-slate-600">
                아직 이 지갑이 본인 것인지 확인되지 않았습니다. 다음 단계에서 서명으로 소유권을
                확인합니다.
              </p>
              {errorMessage}
              <button
                className={PRIMARY_BUTTON}
                disabled={isBusy || walletAddress === null}
                onClick={onContinue}
                type="button"
              >
                서명 단계로
              </button>
            </div>
          )}
        </div>
      ) : null}

      <button className={SECONDARY_BUTTON} onClick={onBack} type="button">
        정보 입력으로 돌아가기
      </button>
    </section>
  )
}
