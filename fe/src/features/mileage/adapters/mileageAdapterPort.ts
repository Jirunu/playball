import type { MileageGrantsPage, MileageGrantsQuery } from '@/features/mileage/model/types'

/**
 * 화면이 호출하는 유일한 마일리지 경계.
 *
 * **적립만 있다.** 차감 원장을 두지 않기로 확정했으므로(ADR-0008) 쓴 내역을 돌려줄 API 가
 * 없다 — 나간 쪽은 응모 이력(`GET /users/{userId}/entries`)이 수량과 단가로 보여준다. 그쪽 화면은
 * `2.x` 소관이라 여기 포트에 넣지 않는다.
 *
 * **잔액도 여기 없다.** 정본은 `GET /users/{userId}` 의 `mileageBalance` 이고 `features/auth` 가
 * 읽는다.
 * 두 곳이 잔액을 말하면 한쪽만 갱신되는 순간이 생긴다.
 */
export interface MileageAdapter {
  /** 적립 최신순 한 쪽. 조회라서 `AbortSignal` 을 받는다. */
  getGrants(
    userId: string,
    query: MileageGrantsQuery,
    signal?: AbortSignal,
  ): Promise<MileageGrantsPage>
}
