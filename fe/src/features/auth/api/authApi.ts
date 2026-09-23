import { ApiError, apiRequest } from '@/app/api/client'
import {
  AVAILABILITY_REASONS,
  USER_ROLES,
  type AuthUser,
  type AvailabilityField,
  type AvailabilityReason,
  type AvailabilityResult,
  type LogInRequest,
  type LogInResult,
  type MyBalance,
  type MyProfile,
  type SignUpRequest,
  type UpdateMyProfileRequest,
  type UserRole,
  type WalletNonce,
} from '@/features/auth/model/types'

// 경로는 백엔드 확정 대기.
// 컨벤션이 동사 URL 을 금지하는데 인증은 본질적으로 행위라 예외 규칙이 아직 없다.
// 확정되면 이 상수만 고치면 된다.
const AUTH = '/api/v1/auth'
/** 본인 조회 경로의 뿌리. `userId` 는 경로 조각이라 인코딩한다 (S15P21A503-415). */
const usersBase = (userId: string) => `/api/v1/users/${encodeURIComponent(userId)}`

/* ── 응답 검증 ── */
// 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isRole(value: unknown): value is UserRole {
  return typeof value === 'string' && USER_ROLES.some((role) => role === value)
}

export function parseAuthUser(value: unknown): AuthUser {
  if (
    !isRecord(value) ||
    typeof value.userId !== 'string' ||
    typeof value.nickname !== 'string' ||
    typeof value.walletAddress !== 'string' ||
    !isRole(value.role)
  ) {
    throw new TypeError('사용자 응답 형식이 올바르지 않습니다.')
  }

  return {
    userId: value.userId,
    nickname: value.nickname,
    // 주소 표기는 소문자로 통일한다. 대조가 조용히 실패하는 걸 막는다.
    // null 은 받지 않는다 — users.walletAddress 가 NOT NULL 이라 서버가 줄 일이 없다.
    walletAddress: value.walletAddress.toLowerCase(),
    role: value.role,
  }
}

export function parseMyProfile(value: unknown): MyProfile {
  const user = parseAuthUser(value)

  /*
    🔴 **`address` 를 필수로 보지 않는다** (S15P21A503-652). 가입 화면이 주소를 묻지 않게
    되면서 서버가 `null` 을 내려주는 회원이 생긴다. 여기서 던지면 그 회원에게는 내 정보가
    빈 칸이 아니라 **"내 정보를 불러오지 못했습니다" 오류 카드**로 보인다.
  */
  if (
    !isRecord(value) ||
    typeof value.email !== 'string' ||
    typeof value.phone !== 'string' ||
    typeof value.pointBalance !== 'string' ||
    typeof value.mileageBalance !== 'string'
  ) {
    throw new TypeError('내 정보 응답 형식이 올바르지 않습니다.')
  }

  return {
    ...user,
    address: optionalString(value.address),
    // 미선택이면 서버가 `null` 을 준다 (S15P21A503-620). 안 주는 배포에서도 막지 않는다.
    supportedTeam: optionalString(value.supportedTeam),
    email: value.email,
    phone: value.phone,
    pointBalance: value.pointBalance,
    mileageBalance: value.mileageBalance,
    /*
      🔴 **없어도 막지 않는다** (S15P21A503-830). BE 에 이 칸이 아직 없어서, 필수로 보면
      **지금 당장 내 정보·헤더가 통째로 죽는다.** 안 내려주는 배포에서는 `null` 로 두고
      화면이 "프로필 사진 안 씀" 으로 그린다 — `supportedTeam`·한도 네 칸과 같은 방식이다.
    */
    profileImageCid: optionalString(value.profileImageCid),
  }
}

/**
 * 문자열이면 그대로, 아니면 `null`.
 *
 * 🔴 **던지지 않는다.** 일일 충전 한도 네 칸(S15P21A503-649)은 서버가 아직 안 내려주는
 * 배포와 섞일 수 있어서, **없으면 없는 대로 두고 화면이 막지 않는다.** 여기서 던지면 그
 * 배포에서 잔액 조회가 통째로 실패해 충전·인출 화면이 함께 죽는다.
 */
function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/**
 * 잔액 응답 검증.
 *
 * 필수로 보는 것은 **두 칸뿐이다.** 안 쓰는 칸까지 필수로 두면 서버가 필드를 하나 늘리거나
 * 이름을 바꿀 때 화면이 죽는다. 일일 충전 한도 네 칸은 **있으면 읽고 없으면 `null`** 이다
 * (S15P21A503-666 완료 기준 3).
 */
export function parseMyBalance(value: unknown): MyBalance {
  if (
    !isRecord(value) ||
    typeof value.availableForBet !== 'string' ||
    typeof value.availableForWithdraw !== 'string'
  ) {
    throw new TypeError('잔액 응답 형식이 올바르지 않습니다.')
  }

  return {
    availableForBet: value.availableForBet,
    availableForWithdraw: value.availableForWithdraw,
    dailyChargeLimit: optionalString(value.dailyChargeLimit),
    dailyCharged: optionalString(value.dailyCharged),
    dailyChargeRemaining: optionalString(value.dailyChargeRemaining),
    dailyChargeResetAt: optionalString(value.dailyChargeResetAt),
  }
}

export function parseLogInResult(value: unknown): LogInResult {
  if (!isRecord(value) || typeof value.accessToken !== 'string') {
    throw new TypeError('로그인 응답 형식이 올바르지 않습니다.')
  }

  return { user: parseAuthUser(value.user), accessToken: value.accessToken }
}

export function parseWalletNonce(value: unknown): WalletNonce {
  if (
    !isRecord(value) ||
    typeof value.nonce !== 'string' ||
    typeof value.message !== 'string' ||
    typeof value.expiresAt !== 'string'
  ) {
    throw new TypeError('논스 응답 형식이 올바르지 않습니다.')
  }

  return { nonce: value.nonce, message: value.message, expiresAt: value.expiresAt }
}

/** 우리가 문구를 들고 있는 사유인지. */
function isAvailabilityReason(value: unknown): value is AvailabilityReason {
  return AVAILABILITY_REASONS.includes(value as AvailabilityReason)
}

/**
 * 중복 확인 응답을 읽는다 (S15P21A503-884).
 *
 * 🔴 **모르는 `reason` 에 던지지 않고 `null` 로 떨어뜨린다.** 다른 파서(`parsePredictionEvent`
 * 의 `isStatus`)는 모르는 값에 `TypeError` 를 던지는데, 여기서 같은 방식을 쓰면 BE 가 사유를
 * 하나 더 늘리는 날 **중복 확인이 통째로 오류 상태**가 된다 — 화면에는 "중복 확인에
 * 실패했어요" 만 뜨고 사용자는 왜 막혔는지 영영 못 본다.
 *
 * `available: false` 라는 사실은 그 자체로 확실하다. 사유를 못 읽었다고 그것까지 버릴 이유가
 * 없다. 화면은 `NAME_UNAVAILABLE_FALLBACK` 으로 "쓸 수 없다" 만 전한다.
 *
 * ⚠️ 키가 아예 없는 배포(`-883` 이전)도 같은 경로로 들어온다 — `undefined` 역시 `null` 이다.
 */
export function parseAvailability(value: unknown): AvailabilityResult {
  if (!isRecord(value) || typeof value.available !== 'boolean') {
    throw new TypeError('중복 확인 응답 형식이 올바르지 않습니다.')
  }
  return {
    available: value.available,
    reason: isAvailabilityReason(value.reason) ? value.reason : null,
  }
}

/* ── HTTP 호출 ── */

export async function checkAvailability(
  field: AvailabilityField,
  value: string,
  signal?: AbortSignal,
): Promise<AvailabilityResult> {
  const search = new URLSearchParams({ field, value })
  const response = await apiRequest<unknown>(`${AUTH}/availability?${search}`, { signal })
  return parseAvailability(response)
}

export async function requestWalletNonce(walletAddress: string): Promise<WalletNonce> {
  const response = await apiRequest<unknown>(`${AUTH}/wallet-nonce`, {
    method: 'POST',
    body: { walletAddress: walletAddress.toLowerCase() },
  })
  return parseWalletNonce(response)
}

export async function signUp(request: SignUpRequest): Promise<AuthUser> {
  const response = await apiRequest<unknown>(`${AUTH}/sign-up`, {
    method: 'POST',
    body: { ...request, walletAddress: request.walletAddress.toLowerCase() },
  })
  return parseAuthUser(response)
}

export async function logIn(request: LogInRequest): Promise<LogInResult> {
  // 여기의 401 은 INVALID_CREDENTIALS 로 오고, AuthProvider 가 그 코드를 보고 세션을
  // 건드리지 않는다 (S15P21A503-517). 호출부에서 따로 막을 것이 없다.
  const response = await apiRequest<unknown>(`${AUTH}/log-in`, { method: 'POST', body: request })
  return parseLogInResult(response)
}

export async function logOut(): Promise<void> {
  await apiRequest<unknown>(`${AUTH}/log-out`, { method: 'POST' })
}

/**
 * 비로그인은 오류가 아니라 정상 상태다. 401 은 null 로 바꿔 돌려준다.
 * 목록·상세는 비로그인에서도 열려야 하므로 여기서 전역 리다이렉트를 하지 않는다.
 */
export async function getSession(signal?: AbortSignal): Promise<AuthUser | null> {
  try {
    const response = await apiRequest<unknown>(`${AUTH}/session`, { signal })
    return parseAuthUser(response)
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 401) return null
    throw cause
  }
}

export async function getMyProfile(userId: string, signal?: AbortSignal): Promise<MyProfile> {
  const response = await apiRequest<unknown>(usersBase(userId), { signal })
  return parseMyProfile(response)
}

/**
 * 내 정보 수정 (S15P21A503-730).
 *
 * 🔴 **응답을 그대로 화면에 쓴다.** 서버가 조회와 같은 아홉 필드를 돌려주므로 수정 뒤 다시
 * 조회하지 않는다 — 요청을 하나 아끼는 것보다, 두 번 읽는 사이에 값이 갈라지는 창을 없애는
 * 것이 이유다.
 *
 * `request` 에 없는 키는 보내지 않는다. **부르는 쪽이 바꿀 칸 하나만 담아 넘긴다** —
 * 빈 문자열을 담으면 서버가 400 을 낸다.
 */
export async function updateMyProfile(
  userId: string,
  request: UpdateMyProfileRequest,
): Promise<MyProfile> {
  const response = await apiRequest<unknown>(usersBase(userId), {
    method: 'PATCH',
    body: request,
  })
  return parseMyProfile(response)
}

/**
 * 프로필 사진을 설정하거나 해제한다 (S15P21A503-830).
 *
 * 🔴 **CID 를 보낸다. URL 이 아니다.** 게이트웨이 주소를 저장에 섞지 않는다
 * (`docs/pinata_integration.md` §6).
 *
 * `imageCid: null` 이 해제다. `undefined` 로 빼지 않는 것은 **"안 바꿈" 과 "지움" 이
 * 갈려야** 하기 때문이다 — 이 함수는 항상 둘 중 하나를 뜻한다.
 *
 * 응답으로 프로필을 그대로 쓴다. 수정 뒤 다시 조회하지 않는 것은 `updateMyProfile` 과 같은
 * 이유다 — 두 번 읽는 사이에 값이 갈라지는 창을 없앤다.
 *
 * `AbortSignal` 을 받지 않는다 — 쓰기다 (코드 규칙 9).
 *
 * 🔴 **`updateMyProfile` 과 같은 경로를 쓴다** (S15P21A503-832). BE 가 전용
 * 엔드포인트(`/profile-image`) 대신 내 정보 수정에 칸 하나로 받기로 했다 — 부분 수정
 * 계약(`undefined` 는 안 바꿈, `null` 은 해제)이 이미 거기 서 있어서다.
 * **그래도 함수를 합치지 않는다.** 부르는 쪽(`useAutoProfileImage`)의 관심사가
 * *"카드를 프로필로 쓴다"* 하나여서, 연락처 수정과 같은 문을 쓰면 실수로 다른 칸을
 * 함께 보낼 여지가 생긴다.
 *
 * ⚠️ 그 사용자가 발행한 카드의 CID 가 아니면 **422**(`PROFILE_IMAGE_NOT_OWNED`)다.
 * 발행 뒤 환불로 되돌려진 경우도 여기 온다.
 */
export async function setProfileImage(
  userId: string,
  imageCid: string | null,
): Promise<MyProfile> {
  const response = await apiRequest<unknown>(usersBase(userId), {
    method: 'PATCH',
    body: { profileImageCid: imageCid },
  })
  return parseMyProfile(response)
}

/**
 * 잔액만 조회한다 (S15P21A503-434).
 *
 * 본인 조회와 나눠 부르는 것이 낭비처럼 보이지만 반대다 — 잔액은 자주 읽고 개인정보는 자주
 * 읽을 이유가 없다. 서버가 자원을 나눈 이유가 그것이다.
 */
export async function getMyBalance(userId: string, signal?: AbortSignal): Promise<MyBalance> {
  const response = await apiRequest<unknown>(`${usersBase(userId)}/balance`, { signal })
  return parseMyBalance(response)
}
