/* ── 카테고리 ── */

// 백엔드가 값 집합을 정한 적이 없다. 스키마는 VarChar(50) 에 CHECK 제약이 없고,
// 공유 패키지에도 상수가 없다. 시드가 쓰는 'KBO' 하나를 그대로 따른다.
// 종목이 늘어나면 상태값처럼 @app/shared 로 올리는 것이 안전하다.
export const EVENT_CATEGORIES = [{ value: 'KBO', label: 'KBO' }] as const

export type EventCategory = (typeof EVENT_CATEGORIES)[number]['value']

/* ── API 요청/응답 ── */

export type CreatePredictionEventRequest = {
  title: string
  category: EventCategory
  /** 배열 순서가 온체인 optionIndex 이고 메타데이터 해시에도 들어간다. 순서를 바꾸지 않는다. */
  labels: string[]
  /** 경기 시작 시각. ISO 8601 (+09:00). 생성 후 변경 불가 — 해시에 들어간다. */
  startsAt: string
  /** 참가 마감 시각. ISO 8601 (+09:00). startsAt 보다 앞이다. */
  closesAt: string
  /** 표시 단위 정수 문자열. number 로 다루지 않는다. */
  minBet: string
  maxBet: string
}

/**
 * 생성 응답에 이벤트 번호가 없다.
 *
 * 백엔드가 체인에 트랜잭션만 던지고 결과를 기다리지 않기 때문이다. 기다리면 관리자가
 * 최대 1분씩 멈춰 있게 된다. 목록 반영은 인덱서가 체인을 읽은 뒤에 일어나므로,
 * 화면은 txHash 를 보여주고 반영에 시간이 걸린다는 것을 안내한다.
 */
export type CreatePredictionEventResponse = {
  chainId: number
  txHash: string
  nonce: string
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

/**
 * 화면 입력 원본값. 요청 바디와 모양이 다르다.
 *
 * teamA·teamB 는 선택지를 자동으로 채우기 위한 입력 편의 기능이라 서버로 보내지 않는다.
 * 백엔드에 그런 컬럼이 없고, 정의되지 않은 필드를 보내면 400 으로 거절된다.
 * 매퍼(toCreateRequest)에서 떨어져 나간다.
 */
export type PredictionEventForm = {
  title: string
  category: EventCategory
  /** 서버로 보내지 않는다. */
  teamA: string
  /** 서버로 보내지 않는다. */
  teamB: string
  /** 선택지 2개. 순서가 온체인 optionIndex 다. */
  labels: [string, string]
  /** <input type="date"> 원본 값 */
  startsAtDate: string
  /** <input type="time"> 원본 값 */
  startsAtTime: string
  closesAtDate: string
  closesAtTime: string
  minBet: string
  maxBet: string
}
