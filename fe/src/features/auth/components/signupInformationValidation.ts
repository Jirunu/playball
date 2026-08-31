import type {
  SignupInformationDraft,
  SignupInformationKey,
} from '@/features/auth/components/signupInformationFields'

export type SignupInformationErrors = Partial<Record<SignupInformationKey, string>>

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const ENGLISH_LETTER_PATTERN = /[A-Za-z]/
const NUMBER_PATTERN = /[0-9]/

export function validateSignupInformation(
  values: SignupInformationDraft,
): SignupInformationErrors {
  const errors: SignupInformationErrors = {}

  if (!values.loginId.trim()) errors.loginId = '아이디를 입력해 주세요.'
  else if (values.loginId.length > 50) errors.loginId = '아이디는 50자 이내여야 합니다.'

  if (!values.password) errors.password = '비밀번호를 입력해 주세요.'
  else if (
    values.password.length < 8 ||
    !ENGLISH_LETTER_PATTERN.test(values.password) ||
    !NUMBER_PATTERN.test(values.password)
  ) {
    errors.password = '비밀번호는 8자 이상이며 영문과 숫자를 포함해야 합니다.'
  }

  if (!values.passwordConfirmation) {
    errors.passwordConfirmation = '비밀번호 확인을 입력해 주세요.'
  } else if (values.passwordConfirmation !== values.password) {
    errors.passwordConfirmation = '비밀번호가 일치하지 않습니다.'
  }

  if (!values.nickname.trim()) errors.nickname = '닉네임을 입력해 주세요.'
  else if (values.nickname.length > 50) errors.nickname = '닉네임은 50자 이내여야 합니다.'

  if (!values.address.trim()) errors.address = '주소를 입력해 주세요.'
  else if (values.address.length > 255) errors.address = '주소는 255자 이내여야 합니다.'

  if (!values.email.trim()) errors.email = '이메일을 입력해 주세요.'
  else if (values.email.length > 100) errors.email = '이메일은 100자 이내여야 합니다.'
  else if (!EMAIL_PATTERN.test(values.email)) {
    errors.email = '올바른 이메일 형식으로 입력해 주세요.'
  }

  if (!values.phone.trim()) errors.phone = '전화번호를 입력해 주세요.'
  else if (values.phone.length > 20) errors.phone = '전화번호는 20자 이내여야 합니다.'

  return errors
}
