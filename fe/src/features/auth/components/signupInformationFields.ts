import { KBO_TEAMS, type KboTeamCode } from '@app/shared'

import type { SignUpRequest } from '@/features/auth'

export type SignupInformationKey =
  | 'loginId'
  | 'password'
  | 'passwordConfirmation'
  | 'nickname'
  | 'supportedTeam'
  | 'email'
  | 'phone'

type SignupRequestInformation = Pick<
  SignUpRequest,
  'loginId' | 'password' | 'nickname' | 'email' | 'phone'
>

/**
 * 화면이 들고 있는 값.
 *
 * 🔴 **`supportedTeam` 만 요청 타입에서 가져오지 않는다.** 요청에서는 선택 입력
 * (`KboTeamCode | undefined`)인데 폼은 **미선택을 표현할 값**이 필요하고, DOM 의 값은 늘
 * 문자열이다. `undefined` 를 상태에 두면 제어 컴포넌트가 비제어로 바뀐다.
 *
 * 그래서 폼 안에서는 `''` 가 미선택이고, **보낼 때 키를 뺀다**
 * (`SignupSubmitStep`, S15P21A503-725).
 */
export type SignupInformationDraft = Readonly<
  SignupRequestInformation & { passwordConfirmation: string; supportedTeam: string }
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
   * 칸의 종류. 없으면 입력창이다 (S15P21A503-725).
   *
   * - `select` — 목록 중 하나를 고른다 (응원 구단)
   * - `email` — 앞부분과 도메인을 나눠 받는 한 줄 (S15P21A503-807)
   *
   * 필드 목록에 종류를 더한 이유는 **라벨·설명·오류·폭 규칙을 한 자리에 유지**하기
   * 위해서다. 구단 칸만 따로 그리면 같은 마크업이 두 벌이 되고 한쪽만 고쳐진다.
   */
  control?: 'select' | 'email'
  /** `control: 'select'` 일 때 쓴다. 첫 항목이 미선택이다. */
  options?: readonly { value: string; label: string }[]
  /**
   * 입력창 최대 폭. 폭 자체가 "얼마나 입력하면 되는지" 알려주는 신호다.
   * 전부 같은 폭이면 아무 정보도 주지 않고, 짧은 값에도 넓은 칸을 내주면
   * 사용자가 멈칫하며 라벨을 다시 읽는다. 그 마찰이 필드마다 쌓인다.
   *
   * 임의값(max-w-[20rem]) 대신 Tailwind 내장 컨테이너 토큰만 쓴다 (design-system.md §7-17).
   * 생략하면 전체 폭이다 — 길이를 예상할 수 없는 값에 쓴다. 지금은 그런 필드가 없다
   * (주소를 내리면서 사라졌다 — S15P21A503-652).
   */
  width?: 'max-w-3xs' | 'max-w-xs' | 'max-w-sm'
}

/**
 * 닉네임 최대 길이 (S15P21A503-744).
 *
 * 🔴 **화면 정책이지 도메인 제약이 아니다.** `schema.prisma` 는 `VarChar(50)` 이고 가입·수정
 * DTO 도 `@Length(1, 50)` 이라 **서버는 계속 50자를 받는다** — 다른 클라이언트나 직접 호출은
 * 통과한다. 여기서 조이는 것은 화면에 이름이 들어갈 자리가 그만큼뿐이기 때문이다.
 *
 * 그래서 이 값을 올리는 것은 자유롭지만 **내리는 것은 기존 회원을 막는다** — 8자를 넘는
 * 닉네임을 가진 사람은 내 정보에서 닉네임을 고치려면 먼저 줄여야 한다.
 *
 * 가입 입력칸과 검증, 내 정보 편집이 **이 상수 하나를 본다.** 숫자를 세 곳에 적으면
 * 한쪽만 바뀌는 날 화면과 검증이 어긋난다.
 */
export const NICKNAME_MAX_LENGTH = 8

/**
 * 아이디 길이 (S15P21A503-744). 로그인 아이디에서 보편적인 범위를 쓴다.
 *
 * 🔴 **최솟값은 새 제약이다.** 서버는 `@Length(1, 50)` 이라 1자도 받는다. 그래도 화면에서
 * 막는 것은 **한두 글자 아이디가 사실상 선점**이기 때문이다.
 *
 * ⚠️ **로그인 화면은 이 값을 쓰지 않는다** (`LoginPage` 가 자체 상태만 쓴다). 그래서 짧은
 * 아이디를 가진 기존 회원이 로그인을 못 하게 되지는 않는다 — 새로 가입하는 사람만 걸린다.
 * 로그인에도 같은 검증을 넣으면 그 사람들이 잠긴다.
 */
export const LOGIN_ID_MIN_LENGTH = 4
export const LOGIN_ID_MAX_LENGTH = 20

/**
 * 이메일 최대 길이 (S15P21A503-807).
 *
 * 🔴 **이것은 도메인 제약이다** — 닉네임과 달리 화면 정책이 아니다. `schema.prisma:152` 가
 * `VarChar(100)` 이고 가입·수정 DTO 도 `@MaxLength(100)` 이라, 넘기면 서버가 400 을 준다.
 * 그래서 이 값은 **올릴 수 없다** — 올리려면 DB 컬럼부터 넓혀야 한다.
 *
 * 전에는 숫자 `100` 이 네 곳(가입 입력칸·그 설명·검증·내 정보 편집)에 흩어져 있었다.
 * 한쪽만 바뀌는 날 화면과 검증이 어긋난다.
 */
export const EMAIL_MAX_LENGTH = 100

/**
 * 도메인 고르기 목록 (S15P21A503-807).
 *
 * ⚠️ **허용 목록이 아니다.** 여기 없는 도메인도 그대로 칠 수 있고 검증은 이 목록을 보지
 * 않는다. 이 목록의 역할은 **가장 많이 쓰는 도메인을 타이핑에서 빼는 것**뿐이다 —
 * 고르면 오타가 날 수 없다.
 *
 * 그래서 목록을 늘리고 줄이는 데 위험이 없다. 국내 가입 폼에서 흔한 순서로 둔다.
 */
export const COMMON_EMAIL_DOMAINS = [
  'naver.com',
  'gmail.com',
  'daum.net',
  'kakao.com',
  'hanmail.net',
  'nate.com',
  'outlook.com',
  'icloud.com',
] as const

export const SIGNUP_INFORMATION_FIELDS: readonly SignupInformationField[] = [
  {
    key: 'loginId',
    width: 'max-w-xs',
    label: '아이디',
    placeholder: '아이디를 입력하세요',
    description: `영문과 숫자만 쓸 수 있어요. ${LOGIN_ID_MIN_LENGTH}~${LOGIN_ID_MAX_LENGTH}자로 입력해 주세요.`,
    type: 'text',
    autoComplete: 'username',
    maxLength: LOGIN_ID_MAX_LENGTH,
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
    description: `${NICKNAME_MAX_LENGTH}자 이내로 입력해 주세요.`,
    type: 'text',
    autoComplete: 'nickname',
    maxLength: NICKNAME_MAX_LENGTH,
  },
  {
    key: 'supportedTeam',
    width: 'max-w-xs',
    control: 'select',
    /*
      목록을 여기서 만들지 않는다 — `@app/shared` 의 `KBO_TEAMS` 가 정본이고,
      `users.supportedTeam` 이 저장하는 값도 그 `code` 다 (S15P21A503-617).

      ⚠️ 표시는 정식명(`name`), 보내는 값은 축약명(`code`)이다. 화면에 `LG` 만 띄우면
      무엇을 고르는지 덜 분명하고, 서버는 축약명만 받는다.
    */
    options: [
      { value: '', label: '선택 안 함' },
      ...KBO_TEAMS.map((team) => ({ value: team.code, label: team.name })),
    ],
    label: '응원 구단',
    placeholder: '',
    description: '선택 사항이에요. 나중에 내 정보에서 바꿀 수 있어요.',
    type: 'text',
    autoComplete: 'off',
  },
  {
    key: 'email',
    width: 'max-w-sm',
    control: 'email',
    label: '이메일',
    // 앞부분 칸에만 붙는다. 도메인 칸은 자체 자리표시 문구를 쓴다.
    placeholder: 'example',
    description: `도메인은 직접 입력하거나 목록에서 고를 수 있어요. ${EMAIL_MAX_LENGTH}자 이내로 입력해 주세요.`,
    type: 'email',
    autoComplete: 'email',
    maxLength: EMAIL_MAX_LENGTH,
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

/**
 * 폼의 문자열을 **보낼 수 있는 구단 코드**로 좁힌다 (S15P21A503-725).
 *
 * 미선택(`''`)도, 목록에 없는 값도 `undefined` 가 된다 — 호출부는 그때 **키를 빼고**
 * 보낸다. 서버의 `@IsIn` 이 빈 문자열을 400 으로 막기 때문이다.
 *
 * `find` 로 찾는 것은 단언(`as`)을 쓰지 않기 위해서다. `KBO_TEAMS` 가 `as const` 라
 * `team.code` 의 타입이 이미 `KboTeamCode` 다.
 */
export function toSupportedTeam(value: string): KboTeamCode | undefined {
  return KBO_TEAMS.find((team) => team.code === value)?.code
}

export function createEmptySignupInformation(): SignupInformationDraft {
  return {
    loginId: '',
    password: '',
    passwordConfirmation: '',
    nickname: '',
    // 미선택. 보낼 때 키가 빠진다 (S15P21A503-725).
    supportedTeam: '',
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

/**
 * 이메일을 앞부분과 도메인으로 가른다 (S15P21A503-807).
 *
 * **마지막 `@` 에서 가른다.** 앞부분에도 `@` 가 들어갈 수 있는 형식이라 첫 `@` 로 가르면
 * 도메인이 잘린다.
 *
 * `@` 가 없으면 전부 앞부분이다 — 아직 도메인을 치기 전인 상태다.
 */
export function splitEmail(email: string): { localPart: string; domain: string } {
  const at = email.lastIndexOf('@')
  if (at < 0) return { localPart: email, domain: '' }
  return { localPart: email.slice(0, at), domain: email.slice(at + 1) }
}

/**
 * 가른 두 값을 다시 이메일 한 줄로 만든다 (S15P21A503-807).
 *
 * 🔴 **둘 다 비면 `''` 다.** `'@'` 를 돌려주면 아직 아무것도 안 친 사람에게 검증이
 * "이메일을 입력해 주세요" 가 아니라 "형식이 틀렸다" 를 띄운다.
 */
export function joinEmail(localPart: string, domain: string): string {
  if (!localPart && !domain) return ''
  return `${localPart}@${domain}`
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
