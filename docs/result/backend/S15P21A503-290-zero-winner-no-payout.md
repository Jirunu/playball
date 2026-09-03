# [S15P21A503-290] 적중자 0명 정산 산출을 전원 미지급으로 전환 — 결과 문서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-290](https://ssafy.atlassian.net/browse/S15P21A503-290) — `[BE] 적중자 0명 정산 산출을 전원 미지급으로 전환` |
| **상위 에픽** | [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) `[DEV] 1.6 정산액이 결정된다.` |
| **브랜치** | `feat/S15P21A503-290-zero-winner-no-payout` |
| **담당** | 이예준 |
| **계획서** | [`docs/plan/backend/S15P21A503-290-zero-winner-no-payout.md`](../../plan/backend/S15P21A503-290-zero-winner-no-payout.md) |
| **한 줄 요약** | 온체인 컨트랙트(190)의 적중자 0명 정산 정책 개정에 맞추어, 인덱서의 배당금 산출을 전액 원금 환불에서 전원 미지급(`payoutAmount = 0n`)으로 전환하고 공용 테스트 벡터 및 단위·통합 테스트를 검증함 |

---

## §0 개념 정리

* **`EventSettled`**: 스마트컨트랙트에서 경기 결과가 확정되었을 때 발행되는 이벤트 로그 (`eventId`, `winningOptionIndex`, `totalPool`, `winnerPool`, `rake`).
* **적중자 풀 (`winnerPool`)**: 승리한 옵션에 걸린 총 베팅 포인트의 합계. 아무도 승리 옵션을 맞추지 못한 경우 `winnerPool = 0`이 됨.
* **전원 미지급 정책**: 적중자가 0명인 경우 온체인 컨트랙트는 `rake = totalPool`을 실어 순수 배당 풀(`netPool`)을 0으로 확정하며, 참여자는 원금을 돌려받지 못하고 베팅 포인트를 잃음 (낙장).
* **`payoutAmount`**: DB `bets` 테이블의 배당금 컬럼. `NULL`=정산 전, `0`=종결(수령액 없음/패배), `양수`=수령 가능 포인트.

---

## 1. 구조

### 1-1. 변경 파일 목록 및 역할

```text
packages/
└── test-vectors/
    └── payout/
        └── settlement.json            # [수정] 공용 정산 테스트 벡터 시나리오 3 (0명 시 전원 미지급)
be/
├── src/
│   └── indexer/
│       └── handlers/
│           ├── settle.ts              # [수정] EventSettled 핸들러: winnerPool = 0n 시 payoutAmount = 0n 일괄 갱신
│           └── settle.spec.ts         # [수정] 단위 테스트: 시나리오 3 미지급 단언 검증
└── test/
    └── settle.integration-spec.ts     # [수정] 통합 테스트: 실 DB 환경에서 0명 정산 및 Replay 멱등성 검증
```

### 1-2. 처리 흐름 다이어그램

```mermaid
sequenceDiagram
    autonumber
    actor C as Chain (PredictionMarket)
    participant I as Indexer (settle.ts)
    participant DB as Postgres (bets table)
    participant M as MileageHandler (mileage.ts)

    C->>I: EventSettled(winnerPool = 0, rake = totalPool) 수신
    I->>DB: betting_events 상태를 SETTLED로 전이
    alt winnerPool === 0n (적중자 0명)
        I->>DB: UPDATE bets SET payoutAmount = 0 WHERE eventId = ... AND status = 'CONFIRMED' (단일 일괄 쿼리)
        I->>M: grantMileageForSettledEvent 호출 (현재 290 기준 0건 반환, 291에서 10% 적립으로 전환)
    else winnerPool > 0n (정상 정산)
        I->>DB: 패배 옵션 payoutAmount = 0n 갱신
        I->>DB: 승리 옵션 비례 배당금 (amount * netPool / winnerPool) 갱신
        I->>M: grantMileageForSettledEvent 호출
    end
```

---

## 2. 코드 변경 상세

### 2-1. 공용 테스트 벡터 (`packages/test-vectors/payout/settlement.json`)
시나리오 3의 원금 환불 명세를 전원 미지급(rake = totalPool, netPool = 0, expectedPayout = 0)으로 갱신:
```json
    {
      "name": "적중자 0명 (winnerPool = 0) 시 전원 미지급",
      "totalPool": "5000",
      "winnerPool": "0",
      "rake": "5000",
      "netPool": "0",
      "winningOptionIndex": 0,
      "bets": [
        { "betId": "21", "optionIndex": 1, "amount": "2000", "expectedPayout": "0" },
        { "betId": "22", "optionIndex": 2, "amount": "3000", "expectedPayout": "0" }
      ],
      "totalDistributed": "0",
      "dust": "0"
    }
```

### 2-2. 정산 핸들러 (`be/src/indexer/handlers/settle.ts`)
기존에 `winnerPool === 0n`일 때 베팅 목록을 조회하여 건별 루프로 `payoutAmount: bet.amount`로 갱신하던 로직을 제거하고, 단일 원자적 `updateMany` 쿼리로 `payoutAmount: 0n` 일괄 기록하도록 최적화:
```typescript
  // 2. 적중자 0명 (winnerPool === 0n) 인 경우: 모든 CONFIRMED 베팅 전원 미지급 (payoutAmount = 0n) 일괄 갱신
  if (winnerPool === 0n) {
    logger.log(
      `EventSettled 적중자 0명 (winnerPool=0): 전원 미지급 (payoutAmount=0) 처리 id=${eventRow.id}`,
    );
    await tx.bet.updateMany({
      where: {
        eventId: eventRow.id,
        status: CONFIRMED,
      },
      data: {
        payoutAmount: 0n,
      },
    });

    // 참여자 전원 마일리지 적립 (winnerPool <= 0n 가드는 mileage.ts 에 위임)
    await grantMileageForSettledEvent(tx, eventRow.id, winnerPool);
    return;
  }
```

### 2-3. 단위 및 통합 테스트 (`settle.spec.ts`, `settle.integration-spec.ts`)
* `settle.spec.ts`: 시나리오 3 테스트에서 `bet.updateMany`의 필터 조건(`eventId`, `status: CONFIRMED`)과 `payoutAmount: 0n` 갱신을 단언.
* `settle.integration-spec.ts`: 실 DB(5443)에서 `winnerPool = 0n` 이벤트 수신 시 `b1.payoutAmount === 0n` 검증 및 `replay.run()` 후에도 상태가 보존되는 멱등성을 검증.

---

## 3. 검증 결과

| 검증 항목 | 명령어 | 결과 |
|---|---|---|
| 정산 핸들러 단위 테스트 | `pnpm --filter be test -- settle.spec.ts` | **7 passed / 7 total** (PASS) |
| 정산 통합 테스트 (실 DB) | `pnpm --filter be test:e2e -- test/settle.integration-spec.ts` | **3 passed / 3 total** (PASS) |
| 백엔드 전체 단위 테스트 | `pnpm --filter be test` | **25 suites passed / 420 passed** (PASS) |
| 백엔드 전체 E2E 테스트 | `pnpm --filter be test:e2e` | **16 suites passed / 243 passed, 13 skipped, 6 todo** (PASS) |
| 모듈 경계 규칙 검사 | `pnpm --filter be depcruise` | **0 violations** (PASS) |
| 코드 린트 | `pnpm lint` | **Done (0 errors)** (PASS) |
| 타입 체크 | `pnpm typecheck` | **Done (0 errors)** (PASS) |

---

## 4. 아직 안 끝난 것 / 남은 위험

* **적중자 0명 시 마일리지 10% 적립**: 본 티켓(290)의 범위는 배당금 산출 미지급 전환(`payoutAmount = 0n`)에 한정되며, 참가자 10% 마일리지 적립 로직은 연계 티켓인 **`S15P21A503-291`**에서 이어서 구현합니다.
* **경기 취소(`EventCancelled`) 원금 전액 환불**: 경기 취소 시 `payoutAmount = bet.amount`로 환불하는 정책은 변경 없이 정상 동작함을 확인했습니다.
