// 도메인을 모르는 HTTP 레이어. prediction-event 같은 문자열이 여기 등장하면 잘못된 것.

import { getAccessToken } from '@/app/api/authToken'
import type { ApiResponse } from '@/app/types'

const BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? ''

const FALLBACK_MESSAGE = '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'

// 팀 합의 가이드의 "에러 코드별 UI 대응" 표를 따른다.
const ERROR_MESSAGES: Record<string, string> = {
  INVALID_REQUEST: '입력값을 확인해 주세요.',
  VALIDATION_FAILED: '입력값을 확인해 주세요.',
  UNAUTHORIZED: '로그인이 필요합니다.',
  TOKEN_EXPIRED: '로그인이 만료되었습니다. 다시 로그인해 주세요.',
  FORBIDDEN: '권한이 없습니다.',
  NOT_FOUND: '요청한 정보를 찾을 수 없습니다.',
  INTERNAL_ERROR: FALLBACK_MESSAGE,
}

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  /** 필드 단위 검증 오류 등. VALIDATION_FAILED 에서 인라인 표시에 쓴다. */
  readonly details?: unknown
  /** 온체인 비동기 처리 추적용. 서버가 안 주면 undefined. */
  readonly requestId?: string

  constructor(
    code: string,
    status: number,
    message?: string,
    extra: { details?: unknown; requestId?: string } = {},
  ) {
    super(message ?? ERROR_MESSAGES[code] ?? FALLBACK_MESSAGE)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.details = extra.details
    this.requestId = extra.requestId
  }
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}

// 멱등 키 헤더는 두지 않는다. 백엔드가 DB UNIQUE 제약과 EIP-712 논스로 같은 문제를
// 막기로 해서 헤더가 중복 방어가 된다. 응모 투입만 예외이며, 그것도 헤더가 아니라
// 요청 바디의 requestId 로 보낸다.
function buildHeaders(body: unknown): Record<string, string> | undefined {
  const headers: Record<string, string> = {}

  if (body !== undefined) headers['Content-Type'] = 'application/json'

  // 토큰이 없으면 헤더를 아예 붙이지 않는다. 비로그인 조회(목록·상세)가 그대로 통과해야 한다.
  const token = getAccessToken()
  if (token !== null) headers.Authorization = `Bearer ${token}`

  return Object.keys(headers).length === 0 ? undefined : headers
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal } = options

  let response: Response
  try {
    // 쿠키를 쓰지 않는다. 리프레시 토큰을 두지 않기로 확정되어 httpOnly 쿠키가
    // 필요 없어졌고, 액세스 토큰은 Authorization 헤더로만 보낸다.
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      signal,
      headers: buildHeaders(body),
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause
    throw new ApiError('NETWORK_ERROR', 0, '서버에 연결할 수 없습니다.')
  }

  let payload: ApiResponse<T> | null = null
  try {
    payload = (await response.json()) as ApiResponse<T>
  } catch {
    payload = null
  }

  if (payload && payload.success === false) {
    // 갱신 후 재시도는 하지 않는다. 리프레시 토큰을 두지 않기로 확정되어,
    // TOKEN_EXPIRED 도 UNAUTHORIZED 와 같이 로그인 화면으로 보낸다 (S15P21A503-128).
    throw new ApiError(payload.error.code, response.status, payload.error.message, {
      details: payload.error.details,
      requestId: payload.error.requestId,
    })
  }
  if (!response.ok || !payload) {
    throw new ApiError('UNEXPECTED_RESPONSE', response.status)
  }

  // 목록 응답의 meta(page·pageSize·total)는 여기서 버려진다.
  // 목록 API 가 실제로 붙을 때 meta 를 함께 돌려주는 함수를 따로 만든다.
  return payload.data
}
