import { useEffect, useRef, useState } from 'react'

import { toErrorMessage } from '@/app/api/errorView'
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

/**
 * 상태별 제목 (S15P21A503-664).
 *
 * 🔴 **바깥 `h1` 과 겹치지 않아야 한다.** `SignupFlow` 가 이 단계에서
 * `먼저 지갑을 연결해주세요` 를 이미 띄우므로, 여기서 또 "연결해주세요" 라고 하면 한 화면이
 * 같은 요구를 두 번 한다. 그래서 **지금 무엇을 해야 하는지**로 갈라 쓴다.
 *
 * `CHECKING` 은 `WalletStatus` 에 없는 키다 — `status` 가 `null`(조회 중)인 경우를 같은
 * 표에서 다루려고 여기서만 쓴다.
 */
const STATUS_HEADINGS: Record<WalletStatus['kind'] | 'CHECKING', string> = {
  CHECKING: '지갑을 확인하는 중이에요',
  NOT_INSTALLED: 'MetaMask 설치가 필요해요',
  DISCONNECTED: '사용할 계정을 선택해주세요',
  CONNECTED: '지갑 연결이 확인됐어요.',
}

type SignupWalletStepProps = {
  walletAddress: string | null
  onConnected: (address: string | null) => void
  onContinue: () => void
}

export default function SignupWalletStep({
  walletAddress,
  onConnected,
  onContinue,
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
        setError(toErrorMessage(cause, '지갑 상태를 확인하지 못했어요.'))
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
      setError(toErrorMessage(cause, '요청을 처리하지 못했어요.'))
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
        {/*
          🔴 **다음은 `정보 입력` 이다** (S15P21A503-664). `-603` 이 지갑을 1단계로 올리면서
          `SignupFlow` 의 `onContinue` 는 `'information'` 으로 바꿨는데 이 라벨이 `서명` 인
          채로 남아, 왼쪽 단계 기둥과 버튼이 서로 다른 말을 하고 있었다.

          `STEP_LABELS` 에서 끌어오지 않는다 — 이 컴포넌트가 *"내가 몇 번째인지"* 를 알아야
          해서 `signupSteps` 의존이 늘고, 얻는 것은 문자열 하나의 자동 동기화뿐이다.
        */}
        정보 입력 <span aria-hidden="true">→</span>
      </button>
    ) : status?.kind === 'NOT_INSTALLED' ? (
      /*
        설치 페이지가 이 갈래의 accent 다 — 순서상 ①이고, 이 화면을 처음 보는 사람이
        압도적으로 많다. 설치하고 돌아온 사람이 누를 `새로고침` 은 보조로 옆에 둔다.

        링크지만 버튼처럼 보인다. 여기서 할 일이 "이동" 이라 `<a>` 가 맞고, 새 탭으로
        나가므로 이 화면의 입력 상태는 그대로 남는다.
      */
      <a
        className={`${ACCENT_BUTTON} inline-block`}
        href={METAMASK_DOWNLOAD_URL}
        rel="noreferrer noopener"
        target="_blank"
      >
        설치 페이지 열기 <span aria-hidden="true">↗</span>
        <span className="sr-only">(새 탭에서 열림)</span>
      </a>
    ) : null

  return (
    <section className="space-y-4" aria-live="polite">
      {/*
        🔴 **상태마다 다른 제목을 쓴다** (S15P21A503-664). 앞서는 상태와 무관하게
        `MetaMask 지갑을 연결해주세요.` 하나였는데, 바깥 `h1`(`먼저 지갑을 연결해주세요`)과
        같은 말이라 한 화면에서 같은 요구를 두 번 했다.

        이 영역이 `aria-live="polite"` 라서 제목이 바뀌면 **스크린리더가 그것도 읽어 준다** —
        상태가 바뀐 것을 알리는 것이 목적이므로 그 편이 낫다.
      */}
      <h2 className="text-h3 break-words">{STATUS_HEADINGS[status?.kind ?? 'CHECKING']}</h2>

      {status === null ? <p className="text-n-400">잠시만 기다려 주세요.</p> : null}

      {status?.kind === 'NOT_INSTALLED' ? (
        <div className="space-y-4">
          {/*
            🔴 **이탈이 가장 큰 자리라 순서를 눈에 보이게 쓴다** (S15P21A503-664). 앞서는
            "설치한 뒤 새로 고쳐 주세요" 한 줄과 링크가 전부였다.

            `<ol>` 을 쓴다 — 숫자를 글자로 찍으면 순서가 있다는 사실이 접근성 트리에 안 남는다.
          */}
          {/*
            🔴 **새로고침을 없앨 수는 없다.** 확장이 주입하는 `window.ethereum` 은 페이지
            로드 시점에 붙어서, 설치만 하고 이 화면에 머물면 아무리 다시 눌러도 객체 자체가
            없다. 없앨 수 없으니 ② 로 예고하고 아래에 버튼을 준다.

            왜 새로고침이 필요한지를 덧붙여 설명하지 않는다 — 사용자가 알아야 할 것은
            **무엇을 하면 되는지**이고, 브라우저 확장의 주입 시점은 그 답이 아니다.
          */}
          <ol className="list-decimal space-y-1 pl-5 text-n-500">
            <li className="break-words">MetaMask 설치 페이지에서 확장 프로그램을 설치하세요</li>
            <li className="break-words">설치가 끝나면 이 화면을 새로고침하세요</li>
          </ol>
        </div>
      ) : null}

      {status?.kind === 'DISCONNECTED' ? (
        /*
          🔴 **`h2` 와 같은 말을 하지 않는다** (S15P21A503-664). 앞 문장은
          *"MetaMask 에서 사용할 계정을 선택해 주세요"* 였는데, 제목이 상태별로 바뀌면서
          그 말을 제목이 이미 한다. 본문은 **제목이 말하지 않는 것**을 말해야 한다.

          연결이 무엇을 하는지가 그 자리다 — `connectWallet` 은 `eth_requestAccounts` 만
          부르므로 실제로 주소만 읽어 온다. 서명은 3단계에서 따로 요청한다.
        */
        <p className="break-words text-n-400">
          연결하면 지갑 주소만 읽어 와요. 서명은 다음 단계에서 따로 요청해요.
        </p>
      ) : null}

      {status?.kind === 'CONNECTED' ? (
        <div className="space-y-4">
          {/*
            라벨(`연결된 지갑 주소`)을 뗐다 (S15P21A503-664). 제목 바로 아래 `font-mono` 에
            회색 면이라 라벨 없이도 주소임이 읽힌다.

            축약하지 않는다. 사용자가 자기 지갑이 맞는지 대조하는 화면이다.
          */}
          <p className="rounded-md bg-n-50 px-3 py-2 font-mono text-body-sm break-all">
            {toChecksumAddress(status.address)}
          </p>

          {/*
            정상 연결일 때는 설명을 덧붙이지 않는다 (S15P21A503-664). 제목이 이미
            *"확인됐다"* 를 말하고 다음 할 일은 `정보 입력 →` 버튼이 말한다 — 서명 단계에서
            무엇을 하는지는 **그 단계에 가면 그 화면이** 말한다.

            잘못된 네트워크일 때만 남긴다. 그때는 버튼이 `전환` 으로 바뀌는데, 왜 전환해야
            하는지는 버튼만으로 알 수 없다.
          */}
          {isWrongNetwork ? (
            <p className="break-words text-failed">
              지원하지 않는 네트워크에 연결되어 있어요. {targetChain.name} 으로 전환해야 다음 단계로
              갈 수 있어요.
            </p>
          ) : null}
        </div>
      ) : null}

      {errorMessage}

      {/*
        🔴 되돌아가기가 없다 — 이 단계가 1번이다 (S15P21A503-603). 진행만 오른쪽 끝에 둔다.
        읽는 방향과 진행 방향은 그대로 같다.

        미설치 갈래에만 보조 버튼이 하나 더 붙는다 (S15P21A503-664). 설치하고 돌아온
        사람이 주소창을 만지지 않아도 되게 하는 자리다 — accent 는 설치 페이지 쪽이다.
      */}
      <div className="flex flex-wrap justify-end gap-2">
        {status?.kind === 'NOT_INSTALLED' ? (
          <button
            className={SECONDARY_BUTTON}
            onClick={() => {
              window.location.reload()
            }}
            type="button"
          >
            새로고침
          </button>
        ) : null}
        {primaryAction}
      </div>
    </section>
  )
}
