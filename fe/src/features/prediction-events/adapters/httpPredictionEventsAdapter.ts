import { getAdminPredictionEvents } from '@/features/prediction-events/api/adminPredictionEventsApi'
import type { PredictionEventsAdapter } from '@/features/prediction-events/adapters/predictionEventsAdapter'
import type {
  PredictionEventListQuery,
  PredictionEventPage,
} from '@/features/prediction-events/model/types'

export class HttpPredictionEventsAdapter implements PredictionEventsAdapter {
  getAll(query: PredictionEventListQuery, signal?: AbortSignal): Promise<PredictionEventPage> {
    return getAdminPredictionEvents(query, signal)
  }
}
