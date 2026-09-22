import { apiRequest } from '@/app/api/client'
/*
  경기 파서는 공개 쪽 것을 그대로 쓴다 (S15P21A503-580). 같은 모양을 두 파일에 적으면
  BE 가 칸을 바꾸는 날 한쪽만 고쳐진다 — 목록·상세가 파서를 공유하는 것과 같은 이유다.
*/
import { parseBettingEventGame } from '@/features/betting-events/api/publicBettingEventsApi'
import {
  BETTING_EVENT_STATUSES,
  type CreateBettingEventRequest,
  type CreateBettingEventResponse,
  type BettingEvent,
  type BettingEventForm,
  type BettingEventListQuery,
  type BettingEventPage,
  type BettingEventStatus,
  type StalePendingEvent,
  type SettleBettingEventRequest,
  type SettleBettingEventResponse,
  type CancelBettingEventRequest,
  type CancelBettingEventResponse,
} from '@/features/betting-events/model/types'

const ADMIN_BETTING_EVENTS = '/api/v1/admin/betting-events'

/**
 * 대기 줄 조회의 하한값.
 *
 * 서버는 이 분(minute) 수보다 오래된 건만 준다. 기본값 10 으로 요청하면 방금 만든 건이
 * 10분간 어느 화면에도 안 보인다 — 목록에도 없고(아직 결합 전) 이 목록에도 없다.
 * 그래서 하한인 1 로 넓게 받고, 실패 의심 여부는 화면이 경과 시간으로 가른다.
 */
const STALE_MINUTES = 1

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * date + time 입력값을 오프셋이 붙은 ISO 문자열로 잇는다.
 *
 * Date 를 거쳐 toISOString() 하지 않는다. 그러면 UTC 로 바뀌어 브라우저 타임존에 따라
 * 값이 흔들린다 — 관리자가 넣은 시각과 서버가 받는 시각이 달라지는데 오류가 나지 않는다.
 * <input type="time"> 은 "HH:MM" 을 주므로 초를 붙인다.
 */
function toOffsetIso(date: string, time: string): string {
  return `${date}T${time}:00+09:00`
}

/**
 * 폼 원본값 → 요청 바디.
 *
 * teamA·teamB 가 여기서 떨어져 나간다. 선택지 자동 채움용 입력이라 백엔드에 컬럼이 없고,
 * 정의되지 않은 필드를 보내면 무시되는 게 아니라 400 으로 거절된다.
 */
export function toCreateRequest(form: BettingEventForm): CreateBettingEventRequest {
  return {
    title: form.title.trim(),
    category: form.category,
    labels: form.labels.map((label) => label.trim()),
    startsAt: toOffsetIso(form.startsAtDate, form.startsAtTime),
    closesAt: toOffsetIso(form.closesAtDate, form.closesAtTime),
    minBet: form.minBet.trim(),
    maxBet: form.maxBet.trim(),
  }
}

// 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
export function parseCreateResult(value: unknown): CreateBettingEventResponse {
  if (
    !isRecord(value) ||
    typeof value.chainId !== 'number' ||
    typeof value.txHash !== 'string' ||
    typeof value.nonce !== 'string'
  ) {
    throw new TypeError('이벤트 생성 응답 형식이 올바르지 않습니다.')
  }

  return { chainId: value.chainId, txHash: value.txHash, nonce: value.nonce }
}

/**
 * AbortSignal 을 받지 않는다. POST 를 중간에 끊어도 서버 생성이 취소되지 않아,
 * 실제로 만들어진 이벤트를 사용자에게 못 알려주는 상태가 된다.
 */
export async function createBettingEvent(
  request: CreateBettingEventRequest,
): Promise<CreateBettingEventResponse> {
  const response = await apiRequest<unknown>(ADMIN_BETTING_EVENTS, {
    method: 'POST',
    body: request,
  })
  return parseCreateResult(response)
}

/** 확정 요청은 체인 전송 접수만 반환하며, SETTLED 전이는 인덱서가 담당한다. */
export function parseSettleResult(value: unknown): SettleBettingEventResponse {
  if (
    !isRecord(value) ||
    typeof value.chainId !== 'number' ||
    typeof value.txHash !== 'string' ||
    typeof value.nonce !== 'string'
  ) {
    throw new TypeError('결과 확정 응답 형식이 올바르지 않습니다.')
  }

  return { chainId: value.chainId, txHash: value.txHash, nonce: value.nonce }
}

export async function settleBettingEvent(
  request: SettleBettingEventRequest,
): Promise<SettleBettingEventResponse> {
  const response = await apiRequest<unknown>(
    `${ADMIN_BETTING_EVENTS}/${encodeURIComponent(request.eventId)}/settlement`,
    {
      method: 'POST',
      body: { winningOptionIndex: request.winningOptionIndex },
    },
  )
  return parseSettleResult(response)
}

/** 취소 요청은 체인 전송 접수만 반환하며, CANCELLED 전이는 인덱서가 담당한다. */
export function parseCancelResult(value: unknown): CancelBettingEventResponse {
  if (
    !isRecord(value) ||
    typeof value.chainId !== 'number' ||
    typeof value.txHash !== 'string' ||
    typeof value.nonce !== 'string'
  ) {
    throw new TypeError('이벤트 취소 응답 형식이 올바르지 않습니다.')
  }

  return { chainId: value.chainId, txHash: value.txHash, nonce: value.nonce }
}

export async function cancelBettingEvent(
  request: CancelBettingEventRequest,
): Promise<CancelBettingEventResponse> {
  const response = await apiRequest<unknown>(
    `${ADMIN_BETTING_EVENTS}/${encodeURIComponent(request.eventId)}/cancellation`,
    { method: 'POST' },
  )
  return parseCancelResult(response)
}

function isStatus(value: unknown): value is BettingEventStatus {
  return typeof value === 'string' && BETTING_EVENT_STATUSES.some((status) => status === value)
}

function parseBettingEvent(value: unknown): BettingEvent {
  if (!isRecord(value) || !Array.isArray(value.options)) {
    throw new TypeError('이벤트 응답 형식이 올바르지 않습니다.')
  }

  // 식별자는 optionIndex 이고 0부터다. 체인에 기록되는 값이라 여기서 어긋나면
  // 베팅이 한 칸 밀린 선택지로 들어간다.
  const options = value.options.map((option) => {
    if (
      !isRecord(option) ||
      typeof option.optionIndex !== 'number' ||
      typeof option.label !== 'string' ||
      // 관리자 DTO 는 `BettingEventItemDto` 를 상속하므로 목록과 같은 필드가 온다.
      typeof option.oddsBp !== 'string'
    ) {
      throw new TypeError('이벤트 선택지 응답 형식이 올바르지 않습니다.')
    }
    return { optionIndex: option.optionIndex, label: option.label, oddsBp: option.oddsBp }
  })

  // ID 와 금액은 문자열이다. 체인 값이 number 범위를 넘어 백엔드가 전부 문자열로 내보낸다.
  if (
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    !(typeof value.description === 'string' || value.description === null) ||
    typeof value.category !== 'string' ||
    !isStatus(value.status) ||
    typeof value.startsAt !== 'string' ||
    typeof value.closesAt !== 'string' ||
    typeof value.displayClosesAt !== 'string' ||
    typeof value.minBet !== 'string' ||
    typeof value.maxBet !== 'string' ||
    typeof value.createdAt !== 'string' ||
    /*
      🔴 **필수로 검사한다** (S15P21A503-806). 「결과 확정」 버튼이 이 칸으로 열리는데,
      없으면 `canSettleBettingEvent` 가 목업용 폴백(`status === 'CLOSED'`)으로 조용히
      떨어진다 — 그 규칙이 바로 이 티켓이 고친 버그다. 서버가 칸을 빼먹으면 화면이 옛
      동작으로 되돌아가는 대신 여기서 터져야 한다.
    */
    typeof value.settleable !== 'boolean'
  ) {
    throw new TypeError('이벤트 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    title: value.title,
    description: value.description,
    /*
      관리자 목록 응답(`admin-betting-events-page.response.dto.ts`)에는 이 칸이 없어 늘
      `null` 이 된다. 그래도 파서를 두는 것은 타입을 공개 쪽과 하나로 맞추기 위해서다 —
      관리자 화면에는 AI 영역이 없으므로 읽는 곳은 아직 없다.
    */
    game: parseBettingEventGame(value.game),
    category: value.category,
    options,
    status: value.status,
    startsAt: value.startsAt,
    closesAt: value.closesAt,
    displayClosesAt: value.displayClosesAt,
    minBet: value.minBet,
    maxBet: value.maxBet,
    createdAt: value.createdAt,
    settleable: value.settleable,
  }
}

function parseBettingEventPage(value: unknown): BettingEventPage {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    typeof value.page !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.totalElements !== 'number' ||
    typeof value.totalPages !== 'number'
  ) {
    throw new TypeError('이벤트 목록 응답 형식이 올바르지 않습니다.')
  }

  return {
    items: value.items.map(parseBettingEvent),
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
  }
}

export async function getAdminBettingEvents(
  query: BettingEventListQuery,
  signal?: AbortSignal,
): Promise<BettingEventPage> {
  const search = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  if (query.status) search.set('status', query.status)

  const response = await apiRequest<unknown>(`${ADMIN_BETTING_EVENTS}?${search}`, { signal })
  return parseBettingEventPage(response)
}

function parseStalePendingEvent(value: unknown): StalePendingEvent {
  // chainId 만 number 다. metadataHash·txHash 는 해시 문자열이고 시각은 ISO 문자열이다.
  if (
    !isRecord(value) ||
    typeof value.metadataHash !== 'string' ||
    typeof value.title !== 'string' ||
    typeof value.startsAt !== 'string' ||
    typeof value.createdAt !== 'string' ||
    !(typeof value.chainId === 'number' || value.chainId === null) ||
    !(typeof value.txHash === 'string' || value.txHash === null)
  ) {
    throw new TypeError('반영 대기 이벤트 응답 형식이 올바르지 않습니다.')
  }

  return {
    metadataHash: value.metadataHash,
    title: value.title,
    startsAt: value.startsAt,
    createdAt: value.createdAt,
    chainId: value.chainId,
    txHash: value.txHash,
  }
}

// 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
export function parseStalePendingEvents(value: unknown): StalePendingEvent[] {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new TypeError('반영 대기 이벤트 목록 응답 형식이 올바르지 않습니다.')
  }

  return value.items.map(parseStalePendingEvent)
}

/**
 * 짝 없이 남은 대기 줄 조회.
 *
 * page·size 를 보내지 않는다. 백엔드가 이 목록에 페이지네이션을 두지 않았다 — 정상 운영이면
 * 비어 있어야 하는 목록이라 길어지는 것 자체가 이상 신호라는 판단이다.
 */
export async function getStalePendingBettingEvents(
  signal?: AbortSignal,
): Promise<StalePendingEvent[]> {
  const search = new URLSearchParams({ staleMinutes: String(STALE_MINUTES) })

  const response = await apiRequest<unknown>(
    `${ADMIN_BETTING_EVENTS}/pending?${search}`,
    { signal },
  )
  return parseStalePendingEvents(response)
}
