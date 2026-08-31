import { useState } from 'react'

import SignupInformationStep from '@/features/auth/components/SignupInformationStep'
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
              className="rounded-md border border-slate-200 bg-white px-3 py-2 break-words"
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
        ) : (
          <section className="space-y-4" aria-live="polite">
            <h2 className="text-lg font-semibold">{STEP_LABELS[currentStep]}</h2>
            <p className="break-words text-slate-600">
              이 단계의 기능은 후속 작업에서 연결됩니다. 입력한 정보는 이전 단계로 돌아가도 유지됩니다.
            </p>
            <button
              className="rounded-md border border-slate-300 bg-white px-4 py-2 font-medium outline-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2"
              onClick={() => setCurrentStep('information')}
              type="button"
            >
              정보 입력으로 돌아가기
            </button>
          </section>
        )}
      </div>
    </section>
  )
}
