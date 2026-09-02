// API 응답 타입과 화면 타입을 분리한다. 매핑은 api/ 레이어에서만 한다.

/* ── API 공통 (팀 API 컨벤션 기준) ── */

/** 전 트랙이 공유하는 공통 코드. */
export type CommonErrorCode =
  | 'INVALID_REQUEST'
  | 'VALIDATION_FAILED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'UNPROCESSABLE_ENTITY'
  | 'TOO_MANY_REQUESTS'
  | 'INTERNAL_ERROR'

/**
 * 인증 전용 코드. UNAUTHORIZED·FORBIDDEN 은 공통과 겹치므로 여기 두지 않는다.
 *
 * 리프레시 토큰을 두지 않기로 확정되어 TOKEN_EXPIRED 도 결국 로그인 화면으로 간다.
 * 그래도 코드를 남겨두는 이유는 "만료됐다"와 "애초에 권한이 없다"를 로그와
 * 안내 문구에서 구분하기 위해서다.
 *
 * WALLET_NOT_BOUND 는 제거했다. users.walletAddress 가 NOT NULL 이라
 * 지갑 없는 계정이 존재할 수 없고, 따라서 이 오류가 발생하지 않는다.
 */
export type AuthErrorCode = 'TOKEN_EXPIRED'

/** 서버가 주는 게 아니라 클라이언트가 만들어 내는 코드. */
export type ClientErrorCode = 'NETWORK_ERROR' | 'UNEXPECTED_RESPONSE'

export type ApiErrorCode = CommonErrorCode | AuthErrorCode | ClientErrorCode

// 페이지 정보를 봉투의 형제로 두지 않는다. 인터셉터가 { success, data } 를 전역으로
// 씌우는 구조라 백엔드가 meta 를 형제로 내려줄 수 없고, 앞으로도 안 내려준다.
// 목록의 page·size·totalElements·totalPages 는 data 안에 들어온다 (S15P21A503-233).
export type ApiSuccess<T> = { success: true; data: T }

/**
 * code 를 ApiErrorCode 로 좁히지 않는다. 트랙별 접두사(BET_*, WALLET_* 등)가
 * 계속 늘어나므로, 수신 타입은 열어두고 분기할 때만 좁힌다.
 * requestId 는 S15P21A503-232 가 붙였다. AllExceptionsFilter 가 오류마다 UUID 를
 * 만들어 서버 로그와 이 응답에 같은 값을 넣는다 -- 사용자가 알려 준 번호로 로그를 찾는다.
 * 성공 응답에는 없다 (인터셉터가 아니라 예외 필터에서 만든다).
 */
export type ApiFailure = {
  success: false
  error: { code: string; message?: string; details?: unknown; requestId: string }
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure
