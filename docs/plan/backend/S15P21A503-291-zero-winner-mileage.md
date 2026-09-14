# [S15P21A503-291] 적중자 0명 이벤트의 마일리지 적립 여부 재조정 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-291](https://ssafy.atlassian.net/browse/S15P21A503-291) — `[BE] 적중자 0명 이벤트의 마일리지 적립 여부 재조정` |
| **상위 에픽** | [S15P21A503-96](https://ssafy.atlassian.net/browse/S15P21A503-96) `[DEV] 1.7 사용자가 정산 결과를 수령한다.` |
| **브랜치** | `feat/S15P21A503-291-zero-winner-mileage` |
| **담당** | 이예준 |
| **우선순위** | Medium |

---

## 완료 기준 (티켓 명시)

1. `winnerPool = 0`인 정산(`EventSettled`)에서도 확정(`CONFIRMED`)된 베팅에 건 포인트의 10%를 정수 절사(`floor(amount * 10 / 100)`)하여 마일리지로 정상 적립한다.
2. 경기 취소(`EventCancelled`)는 지출 원금이 환불되므로 여전히 마일리지를 적립하지 않는다.
3. 단위 테스트(`mileage.spec.ts`, `settle.spec.ts`) 및 통합 테스트(`settle.integration-spec.ts`)가 적중자 0명 정산과 경기 취소 두 경우를 명확히 구분하여 검증한다.

---

## 1. 왜 이 작업이 필요한가 (배경)

과거 `S15P21A503-197` 설계 당시에는 적중자가 0명(`winnerPool = 0`)이면 베팅 원금이 전액 환불되었기 때문에, "실제 포인트 지출이 발생하지 않는다"는 근거로 무위험 마일리지 채굴(어뷰징)을 방지하기 위해 마일리지를 적립하지 않았습니다.

그러나 `S15P21A503-290`을 통해 적중자 0명 시의 정책이 전액 원금 환불에서 **전원 미지급(낙장)**으로 전환되었습니다.
이에 따라 참가자는 건 포인트를 돌려받지 못하고 실제로 소진(지출)하게 되었습니다.
따라서 정상 정산과 동일하게 참여 보상으로서의 **10% 마일리지가 적립되어야 마땅하며, 기존의 미적립 근거가 소멸**하였습니다.

반면 경기 취소(`EventCancelled`)의 경우 여전히 원금이 전액 환불되므로, 마일리지를 적립하지 않는 원칙이 그대로 유지되어야 합니다.

---

## 2. 현재 상태

### 2-1. 마일리지 적립 함수 (`be/src/indexer/handlers/mileage.ts`)
현재 `winnerPool <= 0n`이면 마일리지를 지급하지 않고 조기 반환(`return { grantedCount: 0, totalGrantedAmount: 0n }`)하도록 방어 코드가 들어가 있습니다:
```typescript
if (winnerPool <= 0n) {
  logger.log(
    `이벤트 ${eventId} 는 적중자 0명(전액 환불)이므로 마일리지를 적립하지 않습니다.`,
  );
  return { grantedCount: 0, totalGrantedAmount: 0n };
}
```

### 2-2. 단위 테스트 (`be/src/indexer/handlers/mileage.spec.ts`)
`winnerPool === 0n`일 때 적립 건수가 0이어야 함을 단언하는 레거시 테스트가 존재합니다:
```typescript
it('적중자 0명(winnerPool === 0n, 전액 환불)이면 마일리지를 적립하지 않는다', async () => { ... });
```

### 2-3. 통합 테스트 (`be/test/settle.integration-spec.ts`)
적중자 0명 정산 시 `u1.mileageBalance === 0n` 및 `grants.length === 0`으로 단언되어 있습니다.

---

## 3. 무엇을 할 것인가 (변경 상세)

### 3-1. 마일리지 핸들러 수정 (`be/src/indexer/handlers/mileage.ts`)
* `grantMileageForSettledEvent`:
  * `winnerPool <= 0n` 조기 반환 가드를 제거.
  * `EventSettled` 로그를 통해 호출되는 모든 정산(정상 배당 및 0명 정산)에서 `CONFIRMED` 베팅액의 10% 정수 절사(`floor(amount * 10 / 100)`) 마일리지 적립 로직이 일관되게 수행되도록 허용.
  * 기존 멱등성(`mileage_grants` 중복 체크) 및 동일 유저 합산 갱신(`users.mileageBalance increment`) 로직은 그대로 유지.
  * JSDoc 도메인 규칙 주석을 개정 정책에 맞추어 최신화.

### 3-2. 마일리지 단위 테스트 갱신 (`be/src/indexer/handlers/mileage.spec.ts`)
* 레거시 `winnerPool === 0n` 미적립 테스트 케이스를 **"적중자 0명(winnerPool === 0n)이어도 CONFIRMED 베팅에 10% 마일리지를 정상 적립한다"** 케이스로 전환.
* `grantMileageForSettledEvent(mockTx, 100n, 0n)` 호출 시:
  * 2000n 베팅 ➔ 200n 적립
  * 3000n 베팅 ➔ 300n 적립
  * `grantedCount = 2`, `totalGrantedAmount = 500n`, 유저별 갱신 단언 검증.

### 3-3. 정산 핸들러 단위 테스트 보강 (`be/src/indexer/handlers/settle.spec.ts`)
* `settle.spec.ts`의 시나리오 3(`winnerPool === 0n`) 테스트:
  * 마일리지 핸들러가 내부에서 `tx.bet.findMany`를 호출하므로, `mockTx.bet`에 `findMany` 모킹을 제공하여 런타임 오류를 방지하고 마일리지 적립 함수가 성공적으로 연계 실행됨을 검증.

### 3-4. E2E/통합 테스트 수정 (`be/test/settle.integration-spec.ts`)
* `적중자 0명(winnerPool === 0n) 정산 시...` 테스트 케이스:
  * 베팅 2000 포인트에 대해 `u1.mileageBalance === 200n` (10%) 적립 단언.
  * `mileageGrant` 레코드가 1건 생성되고 금액이 `200n`임을 단언.
  * `replay.run()` 실행 후에도 마일리지 중복 적립 없이 `200n`이 유지되는 멱등성 검증.
* `EventCancelled 로그를 처리하여...` 테스트 케이스:
  * 경기 취소 시에는 `u1.mileageBalance === 0n` 및 `grants.length === 0`으로 마일리지가 전혀 적립되지 않음을 유지 및 재확인 (취소와 0명 정산의 완벽한 분리 검증).

---

## 4. 검증 계획

```text
1. [마일리지 단위 검증] → mileage.spec.ts 단위 테스트 통과 확인 (winnerPool = 0n 적립 검증)
   - 검증 명령: pnpm --filter be test -- mileage.spec.ts
2. [정산 단위 검증]     → settle.spec.ts 단위 테스트 통과 확인
   - 검증 명령: pnpm --filter be test -- settle.spec.ts
3. [통합 멱등성 검증]   → settle.integration-spec.ts 실 DB(5443) 테스트 통과 확인 (0명 마일리지 200n 적립 + Replay 멱등성 + 취소 0n 미적립)
   - 검증 명령: pnpm --filter be test:e2e -- test/settle.integration-spec.ts
4. [전체 회귀 테스트]   → 백엔드 단위 420건 및 E2E 전체 통과 확인
   - 검증 명령: pnpm --filter be test && pnpm --filter be test:e2e
5. [정적 분석 검증]     → lint, typecheck, depcruise 무결성 확인
   - 검증 명령: pnpm --filter be lint && pnpm --filter be typecheck && pnpm --filter be depcruise
```

---

## 5. 하지 않을 것 (범위 제한)

* **배당금 산출(`payoutAmount = 0n`) 로직 건드리지 않음**: 290번에서 이미 완료된 전원 미지급 산출 로직은 일체 수정하지 않습니다.
* **경기 취소(`EventCancelled`) 처리 변경하지 않음**: 경기 취소는 원금이 환불되므로 마일리지 미적립 불변식을 엄격히 유지합니다.

---

## 6. 열린 질문

* 없음 (완료 기준 및 도메인 사유가 완전히 명확함).
