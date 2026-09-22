import type {
  AuthUser,
  AvailabilityField,
  AvailabilityResult,
  LogInRequest,
  LogInResult,
  MyBalance,
  MyProfile,
  SignUpRequest,
  UpdateMyProfileRequest,
  WalletNonce,
} from '@/features/auth/model/types'

/**
 * 화면이 호출하는 유일한 인증 경계.
 * 조회는 AbortSignal 을 받고 생성·변경은 받지 않는다 —
 * POST 를 중간에 끊어도 서버 처리가 취소되지 않아, 실제로 만들어진 리소스를
 * 사용자에게 못 알려주는 상태가 되기 때문이다.
 */
export interface AuthAdapter {
  /**
   * 아이디·닉네임 사용 가능 여부 확인.
   *
   * ⚠️ **이름이 말하는 "중복" 보다 넓다** — 사용 금지어(운영 주체 사칭어·욕설)도
   * `available: false` 이고, 어느 쪽인지는 `reason` 이 가른다 (S15P21A503-884).
   */
  checkAvailability(
    field: AvailabilityField,
    value: string,
    signal?: AbortSignal,
  ): Promise<AvailabilityResult>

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

  /**
   * 발행한 카드를 프로필 사진으로 쓰거나 끈다 (S15P21A503-830).
   *
   * `imageCid: null` 이 해제다. 🔴 **URL 이 아니라 CID** 를 넘긴다.
   * `AbortSignal` 을 받지 않는다 — 쓰기다 (코드 규칙 9).
   *
   * ⚠️ 그 사용자가 발행한 카드의 CID 가 아니면 **422** 다 (`PROFILE_IMAGE_NOT_OWNED`).
   * 목업도 형식 검사로 그 분기를 재현한다 — `fe/docs/api/user-profile-image.md`.
   */
  setProfileImage(userId: string, imageCid: string | null): Promise<MyProfile>

  /**
   * 내 정보 수정 (S15P21A503-730). **보낸 칸만 바뀐다.**
   *
   * `AbortSignal` 을 받지 않는다 — 쓰기 요청이라 끊어도 서버 처리가 취소되지 않는다.
   * 화면이 응답을 기다리는 동안 버튼을 잠근다(`coding.md` 규칙 9, 가입과 같은 판단).
   *
   * 🔴 **응답이 조회와 같은 아홉 필드다.** 수정 뒤 다시 조회하지 않는다.
   */
  updateMyProfile(userId: string, request: UpdateMyProfileRequest): Promise<MyProfile>

  /**
   * 잔액만 조회한다 (S15P21A503-434).
   *
   * 본인 조회와 **따로 부른다.** 백엔드가 자원을 나눈 이유가 폴링이기 때문이다 — 잔액은 자주
   * 읽고 개인정보는 자주 읽을 이유가 없다. 프로필에 잔액을 합쳐 두면 잔액 하나 다시 읽을
   * 때마다 이메일·전화번호·주소가 함께 나온다.
   *
   * 가용 인출액이 여기에만 있다. 본인 조회 응답에는 없다.
   */
  getMyBalance(userId: string, signal?: AbortSignal): Promise<MyBalance>
}
