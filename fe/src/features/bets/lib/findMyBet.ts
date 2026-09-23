import { betsAdapter } from '@/features/bets/adapters/betsAdapter'
import type { BetStatus, MyBet } from '@/features/bets/model/types'

/**
 * 한 번에 훑는 내 베팅 수. 목록 API 의 `size` 상한이 100 이고, 한 경기에 한 번만 걸 수
 * 있으므로(`@@unique([eventId, walletAddress])`) **서로 다른 100경기**를 본다.
 *
 * 두 번 부르지 않는다. 101번째보다 오래된 베팅은 못 찾지만, 그때는 아래대로 "못 찾음" 으로
 * 떨어져 **오늘과 같은 동작**(제출 후 409)이 된다 — 진입을 느리게 만들 값어치가 없다.
 */
const LOOKUP_SIZE = 100

/**
 * 이 경기에 내가 이미 건 베팅을 찾는다 (S15P21A503-647).
 *
 * 이벤트 상세가 부른다 — 인라인 베팅이 막을지 정할 때와, 내가 건 카드를 칠할 때
 * (S15P21A503-909). 그래서 상태만이 아니라 **찾은 줄을 통째로** 돌려준다. 아래 두 🔴 가 이
 * 함수의 본론이다.
 *
 * 🔴 **권한 판정이 아니라 편의다.** 조회가 실패하거나(네트워크·401·5xx) 목록에서 못 찾으면
 * `null` 을 준다 — **막지 않는다.** 막는 쪽으로 기울이면 *베팅한 적 없는 사용자가 베팅을 못
 * 하게 된다.* 안 막았을 때의 최악은 오늘과 같다: 제출하면 서버가 409 로 잡는다.
 *
 * 🔴 **거부하지 않는다.** 호출부가 진입 조회(`Promise.all`)에 이것을 합류시킨다 — 여기서
 * 거부하면 목록 조회 한 번 실패에 **베팅 화면 전체가 오류 화면이 된다.**
 */
export async function findMyBet(
  userId: string,
  eventId: string,
  signal?: AbortSignal,
): Promise<MyBet | null> {
  try {
    const page = await betsAdapter.getMyBets(userId, { page: 1, size: LOOKUP_SIZE }, signal)
    // 목록의 eventId 는 파서가 문자열로 맞춰 둔 이벤트 DB 기본키다(`betsApi.ts`).
    return page.items.find((item) => item.eventId === eventId) ?? null
  } catch {
    return null
  }
}

/**
 * 이미 걸어서 되돌릴 수 없는 베팅인가 (S15P21A503-647).
 *
 * 🔴 **REJECTED 는 제외한다.** 체인에 들어가지 않았고 예약도 풀린 상태라 **다시 걸 수
 * 있다** — 잠그면 정상 사용자를 막는다.
 *
 * 규칙을 여기 한 곳에 둔다 (S15P21A503-909). 베팅 폼의 잠금과 카드 칠하기가 각자 적으면
 * 거절된 베팅이 한쪽에서만 "건 것" 으로 보인다.
 */
export function isPlacedBet(status: BetStatus): boolean {
  return status !== 'REJECTED'
}
