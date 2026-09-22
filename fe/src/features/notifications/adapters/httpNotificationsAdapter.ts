import type { NotificationsAdapter } from '@/features/notifications/adapters/notificationsAdapterPort'
import {
  fetchMyNotifications,
  markNotificationRead,
} from '@/features/notifications/api/notificationsApi'
import type { NotificationsPage, NotificationsQuery } from '@/features/notifications/model/types'

export class HttpNotificationsAdapter implements NotificationsAdapter {
  list(
    userId: string,
    query: NotificationsQuery,
    signal?: AbortSignal,
  ): Promise<NotificationsPage> {
    return fetchMyNotifications(userId, query, signal)
  }

  markRead(userId: string, notificationId: string): Promise<void> {
    return markNotificationRead(userId, notificationId)
  }
}
