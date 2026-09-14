# [S15P21A503-290] 적중자 0명 정산 산출을 전원 미지급으로 전환 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-290](https://ssafy.atlassian.net/browse/S15P21A503-290) — `[BE] 적중자 0명 정산 산출을 전원 미지급으로 전환` |
| **상위 에픽** | [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) `[DEV] 1.6 정산액이 결정된다.` |
| **브랜치** | `feat/S15P21A503-290-zero-winner-no-payout` |
| **담당** | 이예준 |
| **우선순위** | High |

---

## 완료 기준 (티켓 명시)

1. 정산 인덱서(`handleEventSettled`)가 적중자 0명(`winnerPool = 0`)일 때 모든 확정(`CONFIRMED`) 베팅의 `payoutAmount`를 `0`으로 기록한다.
2. 공용 테스트 벡터(`packages/test-vectors/payout/settlement.json`)의 시나리오 3을 `winnerPool = 0`, `rake = totalPool`, `netPool = 0`, `expectedPayout = 0`으로 갱신한다.
3. 단위 테스트(`be/src/indexer/handlers/settle.spec.ts`) 및 통합 테스트(`be/test/settle.integration-spec.ts`)에서 적중자 0명 시 모든 베팅의 `payoutAmount`가 `0`으로 기록됨을 검증한다.
4. 경기 취소(`EventCancelled`)의 전액 원금 환불(`payoutAmount = bet.amount`)은 변경 없이 그대로 유지한다.

---

## 1. 왜 이 작업이 필요한가 (배경)

기존 기획 및 컨트랙트 초기 설계에서는 경기 결과 승리 옵션에 베팅한 사람이 0명(`winnerPool = 0`)인 경우, 참가자들의 베팅 원금을 전액 환불하는 정책을 취했습니다.

그러나 컨트랙트 정산 정책(S15P21A503-190)이 개정되면서:
* 적중자가 0명인 정산의 경우 **원금 환불이 아닌 전원 미지급(낙장)** 정책으로 전환되었습니다.
* 이에 따라 스마트컨트랙트는 `winnerPool == 0`일 때 `rake = totalPool`을 실어 `netPool = 0`이 되도록 `EventSettled` 이벤트를 방출합니다.
* 블록체인 원장 이벤트를 투영(project)하는 백엔드 인덱서 또한 이 개정 정책에 맞춰 `winnerPool = 0`일 때 환불(`payoutAmount = bet.amount`) 대신 **전원 미지급(`payoutAmount = 0`)**으로 산출 및 DB 갱신 로직을 일치시켜야 합니다.

---

## 2. 현재 상태

### 2-1. 공용 테스트 벡터 (`packages/test-vectors/payout/settlement.json`)
현재 시나리오 3이 원금 환불 기준으로 정의되어 있습니다:
```json
{
  "name": "적중자 0명 (winnerPool = 0) 시 전액 원금 환불",
  "totalPool": "5000",
  "winnerPool": "0",
  "rake": "250",
  "netPool": "4750",
  "winningOptionIndex": 0,
  "bets": [
    { "betId": "21", "optionIndex": 1, "amount": "2000", "expectedPayout": "2000" },
    { "betId": "22", "optionIndex": 2, "amount": "3000", "expectedPayout": "3000" }
  ],
  "totalDistributed": "5000",
  "dust": "0"
}
```

### 2-2. 정산 인덱서 핸들러 (`be/src/indexer/handlers/settle.ts`)
`winnerPool === 0n` 분기에서 `payoutAmount: bet.amount`로 원금을 환불하고 조기 반환(`return`)하고 있습니다:
```typescript
if (winnerPool === 0n) {
  const confirmedBets = await tx.bet.findMany({ ... });
  for (const bet of confirmedBets) {
    await tx.bet.update({
      where: { id: bet.id },
      data: { payoutAmount: bet.amount },
    });
  }
  return;
}
```

---

## 3. 무엇을 할 것인가 (변경 상세)

### 3-1. 공용 테스트 벡터 갱신 (`packages/test-vectors/payout/settlement.json`)
* 시나리오 3 갱신:
  * `name`: `"적중자 0명 (winnerPool = 0) 시 전원 미지급"`
  * `totalPool`: `"5000"`
  * `winnerPool`: `"0"`
  * `rake`: `"5000"` (`rake = totalPool`, 온체인 190 정책 일치)
  * `netPool`: `"0"`
  * `bets`:
    * `{ "betId": "21", "optionIndex": 1, "amount": "2000", "expectedPayout": "0" }`
    * `{ "betId": "22", "optionIndex": 2, "amount": "3000", "expectedPayout": "0" }`
  * `totalDistributed`: `"0"`
  * `dust`: `"0"`

### 3-2. 정산 인덱서 핸들러 수정 (`be/src/indexer/handlers/settle.ts`)
* `handleEventSettled`:
  * `winnerPool === 0n` 시 원금 환불 로직을 제거하고, 모든 확정 베팅의 `payoutAmount`를 `0n`으로 일괄 갱신(`updateMany`).
  * 상단 step 2에서 이미 `optionIndex: { not: winningOptionIndex }`를 `payoutAmount: 0n`으로 갱신하므로, `winnerPool === 0n`인 경우 승리 옵션 베팅 풀도 0이므로 해당 이벤트의 모든 `CONFIRMED` 베팅의 `payoutAmount = 0n`이 확정됨.
  * 마일리지 함수(`grantMileageForSettledEvent(tx, eventRow.id, winnerPool)`) 호출을 유지 (현재 마일리지 모듈은 `winnerPool <= 0n`이면 0건 적립 반환하며, 다음 티켓 291에서 마일리지 지급 정책 개정 예정).

### 3-3. 단위 테스트 갱신 (`be/src/indexer/handlers/settle.spec.ts`)
* 시나리오 3 테스트 케이스 수정:
  * 테스트명: `적중자 0명 (winnerPool === 0n) 인 경우 모든 참여자에게 payoutAmount = 0n 을 기록한다 (전원 미지급)`
  * 기대 단언: `updatedBets.get(21n) === 0n`, `updatedBets.get(22n) === 0n`

### 3-4. 통합 테스트 갱신 (`be/test/settle.integration-spec.ts`)
* `적중자 0명(winnerPool === 0n) 정산 시...` 테스트 케이스 수정:
  * `rake: 2000n` (totalPool 과 일치)
  * 단언: `expect(b1.payoutAmount).toBe(0n)` (미지급 검증)

---

## 4. 검증 계획

```text
1. [테스트 벡터 정합성] → packages/test-vectors 빌드 및 settle.spec.ts 단위 테스트 통과 확인
   - 검증 명령: pnpm --filter be test -- settle.spec.ts
2. [정산 통합 검증]     → DB 5443 환경에서 실 DB 기반 정산/취소/리플레이 통합 테스트 통과 확인
   - 검증 명령: pnpm --filter be test:e2e -- test/settle.integration-spec.ts
3. [전체 회귀 테스트]   → 백엔드 단위 420건 및 E2E 전체 통과 확인
   - 검증 명령: pnpm --filter be test && pnpm --filter be test:e2e
4. [정적 분석 검증]     → lint, typecheck, depcruise 무결성 확인
   - 검증 명령: pnpm --filter be lint && pnpm --filter be typecheck && pnpm --filter be depcruise
```

---

## 5. 하지 않을 것 (범위 제한)

* **마일리지 적립 로직 수정하지 않음**: 적중자 0명 시 참가자 10% 마일리지 적립 정책 변경은 다음 티켓인 `S15P21A503-291`의 책임 범위이므로 본 티켓에서는 건드리지 않습니다.
* **경기 취소(`EventCancelled`) 로직 수정하지 않음**: 경기 취소 시 원금 환불(`payoutAmount = bet.amount`)은 티켓 명시대로 그대로 유지합니다.
* **컨트랙트 코드 수정하지 않음**: 본 티켓은 백엔드 인덱서 및 테스트 벡터에 한정됩니다.

---

## 6. 열린 질문

* 없음 (온체인 컨트랙트 정책 및 완료 기준이 명확히 정의되어 있음).
