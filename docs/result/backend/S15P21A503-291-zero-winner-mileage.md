# [S15P21A503-291] 적중자 0명 이벤트의 마일리지 적립 여부 재조정 — 결과 문서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-291](https://ssafy.atlassian.net/browse/S15P21A503-291) — `[BE] 적중자 0명 이벤트의 마일리지 적립 여부 재조정` |
| **상위 에픽** | [S15P21A503-96](https://ssafy.atlassian.net/browse/S15P21A503-96) `[DEV] 1.7 사용자가 정산 결과를 수령한다.` |
| **브랜치** | `feat/S15P21A503-291-zero-winner-mileage` |
| **담당** | 이예준 |
| **계획서** | [`docs/plan/backend/S15P21A503-291-zero-winner-mileage.md`](../../plan/backend/S15P21A503-291-zero-winner-mileage.md) |
| **한 줄 요약** | 290번의 적중자 0명 전원 미지급(낙장) 정책 개정에 맞춰, 실제 포인트 지출이 발생한 참여자들에게 베팅액의 10% 마일리지를 정상 적립하도록 핸들러를 재조정하고 경기 취소와의 미적립 분리 및 Replay 멱등성을 검증함 |

---

## §0 개념 정리

* **참여 보상 마일리지**: 이벤트에 포인트를 지출하여 확정(`CONFIRMED`) 베팅을 생성한 유저에게 지급되는 보상 포인트 (`floor(amount * 10 / 100)`).
* **적중자 0명 정산 (`EventSettled`, `winnerPool = 0`)**: 배당금은 0이지만 베팅 원금이 전액 소진(낙장)되므로, 실제 포인트 지출에 대한 보상으로 마일리지가 정상 적립됨.
* **경기 취소 (`EventCancelled`)**: 경기가 무효화되어 참가자의 원금이 100% 환불되므로, 실제 포인트 지출이 없어 무위험 어뷰징 방지를 위해 마일리지가 적립되지 않음.
* **Replay 멱등성**: 인덱서 원장 재구축(`replay.run()`) 시 이미 발급된 `betId`에 대해서는 마일리지가 중복 증액되지 않고 기존 상태를 유지하는 성질.

---

## 1. 구조

### 1-1. 변경 파일 목록 및 역할

```text
be/
├── src/
│   └── indexer/
│       └── handlers/
│           ├── mileage.ts              # [수정] grantMileageForSettledEvent: winnerPool <= 0n 가드 제거 및 도메인 규칙 최신화
│           ├── mileage.spec.ts         # [수정] 단위 테스트: 0명 정산 시 10% 마일리지 적립 단언
│           ├── settle.ts               # [수정] handleEventSettled: winnerPool 인자 정리 및 마일리지 연계
│           └── settle.spec.ts          # [수정] 단위 테스트: mockTx.bet.findMany 모킹 보강 및 마일리지 생성 단언
└── test/
    └── settle.integration-spec.ts      # [수정] 통합 테스트: 실 DB(5443)에서 0명 정산 마일리지 적립 + Replay 멱등성 + 취소 미적립 검증
```

### 1-2. 정산 vs 취소 마일리지 지급 결정 다이어그램

```mermaid
flowchart TD
    Log[온체인 로그 수신] --> Decision{이벤트 종류}
    Decision -->|EventSettled| SettledBranch[정산 처리]
    Decision -->|EventCancelled| CancelledBranch[취소 처리: payoutAmount = amount 환불]

    SettledBranch --> WinnerCheck{winnerPool}
    WinnerCheck -->|0명 (낙장)| ZeroPayout[payoutAmount = 0n 전원 미지급]
    WinnerCheck -->|> 0명 (정상 배당)| NormalPayout[비례 배당금 산출]

    ZeroPayout --> GrantMileage[grantMileageForSettledEvent 호출]
    NormalPayout --> GrantMileage

    GrantMileage --> CheckMileage{CONFIRMED 베팅?}
    CheckMileage -->|Yes| Calc10[floor amount * 10 / 100 마일리지 적립]
    CheckMileage -->|No| Skip[종료]

    CancelledBranch --> NoMileage[마일리지 적립 함수 호출 안 함: 마일리지 0]
```

---

## 2. 코드 변경 상세

### 2-1. 마일리지 적립 핸들러 (`be/src/indexer/handlers/mileage.ts`)
과거 원금 환불 시절에 존재했던 `if (winnerPool <= 0n) return ...` 조기 반환 가드를 제거하여, `EventSettled` 로그가 수신된 모든 정산 경기에서 참여자의 실제 포인트 소진에 대한 10% 마일리지가 공정하게 적립되도록 개선:
```typescript
/**
 * 정산 확정된 이벤트의 모든 CONFIRMED 베팅에 대해 참여 보상 마일리지를 적립한다.
 *
 * ## 도메인 규칙 (S15P21A503-291)
 * 1. 정산 확정(`EventSettled`): 적중자 유무(`winnerPool`)와 상관없이 참여자는 포인트를 실제로 지출(소진)하므로,
 *    CONFIRMED 상태인 베팅액의 10%를 정수 절사(floor)하여 마일리지로 적립한다.
 * 2. 경기 취소(`EventCancelled`): 원금이 전액 환불되므로 이 함수를 호출하지 않으며 마일리지를 적립하지 않는다.
 * 3. 멱등성: 이미 해당 `betId`로 `mileage_grants`에 존재하는 경우 건너뛴다 (Replay 시 중복 지급 차단).
 * 4. 동일 유저 집계: 복수 베팅을 한 유저는 단일 합산액으로 `users.mileageBalance`를 increment하여 락 경합을 방지한다.
 */
export async function grantMileageForSettledEvent(
  tx: Prisma.TransactionClient,
  eventId: bigint,
): Promise<GrantMileageResult> {
  const confirmedBets = await tx.bet.findMany({ ... });
  ...
```

### 2-2. 정산 핸들러 (`be/src/indexer/handlers/settle.ts`)
더 이상 불필요해진 `winnerPool` 매개변수 전달을 정리하고, `winnerPool === 0n` 블록 및 정상 정산 블록 양쪽에서 `await grantMileageForSettledEvent(tx, eventRow.id)`를 원자적으로 호출하도록 통일:
```typescript
  if (winnerPool === 0n) {
    ...
    await tx.bet.updateMany({
      where: { eventId: eventRow.id, status: CONFIRMED },
      data: { payoutAmount: 0n },
    });

    // 참여자 전원 마일리지 적립 (적중자 0명이어도 포인트 지출이 발생했으므로 10% 적립)
    await grantMileageForSettledEvent(tx, eventRow.id);
    return;
  }
```

### 2-3. 단위 테스트 (`mileage.spec.ts`, `settle.spec.ts`)
* `mileage.spec.ts`: `grantMileageForSettledEvent(mockTx, 100n)` 호출 시 2000n 베팅에 200 MLG, 3000n 베팅에 300 MLG 등 총 500 MLG 적립 및 사용자별 잔액 increment를 단언.
* `settle.spec.ts`: 시나리오 3 테스트의 `mockTx.bet`에 `findMany` 모킹을 보강하여 마일리지 적립과의 상호작용 검증.

### 2-4. E2E/통합 테스트 (`be/test/settle.integration-spec.ts`)
* 적중자 0명 정산 시 2000 포인트 베팅에 대해 `u1.mileageBalance === 200n` (10%) 적립 및 `mileageGrant` 1건 생성 검증.
* `replay.run()` 이후에도 마일리지가 중복 증액되지 않고 `200n`을 유지하는 멱등성 검증.
* 경기 취소(`EventCancelled`) 시에는 `u1.mileageBalance === 0n`으로 전혀 적립되지 않음을 교차 검증.

---

## 3. 검증 결과

| 검증 항목 | 명령어 | 결과 |
|---|---|---|
| 마일리지 핸들러 단위 테스트 | `pnpm --filter be test -- mileage.spec.ts` | **6 passed / 6 total** (PASS) |
| 정산 핸들러 단위 테스트 | `pnpm --filter be test -- settle.spec.ts` | **7 passed / 7 total** (PASS) |
| 정산/마일리지 통합 테스트 (실 DB) | `pnpm --filter be test:e2e -- test/settle.integration-spec.ts` | **3 passed / 3 total** (PASS) |
| 백엔드 전체 단위 테스트 | `pnpm --filter be test` | **25 suites passed / 420 passed** (PASS) |
| 백엔드 전체 E2E 테스트 | `pnpm --filter be test:e2e` | **16 suites passed / 243 passed, 13 skipped, 6 todo** (PASS) |
| 모듈 경계 규칙 검사 | `pnpm --filter be depcruise` | **0 violations** (PASS) |
| 코드 린트 | `pnpm lint` | **Done (0 errors)** (PASS) |
| 타입 체크 | `pnpm typecheck` | **Done (0 errors)** (PASS) |

---

## 4. 아직 안 끝난 것 / 남은 위험

* 완료 기준 3가지(0명 시 10% 적립, 경기 취소 시 미적립, 단위·통합 테스트 구분 검증)를 100% 충족하였으며, 남은 위험이나 미해결 사항은 없습니다.
