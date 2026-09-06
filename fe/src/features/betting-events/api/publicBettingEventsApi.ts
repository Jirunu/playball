import { apiRequest } from '@/app/api/client'
import {
  BETTING_EVENT_STATUSES,
  type BettingEventPage,
  type BettingEventStatus,
} from '@/features/betting-events/model/types'

const PUBLIC_BETTING_EVENTS = '/api/v1/betting-events'
const FIRST_PAGE = 1
const PAGE_SIZE = 20

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isStatus(value: unknown): value is BettingEventStatus {
  return typeof value === 'string' && BETTING_EVENT_STATUSES.some((status) => status === value)
}

function parseBettingEventPage(value: unknown): BettingEventPage {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new TypeError('이벤트 목록 응답 형식이 올바르지 않습니다.')
  }

  const items = value.items.map((item) => {
    if (!isRecord(item) || !Array.isArray(item.options) || item.options.length !== 2) {
      throw new TypeError('이벤트 응답 형식이 올바르지 않습니다.')
    }

    const options = item.options.map((option) => {
      if (
        !isRecord(option) ||
        typeof option.optionIndex !== 'number' ||
        typeof option.label !== 'string'
      ) {
        throw new TypeError('이벤트 선택지 응답 형식이 올바르지 않습니다.')
      }
      return { optionIndex: option.optionIndex, label: option.label }
    })

    if (
      typeof item.id !== 'string' ||
      typeof item.title !== 'string' ||
      !(typeof item.description === 'string' || item.description === null) ||
      typeof item.category !== 'string' ||
      !isStatus(item.status) ||
      typeof item.startsAt !== 'string' ||
      typeof item.closesAt !== 'string' ||
      typeof item.displayClosesAt !== 'string' ||
      typeof item.minBet !== 'string' ||
      typeof item.maxBet !== 'string' ||
      typeof item.createdAt !== 'string'
    ) {
      throw new TypeError('이벤트 응답 형식이 올바르지 않습니다.')
    }

    return {
      id: item.id,
      title: item.title,
      description: item.description,
      aiSummary: typeof item.aiSummary === 'string' ? item.aiSummary : null,
      category: item.category,
      options,
      status: item.status,
      startsAt: item.startsAt,
      closesAt: item.closesAt,
      displayClosesAt: item.displayClosesAt,
      minBet: item.minBet,
      maxBet: item.maxBet,
      createdAt: item.createdAt,
    }
  })

  if (
    typeof value.page !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.totalElements !== 'number' ||
    typeof value.totalPages !== 'number'
  ) {
    throw new TypeError('이벤트 목록 응답 형식이 올바르지 않습니다.')
  }

  return {
    items,
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
  }
}

export async function getPublicBettingEvents(signal?: AbortSignal): Promise<BettingEventPage> {
  const search = new URLSearchParams({ page: String(FIRST_PAGE), size: String(PAGE_SIZE) })
  const response = await apiRequest<unknown>(`${PUBLIC_BETTING_EVENTS}?${search}`, { signal })
  return parseBettingEventPage(response)
}
