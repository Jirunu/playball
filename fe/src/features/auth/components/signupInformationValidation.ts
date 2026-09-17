import {
  LOGIN_ID_MAX_LENGTH,
  LOGIN_ID_MIN_LENGTH,
  NICKNAME_MAX_LENGTH,
} from '@/features/auth/components/signupInformationFields'

import type {
  SignupInformationDraft,
  SignupInformationKey,
} from '@/features/auth/components/signupInformationFields'

export type SignupInformationErrors = Partial<Record<SignupInformationKey, string>>

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const ENGLISH_LETTER_PATTERN = /[A-Za-z]/
const NUMBER_PATTERN = /[0-9]/

/*
  🔴 **아이디는 영문·숫자만 받는다** (S15P21A503-394). 전에는 한글을 넣어도 통과했다.

  ⚠️ **백엔드에는 이 제약이 없다** — DTO 가 `@Length(1, 50)` 만 걸어 아무 글자나 받는다
  (`be/src/modules/auth/dto/sign-up.request.dto.ts`). 즉 이것은 **프론트 단독 규칙**이고,
  API 를 직접 부르면 한글 아이디가 여전히 만들어진다. 백엔드에도 같은 규칙을 요청해야 한다.

  기호를 넣지 않는다. 지금 씨앗 아이디가 전부 영문 소문자와 숫자이고, 나중에 넓히는 것은
  쉽지만 좁히는 것은 이미 만들어진 계정을 못 쓰게 만든다.
*/
const LOGIN_ID_PATTERN = /^[A-Za-z0-9]+$/

/*
  전화번호는 `010-1234-5678` 모양만 받는다. 입력창이 숫자를 받아 하이픈을 붙여 주므로
  (`formatPhoneNumber`) 사용자가 이 모양을 직접 맞출 일은 없고, 이 검사는 **자릿수가 덜
  채워진 경우**를 잡는다.

  ⚠️ 휴대전화(11자리)만 받는다 — `02` 로 시작하는 지역번호는 자릿수가 달라 통과하지 못한다.
  백엔드는 `@Length(1, 20)` 로 아무 문자열이나 받으므로 이것도 프론트 단독 규칙이다.
*/
const PHONE_PATTERN = /^\d{3}-\d{4}-\d{4}$/

export function validateSignupInformation(values: SignupInformationDraft): SignupInformationErrors {
  const errors: SignupInformationErrors = {}

  if (!values.loginId.trim()) errors.loginId = '아이디를 입력해 주세요.'
  else if (
    values.loginId.length < LOGIN_ID_MIN_LENGTH ||
    values.loginId.length > LOGIN_ID_MAX_LENGTH
  ) {
    errors.loginId = `아이디는 ${LOGIN_ID_MIN_LENGTH}~${LOGIN_ID_MAX_LENGTH}자여야 해요.`
  } else if (!LOGIN_ID_PATTERN.test(values.loginId)) {
    errors.loginId = '아이디는 영문과 숫자만 쓸 수 있어요.'
  }

  if (!values.password) errors.password = '비밀번호를 입력해 주세요.'
  else if (
    values.password.length < 8 ||
    !ENGLISH_LETTER_PATTERN.test(values.password) ||
    !NUMBER_PATTERN.test(values.password)
  ) {
    errors.password = '영문과 숫자를 섞어 8자 이상으로 입력해 주세요.'
  }

  if (!values.passwordConfirmation) {
    errors.passwordConfirmation = '비밀번호 확인을 입력해 주세요.'
  } else if (values.passwordConfirmation !== values.password) {
    errors.passwordConfirmation = '비밀번호가 일치하지 않아요.'
  }

  if (!values.nickname.trim()) errors.nickname = '닉네임을 입력해 주세요.'
  else if (values.nickname.length > NICKNAME_MAX_LENGTH) {
    errors.nickname = `닉네임은 ${NICKNAME_MAX_LENGTH}자 이내여야 해요.`
  }

  if (!values.email.trim()) errors.email = '이메일을 입력해 주세요.'
  else if (values.email.length > 100) errors.email = '이메일은 100자 이내여야 해요.'
  else if (!EMAIL_PATTERN.test(values.email)) {
    errors.email = '올바른 이메일 형식으로 입력해 주세요.'
  }

  if (!values.phone.trim()) errors.phone = '전화번호를 입력해 주세요.'
  else if (!PHONE_PATTERN.test(values.phone)) {
    errors.phone = '숫자 11자리를 입력해 주세요. (예: 010-1234-5678)'
  }

  return errors
}
