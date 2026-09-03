import {
  createBettingEvent,
  getAdminBettingEvents,
  getStalePendingBettingEvents,
} from '@/features/betting-events/api/adminBettingEventsApi'
import type { BettingEventsAdapter } from '@/features/betting-events/adapters/bettingEventsAdapter'
import type {
  CreateBettingEventRequest,
  CreateBettingEventResponse,
  BettingEventListQuery,
  BettingEventPage,
  StalePendingEvent,
} from '@/features/betting-events/model/types'

export class HttpBettingEventsAdapter implements BettingEventsAdapter {
  getAll(query: BettingEventListQuery, signal?: AbortSignal): Promise<BettingEventPage> {
    return getAdminBettingEvents(query, signal)
  }

  create(request: CreateBettingEventRequest): Promise<CreateBettingEventResponse> {
    return createBettingEvent(request)
  }

  getStalePending(signal?: AbortSignal): Promise<StalePendingEvent[]> {
    return getStalePendingBettingEvents(signal)
  }
}
