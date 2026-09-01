import { HttpPredictionEventsAdapter } from '@/features/prediction-events/adapters/httpPredictionEventsAdapter'
import { MockPredictionEventsAdapter } from '@/features/prediction-events/adapters/mockPredictionEventsAdapter'
import type { PredictionEventsAdapter } from '@/features/prediction-events/adapters/predictionEventsAdapter'

const adapterName: string = import.meta.env.VITE_PREDICTION_EVENTS_ADAPTER ?? 'mock'

export const adminPredictionEventsAdapter: PredictionEventsAdapter =
  adapterName === 'http' ? new HttpPredictionEventsAdapter() : new MockPredictionEventsAdapter()
