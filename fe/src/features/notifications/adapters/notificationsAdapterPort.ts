import type {
  ListNotificationsRequest,
  NotificationsPage,
} from '@/features/notifications/model/types'

/**
 * 화면이 호출하는 유일한 알림 경계 (S15P21A503-879).
 *
 * `-880`(헤더 알림함)과 `-881`(새 알림 토스트)이 이 두 메서드만 안다. 서버가 없는 동안에는
 * 목업이, 붙고 나면 http 가 같은 모양을 채운다.
 *
 * **`markAllRead` 를 두지 않았다.** `-877` 이 단건 API 이고 `-880` 의 완료 기준도
 * *"알림을 열어 읽음 처리하면 배지 수가 줄어든다"* 라 단건으로 충분하다. 전체 읽음 버튼은
 * 요청받지 않았다 — 생기면 그때 메서드를 하나 더 둔다.
 *
 * **안 읽음 개수를 따로 묻지 않는다.** `list` 의 `unreadCount` 가 정본이다. 두 경로가 개수를
 * 말하면 한쪽만 갱신되는 순간이 생긴다.
 */
export interface NotificationsAdapter {
  /**
   * 내 알림 최신순 한 묶음 + 안 읽음 개수. 조회라서 `AbortSignal` 을 받는다.
   *
   * **메서드가 셋으로 갈리지 않는다.** 최초 진입·폴링·더 보기가 전부 이 하나이고 모드는
   * `request` 의 `after`/`before` 유무가 정한다 (S15P21A503-904). 서버가 같은 경로 하나로
   * 셋을 받으므로 여기서 쪼개면 화면이 **서버에 없는 구분**을 알게 된다.
   */
  list(
    userId: string,
    request: ListNotificationsRequest,
    signal?: AbortSignal,
  ): Promise<NotificationsPage>

  /**
   * 알림 하나를 읽음으로. 쓰기라서 `AbortSignal` 을 받지 않는다.
   *
   * 이미 읽은 것에 다시 불러도 결과가 같다 (`-877` 완료 기준).
   */
  markRead(userId: string, notificationId: string): Promise<void>
}
