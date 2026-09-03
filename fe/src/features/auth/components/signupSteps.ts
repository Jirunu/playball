// 가입 단계 정의. SignupFlow 와 각 단계 컴포넌트가 함께 본다.
//
// SignupFlow 에 두면 제출 단계가 이 타입을 쓰려고 SignupFlow 를 import 해서
// 순환 참조가 된다. 그래서 형제 모듈로 뺐다 (signupInformationFields 와 같은 자리).

export type SignupStep = 'information' | 'wallet' | 'signature' | 'submit'

export const STEP_LABELS: Record<SignupStep, string> = {
  information: '정보 입력',
  wallet: '지갑 연결',
  signature: '서명',
  submit: '가입 완료',
}

export const SIGNUP_STEPS = Object.keys(STEP_LABELS) as SignupStep[]
