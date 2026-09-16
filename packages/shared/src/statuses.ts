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

/**
 * 사용자 역할. **상태가 아니라 역할이지만 이 파일에 둔다** — 머리말의 자격(ERD 가
 * `String @db.VarChar` 로 저장하고 Prisma enum 도 CHECK 제약도 걸지 않는다)에 정확히
 * 맞기 때문이다. `users.role` 은 `VarChar(20)` 이고 기본값은 `'USER'` 다.
 *
 * 🔴 **이 배열의 순서에 의미를 싣지 마라.** 인가 판정을 `USER_ROLES[1]` 처럼 인덱스로
 * 쓰면, 누군가 목록을 재정렬했을 때 관리자 가드가 조용히 일반 사용자를 통과시킨다.
 * 특정 역할을 가리킬 때는 `const ADMIN_ROLE: UserRole = 'ADMIN'` 처럼 **타입으로** 쓴다.
 */
export const USER_ROLES = ['USER', 'ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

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
 * 전이: BUILDING → SUBMITTED, 어느 단계에서든 → FAILED
 * FAILED 배치의 정상 건은 새 배치로 재편성된다(원장 줄의 batchId 갱신).
 *
 * ## 🔴 `SUBMITTED` 가 성공 경로의 **종착**이다
 *
 * 배치가 온체인에서 성공해도 이 값은 더 나아가지 않는다. 릴레이어가 **상태**를 쓰는 곳은
 * 넷뿐이고(`relayer.service.ts` 의 `create`→BUILDING, SUBMITTED, FAILED 둘),
 * `recoverStaleSubmittedBatches` 는 영수증이 없거나 revert 일 때만 **상태를** 바꾼다.
 *
 * ⚠️ 성공 영수증에는 `tx_batches.blockNumber` 만 기록한다(S15P21A503-448). **상태는 그대로
 * `SUBMITTED` 다.** 그 값은 복구 루틴이 *"더 볼 것이 없다"* 를 표시해 같은 배치를 매 틱 다시
 * 조회하지 않게 하는 용도이고(감사 RLY-01), **성공 판정이 아니다.**
 *
 * 그래서 `SUBMITTED` 는 *"체인에 보냈다"* 까지만 뜻한다. 채굴됐는지 아직 인플라이트인지는
 * 이 컬럼으로 구분되지 않는다.
 *
 * **배치 상태로 전송 성공을 판정하지 마라.** 확정 신호는 인덱서가 `BetPlaced` 를 보고
 * 올리는 `bets.CONFIRMED` 다. S15P21A503-368 에서 `tx_batches` 가 `CONFIRMED` 가 되기를
 * 기다리다 도달 불가능한 조건에 걸렸다 — 그때는 이 목록에 `MINED`·`CONFIRMED` 가
 * **쓰는 코드 없이** 선언돼 있었다(S15P21A503-423 이 제거).
 *
 * ⚠️ **이 목록에 값을 늘리려면 그 값을 실제로 쓰는 코드를 함께 넣어라.** 선언만 늘리면
 * 다음 사람이 또 도달 불가능한 상태를 기다린다.
 */
export const TX_BATCH_STATUSES = ['BUILDING', 'SUBMITTED', 'FAILED'] as const;
export type TxBatchStatus = (typeof TX_BATCH_STATUSES)[number];

/**
 * 응모 이벤트. 전면 오프체인이라 체인 로그도 지연 구간도 없다.
 *
 * 전이: OPEN → CLOSED → DRAWN
 * 난수는 CLOSED 이후에만 생성한다 — 결과를 보고 명단을 짜맞추지 못하게 하는 순서 강제다.
 */
export const RAFFLE_EVENT_STATUSES = ['OPEN', 'CLOSED', 'DRAWN'] as const;
export type RaffleEventStatus = (typeof RAFFLE_EVENT_STATUSES)[number];

/**
 * KBO 경기 자체의 상태. **베팅 이벤트의 상태와 다른 축이다** (S15P21A503-488).
 *
 * 취소된 경기에 아직 `OPEN` 인 이벤트가 붙어 있는 조합이 실제로 성립하고,
 * 그 조합을 찾아내는 것이 S15P21A503-495 다. 두 상태를 하나로 합치면 그 대조가 사라진다.
 *
 * 값은 스크래퍼(`ai/kbo-scraper/schedule_server.py`)가 주는 한글 3종에 1:1 대응한다 —
 * `예정`·`완료`·`취소`. 한글을 그대로 저장하지 않는 것은 다른 상태 컬럼과 형태를 맞추기
 * 위해서이고, **변환은 일정 수집 잡(S15P21A503-490)이 한다.**
 *
 * 전이는 스크래퍼가 말하는 대로 따라간다 — 우리가 판단해서 옮기는 상태가 아니다.
 * 우천 취소분은 `CANCELLED` 로 남고 재편성 경기가 다른 날짜에 새 줄로 생긴다.
 */
export const KBO_GAME_STATUSES = [
  'SCHEDULED',
  'FINISHED',
  'CANCELLED',
] as const;
export type KboGameStatus = (typeof KBO_GAME_STATUSES)[number];
