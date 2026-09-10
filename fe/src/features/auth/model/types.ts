// 인증 도메인 타입. 필드는 설계 문서의 users 테이블에서 가져왔고 백엔드 확정본과 일치한다.
//
// @app/shared 가 생겼지만 인증 DTO 는 거기 없다 — 배팅 상태값·거절 사유·EIP-712 도메인만 있다.
// 이 파일은 프론트가 계속 들고 간다. 백엔드가 인증 DTO 를 공유 패키지로 올리면 그때 교체한다.

export const USER_ROLES = ['USER', 'ADMIN'] as const
export type UserRole = (typeof USER_ROLES)[number]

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
  address: string
  email: string
  phone: string
  /**
   * 가용 **베팅**액 — `(soft − softReserved) + (hard − hardReserved)`.
   * 백엔드 `availableForBet` 값이다.
   */
  pointBalance: string
  /**
   * 가용 **인출**액 — `hardBalance − hardReserved`.
   *
   * 🔴 **이 응답에는 없다.** 체인에 실재하는 토큰만 소각할 수 있어 Soft 는 인출에 쓸 수 없고,
   * 그래서 베팅액과 **다른 숫자가 된다.** 선지급(S15P21A503-356)이 이미 들어와 있어
   * **실서버에서 지금 갈라진다** — 결제가 끝나고 민팅 확정을 기다리는 충전만큼 벌어진다.
   *
   * BE 는 이 값을 `GET /users/{userId}/balance` 의 `availableForWithdraw` 로 내준다
   * (`fe/docs/api/user-withdrawable-balance.md`). **프론트가 아직 그 주소를 읽지 않는다** —
   * 응답에 없으면 파서가 `pointBalance` 로 채우므로 실서버에서는 두 값이 같아진다.
   * 없는 채로 두면 인출 폼이 상한을 잃기 때문에 폴백은 남긴다.
   */
  withdrawableBalance: string
  mileageBalance: string
}

/** 아이디와 닉네임 둘 다 UNIQUE 제약이 있어 중복 확인 대상이다. */
export const AVAILABILITY_FIELDS = ['loginId', 'nickname'] as const
export type AvailabilityField = (typeof AVAILABILITY_FIELDS)[number]

export type SignUpRequest = {
  loginId: string
  password: string
  nickname: string
  address: string
  email: string
  phone: string
  /** 소문자 주소로 보낸다. */
  walletAddress: string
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
  USER_LOGIN_ID_DUPLICATED: 'USER_LOGIN_ID_DUPLICATED',
  USER_NICKNAME_DUPLICATED: 'USER_NICKNAME_DUPLICATED',
  WALLET_ALREADY_BOUND: 'WALLET_ALREADY_BOUND',
  SIGNATURE_INVALID: 'SIGNATURE_INVALID',
  NONCE_EXPIRED: 'NONCE_EXPIRED',
} as const

export type AuthDomainErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES]
