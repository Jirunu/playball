// 상태값. ERD v4.3 은 이 값들을 String @db.VarChar 로 저장하고 Prisma enum 도
// CHECK 제약도 걸지 않는다. 즉 'CONFIRMD' 같은 오타를 막는 곳은 이 파일뿐이다.
//
// TypeScript `enum` 을 쓰지 않는다 — fe 가 erasableSyntaxOnly 를 켜 두었고,
// TS enum 은 런타임 코드를 만들어내므로 그 플래그와 함께 쓸 수 없다.
// `as const` 배열 + 인덱스 유니온이 fe 의 기존 스타일과도 같다.
//
// 상수 이름에 대상 접두사를 붙인 이유: 값이 서로 겹친다.
// CONFIRMED 는 Bet 과 TxBatch 양쪽에, FAILED 는 TxBatch 와 PointTransaction 양쪽에 있다.

/**
 * 베팅 이벤트.
 *
 * CLOSED 는 **체인 로그가 없는 유일한 상태**다. 화면 마감(closesAt − 여유 상수)이 지나면
 * 마감 잡이 전이시킨다. 그래서 이 목록은 컨트랙트 ABI 에서 유도할 수 없다.
 *
 * 전이: OPEN → CLOSED → SETTLED / CANCELLED, OPEN → CANCELLED
 * SETTLED 이후로 되돌리는 경로는 컨트랙트에 함수 자체가 없다.
 */
export const BETTING_EVENT_STATUSES = [
  'OPEN',
  'CLOSED',
  'SETTLED',
  'CANCELLED',
] as const;
export type BettingEventStatus = (typeof BETTING_EVENT_STATUSES)[number];

/**
 * 베팅 한 건. **3종뿐이다** — 합의 가이드 §9 가 "FE는 3종만 안다" 로 못 박았다.
 *
 * 운송 중간 상태(편성·제출·채굴)는 여기 없다 — batchId 로 tx_batches 를 조인해 파생한다.
 *
 * **만료도 REJECTED 다.** 별도 상태를 두지 않는다(가이드 D5).
 *   deadline 경과 → 릴레이어가 REJECTED + 잔액 복구
 *   온체인 BetRejected 로그 → 인덱서가 REJECTED + failReason
 * 둘의 근거는 다르지만 사용자에게는 똑같이 "안 들어갔다" 이고, 구분이 필요하면
 * failReason 이 한다. 화면에 상태를 하나 더 노출할 이유가 없다.
 */
export const BET_STATUSES = ['QUEUED', 'CONFIRMED', 'REJECTED'] as const;
export type BetStatus = (typeof BET_STATUSES)[number];

/** 포인트 원장의 방향. 1:1 고정 환율이라 금액 변환은 없다. */
export const POINT_DIRECTIONS = ['CHARGE', 'WITHDRAW'] as const;
export type PointDirection = (typeof POINT_DIRECTIONS)[number];

/**
 * 포인트 원장 상태 전체 집합.
 *
 * **값 하나가 방향에 종속된다** — PAID 는 CHARGE 에만, BURNED 는 WITHDRAW 에만 나온다.
 * 충전은 결제(오프체인) → mint(온체인), 인출은 burn(온체인) → 지급(오프체인)으로
 * 순서가 반대라서 중간 단계의 이름이 다르다.
 *
 * 방향과 함께 다룰 때는 이 목록이 아니라 PointTransactionState 를 쓴다.
 */
export const POINT_TRANSACTION_STATUSES = [
  'REQUESTED',
  'PAID',
  'BURNED',
  'COMPLETED',
  'FAILED',
] as const;
export type PointTransactionStatus =
  (typeof POINT_TRANSACTION_STATUSES)[number];

/** 충전: 신청 → 결제 완료 → 민팅 확정 / 실패 */
export const CHARGE_STATUSES = [
  'REQUESTED',
  'PAID',
  'COMPLETED',
  'FAILED',
] as const;
export type ChargeStatus = (typeof CHARGE_STATUSES)[number];

/** 인출: 신청 → 소각 확정 → 지급 완료 / 실패 */
export const WITHDRAW_STATUSES = [
  'REQUESTED',
  'BURNED',
  'COMPLETED',
  'FAILED',
] as const;
export type WithdrawStatus = (typeof WITHDRAW_STATUSES)[number];

/**
 * 방향과 상태를 함께 다룰 때 쓴다. CHARGE + BURNED 처럼 있을 수 없는 조합을 타입이 막는다.
 * 목록 두 개를 각자 검사하는 것보다 이쪽이 호출부에서 잘못 쓸 여지가 적다.
 */
export type PointTransactionState =
  | { direction: 'CHARGE'; status: ChargeStatus }
  | { direction: 'WITHDRAW'; status: WithdrawStatus };

/**
 * 배치 운송. 릴레이어 내부 상태이고 화면에 나가지 않는다.
 *
 * 전이: BUILDING → SUBMITTED → MINED → CONFIRMED, 어느 단계에서든 → FAILED
 * FAILED 배치의 정상 건은 새 배치로 재편성된다(원장 줄의 batchId 갱신).
 */
export const TX_BATCH_STATUSES = [
  'BUILDING',
  'SUBMITTED',
  'MINED',
  'CONFIRMED',
  'FAILED',
] as const;
export type TxBatchStatus = (typeof TX_BATCH_STATUSES)[number];

/**
 * 응모 이벤트. 전면 오프체인이라 체인 로그도 지연 구간도 없다.
 *
 * 전이: OPEN → CLOSED → DRAWN
 * 난수는 CLOSED 이후에만 생성한다 — 결과를 보고 명단을 짜맞추지 못하게 하는 순서 강제다.
 */
export const RAFFLE_EVENT_STATUSES = ['OPEN', 'CLOSED', 'DRAWN'] as const;
export type RaffleEventStatus = (typeof RAFFLE_EVENT_STATUSES)[number];
