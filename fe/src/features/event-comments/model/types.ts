/**
 * 댓글 1건 (S15P21A503-724).
 *
 * `id` 는 서버가 `BIGINT` 를 문자열로 직렬화한 값이다 — 숫자로 바꾸지 않는다. JS number
 * 정밀도를 넘을 수 있고, 폴링 커서로도 그대로 쓴다.
 *
 * ## 🔴 `deleted` 로 갈리는 **판별 유니온**이다 (S15P21A503-743)
 *
 * 서버가 지워진 댓글을 목록에서 빼지 않고 **내용만 비워서** 준다. 상자가 통째로 사라지면
 * 목록이 위로 당겨져 읽던 자리가 밀리기 때문이다. 화면은 그 자리에
 * `작성자에 의해 삭제되었습니다` 를 그린다.
 *
 * 평범한 선택 필드(`author?`)로 두지 않고 유니온으로 가른 이유는 **컴파일러에게 분기를
 * 강제시키기 위해서**다. 선택 필드면 `comment.author?.nickname` 이 조용히 `undefined` 를
 * 그리고 끝난다 — 묘비를 안 만든 것이 오류로 드러나지 않는다.
 *
 * | | 살아 있는 댓글 | 묘비 |
 * |---|---|---|
 * | `deleted` | `false` | `true` |
 * | `author` · `body` | 있다 | **타입에 없다** |
 * | `id` · `createdAt` · `mine` | 있다 | 있다 — **자리를 지켜야 한다** |
 */
export type EventComment = LiveComment | DeletedComment

/** 살아 있는 댓글. */
export type LiveComment = {
  id: string
  deleted: false
  author: { userId: string; nickname: string }
  body: string
  /** UTC ISO. 화면이 "2분 전" 으로 바꿔 그린다 */
  createdAt: string
  /** 삭제 버튼 노출 판정용. 비로그인이면 전부 false */
  mine: boolean
}

/**
 * 묘비 — 지워진 댓글.
 *
 * 🔴 **본문도 작성자도 없다.** 서버가 안 보낸다. 없는 것을 그리려 하면 컴파일이 막힌다.
 */
export type DeletedComment = {
  id: string
  deleted: true
  createdAt: string
  /**
   * 내가 쓴 것이었는지. **말풍선의 좌우와 색을 그대로 두기 위해서만** 쓴다.
   *
   * 🔴 **서버는 묘비에 항상 `false` 를 준다** — 지워진 행의 작성자를 응답에 싣지 않기로
   * 했기 때문이다(S15P21A503-743). 그래서 이 값이 `true` 가 되는 경로는 하나뿐이다:
   * **화면이 이미 들고 있던 줄을 묘비로 바꿀 때** `markDeleted` 가 옮겨 준다.
   *
   * ⚠️ 그래서 **새로고침하면 내 묘비도 남의 것처럼 왼쪽에 앉는다.** 고치려면 서버가
   * 묘비에도 `mine` 을 실어 줘야 한다. 지금 이 값이 막는 것은 *"지우는 순간 상자가
   * 화면을 가로질러 건너뛰는 것"* 이고, 그게 실제로 눈에 거슬리는 쪽이다.
   */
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
