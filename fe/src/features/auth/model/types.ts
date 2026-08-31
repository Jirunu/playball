// 백엔드 A트랙이 인증 DTO 를 확정하기 전까지 쓰는 임시 타입.
// 필드는 설계 문서의 users 테이블에서 그대로 가져왔다.
// packages/contracts 가 나오면 이 파일을 지우고 거기서 import 하도록 교체한다.
// 화면은 이 타입만 보므로, 교체해도 컴포넌트는 바뀌지 않는다.

export const USER_ROLES = ['USER', 'ADMIN'] as const
export type UserRole = (typeof USER_ROLES)[number]

/** 로그인한 사용자. 설계 문서의 AuthContext 와 필드를 맞춘다. */
export type AuthUser = {
  userId: string
  nickname: string
  /**
   * 소문자로 보관한다. 체크섬 표기는 화면에서만 쓴다.
   * ERD 는 NOT NULL 인데 AuthContext 권장은 nullable 이라 서로 다르다.
   * 넓은 쪽(nullable)으로 두고 백엔드 확정을 기다린다.
   */
  walletAddress: string | null
  role: UserRole
}

/** 내 정보 화면(0.1.8). 잔액은 bigint 정밀도 때문에 문자열로 받는다. */
export type MyProfile = AuthUser & {
  address: string
  email: string
  phone: string
  pointBalance: string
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

/** 지갑 소유권 검증용 일회용 논스. */
export type WalletNonce = {
  nonce: string
  /** 서명 대상 문구는 서버가 완성해 내려준다. 프론트가 조립하지 않는다. */
  message: string
  expiresAt: string
}

/**
 * 인증 도메인 에러 코드.
 * WALLET_ALREADY_BOUND 는 컨벤션의 A트랙 접두사(WALLET_*)를 따르지만,
 * 아이디·닉네임 중복은 해당하는 접두사가 문서에 없어 임시로 지었다.
 * 확정되면 여기만 고친다.
 */
export const AUTH_ERROR_CODES = {
  LOGIN_ID_DUPLICATED: 'LOGIN_ID_DUPLICATED',
  NICKNAME_DUPLICATED: 'NICKNAME_DUPLICATED',
  WALLET_ALREADY_BOUND: 'WALLET_ALREADY_BOUND',
  SIGNATURE_INVALID: 'SIGNATURE_INVALID',
  NONCE_EXPIRED: 'NONCE_EXPIRED',
} as const

export type AuthDomainErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES]
