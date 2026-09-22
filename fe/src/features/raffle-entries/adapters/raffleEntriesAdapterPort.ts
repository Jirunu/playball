import type {
  MyRaffleEntriesPage,
  MyRaffleEntriesQuery,
} from '@/features/raffle-entries/model/types'

/**
 * 화면이 호출하는 유일한 내 응모 내역 경계.
 *
 * **메서드가 하나다.** 응모를 넣는 것(`POST /raffle-events/{id}/entries`)은 대상 이벤트가
 * 주어라 `features/raffle-events` 포트에 남는다 — 조회만 사용자 하위로 온다. 두 포트가
 * 같은 동작을 나눠 갖지 않는다.
 *
 * **잔액이 여기 없다.** 정본은 `GET /users/{userId}` 의 `mileageBalance` 이고 `features/auth`
 * 가 읽는다. 두 곳이 잔액을 말하면 한쪽만 갱신되는 순간이 생긴다.
 */
export interface RaffleEntriesAdapter {
  /** 내 응모 최신순 한 쪽. 조회라서 `AbortSignal` 을 받는다. */
  getMyEntries(
    userId: string,
    query: MyRaffleEntriesQuery,
    signal?: AbortSignal,
  ): Promise<MyRaffleEntriesPage>
}
