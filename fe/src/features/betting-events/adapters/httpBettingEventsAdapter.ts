import {
  createBettingEvent,
  getAdminBettingEvents,
  getStalePendingBettingEvents,
} from '@/features/betting-events/api/adminBettingEventsApi'
import { ApiError } from '@/app/api/client'
import type { BettingEventsAdapter } from '@/features/betting-events/adapters/bettingEventsAdapter'
import type {
  CreateBettingEventRequest,
  CreateBettingEventResponse,
  BettingEventListQuery,
  BettingEventPage,
  StalePendingEvent,
  SettleBettingEventRequest,
  SettleBettingEventResponse,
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

  settle(_request: SettleBettingEventRequest): Promise<SettleBettingEventResponse> {
    return Promise.reject(
      new ApiError(
        'NOT_IMPLEMENTED',
        501,
        '결과 확정 API가 준비되지 않아 목업 모드에서만 사용할 수 있습니다.',
      ),
    )
  }
}
