// API 응답 타입과 화면 타입을 분리한다. 매핑은 api/ 레이어에서만 한다.

/* ── API 공통 (Slice 1-1 계약, 백엔드 합의 확정 시 갱신) ── */

export type ApiErrorCode = 'INVALID_REQUEST' | 'UNAUTHORIZED' | 'FORBIDDEN'

export type ApiSuccess<T> = { success: true; data: T }
export type ApiFailure = { success: false; error: { code: string; message?: string } }
export type ApiResponse<T> = ApiSuccess<T> | ApiFailure

/* ── API 요청/응답 (prediction events) ── */

export type CreatePredictionEventRequest = {
  title: string
  labels: string[]
  /** ISO 8601 (+09:00) */
  closeTime: string
}

export type CreatePredictionEventResponse = {
  predictionEventId: number
}

/* ── 폼 타입 ── */

export type PredictionEventForm = {
  title: string
  /** 선택지 2개 */
  labels: [string, string]
  /** <input type="datetime-local"> 원본 값 */
  closeTimeLocal: string
}
