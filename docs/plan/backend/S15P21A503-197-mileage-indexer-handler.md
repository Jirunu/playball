# [S15P21A503-197] 마일리지 적립 인덱서 핸들러 구현 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-197](https://ssafy.atlassian.net/browse/S15P21A503-197) — `[BE] 마일리지 적립 인덱서 핸들러 구현` |
| **상위 에픽** | [S15P21A503-12](https://ssafy.atlassian.net/browse/S15P21A503-12) `[DEV] 1.5 경기 결과가 확정되고 정산된다` |
| **브랜치** | `feature/S15P21A503-197-mileage-indexer-handler` |
| **담당** | 이예준 · SP 3 · 우선순위 High · 라벨 BE |

### 완료 기준
- [ ] 정산 확정(`EventSettled`) 중 정상 배당 정산(`winnerPool > 0n`) 시점에 해당 경기의 모든 `CONFIRMED` 베팅 참여자에게 베팅액의 10%를 마일리지로 적립한다
- [ ] 마일리지 적립액은 10% 정수 절사(`floor(amount * 10 / 100)`)로 산출한다
- [ ] `mileage_grants` 테이블에 적립 이력을 생성하고 `users.mileageBalance`를 증가시키는 작업을 단일 DB 트랜잭션으로 원자적 갱신한다
- [ ] `mileage_grants.betId`의 UNIQUE 제약을 활용하여 이미 적립된 베팅에 대해서는 중복 적립 및 중복 잔액 증가를 차단한다 (Replay 재구축 안전성 보장)
- [ ] 동일 유저의 복수 베팅 건은 유저별로 마일리지 적립액을 집계(`Map<userId, totalAmount>`)하여 유저 행 락 경합 및 쿼리 수를 최소화한다
- [ ] 경기 취소 이벤트(`EventCancelled`)는 원금이 전액 환불되므로 마일리지를 적립하지 않는다
- [ ] 적중자 0명(`winnerPool === 0n`) 케이스 또한 원금이 전액 환불되므로 무위험 마일리지 어뷰징을 방지하기 위해 마일리지를 적립하지 않는다
- [ ] `QUEUED` 또는 `REJECTED` 베팅은 마일리지 적립 대상에서 엄격히 제외한다
- [ ] 단위 테스트(`mileage.spec.ts`) 및 실 DB 통합 테스트(`settle.integration-spec.ts`)를 100% 통과한다

---

## §1 왜 이 작업이 필요한가 (배경 및 불변식)

### 1-1. 베팅 참여 보상으로서의 마일리지 (Slice 1.7.2)
* 본 플랫폼에서 마일리지는 래플(추첨 응모, RaffleEvent)에 참여하기 위한 재화이며, 경기 결과(승패)와 무관하게 건전한 예측 참여를 독려하기 위해 **"참여자 전원"**에게 베팅 포인트의 10%를 적립해 줍니다.
* 정산이 확정(`EventSettled` && `winnerPool > 0n`)되는 시점에 승리자 배당금 확정과 함께 참여자 전원의 마일리지가 적립됩니다.
* 취소된 경기(`EventCancelled`) 및 적중자가 없어 원금이 전액 환불된 경기(`winnerPool === 0n`)는 유저의 실제 포인트 지출이 없으므로 마일리지를 적립하지 않습니다 (무위험 마일리지 채굴 어뷰징 원천 차단).

### 1-2. 회계적 일관성 및 원자성 (Atomicity)
* `mileage_grants` 테이블은 "어느 베팅에서 얼마가 적립되었는지"에 대한 불변 이력(Audit log)입니다.
* 사용자의 현재 잔액인 `users.mileageBalance`와 `mileage_grants`의 INSERT는 단일 트랜잭션(`tx`) 내에서 반드시 함께 수행되어야 하며, 둘 중 하나만 반영되는 부분 실패가 발생해서는 안 됩니다.

### 1-3. Replay 재구축 시의 이중 적립 방지 (Idempotency Invariant)
* `mileage_grants`는 DB 원본(오프체인) 테이블이므로 `resetProjections` 시 삭제되지 않습니다.
* 인덱서 Replay가 실행되어 과거의 `EventSettled` 로그가 다시 재생될 때, 이미 `mileage_grants`에 존재하는 `betId`에 대해 마일리지가 또다시 지급되면 사용자의 잔액이 n배로 불어나는 치명적인 금융 사고가 발생합니다.
* 따라서 **"이미 해당 `betId`로 적립 이력이 존재하면 절대 잔액을 올리지 않고 건너뛴다"**는 멱등성 가드가 필수적입니다.

---

## §2 현재 상태

* 이미 있는 것:
  * `User.mileageBalance`: BigInt, 기본값 0 (`schema.prisma` line 75)
  * `MileageGrant` 모델: `id`, `betId`(@unique), `userId`, `amount` (`schema.prisma` lines 393-409)
  * `EventSettled` 인덱서 핸들러 (`be/src/indexer/handlers/settle.ts`, `-194`에서 구현 완료)
  * `/api/v1/users/me` 응답에 `mileageBalance` 문자열 필드 지원 (`-172`)
* 현재 없는 것:
  * `EventSettled` 시점에 `mileage_grants`를 생성하고 `users.mileageBalance`를 증가시키는 로직
  * 마일리지 적립 단위 테스트 및 통합 테스트

---

## §3 무엇을 할 것인가 (상세 설계)

### 3-1. 마일리지 적립 모듈 구현 (`be/src/indexer/handlers/mileage.ts`)
```typescript
export const MILEAGE_RATE_PERCENT = 10n;

/**
 * 정산 확정된 이벤트의 모든 CONFIRMED 베팅에 대해 마일리지를 적립한다.
 *
 * @param tx Prisma 트랜잭션 클라이언트
 * @param eventId betting_events.id (내부 DB id)
 * @param winnerPool 적중자 풀 (0이면 전액 환불이므로 마일리지 미적립)
 */
export async function grantMileageForSettledEvent(
  tx: Prisma.TransactionClient,
  eventId: bigint,
  winnerPool: bigint,
): Promise<{ grantedCount: number; totalGrantedAmount: bigint }>;
```

#### 처리 절차 및 최적화:
1. **환불 케이스 가드 (`winnerPool <= 0n`):**
   적중자 풀이 0인 경우 원금 전액 환불이므로 즉시 `{ grantedCount: 0, totalGrantedAmount: 0n }` 반환.
2. **대상 베팅 조회:**
   해당 이벤트의 모든 `CONFIRMED` 베팅 조회 (`id`, `userId`, `amount`).
3. **멱등성 중복 필터링 (Replay 안전망):**
   `mileage_grants`에서 해당 `betId` 목록을 조회하여 이미 적립된 건은 제외.
   ```typescript
   const existing = await tx.mileageGrant.findMany({
     where: { betId: { in: bets.map((b) => b.id) } },
     select: { betId: true },
   });
   const alreadyGranted = new Set(existing.map((g) => g.betId));
   const targets = bets.filter((b) => !alreadyGranted.has(b.id));
   ```
4. **적립 데이터 구성 및 유저별 집계:**
   * 각 베팅별 적립액: `grantAmount = (bet.amount * 10n) / 100n`
   * `grantAmount <= 0n`인 건 제외.
   * `userGrantMap = new Map<bigint, bigint>()`으로 동일 유저의 복수 베팅 적립액을 단일 합산액으로 집계.
5. **원자적 일괄 반영:**
   * `tx.mileageGrant.createMany`로 적립 이력 일괄 생성.
   * 집계된 각 유저에 대해 `tx.user.update`로 `mileageBalance: { increment: totalAmount }` 1회 실행 (동일 유저 행 락 경합 방지).

### 3-2. `EventSettled` 핸들러 파이프라인 연계 (`be/src/indexer/handlers/settle.ts`)
* `handleEventSettled` 내에서 배당금 산출 및 DB 갱신 직후 `await grantMileageForSettledEvent(tx, eventRow.id, args.winnerPool)` 호출.
* `handleEventCancelled`는 마일리지를 적립하지 않음.

---

## §4 검증 계획

### 4-1. 단위 테스트 (`be/src/indexer/handlers/mileage.spec.ts`)
* **10% 정수 절사 검증:**
  * 1,000 PNT 베팅 ➔ 100 마일리지 적립
  * 1,055 PNT 베팅 ➔ 105 마일리지 적립 (절사 확인)
  * 9 PNT 베팅 ➔ 0 마일리지 (적립 미발생)
* **참여자 전원 적립 검증:**
  * 승리한 베팅과 패배한 베팅 모두 `CONFIRMED`이면 각각 10% 적립
  * `QUEUED` 또는 `REJECTED` 베팅은 적립 대상 제외
* **환불 케이스 미적립 검증:**
  * `winnerPool === 0n`인 경우 적립 건수 0, 잔액 증가 0 확인.
* **동일 유저 복수 베팅 집계 검증:**
  * 한 유저가 1,000과 2,000을 베팅했을 때, 300 마일리지가 단일 집계로 증가하는지 확인.
* **멱등성 및 Replay 방어 검증:**
  * 이미 `mileage_grants`에 존재하는 `betId`에 대해서는 중복 INSERT 및 잔액 increment를 시도하지 않음을 mock 검증.

### 4-2. 실 DB 통합 테스트 (`be/test/settle.integration-spec.ts` 확장)
* PostgreSQL (포트 5443) 환경에서:
  * 유저 1 (1,000 베팅, 옵션 0 승리) ➔ 배당금 2,375 + 마일리지 100 적립 (`mileageBalance: 100`)
  * 유저 2 (3,000 베팅, 옵션 0 승리) ➔ 배당금 7,125 + 마일리지 300 적립 (`mileageBalance: 300`)
  * 유저 3 (6,000 베팅, 옵션 1 패배) ➔ 배당금 0 + 마일리지 600 적립 (`mileageBalance: 600`)
  * `mileage_grants` 테이블에 3건의 이력이 정확한 금액으로 저장되었는지 검증.
  * `replay.run()` 실행 후에도 `users.mileageBalance`가 2배로 증가하지 않고 100, 300, 600을 그대로 유지하는지 확인.
  * `winnerPool === 0n` 발생 시 `mileage_grants`가 생성되지 않고 `mileageBalance`가 0으로 유지되는지 검증.
  * `EventCancelled` 발생 시 `mileage_grants`가 생성되지 않고 `mileageBalance`가 0으로 유지되는지 검증.

### 4-3. 정적 분석
* `pnpm lint`, `pnpm typecheck`, `pnpm depcruise` 0 violations 통과.

---

## §5 하지 않을 것 (범위 제한)

* **래플 응모 및 마일리지 차감 (`RaffleEntry`):** 래플 응모 API 및 티켓(`Slice 1.8`, `S15P21A503-200` 계열)의 소관이므로 이번 티켓에서는 베팅 정산 시 마일리지 적립까지만 담당합니다.
