import type {
  AuthUser,
  AvailabilityField,
  LogInRequest,
  LogInResult,
  MyProfile,
  SignUpRequest,
  WalletNonce,
} from '@/features/auth/model/types'

/**
 * 화면이 호출하는 유일한 인증 경계.
 * 조회는 AbortSignal 을 받고 생성·변경은 받지 않는다 —
 * POST 를 중간에 끊어도 서버 처리가 취소되지 않아, 실제로 만들어진 리소스를
 * 사용자에게 못 알려주는 상태가 되기 때문이다.
 */
export interface AuthAdapter {
  /** 아이디·닉네임 중복 확인. 사용 가능하면 true. */
  checkAvailability(field: AvailabilityField, value: string, signal?: AbortSignal): Promise<boolean>

  /**
   * 지갑 소유권 검증용 논스를 발급받는다.
   *
   * **일회용이 아니다.** 서버가 HMAC 으로 만드는 stateless 챌린지라 저장소가 없고,
   * "이미 쓴 논스" 를 알 방법이 없다. 만료 5분으로만 막는다. 같은 지갑의 중복 가입은
   * users.walletAddress 의 UNIQUE 제약이 막는다.
   */
  requestWalletNonce(walletAddress: string): Promise<WalletNonce>

  /** 계정 정보와 검증된 지갑을 하나의 요청으로 제출한다. */
  signUp(request: SignUpRequest): Promise<AuthUser>

  logIn(request: LogInRequest): Promise<LogInResult>

  logOut(): Promise<void>

  /** 앱 시작 시 세션 복원. 비로그인은 오류가 아니라 null 이다. */
  getSession(signal?: AbortSignal): Promise<AuthUser | null>

  getMyProfile(userId: string, signal?: AbortSignal): Promise<MyProfile>
}
