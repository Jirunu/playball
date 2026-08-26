// 도메인을 모르는 HTTP 레이어. prediction-event 같은 문자열이 여기 등장하면 잘못된 것.

import type { ApiResponse } from '@/app/types'

const BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? ''

const ERROR_MESSAGES: Record<string, string> = {
  INVALID_REQUEST: '입력값을 확인해 주세요.',
  UNAUTHORIZED: '로그인이 필요합니다.',
  FORBIDDEN: '권한이 없습니다.',
}

const FALLBACK_MESSAGE = '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'

export class ApiError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, status: number, message?: string) {
    super(message ?? ERROR_MESSAGES[code] ?? FALLBACK_MESSAGE)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal } = options

  let response: Response
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      signal,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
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
    throw new ApiError(payload.error.code, response.status, payload.error.message)
  }
  if (!response.ok || !payload) {
    throw new ApiError('UNEXPECTED_RESPONSE', response.status)
  }

  return payload.data
}
