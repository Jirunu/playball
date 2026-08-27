import { apiRequest } from '@/app/api/client'
import {
  PREDICTION_EVENT_STATUSES,
  type CreatePredictionEventRequest,
  type CreatePredictionEventResponse,
  type PredictionEvent,
  type PredictionEventListQuery,
  type PredictionEventPage,
  type PredictionEventStatus,
} from '@/features/prediction-events/model/types'

const ADMIN_PREDICTION_EVENTS = '/api/v1/admin/prediction-events'

export async function createPredictionEvent(
  request: CreatePredictionEventRequest,
): Promise<CreatePredictionEventResponse> {
  return apiRequest<CreatePredictionEventResponse>(ADMIN_PREDICTION_EVENTS, {
    method: 'POST',
    body: request,
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isStatus(value: unknown): value is PredictionEventStatus {
  return typeof value === 'string' && PREDICTION_EVENT_STATUSES.some((status) => status === value)
}

function parsePredictionEvent(value: unknown): PredictionEvent {
  if (!isRecord(value) || !Array.isArray(value.options)) {
    throw new TypeError('이벤트 응답 형식이 올바르지 않습니다.')
  }

  const options = value.options.map((option) => {
    if (!isRecord(option) || typeof option.id !== 'number' || typeof option.label !== 'string') {
      throw new TypeError('이벤트 선택지 응답 형식이 올바르지 않습니다.')
    }
    return { id: option.id, label: option.label }
  })

  if (
    typeof value.id !== 'number' ||
    typeof value.title !== 'string' ||
    !isStatus(value.status) ||
    !(typeof value.openTime === 'string' || value.openTime === null) ||
    typeof value.closeTime !== 'string' ||
    typeof value.createdAt !== 'string'
  ) {
    throw new TypeError('이벤트 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    title: value.title,
    options,
    status: value.status,
    openTime: value.openTime,
    closeTime: value.closeTime,
    createdAt: value.createdAt,
  }
}

function parsePredictionEventPage(value: unknown): PredictionEventPage {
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
    items: value.items.map(parsePredictionEvent),
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
  }
}

export async function getAdminPredictionEvents(
  query: PredictionEventListQuery,
  signal?: AbortSignal,
): Promise<PredictionEventPage> {
  const search = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  if (query.status) search.set('status', query.status)

  const response = await apiRequest<unknown>(`${ADMIN_PREDICTION_EVENTS}?${search}`, { signal })
  return parsePredictionEventPage(response)
}
