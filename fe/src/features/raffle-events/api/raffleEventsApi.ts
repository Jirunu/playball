import { ApiError, apiRequest } from '@/app/api/client'
import {
  RAFFLE_EVENT_STATUSES,
  type CreateRaffleEntryRequest,
  type ListRafflesQuery,
  type MyRafflePrize,
  type MyRaffleResult,
  type RaffleEntryReceipt,
  type RaffleEvent,
  type RaffleEventStatus,
  type RaffleEventsPage,
  type RafflePrize,
  type RaffleResult,
  type RaffleWinner,
} from '@/features/raffle-events/model/types'

const RAFFLE_EVENTS = '/api/v1/raffle-events'

/**
 * 응답 타입과 도메인 타입을 **짝으로 두지 않았다.**
 *
 * `features/mileage` 는 `MileageGrantResponse` / `MileageGrant` 를 나란히 두는데, 거기는
 * 앞으로 파생이 붙을 자리가 보이는 응답이었다. 응모는 일곱 모양이 전부 도메인과 1:1 이라
 * 짝을 두면 매퍼가 전부 항등함수가 되고 파일만 두 배가 된다. 같은 성격(공개 목록·상세 +
 * `@app/shared` 상태)인 `publicBettingEventsApi.ts` 를 따라 `unknown` 을 곧바로 좁힌다.
 *
 * 코드 규칙 3 이 요구하는 것("매핑은 `api/` 레이어에서만")은 그대로 지킨다 — 화면은
 * 서버 응답 모양을 모른다.
 *
 * 파서를 전부 `export` 하는 이유는 **목업 어댑터가 같은 파서를 거쳐야 하기 때문**이다.
 * 우회하면 연동 시점에 검증 안 된 채로 붙는다.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isStatus(value: unknown): value is RaffleEventStatus {
  return typeof value === 'string' && RAFFLE_EVENT_STATUSES.some((status) => status === value)
}

/** 정수 또는 `null`. `myEntries` 처럼 "모름" 이 값인 칸에 쓴다. */
function isNullableNumber(value: unknown): value is number | null {
  return typeof value === 'number' || value === null
}

/** 문자열 또는 `null`. */
function isNullableString(value: unknown): value is string | null {
  return typeof value === 'string' || value === null
}

/**
 * 주소창에서 바로 들어오는 값이라 형식부터 본다.
 *
 * `/raffles/abc` 로 서버를 부르면 어차피 400 인데, 왕복 한 번을 버리고 화면은 같은 오류를
 * 그린다. 백엔드도 앞자리 0 없는 양의 정수만 받는다(`raffle-event-id.param.dto.ts`).
 */
export function validateRaffleEventId(id: string): void {
  if (!/^[1-9]\d*$/.test(id)) {
    throw new ApiError('VALIDATION_FAILED', 400, '응모 이벤트 주소가 올바르지 않습니다.')
  }
}

export function parseRafflePrize(value: unknown): RafflePrize {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.rank !== 'number' ||
    typeof value.name !== 'string' ||
    typeof value.quantity !== 'number' ||
    !isNullableString(value.description) ||
    !isNullableString(value.imageUrl)
  ) {
    throw new TypeError('응모 상품 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    rank: value.rank,
    name: value.name,
    quantity: value.quantity,
    description: value.description,
    imageUrl: value.imageUrl,
  }
}

/**
 * 이벤트 한 건. **목록과 상세가 이 파서를 공유한다** — 갈라지면 한쪽만 검증이 빠진다.
 *
 * `myEntries` 는 `null` 을 통과시키되 `undefined` 는 막는다. 비로그인은 서버가 명시적으로
 * `null` 을 실어 주므로, 칸이 아예 없으면 계약이 어긋난 것이다.
 */
export function parseRaffleEvent(value: unknown): RaffleEvent {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    !isStatus(value.status) ||
    typeof value.opensAt !== 'string' ||
    typeof value.closesAt !== 'string' ||
    typeof value.entryPrice !== 'string' ||
    typeof value.totalEntries !== 'number' ||
    !isNullableNumber(value.myEntries) ||
    typeof value.createdAt !== 'string'
  ) {
    throw new TypeError('응모 이벤트 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    title: value.title,
    status: value.status,
    opensAt: value.opensAt,
    closesAt: value.closesAt,
    entryPrice: value.entryPrice,
    prize: parseRafflePrize(value.prize),
    totalEntries: value.totalEntries,
    myEntries: value.myEntries,
    createdAt: value.createdAt,
  }
}

export function parseRaffleEventsPage(value: unknown): RaffleEventsPage {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new TypeError('응모 이벤트 목록 응답 형식이 올바르지 않습니다.')
  }

  const items = value.items.map(parseRaffleEvent)

  if (
    typeof value.page !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.totalElements !== 'number' ||
    typeof value.totalPages !== 'number' ||
    !isNullableString(value.myMileageBalance)
  ) {
    throw new TypeError('응모 이벤트 목록 응답 형식이 올바르지 않습니다.')
  }

  return {
    items,
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
    myMileageBalance: value.myMileageBalance,
  }
}

export function parseRaffleEntryReceipt(value: unknown): RaffleEntryReceipt {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.raffleEventId !== 'string' ||
    typeof value.quantity !== 'number' ||
    typeof value.spentMileage !== 'string' ||
    // 목록과 달리 null 을 받지 않는다. 투입은 인증 필수라 잔액이 반드시 있다.
    typeof value.myMileageBalance !== 'string' ||
    typeof value.myEntries !== 'number' ||
    typeof value.createdAt !== 'string'
  ) {
    throw new TypeError('응모 투입 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    raffleEventId: value.raffleEventId,
    quantity: value.quantity,
    spentMileage: value.spentMileage,
    myMileageBalance: value.myMileageBalance,
    myEntries: value.myEntries,
    createdAt: value.createdAt,
  }
}

function parseRaffleWinner(value: unknown): RaffleWinner {
  if (!isRecord(value) || typeof value.rank !== 'number' || typeof value.nickname !== 'string') {
    throw new TypeError('당첨자 응답 형식이 올바르지 않습니다.')
  }
  return { rank: value.rank, nickname: value.nickname }
}

function parseMyRafflePrize(value: unknown): MyRafflePrize | null {
  if (value === null) return null
  if (!isRecord(value) || typeof value.rank !== 'number' || typeof value.name !== 'string') {
    throw new TypeError('당첨 상품 응답 형식이 올바르지 않습니다.')
  }
  return { rank: value.rank, name: value.name }
}

function parseMyRaffleResult(value: unknown): MyRaffleResult | null {
  if (value === null) return null

  if (
    !isRecord(value) ||
    typeof value.isEntered !== 'boolean' ||
    typeof value.myEntries !== 'number' ||
    typeof value.isWinner !== 'boolean'
  ) {
    throw new TypeError('내 응모 결과 응답 형식이 올바르지 않습니다.')
  }

  return {
    isEntered: value.isEntered,
    myEntries: value.myEntries,
    isWinner: value.isWinner,
    prize: parseMyRafflePrize(value.prize),
  }
}

/**
 * 추첨 결과.
 *
 * `status` 를 `'DRAWN'` 하나로 좁혀 검증한다 — 추첨 전이면 응답이 아니라 409 가 온다.
 * 다른 값이 왔다면 서버가 안 보내야 할 것을 보낸 것이므로 조용히 넘기지 않는다.
 */
export function parseRaffleResult(value: unknown): RaffleResult {
  if (!isRecord(value) || !Array.isArray(value.winners)) {
    throw new TypeError('추첨 결과 응답 형식이 올바르지 않습니다.')
  }

  const winners = value.winners.map(parseRaffleWinner)

  if (
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    value.status !== 'DRAWN' ||
    typeof value.opensAt !== 'string' ||
    typeof value.closesAt !== 'string' ||
    typeof value.drawnAt !== 'string' ||
    typeof value.randomValue !== 'string' ||
    typeof value.formula !== 'string' ||
    typeof value.totalEntries !== 'number' ||
    typeof value.totalWinners !== 'number'
  ) {
    throw new TypeError('추첨 결과 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    title: value.title,
    status: 'DRAWN',
    opensAt: value.opensAt,
    closesAt: value.closesAt,
    drawnAt: value.drawnAt,
    randomValue: value.randomValue,
    formula: value.formula,
    prize: parseRafflePrize(value.prize),
    totalEntries: value.totalEntries,
    totalWinners: value.totalWinners,
    winners,
    myResult: parseMyRaffleResult(value.myResult),
  }
}

/* ── 호출 ── */

/**
 * 목록. 조회라서 `AbortSignal` 을 받는다 (코드 규칙 9). 로그인 없이도 200 이다.
 *
 * `anonymousFallback` 은 BE 의 `@OptionalAuth()` 와 **한 쌍**이다 (S15P21A503-561). 그
 * 데코레이터는 토큰이 없을 때만 익명으로 통과시켜서, 만료 토큰이 실리면 401 을 준다 —
 * 공개 화면인데도 목록이 오류로 막힌다. 켜 두면 401 뒤에 토큰 없이 한 번 더 물어 비로그인
 * 화면을 그린다.
 *
 * 서버에서 그 데코레이터는 `raffle-events.controller.ts` 에 **클래스 단위**로 한 번 걸려
 * 있고, 그 컨트롤러가 가진 것이 아래 GET 세 개다. 그래서 켜는 곳도 딱 그 셋이다. 조건과 위험은 `client.ts`
 * 의 옵션 주석에 적어 두었다 — 특히 **GET 제한을 풀면 쓰기가 익명으로 재전송된다.**
 */
export async function getRaffleEvents(
  query: ListRafflesQuery,
  signal?: AbortSignal,
): Promise<RaffleEventsPage> {
  const search = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  // 생략하면 전 상태를 받는다. 빈 문자열을 보내면 400 이라 붙이지 않는다.
  if (query.status !== undefined) search.set('status', query.status)

  const response = await apiRequest<unknown>(`${RAFFLE_EVENTS}?${search}`, {
    signal,
    anonymousFallback: true,
  })
  return parseRaffleEventsPage(response)
}

/** 상세. 목록 항목과 같은 모양이 온다. 같은 `@OptionalAuth()` 경로라 익명 폴백을 켠다. */
export async function getRaffleEvent(id: string, signal?: AbortSignal): Promise<RaffleEvent> {
  validateRaffleEventId(id)

  const response = await apiRequest<unknown>(`${RAFFLE_EVENTS}/${encodeURIComponent(id)}`, {
    signal,
    anonymousFallback: true,
  })
  return parseRaffleEvent(response)
}

/** 추첨 결과. 추첨 전 이벤트를 부르면 서버가 409 를 준다. 여기도 `@OptionalAuth()` 경로다. */
export async function getRaffleEventResult(
  id: string,
  signal?: AbortSignal,
): Promise<RaffleResult> {
  validateRaffleEventId(id)

  const response = await apiRequest<unknown>(`${RAFFLE_EVENTS}/${encodeURIComponent(id)}/result`, {
    signal,
    anonymousFallback: true,
  })
  return parseRaffleResult(response)
}

/**
 * 투입. **`AbortSignal` 을 받지 않는다** (코드 규칙 9).
 *
 * 끊어도 서버의 차감이 취소되지 않는다. 그러면 마일리지는 빠져나갔는데 사용자에게는
 * 아무 일도 없었던 것처럼 보인다.
 *
 * 익명 폴백도 켜지 않는다. 쓰기라서 다시 보내면 투입이 한 번 더 실행될 수 있고, BE 에서도
 * 인증 필수 경로다(`raffle-entries.controller.ts`) — 익명으로 물어야 401 이다.
 */
export async function createRaffleEntry(
  request: CreateRaffleEntryRequest,
): Promise<RaffleEntryReceipt> {
  validateRaffleEventId(request.raffleEventId)

  const response = await apiRequest<unknown>(
    `${RAFFLE_EVENTS}/${encodeURIComponent(request.raffleEventId)}/entries`,
    { method: 'POST', body: { requestId: request.requestId, quantity: request.quantity } },
  )
  return parseRaffleEntryReceipt(response)
}
