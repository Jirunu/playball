# [S15P21A503-354] 선반영 충전의 Soft/Hard Balance 정책 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-354](https://ssafy.atlassian.net/browse/S15P21A503-354) — `[BE] 선반영 충전의 Soft/Hard Balance 정책 설계` |
| **계획서** | [`docs/plan/backend/S15P21A503-354-soft-hard-balance-policy.md`](../../plan/backend/S15P21A503-354-soft-hard-balance-policy.md) |
| **ADR** | [`docs/adr/0009-soft-hard-balance.md`](../../adr/0009-soft-hard-balance.md) — 결정 자체의 기록 |
| **브랜치** | `docs/S15P21A503-354-soft-hard-balance-policy` |
| **결과** | 잔액을 Soft·Hard 두 칸으로 쪼개고 예약을 잠금으로 표현하는 정책을 확정했다. 후속 [355](https://ssafy.atlassian.net/browse/S15P21A503-355)~[363](https://ssafy.atlassian.net/browse/S15P21A503-363)이 이 문서를 계약으로 삼아 병렬 착수할 수 있다. **코드·스키마는 한 줄도 바뀌지 않았다.** |

> **이 문서는 정책 정본이다.** 후속 티켓이 이 문서와 다르게 구현해야 할 이유를 찾으면,
> 구현을 바꾸기 전에 이 문서를 고치고 두 담당자가 합의한다.

> 🔴 **먼저 [§10 정정 사항](#10-정정-사항--358-구현-후-확인됨)을 읽는다.**
> [358](https://ssafy.atlassian.net/browse/S15P21A503-358) 구현 중에 **§1-1 · §1-2 · §2-2 · §5-1 ⑤ · §7-3** 에서,
> [356](https://ssafy.atlassian.net/browse/S15P21A503-356) 구현 중에 **§5-1·§5-3 의 접두사 · §5-3 의 건수 집계 · §7-2 의 충전 응답** 에서 문제가 확인됐다.
> 본문은 원문 그대로 두었으므로, 그 절들은 §10 과 함께 읽어야 한다.
> 358 이 올린 §10-1 ~ §10-7 은 여전히 이정태 확인 대기 중이다 — 356 은 자기 구현으로 확인한 §10-8 ~ §10-10 만 더했다.

---

## 완료 기준 대조

| # | 티켓이 요구한 것 | 이 문서의 절 |
|---|---|---|
| 1 | 로컬 확정 모사 방식 | [§4](#4-로컬-최종-확정-모사) |
| 2 | 예약 배정 | [§3](#3-예약-배정-규칙) |
| 3 | 복구 / 환불 / 한도 | [§5](#5-복구--환불--한도) |
| 4 | 기존 잔액 구조 이관 | [§6](#6-기존-잔액-구조-이관) |
| 5 | 회계 불변식 | [§2](#2-회계-불변식) |
| 6 | 로컬 검증 기준 | [§8](#8-로컬-검증-기준) |
| — | (2인 분담) 상태 전이·함수 계약·API 응답·민팅 식별·파일 경계 합의 | [§1](#1-잔액--예약-모델) · [§7](#7-함수--api-계약--두-담당자의-경계) |

여섯 개 모두 채웠다. 못 채운 것은 없다. 범위 밖으로 남긴 것은 [§9](#9-아직-안-끝난-것--남은-위험)에 적었다.

---

## §0 개념 정리

이 문서에 계속 나오는 다섯 단어를 먼저 고정한다.

| 용어 | 뜻 | 쓸 수 있는 곳 |
|---|---|---|
| **Soft Balance** | 결제 검증은 끝났지만 체인 최종 확정 전인 포인트 | 베팅 **접수·예약**만 |
| **Hard Balance** | 체인 최종 확정을 확인한 포인트. 체인 `balanceOf` 의 DB 투영 | 베팅 **온체인 전송** · **인출** |
| **예약 (Reserved)** | 이미 쓰기로 약속돼 잠긴 금액. **별도 잔액이 아니다** — Soft·Hard 안에 포함된다 | — |
| **가용 베팅액** | `(soft − softReserved) + (hard − hardReserved)` | 베팅 접수 판정 |
| **가용 인출액** | `hard − hardReserved` | 인출 접수 판정 |
| **최종 확정 (finality)** | 그 블록이 더는 뒤집히지 않는다고 볼 수 있는 상태 | Soft→Hard 전환의 유일한 조건 |

**가장 자주 틀리는 지점: `Reserved` 는 더하는 값이 아니라 빼는 값이다.**
Soft 1000 중 300 을 예약했다면 `softBalance = 1000`, `softReserved = 300` 이고 총액은 여전히 1000 이다. 1300 이 아니다.

### 왜 두 칸인가 — 한 문장 요약

인출은 **체인에 실제로 있는 토큰만** 소각할 수 있고, 베팅 접수는 **DB 가 먼저 받아** 두었다가 나중에 전송한다. 두 행위의 요구 시점이 다르므로 잔액도 두 칸이어야 한다.

---

## §1 잔액 · 예약 모델

### 1-1. 칸 구성

집계는 `users` 에, **출처는 각 원장 줄에** 둔다.

```
users
  − pointBalance                      ← 제거 (파생 계산으로 대체)
  + softBalance    BigInt @default(0)  미확정 총액 (예약 포함)
  + hardBalance    BigInt @default(0)  확정 총액   (예약 포함)
  + softReserved   BigInt @default(0)  Soft 에서 잠근 금액
  + hardReserved   BigInt @default(0)  Hard 에서 잠근 금액

bets
  + reservedSoft   BigInt @default(0)  이 베팅이 Soft 에서 잠근 금액
  + reservedHard   BigInt @default(0)  이 베팅이 Hard 에서 잠근 금액

point_transactions
  + softGranted    BigInt @default(0)  [CHARGE 전용] 이 충전이 아직 Soft 로 남긴 금액
  + reservedHard   BigInt @default(0)  [WITHDRAW 전용] 이 인출이 잠근 Hard
  + blockHash      String? @db.VarChar(66)  최종 확정 판정 기준 (§4)
```

`softGranted` 와 `reservedHard` 가 한 테이블에 방향별로 나뉘어 있는 것은 **기존 설계와 같은 방식**이다 — `paymentId` 는 CHARGE 전용이고 `signature`·`nonce`·`deadline` 은 WITHDRAW 전용이라는 스키마 주석이 이미 그 선례다. 반대쪽 방향의 줄에서는 언제나 `0` 이다.

### 1-2. `users.pointBalance` 를 제거한다

**정본을 하나로 유지하기 위해서다.** 남겨 두면 네 칸과 별개로 갱신해야 하고, 잔액을 건드리는 지점이 [§2-2](#2-2-각-불변식을-지키는-지점)의 표대로 열한 곳이라 어느 하나만 빠져도 두 값이 조용히 갈라진다. 조용히 갈라진 잔액은 예외를 던지지 않는다.

**API 필드명 `pointBalance` 는 유지한다.** `GET /api/v1/me` 는 계속 그 이름으로 값을 주되, 그 값의 정의를 *"가용 베팅액"* 으로 못 박는다 — 지금도 그 필드는 베팅 접수에서 차감된 뒤의 값이라 **의미가 바뀌지 않는다.** FE 는 새 필드를 추가로 소비할 뿐 기존 화면이 깨지지 않는다.

### 1-3. 상태 전이표

#### (a) 충전 줄 (`point_transactions`, `direction = CHARGE`)

| 상태 | 뜻 | `softGranted` | 다음 |
|---|---|---|---|
| `PAID` + `txHash` NULL | 결제 검증 통과, 민팅 미전송 | `amount` | 전송 성공 → 아래 / 장기 잔류 → 재전송 (§5-1 ②) |
| `PAID` + `txHash` 있음 | 민팅 전송됨, 최종 확정 대기 | `amount` | 확정 → `COMPLETED` / 확정 실패 → `FAILED` |
| `COMPLETED` | 최종 확정 완료. Hard 로 전환됨 | `0` | (종결) · 재조직 시 되돌림 (§5-1 ⑤) |
| `FAILED` | 확정 실패 또는 결제 거절. Soft 회수됨 | `0` | (종결) |

**상태값을 새로 만들지 않는다.** 환불 필요 표시는 `failReason` 접두사로 한다 — `REFUND_REQUIRED: …`. 이미 `REMINT_FAILED: …` 접두사를 쓰는 전례가 [`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) 에 있고, `@app/shared` 의 상태 유니온을 늘리면 FE·인덱서·테스트가 모두 그 값을 알아야 한다.

#### (b) 베팅 예약 (`bets`)

| 상태 | `reservedSoft` | `reservedHard` | 전송 가능? |
|---|---|---|---|
| 접수 직후 (Hard 충분) | `0` | `amount` | ✅ 릴레이어가 집는다 |
| 접수 직후 (Hard 부족) | `amount − reservedHard` | 가용 Hard 전액 | ❌ **충전 확정 대기** |
| Soft→Hard 전환 후 | `0` | `amount` | ✅ |
| 온체인 확정(`CONFIRMED`) | `0` | `0` | 소비 완료 |
| 거절·만료(`REJECTED`) | `0` | `0` | 예약 해제 완료 |

🔴 **`reservedSoft > 0` 인 베팅은 릴레이어가 절대 집지 않는다.** 이것이 *"Soft 로는 온체인 전송을 하지 않는다"* 의 구현 지점이다.

#### 배치 전송은 그대로 유지된다 — 조회 조건 한 줄만 는다

[`relayer.service.ts`](../../../be/src/relayer/relayer.service.ts) 의 대기열 조회에 `reservedSoft: 0` 을 더하는 것이 **전부다.** 배치 편성·제출·실패 재편성 로직은 바뀌지 않는다.

```ts
where: {
  status: 'QUEUED',
  batchId: null,
  reservedSoft: 0,        // ← 추가되는 유일한 줄
  event: { status: 'OPEN' },
},
```

**컨트랙트가 이미 이 구조를 전제하고 있기 때문이다.** [`PredictionMarket.sol`](../../../contracts/contracts/PredictionMarket.sol) 의 `placeBetBatch` 는 **항목별로 거절**한다 — `revert` 는 `NotRelayer` 하나뿐이고 나머지는 전부 `emit BetRejected(...)` 후 `continue` 다. 그리고 `_checkBet` ⑦ 이 잔액을 본다.

```solidity
// ── ⑦ 잔액 ── 이 검사를 빼면 `transferFrom` 이 되돌아 **배치 전체가 무효가 됩니다.**
if (IPointToken(_token).balanceOf(request.bettor) < request.amount) {
    return uint8(RejectReason.INSUFFICIENT_BALANCE);
}
```

즉 **체인에 토큰이 없는 베팅이 배치를 죽이지 않는 것은 이미 보장돼 있다.** `reservedSoft = 0` 조건은 그 방어를 **대체하는 것이 아니라**, 거절될 것이 뻔한 항목을 애초에 싣지 않아 **가스를 아끼는 최적화**다. 컨트랙트가 여전히 최후 방어선이다 — `hardBalance` 는 DB 투영이라 체인과 어긋날 수 있고(§3-4), 그때도 그 항목만 거절된다.

**감수하는 것**

| | 영향 |
|---|---|
| 배치가 작아질 수 있다 | Soft 에 걸린 베팅이 빠져 한 배치에 덜 실린다 → 트랜잭션 수·가스 증가. **정합성 문제는 아니다** |
| 배치 타이머 기준이 바뀐다 | `oldestWaitMs` 가 *"전송 가능한 것 중 가장 오래된 것"* 기준이 된다. 전송하지도 못할 베팅이 타이머를 붙잡지 않으므로 **오히려 맞는 동작이다** |

#### (c) 인출 줄 (`point_transactions`, `direction = WITHDRAW`)

| 상태 | `reservedHard` |
|---|---|
| `REQUESTED` · `BURNED` | `amount` (잠김) |
| `COMPLETED` | `0` (소비) |
| `FAILED` | `0` (해제) |

**인출은 Soft 를 절대 쓰지 않는다.** 접수 조건이 `amount ≤ hard − hardReserved` 하나뿐이다.

### 1-4. 판정과 갱신은 **한 문장**이어야 한다

기존 코드가 이미 쓰는 장치를 그대로 확장한다.

```ts
// 지금 (bets.service.ts:274)
await tx.user.updateMany({
  where: { id: userId, pointBalance: { gte: amount } },
  data:  { pointBalance: { decrement: amount } },
});
```

읽고 비교한 뒤 쓰면 동시 요청 둘이 같은 잔액을 읽어 **둘 다 통과한다.** Soft/Hard 로 쪼개도 이 성질은 바뀌지 않으므로, 새 예약 함수도 전부 조건부 `updateMany` 한 문장으로 판정한다. `where` 절이 두 칸을 함께 보게 되는 것이 유일한 차이다.

⚠️ **주의 — Prisma 의 `where` 는 컬럼끼리 비교하지 못한다.** `hardBalance − hardReserved ≥ amount` 를 `where` 로 직접 쓸 수 없다. 355 는 둘 중 하나를 골라야 한다.

| 방법 | 내용 |
|---|---|
| **A (권고)** | `$executeRaw` 로 `UPDATE users SET … WHERE hard_reserved + $1 <= hard_balance` 한 문장 |
| B | 트랜잭션 안에서 `SELECT … FOR UPDATE` 로 행을 잠그고 읽은 뒤 갱신 |

A 가 왕복이 하나이고 기존 장치와 같은 성질을 유지한다. B 는 Prisma 문법으로 표현되지만 잠금 시간이 길어진다. **355 담당(이정태)이 A 로 구현하고, 그 함수만이 이 컬럼들을 쓴다.**

---

## §2 회계 불변식

### 2-1. 아홉 개

| # | 불변식 | 뜻 |
|---|---|---|
| **I1** | `0 ≤ softReserved ≤ softBalance` | Soft 에서 가진 것보다 많이 잠글 수 없다 |
| **I2** | `0 ≤ hardReserved ≤ hardBalance` | Hard 에서 가진 것보다 많이 잠글 수 없다 |
| **I3** | `softBalance = Σ(그 사용자의 CHARGE 줄 softGranted)` | Soft 총액은 미확정 충전들의 합이다 |
| **I4** | `softReserved = Σ(미결 bets.reservedSoft)` | 잠금은 실제 예약의 합이다 |
| **I5** | `hardReserved = Σ(미결 bets.reservedHard) + Σ(미결 WITHDRAW 줄 reservedHard)` | 위와 같다. 베팅과 인출이 **같은 칸**을 나눠 쓴다 |
| **I6** | 민팅 확정은 `softBalance + hardBalance` 를 **바꾸지 않는다** | 전환은 이동이지 지급이 아니다 — *"총 지급액을 중복 증가시키지 않는다"* |
| **I7** | `hardBalance = balanceOf(지갑)` (정지 상태에서) | Hard 는 체인 잔액의 투영이다 |
| **I8** | 가용 베팅액 ≥ 0 · 가용 인출액 ≥ 0 | I1·I2 의 따름정리 |
| **I9** | `softReserved > 0` → `hardReserved = hardBalance` | **Soft 예약이 있다는 것은 가용 Hard 가 0 이라는 뜻이다** |

### I9 가 왜 성립하는가 — 그리고 왜 중요한가

두 규칙이 함께 만든다.

1. **접수는 가용 Hard 를 전부 먼저 쓴다**(§3-1). Soft 예약이 생겼다는 것은 Hard 를 다 썼다는 뜻이다
2. **가용 Hard 가 늘면 즉시 `rebalance` 가 Soft 예약을 흡수한다**(§3-2)

그래서 매 커밋 시점에 **`softReserved` 와 가용 Hard 가 동시에 양수일 수 없다.** 귀납적으로 유지된다 — 예약 소비는 `hard` 와 `hardReserved` 를 같은 값만큼 줄여 가용 Hard 를 바꾸지 않고, 예약 해제와 잔액 증가는 둘 다 `rebalance` 로 끝난다.

**이 불변식이 Soft 회수를 단순하게 만든다**(§3-3) — 회수 시점에 "살릴 수 있는 Hard" 를 찾는 단계가 필요 없다. 존재할 수 없기 때문이다.

🔴 **I9 가 깨지면 §3-2 의 트리거 표에서 빠진 지점이 있다는 뜻이다.** 검증에서 이 불변식이 실패하면 잔액 계산이 아니라 **호출 지점**을 의심한다.

**I7 의 "정지 상태" 정의**: 그 사용자에게 ⓐ 미확정 충전(`PAID`)이 없고 ⓑ 전송했으나 인덱싱되지 않은 베팅·인출이 없는 순간. 그 조건에서만 두 값이 정확히 같다. 진행 중인 흐름이 있으면 차이가 나는 것이 정상이고, **차이의 크기가 진행 중인 금액과 일치하는지**를 대사한다.

### 2-2. 각 불변식을 지키는 지점

계획서 §2-1 이 찾아낸 **기존 7개 지점**에 새 규칙을 붙이고, `pointBalance` 검색으로는 잡히지 않는 **신규 4개 지점**을 더한 것이다.

| 기존 지점 | 지금 하는 일 | 바뀐 뒤 | 관련 불변식 |
|---|---|---|---|
| [`transfer.ts:132`](../../../be/src/indexer/handlers/transfer.ts) 민팅 확정 | `pointBalance += value` | **최종 확정 확인 후** `soft −= softGranted` · `hard += value` · `softGranted = 0` · 예약 재배정 | I3 · **I6** |
| [`claim.ts:142`](../../../be/src/indexer/handlers/claim.ts) 상금 수령 | `pointBalance += amount` | `hard += amount` (체인에서 온 토큰이므로 Hard) · 예약 재배정 | I7 |
| [`bet.ts:230`](../../../be/src/indexer/handlers/bet.ts) 온체인 거절 환불 | `pointBalance += amount` | **증액하지 않는다.** 예약 해제 **+ 재배정** — 전송이 실패했으므로 토큰이 나간 적 없다 | I2 · I5 |
| [`relayer.service.ts:317`](../../../be/src/relayer/relayer.service.ts) 만료 환불 | `pointBalance += amount` | 위와 같다. 예약 해제 **+ 재배정** | I1 · I2 · I4 · I5 |
| [`withdrawals.service.ts:619`](../../../be/src/modules/point-transactions/withdrawals.service.ts) 인출 실패 복구 | `pointBalance += amount` | 위와 같다. 예약 해제 **+ 재배정** | I2 · I5 |
| [`bets.service.ts:274`](../../../be/src/modules/bets/bets.service.ts) 베팅 접수 | `pointBalance −= amount` | **차감하지 않는다.** Hard 우선 예약 (§3-1) | I1 · I2 · I4 · I5 |
| [`withdrawals.service.ts:476`](../../../be/src/modules/point-transactions/withdrawals.service.ts) 인출 접수 | `pointBalance −= amount` | **차감하지 않는다.** Hard 예약만 | I2 · I5 |
| **(신규)** 충전 선지급 | — | `soft += amount` · `softGranted = amount` | I3 |
| **(신규)** 확정 실패 회수 | — | `soft −= softGranted` · `softGranted = 0` · LIFO 해제 (§3-3) | I1 · I3 |
| **(신규)** [`bet.ts`](../../../be/src/indexer/handlers/bet.ts) 베팅 **온체인 확정** | **아무것도 안 한다** (접수 때 이미 깎았으므로) | `hard −= amount` · `hardReserved −= amount` | I2 · I5 · I7 |
| **(신규)** [`withdraw.ts`](../../../be/src/indexer/handlers/withdraw.ts) 인출 **소각 확정** | **아무것도 안 한다** (접수 때 이미 깎았으므로) | `hard −= amount` · `hardReserved −= amount` | I2 · I5 · I7 |

🔴 **마지막 두 행을 놓치기 쉽다.** 두 확정 핸들러는 지금 잔액에 **손대지 않는다** — 접수가 이미 차감했기 때문이다. 그래서 `pointBalance` 전수 검색에 잡히지 않는다. 새 모델에서는 접수가 차감하지 않으므로 **실제 차감이 이 두 곳으로 옮겨온다.** 여기를 빠뜨리면 예약이 영원히 풀리지 않고 잔액이 줄지 않아, 사용자가 같은 돈을 두 번 쓴다.

🔴 **가장 큰 의미 변화는 3~7행이다.** 지금은 접수가 **차감**하고 실패가 **환불**하지만, 새 모델에서는 접수가 **예약**하고 실패가 **해제**한다. 잔액이 실제로 줄어드는 시점은 **온체인 확정 하나**로 옮겨간다.

```
지금:  접수 → 잔액 −  ⋯ 실패 → 잔액 +   (두 번 움직인다)
이후:  접수 → 예약 +  ⋯ 실패 → 예약 −   (잔액은 안 움직인다)
                     ⋯ 성공 → 잔액 − , 예약 −
```

**"환불" 이라는 말이 사라진다.** 나간 적 없는 돈을 돌려줄 수는 없다. 이것이 이중 지급을 구조적으로 막는다 — 해제가 두 번 실행돼도 예약이 이미 0 이면 아무 일도 일어나지 않지만, 지금의 환불은 두 번 실행되면 잔액이 두 번 는다.

---

## §3 예약 배정 규칙

### 3-1. 접수 — Hard 우선, 부족분만 Soft (티켓 확정 사항)

```
reservedHard = min(amount, hard − hardReserved)
reservedSoft = amount − reservedHard
접수 조건    = reservedSoft ≤ soft − softReserved
```

**왜 Hard 우선인가**: Hard 로 덮인 베팅은 즉시 전송되고, Soft 에 걸친 베팅은 충전 확정을 기다린다. 빠른 전송이 목적이므로 확정된 것부터 쓴다.

**감수하는 UX**: 베팅할수록 **가용 인출액이 먼저 줄어든다.** 사용자가 Soft 1000 · Hard 1000 을 갖고 300 을 베팅하면 인출 가능액이 1000 → 700 이 된다. Soft 를 먼저 쓰면 인출액이 유지되지만 그 베팅은 확정될 때까지 전송되지 못한다. **전송 지연보다 인출액 감소가 낫다**고 판단했다 — 티켓의 확정 사항이며, 화면이 이 사실을 안내한다(362).

### 3-2. Soft→Hard 전환 — 재배정 함수 하나로 통일한다

전환을 민팅 확정에만 붙이지 않고, **가용 Hard 가 늘어나는 모든 지점에서 부르는 멱등 함수**로 만든다.

```
rebalanceReservations(tx, userId):
    X = min(softReserved, hard − hardReserved)      # 옮길 수 있는 최대량
    if X = 0: return
    대기 베팅(reservedSoft > 0)을 deadline 오름차순으로 훑으며
        d = min(X 남은 양, bet.reservedSoft)
        bet.reservedSoft −= d ; bet.reservedHard += d
        user.softReserved −= d ; user.hardReserved += d
```

#### 정렬 키는 `deadline` 이다 — `createdAt` 이 아니다

**가장 먼저 죽을 베팅부터 살린다.** 재배정으로 옮길 수 있는 Hard 는 유한하므로, 누구를 먼저 덮느냐가 곧 **누가 만료되느냐**를 정한다.

```
베팅 A  10:00 접수 · 만료 20:00   ← 여유 10시간
베팅 B  10:05 접수 · 만료 12:00   ← 2시간 뒤 죽는다
```

`createdAt` 순이면 A 를 먼저 덮고 **B 가 만료된다.** 살릴 수 있었는데 순서 때문에 잃는 것이다. `deadline` 순이면 B 를 먼저 덮고, A 는 여유가 있으니 **다음 전환 기회를 기다린다.** 구제되는 베팅 수가 늘어난다.

**`deadline` 이 만료 시계의 정본이다.** 릴레이어의 만료 판정([`relayer.service.ts`](../../../be/src/relayer/relayer.service.ts) 의 `expireStaleBets`)이 `deadline ≤ now + 여유` 로 죽일 대상을 고르므로, 살리는 쪽도 **같은 값으로 정렬해야** 판정이 어긋나지 않는다. `createdAt` 은 그 시계의 근사치일 뿐이다 — 접수가 이르다고 마감이 이른 것은 아니다.

⚠️ **감수하는 것**: 나중에 신청한 사람이 먼저 전송될 수 있다. 접수 순서를 기대한 사용자에게는 어색할 수 있으나, **접수 순서는 애초에 온체인 반영 순서를 보장하지 않는다** — 배치 편성과 채굴 순서가 그것을 이미 흔든다(티켓 -357 의 *"호출 순서만으로 베팅 실행 순서를 보장하지 않는다"*). 잃는 것이 없는 순서보다 **베팅이 실제로 덜 죽는 쪽**을 택했다.

> **회수(§3-3)의 LIFO 는 `createdAt` 기준으로 남는다.** 정렬 키가 서로 다른 것은 실수가 아니다 — 전환은 *"누가 먼저 죽나"* 를 묻고(시간 = `deadline`), 회수는 *"어느 예약이 그 충전 때문에 생겼나"* 를 묻는다(인과 = `createdAt`). 질문이 다르므로 키도 다르다.

#### 부르는 지점 — **"가용 Hard 가 는다"가 기준이다**

🔴 **`hard` 가 느는 것만 보면 안 된다.** 가용 Hard 는 `hard − hardReserved` 이므로 **`hardReserved` 가 줄어도 는다.**

| 지점 | 무엇이 바뀌나 | 부르나 |
|---|---|---|
| 민팅 확정 (§5-1) | `hard` ↑ | ✅ |
| 상금 수령 ([`claim.ts`](../../../be/src/indexer/handlers/claim.ts)) | `hard` ↑ | ✅ |
| **예약 해제** (베팅 거절·만료 · 인출 실패) | **`hardReserved` ↓** | ✅ **놓치기 쉽다** |
| 예약 소비 (온체인 확정) | `hard` ↓ · `hardReserved` ↓ (같은 값) | ❌ 가용 Hard 불변 |
| 재조직 되돌림 | `hard` ↓ | ❌ 오히려 준다 |

**예약 해제를 빠뜨리면 이런 일이 난다.**

```
베팅 A(reservedHard 500) 거절 → hardReserved −= 500 → 가용 Hard 500 생김
   그런데 rebalance 가 안 불리면
→ Soft 에 걸린 베팅 B 를 500 으로 살릴 수 있는데도 전송되지 못한 채 만료된다
```

그래서 **`releaseReservation` 은 언제나 마지막에 `rebalanceReservations` 를 부른다.** 이 한 줄이 아래 I9 를 성립시키고, 덕분에 Soft 회수(§3-3)가 단순해진다.

#### 전환이 항상 가능함의 증명 (I1·I2 가 성립하는 상태에서)

민팅 확정 직후 `soft' = soft − V`, `hard' = hard + V` 이고, I1 을 회복하려면 최소 `max(0, softReserved − soft')` 만큼 옮겨야 한다. I3 에 의해 `V ≤ soft` 이므로 그 값은 `softReserved` 이하이고, I2 에 의해 `hard' − hardReserved ≥ V` 이므로 그 값 이상을 옮길 여유가 있다. 즉 위 `X` 는 **언제나 필요량 이상**이다. 별도의 예외 처리가 필요 없다.

### 3-3. Soft 회수 — LIFO, 베팅 단위로 통째 해제

충전 확정이 실패하면 그만큼의 Soft 가 사라진다. 그 Soft 에 기대던 예약을 정리해야 한다.

```
clawbackSoft(tx, userId, chargeId):
  ① soft −= softGranted ; softGranted = 0 ; status = FAILED
  ② while softReserved > soft:
         가장 최근(createdAt 내림차순, LIFO) 대기 베팅 하나를 통째로 해제
         → REJECTED , reservedSoft = 0 , reservedHard = 0
         (releaseReservation 이 내부에서 rebalance 까지 한다)
```

**"남는 Hard 로 살려 보는" 단계를 두지 않는다.** I9 에 의해 `softReserved > 0` 이면 가용 Hard 는 **0 이다** — 살릴 Hard 자체가 존재할 수 없다. 회수 직전에 `rebalance` 를 부르는 단계를 넣어 봤자 언제나 아무 일도 하지 않는다. *일어날 수 없는 상황에 코드를 넣지 않는다*(CLAUDE.md §2-2).

**②가 LIFO 인 이유**: 실패한 충전에 기대어 생긴 예약은 그 충전 **이후**에 만들어진 것들이다. 최근 것부터 걷어야 원인에 가장 가까운 예약이 걸린다.

**해제가 다시 Hard 를 풀어 준다**: 통째 해제된 베팅에 `reservedHard` 가 있었다면 그만큼 가용 Hard 가 생기고, `releaseReservation` 안의 `rebalance` 가 **남은 대기 베팅을 곧바로 전송 가능 상태로 올린다.** 충전 하나가 실패해도 나머지가 최대한 살아남는다.

#### 🔴 전송 대상과 회수 대상은 **겹치지 않는다**

회수가 "전송 중인 베팅을 뒤에서 취소해 버리는" 경쟁은 **생길 수 없다.** 두 집합의 조건이 서로 배타적이기 때문이다.

| | 조건 |
|---|---|
| 릴레이어가 집는 베팅 | `reservedSoft = 0` |
| 회수가 해제하는 베팅 | `reservedSoft > 0` |

의미상으로도 맞다 — `reservedSoft = 0` 은 **그 베팅이 온체인 토큰으로 완전히 뒷받침된다**는 뜻이라, 충전 하나가 실패해도 흔들릴 이유가 없다. 기존 `expireStaleBets` 가 `batchId: null` 로 배치 중인 건을 보호하는 것과 같은 방식이고, 이쪽은 조건이 **한 단계 더 앞**에 있다.

⚠️ **이 성질이 성립하려면 회수 후보 조회가 반드시 `reservedSoft > 0` 이어야 한다.** 조건을 `status = QUEUED` 같은 것으로 넓히면 **전송 중인 베팅이 회수 대상에 들어오고**, 온체인에서는 성사됐는데 DB 에서는 취소된 건이 생긴다. 359 담당이 지켜야 할 지점이다.

**부분 해제를 하지 않는 이유**: 베팅은 `amount` 전액이 예약돼야 성립한다. 300 짜리 베팅의 예약을 200 으로 줄이면 전송할 수도, 취소된 것도 아닌 상태가 된다. **베팅 단위로 통째 해제**하면 그런 중간 상태가 생기지 않는다. 초과 해제분은 그대로 가용액으로 돌아간다.

### 3-4. 예약 우회 차단

**잔액 네 칸을 쓰는 코드는 공용 모듈 하나뿐이어야 한다** ([§7-1](#7-1-공용-잔액-모듈-함수-계약)). 이것이 지켜지는지 확인하는 방법:

| 확인 | 방법 |
|---|---|
| 코드 경로 | `softBalance|hardBalance|softReserved|hardReserved` 전수 검색 결과가 공용 모듈 + 마이그레이션 + 테스트뿐인가 |
| 모듈 경계 | `pnpm depcruise` — 다른 모듈이 이 컬럼에 직접 닿지 않는지 |
| 사용자 직접 호출 | **막을 수 없다.** 사용자가 지갑으로 컨트랙트를 직접 부르면 DB 예약을 거치지 않는다 |

🔴 **마지막 행이 실재하는 한계다.** 사용자가 `PredictionMarket` 을 직접 호출해 베팅하거나 토큰을 전송하면 DB 는 그 사실을 **인덱서가 로그를 읽을 때까지 모른다.** 그때 `hardBalance` 가 체인보다 앞서 있을 수 있고, 다음 인출이 온체인에서 거절된다.

이것은 새로 생긴 위험이 아니다 — 지금도 `pointBalance` 가 같은 성질이다. **완화**: 인덱서가 `Transfer` 로그로 예상 밖의 잔액 변화를 감지하면 대사 경고를 남기고, 인출은 온체인 거절 시 예약을 해제한다(기존 [`withdrawals.service.ts`](../../../be/src/modules/point-transactions/withdrawals.service.ts) 복구 경로 그대로). **근본 차단은 컨트랙트 수준의 권한 제어가 필요하고, 그건 이 티켓의 범위가 아니다.**

---

## §4 로컬 최종 확정 모사

### 4-1. 지금은 **최종 확정을 보지 않는다**

[`transfer.ts`](../../../be/src/indexer/handlers/transfer.ts) 의 `confirmMint` 은 로그를 읽은 **즉시** 확정한다. 재조직이 일어나 그 블록이 사라져도 되돌리는 경로가 없다. 로컬 Hardhat 은 재조직이 없어 지금까지 문제가 되지 않았다.

### 4-2. 판정 포트를 만든다

```ts
type Finality = 'FINAL' | 'PENDING' | 'REORGED' | 'UNKNOWN';

interface FinalityPort {
  check(chainId: number, blockNumber: bigint, blockHash: string): Promise<Finality>;
}
```

판정 규칙:

| 결과 | 조건 | 처리 |
|---|---|---|
| `FINAL` | `latest − blockNumber ≥ CHAIN_CONFIRMATIONS` **그리고** 그 높이의 블록 해시가 기록된 값과 같다 | Soft→Hard 전환 |
| `PENDING` | 확인 수 미달, 해시는 일치 | 다음 틱에 다시 본다 |
| `REORGED` | 해시가 다르다 | 되돌린다 (§5-1 ⑤) |
| `UNKNOWN` | RPC 조회 실패 | **아무것도 하지 않는다** |

🔴 **`UNKNOWN` 에서 전환하지 않는다. 확인 수를 임의 값으로 대체하지도 않는다.** 티켓이 *"최종 확정 확인 불가 시 Hard 전환을 보류하며 일정 블록 수로 임의 대체하지 않는다"* 로 못 박았다. 조회에 실패했다는 것은 "확정됐다"가 아니라 **"모른다"** 이고, 모르는 상태에서 Hard 로 올리면 인출이 온체인에서 거절된다.

### 4-3. 두 조건을 **모두** 보는 이유

확인 수만 보면 재조직을 놓친다. 블록 5개가 더 쌓였어도 그 5개가 **다른 갈래**일 수 있다. 해시만 보면 재조직 확률이 아직 높은 최신 블록을 확정으로 오인한다. 둘 다 봐야 한다.

**재료는 이미 다 있다.** `ChainEvent` 에 `blockHash` 컬럼이 있고, `CHAIN_CONFIRMATIONS` 환경변수(기본 5)가 이미 정의돼 있다. 충전 줄에 `blockHash` 를 추가로 저장해(§1-1) 나중에 대조할 수 있게 하는 것이 유일한 스키마 추가다.

### 4-4. 로컬 모사

| 모사 대상 | 방법 |
|---|---|
| 확정 대기 | `evm_setAutomine(false)` 로 자동 채굴을 끄고 `evm_mine` 을 원하는 수만큼 부른다 |
| 확정 | `CHAIN_CONFIRMATIONS` 만큼 `evm_mine` |
| **재조직** | `evm_snapshot` 으로 스냅샷 → 민팅 → `evm_revert` 로 되돌리고 다른 트랜잭션을 채굴 → 같은 높이에 다른 해시 |
| 조회 실패 | `FinalityPort` 의 목 어댑터가 `UNKNOWN` 을 돌려준다 |

**Amoy 는 이 티켓의 범위가 아니다.** Polygon 은 확정 개념이 다르고(체크포인트·`finalized` 태그), 그 조회가 RPC 제공자에서 지원되는지는 후속 체인 전환 작업이 실측한다. `FinalityPort` 를 인터페이스로 둔 이유가 그것이다 — **어댑터만 갈아 끼우면 되고, 판정을 쓰는 쪽은 바뀌지 않는다.**

---

## §5 복구 · 환불 · 한도

### 5-1. 장애 5종 분류

**타임아웃은 실패의 증거가 아니다.** 이 표의 핵심은 ②③④를 섞지 않는 것이다.

| # | 분류 | 판별 | Soft | 예약 | 원장 |
|---|---|---|---|---|---|
| ① | **전송 전 확실 실패** | `REVERTED` · `INSUFFICIENT_GAS_FUNDS` (서명 전에 터진다) | **회수** | LIFO 해제 | `FAILED` + `REFUND_REQUIRED:` |
| ② | **미전송** | `txHash` NULL 이고 `CHARGE_REMINT_AFTER_MINUTES` 경과 | 유지 | 유지 | `PAID` 유지, **재전송** |
| ③ | **전송 후 결과 불명** | `txHash` 있으나 영수증 없음 / `CHAIN_UNREACHABLE` | **유지** | **유지** | `PAID` 유지, **보류** |
| ④ | **확정 실패** | 영수증 `status = 0`, 또는 지갑·금액 불일치 | **회수** | LIFO 해제 | `FAILED` + `REFUND_REQUIRED:` |
| ⑤ | **재조직** | 블록 해시 불일치 (§4-2 `REORGED`) | **복원** | 되돌림 | `COMPLETED` → `PAID` |

🔴 **③에서 신규 nonce 로 재민팅하지 않는다.** 그 트랜잭션이 실제로 채굴됐을 수 있고, 다시 보내면 **이중 민팅**이 된다. 357 이 전송 식별정보(계정 nonce·서명된 트랜잭션)를 영속화하므로, 재전송이 필요하면 **같은 트랜잭션을 그대로 다시 브로드캐스트**한다. 그러면 이미 채굴됐을 때 노드가 거절하고, 안 갔으면 성공한다.

**⑤ 재조직 되돌림의 순서**: `hard −= V` · `soft += V` · `softGranted = V` 복원 · `status = PAID`. 이때 `hardReserved > hardBalance` 가 되면(그 Hard 로 이미 베팅·인출을 예약했다면) **후속 예약을 보류 대상으로 표시하고 대사 경고를 남긴다.** 자동으로 베팅을 죽이지 않는다 — 재조직은 드물고, 잘못 죽이면 되살릴 수 없다. 363 이 이 경로를 교차 검증한다.

### 5-2. 환불 — **상태만 기록하고 실행하지 않는다** (Q3 확정)

#### 먼저, 환불은 예약 해제·인출과 **다른 것**이다

셋이 자주 섞인다. 움직이는 대상이 각각 다르다.

| | 무엇이 움직이나 | 어디서 | 언제 | 체인을 거치나 |
|---|---|---|---|---|
| **예약 해제** | **아무것도 안 움직인다.** 잠금만 풀린다 | 우리 DB 안 | 베팅 거절·만료, 충전 확정 실패 | ❌ |
| **인출(출금)** | 포인트 → 소각 → 오프체인 지급 | 체인 + 오프체인 | **사용자가 원할 때** | ✅ 소각 |
| **환불** | **사용자가 낸 현금** | **PG** | **결제는 됐는데 포인트가 안 남았을 때** | ❌ **소각할 토큰이 애초에 없다** |

**환불이 필요한 상황은 정확히 하나다 — "돈은 받았는데 포인트를 못 줬다".**

```
결제 승인 ✅  →  Soft 지급 ✅  →  민팅 확정 ❌  →  Soft 회수
                                                    ↑
                              여기서 사용자에게 남은 것: 아무것도 없음
                              그런데 결제는 이미 됐다  →  환불해야 한다
```

두 경우뿐이다.

| 경우 | §참조 |
|---|---|
| 민팅이 확실히 실패했거나 확정에 실패해 Soft 를 회수했다 | §5-1 ①④ |
| 한도 초과로 선지급을 거절했다 (결제는 이미 승인된 뒤였다) | §5-3 |

**인출과 헷갈리지 않는 법**: 인출은 *포인트를 가진* 사용자가 그것을 현금화하는 **정상 경로**이고 체인에서 토큰을 소각해야 한다. 환불은 *포인트를 받지 못한* 사용자에게 결제를 되돌리는 **예외 경로**이고, 체인에 아무것도 없으므로 소각할 것도 없다 — 순수 오프체인 결제 취소다.

**예약 해제와 헷갈리지 않는 법**: 베팅이 죽어서 잔액이 다시 쓸 수 있게 되는 것은 **환불이 아니다.** 사용자가 가진 총액은 그대로이고 잠금만 풀린 것이다. 그래서 §2-2 에서 *"환불이라는 말이 사라진다"* 고 적었다 — **이 문서에서 "환불" 은 오직 결제 환불 하나만 가리킨다.**

#### 무엇을 자동으로 하나

| 자동 | 수동 |
|---|---|
| 예약 해제 · Soft 회수 · `FAILED` 기록 · `REFUND_REQUIRED:` 접두사 | 실제 결제 환불 |

**모킹 PG 라 자동 환불을 실행할 상대가 없다.** 실제 PG 로 바뀌면 이 자리에 환불 호출이 들어가고, 그때 신뢰 범위가 달라진다는 것을 356 이 문서화한다.

운영이 처리할 대상을 찾는 질의는 다음 하나다.

```sql
SELECT id, user_id, amount, fail_reason, updated_at
FROM point_transactions
WHERE direction = 'CHARGE' AND status = 'FAILED'
  AND fail_reason LIKE 'REFUND_REQUIRED:%'
ORDER BY updated_at;
```

### 5-3. 한도 — 사용자별 총액 + 건수 (Q2 확정)

| 환경변수 | 뜻 | 로컬 제안값 |
|---|---|---|
| `SOFT_BALANCE_MAX_PER_USER` | 사용자 한 명의 Soft 총액 상한 | `100000` |
| `SOFT_PENDING_MAX_COUNT` | 사용자 한 명의 미확정(`PAID`) 충전 건수 상한 | `5` |
| `CHARGE_REMINT_MAX_ATTEMPTS` | ②의 재전송 시도 상한. 초과 시 수동 확인 대상 | `3` |

**왜 상한이 필요한가**: 체인이 죽어 있는 동안 Soft 는 계속 쌓인다. 상한이 없으면 확정 실패 시 회수할 금액이 무한이고, 그 사이 그 Soft 로 접수된 베팅이 전부 죽는다. **상한은 장애 시 손실의 상한이다.**

**초과 시 무엇이 일어나는가**: 결제는 이미 승인된 뒤 API 가 호출되므로 요청을 그냥 거절할 수 없다. `FAILED` + `failReason = 'SOFT_LIMIT_EXCEEDED: … REFUND_REQUIRED'` 줄을 남기고 **민팅을 보내지 않는다.** 거절 케이스([`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) 의 `REJECTED` 경로)와 같은 모양이다.

**그 전에 막는 것이 낫다**: FE 는 충전 화면 진입 시 한도 정보를 함께 받아(§7-2) 결제 자체를 시작하지 않게 한다. 이것이 1차 방어이고, 위의 서버 검사가 2차 방어다.

### 5-4. 장기 지연 시 신규 선지급 중단

`SOFT_PENDING_MAX_COUNT` 가 이 역할을 겸한다. 확정이 안 되면 미확정 건수가 쌓이고, 상한에 닿으면 그 사용자는 더 선지급받지 못한다. **전역 스위치를 따로 두지 않는다** — 요청받지 않은 설정 옵션이고, 사용자별 상한으로 이미 손실 상한이 잡힌다.

---

## §6 기존 잔액 구조 이관

### 6-1. 이관 시점의 사실관계

- `pointBalance` 는 **확정된 잔액에서 진행 중 예약분이 이미 빠진 값**이다 (접수가 즉시 차감하므로)
- 미확정 충전(`PAID`)은 **`pointBalance` 에 반영되지 않았다** (민팅 확정에서만 는다)
- 따라서 이관 시점의 Soft 는 **0 이다**

### 6-2. 공식

사용자별로 **한 트랜잭션**에.

```
미결예약 := Σ(bets.amount   WHERE status = 'QUEUED')
          + Σ(point_transactions.amount
              WHERE direction = 'WITHDRAW' AND status IN ('REQUESTED','BURNED'))

hardBalance   := pointBalance + 미결예약
hardReserved  := 미결예약
softBalance   := 0
softReserved  := 0

bets(QUEUED)          .reservedHard := amount ,  .reservedSoft := 0
point_transactions(WITHDRAW, 미결) .reservedHard := amount
point_transactions(CHARGE,  PAID)  .softGranted  := 0     ← 아래 6-4
```

### 6-3. 검증식 — 중복 계산이 없음의 증거

```
이관 후 가용 베팅액 = (0 − 0) + (pointBalance + 미결예약 − 미결예약) = pointBalance
이관 후 가용 인출액 = pointBalance + 미결예약 − 미결예약           = pointBalance
```

**둘 다 이관 전 `pointBalance` 와 정확히 같다.** 사용자가 쓸 수 있는 금액이 이관으로 바뀌지 않는다. 마이그레이션이 이 등식을 전수 검사하고, 하나라도 어긋나면 실패시킨다.

### 6-4. 이관 시점에 떠 있던 `PAID` 충전

`softGranted = 0` 으로 둔다. 그러면 민팅이 확정될 때 `soft −= 0` · `hard += value` 가 되어 **기존 동작과 정확히 같다.** 특별 취급 코드가 필요 없다 — 새 로직이 옛 줄을 자연스럽게 흡수한다.

### 6-5. 롤백

**전제조건: `softBalance = 0` 인 사용자만 안전하게 되돌릴 수 있다.**

```
pointBalance := (soft − softReserved) + (hard − hardReserved)
```

Soft 가 남아 있는 상태에서 되돌리면 그 값이 `pointBalance` 에 섞여 들어가 **체인에 없는 포인트를 확정 잔액으로 만든다.** 그래서 롤백 절차는 다음 순서다.

1. 충전 API 를 막아 신규 Soft 유입을 멈춘다
2. 미확정 충전이 전부 확정 또는 실패로 정리될 때까지 기다린다 (`softBalance = 0`)
3. 위 공식으로 되돌린다

**즉시 롤백이 필요한 긴급 상황이면** Soft 를 버리는(회수하는) 선택이 남는다 — 그 사용자들에게는 `REFUND_REQUIRED` 가 남고 운영이 처리한다. 이 경우 **사용자가 이미 그 Soft 로 접수한 베팅이 전부 죽는다.** 감수해야 하는 대가이고, 그래서 1~3 이 기본 절차다.

---

## §7 함수 · API 계약 — 두 담당자의 경계

티켓이 요구한 *"잔액·예약 상태 전이 / 함수 계약 / API 응답 / 민팅 식별 정보 / 파일 경계 합의"* 다.

### 7-1. 공용 잔액 모듈 (함수 계약)

**소유자: 이정태 (355).** 이 함수들만이 네 칸을 쓴다. 전부 `Prisma.TransactionClient` 를 받아 **호출자의 트랜잭션 안에서** 실행된다.

| 함수 | 하는 일 | 부르는 쪽 |
|---|---|---|
| `grantSoft(tx, userId, chargeId, amount)` | `soft +=` · `softGranted = amount` · 한도 검사 | 356 충전 |
| `confirmToHard(tx, userId, chargeId, amount)` | `soft −=` · `hard +=` · `softGranted = 0` · `rebalance` 호출 | 358 확정 인덱서 |
| `clawbackSoft(tx, userId, chargeId)` | §3-3 — Soft 회수 + LIFO 통째 해제 | 359 복구 |
| `reserveForBet(tx, userId, betId, amount)` | Hard 우선 예약. `{reservedSoft, reservedHard}` 또는 부족 오류 | 360 베팅 접수 |
| `reserveForWithdraw(tx, userId, ptxId, amount)` | Hard 만 예약 | 361 인출 접수 |
| `consumeReservation(tx, kind, id)` | 온체인 확정 — 잔액과 예약을 함께 줄인다 | 360 · 361 인덱서 |
| `releaseReservation(tx, kind, id)` | 거절·만료·실패 — 예약을 되돌리고 **끝에 `rebalance` 를 부른다**(§3-2). **멱등** | 359 · 360 · 361 |
| `rebalanceReservations(tx, userId)` | §3-2. **멱등** | **가용 Hard 가 느는 모든 지점** — 민팅 확정 · 상금 수령 · **예약 해제** |

🔴 **`releaseReservation` 과 `rebalanceReservations` 는 멱등이어야 한다.** 인덱서 재처리·워커 재시작·복구 스케줄러가 같은 대상을 두 번 부를 수 있다. 예약이 이미 0 이면 아무 일도 일어나지 않는 것이 정답이다. **이 성질이 359(충전 실패)와 360(베팅 접수)이 서로의 파일을 건드리지 않고 협력하는 방법이다** — 359 는 `releaseReservation` 만 부르고 `bets` 테이블 갱신 로직은 360 이 소유한다.

### 7-2. API 응답 필드 (356 → 362)

#### 전용 엔드포인트를 하나 만든다 — `GET /api/v1/me/balance`

**가용 베팅액과 가용 인출액이 다른 숫자가 되는 것이 이 설계의 핵심인데, 사용자가 그 둘을 구별할 방법이 있어야 한다.** 지금은 `GET /api/v1/me` 의 `pointBalance` 하나뿐이라 *"1700 있는데 왜 1000 밖에 인출이 안 되지"* 를 화면이 설명할 수 없다.

`GET /me` 에 필드만 얹지 않고 **엔드포인트를 따로 두는 이유**는 하나다 — **폴링**. 충전 확정을 기다리는 동안 화면은 잔액을 주기적으로 다시 읽어야 하는데(362 의 *"지연·실패·회수에도 서버와 일치"*), `GET /me` 는 이메일·전화번호·주소를 함께 돌려준다. **개인정보를 몇 초마다 다시 실어 보내게 된다.** 잔액은 이제 필드가 열 개짜리 독립된 자원이므로 자기 주소를 갖는 것이 맞다.

⚠️ **정본이 둘이 되면 안 되므로**, 두 엔드포인트는 **같은 서비스 메서드 하나**를 호출해 같은 값을 만든다. 계산을 두 벌 쓰지 않는다.

| 엔드포인트 | 용도 | 잔액 필드 |
|---|---|---|
| `GET /api/v1/me` | 프로필 조회 (기존) | 기존 `pointBalance` **유지** — FE 호환 |
| **`GET /api/v1/me/balance`** | **잔액 전용 · 폴링 대상** | 아래 전체 |

#### 응답 본문

```jsonc
{
  "pointBalance": "1700",          // = availableForBet. 기존 필드, 의미 불변
  "softBalance": "1000",           // 미확정 총액 (예약 포함)
  "hardBalance": "1000",           // 확정 총액   (예약 포함)
  "softReserved": "300",           // Soft 에서 잠긴 금액
  "hardReserved": "0",             // Hard 에서 잠긴 금액
  "availableForBet": "1700",       // (soft−softReserved)+(hard−hardReserved)
  "availableForWithdraw": "1000",  // hard−hardReserved
  "softLimit": "100000",           // 한도 안내용 (§5-3)
  "softPendingCount": 1,
  "softPendingLimit": 5
}
```

- **전부 문자열**이다. 금액은 BIGINT 이고 API 경계는 최소 단위 문자열로 통일한다는 기존 규칙 그대로다. 건수만 숫자다
- `availableForBet` 과 `pointBalance` 는 **같은 값**이다. 중복이지만, FE 가 새 이름으로 옮겨 갈 동안 둘 다 둔다
- 충전 생성 응답에는 **잔액을 싣지 않는다.** 지금 DTO 주석이 정한 규칙이고(정본은 이제 `GET /me/balance`), 두 곳이 잔액을 말하면 갈라진다
- **기존 컨벤션에 그대로 맞는다** — [`api_convention.md`](../../api_convention.md) §3.1 이 *"내 것 조회는 `/me` 하위로 통일"* 하고 `GET /me/bets` · `GET /me/claims` · `GET /me/entries` 가 이미 그 모양이다. 새 규칙을 만드는 것이 아니다

**베팅 접수 응답**의 `pointBalance` 도 같은 정의(가용 베팅액)로 유지한다.

**충전 상태 표시**(362): `PAID` = 확정 대기 · `COMPLETED` = 확정 · `FAILED` = 실패. 상태값을 늘리지 않았으므로 FE 는 기존 세 값만 안다(§1-3 (a)).

### 7-3. 민팅 식별 정보 (357 → 358)

| 제공자 | 소비자 | 계약 |
|---|---|---|
| 357 (이정태) | 358 (이예준) | 358 은 `(chainId, txHash)` 로 영수증을 조회해 판정한다. 357 이 전송 **전에** 그 값을 영속화한다 |
| 358 | — | 판정은 `FinalityPort.check(chainId, blockNumber, blockHash)` 하나만 쓴다 |

**금액·지갑 대조는 358 이 영수증 로그로 직접 한다.** 지금의 `(userId, CHARGE, PAID, amount)` FIFO 추측([`transfer.ts`](../../../be/src/indexer/handlers/transfer.ts) 의 `confirmMint`)은 **같은 금액의 충전이 둘 떠 있으면 어느 줄인지 못 가린다.** `txHash` 로 짚으면 그 모호함이 사라진다.

⚠️ **다만 FIFO 경로를 지우지는 않는다.** 이관 이전에 만들어진 줄과 `recordSentTx` 가 해시 기록에 실패한 줄에는 `txHash` 가 없다. `txHash` 우선, 없으면 기존 FIFO 로 폴백한다.

### 7-4. 파일 경계

| 영역 | 소유자 | 파일 |
|---|---|---|
| 스키마 · 마이그레이션 · 공용 잔액 모듈 | **이정태** | `be/prisma/**` · 공용 잔액 모듈 |
| 충전 서비스 · 충전 DTO · 전송 워커 · 충전 복구 | **이정태** | `modules/point-transactions/` 의 충전 경로 |
| 확정 인덱서 · 확정 모사 | **이예준** | `indexer/handlers/transfer.ts` · `FinalityPort` |
| 베팅 접수 · 릴레이어 · 베팅 인덱서 | **이예준** | `modules/bets/` · `relayer/` · `indexer/handlers/bet.ts` |
| 인출 서비스 · 인출 인덱서 | **이예준** | `modules/point-transactions/` 의 인출 경로 · `indexer/handlers/withdraw.ts` |
| FE 화면 | **이예준** | `fe/src/features/point-charge/` 등 |

🔴 **`modules/point-transactions/` 를 두 사람이 나눠 쓴다.** 충전 파일([`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) · `charge-recovery.scheduler.ts`)은 이정태, 인출 파일([`withdrawals.service.ts`](../../../be/src/modules/point-transactions/withdrawals.service.ts) · `withdrawal-recovery.scheduler.ts`)은 이예준이다. **공유 파일은 `point-transactions.module.ts` 하나**이고, 그 등록 변경은 이정태를 경유한다.

`clients/chain/chain.port.ts` 변경도 상호 조율 대상이다.

---

## §8 로컬 검증 기준

### 8-1. 대표 시나리오 (티켓 363 명시)

**베팅별 칸을 함께 본다.** 사용자 집계(`softReserved`·`hardReserved`)는 **베팅별 값의 단순 합**이고, 그 등식이 I4·I5 다. 집계만 보면 "어느 베팅이 무엇에 걸려 있는지" 가 보이지 않아 시나리오를 짤 수 없다.

| 단계 | **A**(300) 예약 Soft/Hard | soft | hard | softRes | hardRes | 가용 베팅 | 가용 인출 | A 전송 |
|---|---|---|---|---|---|---|---|---|
| ① 충전 1000 선지급 | — | 1000 | 0 | 0 | 0 | 1000 | 0 | — |
| ② 베팅 A 300 접수 | **300 / 0** | 1000 | 0 | 300 | 0 | 700 | 0 | ❌ |
| ③ 민팅 최종 확정 | **0 / 300** | 0 | 1000 | 0 | 300 | 700 | 700 | ✅ |
| ④ 베팅 온체인 확정 | **0 / 0** | 0 | 700 | 0 | 0 | 700 | 700 | 소비 완료 |

- ②에서 가용 Hard 가 0 이라 **전액 Soft 예약**이 된다 → 전송 대기
- ③에서 `soft + hard` 가 **1000 그대로**다 (I6). 전환은 이동이지 지급이 아니다
- ④에서 `hard` 와 `hardReserved` 가 **같은 값(300)만큼** 함께 줄어 가용 Hard 가 변하지 않는다

### 8-2. 보조 시나리오 — **예약 해제가 다른 베팅을 전송 가능하게 만든다**

§3-2 의 트리거 표에서 가장 놓치기 쉬운 경로다. **`hard` 는 한 번도 변하지 않는데 전환이 일어난다.**

시작: `soft 500 · hard 1000`. A 와 B 는 **같은 사용자의 서로 다른 경기** 베팅이다 (1인 1경기 1회 제약).

| 단계 | **A**(600) S/H | **B**(700) S/H | soft | hard | softRes | hardRes | 가용 Hard |
|---|---|---|---|---|---|---|---|
| ① A 접수 | **0 / 600** | — | 500 | 1000 | 0 | 600 | 400 |
| ② B 접수 | 0 / 600 | **300 / 400** | 500 | 1000 | 300 | 1000 | **0** |
| ③ A 만료 거절 → 해제 | **(해제)** | 300 / 400 | 500 | 1000 | 300 | **400** | **600** |
| ④ `rebalance` `X = min(300, 600) = 300` | — | **0 / 700** | 500 | 1000 | **0** | 700 | 300 |

읽는 법:

- ①에서 A 는 가용 Hard 1000 중 600 을 써 **전액 Hard** — 처음부터 전송 가능하다
- ②에서 B 는 남은 Hard 400 을 다 쓰고 모자란 **300 만 Soft** 로 채운다. 이때 가용 Hard 가 0 이 된다 → **I9**
- ③에서 A 가 놓은 600 이 **가용 Hard 로 돌아온다.** `hard` 는 1000 그대로다 — `hardReserved` 만 줄었다
- ④에서 그 600 중 300 이 B 의 Soft 예약을 흡수해 **B 가 전송 가능해진다**

🔴 **③에서 `rebalance` 를 부르지 않으면 B 는 살릴 Hard 가 눈앞에 있는데도 Soft 에 걸린 채 만료된다.** 이 시나리오가 §3-2 트리거 표의 "예약 해제" 행을 검증한다.

**검산** (매 단계 커밋 시점): `softRes = A.S + B.S` · `hardRes = A.H + B.H`
④ 기준 — `softRes 0 = 0` ✅ / `hardRes 700 = 0 + 700` ✅

> ⚠️ ①②③ 사이의 중간 상태(잔액만 옮기고 `rebalance` 전)는 I1·I9 가 깨져 있는 것이 정상이다. **같은 트랜잭션 안에서 회복되므로 커밋 시점에는 언제나 성립한다.**

### 8-3. 통과해야 하는 경계 케이스

| # | 상황 | 기대 |
|---|---|---|
| 1 | 같은 `paymentId` 재요청 | 409. Soft 두 번 안 는다 |
| 2 | 동시 베팅 2건 (합이 가용액 초과) | 하나만 접수. 예약 합 ≤ 잔액 |
| 3 | 동시 베팅 + 인출 | 이중 사용 없음. 인출은 Hard 범위만 |
| 4 | 확정 이벤트 **역순** 도착 | 예약·잔액 최종값 동일 |
| 5 | 같은 금액 충전 2건 | `txHash` 로 각각 정확히 짝지음 (§7-3) |
| 6 | 워커 중단 후 재시작 | 유실·중복 민팅 없음 |
| 7 | 전송 후 결과 불명 | Soft·예약 **유지**. 재민팅 안 함 (§5-1 ③) |
| 8 | 확정 실패 | 예약 해제 + Soft 회수가 **각각 한 번씩**만 |
| 9 | 이벤트 재처리 | 멱등. 두 번째는 아무 변화 없음 |
| 10 | 재조직 | `COMPLETED` 되돌림 + 후속 예약 보류 (§5-1 ⑤) |
| 11 | 미전송 대기 만료 | 베팅 만료. **이후 성공한 충전은 잔액으로 남는다** |
| 12 | 만료와 전송의 경쟁 | 전송됐으면 예약 유지, 안 됐으면 해제. 둘 다 아님 |
| 13 | 한도 초과 충전 | Soft 미지급 + `REFUND_REQUIRED` (§5-3) |
| 14 | 이관 직후 | 가용액이 이관 전 `pointBalance` 와 일치 (§6-3) |
| 15 | 상금 수령으로 Hard 증가 | 대기 베팅이 `rebalance` 로 전송 가능해짐 (§3-2) |
| 16 | **베팅 A 거절로 `hardReserved` 감소** | 대기 베팅 B 가 그 Hard 로 **전송 가능해짐** — `hard` 는 안 늘었다 (§3-2 · **시나리오는 §8-2**) |
| 17 | 거절 재활용([-315](https://ssafy.atlassian.net/browse/S15P21A503-315)) × 예약 해제 경쟁 | 순서와 무관하게 예약 두 칸이 0 으로 수렴 (§9-3) |
| 18 | `GET /me/balance` 와 `GET /me` | 같은 시점에 **같은 잔액**을 준다 (§7-2) |

### 8-4. 불변식 검사

**모든 시나리오 종료 시점에 I1~I9 를 전수 검사한다.** 기존 인덱서 불변식 테스트([-258](https://ssafy.atlassian.net/browse/S15P21A503-258))가 같은 방식을 쓰고 있으므로 그 틀을 확장한다.

### 8-5. 지연 측정 — **두 값을 분리해서 잰다**

| 측정 대상 | 목표 |
|---|---|
| 충전 API 응답 시간 | 체인 응답을 기다리지 않으므로 **DB 왕복 수준** |
| 실제 온체인 참여 확정 시간 | 체인 확정 속도에 달렸다. **목표를 걸지 않는다** |

🔴 **이 방식은 마감 직전 참여를 보장하지 않는다.** 충전 응답이 빨라지는 것과 베팅이 체인에 들어가는 것은 별개이고, Soft 에 걸친 베팅은 확정될 때까지 전송되지 못한다. 화면이 이 사실을 안내한다(362).

**로컬에서 잰 값은 로컬 기준일 뿐이다.** 전송 여유(`RELAYER_EXPIRY_MARGIN_SECONDS`)와 마감 여유(`CLOSE_MARGIN_SECONDS`)의 실제 값은 Amoy 실측 후 후속 작업이 정한다.

---

## §9 아직 안 끝난 것 · 남은 위험

### 9-1. 완료 기준 중 못 채운 것 — **없다**

여섯 항목 전부 문서화했다. 대조표는 문서 맨 위에 있다.

### 9-2. 의도적으로 범위 밖에 둔 것

| 항목 | 어디서 하나 |
|---|---|
| 스키마·마이그레이션·구현 | 355~361 |
| Amoy 최종 확정 조회 연동 · 지연 실측 · 마감 여유 조정 | 후속 체인 전환 작업 (Sepolia 제외) |
| 체인 간 데이터 이전 / 초기화 | 별도 결정 ([269](https://ssafy.atlassian.net/browse/S15P21A503-269)가 분리) |
| FE 화면 설계 | 362 (이 문서는 **응답 필드 계약**까지만) |
| 배포 버전·일정 | 팀 운영 결정 |

### 9-3. 남은 위험

| # | 위험 | 완화 | 잔여 |
|---|---|---|---|
| 1 | **사용자 직접 컨트랙트 호출**이 DB 예약을 우회한다 | 인덱서 대사 경고 · 온체인 거절 시 예약 해제 | 근본 차단은 컨트랙트 권한 제어가 필요하다. 지금의 `pointBalance` 도 같은 성질이므로 **새로 생긴 위험은 아니다** |
| 2 | 전송 후 결과 불명(③)이 **영구 보류**될 수 있다 | 같은 트랜잭션 재브로드캐스트 (357) | 체인이 오래 죽으면 그 Soft·예약이 계속 묶인다. `SOFT_PENDING_MAX_COUNT` 가 확산을 막는다 |
| 3 | 재조직 시 `hardReserved > hardBalance` 상태가 생길 수 있다 | 보류 표시 + 대사 경고. **자동으로 베팅을 죽이지 않는다** | 운영 판단이 필요한 구간이 남는다. 363 이 교차 검증 |
| 4 | Hard 우선 예약이 **가용 인출액을 먼저 줄인다** | 화면 안내 (362) | 사용자 혼란. 티켓 확정 사항이라 설계를 바꾸지 않는다 |
| 5 | `$executeRaw` 예약 갱신(§1-4 A)은 **Prisma 타입 검사 밖**이다 | 그 함수 하나에 가두고 단위 테스트로 덮는다 | 컬럼명을 바꾸면 컴파일이 아니라 런타임에 깨진다 |
| 6 | 베팅 재활용([-315](https://ssafy.atlassian.net/browse/S15P21A503-315) `insertOrRecycleBet`)이 **방금 develop 에 들어왔다** | 360 이 예약 해제와의 상호작용을 확인한다 | 거절된 베팅 행을 재활용할 때 이전 예약이 0 임을 보장해야 한다. **360 착수 전 확인 필요** |

🔴 **6번은 이 문서를 쓰는 동안 develop 에 들어온 변경이라 검토가 얕다.** `insertOrRecycleBet` 은 거절된 베팅 행을 제자리에서 덮어쓴다. 새 모델에서 그 행에는 `reservedSoft`·`reservedHard` 가 있고, 거절 시 0 으로 해제되므로 원칙적으로는 문제가 없다. **다만 해제와 재활용이 경쟁하면 예약이 남은 행을 덮어쓸 수 있다** — 360 이 재활용 시 두 칸을 명시적으로 0 으로 덮고, 해제가 멱등이므로 순서와 무관하게 수렴하는지 확인해야 한다.

### 9-4. 🔴 후속 티켓 **설명에 없는** 요구사항 — 여기서만 읽을 수 있다

355~363 의 티켓 본문은 이 문서보다 **먼저** 쓰였다. 그 뒤에 확정되거나 발견된 것들이 있어, **티켓 설명만 읽고 착수하면 아래를 빠뜨린다.** Jira 티켓 본문은 고치지 않았으므로 **이 표가 유일한 출처다.**

| 티켓 | 티켓 설명에 없는 것 | 근거 절 |
|---|---|---|
| **360** | 거절 건 재활용(`insertOrRecycleBet`, [-315](https://ssafy.atlassian.net/browse/S15P21A503-315))이 예약 두 칸을 **0 으로 초기화**해야 한다. 해제와 재활용이 경쟁해도 수렴하는지 확인한다 | §9-3 6번 |
| **360** | **예약 해제가 재배정을 불러야 한다.** "예약 반환" 만으로는 부족하다 — 해제는 가용 Hard 를 늘리므로 그 자리에서 `rebalance` 가 돌아야 한다 | §3-2 트리거 표 |
| **360** | **배치 전송 방식은 그대로 유지된다.** 대기열 조회에 `reservedSoft = 0` 한 줄만 추가하고 배치 로직은 재설계하지 않는다 | §1-3(b) |
| **359** | 회수 후보 조회는 **반드시 `reservedSoft > 0`** 이어야 한다. 조건을 넓히면 전송 중인 베팅이 회수 대상에 들어온다 | §3-3 |
| **363** | 검증 시나리오에 **"베팅 거절 → 다른 베팅이 전송 가능해짐"** 을 넣는다 | §8-2 · §8-3 16번 |
| **356** | 잔액 조회는 `GET /api/v1/me/balance` **전용 엔드포인트**로 제공한다 | §7-2 |

⚠️ **티켓 본문을 고치지 않은 이유**: 360·363·359 는 **다른 담당자(이예준)의 티켓**이라 합의 없이 설명을 바꾸지 않았다. 위 항목들은 전부 그 티켓들이 이미 소유한 범위 안이므로(360 = *"예약 생성/소비/반환 소유"*, 363 = *"동시·경쟁 검증"*) **새 티켓을 만들지도 않았다.** 착수 전에 이 표를 함께 확인하는 것으로 대신한다.

### 9-5. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm lint` · `pnpm typecheck` | **실행 대상이 아니다.** 이 티켓의 변경은 `docs/` 하위 마크다운 3개뿐이고 TypeScript 파일이 없다 |
| `pnpm test` | 같은 이유로 대상 아님 |

**문서 자체의 검증**은 계획서 §5 의 표대로 했다 — 완료 기준 6개 대조(문서 상단), 기존 7개 잔액 지점과의 대응(§2-2), 이관 등식(§6-3), 후속 티켓의 완료 기준 역매핑(아래).

| 후속 티켓 | 이 문서에서 읽을 절 |
|---|---|
| [355](https://ssafy.atlassian.net/browse/S15P21A503-355) 원장 모델 | §1 · §2 · §6 |
| [356](https://ssafy.atlassian.net/browse/S15P21A503-356) 선지급 | §1-3(a) · §5-3 · §7-2 (`GET /me/balance` 포함) |
| [357](https://ssafy.atlassian.net/browse/S15P21A503-357) 비동기 전송 | §5-1 ②③ · §7-3 |
| [358](https://ssafy.atlassian.net/browse/S15P21A503-358) Hard 전환 | §3-2 · §4 · §7-3 |
| [359](https://ssafy.atlassian.net/browse/S15P21A503-359) 장애 복구 | §3-3 · §5 |
| [360](https://ssafy.atlassian.net/browse/S15P21A503-360) 베팅 접수 | §1-3(b) · §3-1 · **§3-2 트리거 표** · §7-1 |
| [361](https://ssafy.atlassian.net/browse/S15P21A503-361) 인출 제한 | §1-3(c) · §3-1 · **§3-2 트리거 표** |
| [362](https://ssafy.atlassian.net/browse/S15P21A503-362) FE 표시 | §7-2 · §8-5 |
| [363](https://ssafy.atlassian.net/browse/S15P21A503-363) 통합 검증 | §2 · §8 |

---

## §10 정정 사항 — 358 구현 후 확인됨

> **누가 왜 덧붙였나**: [358](https://ssafy.atlassian.net/browse/S15P21A503-358)(민팅 확정 시 Hard 전환, 이예준)을 구현하면서 이 문서를 코드와 대조했다. **본문은 한 줄도 고치지 않았다** — 이 문서는 이정태의 산출물이고, 머리말이 *"두 담당자가 합의한다"* 고 정했기 때문이다. 아래는 **정정 제안이며 이정태 확인 대기 중**이다.
>
> 근거는 [`docs/result/backend/S15P21A503-358-mint-finality-hard-balance.md`](./S15P21A503-358-mint-finality-hard-balance.md) §7 에 있다.

### 10-1. §7-3 — "영수증을 조회해 판정한다" 는 **이미 머지된 결정과 충돌한다**

§7-3 은 *"358 은 `(chainId, txHash)` 로 영수증을 조회해 판정한다"*, *"금액·지갑 대조는 358 이 영수증 로그로 직접 한다"* 로 정했다. 그런데 [`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) 의 `FAIL_LEDGER_ON` 주석(S15P21A503-303, **develop 에 머지됨**)이 그 방법을 명시적으로 배제한다.

> `txHash` 를 미리 확보해 **조회로 판정하는 방법은 쓰지 않는다** — `getTransactionReceipt` 는 *"안 보냈다"* 와 *"보냈는데 pending"* 에 똑같이 `null` 을 주고, `eth_getTransactionByHash` 는 로드밸런싱된 공개 RPC 에서 그 트랜잭션을 본 적 없는 노드로 갈 수 있다.

**그리고 `AdminTxPort` 에는 영수증 조회 메서드가 없다.** `getTransactionReceipt` 는 `RelayerTxPort` 에만 있고 민팅은 `AdminTxPort.mint` 로 나간다.

**정정 (358 은 이렇게 구현했다)**

| | §7-3 원문 | 정정 |
|---|---|---|
| 판정 입력 | 영수증 | **인덱싱된 `Transfer` 로그 + `chain_events.blockHash`** |
| 금액·지갑 대조 | 영수증 로그 | **같은 `Transfer` 로그** — `to` → 사용자, `value` ↔ 충전 금액 |
| 필요한 포트 | `AdminTxPort` 에 없는 메서드 | 이미 있는 것으로 끝난다 |

⚠️ **이 정정으로 잃는 것이 하나 있다 — 되돌려진(`status = 0`) 민팅은 로그를 남기지 않으므로 이 경로로 감지되지 않는다.** §5-1 ④ 가 그 감지를 **359** 에 배정했으므로 358 의 누락은 아니지만, **359 는 `AdminTxPort`(또는 `ChainPort`)에 영수증 조회를 추가해야 한다.** 그때 위 303 의 경고대로 `null` 을 *"실패"* 로 읽으면 안 된다.

### 10-2. §2-2 첫 행 — 전환 지점을 `transfer.ts` 로 지목했지만 **거기서는 불가능하다**

§2-2 의 첫 행이 *"`transfer.ts:132` 민팅 확정 → **최종 확정 확인 후** `soft −= softGranted` · `hard += value` · `softGranted = 0` · 예약 재배정"* 이다. 두 가지가 그것을 막는다.

1. [`handler.type.ts`](../../../be/src/indexer/handlers/handler.type.ts) 의 불변식 1 이 핸들러의 **외부 네트워크 호출을 금지**한다. 인덱서는 한 틱의 모든 이벤트를 **하나의 DB 트랜잭션**(timeout 60s)에서 처리하므로, 그 안에서 RPC 를 부르면 트랜잭션이 네트워크 왕복 동안 열린 채로 남는다.
2. **같은 이벤트는 두 번 오지 않는다.** 원장 적재가 중복을 걸러내고(`skipDuplicates`) 커서는 이미 전진했다. 핸들러 안에서 *"아직 확정 안 됐으니 나중에"* 를 고르면 그 충전은 **영원히 다시 검사되지 않는다** — §4-2 의 `PENDING` *"다음 틱에 다시 본다"* 가 성립하지 않는다.

**정정**: 민팅 확정은 **두 단계**다.

```text
① 인덱서 핸들러 (transfer.ts)     — 로그를 충전 줄에 연결한다. status 는 PAID 유지, 잔액 불변
② 확정 판정 스케줄러 (신규)        — FinalityPort 로 판정하고, FINAL 인 건만 COMPLETED + Soft→Hard
```

②가 필요한 진짜 이유는 위 2번이다. 재검사가 성립하려면 대기 상태가 **DB 에 남아 있어야** 하고, 그것이 *"`PAID` + 좌표가 채워진 줄"* 이다. §7-4 가 이예준에게 *"확정 인덱서·확정 모사"* 를 배정했으므로 소유 범위 안이다.

### 10-3. §1-2 — "의미가 바뀌지 않는다" 는 §7-2 와 모순된다

§1-2 는 이렇게 적었다.

> **API 필드명 `pointBalance` 는 유지한다.** … 그 값의 정의를 *"가용 베팅액"* 으로 못 박는다 — 지금도 그 필드는 베팅 접수에서 차감된 뒤의 값이라 **의미가 바뀌지 않는다.**

그런데 §7-2 는 같은 변화를 **의미가 바뀌는 것으로** 설명한다 — *"1700 있는데 왜 1000 밖에 인출이 안 되지 를 화면이 설명할 수 없다"*.

**§7-2 가 맞다.** 지금의 `pointBalance` 는 민팅 확정에서만 늘어나므로 **미확정 충전(Soft)을 절대 포함하지 않는다.** 새 정의는 Soft 를 포함하므로 사용자가 보는 숫자에 **인출할 수 없는 금액이 섞인다.** *"예약이 이미 차감돼 있다"* 는 것은 변화의 절반만 설명한다.

**정정**: *"의미가 바뀌지 않는다"* → **"예약이 차감된다는 성질은 같지만, 새 값은 미확정 Soft 를 포함하므로 인출 가능액과 갈라진다. 그래서 화면은 §7-2 의 `availableForWithdraw` 를 함께 보여 주어야 한다."**

🔴 **이 문장이 위험한 이유**: 356(잔액 API)과 362(화면)가 §1-2 만 읽으면 *"기존 표시를 그대로 두어도 된다"* 고 판단한다. 실제로는 인출 가능액을 함께 보여 주지 않으면 그 화면이 사용자를 오해시킨다.

### 10-4. §5-1 ⑤ — `hardBalance` 가 **음수**가 되는 경우의 처방이 없다

⑤ 의 처방은 `hard −= V · soft += V · softGranted = V 복원 · status = PAID` 이고, 이상 상태의 판별로 `hardReserved > hardBalance` 를 든다. 그 Hard 를 **이미 소비한** 경우를 넣어 보면:

```text
민팅 1000 확정        → hard 1000 · hardReserved 0
베팅 1000 온체인 확정 → hard    0 · hardReserved 0   (§2-2 신규 행: hard 와 hardReserved 를 함께 줄인다)
민팅 블록 재조직      → hard −= 1000 → hard = −1000   ← I2 · I7 · I8 동시 위반
```

`hardReserved(0) > hardBalance(−1000)` 이므로 판별식에는 걸린다. 그러나 처방인 *"후속 예약을 보류 대상으로 표시"* 는 **음수 잔액을 되돌리지 못한다** — 나간 토큰은 이미 마켓에 있다.

깊은 재조직에서만 생기고(그때는 베팅 블록도 함께 뒤집혔을 것이므로 DB 와 체인이 이미 엇갈린 상태다) 359·363 의 영역이지만, **처방이 없다는 사실을 적어 둔다.** §9-3 3번의 위험을 한 단계 구체화한 것이다.

### 10-5. §1-1 — `point_transactions.blockHash` 컬럼은 **필요 없다**

§1-1 은 재조직 판정 기준선으로 그 컬럼을 355 에 배정했다. 그런데 **`chain_events` 에 이미 `blockHash` 가 있고 `(chainId, txHash, logIndex)` 유니크가 양쪽에서 같다.** 충전 줄의 좌표로 그대로 조인된다.

```text
point_transactions                    chain_events
  chainId  ─────────────────────────▶  chainId
  txHash   ─────────────────────────▶  txHash
  logIndex ─────────────────────────▶  logIndex
                                       blockHash    ← 판정 기준선
```

**핸들러가 좌표를 적는 시점에 그 `chain_events` 줄은 반드시 존재한다** — 인덱서가 같은 트랜잭션에서 원장을 먼저 적재하고 핸들러를 부른다. 358 은 조인으로 구현했고 **스키마를 한 줄도 바꾸지 않았다.**

**정정**: §1-1 의 `point_transactions` 목록에서 `blockHash` 행을 뺀다. 값의 출처가 하나로 유지된다 — 같은 값을 두 곳에 두면 어긋날 수 있다.

> ✅ **처리됨 (2026-09-09).** 355 가 그 컬럼을 실제로 추가했으나(`20260908070142_soft_hard_balance`) **아무도 읽지도 쓰지도 않는 채로 남아 있었다.** 358 의 2단계에서 마이그레이션
> `20260909020000_drop_unused_charge_block_hash` 로 제거했다 — 값이 있는 줄이 하나라도 있으면 중단하는 자기검증을 넣었고, 실행 시 전부 NULL 이었다. `rollback.sql` 도 함께 두었다.

### 10-6. 확인했지만 **문제가 없었던 것**

다시 의심하지 않기 위해 적어 둔다.

| 확인 대상 | 결과 |
|---|---|
| §6-2 이관 공식의 미결 베팅 집합이 `QUEUED` 뿐인 것 | **맞다.** `BET_STATUSES` 는 `['QUEUED','CONFIRMED','REJECTED']` 3개뿐이고 배치 전송 중인 베팅도 `QUEUED` 로 남는다(`batchId` 만 채워진다) |
| §8-1 · §8-2 시나리오 표의 숫자 | 단계마다 직접 계산해 **전부 일치.** I4·I5 검산도 맞는다 |
| I9 (`softReserved > 0 → hardReserved = hardBalance`) 의 귀납 | 성립한다. `rebalance` 후 `X = min(softReserved, 가용 Hard)` 라 두 값 중 하나가 반드시 0 이 된다 |
| §3-2 의 *"전환이 항상 가능함"* 증명 | 성립한다. 필요량 `≤ V ≤ 가용 Hard` |
| §3-1 접수 조건이 `amount ≤ 가용 베팅액` 과 동등한지 | 동등하다 |
| §4-2 판정 규칙의 우선순위 (해시 → 확인 수) | 표의 정의가 맞다. `PENDING` 이 *"해시는 일치"* 를 요구하므로 해시를 먼저 봐야 한다 — 358 이 그 순서로 구현했다 |

### 10-7. §7-3 의 FIFO 폴백 — **좁히지 않는 것이 맞다**

§7-3 의 *"`txHash` 우선, 없으면 기존 FIFO 로 폴백한다"* 는 폴백 대상을 *"`txHash` 가 없는 줄"* 로 읽을 수 있다. **그렇게 좁히면 안 된다.**

```text
첫 전송 → 해시 기록 실패 (txHash NULL)
복구가 재전송 → 새 해시 T2 기록
그 사이 첫 민팅이 채굴됨 → 로그의 해시는 T1

해시 매칭 실패(T1 ≠ T2) → 폴백이 "txHash NULL" 만 본다면 → 이 줄은 후보가 아니다
→ 아무 줄에도 연결되지 않는다 → hardBalance ≠ balanceOf(지갑)   (I7 영구 위반)
```

금액이 같은 **미연결** 줄에 붙이는 쪽이 낫다. 온체인 민팅 한 건이 원장 한 줄에 정확히 한 번 반영되는 성질은 좌표 유니크와 미연결 조건이 유지하고, 어느 줄에 붙었는지만 달라진다. 이중 민팅 자체의 탐지는 359 의 몫이다.

⚠️ **폴백 조회에 "아직 연결되지 않은 줄"(`logIndex IS NULL`) 조건이 반드시 있어야 한다.** 확정이 판정 뒤로 밀리면서 **연결된 줄도 한동안 `PAID` 로 남기** 때문이다. 그 조건이 없으면 같은 금액의 두 충전에서 뒤 로그가 앞 민팅의 좌표를 덮어써, 앞 민팅이 원장에서 떨어지고 뒤 충전은 영원히 연결되지 않는다.

### 10-8. §5-1 · §5-3 의 `failReason` 접두사가 서로 다르게 적혀 있다 — 356 구현 후 확인됨

§5-1 은 `FAILED` + `REFUND_REQUIRED:` 로 적고, §5-3 은 `'SOFT_LIMIT_EXCEEDED: … REFUND_REQUIRED'` 로 적었다. **접두사와 접미사가 뒤바뀌어 있다.**

정본은 §5-2 의 운영 질의다.

```sql
WHERE fail_reason LIKE 'REFUND_REQUIRED:%'
```

접두사가 아니면 그 줄은 **영원히 발견되지 않는다.** 그래서 356 은 `REFUND_REQUIRED:` 를 접두사로 고정하고 사유를 뒤에 붙였다.

```text
REFUND_REQUIRED: SOFT_LIMIT_EXCEEDED 선지급 한도를 초과했습니다.
REFUND_REQUIRED: REVERTED 체인이 민팅 요청을 거절했습니다.
```

§5-3 의 순서를 §5-1·§5-2 에 맞춰 읽어야 한다.

### 10-9. §5-3 의 건수 상한은 **자기 줄을 제외해야** 설정값과 맞는다 — 356 구현 후 확인됨

`grantSoft` 는 `PAID` 충전 줄 수를 세는데, 356 은 줄을 `PAID` 로 넣은 **다음** 같은 트랜잭션에서 그 함수를 부른다(`softGranted` 를 적을 `chargeId` 가 필요하다). 그래서 자기 자신이 세어져 **`SOFT_PENDING_MAX_COUNT = 5` 의 실제 허용치가 4건**이었다.

356 이 집계에서 자기 줄을 뺐다(`AND "id" <> chargeId`). 판정이 *"나 말고 미확정이 상한보다 적은가"* 가 되어, 이 건이 `PAID` 가 된 뒤의 총 미확정 건수가 정확히 상한 이하다. **호출 순서와 무관해지는 것이 이 방식을 고른 이유다.**

### 10-10. §7-2 가 정한 계약 중 356 이 실제로 바꾼 것 — 충전 응답의 체인 좌표

§7-2 는 충전 생성 응답에 **잔액을 싣지 않는다**까지만 정했다. 그런데 356 의 완료 기준이 *"체인 응답 대기 없이 선반영 결과를 반환"* 이라 민팅 전송이 응답 밖으로 나갔고, 그 결과 **`chainId`·`txHash` 도 응답 시점에 존재하지 않게 됐다.**

| | 이전 | 이후 |
|---|---|---|
| 충전 생성 응답의 `chainId`·`txHash` | 전송된 해시 | **항상 `null`** |
| 전송 실패 시 응답 | 422 `CHARGE_CHAIN_REJECTED` · 502 `CHAIN_SEND_FAILED` | **없다.** 실패는 원장에만 남는다 |
| 해시를 아는 경로 | 생성 응답 또는 단건 조회 | **단건 조회 하나** |

🔴 **FE(362)가 알아야 한다.** [`ChargeConfirmPage.tsx`](../../../fe/src/features/point-charge/components/ChargeConfirmPage.tsx) 의 502 → `UNCERTAIN` 분기와 [`mockChargeAdapter.ts`](../../../fe/src/features/point-charge/adapters/mockChargeAdapter.ts) 의 502 목이 **더는 발생하지 않는 경로**가 된다. 타입은 깨지지 않는다(DTO 가 이미 `nullable`) — 죽은 분기가 되는 것이고, 그 정리는 FE 담당의 몫이다.
