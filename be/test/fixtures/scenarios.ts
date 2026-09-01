import {
  BETTOR_A,
  BETTOR_B,
  betPlaced,
  betRejected,
  burned,
  claimed,
  eventCancelled,
  eventCreated,
  eventSettled,
  minted,
  refunded,
  withdrawn,
  type ChainEventFixture,
} from './chain-events';

// 이벤트 한 생애를 순서대로 담은 시나리오.
//
// **낱개 이벤트 9종으로는 핸들러를 시험할 수 없다.** 핸들러는 앞선 이벤트가 만든 프로젝션
// 위에서 동작한다 — BetPlaced 핸들러는 EventCreated 가 만든 이벤트 행을 전제하고,
// Claimed 핸들러는 EventSettled 가 정한 수령액을 전제한다. 그래서 시퀀스로 낸다.
//
// 반환 순서 = 체인에서 나오는 순서다. 목 어댑터에 순서대로 emit 하면 된다.

/** 유닉스 초. 값이 고정이라 테스트가 시간에 흔들리지 않는다. */
const CLOSES_AT = 1_767_225_600; // 2026-01-01T00:00:00Z

/**
 * 금액 규약 — 합이 맞는 숫자를 쓴다.
 *
 * `EventSettled` 의 totalPool·winnerPool·rake 가 서로 안 맞으면 핸들러 테스트가 **말이 안 되는
 * 값**을 검증하게 된다. 그래서 여기 숫자는 서로 유도된다.
 *
 * ⚠️ **정산 산식 자체는 여기서 정의하지 않는다.** 산식 검증은 `packages/test-vectors` 의
 *    payout 벡터와 S15P21A503-194 소관이다. 여기서는 "합이 맞는다" 까지만 지킨다.
 */
const BET_A = 300n; // BETTOR_A → 선택지 0
const BET_B = 700n; // BETTOR_B → 선택지 1
const TOTAL_POOL = BET_A + BET_B; // 1000
const RAKE = (TOTAL_POOL * 5n) / 100n; // 50 — 수수료 5%

/**
 * 정상 — 생성부터 수령까지.
 *
 * 선택지 0 이 이겨서 BETTOR_A 가 전액(수수료 제외)을 가져간다.
 * 승자가 한 명이므로 수령액 = totalPool − rake 다.
 */
export function normalScenario(eventId = 1n): ChainEventFixture[] {
  const winnerPool = BET_A; // 선택지 0 에 걸린 금액 합
  const payout = TOTAL_POOL - RAKE; // 950

  return [
    eventCreated({
      eventId,
      closesAt: CLOSES_AT,
      optionCount: 2,
      minBet: 100,
      maxBet: 1000,
    }),
    betPlaced({
      eventId,
      bettor: BETTOR_A,
      optionIndex: 0,
      amount: BET_A,
      nonce: 1001,
    }),
    betPlaced({
      eventId,
      bettor: BETTOR_B,
      optionIndex: 1,
      amount: BET_B,
      nonce: 1002,
    }),
    eventSettled({
      eventId,
      winningOptionIndex: 0,
      totalPool: TOTAL_POOL,
      winnerPool,
      rake: RAKE,
    }),
    claimed({ eventId, user: BETTOR_A, amount: payout }),
  ];
}

/**
 * 거절 — 한 배치에서 하나는 통과하고 하나는 거절된다.
 *
 * **배치는 한 건이 실패해도 되돌리지 않는다**(합의 가이드 §4-5). 그래서 BetPlaced 와
 * BetRejected 가 **같은 트랜잭션**에 담겨 나오고, logIndex 로만 구분된다.
 * 이 성질을 픽스처가 표현하지 않으면 "배치 중 일부 실패" 를 시험할 수 없다.
 */
export function rejectedScenario(eventId = 2n): ChainEventFixture[] {
  const batchTx = '0x'.padEnd(66, 'c');

  return [
    eventCreated({
      eventId,
      closesAt: CLOSES_AT,
      optionCount: 2,
      minBet: 100,
      maxBet: 1000,
    }),
    betPlaced(
      {
        eventId,
        bettor: BETTOR_A,
        optionIndex: 0,
        amount: BET_A,
        nonce: 2001,
      },
      { txHash: batchTx, logIndex: 0 },
    ),
    betRejected(
      { bettor: BETTOR_B, nonce: 2002, reason: 'INSUFFICIENT_BALANCE' },
      { txHash: batchTx, logIndex: 1 },
    ),
  ];
}

/**
 * 취소 — 확정 전에 취소되어 전원 환불.
 *
 * **수수료 없이 전액 환불**이다(S15P21A503-190). 그래서 환불 합이 totalPool 과 같고
 * rake 가 끼지 않는다 — 정상 시나리오와 다른 점이다.
 */
export function cancelledScenario(eventId = 3n): ChainEventFixture[] {
  return [
    eventCreated({
      eventId,
      closesAt: CLOSES_AT,
      optionCount: 2,
      minBet: 100,
      maxBet: 1000,
    }),
    betPlaced({
      eventId,
      bettor: BETTOR_A,
      optionIndex: 0,
      amount: BET_A,
      nonce: 3001,
    }),
    betPlaced({
      eventId,
      bettor: BETTOR_B,
      optionIndex: 1,
      amount: BET_B,
      nonce: 3002,
    }),
    eventCancelled({ eventId }),
    refunded({ eventId, user: BETTOR_A, amount: BET_A }),
    refunded({ eventId, user: BETTOR_B, amount: BET_B }),
  ];
}

/**
 * 충전 — 민팅만 온다. 이벤트 생애 밖이라 따로 둔다.
 *
 * `Transfer(from = 0x0)` 하나뿐이고 PredictionMarket 은 관여하지 않는다.
 * **주소가 달라 커서도 다르다** — 이 시나리오가 토큰 커서만 전진시키는지 볼 수 있다.
 */
export function mintScenario(): ChainEventFixture[] {
  return [minted({ to: BETTOR_A, value: 10_000 })];
}

/**
 * 인출 — 마켓의 `Withdrawn` 과 토큰의 `Transfer(to = 0x0)` 가 **짝으로** 온다.
 *
 * 두 컨트랙트에서 나오므로 **주소가 다르고 따라서 커서도 다르다.** 짝이 갈라져 처리되면
 * 잔액과 이력이 어긋나는데, 그 상황을 이 시나리오로 시험한다.
 */
export function withdrawScenario(): ChainEventFixture[] {
  const amount = 2_500n;

  return [
    withdrawn({ user: BETTOR_A, amount, nonce: 9001 }),
    burned({ from: BETTOR_A, value: amount }),
  ];
}

/** 완료 기준의 "이벤트 8종" 을 한 번에 훑는다 — 어느 것도 빠지지 않았는지 보는 용도. */
export function allScenarios(): ChainEventFixture[] {
  return [
    ...normalScenario(),
    ...rejectedScenario(),
    ...cancelledScenario(),
    ...mintScenario(),
    ...withdrawScenario(),
  ];
}
