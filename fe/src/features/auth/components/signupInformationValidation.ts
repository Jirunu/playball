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
import type { AvailabilityField } from '@/features/auth/model/types'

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

/*
  🔴 **운영 주체를 사칭하는 닉네임을 막는다** (S15P21A503-819).

  닉네임은 다른 사용자에게 보이는 **유일한 이름**이다. 예측 목록·댓글·당첨자에 그대로
  찍히므로 `운영자` 라는 이름이 남긴 글은 운영진의 말처럼 읽힌다.

  ⚠️ **화면 정책이지 도메인 제약이 아니다** — `NICKNAME_MAX_LENGTH` 와 같은 성격이다.
  BE 의 가입 DTO 는 `@Length(1, 50)` 뿐이라 금칙어라는 개념 자체가 없다
  (`be/src/modules/auth/dto/sign-up.request.dto.ts`). API 를 직접 부르면 `admin` 계정이
  여전히 만들어진다. 즉 이것은 **악의를 막는 장치가 아니라, 평범한 가입 흐름에서 그런
  이름이 우연히 만들어지지 않게 하는 것**이다. 진짜 차단은 BE 에 같은 규칙이 있어야 한다.

  목록에는 **운영 주체를 가리키는 말만** 담는다. 욕설 필터가 아니다.

    admin · gm       티켓 지정
    관리자 · 운영자   화면에서 실제로 운영진을 부르는 말
    운영팀           쪽지를 보낼 때 더 자연스럽게 쓰인다
    고객센터          정산·환불을 사칭할 때 가장 그럴듯한 이름

  ⚠️ `administrator`·`superadmin` 같은 긴 말은 **넣지 않는다.** `NICKNAME_MAX_LENGTH`(8) 에
  애초에 들어가지 않아 죽은 항목이 되고, 다음 사람이 목록의 기준을 오해한다.
  `master`·`staff` 도 넣지 않는다 — 평범한 닉네임으로 흔히 쓰이고, 이 서비스 어디에서도
  운영진을 그렇게 부르지 않는다.
*/
export const FORBIDDEN_NICKNAMES = new Set([
  'admin',
  'gm',
  '관리자',
  '운영자',
  '운영팀',
  '고객센터',
])

/*
  🔴 **포함 검사가 아니라 "정규화 후 완전 일치" 다** (S15P21A503-819).

  두 실패의 무게가 다르다.

    정상 닉네임을 막음 — 그 사람은 **가입 자체를 못 한다.** 배포해야 풀린다
    금칙어를 놓침     — 계정이 하나 생긴다. 운영에서 개별 조치할 수 있다

  그래서 포함 검사를 쓰지 않는다. `gm` 을 포함으로 막으면 `gmail`·`gmarket`·`bigmac` 이
  전부 막히고, `admin` 은 `admiral`·`badminton` 을 데려간다. 닉네임은 8자 상한이라 쓸 수
  있는 이름의 풀이 이미 좁은데, 거기서 막히는 쪽은 **압도적으로 정상 사용자**다.

  그렇다고 원문을 그대로 비교하지도 않는다. 문제의 본질은 **읽는 사람이 착각하는 것**이고
  착각은 화면에 보이는 모양에서 일어난다. `_admin_`·`A D M I N`·`admin` 은 읽는 사람에게
  같은 이름이므로, 비교하기 전에 소문자로 바꾸고 **영문자·숫자·한글이 아닌 글자를 버린다.**

  ⚠️ **숫자는 버리지 않는다.** 버리면 `gm` 처럼 짧은 항목이 자석이 되어 `g1m`·`9g9m9` 가
  전부 걸리고 무엇이 막힐지 예측할 수 없게 된다. 그리고 뒤에 붙은 숫자는 "같은 이름의 또
  다른 사람"을 뜻하는 흔한 관행이다 (`yebin1`).

  놓치는 것을 알고 넘긴다 — `admin1`·`4dmin`·`ädmin` 은 통과한다. 위에 적은 대로 이 검사는
  완결된 방어가 아니다. 그런 닉네임이 실제로 나타나면 **목록에 한 줄 더하면 된다.**
*/
function normalizeNickname(value: string): string {
  return value.toLowerCase().replace(/[^0-9a-z가-힣]/g, '')
}

/*
  ⚠️ `-819` 가 내 정보 수정(S15P21A503-820)을 위해 이것을 export 했었다. **다시 모듈 안으로
  되돌렸다** — 내 정보는 아래 `validateNickname` 을 통째로 쓰므로 이 판정만 따로 부를 자리가
  없고, export 로 남겨 두면 *"이걸 직접 부르는 두 번째 규칙이 어딘가 있다"* 는 오해가 된다.
*/
function isForbiddenNickname(nickname: string): boolean {
  return FORBIDDEN_NICKNAMES.has(normalizeNickname(nickname))
}

/*
  🔴 **정본은 BE 에 있다. 이 표는 그것을 글자까지 옮긴 것이다** (S15P21A503-884).
  원본: `be/src/common/moderation/restricted-name.ts` 의 `MESSAGES`.

  왜 FE 가 문장을 들고 있어야 하는가 — 이름 거절 문구가 나오는 자리는 넷인데 출처가 둘이다.

  | 자리 | 문장 출처 |
  |---|---|
  | 가입 폼 즉시검사 (`validateNickname`) | **이 표** |
  | 중복 확인 (`getAvailabilityMessage`) | **이 표** |
  | 가입 제출 실패 (400 `USER_NAME_NOT_ALLOWED`) | 서버 `message` |
  | 내 정보 수정 (400 `USER_NAME_NOT_ALLOWED`) | 서버 `message` |

  중복 확인 응답(`{ available, reason }`)에는 `message` 가 없어서 앞의 둘은 FE 가 직접
  그린다. **두 출처가 갈리면 같은 거절인데 어디서 걸리냐에 따라 다른 문장이 뜬다.**

  🔴 **틀에 칸 이름을 끼워 넣지 않고 네 문장을 그대로 적는다.** BE 가 같은 이유로 그렇게
  했다 — 한국어 조사가 받침에 따라 갈려서 `다른 ${label}를` 이 실제로 **`닉네임를`** 을
  만들었던 자리다.

  | | 받침 | 조사 |
  |---|---|---|
  | 아이디 | 없음 | …아이디**예요** · 다른 아이디**를** |
  | 닉네임 | 있음 | …닉네임**이에요** · 다른 닉네임**을** |

  ⚠️ **여기를 고치면 BE 도 같이 고쳐야 한다.** 한쪽만 바꾸면 위 표의 두 출처가 갈린다.
*/
export const NAME_REJECTION_MESSAGES: Record<
  'IMPERSONATION' | 'PROFANITY',
  Record<AvailabilityField, string>
> = {
  IMPERSONATION: {
    loginId: '운영자로 오해할 수 있는 아이디예요. 다른 아이디를 입력해 주세요.',
    nickname: '운영자로 오해할 수 있는 닉네임이에요. 다른 닉네임을 입력해 주세요.',
  },
  PROFANITY: {
    loginId: '아이디에 쓸 수 없는 표현이 있어요. 다른 아이디를 입력해 주세요.',
    nickname: '닉네임에 쓸 수 없는 표현이 있어요. 다른 닉네임을 입력해 주세요.',
  },
}

/*
  사유를 못 읽었을 때만 쓴다 — 서버가 우리가 모르는 `reason` 을 보냈거나, `reason` 키가 없는
  배포(`-883` 이전)다 (`parseAvailability`).

  ⚠️ **BE 에 없는 문장이라 위 표와 달리 대조 대상이 아니다.** 서버가 오늘 보내는 세 사유에는
  절대 쓰이지 않는다. 이것이 없으면 모르는 사유가 온 순간 화면이 오류 상태로 죽어서,
  "쓸 수 없다" 는 확실한 사실까지 함께 사라진다.
*/
export const NAME_UNAVAILABLE_FALLBACK: Record<AvailabilityField, string> = {
  loginId: '사용할 수 없는 아이디예요. 다른 아이디를 입력해 주세요.',
  nickname: '사용할 수 없는 닉네임이에요. 다른 닉네임을 입력해 주세요.',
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

/*
  🔴 **세 칸은 필드 단위로 쪼개 두 화면이 나눠 쓴다** (S15P21A503-820).

  가입은 폼 전체를 한 번에 판정하지만(`validateSignupInformation`) **내 정보 수정은 한 행이
  한 번의 `PATCH`** 라(S15P21A503-730) 고친 칸 하나만 판정한다. 폼 단위 함수를 그대로 쓰려면
  아이디·비밀번호를 *통과할 만한 가짜 값*으로 채워 전체를 돌리고 키로 뽑아야 하는데, 그러면
  내 정보가 **자기와 상관없는 칸의 규칙이 바뀔 때 조용히 깨진다.**

  그래서 규칙 본문을 이 세 함수에 두고 **`validateSignupInformation` 도 이것을 부른다.**
  한쪽만 고쳐질 수 없다는 것이 요점이다 — 규칙은 한 벌이다.

  ⚠️ 나머지 칸(아이디·비밀번호·비밀번호 확인)은 쪼개지 않았다. 내 정보에서 고칠 수 없는
  값이라 두 번째 사용처가 없고, 쓰지 않을 함수를 미리 만들 이유가 없다.

  반환값은 **오류 문구 또는 `undefined`** 다. `undefined` 가 "통과" 다.
*/
export function validateNickname(nickname: string): string | undefined {
  if (!nickname.trim()) return '닉네임을 입력해 주세요.'
  if (nickname.length > NICKNAME_MAX_LENGTH) {
    return `닉네임은 ${NICKNAME_MAX_LENGTH}자 이내여야 해요.`
  }
  // 왜 막혔는지 말한다. "사용할 수 없는 닉네임" 만으로는 무엇을 고쳐야 할지 모른다.
  if (isForbiddenNickname(nickname)) return NAME_REJECTION_MESSAGES.IMPERSONATION.nickname
  return undefined
}

export function validateEmail(email: string): string | undefined {
  if (!email.trim()) return '이메일을 입력해 주세요.'
  if (email.length > EMAIL_MAX_LENGTH) return `이메일은 ${EMAIL_MAX_LENGTH}자 이내여야 해요.`
  if (!EMAIL_PATTERN.test(email)) return '올바른 이메일 형식으로 입력해 주세요.'
  // 형식은 맞는데 도메인 끝이 오타다. 같은 문구를 쓰면 어디를 고쳐야 할지 모른다.
  if (MISTYPED_TLDS.has(topLevelDomain(email))) return '이메일 도메인을 다시 확인해 주세요.'
  return undefined
}

export function validatePhone(phone: string): string | undefined {
  if (!phone.trim()) return '전화번호를 입력해 주세요.'
  if (!PHONE_PATTERN.test(phone)) return '숫자 11자리를 입력해 주세요. (예: 010-1234-5678)'
  return undefined
}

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

  // 세 칸은 내 정보 수정과 **같은 함수**를 쓴다 (S15P21A503-820).
  const nicknameError = validateNickname(values.nickname)
  if (nicknameError !== undefined) errors.nickname = nicknameError

  const emailError = validateEmail(values.email)
  if (emailError !== undefined) errors.email = emailError

  const phoneError = validatePhone(values.phone)
  if (phoneError !== undefined) errors.phone = phoneError

  return errors
}
