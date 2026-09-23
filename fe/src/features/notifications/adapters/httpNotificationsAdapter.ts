import type { NotificationsAdapter } from '@/features/notifications/adapters/notificationsAdapterPort'
import {
  fetchMyNotifications,
  markNotificationRead,
} from '@/features/notifications/api/notificationsApi'
import type {
  ListNotificationsRequest,
  NotificationsPage,
} from '@/features/notifications/model/types'

export class HttpNotificationsAdapter implements NotificationsAdapter {
  list(
    userId: string,
    request: ListNotificationsRequest,
    signal?: AbortSignal,
  ): Promise<NotificationsPage> {
    return fetchMyNotifications(userId, request, signal)
  }

  markRead(userId: string, notificationId: string): Promise<void> {
    return markNotificationRead(userId, notificationId)
  }
}
