import type { Notification } from '@/features/notifications/model/types'

/**
 * 알림 목록 병합 (S15P21A503-904).
 *
 * `event-comments/lib/commentList.ts` 와 같은 자리·같은 역할의 순수함수다. 아무것도
 * import 하지 않고 배열만 만든다 (코드 규칙 5).
 *
 * ## 🔴 댓글과 달리 **뒤집지 않는다**
 *
 * 댓글은 최신이 **아래**라 서버 순서(id 내림차순)를 화면에서 뒤집어야 했다. 알림함은 최신이
 * **위**라 서버 순서가 곧 화면 순서다. 그래서 새 것은 앞에, 과거는 뒤에 붙이면 끝이다.
 *
 * ## 왜 `commentList.ts` 를 쓰지 않는가
 *
 * feature 끼리는 배럴(`index.ts`)로만 닿는데 `event-comments/index.ts` 는 이 함수들을
 * 내보내지 않는다. 공용 자리로 올리려면 남의 feature 를 건드려야 해서, 폴링 훅(`-881`)이
 * 같은 상황에서 내린 판단을 따랐다. 여기 있는 것은 30줄이고 댓글 쪽은 묘비 처리까지 안고
 * 있어, 합치면 양쪽이 서로를 붙잡는다.
 */

/**
 * 폴링 결과를 **앞에** 붙인다.
 *
 * 🔴 **id 로 중복을 제거한다.** 서버가 `after` 경계를 포함해 주거나, 더 보기와 폴링이
 * 겹치는 순간이 있으면 같은 줄이 두 번 들어온다. 목록에 같은 알림이 두 줄 생기는 것은
 * 완료 기준이 막으라고 한 바로 그것이다.
 *
 * 먼저 온 쪽(= 새로 받은 것)을 남긴다 — 읽음 여부가 더 최신이다.
 */
export function mergeNewer(
  current: readonly Notification[],
  incoming: readonly Notification[],
): Notification[] {
  if (incoming.length === 0) return [...current]

  const incomingIds = new Set(incoming.map((item) => item.id))
  return [...incoming, ...current.filter((item) => !incomingIds.has(item.id))]
}

/**
 * 더 보기 결과를 **뒤에** 붙인다.
 *
 * 이미 들고 있는 줄을 남긴다 — 화면에 그려진 것을 흔들지 않기 위해서다.
 */
export function appendOlder(
  current: readonly Notification[],
  incoming: readonly Notification[],
): Notification[] {
  if (incoming.length === 0) return [...current]

  const currentIds = new Set(current.map((item) => item.id))
  return [...current, ...incoming.filter((item) => !currentIds.has(item.id))]
}

/**
 * 폴링 커서로 쓸 "받은 최대 id".
 *
 * 🔴 **그려진 목록에서 뽑지 않는다.** 받은 것에서 뽑는다 — 화면이 일부만 들고 있을 수 있고,
 * 커서가 뒤로 가면 같은 알림을 다시 받아 토스트가 재탕된다. `previous` 를 함께 보는 것도
 * 같은 이유로, 이 값은 **줄어들지 않는다.**
 *
 * 🔴 **사전순 비교가 틀린다.** id 는 `BIGINT` 를 담은 문자열이라 `'9' > '10'` 이 `true` 다.
 * 자릿수를 먼저 보고 같을 때만 사전순으로 비교한다 (`commentList.ts` 와 같은 처리).
 */
export function maxCursor(
  previous: string | null,
  items: readonly Notification[],
): string | null {
  let best = previous
  for (const item of items) {
    if (best === null || isGreaterId(item.id, best)) best = item.id
  }
  return best
}

/**
 * 목록의 **가장 오래된 id**. 더 보기(`before`)의 커서다.
 *
 * 목록이 id 내림차순이라 마지막 줄이지만, 그 가정에 기대지 않고 직접 가장 작은 것을 고른다.
 * 병합 뒤 순서가 어긋난 적이 있어도 커서는 맞아야 한다.
 */
export function oldestCursor(items: readonly Notification[]): string | null {
  let best: string | null = null
  for (const item of items) {
    if (best === null || isGreaterId(best, item.id)) best = item.id
  }
  return best
}

/** 숫자 문자열 두 개를 큰 수 기준으로 비교한다. 자릿수가 다르면 긴 쪽이 크다. */
function isGreaterId(a: string, b: string): boolean {
  if (a.length !== b.length) return a.length > b.length
  return a > b
}
