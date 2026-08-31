export type SignupInformationDraft = Readonly<Record<string, string>>

export type SignupInformationField = {
  key: string
  label: string
  placeholder: string
  description: string
}

// 회원 모델이 확정되기 전까지 화면 필드와 저장 형태를 이 경계에 격리한다.
export const SIGNUP_INFORMATION_FIELDS: readonly SignupInformationField[] = [
  {
    key: 'nickname',
    label: '닉네임',
    placeholder: '서비스에서 사용할 닉네임을 입력하세요',
    description: '입력 규칙과 사용 가능 여부 확인은 다음 작업에서 추가됩니다.',
  },
]

export function createEmptySignupInformation(): SignupInformationDraft {
  return Object.fromEntries(SIGNUP_INFORMATION_FIELDS.map(({ key }) => [key, '']))
}

export function updateSignupInformation(
  current: SignupInformationDraft,
  field: string,
  value: string,
): SignupInformationDraft {
  return { ...current, [field]: value }
}
