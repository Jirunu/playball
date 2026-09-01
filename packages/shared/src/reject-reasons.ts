// 배치 베팅의 항목별 거절 사유.
//
// 컨트랙트는 묶음 중 한 건이 실패해도 되돌리지 않고, 거절 로그를 남긴 뒤 다음 항목으로
// 넘어간다(S15P21A503-184). 인덱서가 그 로그를 받아 사유를 기록하고(-189), 화면이 문구를 띄운다.
//
// ⚠️ **온체인 숫자 코드 ↔ 이 문자열의 매핑은 아직 없다.** 컨트랙트가 사유를 uint8 로 방출할
// 예정이고 그 번호는 S15P21A503-184 가 정한다. 번호가 확정되면 이 파일에 매핑을 추가한다.
// 지금 임의로 번호를 붙이면 컨트랙트와 어긋난 채로 화면까지 흘러간다.

/**
 * 사유 코드. `bets.failReason VarChar(255)` 에 이 문자열이 저장된다.
 *
 * 목록은 -184 가 "각각 사유 코드로 구분한다" 고 명시한 네 가지다.
 *
 * 만료(deadline 초과)는 여기 없다 — 체인에 도달하지 못한 건이라 거절 로그가 없다.
 * 다만 상태는 같은 REJECTED 이고(가이드 D5), 릴레이어가 failReason 에 만료를 적는다.
 * 그 문구는 온체인 사유가 아니므로 이 표에 넣지 않는다.
 */
export const REJECT_REASONS = [
  'EVENT_CLOSED',
  'AMOUNT_OUT_OF_RANGE',
  'DUPLICATE_BET',
  'INSUFFICIENT_BALANCE',
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

/**
 * 화면 문구. 사용자에게 "왜 내 베팅이 안 들어갔는지" 를 알려주는 문장이다.
 *
 * 코드와 같은 파일에 두는 이유: 사유를 추가하면서 문구를 빼먹는 일을 타입이 막는다
 * (Record 라서 키가 하나 빠지면 컴파일이 실패한다).
 */
export const REJECT_REASON_MESSAGES: Record<RejectReason, string> = {
  EVENT_CLOSED: '마감된 이벤트입니다. 베팅이 처리되지 않았습니다.',
  AMOUNT_OUT_OF_RANGE: '베팅 금액이 허용 범위를 벗어났습니다.',
  DUPLICATE_BET: '이미 이 이벤트에 참여했습니다.',
  INSUFFICIENT_BALANCE: '보유 포인트가 부족합니다.',
};
