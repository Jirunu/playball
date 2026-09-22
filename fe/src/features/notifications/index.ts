// feature 밖에서 쓰는 것만 내보낸다. 파서·목업 내부는 내지 않는다.
export { notificationsAdapter } from './adapters/notificationsAdapter'
export type { NotificationsAdapter } from './adapters/notificationsAdapterPort'
export type { Notification, NotificationsPage, NotificationsQuery } from './model/types'
