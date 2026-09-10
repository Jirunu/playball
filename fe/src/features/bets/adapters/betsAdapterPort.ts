import type {
  BetIntentRequest,
  BetReceipt,
  BetSigningDocument,
  BetSubmitRequest,
  MyBetsPage,
  MyBetsQuery,
  PayoutQuote,
  PayoutQuoteQuery,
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
  /**
   * ⓪ 이 금액을 걸면 얼마 받는지 묻는다. **접수 흐름 밖의 조회다** — 부르지 않아도 베팅은
   * 성립하고, 아무것도 저장되지 않는다.
   *
   * **조회라서 `AbortSignal` 을 받는다** (`getMyBets` 와 같은 편). 금액을 고칠 때마다
   * 불리므로 이전 요청을 끊을 자리가 실제로 있다.
   *
   * ⚠️ **걸 수 있는지를 답하지 않는다.** 잔액도 중복 참여도 보지 않는다 — 그 판정은
   * `createIntent` 몫이다.
   */
  getPayoutQuote(query: PayoutQuoteQuery, signal?: AbortSignal): Promise<PayoutQuote>
  /** ① 지갑이 서명할 문서를 받는다. 서버에 저장되는 것이 없다. */
  createIntent(request: BetIntentRequest): Promise<BetSigningDocument>
  /** ③ 서명을 실어 접수한다. 금액이 곧바로 묶인다 — 차감이 아니라 예약이다. */
  placeBet(request: BetSubmitRequest): Promise<BetReceipt>
  /**
   * 내 참가 내역. **조회라서 `AbortSignal` 을 받는다** — 위 둘과 반대다.
   *
   * ⚠️ 붙일 엔드포인트가 아직 없다(`fe/docs/api/my-bets.md`). 목업만 실제 데이터를 낸다.
   */
  getMyBets(userId: string, query: MyBetsQuery, signal?: AbortSignal): Promise<MyBetsPage>
}
