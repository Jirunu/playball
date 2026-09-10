import { ApiError, apiRequest } from '@/app/api/client'
import {
  USER_ROLES,
  type AuthUser,
  type AvailabilityField,
  type LogInRequest,
  type LogInResult,
  type MyBalance,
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

  return {
    ...user,
    address: value.address,
    email: value.email,
    phone: value.phone,
    pointBalance: value.pointBalance,
    mileageBalance: value.mileageBalance,
  }
}

/**
 * 잔액 응답 검증.
 *
 * 열 칸 중 **두 칸만 확인한다.** 안 쓰는 칸까지 필수로 두면 서버가 필드를 하나 늘리거나
 * 이름을 바꿀 때 화면이 죽는데, 그중 우리가 실제로 읽는 것은 두 개뿐이다.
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
  // 여기의 401 은 "비밀번호가 틀렸다" 이지 세션 만료가 아니다. 세션 만료로 알리면 이미
  // 로그인해 둔 사용자가 로그인 실패 한 번에 로그아웃된다 (S15P21A503-505).
  const response = await apiRequest<unknown>(`${AUTH}/log-in`, {
    method: 'POST',
    body: request,
    skipUnauthorizedSignal: true,
  })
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
 * 잔액만 조회한다 (S15P21A503-434).
 *
 * 본인 조회와 나눠 부르는 것이 낭비처럼 보이지만 반대다 — 잔액은 자주 읽고 개인정보는 자주
 * 읽을 이유가 없다. 서버가 자원을 나눈 이유가 그것이다.
 */
export async function getMyBalance(userId: string, signal?: AbortSignal): Promise<MyBalance> {
  const response = await apiRequest<unknown>(`${usersBase(userId)}/balance`, { signal })
  return parseMyBalance(response)
}
