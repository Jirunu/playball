import { apiRequest } from '@/app/api/client'
import type {
  CommentsPage,
  EventComment,
  ListCommentsRequest,
} from '@/features/event-comments/model/types'

/**
 * 댓글 HTTP 호출 (S15P21A503-724). 백엔드 계약은 S15P21A503-723 이다.
 *
 * 화면 컴포넌트는 이 파일을 직접 부르지 않는다 — 어댑터를 경유한다 (`fe/AGENTS.md`).
 */

function basePath(eventId: string): string {
  return `/api/v1/betting-events/${encodeURIComponent(eventId)}/comments`
}

/**
 * 목록 조회.
 *
 * 🔴 **`anonymousFallback` 을 켠다.** 서버가 이 경로에 `@OptionalAuth()` 를 붙여 두었는데,
 * 그것은 토큰이 *없을 때만* 익명으로 통과시키고 **만료된 토큰이 실려 오면 401** 이다.
 * 켜지 않으면 세션이 만료된 사용자에게 *"비로그인이었으면 잘 보였을 목록"* 이 오류로 막힌다.
 *
 * ⚠️ **`refresh` 파라미터를 보내지 않는다.** 설계 원안에는 있었지만 BE 가 없앴고, 전역
 * `forbidNonWhitelisted` 때문에 보내면 **400** 이다.
 */
export function fetchComments(request: ListCommentsRequest): Promise<CommentsPage> {
  const params = new URLSearchParams()
  if (request.size !== undefined) params.set('size', String(request.size))
  if (request.after !== undefined) params.set('after', request.after)
  if (request.before !== undefined) params.set('before', request.before)

  const query = params.toString()
  return apiRequest<CommentsPage>(
    query === '' ? basePath(request.eventId) : `${basePath(request.eventId)}?${query}`,
    { signal: request.signal, anonymousFallback: true },
  )
}

/** 댓글 작성. 부적절한 표현이면 400 `COMMENT_PROFANITY_DETECTED` 가 던져진다. */
export function createComment(eventId: string, body: string): Promise<EventComment> {
  return apiRequest<EventComment>(basePath(eventId), { method: 'POST', body: { body } })
}

/**
 * 내 댓글 삭제.
 *
 * 경로가 이벤트 하위가 아니라 **최상위**다 — 댓글 id 가 전역 유일해서 `eventId` 를 끼워도
 * 검증에 쓰이지 않는 장식이 된다.
 */
export function deleteComment(commentId: string): Promise<void> {
  return apiRequest<void>(`/api/v1/comments/${encodeURIComponent(commentId)}`, {
    method: 'DELETE',
  })
}
