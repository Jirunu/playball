import type {
  ClaimIntentRequest,
  ClaimSigningDocument,
  ClaimSubmitRequest,
  ClaimTxReceipt,
  MyClaim,
} from '@/features/claims/model/types'

/**
 * 화면이 호출하는 유일한 수령 경계.
 *
 * 세 메서드가 **한 동작의 앞뒤**다 — 발급받고, 서명하고(지갑), 접수하고, 확정을 지켜본다.
 * 서명은 이 포트에 없다. 지갑 호출은 `features/wallet` 소관이고 화면이 그 사이를 잇는다.
 *
 * **목록(`GET /users/{userId}/claims`)은 여기 없다.** 내 참가 내역이 이미 그 응답을 읽고 있고
 * (`features/bets`), 같은 응답을 두 파서가 읽으면 필드가 바뀔 때 한쪽만 고쳐진다.
 *
 * `AbortSignal` 은 조회만 받는다 (코드 규칙 9).
 */
export interface ClaimsAdapter {
  /** ① 지갑이 서명할 문서를 받는다. 서버에 저장되는 것이 없다. */
  createIntent(request: ClaimIntentRequest): Promise<ClaimSigningDocument>
  /** ③ 서명을 실어 접수한다. **수령 완료가 아니라 접수증이 돌아온다.** */
  submitClaim(request: ClaimSubmitRequest): Promise<ClaimTxReceipt>
  /** ④ 지급 확정 여부 확인. 조회라서 `AbortSignal` 을 받는다. */
  getClaim(userId: string, eventId: string, signal?: AbortSignal): Promise<MyClaim>
}
