import type {
  WithdrawSigningDocument,
  WithdrawSubmitRequest,
} from '@/features/point-withdrawal/model/types'

/**
 * 발급받은 문서와 서명으로 접수 요청을 만든다.
 *
 * **네 값이 전부 서명한 문서에서 온다.** 화면이 자기 상태값(입력한 금액)으로 다시 채우면,
 * 서명 창이 열려 있는 사이 값이 바뀌었을 때 **서명한 것과 보내는 것이 어긋난다** — 서버가
 * 400(`SIGNATURE_INVALID`)으로 막지만 원인은 화면에 보이지 않는다.
 *
 * 값을 다듬지 않는다. `amount`·`nonce`·`deadline` 은 서명 대상 그대로여야 한다.
 * 베팅(`features/bets/lib/toSubmitRequest.ts`)에는 요청에서 가져오는 `eventId` 가 하나
 * 있었지만, 인출은 이벤트와 무관해서 그런 값이 없다.
 */
export function toSubmitRequest(
  document: WithdrawSigningDocument,
  signature: string,
): WithdrawSubmitRequest {
  return {
    amount: document.message.amount,
    nonce: document.message.nonce,
    deadline: document.message.deadline,
    signature,
  }
}
