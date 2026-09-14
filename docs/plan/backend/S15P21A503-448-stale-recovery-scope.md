# S15P21A503-448 — 성공한 배치를 stale 복구 대상에서 제외

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-448](https://ssafy.atlassian.net/browse/S15P21A503-448) |
| 제목 | `[BE] 성공한 배치를 stale 복구 대상에서 제외` |
| 브랜치 | `bugfix/S15P21A503-448-stale-recovery-scope` (base `develop` = `f08fba4`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| SP | 2 · 우선순위 High |
| 해소 대상 | `RLY-01` 🔴 · `RLY-21`③ 🔵 · `TST-07` 🟠(문구 정정) |
| 후속 | 이 티켓이 **[450]** 을 막고 있다 (`blocks`) |

**완료 기준 (티켓 원문)**

> 성공 영수증을 받은 배치가 복구 대상에서 빠진다. 같은 배치로 `recoverStaleSubmittedBatches` 를 두 번 불렀을 때 `getTransactionReceipt` 호출 수가 늘지 않는다(지금은 는다). 조회에 `orderBy submittedAt asc` 를 넣어 `take` 상한이 앞쪽을 굶기지 않게 한다.
>
> 함께 정리할 것: `TST-07`(🟠)이 *"SUBMITTED 가 종착임"* 을 테스트로 고정하고 있다. -423 이 그것을 설계로 승격시켰으므로 역방향 잠금이 아니게 됐지만, 이 티켓이 복구 경로를 바꾸면 그 단정의 문구도 함께 맞춘다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 성공한 배치가 **영원히** 복구 후보로 남는다

`relayer.service.ts` `recoverStaleSubmittedBatches`

```ts
const staleBatches = await this.prisma.txBatch.findMany({
  where: { status: 'SUBMITTED', submittedAt: { lte: staleThreshold } },
  select: { id: true, txHash: true },
  take: 20,                       // ← orderBy 없음
});
...
} else if (receipt.status === 0) { ... }
// receipt.status === 1 (정상 채굴)인 경우는 인덱서가 처리하도록 유지   ← 아무것도 안 한다
```

`receipt.status === 1` 이면 **아무것도 쓰지 않는다.** 배치는 `SUBMITTED` 로 남고 `submittedAt` 도 그대로다. 그래서 **180초를 넘긴 성공 배치는 매 틱 다시 조회되고 매 틱 `getTransactionReceipt` 를 한 번씩 쓴다.** 영구히.

### 1-2. `take: 20` 에 `orderBy` 가 없어 **뒤쪽이 영원히 미검사**가 된다

감사 `RLY-16` 의 진입 경로 ①이 이것이다.

> `RLY-01` 결과(`CONFIRMED` 전이 없음 → `grep CONFIRMED be/src/relayer/` 0건, `take:20` `orderBy` 없음) → **20개 쌓이면 그 뒤 배치는 영원히 미검사.**

성공 배치가 계속 후보에 남으므로(1-1), 성공 배치 20개만 누적되면 **정말로 복구가 필요한 배치가 검사되지 않는다.** 두 결함이 곱해진다.

### 1-3. 그 결과가 자금 동결이다

미검사 배치 안의 베팅은 `QUEUED` + `batchId ≠ null` 로 남고 `users.hardReserved` 가 영구히 높게 유지된다 — **가용 베팅액과 가용 인출액이 동시에 줄어든다.** 게다가 **불변식 I4·I5 는 여전히 성립**하므로(집계와 행별 예약이 함께 남아 있어서) 대사 잡이 생겨도 안 잡힌다.

> 그 동결을 걷어 가는 것이 **[450]** 이고, **450 이 이 티켓에 막혀 있는 이유**가 여기다. 후보 조회가 성공 배치로 가득 찬 상태에서 회수기를 얹으면 회수기도 같은 창으로 보게 된다.

### 1-4. `RELAYER_POLL_MS` 가 3초다

성공 배치 20개가 쌓이면 **3초마다 RPC 20회**다. Amoy 왕복 100–300ms × 20 ≈ 2–6초. 449 가 만료 루프에 상한을 넣은 것과 **같은 종류의 낭비**가 여기 남아 있다.

---

## 2. 현재 상태 — 그리고 감사의 제안이 이제 불가능하다

### 2-1. 🔴 감사가 제안한 수정은 지금 쓸 수 없다

감사 `RLY-16` 의 수정안 ①은 이렇다.

> `receipt.status === 1` → **`CONFIRMED` 전이**(RLY-01)

**그런데 `CONFIRMED` 가 없다.** 423 이 지웠다.

```ts
// packages/shared/src/statuses.ts:115
export const TX_BATCH_STATUSES = ['BUILDING', 'SUBMITTED', 'FAILED'] as const;
```

같은 파일이 그 이유를 적어 두었다.

> ## 🔴 `SUBMITTED` 가 성공 경로의 **종착**이다
> … S15P21A503-368 에서 `tx_batches` 가 `CONFIRMED` 가 되기를 기다리다 도달 불가능한 조건에 걸렸다 — 그때는 이 목록에 `MINED`·`CONFIRMED` 가 **쓰는 코드 없이** 선언돼 있었다(S15P21A503-423 이 제거).
>
> ⚠️ **이 목록에 값을 늘리려면 그 값을 실제로 쓰는 코드를 함께 넣어라.**

즉 상태값으로 표시하려면 **공용 패키지에 값을 다시 추가**해야 하고, 그건 423 의 결정을 뒤집는 일이라 팀 합의가 필요하다(감사 §C-4 도 *"공용 패키지라 합의 필요"* 라고 적었다). **SP 2 티켓에서 할 일이 아니다.**

### 2-2. 그런데 423 이 **이 상황을 예상하고 자리를 남겨 두었다**

`be/prisma/schema.prisma:564-578`

```prisma
// 🔴 아래 셋은 **아무도 쓰지 않아 항상 NULL 이다** (S15P21A503-423 에서 전수 확인).
//
// 배치 상태가 성공 경로에서 SUBMITTED 에 머물기 때문이다 — 릴레이어는 영수증이 없거나
// revert 일 때만 개입하고, 성공 영수증에는 아무것도 하지 않는다. …
//
// 그래서 채우지 않기로 했다. 컬럼은 nullable 이라 비용이 없고, 배치 단위 관측성이
// 필요해지면 **스키마 변경 없이 채울 수 있게 남겨 둔다.**
blockNumber BigInt?
...
minedAt     DateTime? @db.Timestamptz(3)
confirmedAt DateTime? @db.Timestamptz(3)
```

**그 "필요해지면" 이 지금이다.** 마이그레이션 없이 쓸 수 있는 표식이 이미 있다.

### 2-3. 영수증에 `blockNumber` 가 들어 있다

```ts
// relayer-tx.port.ts:85-90
export interface ChainTxReceipt {
  /** 채굴된 블록 번호 */
  blockNumber: bigint;
  /** 실행 상태 (1: 성공, 0: Revert) */
  status: number;
}
```

이미 받아 놓고 **버리고 있다.** 추가 RPC 없이 기록할 수 있다.

### 2-4. 이 함수는 이미 온체인 유래 결론을 쓰고 있다

`receipt.status === 0` → `failBatchAndRestoreBets(batch.id, 'ONCHAIN_TX_REVERTED')`. **실패 방향으로는 이미 쓴다.** 성공 방향만 안 쓰는 비대칭이 RLY-01 이다.

### 2-5. 477 이 남긴 `txHash` 없는 보류 배치

```ts
if (!batch.txHash) {
  // 🔴 되돌리지 않는다 (S15P21A503-477).
  ...
  // ⚠️ 그동안 이 배치는 복구 조회(`take: 20`)에서 빠지지 않는다. 쌓이면 뒤쪽이
  // 굶으므로, S15P21A503-450 의 회수기가 걷어 갈 때까지의 **한시적 상태**다.
  continue;
}
```

**477 이 이미 이 굶주림을 예고해 두었다.** 이 티켓이 성공 배치를 걷어 내도 **보류 배치는 남는다** — 그건 450 의 몫이다(§6-함정3).

---

## 3. 무엇을 할 것인가

건드리는 파일은 **셋**이다 (+ 문서 둘).

### 3-1. 성공 영수증에 `blockNumber` 를 기록한다

```ts
} else if (receipt.status === 1) {
  // 🔴 성공 영수증을 봤다는 사실을 남긴다 (S15P21A503-448, 감사 RLY-01).
  //
  // 예전에는 아무것도 쓰지 않았다. 그래서 이 배치는 `SUBMITTED` + `submittedAt` 그대로
  // 남아 **매 틱 다시 조회되고 매 틱 영수증을 한 번 더 물었다.** 영구히.
  //
  // 상태값으로 표시하지 않는다 — 423 이 `MINED`·`CONFIRMED` 를 "쓰는 코드가 없다" 는
  // 이유로 지웠고, 되살리려면 공용 패키지 합의가 필요하다. 대신 423 이 그 자리에
  // *"관측성이 필요해지면 스키마 변경 없이 채울 수 있게 남겨 둔다"* 며 비워 둔
  // `blockNumber` 를 쓴다.
  //
  // ⚠️ **이것을 성공 판정으로 쓰지 마라.** 베팅의 확정 신호는 여전히 인덱서가
  // `BetPlaced` 를 보고 올리는 `bets.CONFIRMED` 하나다. 여기 기록하는 것은
  // *"복구 루틴이 더 볼 것이 없다"* 는 운송 계층의 메모다.
  await this.prisma.txBatch.update({
    where: { id: batch.id },
    data: { blockNumber: receipt.blockNumber },
  });
  this.logger.log(
    `장기 SUBMITTED 배치 채굴 확인 (복구 대상에서 제외): batchId=${batch.id}, ` +
      `blockNumber=${receipt.blockNumber}, txHash=${batch.txHash}`,
  );
}
```

**`recoveredCount` 는 올리지 않는다.** 복구한 것이 아니다. 기존 테스트의 `expect(count).toBe(0)` 은 그대로 유지된다.

**`minedAt`·`confirmedAt` 은 채우지 않는다.** 영수증에 블록 타임스탬프가 없어 `new Date()` 를 넣어야 하는데, 그건 *"채굴 시각"* 이 아니라 *"우리가 확인한 시각"* 이다. **없는 데이터를 지어내지 않는다.** 진짜 블록 시각이 필요하면 `getBlock` 이 더 필요하고 그건 이 티켓의 범위가 아니다.

### 3-2. 조회에서 이미 확인한 배치를 뺀다 + 정렬을 넣는다

```ts
const staleBatches = await this.prisma.txBatch.findMany({
  where: {
    status: 'SUBMITTED',
    submittedAt: { lte: staleThreshold },
    // 🔴 성공 영수증을 이미 본 배치는 다시 묻지 않는다 (S15P21A503-448).
    blockNumber: null,
  },
  // 오래 기다린 것부터 (S15P21A503-448). 정렬이 없으면 `take: 20` 이 어느 20건을
  // 집을지 정해지지 않아 **뒤쪽이 영원히 미검사**가 된다(감사 RLY-16 진입 경로 ①).
  orderBy: { submittedAt: 'asc' },
  select: { id: true, txHash: true },
  take: 20,
});
```

449 에서 만료 조회에 넣은 것과 **같은 모양·같은 이유**다.

### 3-3. `take: 20` 리터럴을 이름 있는 상수로

449 가 `EXPIRE_SCAN_LIMIT` 을 모듈 상수로 뒀다. 같은 자리에 하나 더 둔다.

```ts
/**
 * 한 틱에 영수증을 점검할 최대 배치 수 (S15P21A503-448).
 *
 * 값은 기존 리터럴 `20` 을 그대로 옮긴 것이고, 근거는 {@link EXPIRE_SCAN_LIMIT} 와 같다 —
 * 건당 `getTransactionReceipt` 왕복이 들고 그동안 틱 전체가 멈춘다.
 */
const RECEIPT_SCAN_LIMIT = 20;
```

> **동작을 바꾸지 않는다.** 값이 같다. 리터럴 두 개(`20`, `180_000`) 중 상한만 이름을 준다 — `timeoutMs` 는 이미 인자로 노출돼 있어 테스트가 주입한다.

### 3-4. `TST-07` 의 단정을 뒤집는다 (티켓이 명시한 것)

`relayer.service.spec.ts:302-314`

```ts
it('영수증 status가 1(정상 채굴)인 경우 배치를 실패 처리하지 않고 유지한다', async () => {
  ...
  expect(count).toBe(0);
  expect(mockTxBatchUpdate).not.toHaveBeenCalled();   // ← 🔴 이제 부른다
});
```

**이 단정이 정확히 RLY-01 을 정답으로 잠그고 있다.** 제목과 단정을 함께 고친다.

- 제목: *"영수증 status가 1이면 실패 처리하지 않고 `blockNumber` 만 기록해 복구 대상에서 뺀다"*
- `expect(count).toBe(0)` **유지** — 복구가 아니라는 뜻이므로 그대로 옳다
- `not.toHaveBeenCalled()` → `blockNumber` 를 쓰는 `update` 1회 단정

### 3-5. 423 이 남긴 주석을 사실에 맞춘다

`schema.prisma:564` 는 *"아래 셋은 **아무도 쓰지 않아 항상 NULL 이다**"* 라고 단언한다. `blockNumber` 를 채우면 **그 문장이 거짓이 된다.** 고치지 않으면 다음 사람이 오해한다.

셋 중 `blockNumber` 만 빼서 따로 적고, `minedAt`·`confirmedAt` 은 여전히 비어 있다는 사실과 그 이유(§3-1 마지막 문단)를 남긴다.

`statuses.ts` 의 `TX_BATCH_STATUSES` 주석도 *"`recoverStaleSubmittedBatches` 는 … **성공 영수증에는 아무것도 하지 않는다**"* 라고 적혀 있다. **한 문장이 사실과 달라진다** — `blockNumber` 를 기록한다는 사실을 덧붙이되, **`SUBMITTED` 가 종착이라는 결론과 "배치 상태로 전송 성공을 판정하지 마라" 는 경고는 그대로 둔다.** 상태는 정말로 안 바뀐다.

### 3-6. 파일 목록 및 커밋 계획

| 파일 | 구분 | 변경 내용 |
|---|---|---|
| `be/src/relayer/relayer.service.ts` | MODIFY | `RECEIPT_SCAN_LIMIT = 20` 모듈 상수 정의 · `recoverStaleSubmittedBatches` 조회에 `blockNumber: null`, `orderBy: { submittedAt: 'asc' }` 추가 · `receipt.status === 1` 성공 영수증에 `blockNumber` 기록 |
| `be/src/relayer/relayer.service.spec.ts` | MODIFY | `TST-07` 단정(`not.toHaveBeenCalled` → `toHaveBeenCalledWith blockNumber`) 및 제목 정정 · 두 번 호출 시 2회차 영수증 미조회 신규 단위 테스트 추가 |
| `be/test/relayer.integration-spec.ts` | MODIFY | 성공 영수증(status 1) 수신 시 `txBatch.blockNumber` 기록, 상태 유지(`SUBMITTED`), 2회차 호출 시 영수증 재조회 생략 통합 테스트 추가 |
| `be/prisma/schema.prisma` | MODIFY | **주석만.** `blockNumber` 가 복구 루틴에서 채워진다는 사실 반영 (스키마 변경 없음) |
| `packages/shared/src/statuses.ts` | MODIFY | **주석만.** *"성공 영수증에는 아무것도 하지 않는다"* 문장 정정 (타입 변경 없음) |
| `docs/plan/backend/S15P21A503-448-stale-recovery-scope.md` | NEW | 작업 계획서 (본 문서) |
| `docs/result/backend/S15P21A503-448-stale-recovery-scope.md` | NEW | 작업 결과 문서 |

**DB 스키마 변경 없음** — 컬럼은 이미 있다. **마이그레이션 없음. API 계약 변경 없음.**

#### 커밋 계획 (Commit Plan)

- **`git add` 대상 파일 목록**:
  ```bash
  git add be/src/relayer/relayer.service.ts
  git add be/src/relayer/relayer.service.spec.ts
  git add be/test/relayer.integration-spec.ts
  git add be/prisma/schema.prisma
  git add packages/shared/src/statuses.ts
  git add docs/plan/backend/S15P21A503-448-stale-recovery-scope.md
  git add docs/result/backend/S15P21A503-448-stale-recovery-scope.md
  ```
- **커밋 메시지**:
  ```text
  fix: [S15P21A503-448] 성공 영수증 배치를 복구 대상에서 제외하고 조회에 정렬 추가
  ```

---

## 4. 검증

| # | 단계 | 확인 방법 | 실행 명령어 / 기대 결과 |
|---|---|---|---|
| 1 | 🔴 두 번 불러도 영수증을 두 번 묻지 않는다 | 단위: 같은 배치로 `recoverStaleSubmittedBatches` 2회 — 1회차엔 후보로 오고 2회차엔 `blockNumber: null` 로 걸러진 목을 주어, `getTransactionReceipt` 호출이 **1회**에 머무는지 (완료 기준) | `pnpm --filter be test -- src/relayer/relayer.service.spec.ts`<br>`getTransactionReceipt` 1회 호출 PASS |
| 2 | 🔴 성공 영수증이 `blockNumber` 를 기록한다 | 단위: `txBatch.update` 가 `{ where: { id }, data: { blockNumber: 201n } }` 로 1회 | `expect(mockTxBatchUpdate).toHaveBeenCalledWith({ where: { id: 72n }, data: { blockNumber: 201n } })` |
| 3 | 성공은 복구가 아니다 | 단위: `count === 0` 유지 · `bet.updateMany` 미호출 · 상태가 `FAILED` 로 안 바뀜 | `count === 0`, `mockBetUpdateMany` 미호출 |
| 4 | 조회 모양 | 단위: `txBatch.findMany` 인자에 `blockNumber: null` · `orderBy: { submittedAt: 'asc' }` · `take: 20` | `findMany` 인자 검증 통과 |
| 5 | 실패 경로는 그대로 | 단위: 기존 3건(영수증 null → `TX_DROPPED_FROM_MEMPOOL`, status 0 → `ONCHAIN_TX_REVERTED`, RPC 오류 → 무변경)이 전부 통과 | 기존 3건 단위 테스트 PASS |
| 6 | 477 의 보류 경로는 그대로 | 단위: `txHash` 없는 배치는 여전히 `warn` 만 하고 아무것도 안 쓴다 | `txHash: null` 보류 단위 테스트 PASS |
| 7 | 실 DB 통합 | 통합: 성공 영수증을 심고 틱 1회 → `txBatch.blockNumber` 가 채워지고 `status` 는 `SUBMITTED` 그대로, 틱 2회 호출 시 영수증 재조회 생략 (완료 기준) | `pnpm --filter be test:e2e -- test/relayer.integration-spec.ts`<br>1회차 채굴 확인, 2회차 RPC 미호출 |
| 8 | **변이 1** | `blockNumber: null` 필터 제거 → 1번만 깨지는가 | 변이 확인 |
| 9 | **변이 2** | 성공 영수증의 `update` 제거 → 1·2번이 깨지는가 | 변이 확인 |
| 10 | **변이 3** | `orderBy` 제거 → 4번만 깨지는가 | 변이 확인 |
| 11 | 회귀 | 단위 + e2e 전체 회귀 확인 | `pnpm test` (또는 `pnpm --filter be test` + `pnpm --filter be test:e2e`) |
| 12 | 정적 | 린트 · 타입체크 · 의존성 경계 검사 각 1회 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` PASS |

### 역방향 잠금 (1건 — `TST-07`)

`relayer.service.spec.ts:313` 의 기존 단정:
```ts
expect(mockTxBatchUpdate).not.toHaveBeenCalled();
```
- **원인**: 이전에는 `receipt.status === 1` 일 때 아무것도 쓰지 않는 것을 정답으로 잠그고 있었음.
- **수정**: `blockNumber: receipt.blockNumber` 업데이트를 1회 호출하도록 단정을 갱신하고 테스트 제목을 *"영수증 status가 1이면 실패 처리하지 않고 `blockNumber`만 기록해 복구 대상에서 뺀다"* 로 수정 (§3-4).

> ⚠️ **추가로 깨질 수 있는 곳**: `mockTxBatchUpdate` 를 쓰는 다른 단정들(`holdBatch`·`failBatchAndRestoreBets` 테스트). 성공 경로에서만 새 `update` 가 늘어나므로 영향이 없어야 하지만, `toHaveBeenCalledTimes` 를 쓰는 곳이 있으면 확인한다.

**실행하지 못할 검증**: 실체인에서 진짜 영수증으로 확인하는 것. 로컬 체인에 컨트랙트가 없고 실체인 스펙은 `CHAIN_E2E` 없이 스킵된다(감사 `TST-06`, `463` 예정). 목 어댑터의 `setReceipt` 로 대신한다 — 443·451 과 같은 한계다.

---

## 5. 하지 않을 것

- ❌ **`TX_BATCH_STATUSES` 에 `MINED`·`CONFIRMED` 재추가** — 423 의 결정을 뒤집는 일이고 공용 패키지라 팀 합의가 필요하다(§2-1). 감사의 수정안 ①이 이것이지만 **지금은 쓸 수 없다**
- ❌ **`minedAt`·`confirmedAt` 채우기** — 영수증에 블록 타임스탬프가 없다. 없는 데이터를 지어내지 않는다(§3-1)
- ❌ **`tx_batches` 에 인덱스 추가** — `@@index([status, createdAt])` 는 있는데 `submittedAt` 정렬은 인덱스 밖이다. **[468]** 의 몫(마이그레이션)
- ❌ **`QUEUED` + `batchId ≠ null` 베팅 회수** — **[450]**. 이 티켓은 그 회수기가 볼 창을 깨끗하게 만드는 것까지다
- ❌ **477 이 남긴 `txHash` 없는 보류 배치 처리** — **[450]** (§6-함정3)
- ❌ **릴레이어 README 의 `CONFIRMED` 행 정정 (`RLY-21`③)** — **[464]**. 다만 이 티켓이 *"복구기가 status 1 확인"* 을 실제 동작으로 만들므로, 464 가 쓸 사실이 달라진다. 결과 문서에 적는다
- ❌ **`recoveredBuildingCount` 가 상수 `0` 인 문제** — 별개(관측성)

---

## 6. 함정과 대응

### 함정 1 — 🔴 `blockNumber` 쓰기가 ADR-0002 규칙 2 에 걸리는가

**규칙 2**: 온체인 유래 데이터 쓰기는 `indexer/` 안에서만.

`receipt.blockNumber` 는 분명히 온체인 유래다. 그런데 —

1. **같은 함수가 이미 실패 방향으로 쓴다.** `receipt.status === 0` → `status: 'FAILED', failReason: 'ONCHAIN_TX_REVERTED'`. 온체인 유래 결론이다. 성공 방향만 안 쓰는 **비대칭이 RLY-01** 이다
2. **잔액도, 베팅 확정도 건드리지 않는다.** 규칙 2 가 지키는 불변식은 *"잔액·확정 판정의 출처는 인덱서 하나"* 이고, `tx_batches.blockNumber` 는 **운송 계층의 메모**다. `bets.CONFIRMED` 와 `hardBalance` 는 여전히 인덱서만 쓴다
3. **423 이 이 컬럼을 그 용도로 남겼다.** *"배치 단위 관측성이 필요해지면 스키마 변경 없이 채울 수 있게 남겨 둔다"*

**대응**: 코드 주석에 *"이것을 성공 판정으로 쓰지 마라"* 를 명시한다(§3-1). 368 이 정확히 그 오해로 도달 불가능한 조건을 기다렸고, 423 이 그것을 정리했다. **같은 함정을 새로 파지 않는 것이 이 주석의 목적이다.**

MR 체크리스트의 규칙 2 항목에 이 판단을 적어 리뷰어가 반박할 수 있게 한다.

### 함정 2 — `blockNumber` 를 표식으로 쓰면 **의미가 둘**이 된다

`blockNumber` 는 원래 *"채굴된 블록 번호"* 인데 이제 *"복구 루틴이 확인 완료"* 라는 뜻도 갖는다. 표식 전용 컬럼이 아니다.

**왜 그래도 괜찮은가**: 두 뜻이 **같은 사실**을 가리킨다 — 채굴된 블록 번호를 아는 것과 채굴을 확인한 것은 같은 사건이다. `minedAt`(시각을 지어내야 함)이나 새 boolean 컬럼(마이그레이션)보다 낫다.

**어긋날 수 있는 경우**: 나중에 인덱서가 이 컬럼을 채우게 되면 두 쓰기 주체가 생긴다. 그때는 규칙 2 대로 인덱서가 유일한 주체가 되고 이 필터는 그대로 동작한다 — **인덱서가 채웠어도 "더 볼 것 없음" 이 맞다.** 문제가 되지 않는다.

### 함정 3 — 🟠 477 의 보류 배치가 **여전히** 앞줄을 차지한다 (449 와 같은 굶주림)

`orderBy: { submittedAt: 'asc' }` 를 넣으면 오래된 것부터 본다. 그런데 477 이 만든 `txHash` 없는 보류 배치는 **영수증을 물을 수 없어 `blockNumber` 가 영원히 `null`** 이고, 가장 오래됐으므로 앞줄을 차지한다.

```
보류 배치가 K 개, 상한이 20 일 때
  → K ≥ 20 이면 매 틱 같은 20건만 조회하고 실제 복구가 필요한 배치를 못 본다
```

**449 에서 만난 것과 정확히 같은 모양이다.** 그리고 **477 이 코드 주석으로 이미 예고해 두었다** — *"⚠️ 그동안 이 배치는 복구 조회(`take: 20`)에서 빠지지 않는다. 쌓이면 뒤쪽이 굶으므로, S15P21A503-450 의 회수기가 걷어 갈 때까지의 한시적 상태다."*

**대응**: 449 와 같다. 여기서 구조적으로 풀지 않고 **[450]** 으로 넘기고, 코드 주석과 결과 문서에 남긴다. 이 티켓은 **굶주림의 큰 원인(성공 배치 누적)을 없애고 작은 원인(보류 배치)만 남긴다** — 성공 배치는 정상 운영에서 계속 쌓이지만 보류 배치는 예외 상황에서만 생긴다.

### 함정 4 — `else if (receipt.status === 1)` 로 쓸까, `else` 로 쓸까

지금 코드는 `receipt === null` → `else if (receipt.status === 0)` → **암묵적 else(주석만)** 다. `status` 는 포트 타입상 `number` 이므로 1·0 외의 값이 올 수 있다.

**`else if (receipt.status === 1)` 로 명시한다.** `else` 로 받으면 `status: 2` 같은 값도 "성공 확인" 으로 기록한다. EVM 표준상 0/1 뿐이지만, **모르는 값을 성공으로 읽는 쪽으로 기울지 않는다** — 442·451 과 같은 판단이다. 1 이 아닌 값은 아무것도 하지 않고 다음 틱에 다시 본다(로그 하나 남긴다).

### 함정 5 — 트랜잭션으로 감쌀 필요가 있는가

**없다.** 한 행의 nullable 컬럼 하나를 쓰는 것이고 잔액과 무관하다. `holdBatch`(477)가 같은 모양으로 `this.prisma.txBatch.update` 를 쓴다 — **같은 관용구를 따른다.**

조건부 갱신(`updateMany` + `status: 'SUBMITTED'` 가드)도 넣지 않는다. 이 함수는 `isProcessing` 으로 직렬화되고 배치 상태를 쓰는 곳이 넷뿐이라 경합 상대가 없다. 449 의 가드가 필요했던 이유는 **재활용이 같은 행을 다른 값으로 되살리기 때문**인데, 배치에는 그런 경로가 없다.

### 함정 6 — 기존 목이 `blockNumber` 를 안 돌려주면?

`MockRelayerTxAdapter.setReceipt(txHash, { blockNumber: 201n, status: 1 })` — **이미 `blockNumber` 를 받는다.** 기존 테스트가 그 값을 심어 두고 쓰지 않았을 뿐이다. 목 변경 없이 단정만 추가하면 된다.

### 함정 7 — 통합 스펙에서 성공 영수증을 심는 방법

`relayer.integration-spec.ts` 는 `MockRelayerTxAdapter` 를 직접 주입한다. `setReceipt` 로 심을 수 있다. 단, 그 목은 모듈 컴파일 때 한 번 만들어져 **테스트 간 영수증이 유지된다** — 449 에서 확인한 것과 같은 성질이다. 겹치지 않는 `txHash` 를 쓴다.

---

## 7. 설계 결정 사항

### D1. 표식으로 `blockNumber` 사용 확정 (추가 RPC 없는 기존 컬럼 활용)

- **결정**: 성공 영수증 확인 표식으로 `txBatch.blockNumber` 를 기록(`receipt.blockNumber`)하고, 복구 조회 시 `blockNumber: null` 조건을 건다.
- **근거**: 423이 *"관측성이 필요해지면 스키마 변경 없이 채울 수 있게 남겨 둔다"* 고 비워 둔 기존 nullable 컬럼을 활용하므로 DB 스키마 마이그레이션이 불필요하다. 또한 영수증 객체(`receipt.blockNumber`)에 이미 존재하는 값을 사용하므로 추가 RPC 호출이 전혀 발생하지 않는다(0회).
- **규칙 2(ADR-0002) 준수**: 이 컬럼 업데이트는 최종 베팅 확정(`bets.CONFIRMED`)이나 잔액 변경이 아닌, 릴레이어 운송 계층의 *"복구 루틴이 더 이상 볼 필요 없음"* 을 나타내는 내부 메모이므로 인덱서 유일 권한 원칙과 상충하지 않는다 (§6-함정1).

### D2. `schema.prisma` 및 `statuses.ts` 주석 동기화 확정

- **결정**: `schema.prisma:564` ("항상 NULL") 및 `statuses.ts:102` ("성공 영수증에는 아무것도 하지 않는다") 주석을 수정하여 사실과 일치시킨다.
- **근거**: 코드가 `blockNumber` 를 채우게 됨에 따라 기존 주석은 거짓이 되므로 동기화가 필수적이다(CLAUDE §3). 단, `SUBMITTED` 가 성공 경로의 종착 상태라는 설계 불변식과 *"배치 상태로 베팅 전송 성공을 판정하지 마라"* 는 핵심 경고는 원문 그대로 유지한다.

### D3. `RECEIPT_SCAN_LIMIT = 20` 모듈 상수 정의 확정

- **결정**: 하드코딩된 리터럴 `take: 20` 을 모듈 최상단 상수 `RECEIPT_SCAN_LIMIT = 20` 으로 추출한다.
- **근거**: 449에서 도입된 `EXPIRE_SCAN_LIMIT = 20` 과 네이밍 및 설계 의도(RPC 왕복 시간 누적에 따른 릴레이어 stall 방지)를 일관되게 맞추고 코드 가독성을 확보한다. 단, `timeoutMs = 180_000` 은 이미 함수의 기본 인자로 노출되어 있으므로 별도 상수로 추출하지 않고 유지한다.

---

## 8. 이 티켓이 남기는 것

```
423 ✅  SUBMITTED 를 성공 경로의 종착으로 확정하고 도달 불가 상태값을 지웠다
477 ✅  결과 모르는 배치를 되돌리지 않게 했다 (보류 배치가 생겼다)
451 ✅  만료 전에 체인에 묻는다
449 ✅  만료 조회에 상한·정렬·투영
448 ⬅   성공 배치를 복구 후보에서 빼고 정렬을 넣는다 — 450 이 볼 창을 깨끗하게 만든다
450     QUEUED + batchId≠null 동결 베팅과 477 의 보류 배치를 걷어 간다 (굶주림도 함께)
468     submittedAt · deadline 인덱스 (마이그레이션)
464     릴레이어 README — 이 티켓이 "복구기가 status 1 확인" 을 실제 동작으로 만든다
```

448 이 끝나면 **릴레이어의 두 반복 스캔(만료·복구)이 모두 상한과 정렬을 갖고, 다시 볼 필요 없는 것을 다시 보지 않는다.**
