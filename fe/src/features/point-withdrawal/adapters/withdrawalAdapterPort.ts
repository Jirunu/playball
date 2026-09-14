import type {
  MyWithdrawalsPage,
  MyWithdrawalsQuery,
  WithdrawalReceipt,
  WithdrawIntentRequest,
  WithdrawSigningDocument,
  WithdrawSubmitRequest,
} from '@/features/point-withdrawal/model/types'

/**
 * 화면이 호출하는 유일한 인출 경계.
 *
 * 세 메서드가 **한 동작의 앞뒤**다 — 발급받고, 서명하고(지갑), 접수하고, 확정을 지켜본다.
 * 서명은 이 포트에 없다. 지갑 호출은 `features/wallet` 소관이고 화면이 그 사이를 잇는다.
 *
 * `AbortSignal` 은 조회만 받는다 (코드 규칙 9) — 접수는 끊어도 서버 처리가 취소되지 않고,
 * 발급은 저장하는 것이 없지만 중간을 끊을 자리가 없다.
 */
export interface WithdrawalAdapter {
  /** ① 지갑이 서명할 문서를 받는다. 서버에 저장되는 것이 없다. */
  createIntent(request: WithdrawIntentRequest): Promise<WithdrawSigningDocument>
  /**
   * ③ 서명을 실어 접수한다. 금액이 곧바로 묶인다 — 차감이 아니라 예약이다.
   * 잔액이 실제로 주는 것은 ④ 의 소각 확정 하나뿐이다 (S15P21A503-355).
   */
  requestWithdrawal(request: WithdrawSubmitRequest): Promise<WithdrawalReceipt>
  /** ④ 소각 확정 여부 확인. 조회라서 `AbortSignal` 을 받는다. */
  getWithdrawal(userId: string, id: string, signal?: AbortSignal): Promise<WithdrawalReceipt>
  /** 내 인출 내역. 조회라서 `AbortSignal` 을 받는다 (S15P21A503-350). */
  getWithdrawals(
    userId: string,
    query: MyWithdrawalsQuery,
    signal?: AbortSignal,
  ): Promise<MyWithdrawalsPage>
}
