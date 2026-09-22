import { NOTIFICATION_TYPES, type NotificationType } from '@app/shared'

import { apiRequest } from '@/app/api/client'
import type {
  ListNotificationsRequest,
  Notification,
  NotificationsPage,
} from '@/features/notifications/model/types'

/** 본인 조회 경로의 뿌리. `userId` 는 경로 조각이라 인코딩한다 (`features/raffle-entries` 와 같다). */
const notificationsBase = (userId: string) =>
  `/api/v1/users/${encodeURIComponent(userId)}/notifications`

/**
 * 파서를 `export` 하는 이유는 **목업 어댑터가 같은 파서를 거쳐야 하기 때문**이다 (코드 규칙 3).
 * 우회하면 연동 시점에 검증 안 된 모양으로 붙는다.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * 모르는 종류는 **통과시키지 않는다.**
 *
 * 🔴 그래서 알 수 없는 값 한 건이 목록을 통째로 죽인다. 알면서 이 쪽을 택했다 — 조용히
 * 건너뛰면 **사용자에게 영영 안 보이는 알림**이 생기고, 그건 알림 기능이 거짓말을 하는
 * 것이다. `-870` 이 종류를 늘릴 때 적재 티켓을 함께 확정하도록 묶어 두었고 정본도
 * `@app/shared` 하나라, 어긋날 자리는 서버가 목록에 없는 값을 적재할 때뿐이다.
 */
function isNotificationType(value: unknown): value is NotificationType {
  return typeof value === 'string' && NOTIFICATION_TYPES.some((type) => type === value)
}

/** 문자열 또는 `null`. `readAt` 처럼 "없음" 이 값인 칸에 쓴다. */
function isNullableString(value: unknown): value is string | null {
  return typeof value === 'string' || value === null
}

/**
 * 아직 **서버에 없는** 칸. 없으면 `null` 로 떨어뜨린다 (S15P21A503-881).
 *
 * 🔴 **빠졌다고 던지지 않는다.** `targetTitle` 은 `-876` 에 요청해 둔 칸이라, 필수로 두면
 * 서버가 먼저 배포됐을 때 **알림 목록이 통째로 죽는다.** 있으면 쓰고 없으면 화면이 그 줄을
 * 그리지 않는다 — 양쪽 배포 순서를 맞출 필요가 없어진다.
 *
 * 문자열도 `null` 도 아닌 값(숫자 등)은 계약이 어긋난 것이라 그대로 거른다.
 */
function optionalString(value: unknown): string | null {
  if (value === undefined || value === null) return null
  return typeof value === 'string' ? value : null
}

export function parseNotification(value: unknown): Notification {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !isNotificationType(value.type) ||
    typeof value.targetId !== 'string' ||
    !isNullableString(value.readAt) ||
    typeof value.createdAt !== 'string'
  ) {
    throw new TypeError('알림 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    type: value.type,
    targetId: value.targetId,
    targetTitle: optionalString(value.targetTitle),
    targetDate: optionalString(value.targetDate),
    readAt: value.readAt,
    createdAt: value.createdAt,
  }
}

export function parseNotificationsPage(value: unknown): NotificationsPage {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new TypeError('알림 목록 응답 형식이 올바르지 않습니다.')
  }

  const items = value.items.map(parseNotification)

  if (typeof value.totalCount !== 'number' || typeof value.unreadCount !== 'number') {
    throw new TypeError('알림 목록 응답 형식이 올바르지 않습니다.')
  }

  /*
    🔴 **`hasMore` 를 필수로 두지 않는다.** 폴링(`after`) 응답에는 이 칸이 없다 — 미래
    방향이라 "과거가 더 있는지" 를 묻지 않았기 때문이다. 필수로 두면 **20초마다 파싱이
    던져** 알림함이 오류 상태로 들어간다.

    반대로 **타입이 어긋나면(문자열 등) 거른다.** 없는 것과 틀린 것은 다르다.
  */
  if (value.hasMore !== undefined && typeof value.hasMore !== 'boolean') {
    throw new TypeError('알림 목록 응답 형식이 올바르지 않습니다.')
  }

  return {
    items,
    totalCount: value.totalCount,
    unreadCount: value.unreadCount,
    hasMore: value.hasMore,
  }
}

/**
 * 내 알림 한 쪽. 조회라서 `AbortSignal` 을 받는다 (코드 규칙 9).
 *
 * ⚠️ **`userId` 는 인가에만 쓰인다.** 서버는 조회 자체를 세션 값으로 하고, 경로의 ID 가
 * 본인이 아니면 **403** 이다 (`SelfOnlyGuard`).
 */
export async function fetchMyNotifications(
  userId: string,
  request: ListNotificationsRequest,
  signal?: AbortSignal,
): Promise<NotificationsPage> {
  /*
    값이 없는 키는 **아예 넣지 않는다.** 모드를 가르는 것이 `after`/`before` 의 유무라서,
    빈 문자열로라도 실리면 서버가 다른 모드로 읽는다.
  */
  const params = new URLSearchParams()
  if (request.size !== undefined) params.set('size', String(request.size))
  if (request.after !== undefined) params.set('after', request.after)
  if (request.before !== undefined) params.set('before', request.before)

  const query = params.toString()
  const data = await apiRequest<unknown>(
    query === '' ? notificationsBase(userId) : `${notificationsBase(userId)}?${query}`,
    { signal },
  )
  return parseNotificationsPage(data)
}

/**
 * 알림 하나를 읽음으로 바꾼다.
 *
 * **`AbortSignal` 을 받지 않는다** (코드 규칙 9). 쓰기를 중간에 끊어도 서버 처리가 취소되지
 * 않아, 실제로 읽음이 된 것을 화면이 모르는 상태가 된다.
 *
 * 응답 본문을 쓰지 않는다 — 배지 숫자는 다음 목록 조회가 `unreadCount` 로 준다. 두 곳이
 * 개수를 말하면 한쪽만 갱신되는 순간이 생긴다.
 *
 * ⚠️ **이미 읽은 알림에 다시 불러도 같은 결과여야 한다** (`-877` 완료 기준). 멱등을 보장하는
 * 것은 서버이고, 화면은 두 번 눌러도 안전하다고 가정해도 된다.
 */
export async function markNotificationRead(userId: string, notificationId: string): Promise<void> {
  await apiRequest<void>(
    `${notificationsBase(userId)}/${encodeURIComponent(notificationId)}/read`,
    { method: 'PATCH' },
  )
}
