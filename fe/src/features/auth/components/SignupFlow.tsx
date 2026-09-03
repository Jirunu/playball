import { useState } from 'react'
import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import SignupInformationStep from '@/features/auth/components/SignupInformationStep'
import SignupSignatureStep, {
  type SignupSignature,
} from '@/features/auth/components/SignupSignatureStep'
import SignupSubmitStep from '@/features/auth/components/SignupSubmitStep'
import SignupWalletStep from '@/features/auth/components/SignupWalletStep'
import { SIGNUP_STEPS, STEP_LABELS, type SignupStep } from '@/features/auth/components/signupSteps'
import {
  createEmptySignupInformation,
  SIGNUP_INFORMATION_FIELDS,
  updateSignupInformation,
  type SignupInformationDraft,
  type SignupInformationKey,
} from '@/features/auth/components/signupInformationFields'

export default function SignupFlow() {
  const [currentStep, setCurrentStep] = useState<SignupStep>('information')
  const [information, setInformation] = useState<SignupInformationDraft>(
    createEmptySignupInformation,
  )
  // 소문자 주소로 보관한다. 서명 티켓(S15P21A503-122)이 이 값을 받아 가입 요청에 싣는다.
  const [walletAddress, setWalletAddress] = useState<string | null>(null)
  // 서명 결과. S15P21A503-124 가 가입 요청에 싣는다.
  const [signature, setSignature] = useState<SignupSignature | null>(null)

  const handleInformationChange = (field: SignupInformationKey, value: string) => {
    setInformation((current) => updateSignupInformation(current, field, value))
  }

  /**
   * 지갑 주소가 바뀌면 서명을 버린다.
   *
   * 서명은 특정 주소에 묶인 값이다. 2단계로 돌아가 다른 계정을 연결하고도 예전 서명을
   * 들고 제출하면, 서버가 서명에서 복구한 주소와 요청의 주소가 달라 거절한다.
   * 그 실패는 가입 제출에서야 드러나고 원인이 화면에 남아 있지 않다.
   */
  const handleWalletConnected = (address: string | null) => {
    if (address !== walletAddress) setSignature(null)
    setWalletAddress(address)
  }

  return (
    // 폼과 안내문이 섞인 화면이라 읽는 폭(720)을 쓴다 (design-system.md §4).
    // max-w-xl(576) 은 문서보다도 좁아 단계 표시 4칸이 눌려 있었다.
    <section className="mx-auto w-full max-w-read space-y-8" aria-labelledby="signup-heading">
      <header className="space-y-3">
        {/*
          id 를 "회원가입" 으로 옮겼다. 아래 제목은 1단계에서만 렌더되는데 aria-labelledby
          가 그것을 가리키면 2단계부터 이 영역의 이름이 사라진다.
        */}
        <p className="text-sm font-medium text-slate-600" id="signup-heading">
          회원가입
        </p>

        {/*
          제목과 부제목은 1단계에서만 보여준다. 2단계부터는 바로 아래 단계 제목이 무엇을
          해야 하는지 말해 주므로, 같은 화면에서 두 번 안내하는 셈이 된다.
        */}
        {currentStep === 'information' ? (
          <>
            <h1 className="text-2xl font-semibold break-words">서비스 이용 정보를 입력해주세요</h1>
            <p className="break-words text-slate-600">
              정보 입력 후 지갑 연결과 서명 단계를 차례로 진행합니다.
            </p>
          </>
        ) : null}
      </header>

      <nav aria-label="회원가입 진행 단계">
        <ol className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {SIGNUP_STEPS.map((step, index) => (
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
            onConnected={handleWalletConnected}
            onContinue={() => setCurrentStep('signature')}
            walletAddress={walletAddress}
          />
        ) : null}

        {currentStep === 'signature' ? (
          <SignupSignatureStep
            onBack={() => setCurrentStep('wallet')}
            onContinue={() => setCurrentStep('submit')}
            onSigned={setSignature}
            signature={signature}
            walletAddress={walletAddress}
          />
        ) : null}

        {currentStep === 'submit' ? (
          <SignupSubmitStep
            information={information}
            onBack={() => setCurrentStep('signature')}
            onGoToStep={setCurrentStep}
            signature={signature}
            walletAddress={walletAddress}
          />
        ) : null}
      </div>

      <p className="text-center text-sm text-slate-600">
        이미 계정이 있나요?{' '}
        <Link
          className="font-medium text-slate-900 underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2"
          to={ROUTE_PATHS.login}
        >
          로그인
        </Link>
      </p>
    </section>
  )
}
