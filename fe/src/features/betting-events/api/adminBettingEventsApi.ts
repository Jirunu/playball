import { apiRequest } from '@/app/api/client'
import {
  BETTING_EVENT_STATUSES,
  type CreateBettingEventRequest,
  type CreateBettingEventResponse,
  type BettingEvent,
  type BettingEventForm,
  type BettingEventListQuery,
  type BettingEventPage,
  type BettingEventStatus,
} from '@/features/betting-events/model/types'

const ADMIN_BETTING_EVENTS = '/api/v1/admin/betting-events'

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
      typeof option.label !== 'string'
    ) {
      throw new TypeError('이벤트 선택지 응답 형식이 올바르지 않습니다.')
    }
    return { optionIndex: option.optionIndex, label: option.label }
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
    typeof value.createdAt !== 'string'
  ) {
    throw new TypeError('이벤트 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    title: value.title,
    description: value.description,
    category: value.category,
    options,
    status: value.status,
    startsAt: value.startsAt,
    closesAt: value.closesAt,
    displayClosesAt: value.displayClosesAt,
    minBet: value.minBet,
    maxBet: value.maxBet,
    createdAt: value.createdAt,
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
