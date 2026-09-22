// 인증 도메인 타입. 필드는 설계 문서의 users 테이블에서 가져왔고 백엔드 확정본과 일치한다.
//
// 역할(USER_ROLES)은 @app/shared 로 옮겨 갔다 (S15P21A503-644). 이 파일은 그것을 그대로
// 재수출만 한다 — 소비처가 '../model/types' 에서 가져오고 있어 정면을 유지하는 편이
// 변경 범위가 작다.
//
// 🔴 나머지 인증 DTO(AuthUser·MyProfile 등)는 여전히 프론트 것이다. 화면 전용 모양이
// 섞여 있어 공유 패키지로 올릴지는 별도 판단이 필요하다 — 역할 하나가 옮겨 갔다고
// 전부 따라가야 한다는 뜻이 아니다.
import { USER_ROLES, type KboTeamCode, type UserRole } from '@app/shared'

export { USER_ROLES }
export type { UserRole }

/** 로그인한 사용자. 설계 문서의 AuthContext 와 필드를 맞춘다. */
export type AuthUser = {
  userId: string
  nickname: string
  /**
   * 소문자로 보관한다. 체크섬 표기는 화면에서만 쓴다.
   * 가입 절차 안에서 지갑 바인딩이 끝나므로 지갑 없는 계정은 존재할 수 없다.
   * ERD 의 NOT NULL UNIQUE 가 최신이며, nullable 이던 AuthContext 권장은 구버전이다.
   */
  walletAddress: string
  role: UserRole
}

/** 내 정보 화면(0.1.8). 잔액은 bigint 정밀도 때문에 문자열로 받는다. */
export type MyProfile = AuthUser & {
  /**
   * 🔴 **`null` 이 정상이다** (S15P21A503-652). 가입 화면이 주소를 묻지 않게 되면서 주소가
   * 없는 회원이 실제로 생긴다. 값이 있는 기존 회원은 그대로 온다.
   *
   * 채우는 경로는 `PATCH /users/{userId}`(S15P21A503-621)이고 그 화면은 아직 없다.
   */
  address: string | null
  /**
   * 응원 구단 코드. **`null` 이 미선택이다** (S15P21A503-620·-725).
   *
   * 값은 `@app/shared` 의 `KBO_TEAMS[].code` — **한글 축약명**(`'LG'` · `'한화'`)이고
   * `kbo_games` 의 팀명과 같은 문자열이다. `KboTeamCode` 로 좁히지 않는 것은 **서버가
   * 주는 값이기 때문**이다. 좁히면 KBO 가 팀을 늘렸을 때 파서가 던진다.
   */
  supportedTeam: string | null
  email: string
  phone: string
  /**
   * 가용 **베팅**액 — `(soft − softReserved) + (hard − hardReserved)`.
   * 백엔드 `availableForBet` 값이다.
   */
  pointBalance: string
  mileageBalance: string
  /**
   * 프로필 사진으로 쓰기로 한 NFT 카드의 CID (S15P21A503-830). **`null` 이 "안 씀" 이다.**
   *
   * 🔴 **URL 이 아니라 CID 다.** URL 을 저장하면 게이트웨이를 바꿀 때 저장된 모든 행을
   * 마이그레이션해야 한다 (`docs/pinata_integration.md` §6 이 컨트랙트에 대해 경고한 것과
   * 같은 함정). 보여 줄 때는 이 CID 로 `nftImageUrl()` 을 만든다
   * (`features/nft-cards/lib/nftImageUrl.ts`) — 그 경로가 서버의 리다이렉트를 타고
   * 게이트웨이로 간다 (S15P21A503-854).
   *
   * ⚠️ **가리키는 카드가 사라질 수 있다.** 발행이 환불로 되돌려지면 서버가 이 칸도 함께
   * 비우지만(S15P21A503-832), 그 사이에 읽어 둔 값은 게이트웨이 404 가 된다 — 받는 쪽은
   * 기본 동그라미로 되돌린다.
   */
  profileImageCid: string | null
}

/**
 * 잔액 (`GET /users/{userId}/balance`).
 *
 * **본인 조회와 다른 자원이다.** 백엔드가 나눈 이유는 폴링이다 — 충전 확정을 기다리며 잔액을
 * 몇 초마다 다시 읽는데, 본인 조회는 이메일·전화번호·주소를 함께 실어 보내므로 개인정보를
 * 계속 내보내게 된다.
 *
 * 서버는 열 칸을 준다(네 칸의 원본 + 파생값 둘 + 한도 셋). **여기서는 파생값 둘만 받는다** —
 * 나머지는 지금 화면이 쓰지 않고, 잔액 계산 규칙을 프론트로 복제하지 않기 위해서다.
 * `softLimit` 계열은 충전 화면이 한도를 미리 막을 때(S15P21A503-362) 넓힌다.
 */
export type MyBalance = {
  /**
   * 지금 걸 수 있는 금액 — `(soft − softReserved) + (hard − hardReserved)`.
   * 본인 조회의 `pointBalance` 와 **같은 값이다** (서버가 같은 함수로 계산한다).
   */
  availableForBet: string
  /**
   * 지금 인출할 수 있는 금액 — `hard − hardReserved`.
   *
   * 🔴 `availableForBet` **보다 작을 수 있다.** 체인에 실재하는 토큰만 소각할 수 있어 Soft 는
   * 인출에 쓰지 못한다. 차이는 정확히 `soft − softReserved` — 결제는 끝났지만 민팅 확정을
   * 기다리는 충전이다(선지급 S15P21A503-356).
   */
  availableForWithdraw: string

  /*
    일일 충전 한도 현황 (S15P21A503-649 가 응답에 넣었고 -666 이 읽는다).

    🔴 **네 칸 모두 `null` 일 수 있다.** 서버가 아직 안 내려주는 배포와 섞일 수 있어서,
    없으면 없는 대로 두고 **화면이 막지 않는다.** 조회는 편의이지 권한 판정이 아니고,
    최종 판정은 서버가 한다 (S15P21A503-647 과 같은 판단).
  */

  /** 하루에 충전할 수 있는 총액. */
  dailyChargeLimit: string | null
  /** 오늘(KST) 이미 충전한 금액. */
  dailyCharged: string | null
  /** 오늘 더 충전할 수 있는 금액 — `limit − charged`, 최소 `0`. */
  dailyChargeRemaining: string | null
  /**
   * 한도가 초기화되는 시각(ISO 8601). **KST 자정**이다.
   *
   * ⚠️ 화면에 시각을 그대로 쓰지 않는다 — "내일 0시" 로 적는다. 서버가 KST 로 계산한 값을
   * 브라우저 시간대로 다시 그리면 자정이 아닌 시각이 나온다.
   */
  dailyChargeResetAt: string | null
}

/** 아이디와 닉네임 둘 다 UNIQUE 제약이 있어 중복 확인 대상이다. */
export const AVAILABILITY_FIELDS = ['loginId', 'nickname'] as const
export type AvailabilityField = (typeof AVAILABILITY_FIELDS)[number]

/**
 * 중복 확인이 거절하는 이유 (S15P21A503-883·-884).
 *
 * 🔴 **중복 확인은 중복만 보지 않는다.** 서버는 사용 금지어(운영 주체 사칭어·욕설)도
 * `available: false` 로 돌려주고, 어느 쪽인지는 이 값이 가른다.
 *
 * | | 사용자가 해야 할 일 |
 * |---|---|
 * | `DUPLICATED` | **다른 값** — 숫자를 붙이면 된다 |
 * | `IMPERSONATION` | **다른 계열의 값** — 사칭어는 접두사 일치라 `admin1` 도 함께 막힌다 |
 * | `PROFANITY` | **다른 계열의 값** |
 *
 * ⚠️ **셋을 한 문구로 그리면 안 된다.** 뒤의 둘을 "이미 사용 중" 으로 안내하면 사용자가
 * 숫자만 바꿔 계속 시도한다. 문구는 `NAME_REJECTION_MESSAGES` 에 있다.
 */
export const AVAILABILITY_REASONS = ['DUPLICATED', 'IMPERSONATION', 'PROFANITY'] as const
export type AvailabilityReason = (typeof AVAILABILITY_REASONS)[number]

/**
 * 중복 확인 응답.
 *
 * `available: true` 면 `reason` 은 `null` 이다. 반대로 `available: false` 인데 `reason` 이
 * `null` 인 경우가 있다 — **서버가 우리가 모르는 사유를 보냈거나, `-883` 이전 배포다.**
 * 그때도 "쓸 수 없다" 는 사실은 확실하므로 버리지 않는다 (`parseAvailability` 참고).
 */
export type AvailabilityResult = {
  available: boolean
  reason: AvailabilityReason | null
}

/**
 * 내 정보 수정 요청 (S15P21A503-621·-730). `PATCH /users/{userId}`.
 *
 * **보낸 칸만 바뀐다.** 안 보낸 칸은 그대로 남는다.
 *
 * 🔴 **`supportedTeam` 만 `null` 이 유효한 값이다** — 그 칸만 지울 수 있다. 나머지는
 * `NOT NULL` 이라 "안 보냄" 만 뜻이 있고, **빈 문자열을 보내면 400** 이다
 * (`@Length(1, …)`). 가입에서 두 번 만난 함정과 같다 (S15P21A503-652·-725).
 *
 * ⚠️ **주소는 여기 없다.** 서버는 받지만 화면이 다루지 않기로 했다 (S15P21A503-730).
 * 가입에서 주소를 안 받으므로(S15P21A503-652) 내 정보에서도 보이지 않는다.
 *
 * ⚠️ 지갑 주소·아이디·권한·잔액은 **스펙에 없어서 보내면 400** 이다. 조용히 무시되지 않는다.
 */
export type UpdateMyProfileRequest = {
  nickname?: string
  supportedTeam?: KboTeamCode | null
  email?: string
  phone?: string
}

export type SignUpRequest = {
  loginId: string
  password: string
  nickname: string
  /*
    🔴 **`address` 가 없다** (S15P21A503-652). 가입 화면이 주소를 묻지 않는다.

    `address?: string` 로 남겨 두지 않은 것은 의도다 — 넣을 값이 없는데 칸만 남으면 언젠가
    빈 문자열이 실리고, **BE 는 빈 문자열을 400 으로 막는다**(`@Length(1, 255)` 가 살아 있다).
    키가 없어야 `NULL` 로 저장된다.
  */
  /**
   * 응원 구단 코드. **선택 입력이다** — 보내지 않으면 미선택(`NULL`)으로 저장된다
   * (S15P21A503-619).
   *
   * 🔴 **빈 문자열을 보내면 400 이다.** 서버의 `@IsIn(KBO_TEAM_CODES)` 목록에 `''` 가
   * 없다. 주소(S15P21A503-652)와 같은 함정이고, 그래서 **고르지 않았으면 키를 빼고
   * 보낸다** — 그 처리는 `SignupSubmitStep` 한 곳에서만 한다.
   */
  supportedTeam?: KboTeamCode
  email: string
  phone: string
  /** 소문자 주소로 보낸다. */
  walletAddress: string
  /*
    동의한 약관의 판 (S15P21A503-722·-726). **둘 다 필수다.**

    🔴 불리언이 아니라 버전 문자열인 이유 — 불리언이면 서버가 현재 버전을 찍게 되고,
    *"구버전 약관을 띄운 채 동의를 받았다"* 가 **신버전 동의로 기록된다.** 값을 보내면
    서버의 `@IsIn` 이 그 경우를 400 으로 잡는다.

    값은 `@app/shared` 의 `CONSENT_VERSIONS` 에서 읽는다. **날짜를 손으로 적지 않는다.**
  */
  agreedTermsVersion: string
  agreedPrivacyVersion: string
  /** 논스에 대한 개인 서명. 서버가 서명자 주소를 복구해 대조한다. */
  walletSignature: string
  nonce: string
}

export type LogInRequest = {
  loginId: string
  password: string
}

/** 로그인 성공 응답. 액세스 토큰은 app/api/authToken 에 보관한다. */
export type LogInResult = {
  user: AuthUser
  accessToken: string
}

/**
 * 지갑 소유권 검증용 논스. 서버가 HMAC 으로 만드는 stateless 챌린지이며 만료는 5분이다.
 * 저장소가 없어 일회용을 강제하지는 않는다.
 */
export type WalletNonce = {
  nonce: string
  /** 서명 대상 문구는 서버가 완성해 내려준다. 프론트가 조립하지 않는다. */
  message: string
  expiresAt: string
}

/**
 * 인증 도메인 에러 코드. 백엔드가 확정한 접두사를 따른다.
 * 아이디·닉네임 중복은 USER_ 접두사가 새로 배정됐고, 나머지 셋은 A트랙 기존 접두사다.
 */
export const AUTH_ERROR_CODES = {
  /**
   * 로그인 실패 — 아이디·비밀번호 불일치 (S15P21A503-514).
   *
   * 🔴 **미인증(`UNAUTHORIZED`)과 뜻이 다르다.** 둘 다 401 이지만 이쪽은 *로그인 시도가
   * 실패했다* 일 뿐 **기존 세션과 무관하다.** 세션 만료로 다루면 이미 로그인한 사용자가
   * 비밀번호를 한 번 틀릴 때 로그아웃된다 (`AuthProvider` 가 이 코드로 거른다).
   */
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  USER_LOGIN_ID_DUPLICATED: 'USER_LOGIN_ID_DUPLICATED',
  USER_NICKNAME_DUPLICATED: 'USER_NICKNAME_DUPLICATED',
  /**
   * 아이디·닉네임에 사용 금지어가 있다 (S15P21A503-861).
   *
   * 🔴 **한 코드에 네 문장이 매달려 있다** — 아이디/닉네임 × 사칭어/욕설. 그래서 화면이
   * 고정 문구를 쓰면 넷 중 셋이 틀린다. **서버 `message` 를 그대로 그린다.**
   * 중복 확인(`GET /auth/availability`)에서는 같은 판정이 200 + `reason` 으로 온다.
   */
  USER_NAME_NOT_ALLOWED: 'USER_NAME_NOT_ALLOWED',
  WALLET_ALREADY_BOUND: 'WALLET_ALREADY_BOUND',
  SIGNATURE_INVALID: 'SIGNATURE_INVALID',
  NONCE_EXPIRED: 'NONCE_EXPIRED',
} as const

export type AuthDomainErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES]
