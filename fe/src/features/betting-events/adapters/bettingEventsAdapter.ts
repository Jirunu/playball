import type {
  CreateBettingEventRequest,
  CreateBettingEventResponse,
  BettingEventListQuery,
  BettingEventPage,
  StalePendingEvent,
} from '@/features/betting-events/model/types'

export interface BettingEventsAdapter {
  getAll(query: BettingEventListQuery, signal?: AbortSignal): Promise<BettingEventPage>
  /** 생성은 AbortSignal 을 받지 않는다 — 끊어도 서버 생성이 취소되지 않는다. */
  create(request: CreateBettingEventRequest): Promise<CreateBettingEventResponse>
  /**
   * 짝 없이 남은 대기 줄. 조회 조건을 받지 않는다 — 임계값은 화면 정책이라
   * `pendingElapsed` 가 갖고, 서버에는 하한값으로 고정 요청한다.
   */
  getStalePending(signal?: AbortSignal): Promise<StalePendingEvent[]>
}
