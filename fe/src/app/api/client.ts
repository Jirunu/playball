// 도메인을 모르는 HTTP 레이어. betting-event 같은 문자열이 여기 등장하면 잘못된 것.

import { getAccessToken } from '@/app/api/authToken'
import { notifyUnauthorized } from '@/app/api/unauthorizedSignal'
import type { ApiResponse } from '@/app/types'

/**
 * 백엔드 오리진. 비어 있으면 같은 오리진이다.
 *
 * `<img src>` 처럼 `apiRequest` 를 타지 않는 자리도 같은 베이스를 써야 한다
 * (S15P21A503-854). 그래서 내보내는데, **여기까지가 이 파일이 아는 전부다** — 도메인 경로를
 * 이 파일에 적지 않는다는 규칙은 그대로다.
 */
export const apiBaseUrl: string = import.meta.env.VITE_API_BASE_URL ?? ''

const BASE_URL: string = apiBaseUrl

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
  //
  // 🔴 베팅의 BET_NONCE_DUPLICATED 와 문장이 갈린다. 일부러다 (S15P21A503-526).
  // 거기는 "다시 시도해 주세요" 지만 인출은 **다시 시도하면 안 된다** — 이 409 는 그 논스를
  // 쓴 접수가 이미 성립했다는 뜻이라, 재시도가 새 논스로 두 번째 인출을 만든다.
  // 베팅은 다시 걸어도 손해가 없고 인출은 돈이 두 번 나간다.
  WITHDRAW_NONCE_DUPLICATED: '이미 접수된 인출입니다.',

  // 수령 전용 코드(S15P21A503-196). 넷 중 CLAIM_CHAIN_REJECTED 만 다시 시도가 의미 있다 —
  // 되돌아간 트랜잭션이라 잃은 것이 없고, 정산 로그와 프로젝션의 짧은 시차였을 수 있다.
  // 나머지 셋은 상태가 바뀌기 전에는 몇 번을 눌러도 같은 답이 온다.
  CLAIM_NOT_SETTLED: '아직 결과가 확정되지 않았습니다.',
  CLAIM_NOTHING_TO_CLAIM: '이 경기에서 받을 금액이 없습니다.',
  CLAIM_ALREADY_CLAIMED: '이미 수령한 건입니다.',
  CLAIM_CHAIN_REJECTED: '체인이 수령 요청을 되돌렸습니다. 잔액은 그대로입니다.',

  // NFT 발행 전용 코드(S15P21A503-817). 다시 눌러도 같은 결과라 '다시 시도' 를 권하지
  // 않는다 — 프로필에서 응원 구단을 고르기 전에는 계속 422 다. 고칠 자리로 보내는 일은
  // 화면이 한다(업로드 화면의 링크). 사전은 무엇이 잘못됐는지까지만 말한다.
  NFT_MINT_TEAM_REQUIRED: '응원 구단을 먼저 선택해 주세요.',
  //
  // 아래 둘은 생성 파이프라인 쪽 거절이다 (S15P21A503-759). **위와 달리 시간이 해결한다** —
  // 사용자가 고칠 것이 없어 화면이 보낼 곳도 없다.
  //
  // 🔴 "다시 시도" 가 아니라 **"사진을 다시"** 다. 원본을 서버에 저장하지 않아
  // (ADR-0014 §결정 2026-09-21 정정) 서버가 알아서 재시도할 수 없다.
  NFT_GENERATION_UNAVAILABLE: '지금은 카드를 만들 수 없습니다. 잠시 뒤 사진을 다시 올려 주세요.',
  // GPU 가 상한(10건)만큼 물고 있다. 고른 사진이 폼에 그대로 있으므로 잠시 뒤 같은 버튼을
  // 다시 누르면 된다 — 위 문구와 갈라 둔 이유다.
  NFT_GENERATION_BUSY: '사용량이 많아 지금은 카드를 만들 수 없어요. 잠시 후 다시 시도해 주세요.',

  /*
    사진 업로드 거절 네 가지(S15P21A503-827).

    🔴 **문구를 BE 가 던지는 문장에 맞춰 놓았다.** 서버는 이 넷에 대해 문구를 **실어서**
    보내고(`be/src/modules/nft/nft-image-upload.ts` · `nft-mints.service.ts`) 그것이
    사전보다 우선한다. 두 문장이 다르면 목업으로 본 화면과 배포본 화면이 달라져, 목업이
    버그를 가리게 된다 (S15P21A503-659 의 교훈).

    그래도 사전에 둔다 — 목업이 코드만 던지고, 서버가 문구를 빼는 날에도 폴백으로
    떨어지지 않는다. 베팅·수령·인출 블록과 같은 성격이다.

    `NFT_IMAGE_TOO_LARGE` 만 BE 문구(`사진은 5MB 이하만…`)에서 **숫자를 뺐다.** 상한은
    `features/nft-cards` 의 `PHOTO_MAX_BYTES` 가 정본이고 이 계층은 그것을 몰라야 한다 —
    숫자를 여기 적으면 상한이 바뀔 때 조용히 거짓말을 한다.

    409 두 개는 다시 눌러도 같은 결과라 '다시 시도' 를 권하지 않는다.
  */
  NFT_IMAGE_UNSUPPORTED_TYPE: 'PNG 또는 JPEG 사진만 올릴 수 있습니다.',
  NFT_IMAGE_TOO_LARGE: '올린 사진이 너무 큽니다.',
  NFT_ALREADY_MINTED: '이미 카드를 발행했습니다.',
  NFT_MINT_IN_PROGRESS: '이미 진행 중인 발행이 있습니다.',

  /*
    🔴 **서버가 주는 코드가 아니다.** 아래 `apiRequest` 가 봉투 없는 413 을 보고 만든다
    (S15P21A503-827). `NETWORK_ERROR`·`UNEXPECTED_RESPONSE` 와 같은 부류다.

    문구에 *"사진"* 도 용량 숫자도 없다. 무엇을 보냈는지는 이 계층이 모른다 — 그것을 아는
    화면이 코드를 보고 자기 문구로 덮는다.
  */
  PAYLOAD_TOO_LARGE: '보낸 내용이 너무 커서 서버가 받지 못했습니다.',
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
   * 401 을 받으면 Authorization 을 빼고 **한 번만** 다시 보낸다. 기본값은 꺼짐이다.
   *
   * **BE 의 `@OptionalAuth()` 와 한 쌍이다.** 그 데코레이터는 토큰이 *없을 때만* 익명으로
   * 통과시키고, 만료된 토큰이 실려 오면 401 을 준다(`jwt-auth.guard.ts`). 의도된 설계다 —
   * 만료된 세션을 익명으로 떨어뜨리면 개인 칸만 빈 화면이 "내 기록이 사라졌다" 로 읽힌다.
   * 대신 그 경로들은 공개 화면이라, 만료 토큰을 든 사용자에게는 **비로그인이었으면 잘
   * 보였을 목록이 오류로 막힌다.** 토큰을 떼고 한 번 더 물어 그 상태로 되돌리는 것이 이
   * 옵션이다. 서버에서 `@OptionalAuth()` 가 붙은 경로가 늘면 여기도 같이 켜 주면 된다.
   *
   * **켤지 말지는 부르는 쪽만 안다.** "이 조회는 비로그인으로도 볼 수 있다" 는 도메인
   * 지식이고, client.ts 는 도메인을 몰라야 한다(fe/AGENTS.md). 여기서 판단하려면 경로
   * 목록을 들고 있어야 한다. 옵션은 호출부가 준 **사실**이지 이 계층의 판정이 아니다.
   *
   * 켜지 않은 경로의 동작은 한 글자도 바뀌지 않는다 — 인증이 필수인 화면에 헛요청이 한 번
   * 더 나가지 않는다.
   */
  anonymousFallback?: boolean
}

// 멱등 키 헤더는 두지 않는다. 백엔드가 DB UNIQUE 제약과 EIP-712 논스로 같은 문제를
// 막기로 해서 헤더가 중복 방어가 된다. 응모 투입만 예외이며, 그것도 헤더가 아니라
// 요청 바디의 requestId 로 보낸다.
//
// `withAuth` 가 false 면 토큰이 있어도 붙이지 않는다 — 익명 재시도가 쓴다. 재시도 시점에
// `getAccessToken()` 이 이미 null 일 것에 **기대지 않으려고** 인자로 받는다. 그 전제는 401
// 신호를 받은 AuthProvider 가 마운트돼 있어야만 참이고, 깨지면 만료 토큰을 그대로 다시
// 실어 보내 아무것도 달라지지 않은 채 401 만 두 번 난다.
function buildHeaders(body: unknown, withAuth: boolean): Record<string, string> | undefined {
  const headers: Record<string, string> = {}

  // 🔴 **FormData 에는 Content-Type 을 붙이지 않는다** (S15P21A503-766). 멀티파트는
  // `boundary` 파라미터로 본문 조각을 가르는데 그 값은 브라우저가 만든다. 우리가
  // `multipart/form-data` 만 적어 넣으면 boundary 가 빠져 **서버가 본문을 파싱하지 못한다**.
  // 헤더를 빼면 fetch 가 boundary 를 포함한 올바른 값을 채운다.
  //
  // `FormData` 는 브라우저 표준 타입이지 도메인 지식이 아니다 — 이 계층이 도메인을
  // 모른다는 성질은 그대로다.
  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
  }

  // 토큰이 없으면 헤더를 아예 붙이지 않는다. 비로그인 조회(목록·상세)가 그대로 통과해야 한다.
  const token = withAuth ? getAccessToken() : null
  if (token !== null) headers.Authorization = `Bearer ${token}`

  return Object.keys(headers).length === 0 ? undefined : headers
}

/** 왕복 한 번. 재시도가 같은 경로를 두 번 타므로 응답과 봉투를 같이 돌려준다. */
async function sendRequest<T>(
  path: string,
  method: NonNullable<RequestOptions['method']>,
  body: unknown,
  signal: AbortSignal | undefined,
  withAuth: boolean,
): Promise<{ response: Response; payload: ApiResponse<T> | null }> {
  let response: Response
  try {
    // 쿠키를 쓰지 않는다. 리프레시 토큰을 두지 않기로 확정되어 httpOnly 쿠키가
    // 필요 없어졌고, 액세스 토큰은 Authorization 헤더로만 보낸다.
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      signal,
      headers: buildHeaders(body, withAuth),
      // FormData 는 그대로 넘긴다. JSON.stringify 를 태우면 "[object FormData]" 라는
      // 문자열이 올라가고, 서버는 파일이 없는 요청으로 본다.
      body:
        body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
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

  return { response, payload }
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal, anonymousFallback = false } = options

  // **보내기 전에** 기록한다. 401 신호를 받은 AuthProvider 가 그 자리에서 토큰을 지우므로
  // 나중에 읽으면 늘 null 이고, 그러면 아래 조건이 무의미해진다.
  const sentWithToken = getAccessToken() !== null

  let attempt = await sendRequest<T>(path, method, body, signal, true)

  // 갱신 후 재시도는 하지 않는다. 리프레시 토큰을 두지 않기로 확정되어, TOKEN_EXPIRED 도
  // UNAUTHORIZED 와 같이 로그인 화면으로 보낸다 (S15P21A503-128).
  //
  // 여기서는 **사실과 코드를 넘기기만 한다.** 어떤 코드가 세션 만료인지 판정하는 것은
  // AuthProvider 다 — 이 계층은 인증을 몰라야 한다 (S15P21A503-517).
  //
  // 봉투를 못 만든 401 은 코드가 없다. 그것도 그대로 넘긴다. 두 throw 갈래 앞에서 한 번만
  // 부르므로 봉투 유무와 상관없이 신호는 정확히 한 번이다.
  if (attempt.response.status === 401) {
    notifyUnauthorized(attempt.payload?.success === false ? attempt.payload.error.code : undefined)

    // 익명 재시도 (S15P21A503-561). 네 조건이 **모두** 맞을 때만 한 번 더 보낸다.
    //
    // 🔴 **`method === 'GET'` 을 풀지 말 것.** 풀면 쓰기 요청을 익명으로 재전송하게 된다 —
    //    응모 투입 같은 것이 사용자가 의도하지 않은 채 한 번 더 실행될 수 있다. 옵션을
    //    실수로 POST 에 붙였을 때도 여기서 막히므로 이중 방어이기도 하다.
    // · `sentWithToken`: 애초에 익명으로 보낸 요청의 401 은 다시 보내도 같다. 왕복만 는다.
    // · 재귀하지 않는다: 두 번째 401 은 진짜 거절이라 그대로 아래로 흘려보낸다. 조건상
    //   1 회가 최대이므로 루프가 생길 수 없다.
    // · 보는 것은 **상태 코드 401 뿐**이다. TOKEN_EXPIRED 인지 따지면 이 계층이 인증을
    //   알게 되어 위 규칙(S15P21A503-517)이 깨진다.
    //
    // 재시도가 또 401 이어도 notifyUnauthorized 를 다시 부르지 않는다. 세션은 위에서 이미
    // 내려갔고, 요청 하나에 신호는 한 번이면 충분하다.
    if (anonymousFallback && method === 'GET' && sentWithToken) {
      attempt = await sendRequest<T>(path, method, body, signal, false)
    }
  }

  const { response, payload } = attempt

  /*
    🔴 **204 는 본문이 없는 것이 정상이다** (S15P21A503-769).

    아래 `!payload` 검사에 그대로 걸리면 **성공한 요청이 실패로 던져진다.** 실제로
    댓글 삭제(`DELETE /comments/{id}`)가 그랬다 — 화면은 낙관적으로 지운 줄을 되살렸다가
    1초 뒤 폴링으로 다시 지웠고, 사용자에게는 "삭제가 느리다" 로 보였다. 처리되지 않은
    Promise rejection 도 매번 났다.

    ⚠️ **`!payload` 검사를 없애는 것이 아니다.** 200 인데 본문이 깨진 것은 여전히 실패다.
    204 **만** 먼저 갈라낸다.

    돌려주는 값은 `undefined` 다. 이 경로를 쓰는 곳은 `apiRequest<void>` 라 타입이 맞는다 —
    `T` 가 `void` 가 아닌데 204 를 주는 API 가 생기면 그건 서버 쪽 계약 오류다.
  */
  if (response.status === 204) return undefined as T

  if (payload && payload.success === false) {
    throw new ApiError(payload.error.code, response.status, payload.error.message, {
      details: payload.error.details,
      requestId: payload.error.requestId,
    })
  }
  if (!response.ok || !payload) {
    /*
      🔴 **413 만 따로 이름을 붙인다** (S15P21A503-827).

      상한을 넘긴 업로드는 백엔드에 닿지 못하고 **nginx 가 직접 끊는다**
      (`infra/nginx/pred-block-prod.conf` 의 `client_max_body_size`). 그 응답은 기본
      HTML 이라 봉투도 `code` 도 없고, 여기서 `UNEXPECTED_RESPONSE` 로 뭉개면 상태 줄이
      들고 온 **"본문이 너무 크다" 는 사실이 그 자리에서 사라진다** — 화면은 폴백 문구를
      띄우고 사용자는 무엇을 고쳐야 할지 모른다.

      ⚠️ **상태→코드 표를 만들지 않는다.** 봉투가 없는 4xx 는 이 하나뿐이고, 나머지
      상태에 미리 이름을 붙이면 아무도 던지지 않는 코드에 화면이 분기를 만든다
      (`docs/api_convention.md` §4).

      "무엇이 컸는가" 와 "얼마까지 되는가" 는 말하지 않는다. 그건 도메인이라 호출한
      화면이 붙인다 (`fe/AGENTS.md` — 이 파일은 도메인을 모른다).
    */
    const code = response.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'UNEXPECTED_RESPONSE'
    throw new ApiError(code, response.status)
  }

  // 페이지 정보는 봉투가 아니라 data 안에 들어온다. 여기서 버려지는 것이 없다.
  return payload.data
}
