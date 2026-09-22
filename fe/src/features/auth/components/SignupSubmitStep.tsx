import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { CONSENT_VERSIONS } from '@app/shared'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter } from '@/features/auth/adapters/authAdapter'
import type { SignupSignature } from '@/features/auth/components/SignupSignatureStep'
import {
  toSupportedTeam,
  type SignupInformationDraft,
} from '@/features/auth/components/signupInformationFields'
import type { SignupStep } from '@/features/auth/components/signupSteps'
import { formatExpiry, msUntilExpiry } from '@/features/auth/lib/nonceExpiry'
import { AUTH_ERROR_CODES, type AuthUser } from '@/features/auth/model/types'
import { toChecksumAddress } from '@/features/wallet'
import { ACCENT_BUTTON, SECONDARY_BUTTON } from '@/features/auth/components/buttonStyles'

/**
 * 제출 실패를 어느 단계로 되돌려 보낼지.
 *
 * 4단계까지 온 사용자에게 "이미 사용 중인 아이디입니다" 만 주면 어디서 고쳐야 할지 모른다.
 * 되돌아갈 단계를 문구에 적고, 그 단계로 가는 버튼도 함께 준다.
 */
type SubmitFailure = {
  message: string
  /** 되돌아갈 단계. 알 수 없는 오류에는 없다 — 사용자가 고칠 수 있는 실패가 아니다. */
  retryAt?: Extract<SignupStep, 'information' | 'wallet' | 'signature'>
}

/**
 * 코드 하나에 대한 처리.
 *
 * 🔴 **`message` 가 없으면 서버 `message` 를 그대로 쓴다** (S15P21A503-884). 한 코드에
 * 문장이 여럿 매달린 경우가 있어서다 — `USER_NAME_NOT_ALLOWED` 하나에 아이디/닉네임 ×
 * 사칭어/욕설로 **네 문장**이 달린다. 여기 고정 문구를 적으면 넷 중 셋이 틀린다.
 * 되돌아갈 단계만 알려주면 되는 코드는 `retryAt` 만 적는다.
 */
type FailureRule = Partial<SubmitFailure>

const FAILURE_BY_CODE: Record<string, FailureRule> = {
  [AUTH_ERROR_CODES.USER_LOGIN_ID_DUPLICATED]: {
    message: '이미 사용 중인 아이디예요. 정보 입력 단계로 돌아가 다른 아이디를 입력해 주세요.',
    retryAt: 'information',
  },
  [AUTH_ERROR_CODES.USER_NICKNAME_DUPLICATED]: {
    message: '이미 사용 중인 닉네임이에요. 정보 입력 단계로 돌아가 다른 닉네임을 입력해 주세요.',
    retryAt: 'information',
  },
  [AUTH_ERROR_CODES.WALLET_ALREADY_BOUND]: {
    message:
      '이미 다른 계정에 연결된 지갑이에요. 지갑 연결 단계로 돌아가 다른 지갑을 연결해 주세요.',
    retryAt: 'wallet',
  },
  [AUTH_ERROR_CODES.NONCE_EXPIRED]: {
    message: '서명이 만료됐어요. 서명 단계로 돌아가 다시 서명해 주세요.',
    retryAt: 'signature',
  },
  [AUTH_ERROR_CODES.SIGNATURE_INVALID]: {
    message: '지갑 서명을 확인할 수 없어요. 서명 단계로 돌아가 다시 서명해 주세요.',
    retryAt: 'signature',
  },
  /*
    아이디·닉네임에 사용 금지어가 있다 (S15P21A503-884).

    🔴 **문구를 적지 않는다.** 서버가 어느 칸의 무슨 위반인지 아는 네 문장 중 하나를 주고
    (`be/src/common/moderation/restricted-name.ts` 의 `MESSAGES`), FE 는 그것을 그대로
    그린다. 중복 확인에서 걸렀으면 여기까지 오지 않지만, **API 를 직접 불러 제출한 경우**
    이 경로로 온다.
  */
  [AUTH_ERROR_CODES.USER_NAME_NOT_ALLOWED]: { retryAt: 'information' },
}

function toSubmitFailure(cause: unknown): SubmitFailure {
  const known = cause instanceof ApiError ? FAILURE_BY_CODE[cause.code] : undefined

  // 알 수 없는 오류는 되돌려 보낼 단계가 없다.
  const view: ErrorView = toErrorView(cause, '가입을 완료하지 못했어요.')
  const message = known?.message ?? view.message

  return known?.retryAt === undefined ? { message } : { message, retryAt: known.retryAt }
}

const STEP_LABEL_FOR_RETRY: Record<NonNullable<SubmitFailure['retryAt']>, string> = {
  information: '정보 입력으로 돌아가기',
  wallet: '지갑 연결로 돌아가기',
  signature: '서명으로 돌아가기',
}

type SignupSubmitStepProps = {
  information: SignupInformationDraft
  walletAddress: string | null
  signature: SignupSignature | null
  onBack: () => void
  onGoToStep: (step: SignupStep) => void
}

export default function SignupSubmitStep({
  information,
  walletAddress,
  signature,
  onBack,
  onGoToStep,
}: SignupSubmitStepProps) {
  const [failure, setFailure] = useState<SubmitFailure | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [created, setCreated] = useState<AuthUser | null>(null)
  const submitLockRef = useRef(false)

  // 만료는 상태가 아니라 파생값이다. 매 렌더에서 지금 시각과 비교하면 어긋날 여지가 없다.
  const isExpired = signature !== null && msUntilExpiry(signature.expiresAt) <= 0
  const [, markExpiryReached] = useState(0)

  /**
   * 이 화면에 머무는 동안 만료되는 경우를 잡는다.
   *
   * 논스는 5분이고 요약을 읽는 데 시간이 걸린다. 만료된 서명으로 제출하면 서버가 거절하는데,
   * 그 실패를 미리 막아 주는 편이 낫다.
   */
  useEffect(() => {
    if (signature === null) return
    const remaining = msUntilExpiry(signature.expiresAt)
    if (remaining <= 0) return

    const timer = setTimeout(() => markExpiryReached((tick) => tick + 1), remaining)
    return () => clearTimeout(timer)
  }, [signature])

  const handleSubmit = async () => {
    // 진입 시 한 번 더 확인한다. React state 갱신 전에 연속으로 눌릴 수 있다.
    if (submitLockRef.current) return
    if (walletAddress === null || signature === null || isExpired) return

    submitLockRef.current = true
    setIsSubmitting(true)
    setFailure(null)

    try {
      // passwordConfirmation 은 화면 전용이라 보내지 않는다. 정의되지 않은 필드를
      // 보내면 서버가 400 으로 거절한다.
      const {
        passwordConfirmation: _passwordConfirmation,
        supportedTeam,
        ...account
      } = information

      /*
        🔴 **고르지 않았으면 키를 아예 뺀다** (S15P21A503-725).

        서버의 `@IsIn(KBO_TEAM_CODES)` 목록에 `''` 가 없어서 **빈 문자열을 보내면 400**
        이다. 주소(S15P21A503-652)가 `@Length(1, 255)` 때문에 같은 함정을 가졌던 것과
        똑같고, 거기서는 타입에서 키를 지워 해결했다. 여기서는 폼이 미선택을 표현해야
        해서 값을 들고 있어야 하므로 **보내는 순간에 뺀다.**

        빼는 자리를 여기 하나로 둔다. 여러 곳에서 다루면 한쪽만 고쳐지는 날 조용히
        400 이 난다.
      */
      const team = toSupportedTeam(supportedTeam)
      const supported = team === undefined ? {} : { supportedTeam: team }

      // AbortSignal 을 받지 않는다. POST 를 끊어도 서버 생성이 취소되지 않아,
      // 실제로 만들어진 계정을 사용자에게 못 알려주는 상태가 된다.
      /*
        🔴 **동의 버전을 상수에서 그대로 싣는다** (S15P21A503-726).

        동의 여부를 이 자리로 들고 오지 않는다 — 동의 단계를 통과하지 못하면 이 화면에
        도달할 수 없으므로, 여기서 다시 확인하는 것은 일어날 수 없는 상황에 대한 방어다.

        **본문과 상수가 같은 번들에 실린다.** 그래서 보내는 값은 늘 *사용자가 방금 읽은
        글의 판*이다. 서버는 현재 버전 하나만 받으므로(`@IsIn`), 구버전 약관을 띄운 채
        배포된 FE 는 그 자리에서 400 으로 드러난다 (S15P21A503-722).
      */
      const user = await authAdapter.signUp({
        ...account,
        ...supported,
        agreedTermsVersion: CONSENT_VERSIONS.TERMS_OF_SERVICE,
        agreedPrivacyVersion: CONSENT_VERSIONS.PRIVACY_COLLECTION,
        // 소문자로 보낸다. 체크섬 표기는 화면에서만 쓴다.
        walletAddress,
        walletSignature: signature.walletSignature,
        nonce: signature.nonce,
      })
      setCreated(user)
    } catch (cause) {
      setFailure(toSubmitFailure(cause))
    } finally {
      submitLockRef.current = false
      setIsSubmitting(false)
    }
  }

  if (created !== null) {
    return (
      <section className="space-y-4" aria-labelledby="signup-done-heading">
        <h2 className="text-h2 break-words" id="signup-done-heading">
          가입이 완료됐어요
        </h2>
        <p className="break-words text-n-400">{created.nickname}님, 이제 로그인할 수 있어요.</p>

        <div className="space-y-1">
          <p className="font-medium">연결된 지갑 주소</p>
          <p className="rounded-md bg-n-50 px-3 py-2 font-mono text-body-sm break-all">
            {toChecksumAddress(created.walletAddress)}
          </p>
        </div>

        {/* 자동 로그인하지 않는다. 토큰은 로그인(Slice 0.1.5)이 발급한다. */}
        <Link className={ACCENT_BUTTON + ' inline-block text-center'} to={ROUTE_PATHS.login}>
          로그인하러 가기
        </Link>
      </section>
    )
  }

  // 서명 없이 이 단계에 있을 수 없지만, 2단계로 돌아가 지갑을 바꾸면 서명이 버려진다.
  if (walletAddress === null || signature === null) {
    return (
      <section className="space-y-4" aria-labelledby="signup-submit-heading">
        <h2 className="text-h2 break-words" id="signup-submit-heading">
          가입 완료
        </h2>
        <p className="break-words text-failed" role="alert">
          지갑 서명이 필요해요. 서명 단계로 돌아가 서명을 받아 주세요.
        </p>
        <div className="flex">
          <button className={SECONDARY_BUTTON} onClick={onBack} type="button">
            <span aria-hidden="true">←</span> 서명
          </button>
        </div>
      </section>
    )
  }

  // 콜백 안에서 failure.retryAt 을 다시 읽으면 좁히기가 풀린다. 지역 상수로 받아 둔다.
  //
  // 'signature' 는 버튼을 만들지 않는다. 화면 하단에 "서명으로 돌아가기" 가 상시로 있어
  // 같은 버튼이 둘이 된다. 문구가 이미 "서명 단계로 돌아가" 라고 안내하므로 충분하다.
  const retryAt = failure?.retryAt === 'signature' ? undefined : failure?.retryAt

  return (
    <section className="space-y-5" aria-labelledby="signup-submit-heading">
      <h2 className="text-h2 break-words" id="signup-submit-heading">
        입력한 정보가 맞는지 확인해주세요.
      </h2>

      <div className="space-y-3">
        <p className="font-medium">입력한 정보</p>
        <dl className="space-y-2 text-body-sm">
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-n-400">아이디</dt>
            <dd className="break-all">{information.loginId}</dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-n-400">닉네임</dt>
            <dd className="break-all">{information.nickname}</dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-n-400">이메일</dt>
            <dd className="break-all">{information.email}</dd>
          </div>
          <div>
            <dt className="text-n-400">지갑 주소</dt>
            {/* 체크섬 표기로 보여준다. 서버로는 소문자로 보낸다. */}
            <dd className="mt-1 rounded-md bg-n-50 px-3 py-2 font-mono break-all">
              {toChecksumAddress(walletAddress)}
            </dd>
          </div>
          <div>
            <dt className="text-n-400">서명</dt>
            {/*
              기본은 접어 둔다. 132자짜리 16진수가 요약을 통째로 밀어내는데, 사용자가
              대조할 대상이 없는 값이다. 바로 위 지갑 주소와 달리 "내 것이 맞나" 를
              판단할 수가 없다. details/summary 라 키보드 조작과 펼침 표시를 브라우저가 한다.
            */}
            <dd className="mt-1">
              <details>
                <summary className="cursor-pointer font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2">
                  받은 서명 보기
                </summary>
                <p className="mt-2 rounded-md bg-n-50 px-3 py-2 font-mono break-all">
                  {signature.walletSignature}
                </p>
              </details>
            </dd>
          </div>
        </dl>
      </div>

      {isExpired ? (
        <p className="break-words text-failed" role="alert">
          서명이 만료됐어요. 서명은 5분간만 유효해요. 서명 단계로 돌아가 다시 서명해 주세요.
        </p>
      ) : formatExpiry(signature.expiresAt) === null ? null : (
        <p className="text-body-sm break-words text-n-400">
          이 서명은 <strong className="font-medium">{formatExpiry(signature.expiresAt)}</strong>{' '}
          까지 유효해요.
        </p>
      )}

      {failure === null ? null : (
        <div role="alert">
          <p className="text-body-sm break-words text-failed">{failure.message}</p>
          {retryAt === undefined ? null : (
            <button
              className={SECONDARY_BUTTON + ' mt-3'}
              onClick={() => onGoToStep(retryAt)}
              type="button"
            >
              {STEP_LABEL_FOR_RETRY[retryAt]}
            </button>
          )}
        </div>
      )}

      {/* 되돌아가기는 왼쪽 끝, 진행은 오른쪽 끝. 읽는 방향과 진행 방향이 같아진다. */}
      <div className="flex justify-between gap-2">
        <button className={SECONDARY_BUTTON} disabled={isSubmitting} onClick={onBack} type="button">
          <span aria-hidden="true">←</span> 서명
        </button>
        <button
          className={ACCENT_BUTTON}
          disabled={isSubmitting || isExpired}
          onClick={handleSubmit}
          type="button"
        >
          {isSubmitting ? '가입 처리 중…' : '가입 완료하기'}
        </button>
      </div>
    </section>
  )
}
