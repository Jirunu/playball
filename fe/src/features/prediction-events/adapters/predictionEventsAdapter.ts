import type {
  CreatePredictionEventRequest,
  CreatePredictionEventResponse,
  PredictionEventListQuery,
  PredictionEventPage,
} from '@/features/prediction-events/model/types'

export interface PredictionEventsAdapter {
  getAll(query: PredictionEventListQuery, signal?: AbortSignal): Promise<PredictionEventPage>
  /** 생성은 AbortSignal 을 받지 않는다 — 끊어도 서버 생성이 취소되지 않는다. */
  create(request: CreatePredictionEventRequest): Promise<CreatePredictionEventResponse>
}
