// API 응답 타입과 화면 타입을 분리한다. 매핑은 api/ 레이어에서만 한다.

/* ── API 공통 (팀 API 컨벤션 기준) ── */

/** 전 트랙이 공유하는 공통 코드. */
export type CommonErrorCode =
  | 'INVALID_REQUEST'
  | 'VALIDATION_FAILED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR'

/**
 * 인증 전용 코드. UNAUTHORIZED·FORBIDDEN 은 공통과 겹치므로 여기 두지 않는다.
 * 401 이 둘로 갈리는 게 핵심이다 — TOKEN_EXPIRED 는 갱신 후 재시도,
 * UNAUTHORIZED 는 로그인 화면으로 보낸다.
 */
export type AuthErrorCode = 'TOKEN_EXPIRED' | 'WALLET_NOT_BOUND'

/** 서버가 주는 게 아니라 클라이언트가 만들어 내는 코드. */
export type ClientErrorCode = 'NETWORK_ERROR' | 'UNEXPECTED_RESPONSE'

export type ApiErrorCode = CommonErrorCode | AuthErrorCode | ClientErrorCode

/** 목록 응답에만 붙는다. page 는 1부터 시작한다. */
export type PaginationMeta = {
  page: number
  pageSize: number
  total: number
}

export type ApiSuccess<T> = { success: true; data: T; meta?: PaginationMeta }

/**
 * code 를 ApiErrorCode 로 좁히지 않는다. 트랙별 접두사(BET_*, WALLET_* 등)가
 * 계속 늘어나므로, 수신 타입은 열어두고 분기할 때만 좁힌다.
 * requestId 는 컨벤션상 모든 에러 응답에 있지만 백엔드 확정 전까지 optional 로 둔다.
 */
export type ApiFailure = {
  success: false
  error: { code: string; message?: string; details?: unknown; requestId?: string }
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure
