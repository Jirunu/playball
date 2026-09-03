# [S15P21A503-197] 마일리지 적립 인덱서 핸들러 구현 — 결과 문서

| | |
|---|---|
| **티켓** | [S15P21A503-197](https://ssafy.atlassian.net/browse/S15P21A503-197) — `[BE] 마일리지 적립 인덱서 핸들러 구현` |
| **상위 에픽** | [S15P21A503-12](https://ssafy.atlassian.net/browse/S15P21A503-12) `[DEV] 1.5 경기 결과가 확정되고 정산된다` |
| **브랜치** | `feature/S15P21A503-197-mileage-indexer-handler` |
| **담당** | 이예준 · SP 3 · 우선순위 High · 라벨 BE |

---

## 1. 구현 내용 요약

### 1-1. 마일리지 적립 모듈 구현 (`be/src/indexer/handlers/mileage.ts`)
* **`grantMileageForSettledEvent` 함수 구현:**
  * 온체인 정산 확정(`EventSettled`) 시점에 해당 경기의 모든 `CONFIRMED` 베팅 참여자(승자·패자 전원)에게 베팅액의 10%를 정수 절사(`floor(amount * 10 / 100)`)하여 적립.
  * `mileage_grants` 테이블에 감사 이력(`betId`, `userId`, `amount`)을 생성하고 `users.mileageBalance`를 증가시키는 작업을 단일 DB 트랜잭션(`tx`)으로 원자적 갱신.

### 1-2. 회계 건전성 및 무위험 마일리지 어뷰징 차단 (사용자 피드백 반영)
* **적중자 0명(`winnerPool === 0n`) 원금 환불 시 마일리지 미적립:**
  * 기존 기획서의 사각지대였던 `winnerPool === 0n` 케이스는 유저에게 베팅 원금이 전액 환불되므로 실제 포인트 지출이 0입니다.
  * 만약 환불과 동시에 마일리지를 지급할 경우 무위험 마일리지 채굴(어뷰징)이 가능해지는 회계적 취약점이 발생하므로, `winnerPool <= 0n`인 경우 마일리지를 전혀 적립하지 않고 조기 반환하도록 방어했습니다.
* **경기 취소 이벤트(`EventCancelled`) 마일리지 미적립:**
  * 원금 전액 환불이므로 마일리지를 적립하지 않습니다.

### 1-3. 멱등성 보장 및 Replay 재구축 안전성 (Idempotency Invariant)
* `mileage_grants`는 오프체인 DB 원본이므로 `resetProjections` 시 삭제되지 않습니다.
* 인덱서 Replay 시 해당 이벤트의 `betId` 중 이미 `mileage_grants`에 존재하는 건을 사전에 일괄 조회(`findMany`)하여 제외함으로써, Replay 실행 시 사용자의 마일리지가 중복 증가하지 않도록 완벽히 방어했습니다.

### 1-4. 동일 유저 복수 베팅 집계 및 DB 락 경합 방지
* 한 유저가 같은 경기에 분산 베팅했거나 여러 번 베팅한 경우, 베팅 건마다 `tx.user.update`를 호출하지 않고 유저별 적립 총액(`Map<userId, totalAmount>`)을 사전 집계하여 유저당 단 1회의 `increment`로 갱신을 완료하도록 최적화했습니다.

### 1-5. 정산 핸들러 파이프라인 연계 (`be/src/indexer/handlers/settle.ts`)
* `handleEventSettled` 내부에서 승리자 배당금 갱신 직후 `await grantMileageForSettledEvent(tx, eventRow.id, winnerPool)`을 호출하도록 통합했습니다.

---

## 2. 검증 결과

### 2-1. 단위 테스트 (`be/src/indexer/handlers/mileage.spec.ts` 외)
* **총 404개 단위 테스트 ALL PASS (100% 통과):**
  * `grantMileageForSettledEvent`:
    * 10% 정수 절사(floor) 계산 검증 (1,000 ➔ 100, 1,055 ➔ 105, 9 ➔ 0).
    * 적중자 0명(`winnerPool === 0n`) 시 미적립 검증.
    * 동일 유저 복수 베팅 시 단일 집계 increment 검증.
    * 이미 적립된 건에 대한 Replay 멱등성 스킵 검증.
  * `settle.spec.ts`: 정산 핸들러와 마일리지 핸들러의 mockTx 연계 동작 검증.

### 2-2. 실 DB 통합 테스트 (`be/test/settle.integration-spec.ts`)
* **PostgreSQL (포트 5443) 실 DB 통합 검증 통과 (3/3 pass):**
  * 다수 참여자(1,000, 3,000, 6,000 베팅) 정산 시 각각 100, 300, 600 마일리지가 정확히 적립되고 `mileage_grants` 3건 생성 확인.
  * `replay.run()` 실행 후에도 유저들의 `mileageBalance`가 중복 증가하지 않고 100, 300, 600을 그대로 유지하는 멱등성 확인.
  * `winnerPool === 0n` 정산 시 원금은 환불되지만 `mileageBalance`는 0으로 유지되고 `mileage_grants`가 생성되지 않음 확인.
  * `EventCancelled` 발생 시 원금은 환불되지만 마일리지가 적립되지 않음 확인.
* **전체 E2E 테스트 217건 100% 통과 (`pnpm --filter be test:e2e`).**

### 2-3. 정적 분석
* `pnpm --filter be lint`: 0 errors 통과.
* `pnpm --filter be typecheck`: 0 errors 통과 (`tsc --noEmit`).
* `pnpm --filter be depcruise`: 0 violations 통과 (모듈 경계 무손상).

---

## 3. 남은 위험 및 다음 작업

* **남은 위험:** 없음. 원금 환불 시 어뷰징 방어, 정수 절사, 동일 유저 합산 락 경합 방지 및 Replay 멱등성이 실 DB에서 완전히 검증되었습니다.
* **다음 추천 작업:**
  * `[S15P21A503-202]` `[BE] 응모 투입 API와 마감 잡 구현` (Slice 2.3.1, 2.3.2 마일리지 래플 응모 연계 작업)
