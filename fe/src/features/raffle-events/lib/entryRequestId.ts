// 응모 투입의 멱등키를 만들고 보관한다. React 에 기대지 않는 순수 함수 둘이다.
//
// 🔴 **키는 제출 시도가 아니라 "투입 의도" 단위다.**
//
// 네트워크가 끊겨 응답을 못 받은 사용자가 다시 누르면, 앞선 요청이 서버에 도달했는지 화면은
// 알 수 없다. 그때 **같은 키**를 보내면 서버가 앞선 결과를 그대로 돌려주고 차감은 한 번만
// 일어난다. 새 키를 만들면 **두 번 차감된다.**
//
// 반대로 사용자가 수량을 바꾸면 그것은 다른 의도다. 같은 키로 다른 수량을 보내면 서버가
// 409 로 막는다(`REQUEST_ID_REUSED`).

import { randomUuid } from '@/app/uuid'

/**
 * 의도 하나를 가리키는 키. 이벤트와 수량이 같으면 같은 의도다.
 *
 * 화면이 **렌더 중에** 이 값을 만들어 실패 상태의 키와 대조한다(재시도 판정). `useRef` 를
 * 렌더에서 읽으면 React 가 갱신을 보장하지 않으므로, 키는 상태에 담고 여기서 다시 만든다.
 */
export function entryIntentKey(raffleEventId: string, quantity: number): string {
  return `${raffleEventId}|${quantity}`
}

/**
 * 지금 쥐고 있는 멱등키. **컴포넌트가 `useRef` 로 들고 있는 값**이다.
 *
 * `useState` 로 두지 않는 이유는 이 값이 화면에 그려지지 않기 때문이다. 상태로 두면 키를
 * 새로 만들 때마다 렌더가 한 번 더 돈다.
 */
export type EntryIntent = { key: string; requestId: string }

/**
 * 이 투입에 쓸 멱등키를 정한다.
 *
 * 앞서 쥔 키가 **같은 의도**의 것이면 그대로 쓴다(재시도). 다르면 새로 만든다.
 *
 * 키는 `@/app/uuid` 의 `randomUuid()` 로 만든다 — `uuid` 같은 의존성을 추가하지 않는다.
 * `crypto.randomUUID()` 를 직접 부르지 **않는다**: 그건 보안 컨텍스트에서만 존재하는데
 * 배포 주소가 평문 `http` 라 거기서는 `TypeError` 다 (S15P21A503-551).
 *
 * @param held 지금 쥐고 있는 값. 없으면 `null`
 * @param raffleEventId 대상 이벤트
 * @param quantity 넣을 엔트리 수
 * @returns 이번에 쓸 의도. **호출자가 다시 쥐어야 한다** — 이 함수는 상태를 갖지 않는다
 */
export function resolveEntryIntent(
  held: EntryIntent | null,
  raffleEventId: string,
  quantity: number,
): EntryIntent {
  const key = entryIntentKey(raffleEventId, quantity)

  if (held !== null && held.key === key) return held

  return { key, requestId: randomUuid() }
}
