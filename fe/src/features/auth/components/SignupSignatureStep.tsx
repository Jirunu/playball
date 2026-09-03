import { useEffect, useRef, useState } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { authAdapter } from '@/features/auth/adapters/authAdapter'
import { formatExpiry, msUntilExpiry } from '@/features/auth/lib/nonceExpiry'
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

type SignupSignatureStepProps = {
  walletAddress: string | null
  signature: SignupSignature | null
  onSigned: (signature: SignupSignature) => void
  onBack: () => void
  onContinue: () => void
}

export default function SignupSignatureStep({
  walletAddress,
  signature,
  onSigned,
  onBack,
  onContinue,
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

      // 곧바로 다음 단계로 넘긴다. MetaMask 승인이 이미 사용자의 의사표시라 한 번 더
      // 누르게 할 이유가 없고, 논스 5분이 도는 중이라 관문을 줄일수록 만료를 덜 겪는다.
      //
      // effect 로 옮기면 안 된다. 서명이 남아 있는 한 4단계에서 "서명으로 돌아가기" 를
      // 눌러도 즉시 다시 튕겨 나가 되돌아갈 방법이 사라진다.
      onContinue()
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
      <h2 className="text-lg font-semibold break-words">본인의 지갑에 서명해주세요.</h2>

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
            // 사용자가 겁내는 것은 "기록" 이 아니라 "돈" 이다. 서명 팝업이 송금 팝업과
            // 비슷하게 생겨서 나오는 걱정이라, 무료·비기록 같은 용어 대신 무엇이 일어나지
            // 않는지를 직접 말한다.
            <p className="break-words text-slate-600">
              이 지갑이 본인 것인지 확인합니다. 수수료가 들지 않고, 지갑에서 자산이 빠져나가지
              않습니다.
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
          {/*
            "서버가 확인합니다" 라고 덧붙이지 않는다. 사용자가 그 사실로 할 수 있는 일이
            없고 "아직 안 끝났나" 로 읽힌다. 서명자 주소 대조는 바로 위 handleSign 이
            이미 했다 — 확인되지 않은 상태도 아니다.
          */}
          {/*
            서명값 자체는 여기서 보여주지 않는다. 서명에 성공하면 곧바로 넘어가므로 이
            화면은 되돌아왔을 때만 보이고, 요약(4단계)이 실제로 읽히는 화면이다.
          */}
          <p className="break-words text-slate-600">서명이 완료되었습니다.</p>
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
          {/*
            서명에 성공하면 자동으로 넘어가므로 이 버튼은 4단계에서 되돌아왔을 때만 보인다.
            "가입 완료로" 는 누르면 가입이 되는 것처럼 읽혔는데 실제로 하는 일은 입력 내용을
            다시 보여주는 것뿐이라 이름을 바꿨다.
          */}
          <button className={PRIMARY_BUTTON} onClick={onContinue} type="button">
            입력 내용 확인하기
          </button>
        </div>
      )}

      <button className={SECONDARY_BUTTON} onClick={onBack} type="button">
        지갑 연결로 돌아가기
      </button>
    </section>
  )
}
