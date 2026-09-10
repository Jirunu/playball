// 도메인을 모르는 HTTP 레이어. betting-event 같은 문자열이 여기 등장하면 잘못된 것.

import { getAccessToken } from '@/app/api/authToken'
import { notifyUnauthorized } from '@/app/api/unauthorizedSignal'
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
  // 다시 눌러도 같은 결과가 나오는 상황이라 "다시 시도" 를 권하지 않는다.
  // 중복 가입 같은 것은 여기가 아니라 전용 코드(USER_LOGIN_ID_DUPLICATED 등)로 온다.
  CONFLICT: '현재 상태에서는 처리할 수 없는 요청입니다.',
  UNPROCESSABLE_ENTITY: '요청 내용을 처리할 수 없습니다.',
  TOO_MANY_REQUESTS: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  INTERNAL_ERROR: FALLBACK_MESSAGE,

  // 베팅 접수 전용 코드(S15P21A503-185). 서버가 문구를 실어 주면 그것이 쓰이고,
  // 이 줄들은 문구가 없을 때와 목업을 위한 폴백이다.
  //
  // BET_NONCE_DUPLICATED 만 다시 시도가 의미 있다 — 서명 재료 발급부터 다시 받으면 풀린다.
  // 나머지 넷은 같은 요청을 반복해도 결과가 같아 '다시 시도' 를 권하지 않는다.
  BET_EVENT_CLOSED: '베팅이 마감된 경기입니다.',
  BET_ALREADY_PLACED: '이미 참여한 경기입니다. 한 경기에 한 번만 걸 수 있습니다.',
  BET_NONCE_DUPLICATED: '서명이 이미 사용되었습니다. 다시 시도해 주세요.',
  BET_AMOUNT_OUT_OF_RANGE: '베팅 금액이 허용 범위를 벗어났습니다.',
  BET_INSUFFICIENT_BALANCE: '포인트가 부족합니다.',

  // 인출 전용 코드(S15P21A503-199). 베팅 코드를 재사용하지 않는 이유는 화면 문구다 —
  // 인출하다 막힌 사용자에게 베팅 안내가 나가면 안 된다(백엔드도 같은 이유로 나눴다).
  //
  // CHAIN_SEND_FAILED(502)는 여기 두지 않는다. 그 실패는 **차감 여부를 알 수 없어서**
  // 문구 하나로 덮을 수 없고, 인출 화면이 별도 분기로 안내한다.
  WITHDRAW_INSUFFICIENT_BALANCE: '인출 가능한 포인트가 부족합니다.',
  WITHDRAW_AMOUNT_INVALID: '인출 금액이 허용 범위를 벗어났습니다.',
  WITHDRAW_CHAIN_REJECTED: '체인이 인출 요청을 거절했습니다. 포인트는 차감되지 않았습니다.',

  // 수령 전용 코드(S15P21A503-196). 넷 중 CLAIM_CHAIN_REJECTED 만 다시 시도가 의미 있다 —
  // 되돌아간 트랜잭션이라 잃은 것이 없고, 정산 로그와 프로젝션의 짧은 시차였을 수 있다.
  // 나머지 셋은 상태가 바뀌기 전에는 몇 번을 눌러도 같은 답이 온다.
  CLAIM_NOT_SETTLED: '아직 결과가 확정되지 않았습니다.',
  CLAIM_NOTHING_TO_CLAIM: '이 경기에서 받을 금액이 없습니다.',
  CLAIM_ALREADY_CLAIMED: '이미 수령한 건입니다.',
  CLAIM_CHAIN_REJECTED: '체인이 수령 요청을 되돌렸습니다. 잔액은 그대로입니다.',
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
  /**
   * 이 요청의 401 을 세션 만료로 알리지 않는다 (S15P21A503-505).
   *
   * **자격증명을 검사하는 요청이 그렇다** — 로그인은 비밀번호가 틀려도 401 이 온다. 그것을
   * 세션 만료로 다루면 이미 로그인해 둔 사용자가 **로그인 한 번 실패했다고 로그아웃된다.**
   *
   * 어떤 요청이 그런지는 부르는 쪽이 안다. 이 계층이 경로를 보고 판단하면 도메인을 알게 된다.
   */
  skipUnauthorizedSignal?: boolean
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
  const { method = 'GET', body, signal, skipUnauthorizedSignal = false } = options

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

  // 갱신 후 재시도는 하지 않는다. 리프레시 토큰을 두지 않기로 확정되어, TOKEN_EXPIRED 도
  // UNAUTHORIZED 와 같이 로그인 화면으로 보낸다 (S15P21A503-128).
  //
  // 여기서는 **사실만 알린다.** 로그아웃으로 해석하고 상태를 바꾸는 것은 AuthProvider 다 —
  // 이 계층은 인증을 몰라야 한다. 봉투가 있든(아래 첫 throw) 없든(둘째 throw) 401 의 뜻은
  // 같으므로 두 갈래 앞에서 한 번만 부른다 (S15P21A503-505).
  if (response.status === 401 && !skipUnauthorizedSignal) notifyUnauthorized()

  if (payload && payload.success === false) {
    throw new ApiError(payload.error.code, response.status, payload.error.message, {
      details: payload.error.details,
      requestId: payload.error.requestId,
    })
  }
  if (!response.ok || !payload) {
    throw new ApiError('UNEXPECTED_RESPONSE', response.status)
  }

  // 페이지 정보는 봉투가 아니라 data 안에 들어온다. 여기서 버려지는 것이 없다.
  return payload.data
}
