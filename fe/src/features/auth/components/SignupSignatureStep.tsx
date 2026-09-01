import { useRef, useState } from 'react'

import { authAdapter } from '@/features/auth/adapters/authAdapter'
import { signMessage, toChecksumAddress } from '@/features/wallet'

const PRIMARY_BUTTON =
  'w-full rounded-md bg-slate-900 px-4 py-2.5 font-medium text-white outline-none hover:bg-slate-700 focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto'
const SECONDARY_BUTTON =
  'w-full rounded-md border border-slate-300 bg-white px-4 py-2.5 font-medium outline-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto'

export type SignupSignature = {
  nonce: string
  walletSignature: string
  /** 논스 만료 시각 (ISO 8601). 화면 안내용이며 검증은 서버가 논스 안의 값으로 한다. */
  expiresAt: string
}

/**
 * 서명 문구 안의 만료 시각은 서버가 UTC 로 넣어 보낸다. 그 문구는 글자 하나도 바꿀 수 없어
 * MetaMask 창에는 UTC 가 그대로 뜬다. 대신 응답의 expiresAt 은 화면 안내용이라 이렇게
 * 사람이 읽는 형식으로 바꿔도 된다.
 *
 * 브라우저 시간대를 그대로 쓴다 — 사용자가 실제로 사는 시간대가 기준이어야 한다.
 */
function formatExpiry(expiresAt: string): string | null {
  const time = new Date(expiresAt)
  if (Number.isNaN(time.getTime())) return null
  return new Intl.DateTimeFormat('ko-KR', { timeStyle: 'short' }).format(time)
}

type SignupSignatureStepProps = {
  walletAddress: string | null
  signature: SignupSignature | null
  onSigned: (signature: SignupSignature) => void
  onBack: () => void
}

export default function SignupSignatureStep({
  walletAddress,
  signature,
  onSigned,
  onBack,
}: SignupSignatureStepProps) {
  const [error, setError] = useState<string | null>(null)
  const [isSigning, setIsSigning] = useState(false)
  const signLockRef = useRef(false)

  /**
   * 논스를 여기서 받는다. 화면에 들어올 때가 아니다.
   *
   * 논스는 발급 시점부터 5분이면 만료된다. 진입 시 받아 두면 사용자가 화면을 열어 두고
   * 딴짓하는 동안 만료되고, MetaMask 에서 분명히 승인했는데 실패해 원인이 보이지 않는다.
   * 버튼을 누른 직후에 받아 발급과 서명 사이를 몇 초로 줄인다.
   */
  const handleSign = async () => {
    if (walletAddress === null || signLockRef.current) return

    signLockRef.current = true
    setIsSigning(true)
    setError(null)
    try {
      const challenge = await authAdapter.requestWalletNonce(walletAddress)
      // 서버가 준 문구를 그대로 넘긴다. 한 글자만 달라도 서버가 복구한 주소가 달라진다.
      const walletSignature = await signMessage(walletAddress, challenge.message)
      onSigned({ nonce: challenge.nonce, walletSignature, expiresAt: challenge.expiresAt })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '서명을 받지 못했습니다.')
    } finally {
      signLockRef.current = false
      setIsSigning(false)
    }
  }

  if (walletAddress === null) {
    return (
      <section className="space-y-4" aria-live="polite">
        <h2 className="text-lg font-semibold">서명</h2>
        <p className="break-words text-slate-600">
          연결된 지갑이 없습니다. 지갑 연결 단계로 돌아가 주세요.
        </p>
        <button className={SECONDARY_BUTTON} onClick={onBack} type="button">
          지갑 연결로 돌아가기
        </button>
      </section>
    )
  }

  return (
    <section className="space-y-4" aria-live="polite">
      <h2 className="text-lg font-semibold">서명</h2>

      <div className="space-y-1">
        <p className="text-sm font-medium">연결된 지갑 주소</p>
        <p className="rounded-md bg-slate-50 px-3 py-2 font-mono text-sm break-all">
          {toChecksumAddress(walletAddress)}
        </p>
      </div>

      {signature === null ? (
        <div className="space-y-3">
          <p className="break-words text-slate-600">
            이 지갑의 주인인지 확인하기 위해 서명이 필요합니다. 서명은 무료이며 블록체인에 기록되지
            않습니다.
          </p>
          {error === null ? null : (
            <p className="text-sm break-words text-red-700" role="alert">
              {error}
            </p>
          )}
          <button
            className={PRIMARY_BUTTON}
            disabled={isSigning}
            onClick={handleSign}
            type="button"
          >
            {isSigning ? '서명 요청 중…' : '서명하기'}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-medium">받은 서명</p>
            <p className="rounded-md bg-slate-50 px-3 py-2 font-mono text-sm break-all">
              {signature.walletSignature}
            </p>
          </div>
          {/*
            "검증되었습니다" 라고 쓰지 않는다. 프론트가 아는 것은 지갑이 서명을 돌려줬다는
            것뿐이고, 논스 만료나 서명 계정 불일치는 서버만 판단할 수 있다.
          */}
          <p className="break-words text-slate-600">
            서명을 받았습니다. 이 지갑의 주인인지는 가입 요청 시 서버가 확인합니다.
          </p>
          {/*
            서명해 두고 가입 완료를 늦게 누르면 논스가 만료돼 실패한다. 만료가 언제인지
            먼저 알려 두면 사용자가 그 실패를 안 겪는다.
          */}
          {formatExpiry(signature.expiresAt) === null ? null : (
            <p className="text-sm break-words text-slate-600">
              이 서명은 <strong className="font-medium">{formatExpiry(signature.expiresAt)}</strong>{' '}
              까지 유효합니다. 그 전에 가입을 완료해 주세요.
            </p>
          )}
        </div>
      )}

      <button className={SECONDARY_BUTTON} onClick={onBack} type="button">
        지갑 연결로 돌아가기
      </button>
    </section>
  )
}
