import type {
  PointTransactionsPage,
  PointTransactionsQuery,
  ChargeRequest,
  ChargeResult,
} from '@/features/point-charge/model/types'

/**
 * 화면이 호출하는 유일한 충전 경계.
 *
 * **메서드가 하나뿐인 것이 의도다.** 지금은 모킹 PG 결과를 서버에 알리는 흐름이지만, 제품
 * 개념은 "지갑의 코인을 포인트로 충전" 이다. 나중에 컨트랙트 `deposit()` 으로 바뀌면
 * MetaMask 트랜잭션을 보내는 구현이 **이 자리에 들어오고 화면은 거의 그대로 쓴다**
 * (ADR-0005 부록 · S15P21A503-287 계획서).
 *
 * 생성이라 `AbortSignal` 을 받지 않는다.
 */
export interface ChargeAdapter {
  charge(request: ChargeRequest): Promise<ChargeResult>
  /** 확정 여부 확인. 조회라서 AbortSignal 을 받는다 (S15P21A503-288). */
  getCharge(id: string, signal?: AbortSignal): Promise<ChargeResult>
  /**
   * 내 포인트 원장. **충전과 인출이 함께 온다** — 이름이 `getCharges` 가 아닌 이유다
   * (S15P21A503-401). 조회라서 `AbortSignal` 을 받는다 (S15P21A503-289).
   */
  getPointTransactions(
    userId: string,
    query: PointTransactionsQuery,
    signal?: AbortSignal,
  ): Promise<PointTransactionsPage>
}
