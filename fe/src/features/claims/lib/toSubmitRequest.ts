import type { ClaimSigningDocument, ClaimSubmitRequest } from '@/features/claims/model/types'

/**
 * 발급받은 문서와 서명으로 접수 요청을 만든다.
 *
 * 🔴 **`eventId` 만 문서에서 가져오지 않는다.** 문서의 `message.eventId` 는 **온체인 번호**이고
 * 접수 요청이 받는 것은 **DB 기본키**다. 여기서 문서 값을 쓰면 서버가 그 번호로 우리 DB 를
 * 뒤지다 404 를 낸다 — 베팅(`features/bets/lib/toSubmitRequest.ts`)이 같은 이유로 같은 모양이다.
 *
 * 나머지 둘은 서명 대상 그대로여야 한다. 화면이 자기 상태값으로 다시 채우면 서명한 것과
 * 보내는 것이 어긋나고, 서버는 400 으로 막지만 원인은 화면에 보이지 않는다.
 */
export function toSubmitRequest(
  eventId: string,
  document: ClaimSigningDocument,
  signature: string,
): ClaimSubmitRequest {
  return {
    eventId,
    nonce: document.message.nonce,
    deadline: document.message.deadline,
    signature,
  }
}

