# [S15P21A503-194] 정산 인덱서 핸들러와 수령액 산출 구현 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-194](https://ssafy.atlassian.net/browse/S15P21A503-194) — `[BE] 정산 인덱서 핸들러와 수령액 산출 구현` |
| **상위 에픽** | [S15P21A503-12](https://ssafy.atlassian.net/browse/S15P21A503-12) `[DEV] 1.5 경기 결과가 확정되고 정산된다` |
| **브랜치** | `feature/S15P21A503-194-settlement-indexer-handler` |
| **담당** | 이예준 · SP 5 · 우선순위 High · 라벨 BE |

### 완료 기준
- [ ] 온체인 `EventSettled` 및 `EventCancelled` 로그를 파싱하는 `parseEventSettled`, `parseEventCancelled` 함수와 단위 테스트를 작성한다
- [ ] `EventSettled` 발생 시 `BettingEvent.status`를 `SETTLED`로 전이하고 승리 옵션 인덱스(`winningOptionIndex`) 및 확정 시각(`settledAt`)을 기록한다
- [ ] 해당 이벤트에 속한 `CONFIRMED` 베팅들의 배당금(`payoutAmount`)을 스마트컨트랙트와 100% 동일한 정수 연산 순서(`(amount * (totalPool - rake)) / winnerPool`)로 산출해 기록한다
- [ ] 정수 버림으로 인한 dust(자투리)는 온체인 계약과 동일하게 버림(`floor`) 처리하여 스마트컨트랙트 실제 수령액(`claimFor`)과 1:1 완벽 정합성을 보장한다
- [ ] 미적중 베팅 건은 `payoutAmount = 0`으로 기록하며, 승리자가 0명(`winnerPool === 0`)인 경우 전액 환불(`payoutAmount = amount`) 처리한다
- [ ] 온체인 `EventCancelled` 로그 핸들러를 구현하여 `BettingEvent.status`를 `CANCELLED`로 전이하고 모든 `CONFIRMED` 베팅에 `payoutAmount = amount`를 기록한다
- [ ] `CONFIRMED` 상태가 아닌 베팅(`QUEUED` 또는 `REJECTED`)은 정산 대상에서 엄격히 제외한다
- [ ] 핸들러 멱등성(중복 이벤트 수신 시 안전) 및 Replay 재구축 일관성을 보장한다
- [ ] 공유 테스트 벡터(`packages/test-vectors/payout/settlement.json`)를 구축하고 단위·통합 테스트를 100% 통과한다

---

## §1 왜 이 작업이 필요한가 (배경 및 불변식)

### 1-1. 온체인 결과 확정과 백엔드 프로젝션 (ADR-0002)
* 결과 확정(`settle`) 및 취소(`cancel`)는 온체인 스마트컨트랙트에서 관리자 트랜잭션으로 체결되며, 인덱서는 온체인에서 발행된 `EventSettled` / `EventCancelled` 로그만을 유일한 원천(Single Source of Truth)으로 신뢰하여 DB 프로젝션을 갱신합니다.
* `EventSettled` 이벤트에 `totalPool`, `winnerPool`, `rake`가 모두 실려 오므로, 인덱서는 추가적인 체인 RPC 조회 없이 오직 로그의 값만으로 결정론적인(deterministic) 배당금을 산출할 수 있습니다.

### 1-2. 배당금 연산 순서와 정수 나눗셈 불변식
* **Solidity 연산 순서:**
  $$\text{netPool} = \text{totalPool} - \text{rake}$$
  $$\text{payoutAmount} = \lfloor \frac{\text{bet.amount} \times \text{netPool}}{\text{winnerPool}} \rfloor$$
* 자바스크립트의 `BigInt` 연산 `(bet.amount * (totalPool - rake)) / winnerPool`을 적용하여 부동소수점 오차 없이 온체인 컨트랙트 결과와 단 1포인트의 오차도 없이 일치시킵니다.
* 나눗셈을 마지막에 1회만 수행하여 각 베팅별 버림(floor) 오차 누적을 방지합니다.

### 1-3. 절사 잔여분(dust) 처리 원칙
* **원인:** 나눗셈 버림(`floor`) 연산 특성상 각 베팅자의 배당금 합계가 `netPool`보다 1~수 포인트 적을 수 있습니다 ($\sum \text{payout}_i \le \text{netPool}$).
* **온체인 불변식:** 버림 연산이므로 유저 지급액 합계는 항상 예치금 총액 이하가 되어 컨트랙트 잔액 부족(Overdraft)이 원천 방지되며, 남은 dust는 스마트컨트랙트 계좌에 안전하게 잔류합니다.
* **백엔드 장부 불변식:** 백엔드는 dust를 특정 베팅자에게 임의로 얹어주지 않고 **컨트랙트와 100% 동일하게 버림 계산된 수치만을 `bets.payoutAmount`에 기록**합니다. 이를 통해 유저가 온체인에서 실제로 수령하는 금액(`Claimed` 이벤트의 amount)과 DB의 수령 가능 금액 간의 1:1 완벽한 정합성을 유지합니다.

### 1-4. 상태 머신 전이 불변식
* 이벤트 상태 전이 흐름:
  * `OPEN` / `CLOSED` ➔ `SETTLED` (승패 확정)
  * `OPEN` / `CLOSED` ➔ `CANCELLED` (경기 취소/무효)
* 이미 `SETTLED` 또는 `CANCELLED`된 이벤트는 다시 상태가 변경되지 않으며, 동일 로그 재수신 시 멱등하게 No-op 처리합니다.

---

## §2 현재 상태

* 이미 있는 것:
  * `EventSettled` 및 `EventCancelled` 이벤트 조각 (`watched-events.ts`)
  * 테스트 픽스처 `eventSettled` 및 `eventCancelled` (`be/test/fixtures/chain-events.ts`)
  * `BettingEvent` 스키마 필드 (`status`, `winningOptionIndex`, `settledAt`, `cancelledAt`)
  * `Bet` 스키마 필드 (`payoutAmount`, `status`)
  * 인덱서 코어 및 핸들러 레지스트리 (`HANDLERS` in `handlers/index.ts`)
* 현재 없는 것:
  * `args.ts`의 `parseEventSettled`, `parseEventCancelled` 파서
  * `settle.ts` 핸들러 구현체 (`handleEventSettled`, `handleEventCancelled`)
  * `HANDLERS` 레지스트리 등록
  * `packages/test-vectors/payout/settlement.json` 공용 정산 테스트 벡터
  * 정산 핸들러 단위 및 통합 테스트 스위트

---

## §3 무엇을 할 것인가 (상세 설계)

### 3-1. `packages/test-vectors/payout/settlement.json` 테스트 벡터 작성
* **케이스 1 (정수 나누어떨어짐):** 총액 10,000, 수수료 500(5%), 순상금 9,500, 승리풀 4,000, 베팅 1,000 ➔ 배당 2,375 / 베팅 3,000 ➔ 배당 7,125
* **케이스 2 (절사/먼지 dust 발생):** 총액 10,000, 수수료 500, 순상금 9,500, 승리풀 3,000, 베팅 1,000 ➔ 배당 3,166 / 베팅 2,000 ➔ 배당 6,333 (합계 9,499, dust 1 잔류)
* **케이스 3 (승리자 0명 무승부/적중자 없음):** 승리풀 0 ➔ 전액 원금 환불 (`payoutAmount = amount`)
* **케이스 4 (경기 취소 EventCancelled):** 전액 원금 환불 (`payoutAmount = amount`)

### 3-2. 이벤트 파서 확장 (`be/src/indexer/handlers/args.ts`)
```typescript
export interface EventSettledArgs {
  eventId: string;
  winningOptionIndex: number;
  totalPool: bigint;
  winnerPool: bigint;
  rake: bigint;
}

export interface EventCancelledArgs {
  eventId: string;
}

export function parseEventSettled(args: Record<string, unknown>): ParseResult<EventSettledArgs>;
export function parseEventCancelled(args: Record<string, unknown>): ParseResult<EventCancelledArgs>;
```

### 3-3. 정산 핸들러 구현 (`be/src/indexer/handlers/settle.ts`)

#### A. `handleEventSettled(tx, event): Promise<void>`
1. `parseEventSettled(event.args)` 파싱.
2. `tx.bettingEvent.findUnique({ where: { chainEventId: parsed.eventId } })` 조회.
3. 이벤트가 없으면 에러 로깅 후 반환 (원장 순서 지연 방어).
4. **멱등성 검사:** 이미 `event.status === 'SETTLED'`인 경우 No-op.
5. 이벤트 상태 전이:
   ```typescript
   await tx.bettingEvent.update({
     where: { id: event.id },
     data: {
       status: 'SETTLED',
       winningOptionIndex: parsed.winningOptionIndex,
       settledAt: new Date(),
     },
   });
   ```
6. **미적중 베팅 일괄 종결 처리 (단일 쿼리 최적화):**
   ```typescript
   await tx.bet.updateMany({
     where: {
       eventId: event.id,
       status: 'CONFIRMED',
       optionIndex: { not: parsed.winningOptionIndex },
     },
     data: { payoutAmount: 0n },
   });
   ```
7. **승리 베팅 배당금 산출 및 갱신:**
   * 승리자가 0명(`parsed.winnerPool === 0n`)인 경우:
     모든 `CONFIRMED` 베팅을 전액 환불 (`payoutAmount = bet.amount`).
   * 승리자가 있는 경우:
     `optionIndex === parsed.winningOptionIndex`인 `CONFIRMED` 베팅들을 조회하여:
     ```typescript
     const netPool = parsed.totalPool >= parsed.rake ? parsed.totalPool - parsed.rake : 0n;
     for (const bet of winnerBets) {
       const payoutAmount = (bet.amount * netPool) / parsed.winnerPool;
       await tx.bet.update({
         where: { id: bet.id },
         data: { payoutAmount },
       });
     }
     ```

#### B. `handleEventCancelled(tx, event): Promise<void>`
1. `parseEventCancelled(event.args)` 파싱.
2. `tx.bettingEvent.findUnique({ where: { chainEventId: parsed.eventId } })` 조회.
3. **멱등성 검사:** 이미 `event.status === 'CANCELLED'`인 경우 No-op.
4. 이벤트 상태 전이:
   ```typescript
   await tx.bettingEvent.update({
     where: { id: event.id },
     data: {
       status: 'CANCELLED',
       cancelledAt: new Date(),
     },
   });
   ```
5. `tx.bet.findMany({ where: { eventId: event.id, status: 'CONFIRMED' } })` 조회 후 각 베팅에 `payoutAmount = bet.amount` 업데이트.

### 3-4. 핸들러 등록 (`be/src/indexer/handlers/index.ts`)
```typescript
export const HANDLERS: Record<string, ProjectionHandler | undefined> = {
  EventCreated: handleEventCreated,
  BetPlaced: handleBetPlaced,
  BetRejected: handleBetRejected,
  EventSettled: handleEventSettled,
  EventCancelled: handleEventCancelled,
  Transfer: handleTransfer,
};
```

---

## §4 검증 계획

### 4-1. 단위 테스트 (`be/src/indexer/handlers/settle.spec.ts` & `args.spec.ts`)
1. `args.spec.ts`: `parseEventSettled`와 `parseEventCancelled` 정상 파싱 및 비정상 입력(타입 불일치 등) 검증.
2. `settle.spec.ts`:
   * 승리자 배당금 계산 검증 (공유 테스트 벡터 일치).
   * 절사 먼지(dust) 발생 시 버림(floor) 계산 검증.
   * 미적중자 `payoutAmount = 0` 처리 검증.
   * 승리자 0명(`winnerPool = 0`) 시 전액 환불(`payoutAmount = amount`) 처리 검증.
   * `EventCancelled` 수신 시 모든 `CONFIRMED` 베팅 원금 환불(`payoutAmount = amount`) 처리 검증.
   * `QUEUED` / `REJECTED` 베팅 제외 검증.
   * 동일 이벤트 중복 수신 시 멱등성 검증 (상태 및 배당금 불변).

### 4-2. 실 DB 통합 테스트 (`be/test/settle.integration-spec.ts`)
* PostgreSQL (포트 5443) 환경에서:
  * `EventCreated` ➔ `BetPlaced` (다수 사용자) ➔ `EventSettled` 로그 발생.
  * 인덱서 `tick()` 실행 후 DB `betting_events.status == 'SETTLED'`, 각 `bets.payoutAmount` 확인.
  * `replay()` 실행 후 프로젝션 재구축 일치 확인.

### 4-3. 정적 분석
* `pnpm lint`, `pnpm typecheck`, `pnpm depcruise` 0 violations 통과.

---

## §5 하지 않을 것 (범위 제한)

* **실제 수령 지급 트랜잭션 (`Claimed` / `Refunded`):** 수령 API 및 인덱서 핸들러(`S15P21A503-195`, `S15P21A503-196`)의 소관이므로 이번 티켓에서는 `payoutAmount` 산출까지만 담당합니다.
