/* ── 내 마일리지 적립 내역 (S15P21A503-400) ── */

/**
 * 적립 한 줄의 API 응답. 외부 응답 모양을 그대로 보존한다.
 *
 * **`eventId` 가 없다.** 그래서 이 목록을 참가 내역(`GET /users/{userId}/claims`,
 * `eventId` 만 있다)과
 * 줄 단위로 맞출 수 없다 — 두 응답에 공통 키가 없다. 참가 내역 행의 적립액은 조인이 아니라
 * 그쪽 응답이 직접 내려주는 방향으로 요청해 두었다(`fe/docs/api/my-bets-mileage.md`).
 */
export type MileageGrantResponse = {
  id: string
  amount: string
  betId: string
  eventTitle: string
  createdAt: string
}

/**
 * 화면이 쓰는 적립 한 줄.
 *
 * 응답과 모양이 같다 — 파생할 것이 없다. 그래도 타입을 나눠 두는 것은 **계약이 바뀔 때
 * 화면까지 흔들리지 않게** 하기 위해서다(코드 규칙 3).
 */
export type MileageGrant = {
  /** 적립 줄 id. 목록의 key 로 쓴다. */
  id: string
  /** 적립액. 정수 문자열을 유지한다. */
  amount: string
  /**
   * 적립을 만든 베팅 id. **화면에 보여주지 않는다** — 사용자가 아는 번호가 아니다.
   * 나중에 참가 내역과 맞출 일이 생기면 이 값이 열쇠가 된다.
   */
  betId: string
  /** 무엇으로 쌓였는지. 화면이 이 값을 그린다. */
  eventTitle: string
  /** 적립 시각. ISO 8601. */
  createdAt: string
}

export type MileageGrantsPageResponse = {
  items: MileageGrantResponse[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

export type MileageGrantsPage = {
  items: MileageGrant[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

/** `page` 는 1부터. 적립에는 상태가 없어 필터가 없다. */
export type MileageGrantsQuery = {
  page: number
  size: number
}
