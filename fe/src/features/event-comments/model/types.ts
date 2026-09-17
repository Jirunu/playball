/**
 * 댓글 1건 (S15P21A503-724).
 *
 * `id` 는 서버가 `BIGINT` 를 문자열로 직렬화한 값이다 — 숫자로 바꾸지 않는다. JS number
 * 정밀도를 넘을 수 있고, 폴링 커서로도 그대로 쓴다.
 */
export type EventComment = {
  id: string
  author: { userId: string; nickname: string }
  body: string
  /** UTC ISO. 화면이 "2분 전" 으로 바꿔 그린다 */
  createdAt: string
  /** 삭제 버튼 노출 판정용. 비로그인이면 전부 false */
  mine: boolean
}

/**
 * 목록 응답 (S15P21A503-724).
 *
 * 🔴 **`items` 는 서버에서 항상 `id` 내림차순으로 온다.** 화면은 최신을 맨 아래에 그리므로
 * **뒤집는 것은 프론트의 몫**이다 — 서버는 화면 방향을 모른다. 뒤집기는 `commentList.ts`
 * 안에서만 한다.
 *
 * 모드마다 실리는 필드가 다르다:
 *
 * | | `items` | `deletedIds` | `totalCount` | `hasMore` |
 * |---|---|---|---|---|
 * | 최초 · 재개 | ✅ | — | ✅ | ✅ |
 * | 폴링 (`after`) | ✅ | ✅ | ✅ | — |
 * | 이전 더 보기 (`before`) | ✅ | — | ✅ | ✅ |
 */
export type CommentsPage = {
  items: EventComment[]
  /** 폴링 응답에만. 목록에서 빼야 할 id. 대개 빈 배열 */
  deletedIds?: string[]
  /** 살아 있는 댓글 수. **목록 길이와 다르다** — 헤더 숫자는 전체다 */
  totalCount: number
  /** 과거 방향으로 더 있는지. 폴링 응답에는 없다 */
  hasMore?: boolean
}

/**
 * 목록 조회 요청.
 *
 * **모드는 `after`/`before` 의 유무만으로 갈린다.** 별도의 모드 파라미터가 없다 —
 * 설계 원안의 `refresh` 는 BE 에서 없앴고, 보내면 400 이다(`forbidNonWhitelisted`).
 */
export type ListCommentsRequest = {
  eventId: string
  size?: number
  /** 폴링. **받은 최대 id** 를 보낸다 — 화면에 그린 것이 아니다 */
  after?: string
  /** 이전 댓글 더 보기. 목록의 가장 오래된 id */
  before?: string
  signal?: AbortSignal
}
