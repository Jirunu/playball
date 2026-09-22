# ADR-0011. replay 의 재구축 범위에서 잔액을 제외한다

- **상태** 승인
- **날짜** 2026-09-14
- **관련** [S15P21A503-476](https://ssafy.atlassian.net/browse/S15P21A503-476) · 감사 `IDX-01` ·
  [ADR-0002](./0002-indexer-single-writer.md) · [ADR-0009](./0009-soft-hard-balance.md) ·
  [354 정책](../result/backend/S15P21A503-354-soft-hard-balance-policy.md)
- **범위 주의** 이 문서가 정하는 것은 **`pnpm replay` 로 무엇까지 되돌릴 수 있는가**다.
  *"누가 DB 에 쓰는가"* 는 ADR-0002 가, *"잔액을 어떻게 쪼개는가"* 는 ADR-0009 가 정한다.
  **ADR-0002 의 결론은 뒤집히지 않는다** — 원장 불가침도, 프로젝션 재구축도 그대로다.
  다만 그 *"프로젝션"* 에 잔액이 들어가지 않는다는 것을 여기서 명시한다.

## 맥락

ADR-0002 는 이렇게 적었다.

> **프로젝션은 언제든 버릴 수 있다.** 지우고 원장에서 다시 만들면 된다(`pnpm replay`).

S15P21A503-263 이 한 번 좁혔다 — 참여·AI 콘텐츠가 붙은 `betting_events` 행은 삭제·재생성이 아니라 `upsert` 정합만 보장된다는 제약이다.

**그런데 그 뒤 잔액이 인덱서 안으로 들어왔다.** S15P21A503-355 가 예약 모델을 도입하면서 `consumeReservation`·`releaseReservation` 이 핸들러에 놓였고, S15P21A503-444 가 `creditHard` 를 `claim.ts` 로 옮겼다. 이제 잔액은 *"인덱서가 쓰는 값"* 이다.

그래서 *"프로젝션은 replay 로 되돌릴 수 있다"* 를 읽은 사람은 **잔액도 되돌릴 수 있다고 이해한다.** 실제로는 [`resetProjections`](../../be/src/indexer/handlers/index.ts) 가 잔액 4칸(`softBalance`·`hardBalance`·`softReserved`·`hardReserved`)과 예약 2칸(`bets.reservedSoft`·`reservedHard`)을 **하나도 비우지 않는다.**

문제는 그 사실이 **어디에도 드러나지 않는다**는 점이다. `ReplayResult` 는 `total`·`applied`·`skipped`·`kept` 넷뿐이고 넷 다 잔액과 무관하다. 운영 사고 때 *"프로젝션 망가졌으니 replay 돌리자"* 는 판단이 문서에 근거해 내려질 수 있고, 잔액은 하나도 복구되지 않은 채 **"다 고쳤다" 로 보인다.**

## 결정

**replay 는 잔액과 예약을 재구축하지 않는다.** 그것은 replay 의 범위 밖이고, 앞으로도 범위 안으로 넣지 않는다.

1. `resetProjections` 는 잔액·예약 컬럼을 담은 테이블을 **비우지 않는다.**
2. 잔액이 어긋났을 때의 복구 수단은 replay 가 아니라 **대사(reconciliation)** 다.
   그 대사는 **`pnpm reconcile` 로 생겼다**([-586](https://ssafy.atlassian.net/browse/S15P21A503-586)).
   🔴 **다만 찾아내기만 하고 고치지는 않는다** — §결과.
3. `resetProjections` 의 삭제 목록을 넓히려면 **이 ADR 을 먼저 갱신해야 한다.**

## 근거

### 잔액을 바꾸는 호출자 11곳 중 replay 가 재생하는 것은 3곳뿐이다

`src/balance/ledger.ts` 의 잔액 변경 함수와 그 호출자를 전수 확인했다(테스트 제외).

| 원장 함수 | 호출자 | 호출자 종류 | replay 가 재생하나 |
|---|---|---|---|
| `grantSoft` | `point-transactions.service.ts` | **API** (결제 검증) | ❌ 체인 로그에 대응물이 없다 |
| `confirmToHard` | `indexer/mint-finality.service.ts` | **스케줄러** | ❌ `HANDLERS` 에 없다 |
| `creditHard` | `indexer/handlers/claim.ts` | 핸들러 | ✅ |
| `reserveForBet` | `bets.service.ts` | **API** | ❌ |
| `reserveForWithdraw` | `withdrawals.service.ts` | **API** | ❌ |
| `consumeReservation` | `handlers/bet.ts` · `handlers/withdraw.ts` | 핸들러 | ✅ |
| | `relayer/relayer.service.ts` | **스케줄러** | ❌ |
| `releaseReservation` | `handlers/bet.ts` | 핸들러 | ✅ |
| | `withdrawals.service.ts` · `relayer.service.ts` | **API·스케줄러** | ❌ |
| `clawbackSoft` | `charge-mint.worker.ts` · `charge-recovery.service.ts` | **워커** | ❌ |
| `revertToSoft` | `reorg/reorg.service.ts` | **리오그 서비스** | ❌ |

🔴 **`indexer/` 안에 있다고 replay 가 부르는 것이 아니다.** `confirmToHard` 는 `indexer/mint-finality.service.ts` 에 있지만 `ProjectionHandler` 가 아니라 스케줄러라 `HANDLERS` 에 없다 — **민팅 확정으로 오른 Hard 조차 재생되지 않는다.**

### 원장만으로는 어느 칸도 만들 수 없다

방향을 뒤집어 *"replay 가 잔액까지 재구축한다"* 를 하려면 무엇이 필요한지 적어 본다.

| 복원 대상 | 출처 | 원장인가 |
|---|---|---|
| `softBalance` | `point_transactions` 의 `CHARGE.softGranted` 합 (I3) | ❌ API 가 쓰는 테이블 |
| `hardBalance` | 체인 `balanceOf(지갑)` (I7) | ❌ **RPC 조회** |
| `softReserved`·`hardReserved` | 미결 `bets`·`point_transactions` 행별 예약 합 (I4·I5) | ❌ API 가 쓰는 테이블 |
| `bets.reservedSoft`·`reservedHard` | **복원 불가** | ❌ 어디에도 없다 |

마지막 줄이 결정적이다. ADR-0009 의 배정 규칙은

```text
reservedHard = min(amount, hardBalance − hardReserved)
reservedSoft = amount − reservedHard
```

이고 이것은 **접수 그 순간의 잔액**에 의존한다. 지나간 순간의 잔액은 어디에도 저장돼 있지 않으므로 **원리적으로 복원할 수 없다.**

즉 잔액 재구축은 여러 출처를 대조해 맞추는 일이고, 그것의 이름은 replay 가 아니라 대사다. 이름을 replay 로 두면 ADR-0002 의 핵심 주장(*"원장만으로 재구축"*)이 **더 깊이 거짓이 된다.**

## 기각한 대안

| 대안 | 기각 이유 |
|---|---|
| replay 가 잔액까지 재구축한다 | 위 표대로 **원장만으로는 불가능**하다. Soft 는 체인에 존재조차 하지 않고, Hard 는 RPC 가 필요하며, 행별 예약은 지나간 시점의 잔액에 의존해 복원 자체가 성립하지 않는다 |
| `resetProjections` 의 삭제 목록을 넓혀 "제대로" 재구축한다 | 아래 §제약 — 실측으로 두 가지 사고가 확인됐다 |
| ADR-0002 본문을 고쳐 쓴다 | ADR 은 **결정 시점의 기록**이다. 0002 의 결론(단일 기록자·원장 불가침)은 유효하고, 범위 축소는 별도 결정이라 별도 문서로 남긴다 (0010 이 0009 를 보완한 방식과 같다) |
| `ReplayResult` 에 `balancesRebuilt: false` 필드를 넣는다 | **항상 같은 값인 필드는 정보가 아니다.** 호출자가 분기할 것이 없고, 필드로 두면 *"언젠가 true 가 될 수 있다"* 는 잘못된 기대를 만든다. 종료 로그와 타입 JSDoc 으로 대신한다 |

## 🔴 제약 — 삭제 목록을 넓히면 무슨 일이 나는가 (실측)

지금 replay 를 두 번 돌려도 잔액이 어긋나지 않는다. 이유는 **잔액을 지키는 멱등 게이트가 전부 `resetProjections` 가 손대지 않는 테이블에 있기 때문**이다. 잔액도 안 지우고 게이트도 안 지우니 균형이 맞는 것뿐이다.

| 핸들러 | 잔액 변경 | 멱등 게이트 | 게이트가 있는 테이블 |
|---|---|---|---|
| `claim.ts` | `creditHard` | `claimedAt IS NULL` 인 행만 갱신 | `bets` |
| `bet.ts` | `consumeReservation` | `status === CONFIRMED && 같은 로그 → return` | `bets` |
| `bet.ts` | `releaseReservation` | `status === REJECTED → return` | `bets` |
| `withdraw.ts` | `consumeReservation` | `status = REQUESTED` 인 줄만 | `point_transactions` |
| `mileage.ts` | `mileageBalance↑` | 기존 `mileage_grants` 행 | `mileage_grants` |

**두 경로를 실제로 넣어 보고 확인했다. 결과가 서로 다르다.**

### ① `bets` 를 넣으면 — 증액 없음 + 복구 불가한 데이터 손실

```text
resetProjections 에 tx.bet.deleteMany({}) 추가 후 replay
  hardBalance 1500n 기대 → 실제 1000n (증액이 아예 일어나지 않음)
```

`handleBetPlaced` 는 행을 **찾아서 갱신만** 한다(`findBet` → `tx.bet.update`). **만들지 않는다** — 접수 서명·논스는 API 가 쓰는 사용자 데이터이기 때문이다. 그래서 지우면 게이트가 다시 무장되는 것이 아니라 **행이 영구히 사라지고**, `Claimed` 는 대상 0건으로 조기 반환한다. (운영에서는 `mileage_grants.betId` FK 때문에 삭제 자체가 실패할 가능성이 높다.)

> ⚠️ 감사 `IDX-01` 은 이 경우를 *"`Claimed` 증액이 두 번 반영된다"* 라고 적었다. **재현해 보니 그렇지 않다.** 위험하다는 결론은 같지만 **양상이 다르므로** 여기 실측을 남긴다.

### ② `mileage_grants` 를 넣으면 — 이중·삼중 적립

```text
resetProjections 에 tx.mileageGrant.deleteMany({}) 추가 후 settle.integration-spec
  마일리지 100n 기대 → 실제 300n   (replay 2회 = 3배)
  마일리지 200n 기대 → 실제 400n
```

`mileage.ts` 는 자기 게이트인 `mileage_grants` 를 **스스로 만든다**(`createMany`). 그래서 지우면 게이트가 다시 무장되고 적립이 반복된다.

🔴 **이쪽이 훨씬 밟기 쉽다.** `mileage_grants` 는 `EventSettled` 로그에서 순수하게 파생되는 것처럼 보여 *"이건 당연히 프로젝션이지"* 라는 판단이 나오기 좋다. 반면 `bets` 는 사용자 서명이 들어 있어 지우자는 판단이 나오기 어렵다.

**두 경로 모두 테스트가 잠그고 있다.**

| 목록에 넣으면 | 잡는 테스트 |
|---|---|
| `bets` | `be/test/replay.integration-spec.ts` (S15P21A503-476) |
| `mileage_grants` | `be/test/settle.integration-spec.ts` |

## 결과

- **잔액이 어긋나면 replay 로는 못 고친다.** `pnpm replay` 를 돌려도 잔액 4칸·예약 2칸은 그대로다. 종료 로그가 그 사실을 말한다.
- ✅ **대사 도구가 생겼다 — `pnpm reconcile`** ([-586](https://ssafy.atlassian.net/browse/S15P21A503-586), `be/src/reconcile/`).
  아래 네 기준을 그대로 구현했다. 종료 코드로 결과를 가른다 — `0` 어긋난 것 없음 · `1` **불일치 발견** · `2` 대사 자체 실패(`reconcile.cli.ts`).
  `1` 과 `2` 를 가르는 이유는 *"불일치 없음"* 과 *"검사를 못 했음"* 이 같은 신호가 되면 안 되기 때문이다.
- 🔴 **그래도 고치는 것은 여전히 손이다.** `ReconcileService` 는 **차이를 보고할 뿐 고치지 않는다**(`reconcile.service.ts:3`).
  *"대사 도구가 있으니 어긋나도 알아서 맞춰진다"* 로 읽으면 안 된다 — 달라진 것은 **어긋난 것을 알아챌 수 있게 됐다**는 점이다.
- **기준은 아래와 같다.** `-586` 이 이 표를 그대로 구현했다.

  | 칸 | 기준 | 출처 |
  |---|---|---|
  | `hardBalance` | `= balanceOf(지갑)` | I7 (체인) |
  | `softBalance` | `= Σ CHARGE.softGranted` | I3 (DB) |
  | `softReserved`·`hardReserved` | `= Σ 행별 예약` | I4·I5 (DB) |

- **`resetProjections` 는 앞으로도 잔액·예약 테이블을 비우지 않는다.** 넓히려면 이 ADR 을 먼저 갱신한다.
