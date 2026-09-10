import { ApiError, apiRequest } from '@/app/api/client'
import {
  USER_ROLES,
  type AuthUser,
  type AvailabilityField,
  type LogInRequest,
  type LogInResult,
  type MyProfile,
  type SignUpRequest,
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

  if (
    !isRecord(value) ||
    typeof value.address !== 'string' ||
    typeof value.email !== 'string' ||
    typeof value.phone !== 'string' ||
    typeof value.pointBalance !== 'string' ||
    typeof value.mileageBalance !== 'string'
  ) {
    throw new TypeError('내 정보 응답 형식이 올바르지 않습니다.')
  }

  /*
    🔴 **이 응답에 `withdrawableBalance` 는 없다** (S15P21A503-418). BE 는 그 값을
    `GET /users/{userId}/balance` 의 `availableForWithdraw` 로 내주고, 이 경로의
    `pointBalance` 는 가용 **베팅**액이다. 없으면 `pointBalance` 로 채운다.

    필수로 두면 실서버에 붙는 날 **내 정보와 인출 화면이 통째로 죽는다** — 모르는 모양이라고
    파서가 던지기 때문이다.

    ⚠️ 다만 폴백은 **틀린 값을 조용히 넣는다.** 선지급(S15P21A503-356)이 들어와 있어 실제로
    두 값이 갈라지는데, 폴백은 인출 상한을 가용 베팅액으로 올려 잡는다 — 사용자가 인출할 수
    없는 금액을 입력할 수 있고 접수에서 거절당한다. 잔액 주소로 옮기는 것이 실제 해결이다.
  */
  const withdrawable =
    typeof value.withdrawableBalance === 'string' ? value.withdrawableBalance : value.pointBalance

  return {
    ...user,
    address: value.address,
    email: value.email,
    phone: value.phone,
    pointBalance: value.pointBalance,
    withdrawableBalance: withdrawable,
    mileageBalance: value.mileageBalance,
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

export function parseAvailability(value: unknown): boolean {
  if (!isRecord(value) || typeof value.available !== 'boolean') {
    throw new TypeError('중복 확인 응답 형식이 올바르지 않습니다.')
  }
  return value.available
}

/* ── HTTP 호출 ── */

export async function checkAvailability(
  field: AvailabilityField,
  value: string,
  signal?: AbortSignal,
): Promise<boolean> {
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
