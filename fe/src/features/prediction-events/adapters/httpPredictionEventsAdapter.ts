import {
  createPredictionEvent,
  getAdminPredictionEvents,
} from '@/features/prediction-events/api/adminPredictionEventsApi'
import type { PredictionEventsAdapter } from '@/features/prediction-events/adapters/predictionEventsAdapter'
import type {
  CreatePredictionEventRequest,
  CreatePredictionEventResponse,
  PredictionEventListQuery,
  PredictionEventPage,
} from '@/features/prediction-events/model/types'

export class HttpPredictionEventsAdapter implements PredictionEventsAdapter {
  getAll(query: PredictionEventListQuery, signal?: AbortSignal): Promise<PredictionEventPage> {
    return getAdminPredictionEvents(query, signal)
  }

  create(request: CreatePredictionEventRequest): Promise<CreatePredictionEventResponse> {
    return createPredictionEvent(request)
  }
}
