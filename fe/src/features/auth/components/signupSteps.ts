// 가입 단계 정의. SignupFlow 와 각 단계 컴포넌트가 함께 본다.
//
// SignupFlow 에 두면 제출 단계가 이 타입을 쓰려고 SignupFlow 를 import 해서
// 순환 참조가 된다. 그래서 형제 모듈로 뺐다 (signupInformationFields 와 같은 자리).

export type SignupStep = 'consent' | 'information' | 'wallet' | 'signature' | 'submit'

/*
  🔴 **이 객체의 키 순서가 곧 화면의 단계 순서다** — 아래 SIGNUP_STEPS 가 Object.keys 로
  파생된다. 순서를 바꾸려면 여기만 바꾸면 되고, SignupStep 의 값 이름은 건드리지 않는다
  (제출 실패 되돌리기의 retryAt 이 그 값을 쓴다).

  지갑 연결이 맨 앞인 이유 (S15P21A503-603): MetaMask 미설치 사용자는 설치 후 새로고침해야
  window.ethereum 이 주입되는데, 그 새로고침이 입력값을 전부 지운다. 새로고침을 없앨 수는
  없으므로 **잃을 것이 없는 자리로 옮긴 것**이다. 연결은 eth_accounts 로 새로고침을 넘어
  유지되고, 서명은 논스 5분 때문에 제출 직전에 남는다.
*/
export const STEP_LABELS: Record<SignupStep, string> = {
  /*
    🔴 **동의가 맨 앞이다** (S15P21A503-726). 무엇에 동의하는지 읽기도 전에 브라우저 확장을
    열게 하지 않는다. 아래 지갑 연결의 이유(새로고침이 입력값을 지운다)는 이 단계에 해당하지
    않는다 — 체크박스 두 개라 되돌아와도 잃을 것이 거의 없다.
  */
  consent: '약관 동의',
  wallet: '지갑 연결',
  information: '정보 입력',
  signature: '서명',
  submit: '가입 완료',
}

export const SIGNUP_STEPS = Object.keys(STEP_LABELS) as SignupStep[]
