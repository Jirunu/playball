import type {
  BetIntentRequest,
  BetSigningDocument,
  BetSubmitRequest,
} from '@/features/bets/model/types'

/**
 * 발급받은 문서와 서명으로 접수 요청을 만든다.
 *
 * **`eventId` 만 요청값에서 오고 나머지는 전부 서명한 문서에서 가져온다.**
 *
 *   · `request.eventId`         → DB 기본키. 접수 API 가 받는 값
 *   · `document.message.eventId` → **온체인 이벤트 번호.** 접수에 실으면 404 가 난다
 *
 * 나머지를 문서에서 꺼내는 이유는 **서명한 것과 보내는 것이 어긋나지 않게** 하기 위해서다.
 * 화면이 자기 상태값으로 다시 채우면, 사용자가 서명 창을 띄운 사이 금액을 고쳤을 때 서명과
 * 요청이 달라진다 — 서버가 400(SIGNATURE_INVALID)으로 막지만 원인은 화면에 보이지 않는다.
 *
 * 값을 다듬지 않는다. `nonce`·`deadline` 은 서명 대상 그대로여야 한다.
 */
export function toSubmitRequest(
  request: BetIntentRequest,
  document: BetSigningDocument,
  signature: string,
): BetSubmitRequest {
  return {
    eventId: request.eventId,
    optionIndex: document.message.optionIndex,
    amount: document.message.amount,
    nonce: document.message.nonce,
    deadline: document.message.deadline,
    signature,
  }
}
