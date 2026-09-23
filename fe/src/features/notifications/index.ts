// feature 밖에서 쓰는 것만 내보낸다. 파서·목업 내부는 내지 않는다.
export { notificationsAdapter } from './adapters/notificationsAdapter'
export type { NotificationsAdapter } from './adapters/notificationsAdapterPort'
// 헤더가 그린다. `NOTIFICATIONS_MENU_ID` 는 열린 드롭다운을 헤더가 하나로 들기 때문에 함께 나간다.
export { default as NotificationBell, NOTIFICATIONS_MENU_ID } from './components/NotificationBell'
export type { ListNotificationsRequest, Notification, NotificationsPage } from './model/types'
