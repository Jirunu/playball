import type {
  BetIntentRequest,
  BetReceipt,
  BetSigningDocument,
  BetSubmitRequest,
} from '@/features/bets/model/types'

/**
 * 화면이 호출하는 유일한 베팅 경계.
 *
 * 두 메서드가 **한 동작의 앞뒤**다 — 발급받고, 서명하고(지갑), 접수한다. 서명은 이 포트에
 * 없다. 지갑 호출은 `features/wallet` 소관이고, 화면이 그 사이를 잇는다
 * (S15P21A503-331·333).
 *
 * **둘 다 `AbortSignal` 을 받지 않는다.** 접수는 끊어도 서버 처리가 취소되지 않아서이고,
 * 발급은 저장하는 것이 없지만 중간을 끊을 자리가 없어서다.
 */
export interface BetsAdapter {
  /** ① 지갑이 서명할 문서를 받는다. 서버에 저장되는 것이 없다. */
  createIntent(request: BetIntentRequest): Promise<BetSigningDocument>
  /** ③ 서명을 실어 접수한다. 포인트가 즉시 차감된다. */
  placeBet(request: BetSubmitRequest): Promise<BetReceipt>
}
