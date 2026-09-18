import {
  EMAIL_MAX_LENGTH,
  LOGIN_ID_MAX_LENGTH,
  LOGIN_ID_MIN_LENGTH,
  NICKNAME_MAX_LENGTH,
} from '@/features/auth/components/signupInformationFields'

import type {
  SignupInformationDraft,
  SignupInformationKey,
} from '@/features/auth/components/signupInformationFields'

export type SignupInformationErrors = Partial<Record<SignupInformationKey, string>>

/*
  🔴 **이메일은 도메인의 *모양*만 본다** (S15P21A503-807). 전에는
  `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` 이라 `@` 양옆에 공백 아닌 글자가 있고 오른쪽 어딘가에
  점이 하나 있으면 통과였다 — `a@b..com`·`a@.com`·`a@com.` 이 전부 들어왔다.

  규칙은 셋이다.

    앞부분   RFC atext + 점. 점이 연속하거나 양 끝에 오면 안 된다
    label    영숫자로 시작·끝. 가운데만 하이픈. 빈 문자열 불가 → `b..com`·`.com` 이 걸린다
    TLD      영문 2~24자. 마지막에 반드시 있어야 한다 → `com.`·`a@b` 가 걸린다

  ⚠️ **TLD 가 무엇인지는 끝까지 묻지 않는다.** 허용 목록을 두면 목록에 없는 정상 주소가
  막히고, 막힌 사람은 가입 자체를 못 한다. 새 TLD 가 생겨도 이 검사는 낡지 않는다.

  BE(`@IsEmail()`, validator.js) 대비 좁아지는 지점이 둘 있다. 둘 다 실제 가입 화면에
  들어올 일이 없다고 보고 받지 않는다.
    - 따옴표로 감싼 앞부분 (`"a b"@x.com`)
    - 앞부분의 `/` 문자 (`a/b@x.com`)
*/
const EMAIL_PATTERN =
  /^[A-Za-z0-9!#$%&'*+=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/

/*
  🔴 **허용 목록이 아니라 오타 목록이다** (S15P21A503-807).

  두 방식의 실패는 무게가 다르다.

    허용 목록 — 목록에 없는 **정상 주소가 막힌다.** 그 사람은 가입을 못 하고,
                배포해야 풀린다
    오타 목록 — 목록에 없는 오타가 **그냥 통과한다.** 메일이 안 갈 뿐이고,
                내 정보에서 스스로 고친다

  그래서 오타 목록을 쓴다. **정의상 정상 주소를 막을 수 없다** — 실재하지 않는 TLD 만
  담기 때문이다. 여기 있는 여덟 개는 전부 `com`·`net` 의 오타다. 한국 가입자가 치는
  TLD 는 사실상 이 둘과 `kr` 뿐이다.

  ⚠️ **실재하는 TLD 를 넣으면 안 된다.** `co`(콜롬비아)·`cm`(카메룬)은 오타처럼 보이지만
  진짜다. 무언가를 더할 때의 유일한 기준은 **"오늘 존재하지 않는 TLD 인가"** 다.
*/
const MISTYPED_TLDS = new Set(['comcom', 'comm', 'cmo', 'ocm', 'con', 'vom', 'nett', 'ner'])

/** `EMAIL_PATTERN` 을 통과한 값에만 쓴다 — 마지막 점이 반드시 있다. */
function topLevelDomain(email: string): string {
  return email.slice(email.lastIndexOf('.') + 1).toLowerCase()
}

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
  else if (values.email.length > EMAIL_MAX_LENGTH) {
    errors.email = `이메일은 ${EMAIL_MAX_LENGTH}자 이내여야 해요.`
  } else if (!EMAIL_PATTERN.test(values.email)) {
    errors.email = '올바른 이메일 형식으로 입력해 주세요.'
  } else if (MISTYPED_TLDS.has(topLevelDomain(values.email))) {
    // 형식은 맞는데 도메인 끝이 오타다. 같은 문구를 쓰면 어디를 고쳐야 할지 모른다.
    errors.email = '이메일 도메인을 다시 확인해 주세요.'
  }

  if (!values.phone.trim()) errors.phone = '전화번호를 입력해 주세요.'
  else if (!PHONE_PATTERN.test(values.phone)) {
    errors.phone = '숫자 11자리를 입력해 주세요. (예: 010-1234-5678)'
  }

  return errors
}
