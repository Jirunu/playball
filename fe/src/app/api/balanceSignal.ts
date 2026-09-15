// 사용자의 포인트·마일리지가 바뀌었다는 사실만 알린다. 어느 화폐가 얼마나 바뀌었는지는
// 싣지 않는다 — 듣는 쪽이 정본(`GET /users/:userId`)을 다시 읽으면 되고, 여기서 금액을
// 나르기 시작하면 이 파일이 도메인을 알게 된다. unauthorizedSignal.ts 와 같은 이유로
// app/api/ 에 둔다.
//
// 🔴 **잔액을 바꾸는 어댑터는 이 함수를 반드시 부른다.** 빠뜨려도 아무도 알려주지 않고,
// 헤더 값만 조용히 낡는다. 막을 기계적 장치가 없어서 여기 목록을 남긴다.
//
// 지금 부르는 곳 (성공했을 때만):
// - features/point-charge/adapters/chargeAdapter        — 충전
// - features/point-withdrawal/adapters/withdrawalAdapter — 인출 신청
// - features/bets/adapters/betsAdapter                   — 베팅 접수
// - features/claims/adapters/claimsAdapter               — 수령 접수
// - features/raffle-events/adapters/raffleEventsAdapter  — 응모 투입 (마일리지)
//
// 부르지 **않는** 곳:
// - client.ts. 응답을 보고 자동으로 보내려면 어떤 경로가 잔액을 바꾸는지 알아야 하고, 그
//   순간 공용 HTTP 계층이 도메인을 알게 된다 (fe/AGENTS.md · S15P21A503-517).
// - 관리자 동작(정산·취소). 바뀌는 것은 참가자의 잔액이고 관리자 자신의 것이 아니다.
//
// 한 탭 안에서만 동작한다 (EventTarget). 다른 탭에는 알리지 않는다 — 잔액은 세션 만료와
// 달리 다른 탭이 즉시 알아야 하는 값이 아니다 (S15P21A503-604).

const target = new EventTarget()

const EVENT_NAME = 'balance-changed'

/**
 * 잔액이 바뀌었을 수 있다고 알린다.
 *
 * ⚠️ **바뀐 뒤가 아니라 접수 뒤에 부른다.** 충전·베팅·수령·인출은 온체인 확정이 비동기라
 * 이 시점의 값이 최종이 아닐 수 있다(예약분만 반영된다). 확정까지 따라가는 것은 별개
 * 작업이고, 접수 시점에 한 번 갱신하는 것이 영영 안 바뀌는 것보다 낫다.
 */
export function notifyBalanceChanged(): void {
  target.dispatchEvent(new Event(EVENT_NAME))
}

/** 구독한다. 돌려받은 함수를 부르면 해제된다 (effect cleanup 에 그대로 넘길 수 있다). */
export function onBalanceChanged(listener: () => void): () => void {
  target.addEventListener(EVENT_NAME, listener)
  return () => target.removeEventListener(EVENT_NAME, listener)
}
