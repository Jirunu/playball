import type {
  CommentsPage,
  EventComment,
  ListCommentsRequest,
} from '@/features/event-comments/model/types'

/**
 * 댓글 어댑터 계약 (S15P21A503-724).
 *
 * 화면은 이 인터페이스만 안다. `mock` 과 `http` 가 같은 모양을 구현하고,
 * `VITE_EVENT_COMMENTS_ADAPTER` 가 어느 쪽을 쓸지 정한다.
 */
export interface EventCommentsAdapter {
  /**
   * 목록을 조회한다. **모드는 `after`/`before` 의 유무만으로 갈린다.**
   *
   * - 둘 다 없으면 최초 진입·재개
   * - `after` → 폴링 (지워진 id 가 `deletedIds` 로 함께 온다)
   * - `before` → 이전 댓글 더 보기
   *
   * 🔴 돌아오는 `items` 는 **`id` 내림차순**이다. 화면 순서로 뒤집는 것은 `commentList.ts`
   * 의 몫이다.
   */
  list(request: ListCommentsRequest): Promise<CommentsPage>

  /**
   * 댓글을 남긴다.
   *
   * @throws `ApiError` — `COMMENT_PROFANITY_DETECTED`(400) 이면 화면이 낙관적 말풍선을
   *   되돌리되 **입력 내용은 살려 둔다.** 사전 기반 판정이라 오탐이 날 수 있고, 그때
   *   사용자가 고쳐 쓸 수단이 사라진다.
   */
  create(eventId: string, body: string): Promise<EventComment>

  /**
   * 내 댓글을 지운다.
   *
   * @throws `ApiError` — `COMMENT_NOT_FOUND`(404) 는 남이 먼저 지웠거나 두 번 누른 것이다.
   *   **모달을 닫지 않는다** — 목록에서 그 줄만 빼면 된다.
   */
  remove(commentId: string): Promise<void>
}
