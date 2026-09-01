import { useState } from 'react'
import { Link } from 'react-router'

import SignupInformationStep from '@/features/auth/components/SignupInformationStep'
import SignupWalletStep from '@/features/auth/components/SignupWalletStep'
import {
  createEmptySignupInformation,
  SIGNUP_INFORMATION_FIELDS,
  updateSignupInformation,
  type SignupInformationDraft,
  type SignupInformationKey,
} from '@/features/auth/components/signupInformationFields'

export type SignupStep = 'information' | 'wallet' | 'signature'

const STEP_LABELS: Record<SignupStep, string> = {
  information: '정보 입력',
  wallet: '지갑 연결',
  signature: '서명',
}

export default function SignupFlow() {
  const [currentStep, setCurrentStep] = useState<SignupStep>('information')
  const [information, setInformation] = useState<SignupInformationDraft>(
    createEmptySignupInformation,
  )
  // 소문자 주소로 보관한다. 서명 티켓(S15P21A503-122)이 이 값을 받아 가입 요청에 싣는다.
  const [walletAddress, setWalletAddress] = useState<string | null>(null)

  const handleInformationChange = (field: SignupInformationKey, value: string) => {
    setInformation((current) => updateSignupInformation(current, field, value))
  }

  return (
    <section className="mx-auto w-full max-w-xl space-y-8" aria-labelledby="signup-heading">
      <header className="space-y-3">
        <p className="text-sm font-medium text-slate-600">회원가입</p>
        <h1 className="text-2xl font-semibold break-words" id="signup-heading">
          서비스 이용 정보를 입력해주세요
        </h1>
        <p className="break-words text-slate-600">
          정보 입력 후 지갑 연결과 서명 단계를 차례로 진행합니다.
        </p>
      </header>

      <nav aria-label="회원가입 진행 단계">
        <ol className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
          {(Object.keys(STEP_LABELS) as SignupStep[]).map((step, index) => (
            <li
              aria-current={currentStep === step ? 'step' : undefined}
              // 색만으로 구분하지 않는다. 배경·테두리와 함께 굵기를 바꿔 색각 이상에서도 읽힌다.
              className={`rounded-md border px-3 py-2 break-words ${
                currentStep === step
                  ? 'border-slate-900 bg-slate-900 font-medium text-white'
                  : 'border-slate-200 bg-white'
              }`}
              key={step}
            >
              {index + 1}. {STEP_LABELS[step]}
              {currentStep === step ? <span className="sr-only"> (현재 단계)</span> : null}
            </li>
          ))}
        </ol>
      </nav>

      <div className="rounded-lg border border-slate-200 bg-white p-4 sm:p-6">
        {currentStep === 'information' ? (
          <SignupInformationStep
            fields={SIGNUP_INFORMATION_FIELDS}
            onChange={handleInformationChange}
            onContinue={() => setCurrentStep('wallet')}
            values={information}
          />
        ) : null}

        {currentStep === 'wallet' ? (
          <SignupWalletStep
            onBack={() => setCurrentStep('information')}
            onConnected={setWalletAddress}
            onContinue={() => setCurrentStep('signature')}
            walletAddress={walletAddress}
          />
        ) : null}

        {currentStep === 'signature' ? (
          <section className="space-y-4" aria-live="polite">
            <h2 className="text-lg font-semibold">{STEP_LABELS[currentStep]}</h2>
            <p className="break-words text-slate-600">
              이 단계의 기능은 후속 작업에서 연결됩니다. 입력한 정보는 이전 단계로 돌아가도
              유지됩니다.
            </p>
            <button
              className="rounded-md border border-slate-300 bg-white px-4 py-2 font-medium outline-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2"
              onClick={() => setCurrentStep('wallet')}
              type="button"
            >
              지갑 연결로 돌아가기
            </button>
          </section>
        ) : null}
      </div>

      <p className="text-center text-sm text-slate-600">
        이미 계정이 있나요?{' '}
        <Link
          className="font-medium text-slate-900 underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2"
          to="/login"
        >
          로그인
        </Link>
      </p>
    </section>
  )
}
