export type CreatePredictionEventRequest = {
  title: string
  labels: string[]
  /** ISO 8601 (+09:00) */
  closeTime: string
}

export type CreatePredictionEventResponse = {
  predictionEventId: number
}

export const PREDICTION_EVENT_STATUSES = [
  'SCHEDULED',
  'OPEN',
  'CLOSED',
  'SETTLED',
  'CANCELED',
] as const

export type PredictionEventStatus = (typeof PREDICTION_EVENT_STATUSES)[number]

export type PredictionEventOption = {
  id: number
  label: string
}

export type PredictionEvent = {
  id: number
  title: string
  options: PredictionEventOption[]
  status: PredictionEventStatus
  openTime: string | null
  closeTime: string
  createdAt: string
}

export type PredictionEventListQuery = {
  page: number
  size: number
  status?: PredictionEventStatus
}

export type PredictionEventPage = {
  items: PredictionEvent[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

export type PredictionEventForm = {
  title: string
  /** 선택지 2개 */
  labels: [string, string]
  /** <input type="datetime-local"> 원본 값 */
  closeTimeLocal: string
}
