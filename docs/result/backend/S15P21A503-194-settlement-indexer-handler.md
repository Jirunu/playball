# [S15P21A503-194] 정산 인덱서 핸들러와 수령액 산출 구현 — 결과 문서

| | |
|---|---|
| **티켓** | [S15P21A503-194](https://ssafy.atlassian.net/browse/S15P21A503-194) — `[BE] 정산 인덱서 핸들러와 수령액 산출 구현` |
| **상위 에픽** | [S15P21A503-12](https://ssafy.atlassian.net/browse/S15P21A503-12) `[DEV] 1.5 경기 결과가 확정되고 정산된다` |
| **브랜치** | `feature/S15P21A503-194-settlement-indexer-handler` |
| **담당** | 이예준 · SP 5 · 우선순위 High · 라벨 BE |

---

## 1. 구현 내용 요약

### 1-1. 온체인 정산 이벤트 파서 (`be/src/indexer/handlers/args.ts`)
* `parseEventSettled`:
  * `EventSettled(uint256 eventId, uint8 winningOptionIndex, uint256 totalPool, uint256 winnerPool, uint256 rake)`
  * `eventId`: 10진 불투명 식별자(`opaqueId`)
  * `winningOptionIndex`: `uint8` 0~255 범위 검증(`smallInt`)
  * `totalPool`, `winnerPool`, `rake`: `uint256` 정규화 10진 BigInt(`decimal`)
* `parseEventCancelled`:
  * `EventCancelled(uint256 eventId)`
  * `eventId`: 10진 불투명 식별자(`opaqueId`)

### 1-2. 정산 및 취소 인덱서 핸들러 구현 (`be/src/indexer/handlers/settle.ts`)
* **`handleEventSettled`:**
  1. `EventSettled` 로그 파싱 및 대상 이벤트(`betting_events.chainEventId`) 조회.
  2. 이미 취소(`CANCELLED`)된 이벤트에 대한 역방향 덮어쓰기 방어.
  3. `betting_events.status = 'SETTLED'`, `winningOptionIndex`, `settledAt` 기록.
  4. 미적중(패배 옵션) `CONFIRMED` 베팅 `payoutAmount = 0n` 일괄 갱신 (단일 쿼리 최적화).
  5. 적중자 0명(`winnerPool === 0n`) 엣지 케이스: 모든 참여자에게 베팅 원금 전액 환불 (`payoutAmount = bet.amount`).
  6. 승리 베팅자 배당금 계산:
     $$\text{netPool} = \text{totalPool} \ge \text{rake} \ ? \ \text{totalPool} - \text{rake} : 0n$$
     $$\text{payoutAmount} = \lfloor \frac{\text{bet.amount} \times \text{netPool}}{\text{winnerPool}} \rfloor$$
     Solidity 연산 순서와 100% 동일한 정수 버림(`floor`) 연산 적용.
* **`handleEventCancelled`:**
  1. `EventCancelled` 로그 파싱 및 대상 이벤트 조회.
  2. 이미 정산(`SETTLED`)된 이벤트에 대한 역방향 덮어쓰기 방어.
  3. `betting_events.status = 'CANCELLED'`, `cancelledAt` 기록.
  4. 해당 이벤트의 모든 `CONFIRMED` 베팅에 `payoutAmount = bet.amount` (원금 전액 환불) 기록.

### 1-3. 절사 잔여분(dust) 처리 및 1:1 정합성 보장
* 나눗셈 버림(`floor`) 연산으로 인해 발생하는 자투리 포인트(dust)는 특정 베팅자에게 임의 배분하지 않고 온체인과 동일하게 버림 수치만을 `bets.payoutAmount`에 기록.
* 스마트컨트랙트(`PredictionMarket`) 계좌에 안전하게 잔류하는 실제 토큰 수량과 유저의 온체인 수령(`claimFor`) 지급액이 단 1포인트의 오차도 없이 1:1로 일치하도록 보장.

### 1-4. 공용 정산 테스트 벡터 (`packages/test-vectors/payout/settlement.json`)
* 컨트랙트 및 백엔드가 공유하는 4대 표준 정산 시나리오 구축:
  1. 정수 나누어떨어지는 일반 정산 케이스
  2. 절사 먼지(dust)가 발생하는 버림(floor) 정산 케이스
  3. 적중자 0명(`winnerPool = 0`) 시 전액 원금 환불 케이스
  4. 경기 취소(`EventCancelled`) 시 전액 원금 환불 케이스

---

## 2. 검증 결과

### 2-1. 단위 테스트 (`be/src/indexer/handlers/settle.spec.ts` & `args.spec.ts`)
* **395개 단위 테스트 ALL PASS (100% 통과):**
  * `parseEventSettled`, `parseEventCancelled` 정상 파싱 및 상한선/누락 방어 검증.
  * 공유 테스트 벡터 4종에 대한 배당금 산출 및 dust 버림 일치성 검증.
  * 적중자 0명 전액 환불 및 경기 취소 전액 환불 검증.
  * 종결 상태(`CANCELLED` ↔ `SETTLED`) 상호 침범 방어 검증.

### 2-2. 실 DB 통합 테스트 (`be/test/settle.integration-spec.ts`)
* **PostgreSQL (포트 5443) 실 DB 환경 통합 검증 통과:**
  * 다수 참여자 베팅 세팅 후 `EventSettled` 발생 시 `SETTLED` 전이, 승리자 배당금 계산(2,375, 7,125), 패배자 0 확정 검증.
  * `ReplayService.run()` 프로젝션 재구축 후에도 정산 상태 및 배당금이 결정론적으로 100% 보존됨을 확인.
  * `EventCancelled` 발생 시 `CANCELLED` 전이 및 모든 참여자 원금 환불액 기록 검증.
* **전체 E2E 테스트 215건 100% 통과 (`pnpm --filter be test:e2e`).**

### 2-3. 정적 분석 및 무결성
* `pnpm --filter be lint`: 0 errors, 0 warnings 통과.
* `pnpm --filter be typecheck`: 0 errors 통과 (`tsc --noEmit`).
* `pnpm --filter be depcruise`: 0 violations 통과 (모듈 경계 무손상).

---

## 3. 남은 위험 및 다음 작업

* **남은 위험:** 없음. 수수료 음수 언더플로우 방어, 적중자 0명 방어, Replay 멱등성 및 정수 버림 오차 정합성이 검증되었습니다.
* **다음 추천 작업:**
  * `[S15P21A503-197]` `[BE] 마일리지 적립 인덱서 핸들러 구현` (Epic 1.5 연계 작업)
