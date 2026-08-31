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
  TOKEN_EXPIRED: '로그인이 만료되었습니다. 다시 시도해 주세요.',
  FORBIDDEN: '권한이 없습니다.',
  WALLET_NOT_BOUND: '지갑 연결이 필요합니다.',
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
  /** 재화 변동 POST(충전·베팅·claim·인출·응모)에 필수. 호출자가 UUID 를 만들어 넘긴다. */
  idempotencyKey?: string
}

function buildHeaders(body: unknown, idempotencyKey?: string): Record<string, string> | undefined {
  const headers: Record<string, string> = {}

  if (body !== undefined) headers['Content-Type'] = 'application/json'

  // 토큰이 없으면 헤더를 아예 붙이지 않는다. 비로그인 조회(목록·상세)가 그대로 통과해야 한다.
  const token = getAccessToken()
  if (token !== null) headers.Authorization = `Bearer ${token}`

  if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey

  return Object.keys(headers).length === 0 ? undefined : headers
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal, idempotencyKey } = options

  let response: Response
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      signal,
      // 리프레시 토큰을 httpOnly 쿠키로 둘 가능성이 남아 있어 유지한다.
      // 액세스 토큰 자체는 Authorization 헤더로 보낸다.
      credentials: 'include',
      headers: buildHeaders(body, idempotencyKey),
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
    // TODO(S15P21A503-114): TOKEN_EXPIRED 는 갱신 후 1회 재시도한다.
    // 갱신 엔드포인트가 확정되면 여기서 흡수한다. 그전까지는 코드만 구분해 던진다.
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
