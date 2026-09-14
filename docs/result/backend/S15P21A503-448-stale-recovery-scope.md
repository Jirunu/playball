# S15P21A503-448 결과 — 성공한 배치를 stale 복구 대상에서 제외

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-448](https://ssafy.atlassian.net/browse/S15P21A503-448) `[BE] 성공한 배치를 stale 복구 대상에서 제외` |
| 브랜치 | `bugfix/S15P21A503-448-stale-recovery-scope` (base `develop` = `f08fba4`) |
| 계획서 | [S15P21A503-448-stale-recovery-scope.md](../../plan/backend/S15P21A503-448-stale-recovery-scope.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 해소 | `RLY-01` 🔴 · `TST-07` 🟠(문구 정정) |
| 해제 | 이 티켓이 막고 있던 **[450]** 이 풀린다 |

**한 줄 결과**
> 성공 영수증을 받은 배치에 `blockNumber` 를 기록하고 복구 후보 조회가 그것을 걸러 낸다. **다시 볼 필요 없는 배치를 다시 보지 않는다.**

---

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| **`tx_batches`** | 사용자 서명 베팅 여러 건을 묶어 체인에 보낸 **운송 단위**. 잔액 원장이 아니다 |
| **복구 루틴** | `recoverStaleSubmittedBatches`. 보낸 지 180초가 지났는데 결과가 안 붙은 배치를 영수증으로 점검한다 |
| **영수증(receipt)** | `eth_getTransactionReceipt` 결과. `null` = 아직 미채굴/드롭, `status 0` = revert, `status 1` = 성공 |
| **`SUBMITTED` 가 종착** | 423 이 확정한 것 — 배치가 온체인에서 성공해도 상태는 더 나아가지 않는다. **확정 신호는 `bets.CONFIRMED`(인덱서)** 다 |

---

## 1. 무엇이 문제였나

### 1-1. 성공한 배치가 **영원히** 복구 후보로 남았다

```ts
} else if (receipt.status === 0) { ... }
// receipt.status === 1 (정상 채굴)인 경우는 인덱서가 처리하도록 유지   ← 아무것도 안 한다
```

`status === 1` 이면 **아무것도 쓰지 않았다.** 배치는 `SUBMITTED` 로 남고 `submittedAt` 도 그대로다 → 조회의 두 조건(`status: 'SUBMITTED'`, `submittedAt <= now-180s`)에 계속 맞는다 → **매 틱 다시 조회되고 매 틱 `getTransactionReceipt` 를 한 번 더 썼다.** 영구히.

### 1-2. `take: 20` 에 `orderBy` 가 없어 **뒤쪽이 영원히 미검사**였다

두 결함이 **곱해진다.** 감사 `RLY-16` 의 진입 경로 ①이 이것이다.

> `RLY-01` 결과(`CONFIRMED` 전이 없음, `take:20` `orderBy` 없음) → **20개 쌓이면 그 뒤 배치는 영원히 미검사.**

성공 배치는 정상 운영에서 **계속 쌓인다.** 20개만 누적되면 정말 복구가 필요한 배치가 `take` 밖으로 밀려난다.

### 1-3. 그 결과가 자금 동결이었다

미검사 배치 안의 베팅은 `QUEUED` + `batchId ≠ null` 로 남고 `users.hardReserved` 가 영구히 높게 유지된다 — **가용 베팅액과 가용 인출액이 동시에 줄어든다.** 게다가 **불변식 I4·I5 는 여전히 성립**하므로(집계와 행별 예약이 함께 남아서) 대사 잡이 생겨도 안 잡힌다.

그 동결을 걷어 가는 것이 **[450]** 이고, **450 이 이 티켓에 막혀 있던 이유**가 여기다 — 후보 조회가 성공 배치로 가득 찬 상태에서 회수기를 얹으면 회수기도 같은 창으로 보게 된다.

### 1-4. 낭비도 같이 있었다

`RELAYER_POLL_MS` 는 3초다. 성공 배치 20개가 쌓이면 **3초마다 RPC 20회**. Amoy 왕복 100–300ms × 20 ≈ 2–6초. 449 가 만료 루프에서 없앤 것과 **같은 종류의 낭비**가 여기 남아 있었다.

---

## 2. 구조 — 무엇이 어디에 생겼나

```
recoverStaleSubmittedBatches(now, timeoutMs)
 │
 ├─ 후보 조회   status=SUBMITTED · submittedAt<=t
 │              + blockNumber: null          ⬅ 신규: 이미 확인한 배치 제외
 │              + orderBy submittedAt asc     ⬅ 신규: 오래된 것부터
 │              + take RECEIPT_SCAN_LIMIT     ⬅ 리터럴 20 → 이름 있는 상수
 │
 └─ 건별 판정
     ├─ txHash 없음      → 보류 (477). blockNumber 를 채울 길이 없다 → 450
     ├─ receipt null     → FAILED + 편성 해제  (기존)
     ├─ receipt.status 0 → FAILED + 편성 해제  (기존)
     ├─ receipt.status 1 → blockNumber 기록     ⬅ 신규. 상태는 SUBMITTED 그대로
     └─ 그 밖의 status   → 아무것도 안 쓰고 경고 ⬅ 신규
```

| 파일 | 변경 |
|---|---|
| `be/src/relayer/relayer.service.ts` | `RECEIPT_SCAN_LIMIT` 상수 · 조회 2항목 · 성공 분기 · 미지 status 분기 · 주석 2곳 |
| `be/src/relayer/relayer.service.spec.ts` | `TST-07` 뒤집기 · 신규 3건 |
| `be/test/relayer.integration-spec.ts` | 신규 1건(실 DB, 완료 기준) |
| `be/prisma/schema.prisma` | **주석만** |
| `packages/shared/src/statuses.ts` | **주석만** |

**DB 스키마 변경 없음** — 컬럼은 이미 있었다. **마이그레이션 없음. API 계약 변경 없음.**

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 🔴 감사의 수정안을 쓸 수 없었다 — 그래서 표식을 다시 골랐다

감사 `RLY-16` 의 수정안 ①은 *"`receipt.status === 1` → **`CONFIRMED` 전이**"* 였다. **그런데 `CONFIRMED` 가 없다.**

```ts
// packages/shared/src/statuses.ts
export const TX_BATCH_STATUSES = ['BUILDING', 'SUBMITTED', 'FAILED'] as const;
```

423 이 지웠고, 같은 파일이 이유까지 적어 두었다 — *"S15P21A503-368 에서 `tx_batches` 가 `CONFIRMED` 가 되기를 기다리다 도달 불가능한 조건에 걸렸다 … ⚠️ 이 목록에 값을 늘리려면 그 값을 실제로 쓰는 코드를 함께 넣어라."* 되살리려면 공용 패키지 합의가 필요하고 그건 423 의 결정을 뒤집는 일이다.

대안 다섯을 비교했다.

| 안 | 마이그레이션 | 완료 기준 | 판정 |
|---|---|---|---|
| **`blockNumber` 채우기** | 없음 | ✅ | **선택** |
| `MINED` 상태 재추가 | 없음 | ✅ | 423 반전 + 팀 합의 |
| 새 boolean 컬럼 | **필요** | ✅ | SP 2 가 아니게 된다 |
| `QUEUED` 베팅이 있는 배치만 조회 | 없음 | ❌ | 인덱서 지연 동안 계속 재조회 |
| `minedAt = new Date()` | 없음 | ✅ | **없는 데이터를 지어낸다** |

### 3-2. 423 이 이 자리를 남겨 두었다

`schema.prisma` 의 원래 주석이 이랬다.

> 그래서 채우지 않기로 했다. 컬럼은 nullable 이라 비용이 없고, 배치 단위 관측성이 **필요해지면 스키마 변경 없이 채울 수 있게 남겨 둔다.**

**그 "필요해지면" 이 지금이었다.** 그리고 `ChainTxReceipt` 가 이미 `blockNumber` 를 들고 있다 — **추가 RPC 없이** 기록할 수 있는 진짜 값이다. 받아 놓고 버리고 있었을 뿐이다.

### 3-3. 성공 분기 — 기록하고, 복구로 세지 않는다

```ts
} else if (receipt.status === 1) {
  // ...
  // ⚠️ **이것을 성공 판정으로 쓰지 마라.** 베팅의 확정 신호는 여전히 인덱서가
  // `BetPlaced` 를 보고 올리는 `bets.CONFIRMED` 하나다. 여기 기록하는 것은
  // *"복구 루틴이 더 볼 것이 없다"* 는 운송 계층의 메모다. S15P21A503-368 이
  // 배치 상태로 성공을 판정하려다 도달 불가능한 조건을 기다렸다.
  //
  // `recoveredCount` 는 올리지 않는다 — 복구한 것이 아니다.
  await this.prisma.txBatch.update({
    where: { id: batch.id },
    data: { blockNumber: receipt.blockNumber },
  });
```

- **`recoveredCount` 를 안 올린다.** 기존 단정 `expect(count).toBe(0)` 이 그대로 옳다
- **베팅을 안 건드린다.** 편성을 풀면 같은 서명이 다시 나간다(477 이 막은 것)
- **`status` 를 안 바꾼다.** 423 의 결정이 그대로 유지된다

### 3-4. `else if (receipt.status === 1)` 로 명시했다 — `else` 가 아니다

포트 타입이 `status: number` 다. `else` 로 받으면 `status: 2` 같은 값도 "성공 확인" 으로 기록하고 **그 배치가 복구 후보에서 영구히 빠진다.** EVM 표준은 0·1 뿐이지만 **모르는 값을 성공으로 읽는 쪽으로 기울지 않는다** — 442(`UNKNOWN` 도입)·451(`pending` 판정)과 같은 판단이다.

미지 status 는 아무것도 쓰지 않고 경고만 남기고 다음 틱에 다시 본다.

### 3-5. 조회 — 필터와 정렬

```ts
blockNumber: null,                  // 이미 확인한 배치 제외
orderBy: { submittedAt: 'asc' },    // 오래 기다린 것부터
take: RECEIPT_SCAN_LIMIT,           // 값은 기존 20 그대로
```

`orderBy` 는 449 에서 만료 조회에 넣은 것과 **같은 모양·같은 이유**다 — 정렬 없는 `take` 는 뒤쪽을 영원히 굶긴다. 티켓도 명시적으로 요구했다.

`RECEIPT_SCAN_LIMIT` 은 **값이 같아 동작을 바꾸지 않는다.** 449 의 `EXPIRE_SCAN_LIMIT` 과 짝이 맞고, 왜 20 인지 적을 자리가 생긴다. `180_000` 은 그대로 뒀다 — 이미 `timeoutMs` 인자로 노출돼 테스트가 주입한다.

### 3-6. 주석 두 곳을 사실에 맞췄다

`blockNumber` 를 채우면 두 문장이 **거짓이 된다.** 고치지 않으면 다음 사람이 오해한다.

| 파일 | 원래 문장 | 어떻게 |
|---|---|---|
| `schema.prisma` | *"아래 셋은 **아무도 쓰지 않아 항상 NULL 이다**"* | `blockNumber` 를 셋에서 떼어 내 *"복구 루틴이 성공 영수증을 확인하면 채운다"* 로. `minedAt`·`confirmedAt` 은 여전히 비어 있다 |
| `statuses.ts` | *"`recoverStaleSubmittedBatches` 는 … **성공 영수증에는 아무것도 하지 않는다**"* | *"성공 영수증에는 `blockNumber` 만 기록한다. **상태는 그대로 `SUBMITTED` 다**"* |

🔴 **두 곳 모두 결론과 경고는 그대로 뒀다** — *"`SUBMITTED` 가 성공 경로의 종착이다"*, *"배치 상태로 전송 성공을 판정하지 마라"*. 상태는 정말로 안 바뀐다.

### 3-7. 477 의 주석도 낡아 있었다

```
// 갔는지 판별하려면 논스를 물어야 하는데, `isNonceUsed` 가 아직 `latest` 고정이라
// … S15P21A503-443 이 `blockTag` 를 붙인 뒤 S15P21A503-451 이 그 판정을 넣는다.
```

**443·451 이 이미 머지됐다.** 451 이 넣은 곳은 **만료 판정**이고 이 배치를 어떻게 종결할지는 아직 안 정해졌다는 사실로 고쳤다. 그리고 이 티켓과의 관계를 덧붙였다 — **이 배치는 `txHash` 가 없어 `blockNumber` 를 채울 길이 없고, 그래서 448 의 필터로도 빠지지 않는다**(§6-1).

### 3-8. `minedAt`·`confirmedAt` 은 채우지 않았다

영수증에 블록 타임스탬프가 없다. `new Date()` 를 넣으면 *"채굴 시각"* 이 아니라 *"우리가 확인한 시각"* 이고, 최대 180초+폴링만큼 어긋난다. **없는 데이터를 지어내지 않는다.** 진짜 블록 시각이 필요하면 `getBlock` 이 더 필요하고 그건 이 티켓의 범위가 아니다.

---

## 4. 검증 결과

### 4-1. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **51 passed** |
| `be` 단위 | **946 passed** (46 suites) — +3 |
| `be` e2e·통합 | **709 passed** · 29 skipped · 6 todo — +1 |

신규 4건:

| 테스트 | 잠그는 것 |
|---|---|
| 🔴 status 1 이면 실패 처리하지 않고 `blockNumber` 만 기록 (단위) | `update` 1회 + 인자 · `count 0` · `bet.updateMany` 미호출 |
| 🔴 성공을 확인한 배치는 다음 조회에서 빠져 영수증을 다시 안 묻는다 (단위) | `getTransactionReceipt` 1회 |
| 🔴 조회가 확인된 배치를 제외하고 오래된 것부터 (단위) | `findMany` 인자 통째 — `blockNumber: null` · `orderBy` · `take` |
| status 가 0·1 이 아니면 아무것도 안 쓴다 (단위) | `update` 미호출 |
| 🔴 성공 영수증 배치는 `blockNumber` 기록 + 재조회 없음 (**통합, 실 DB**) | `blockNumber 777` · `status SUBMITTED` · `failReason null` · 베팅 `batchId` 유지 · 2회차 RPC 0회 |

통합 테스트는 바로 위 기존 테스트(*"멤풀 유실(null 영수증)을 감지하여 복구한다"*)와 **짝**이다 — 같은 자리에서 실패 방향과 성공 방향이 갈리는 것을 보여 준다.

### 4-2. 변이 실측 3건

| 되돌린 것 | 결과 |
|---|---|
| `blockNumber: null` 필터 제거 | 단위 **1 failed / 30** (조회 모양) · **통합 1 failed / 13** ✅ |
| 성공 영수증의 `update` 제거 | 단위 **1 failed / 30** · **통합 1 failed / 13** ✅ |
| `orderBy` 제거 | 단위 **1 failed / 30** — 조회 모양만 ✅ |

셋 다 원복 후 전체 통과 확인.

> ⚠️ **변이 1 의 정직한 해석.** 단위 테스트 *"두 번 불러도 영수증을 다시 안 묻는다"* 는 **안 깨졌다.** 목 Prisma 가 `where` 를 실제로 적용해 주지 않아 2회차 후보를 빈 배열로 직접 주기 때문이다 — 449 에서 만난 것과 같은 한계다.
>
> **그래서 통합 테스트가 이 티켓의 완료 기준을 실제로 증명하는 유일한 테스트다.** 실 DB 가 `blockNumber: null` 필터를 적용해 2회차에 그 배치를 안 돌려주는 것을 확인했고, 변이 1·2 모두 그 테스트를 깼다.

### 4-3. 역방향 잠금 1건 — `TST-07` 을 뒤집었다

```ts
// 전 — RLY-01 을 정답으로 잠그고 있었다
it('영수증 status가 1(정상 채굴)인 경우 배치를 실패 처리하지 않고 유지한다', ...
  expect(mockTxBatchUpdate).not.toHaveBeenCalled();

// 후
it('🔴 영수증 status가 1이면 실패 처리하지 않고 blockNumber 만 기록해 복구 대상에서 뺀다', ...
  expect(mockTxBatchUpdate).toHaveBeenCalledTimes(1);
  expect(mockTxBatchUpdate).toHaveBeenCalledWith({ where: { id: 72n }, data: { blockNumber: 201n } });
  expect(mockBetUpdateMany).not.toHaveBeenCalled();
```

`expect(count).toBe(0)` 은 **유지했다** — 복구가 아니라는 뜻이라 그대로 옳다. 제목도 고쳐 *"유지한다"* 가 아니라 무엇을 하는지 말하게 했다.

계획서가 걱정한 *"`mockTxBatchUpdate` 를 쓰는 다른 단정이 깨질 수 있다"* 는 **일어나지 않았다** — `holdBatch`·`failBatchAndRestoreBets` 테스트는 성공 경로를 타지 않는다.

### 4-4. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | 0 (shared · be) |
| `pnpm typecheck` | 0 (shared · contracts · be · fe) |
| `pnpm depcruise` | violations 0 (274 modules / 1,143 deps) |
| `npx prisma validate` | **valid** — 주석만 바꿨으므로 DB 드리프트 없음 |

---

## 5. 계획서에서 달라진 것

**없다.** §3-1 ~ §3-6 을 그대로 구현했고 Q1(`blockNumber`)·Q2(주석 정정)·Q3(`RECEIPT_SCAN_LIMIT`) 결정도 그대로다.

계획서에 없던 것을 하나 **더** 했다 — §3-7 의 477 주석 정정이다. 443·451 이 머지된 뒤 그 주석의 *"`isNonceUsed` 가 아직 `latest` 고정"* 이 사실과 달라져 있었고, 같은 블록에 이 티켓의 필터 이야기를 붙여야 해서 함께 고쳤다.

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. 🟠 477 의 보류 배치는 여전히 앞줄을 차지한다 — `450` 으로 넘긴다

`orderBy: { submittedAt: 'asc' }` 는 오래된 것부터 본다. 그런데 477 이 만든 `txHash` 없는 보류 배치는 **영수증을 물을 수 없어 `blockNumber` 가 영원히 `null`** 이고, 가장 오래됐으므로 앞줄을 차지한다.

```
보류 배치가 K 개, 상한이 20 일 때
  → K ≥ 20 이면 매 틱 같은 20건만 조회하고 실제 복구가 필요한 배치를 못 본다
```

**449 에서 만난 것과 정확히 같은 모양**이고, **477 이 코드 주석으로 이미 예고해 두었다.**

**다만 이 티켓이 굶주림의 성격을 바꿨다.**

| | 원인 | 발생 조건 |
|---|---|---|
| 전 | 성공 배치 누적 | **정상 운영에서 계속 쌓인다** |
| 후 | 보류 배치 누적 | 배치 전송 결과가 불확실한 예외 상황에서만 |

즉 **큰 원인은 없어지고 작은 원인만 남았다.** 구조적 해소는 **[450]** 이 보류 배치를 종결시킬 때 온다.

### 6-2. 🔵 `submittedAt` 정렬이 인덱스를 못 탄다

`tx_batches` 에 `@@index([status, createdAt])` 는 있지만 `submittedAt` 은 인덱스 밖이다. 배치가 많아지면 정렬 비용이 남는다. **[468]** `릴레이어·복구·응모 조회에 인덱스 추가` 의 몫이고, 마이그레이션이 붙으므로 이 티켓에서 하지 않았다.

시연 규모에서는 문제가 되지 않는다.

### 6-3. ⚠️ 실체인에서 진짜 영수증으로 확인하지 못했다

목 어댑터의 `setReceipt` 로 대신했다. 로컬 체인에 컨트랙트가 없고(`eth_getCode` 0바이트) 실체인 스펙은 `CHAIN_E2E` 없이 스킵된다(감사 `TST-06`, **[463]** 예정). 443·451 과 같은 한계다.

보증 범위는 *"성공 영수증을 받으면 `blockNumber` 를 기록하고, 실 DB 가 그 배치를 다음 조회에서 뺀다"* 까지다. `eth_getTransactionReceipt` 가 실제로 그 모양을 주는지는 어댑터 계약에 맡긴다.

### 6-4. ⚠️ 규칙 2(온체인 유래 쓰기는 `indexer/` 안에서만) 해석에 기댄다

`receipt.blockNumber` 는 온체인 유래 값이고, 그것을 `indexer/` 밖에서 쓴다. 리뷰어가 반박할 수 있는 지점이라 MR 본문에 판단을 적었다. 근거 셋:

1. **같은 함수가 이미 실패 방향으로 쓴다** — `receipt.status === 0` → `failReason: 'ONCHAIN_TX_REVERTED'`. 성공 방향만 안 쓰는 **비대칭이 RLY-01** 이었다
2. **잔액도 베팅 확정도 건드리지 않는다** — 규칙 2 가 지키는 불변식은 *"잔액·확정 판정의 출처는 인덱서 하나"* 이고, `tx_batches.blockNumber` 는 운송 계층의 메모다. `bets.CONFIRMED` 와 `hardBalance` 는 여전히 인덱서만 쓴다
3. **423 이 이 컬럼을 그 용도로 남겼다**

**팀이 이 해석을 거부하면** 대안은 §3-1 표의 나머지 넷이고, 그중 완료 기준을 채우는 것은 `MINED` 상태 재추가(공용 패키지 합의) 또는 새 컬럼(마이그레이션)이다.

### 6-5. 손대지 않은 것

| 항목 | 왜 |
|---|---|
| `QUEUED` + `batchId ≠ null` 동결 베팅 회수 | **[450]** — 이 티켓은 그 회수기가 볼 창을 깨끗하게 만드는 것까지다 |
| 477 의 보류 배치 종결 | **[450]** (§6-1) |
| `submittedAt` 인덱스 | **[468]** |
| 릴레이어 README 의 `CONFIRMED` 행 (`RLY-21`③) | **[464]**. ⚠️ 다만 **이 티켓이 464 가 쓸 사실을 바꿨다** — README 의 *"복구기가 status 1 확인"* 이 이제 실제 동작이다. 단 상태는 여전히 `SUBMITTED` 이므로 *"`CONFIRMED` 로 간다"* 는 서술은 여전히 틀렸다 |
| `minedAt`·`confirmedAt` | §3-8 |
| `recoveredBuildingCount` 가 상수 `0` | 별개(관측성) |

---

## 7. 이 티켓이 남기는 것

```
423 ✅  SUBMITTED 를 성공 경로의 종착으로 확정하고 도달 불가 상태값을 지웠다
477 ✅  결과 모르는 배치를 되돌리지 않게 했다 (보류 배치가 생겼다)
451 ✅  만료 전에 체인에 묻는다
449 ✅  만료 조회에 상한·정렬·투영
448 ✅  성공 배치를 복구 후보에서 빼고 정렬을 넣었다 ← 여기
450 ⬅   QUEUED + batchId≠null 동결 베팅과 477 의 보류 배치를 걷어 간다 (§6-1 도 함께)
468     submittedAt · deadline 인덱스 (마이그레이션)
464     릴레이어 README — 이 티켓이 그쪽이 쓸 사실을 바꿨다
```

**릴레이어의 두 반복 스캔(만료·복구)이 이제 모두 상한과 정렬을 갖고, 다시 볼 필요 없는 것을 다시 보지 않는다.** 450 이 막혀 있던 이유가 해소됐다.
