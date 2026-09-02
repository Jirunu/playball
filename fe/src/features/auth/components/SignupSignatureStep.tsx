import { useEffect, useRef, useState } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { authAdapter } from '@/features/auth/adapters/authAdapter'
import {
  recoverSigner,
  signMessage,
  toChecksumAddress,
  WALLET_ERROR_CODES,
  WalletError,
} from '@/features/wallet'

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

/** 만료까지 남은 밀리초. 읽을 수 없는 값이면 만료로 본다 — 못 쓰는 서명이기는 마찬가지다. */
function msUntilExpiry(expiresAt: string): number {
  const time = new Date(expiresAt).getTime()
  return Number.isNaN(time) ? 0 : time - Date.now()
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
  const [error, setError] = useState<ErrorView | null>(null)
  const [isSigning, setIsSigning] = useState(false)
  const signLockRef = useRef(false)

  // 만료 시각이 되면 화면을 다시 그리게 하는 용도. 값 자체는 읽지 않는다.
  const [, markExpiryReached] = useState(0)

  // 만료는 상태가 아니라 파생값이다. 매 렌더에서 지금 시각과 비교하면 어긋날 여지가 없다.
  const isExpired = signature !== null && msUntilExpiry(signature.expiresAt) <= 0

  /**
   * 만료되는 순간에 한 번만 깨운다.
   *
   * 남은 시간을 초 단위로 세는 곳이 화면에 없으므로 매초 다시 그릴 이유가 없다.
   * 화면을 열어 둔 채로 만료되는 경우만 잡으면 된다.
   */
  useEffect(() => {
    if (signature === null) return

    const remaining = msUntilExpiry(signature.expiresAt)
    if (remaining <= 0) return

    const timer = setTimeout(() => markExpiryReached((tick) => tick + 1), remaining)
    return () => clearTimeout(timer)
  }, [signature])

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

      // 보관하기 전에 대조한다. 틀린 서명을 들고 다음 단계로 가면 가입 제출에서 실패하는데,
      // 그때는 원인이 화면에 남아 있지 않다.
      if (recoverSigner(challenge.message, walletSignature) !== walletAddress) {
        throw new WalletError(WALLET_ERROR_CODES.SIGNATURE_ADDRESS_MISMATCH)
      }

      onSigned({ nonce: challenge.nonce, walletSignature, expiresAt: challenge.expiresAt })
    } catch (cause) {
      // 거부는 오류가 아니라 사용자 선택이다. 방금 스스로 누른 취소를 되돌려주지 않는다.
      if (cause instanceof WalletError && cause.code === WALLET_ERROR_CODES.SIGNATURE_REJECTED) {
        return
      }
      // 지갑 오류(WalletError)에는 오류 번호가 없다. 논스 발급 실패 같은 서버 오류에만 붙는다.
      setError(toErrorView(cause, '서명을 받지 못했습니다.'))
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

      {signature === null || isExpired ? (
        <div className="space-y-3">
          {isExpired ? (
            // 만료된 서명값은 보여주지 않는다. 이미 못 쓰는 값이라 남겨 두면 헷갈린다.
            <p className="break-words text-red-700" role="alert">
              서명이 만료되었습니다. 서명은 5분간만 유효합니다. 다시 서명해 주세요.
            </p>
          ) : (
            <p className="break-words text-slate-600">
              이 지갑의 주인인지 확인하기 위해 서명이 필요합니다. 서명은 무료이며 블록체인에
              기록되지 않습니다.
            </p>
          )}
          {error === null ? null : (
            <div role="alert">
              <p className="text-sm break-words text-red-700">{error.message}</p>
              {/* 서버가 낸 오류에만 붙는다. 지갑 오류에는 없다. */}
              {error.requestId === undefined ? null : (
                <p className="mt-1 text-xs break-all text-red-600">오류 번호: {error.requestId}</p>
              )}
            </div>
          )}
          <button
            className={PRIMARY_BUTTON}
            disabled={isSigning}
            onClick={handleSign}
            type="button"
          >
            {isSigning ? '서명 요청 중…' : isExpired ? '다시 서명하기' : '서명하기'}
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
