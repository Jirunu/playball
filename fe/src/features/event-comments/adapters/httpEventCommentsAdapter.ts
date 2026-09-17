import type { EventCommentsAdapter } from '@/features/event-comments/adapters/eventCommentsAdapterPort'
import {
  createComment,
  deleteComment,
  fetchComments,
} from '@/features/event-comments/api/eventCommentsApi'
import type {
  CommentsPage,
  EventComment,
  ListCommentsRequest,
} from '@/features/event-comments/model/types'

export class HttpEventCommentsAdapter implements EventCommentsAdapter {
  list(request: ListCommentsRequest): Promise<CommentsPage> {
    return fetchComments(request)
  }

  create(eventId: string, body: string): Promise<EventComment> {
    return createComment(eventId, body)
  }

  remove(commentId: string): Promise<void> {
    return deleteComment(commentId)
  }
}
