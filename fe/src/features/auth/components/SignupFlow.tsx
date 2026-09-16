import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { subscribeToAccountChange } from '@/features/wallet'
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
  // 🔴 지갑 연결이 첫 단계다 (S15P21A503-603). 이유는 signupSteps.ts 주석에 있다.
  const [currentStep, setCurrentStep] = useState<SignupStep>('wallet')
  const [information, setInformation] = useState<SignupInformationDraft>(
    createEmptySignupInformation,
  )
  // 소문자 주소로 보관한다. 서명 티켓(S15P21A503-122)이 이 값을 받아 가입 요청에 싣는다.
  const [walletAddress, setWalletAddress] = useState<string | null>(null)
  // 서명 결과. S15P21A503-124 가 가입 요청에 싣는다.
  const [signature, setSignature] = useState<SignupSignature | null>(null)

  /**
   * 계정이 바뀌어 지갑 단계로 되돌렸다는 표시. 사용자가 그 단계에서 다음으로 넘어가면 지운다.
   * 안내 없이 단계만 되돌리면 "왜 뒤로 갔지" 가 된다.
   */
  const [revertedByAccountChange, setRevertedByAccountChange] = useState(false)

  const handleInformationChange = (field: SignupInformationKey, value: string) => {
    setInformation((current) => updateSignupInformation(current, field, value))
  }

  /*
    🔴 **지갑 단계를 떠나 있는 동안에도 계정 변경을 감시한다** (S15P21A503-603).

    지갑 연결이 첫 단계가 되면서 **연결과 서명 사이에 정보 입력(7칸)이 끼었다.** 그 구간이
    수 분일 수 있는데, 구독이 SignupWalletStep 안에만 있으면 그 단계를 떠나는 순간 감시가
    끊긴다. 그 사이 사용자가 MetaMask 에서 계정을 바꾸면 walletAddress 가 옛 주소로 남고,
    서명 때 recoverSigner 불일치로 SIGNATURE_ADDRESS_MISMATCH 가 난다 — 안전하게 실패하지만
    **사용자는 이유를 모른다.**

    그래서 컨테이너에서도 구독한다. 지갑 단계에 있을 때는 그 단계의 구독이 화면 상태까지
    갱신하므로, 여기서는 **그 단계를 떠나 있을 때만** 되돌린다(아래 조건).

    walletAddress·currentStep 이 바뀌면 다시 구독한다. 리스너를 붙였다 떼는 것뿐이라 싸고,
    최신 값을 클로저에 담는 가장 단순한 방법이다.
  */
  useEffect(() => {
    return subscribeToAccountChange((address) => {
      if (address === walletAddress) return

      setWalletAddress(address)
      // 서명은 특정 주소에 묶인 값이라 주소가 바뀌면 무효다 (아래 handleWalletConnected 와 같은 이유).
      setSignature(null)

      if (currentStep !== 'wallet') {
        setCurrentStep('wallet')
        setRevertedByAccountChange(true)
      }
    })
  }, [walletAddress, currentStep])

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
    /*
      단계 표시를 왼쪽 기둥으로 세우고 폼을 읽는 폭(720)에 둔다.
      가로 4칸을 폼 위에 얹어 두면 스크롤과 함께 사라지고, 720px 안에서 눌린다.
      옆에 세우면 콘텐츠 영역(1200)의 남는 가로를 쓰면서 진행 상황이 계속 보인다.
      가운데 정렬하지 않는다 — 단계 기둥이 콘텐츠 영역 왼쪽 끝에 붙어야 폼과 함께
      한 덩어리로 읽히고, 남는 가로는 오른쪽 여백으로 몰린다.
    */
    /*
      🔴 **좁은 화면에서는 위아래로 쌓는다** (S15P21A503-394). 브레이크포인트가 없어서
      375px 에서 단계 기둥이 208px 을 차지하고 폼에 **169px** 만 남았다 — 입력창과
      `중복 확인` 버튼이 그 안에 들어가지 못해 페이지를 50px 밀어냈다.

      쌓을 때 단계 목록은 세로가 아니라 **한 줄로 눕힌다.** 네 칸을 세로로 쌓으면 폼이
      화면 아래로 밀려나 첫 화면에 입력할 것이 하나도 안 보인다.
    */
    <section
      className="flex w-full flex-col items-start gap-8 md:flex-row"
      aria-labelledby="signup-heading"
    >
      <nav
        aria-label="회원가입 진행 단계"
        className="w-full space-y-4 md:sticky md:top-6 md:w-52 md:shrink-0"
      >
        {/*
          id 를 "회원가입" 으로 옮겼다. 아래 제목은 1단계에서만 렌더되는데 aria-labelledby
          가 그것을 가리키면 2단계부터 이 영역의 이름이 사라진다.
        */}
        <p className="text-body-sm font-medium text-n-400" id="signup-heading">
          회원가입
        </p>

        <ol className="flex flex-wrap gap-1 md:block md:space-y-1">
          {SIGNUP_STEPS.map((step, index) => (
            <li
              aria-current={currentStep === step ? 'step' : undefined}
              // 색만으로 구분하지 않는다. 면과 굵기를 함께 바꿔 색각 이상에서도 읽힌다.
              //
              // 현재 단계를 라임이 아니라 navy 로 칠한다. 라임은 "다음에 무엇을 하면
              // 되나" 라는 신호이고 단계 표시는 "지금 어디에 있나" 라는 구조 정보다 (§1).
              // 둘 다 라임이면 화면에 라임 면이 둘이 되어 §7 을 어긴다.
              className={`rounded-md px-3 py-2 text-body-sm break-words ${
                currentStep === step ? 'bg-navy font-medium text-n-0' : 'text-n-400'
              }`}
              key={step}
            >
              {index + 1}. {STEP_LABELS[step]}
              {currentStep === step ? <span className="sr-only"> (현재 단계)</span> : null}
            </li>
          ))}
        </ol>
      </nav>

      {/*
        `w-read`(고정 720px)를 `w-full max-w-read` 로 바꿨다 — 다른 화면은 전부 후자다.
        flex 항목이라 줄어들기는 했지만, 쌓은 뒤에는 고정 폭이 그대로 남아 문제가 된다.
      */}
      <div className="w-full max-w-read space-y-6">
        {/*
          제목과 부제목은 1단계에서만 보여준다. 2단계부터는 단계 제목이 무엇을 해야
          하는지 말해 주므로, 같은 화면에서 두 번 안내하는 셈이 된다.

          🔴 1단계가 지갑 연결로 바뀌었다 (S15P21A503-603). 부제가 **왜 지갑부터인지**를
          말해 주는 유일한 자리다 — 없으면 서비스 설명 없이 지갑을 요구하는 화면이 된다.
        */}
        {currentStep === 'wallet' ? (
          <header className="space-y-2">
            <h1 className="text-h1 break-words">먼저 지갑을 연결해주세요</h1>
            {/*
              🔴 **"필요합니다" 라고 쓰지 않는다** (S15P21A503-664). 앞 문장은
              *"이 서비스는 지갑 연결이 필요합니다"* 였는데, 그것은 이유가 아니라 제목의
              반복이다. 사용자가 궁금한 것은 **"내가 왜 브라우저 확장을 깔아야 하지"** 다.

              ⚠️ **사실만 쓴다.** 수익·당첨을 약속하는 표현을 넣지 않는다.

              줄바꿈으로 끊지 않는다 — `<br>` 을 넣으면 화면 폭마다 끊기는 자리가 달라진다.
            */}
            <p className="break-words text-n-400">
              참여부터 정산까지 블록체인에 그대로 남습니다. 운영자도 결과를 바꿀 수 없어요. 그
              기록에 서명하려면 지갑이 필요합니다.
            </p>
          </header>
        ) : null}

        {/*
          계정이 바뀌어 되돌려 보냈을 때만 뜬다. 단계만 되돌리고 아무 말이 없으면 사용자는
          "왜 뒤로 갔지" 가 된다.
        */}
        {revertedByAccountChange ? (
          <p className="rounded-lg bg-n-50 p-4 text-body text-n-500" role="status">
            지갑 계정이 바뀌어 연결 단계로 돌아왔습니다. 입력한 정보는 그대로 있습니다.
          </p>
        ) : null}

        <div className="rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised">
          {currentStep === 'wallet' ? (
            <SignupWalletStep
              onConnected={handleWalletConnected}
              onContinue={() => {
                setRevertedByAccountChange(false)
                setCurrentStep('information')
              }}
              walletAddress={walletAddress}
            />
          ) : null}

          {currentStep === 'information' ? (
            <SignupInformationStep
              fields={SIGNUP_INFORMATION_FIELDS}
              onBack={() => setCurrentStep('wallet')}
              onChange={handleInformationChange}
              onContinue={() => setCurrentStep('signature')}
              values={information}
            />
          ) : null}

          {currentStep === 'signature' ? (
            <SignupSignatureStep
              onBack={() => setCurrentStep('information')}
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

        <p className="text-center text-body-sm text-n-400">
          이미 계정이 있나요?{' '}
          <Link
            className="font-medium text-navy-l1 underline underline-offset-4 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            to={ROUTE_PATHS.login}
          >
            로그인
          </Link>
        </p>
      </div>
    </section>
  )
}
