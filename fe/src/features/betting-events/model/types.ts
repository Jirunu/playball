import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared'

// 상태값은 @app/shared 가 원본이다. 여기서 다시 적지 않는다 —
// DB 가 VarChar 라 CHECK 제약이 없어서 오타를 막을 곳이 타입뿐이다.
export { BETTING_EVENT_STATUSES }
export type { BettingEventStatus }

/* ── 카테고리 ── */

// 백엔드가 값 집합을 정한 적이 없다. 스키마는 VarChar(50) 에 CHECK 제약이 없고,
// 공유 패키지에도 상수가 없다. 시드가 쓰는 'KBO' 하나를 그대로 따른다.
// 종목이 늘어나면 상태값처럼 @app/shared 로 올리는 것이 안전하다.
export const EVENT_CATEGORIES = [{ value: 'KBO', label: 'KBO' }] as const

export type EventCategory = (typeof EVENT_CATEGORIES)[number]['value']

/* ── API 요청/응답 ── */

export type CreateBettingEventRequest = {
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
export type CreateBettingEventResponse = {
  chainId: number
  txHash: string
  nonce: string
}

/**
 * 선택지.
 *
 * 식별자가 id 가 아니라 optionIndex 이고 **0부터** 시작한다. 체인에 기록되는 값이 이것이라
 * 베팅 API 가 이 번호로 선택지를 가리킨다. 1부터로 잘못 알면 한 칸씩 밀린 곳에 베팅된다.
 */
export type BettingEventOption = {
  optionIndex: number
  label: string
}

/**
 * 이벤트 한 건.
 *
 * ID 와 금액은 **문자열**이다. 체인 값이 자바스크립트 number 범위를 넘어 백엔드가 전부
 * 문자열로 내보낸다. Number() 로 바꾸면 조용히 값이 틀어진다.
 *
 * 시각이 세 개다.
 *
 *   이벤트 생성 ─── displayClosesAt ─── closesAt ─── startsAt
 *                    (화면 마감)      (온체인 마감)   (경기 시작)
 *
 * 참가는 만들어지는 순간부터 가능하다 — "참가 시작 시각" 이라는 값은 없다.
 * 경기 시작은 마감보다 뒤다.
 */
export type BettingEvent = {
  id: string
  title: string
  description: string | null
  category: string
  options: BettingEventOption[]
  status: BettingEventStatus
  /** 경기 시작 시각. 마감보다 뒤다. */
  startsAt: string
  /** 온체인 마감. 컨트랙트가 이 시각으로 판단한다. */
  closesAt: string
  /**
   * 화면에 보여줄 마감. closesAt 보다 앞이다.
   *
   * 막판 베팅이 체인에서 거절되는 것을 막는 여유 구간이며 계산은 백엔드가 한다.
   * 프론트에 "마감 N초 전" 같은 상수를 두지 않는다 — 로컬 15초 / 테스트넷 60초로
   * 환경마다 다르고, 프론트가 자기 값을 가지면 환경이 바뀔 때 조용히 어긋난다.
   */
  displayClosesAt: string
  minBet: string
  maxBet: string
  createdAt: string
}

export type BettingEventListQuery = {
  page: number
  size: number
  status?: BettingEventStatus
}

/**
 * 목록 응답.
 *
 * 봉투 { success, data } 는 인터셉터가 전역으로 씌우므로 페이지 정보를 meta 로 형제에
 * 두지 않는다. data 안에 들어온다. page 는 1부터, size 기본 20 · 최대 100.
 */
export type BettingEventPage = {
  items: BettingEvent[]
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
export type BettingEventForm = {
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
