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
    description: '영문과 숫자만 쓸 수 있어요. 50자 이내로 입력해 주세요.',
    type: 'text',
    autoComplete: 'username',
    maxLength: 50,
  },
  {
    key: 'password',
    width: 'max-w-xs',
    label: '비밀번호',
    placeholder: '비밀번호를 입력하세요',
    // 특수문자를 **막지 않는다**. 서버가 요구하는 것은 길이와 영문·숫자 포함뿐이라
    // (`sign-up.request.dto.ts`), 못 쓰는 줄 알고 빼는 사람이 없게 허용을 함께 적는다.
    description: '영문과 숫자를 섞어 8자 이상으로 입력해 주세요. 특수문자도 쓸 수 있어요.',
    type: 'password',
    autoComplete: 'new-password',
  },
  {
    key: 'passwordConfirmation',
    width: 'max-w-xs',
    label: '비밀번호 확인',
    placeholder: '비밀번호를 다시 입력하세요',
    description: '위에서 입력한 비밀번호와 똑같이 입력해 주세요.',
    type: 'password',
    autoComplete: 'new-password',
  },
  {
    key: 'nickname',
    width: 'max-w-xs',
    label: '닉네임',
    placeholder: '서비스에서 사용할 닉네임을 입력하세요',
    description: '50자 이내로 입력해 주세요.',
    type: 'text',
    autoComplete: 'nickname',
    maxLength: 50,
  },
  {
    key: 'address',
    label: '주소',
    placeholder: '주소를 입력하세요',
    description: '255자 이내로 입력해 주세요.',
    type: 'text',
    autoComplete: 'street-address',
    maxLength: 255,
  },
  {
    key: 'email',
    width: 'max-w-sm',
    label: '이메일',
    placeholder: 'example@email.com',
    description: '100자 이내의 이메일 형식으로 입력해 주세요.',
    type: 'email',
    autoComplete: 'email',
    maxLength: 100,
  },
  {
    key: 'phone',
    width: 'max-w-3xs',
    label: '전화번호',
    placeholder: '010-1234-5678',
    description: '숫자만 입력하면 하이픈이 자동으로 붙어요.',
    type: 'tel',
    autoComplete: 'tel',
    // 하이픈 두 개를 더한 완성 길이다. 숫자는 11자리에서 잘린다.
    maxLength: 13,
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

/**
 * 전화번호 자동 하이픈 (S15P21A503-394).
 *
 * 숫자만 남기고 `3-4-4` 로 끊어 붙인다. 사용자가 하이픈 자리를 맞추지 않아도 되고,
 * 붙여넣은 `01012345678`·`010 1234 5678` 도 같은 모양이 된다.
 *
 * **자릿수를 여기서 막는다** — 11자리를 넘는 숫자는 잘라 낸다. 검증 문구로 되돌려 보내는
 * 것보다 애초에 들어가지 않는 편이 짧다.
 *
 * 하이픈만 지워도 값이 그대로인 것은 의도다 — 하이픈은 사용자가 관리하는 글자가 아니다.
 */
export function formatPhoneNumber(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 11)
  if (digits.length <= 3) return digits
  if (digits.length <= 7) return `${digits.slice(0, 3)}-${digits.slice(3)}`
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`
}

export function updateSignupInformation(
  current: SignupInformationDraft,
  field: SignupInformationKey,
  value: string,
): SignupInformationDraft {
  // 모양을 여기서 맞춘다. 입력창이 이 값을 그대로 그리므로 화면·검증·전송이 한 값을 본다.
  if (field === 'phone') return { ...current, phone: formatPhoneNumber(value) }
  return { ...current, [field]: value }
}
