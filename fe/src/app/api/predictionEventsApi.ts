import { apiRequest } from '@/app/api/client'
import type { CreatePredictionEventRequest, CreatePredictionEventResponse } from '@/app/types'

const ADMIN_PREDICTION_EVENTS = '/api/v1/admin/prediction-events'

export async function createPredictionEvent(
  request: CreatePredictionEventRequest,
): Promise<CreatePredictionEventResponse> {
  return apiRequest<CreatePredictionEventResponse>(ADMIN_PREDICTION_EVENTS, {
    method: 'POST',
    body: request,
  })
}
