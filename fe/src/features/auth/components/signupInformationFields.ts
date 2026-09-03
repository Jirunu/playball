import type { SignUpRequest } from '@/features/auth'

export type SignupInformationKey =
  'loginId' | 'password' | 'passwordConfirmation' | 'nickname' | 'address' | 'email' | 'phone'

type SignupRequestInformation = Pick<
  SignUpRequest,
  'loginId' | 'password' | 'nickname' | 'address' | 'email' | 'phone'
>

export type SignupInformationDraft = Readonly<
  SignupRequestInformation & { passwordConfirmation: string }
>

export type SignupInformationField = {
  key: SignupInformationKey
  label: string
  placeholder: string
  description: string
  type: 'text' | 'password' | 'email' | 'tel'
  autoComplete: string
  maxLength?: number
  /**
   * 입력창 최대 폭. 폭 자체가 "얼마나 입력하면 되는지" 알려주는 신호다.
   * 전부 같은 폭이면 아무 정보도 주지 않고, 짧은 값에도 넓은 칸을 내주면
   * 사용자가 멈칫하며 라벨을 다시 읽는다. 그 마찰이 필드마다 쌓인다.
   *
   * 임의값(max-w-[20rem]) 대신 Tailwind 내장 컨테이너 토큰만 쓴다 (design-system.md §7-17).
   * 생략하면 전체 폭이다 — 주소처럼 길이를 예상할 수 없는 값에 쓴다.
   */
  width?: 'max-w-3xs' | 'max-w-xs' | 'max-w-sm'
}

export const SIGNUP_INFORMATION_FIELDS: readonly SignupInformationField[] = [
  {
    key: 'loginId',
    width: 'max-w-xs',
    label: '아이디',
    placeholder: '아이디를 입력하세요',
    description: '50자 이내로 입력하세요.',
    type: 'text',
    autoComplete: 'username',
    maxLength: 50,
  },
  {
    key: 'password',
    width: 'max-w-xs',
    label: '비밀번호',
    placeholder: '비밀번호를 입력하세요',
    description: '8자 이상이며 영문과 숫자를 각각 하나 이상 포함해야 합니다.',
    type: 'password',
    autoComplete: 'new-password',
  },
  {
    key: 'passwordConfirmation',
    width: 'max-w-xs',
    label: '비밀번호 확인',
    placeholder: '비밀번호를 다시 입력하세요',
    description: '위에서 입력한 비밀번호와 동일하게 입력하세요.',
    type: 'password',
    autoComplete: 'new-password',
  },
  {
    key: 'nickname',
    width: 'max-w-xs',
    label: '닉네임',
    placeholder: '서비스에서 사용할 닉네임을 입력하세요',
    description: '50자 이내로 입력하세요.',
    type: 'text',
    autoComplete: 'nickname',
    maxLength: 50,
  },
  {
    key: 'address',
    label: '주소',
    placeholder: '주소를 입력하세요',
    description: '255자 이내로 입력하세요.',
    type: 'text',
    autoComplete: 'street-address',
    maxLength: 255,
  },
  {
    key: 'email',
    width: 'max-w-sm',
    label: '이메일',
    placeholder: 'example@email.com',
    description: '100자 이내의 이메일 형식으로 입력하세요.',
    type: 'email',
    autoComplete: 'email',
    maxLength: 100,
  },
  {
    key: 'phone',
    width: 'max-w-3xs',
    label: '전화번호',
    placeholder: '전화번호를 입력하세요',
    description: '20자 이내로 입력하세요.',
    type: 'tel',
    autoComplete: 'tel',
    maxLength: 20,
  },
]

export function createEmptySignupInformation(): SignupInformationDraft {
  return {
    loginId: '',
    password: '',
    passwordConfirmation: '',
    nickname: '',
    address: '',
    email: '',
    phone: '',
  }
}

export function updateSignupInformation(
  current: SignupInformationDraft,
  field: SignupInformationKey,
  value: string,
): SignupInformationDraft {
  return { ...current, [field]: value }
}
