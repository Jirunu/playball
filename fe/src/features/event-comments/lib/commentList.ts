import type { EventComment } from '@/features/event-comments/model/types'

/**
 * 목록 병합 (S15P21A503-724).
 *
 * 🔴 **화면 순서는 "오래된 것이 위, 최신이 아래"** 다. 서버는 그 반대(`id` 내림차순)로 주므로
 * **여기서만 뒤집는다.** 이 파일 밖에서는 배열이 항상 화면 순서라고 약속한다.
 *
 * 세 모드가 전부 뒤집어야 한다 — 하나라도 빠뜨리면 목록 전체가 깨지는 게 아니라
 * **20개 단위로 뒤집힌 덩어리가 생겨서** 눈에 잘 띄지 않는다.
 */

/** 서버 배열(id 내림차순)을 화면 순서(오래된 것 먼저)로 뒤집는다. */
function toDisplayOrder(serverItems: readonly EventComment[]): EventComment[] {
  return [...serverItems].reverse()
}

/** 최초 진입·재개 — 목록을 통째로 세운다. */
export function replaceAll(serverItems: readonly EventComment[]): EventComment[] {
  return toDisplayOrder(serverItems)
}

/**
 * 폴링 — 새 댓글을 **뒤에** 붙인다.
 *
 * id 로 중복을 제거한다. 내가 쓴 댓글을 낙관적으로 넣어 두면 다음 폴링이 `after` 로 같은
 * 것을 다시 가져오기 때문이다.
 */
export function appendNewer(
  current: readonly EventComment[],
  serverItems: readonly EventComment[],
): EventComment[] {
  const known = new Set(current.map((item) => item.id))
  const fresh = toDisplayOrder(serverItems).filter((item) => !known.has(item.id))
  return fresh.length === 0 ? [...current] : [...current, ...fresh]
}

/**
 * 이전 댓글 더 보기 — 과거를 **앞에** 붙인다.
 *
 * ⚠️ 앞에 붙이면 위쪽 내용이 늘어나 읽던 줄이 밀린다. **스크롤 보정은 호출부의 몫**이고
 * 이 함수는 배열만 만든다 (`CommentFeed` 의 `useLayoutEffect`).
 */
export function prependOlder(
  current: readonly EventComment[],
  serverItems: readonly EventComment[],
): EventComment[] {
  const known = new Set(current.map((item) => item.id))
  const older = toDisplayOrder(serverItems).filter((item) => !known.has(item.id))
  return older.length === 0 ? [...current] : [...older, ...current]
}

/**
 * 지워진 댓글을 **묘비로 바꾼다.** 모르는 id 는 그냥 무시된다.
 *
 * 🔴 **목록에서 빼지 않는다** (S15P21A503-743 에서 바뀌었다). 빼면 그 줄이 사라지면서
 * 아래 내용이 위로 딸려 올라와 **읽던 자리가 밀린다.** 자리를 지키고 내용만 비운다.
 *
 * 이 함수가 도는 경로는 하나뿐이다 — **이미 받아 둔 댓글이 지워진 경우.** 폴링의 `items`
 * 는 `after` 보다 새 것만 주므로 그 경우를 못 알린다. 그래서 서버가 `deletedIds` 를 따로
 * 실어 준다.
 *
 * 이미 묘비인 줄이 다시 들어와도 같은 결과다 — 멱등이라 중복 신호를 막을 필요가 없다.
 *
 * 🔴 **`mine` 을 옮겨 준다.** 안 그러면 내 댓글을 지우는 순간 말풍선이 오른쪽 네이비에서
 * 왼쪽 흰색으로 **화면을 가로질러 건너뛴다** — 자리를 지키려고 묘비를 만든 것인데 정작
 * 자리를 옮기는 셈이다. 서버는 묘비에 `mine` 을 안 주므로(작성자를 싣지 않는다) 이
 * 정보를 아는 곳은 **지우기 직전의 줄** 뿐이다.
 */
export function markDeleted(
  current: readonly EventComment[],
  deletedIds: readonly string[],
): EventComment[] {
  if (deletedIds.length === 0) return [...current]
  const gone = new Set(deletedIds)
  return current.map((item) =>
    gone.has(item.id) && !item.deleted
      ? { id: item.id, deleted: true, createdAt: item.createdAt, mine: item.mine }
      : item,
  )
}

/**
 * 폴링 커서로 쓸 "받은 최대 id".
 *
 * 🔴 **목록에서 뽑지 않는다.** `id` 는 문자열이고 `BIGINT` 라 사전순 비교가 틀린다
 * (`'9' > '10'`). 길이를 먼저 보고 같으면 사전순으로 비교한다.
 *
 */
export function maxCursor(
  previous: string | null,
  serverItems: readonly EventComment[],
): string | null {
  let best = previous
  for (const item of serverItems) {
    if (best === null || isGreaterId(item.id, best)) best = item.id
  }
  return best
}

/** 숫자 문자열 두 개를 큰 수 기준으로 비교한다. 자릿수가 다르면 긴 쪽이 크다. */
function isGreaterId(a: string, b: string): boolean {
  if (a.length !== b.length) return a.length > b.length
  return a > b
}
