import type {
  CreateBettingEventRequest,
  CreateBettingEventResponse,
  BettingEventListQuery,
  BettingEventPage,
} from '@/features/betting-events/model/types'

export interface BettingEventsAdapter {
  getAll(query: BettingEventListQuery, signal?: AbortSignal): Promise<BettingEventPage>
  /** 생성은 AbortSignal 을 받지 않는다 — 끊어도 서버 생성이 취소되지 않는다. */
  create(request: CreateBettingEventRequest): Promise<CreateBettingEventResponse>
}
