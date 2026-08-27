import type {
  PredictionEventListQuery,
  PredictionEventPage,
} from '@/features/prediction-events/model/types'

export interface PredictionEventsAdapter {
  getAll(query: PredictionEventListQuery, signal?: AbortSignal): Promise<PredictionEventPage>
}
