# S15P21A503-450 결과 — 편성된 채 멈춘 QUEUED 베팅 회수기 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-450](https://ssafy.atlassian.net/browse/S15P21A503-450) `[BE] 편성된 채 멈춘 QUEUED 베팅 회수기 추가` |
| 브랜치 | `bugfix/S15P21A503-450-stranded-bet-recovery` (base `develop` = `76ddcb8`) |
| 계획서 | [S15P21A503-450-stranded-bet-recovery.md](../../plan/backend/S15P21A503-450-stranded-bet-recovery.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 해소 | `RLY-16` 🔴 |

**한 줄 결과**
> 배치에 묶인 채 멈춘 `QUEUED` 베팅을 **체인에 물어서** 판정한다 — 안 닿았으면 편성만 풀고, 닿았으면 **아무것도 되돌리지 않고** 사람을 부른다. 477 이 미룬 보류 배치 종결도 함께 가능해졌다.

---

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| **편성(binding)** | 베팅을 배치에 싣는 것. `bets.batchId` 가 채워진다 |
| **예약(reservation)** | 접수 시 잔액을 **깎지 않고 잠그는** 것 (ADR-0009). `users.hardReserved` + `bets.reservedHard` |
| **묶인 채 멈춤(stranded)** | `bets.status = QUEUED` 인데 `batchId ≠ null` 인 상태. 배치는 끝났는데 베팅만 남았다 |
| **보류 배치(held batch)** | 477 이 만든 `SUBMITTED` + `txHash = null`. *"전송 결과를 모른다"* |
| **닿았다(reachedChain)** | `isNonceUsed('pending') === true`. **성사됐다는 뜻이 아니다** — 컨트랙트가 논스를 먼저 소비하므로 성사·거절 어느 쪽이든 `true` 다 |

---

## 1. 이 티켓은 앞의 여섯과 방향이 반대였다

| | 423·477·443·451·449·448 | 450 |
|---|---|---|
| 하는 일 | **잘못된 판단을 막는다** | **막아 둔 결과 쌓인 것을 치운다** |
| 실패했을 때 | 아무 일도 안 일어난다(보수적으로 남는다) | **451 이 닫은 자금 누수 창을 다시 연다** |

451 은 시간 상한 강제 만료를 **일부러 넣지 않았다.** 이 티켓도 넣지 않았다 — **시간은 *"언제부터 물어볼까"* 만 정하고 판단하지 않는다.**

---

## 2. 무엇이 문제였나

### 2-1. `batchId ≠ null` 인 `QUEUED` 베팅을 걷어 가는 경로가 없었다

`batchId` 를 `null` 로 되돌리는 코드는 저장소에 셋뿐이었다.

| 코드 | 조건 |
|---|---|
| `failBatchAndRestoreBets` | 그 배치가 `FAILED` 로 갈 때 |
| `recoverBuildingBatchesOnBoot` | 부팅 시 `BUILDING` 배치 |
| 재활용 (`bets.service.ts`) | **`status = REJECTED`** 인 행만 |

**`QUEUED` 인 채 묶인 베팅은 어디에도 걸리지 않았다.**

### 2-2. 어느 불변식도 위반하지 않으면서 돈이 잠긴다

`users.hardReserved` 가 영구히 높게 남아 **가용 베팅액과 가용 인출액이 동시에 줄어든다.**

- **I4·I5 성립** — 사용자 집계와 행별 예약이 함께 남아 있다
- **I7 성립** — `hardBalance` 는 정확하다

그래서 **[462]** 대사 잡이 생겨도 안 잡힌다. 사용자만 *"내 포인트가 왜 안 돌아오지"* 를 겪는다.

### 2-3. 앞의 여섯 티켓이 넘긴 짐이 넷이었다

| 출처 | 남긴 것 |
|---|---|
| `RLY-16` 원본 | `QUEUED` + `batchId ≠ null` 동결 |
| **477** | `SUBMITTED` + `txHash = null` 보류 배치 — *"갔는지 판별하려면 논스를 물어야 하는데"* 라며 미룸 |
| **451** | 보류(held) 베팅 — 논스는 체인에 있는데 인덱서가 안 끝냄 |
| **449 · 448** | 그 보류들이 정렬 앞줄을 차지하는 **굶주림** |

**넷의 공통 질문이 하나다** — *"이 서명이 체인에 닿았는가?"* 443 이 도구를 만들고 451 이 만료 판정에 넣었다. 이 티켓이 **세 번째 소비자**다.

---

## 3. 구조 — 무엇이 어디에 생겼나

### 3-1. 틱에 단계가 하나 늘었다

```
processBatches(now)
 1. expireStaleBets(now)              만료 (451·449)
 2. closeExpiredEvents(now)
 3. drainClosedEventsBatches(now)
 4. recoverStaleSubmittedBatches(now) 배치 영수증 점검 (448)
 5. recoverStrandedBets(now)          ⬅ 신규
 6. planAndSubmitBatch(now)           편성
```

**4번 뒤, 6번 앞이다.** 4번이 배치를 종결시킨 직후를 보고, 풀어 준 건을 6번이 같은 틱에 다시 실을 수 있다. 1번(만료)보다 뒤에 둔 이유는 §4-2 에 있다.

### 3-2. 판정 흐름

```
후보: QUEUED · batchId≠null · batch.submittedAt ≤ now−10분 · failReason=null
  │
  └─ isNonceUsed(marketAddress, wallet, nonce, 'pending') ?
       │
       ├─ false ─→ batchId 를 null 로  (예약은 그대로)
       │             └─→ 다음 틱 만료(451) 또는 같은 틱 편성(6번)이 처리
       │
       ├─ true  ─→ failReason = 'STRANDED_MANUAL_REVIEW:batch=N'  (그 밖에 아무것도)
       │             └─→ 스캔에서 빠진다 + 운영이 찾는다
       │
       └─ 실패  ─→ 아무것도 안 한다 → 다음 틱
       
그 뒤: 편성을 푼 배치 중 남은 QUEUED 가 0 이고 txHash 가 null 이면
       → FAILED / 'HELD_BATCH_NEVER_SENT'  (477 이 미룬 판단)
```

### 3-3. 파일별 변경

| 파일 | 변경 |
|---|---|
| `be/src/relayer/relayer.service.ts` | 상수 3개 · `recoverStrandedBets` · `settleEmptiedHeldBatches` · 틱 5번 · `ProcessBatchResult` 2필드 · 477 주석 정정 |
| `be/src/relayer/relayer.service.spec.ts` | `FakePrisma` 에 `bet.count` · 역방향 잠금 4곳 · 신규 7건 |
| `be/test/relayer.integration-spec.ts` | 신규 2건 (실 DB, 완료 기준) |

**DB 스키마 변경 없음. 마이그레이션 없음. API 계약 변경 없음.**

---

## 4. 코드 — 무엇을 왜 그렇게 썼나

### 4-1. 🔴 `true` 를 만나면 아무것도 되돌리지 않는다

이 티켓에서 틀리면 가장 크게 다치는 지점이다.

```ts
if (reachedChain) {
  // 🔴 **아무것도 되돌리지 않는다.** 논스 소비는 *"성사됐다"* 가 아니라 *"닿았다"* 다.
  // 성사됐으면 토큰이 이미 움직였으므로 예약을 놓는 순간 I7 이 깨진다.
  const marked = await this.prisma.bet.updateMany({
    where: { id: bet.id, status: 'QUEUED', batchId, failReason: null },
    data: { failReason: `${STRANDED_MANUAL_REVIEW}batch=${batchId}`.slice(0, 255) },
  });
  ...
```

| 오판 | 결과 |
|---|---|
| 안 닿은 걸 "닿았다" 로 | 표식과 함께 남는다. **사람이 본다.** 되돌릴 수 있다 |
| 닿은 걸 "안 닿았다" 로 → `batchId` 풀기 | 같은 서명이 재편성돼 **다시 나간다.** 첫 tx 가 성사됐으면 인덱서가 같은 논스에 `BetPlaced` 와 `BetRejected` 를 둘 다 받는다 — **477 이 막은 그 사고** |

비대칭이 451·477·442 와 같은 방향이다.

### 4-2. 만료까지 하지 않는다 — 그리고 만료보다 뒤에 둔다

`false` 인 건은 **`batchId` 만** 푼다. 만료는 `expireStaleBets` 가 이미 정확하게 한다(체인에 다시 묻고, 상한·정렬·갱신 가드까지 갖췄다) — 여기서 다시 구현하면 판정이 두 곳으로 갈라진다.

그리고 회수를 만료(틱 1번)보다 **뒤**에 뒀다. 같은 틱에 풀고 바로 만료시키면 *"방금 안 닿았음을 확인했는데 또 확인"* 이 되어 RPC 를 두 번 쓴다.

`deadline` 이 지난 건이면 **다음 틱**의 만료가 거절 처리하고, 안 지났으면 **같은 틱의 편성**이 다시 싣는다. 둘 다 옳은 결과다.

> 🔴 **통합 테스트가 이 연쇄를 실제로 드러냈다** — §6-1.

### 4-3. 조건부 갱신의 `where` 에 `batchId` 를 넣었다

```ts
const res = await this.prisma.bet.updateMany({
  where: { id: bet.id, status: 'QUEUED', batchId },
  data: { batchId: null },
});
```

조회와 갱신 사이에 그 건이 **다른 배치에 실렸으면 풀어 주면 안 된다.** 인덱서가 확정했으면 `status` 가 안 맞아 `count: 0` 이 되고 아무 일도 일어나지 않는다. 449 에서 배운 관용구다.

### 4-4. 표식이 스캔을 유계로 만든다

```ts
const STRANDED_MANUAL_REVIEW = 'STRANDED_MANUAL_REVIEW:';
```

**`status` 는 `QUEUED` 그대로 둔다.** `REJECTED` 로 바꾸면 재활용(-315)이 같은 행 id 를 새 베팅으로 되살리고(`deadline` 도 새 값으로 덮는다), 뒤늦게 도착한 인덱서 로그가 `findBet(bettor, nonce)` 로 그 행을 찾아 **엉뚱한 베팅을 확정**시킨다.

충전의 `MINT_DELAY_MANUAL_REVIEW:` 와 같은 관용구다(`charge-fail-reason.ts` — *"자동 재시도를 멈추고 사람을 부르는 지점이지 잔액 판단이 아니다"*).

**`failReason: null` 을 필터로 쓸 수 있는 근거를 전수 확인했다.**

| 쓰는 곳 | 그때의 `status` |
|---|---|
| `ledger.ts` `clawbackSoft` — `'SOFT_CLAWBACK'` | `REJECTED` |
| `indexer/handlers/bet.ts` `handleBetRejected` — 온체인 사유 코드 | `REJECTED` |
| 만료 — `'DEADLINE_EXPIRED'` | `REJECTED` |
| **재활용 — `failReason: null` 로 덮는다** | `QUEUED` |

마지막 줄이 결정적이다. **`QUEUED` + `failReason = null` 이 곧 "아직 아무 판정도 안 받은 대기 건"** 이다.

### 4-5. 보류 배치 종결 — 477 이 미룬 판단

```ts
// 🔴 남은 `QUEUED` 건수를 **DB 에 다시 묻는다.** 후보 조회에 `take` 상한이 있어
// 한 배치의 건이 두 틱에 나뉠 수 있고, 메모리의 후보 목록으로 세면 첫 틱에
// *"전부 풀렸다"* 고 오판한다. 사람에게 넘긴 건도 `QUEUED` 로 남아 여기 잡히므로,
// **한 건이라도 닿았으면 종결되지 않는다.**
const remaining = await this.prisma.bet.count({ where: { batchId, status: 'QUEUED' } });
if (remaining > 0) continue;

await this.prisma.txBatch.updateMany({
  where: { id: batchId, status: 'SUBMITTED', txHash: null },
  data: { status: 'FAILED', failReason: 'HELD_BATCH_NEVER_SENT' },
});
```

**`txHash: null` 인 배치만 종결시킨다.** 해시가 있는 배치는 `recoverStaleSubmittedBatches` 가 영수증으로 판정한다(`null` 영수증 → `FAILED`) — 함께 하면 **같은 판정이 두 곳으로 갈라진다.**

> `remaining > 0` 하나가 *"한 건이라도 닿았으면 종결 금지"* 를 함께 만족시킨다. 표식 붙은 건도 `QUEUED` 로 남아 이 카운트에 잡히기 때문이다. **분기를 하나 줄였다.**

### 4-6. 조회 — 449·448 에서 배운 것을 처음부터 넣었다

```ts
orderBy: { id: 'asc' },
take: STRANDED_SCAN_LIMIT,   // 20
select: { id, userId, amount, batchId, walletAddress, nonce },
```

- 정렬 없는 `take` 는 뒤쪽을 영원히 굶긴다
- `signature`(TEXT)를 안 가져온다
- `batch: { submittedAt: { lte } }` — **`BUILDING` 배치는 `submittedAt` 이 `null` 이라 자동 제외**된다. 부팅 복구의 영역이라 옳다

`STRANDED_AFTER_MS = 600_000`(10분)은 `recoverStaleSubmittedBatches` 의 180초보다 **확실히 길어 순서가 보장된다.**

---

## 5. 검증 결과

### 5-1. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **51 passed** |
| `be` 단위 | **953 passed** (46 suites) — +7 |
| `be` e2e·통합 | **711 passed** · 29 skipped · 6 todo — +2 |

신규 9건:

| 테스트 | 잠그는 것 |
|---|---|
| 🔴 안 닿은 건은 편성만 풀고 예약은 놓지 않는다 (단위) | `where` 에 `batchId` 포함 · `$executeRaw`·`bet.update` 미호출 |
| 🔴 닿은 건은 아무것도 되돌리지 않고 표식만 (단위) | `failReason` 인자 · 편성 유지 · 배치 미변경 |
| 🔴 조회가 표식 붙은 건과 방금 편성된 건을 제외 (단위) | `where` 통째 · `orderBy` · `take` · `select` 에 `signature` 없음 |
| 🔴 논스 조회 실패는 아무것도 안 한다 (단위) | 두 카운터 0 · `updateMany` 미호출 |
| 한 건의 실패가 나머지를 막지 않는다 (단위) | 2건 중 1건만 처리 |
| 🔴 편성이 전부 풀린 보류 배치를 종결 (단위) | `bet.count` 재조회 · `txHash: null` 가드 |
| 🔴 남은 `QUEUED` 가 있으면 종결하지 않는다 (단위) | `txBatch.updateMany` 미호출 |
| 🔴 **실 DB** — 안 닿은 건은 편성이 풀려 다시 실린다 | `batchId ≠ minedBatch.id` · 새 배치와 일치 · `hardReserved` 유지 |
| 🔴 **실 DB** — 닿은 건은 표식만, 배치도 남는다 | 표식 값 · 예약 유지 · 배치 `SUBMITTED` 유지 · **다음 틱 RPC 0회** |

### 5-2. 변이 실측 3건

| 되돌린 것 | 결과 |
|---|---|
| `if (reachedChain)` → `if (!reachedChain)` (판정 뒤집기) | 단위 **4 failed / 34** · **통합 2 failed / 14** ✅ |
| 후보 조회의 `failReason: null` 필터 제거 | 단위 **1 failed / 37** · **통합 1 failed / 15** ✅ |
| 배치 종결 조건 `remaining > 0` → `> 99` | 단위 **1 failed / 37** ✅ |

셋 다 원복 후 전체 통과 확인.

> ✅ **변이 2 를 계기로 통합 테스트를 강화했다** — §6-2.

### 5-3. 역방향 잠금 4건 — 계획서가 예고한 그대로

`processBatches` 에 단계가 하나 늘어 `bet.findMany` 호출이 3회 → 4회가 됐고, `mockResolvedValueOnce` 체이닝이 밀렸다.

| 위치 | 어떻게 |
|---|---|
| `mockBetFindMany` 체이닝 (여러 곳) | `// recoverStrandedBets` 자리를 삽입 |
| `보류된 건이 다시 편성되지 않도록…` 의 `whereOf(2)` | 편성이 3번으로 밀렸다 → `whereOf(3)`. **그리고 `whereOf(2).deadline` 이 `undefined` 임을 새로 단정** — 회수 조회는 만료 판정이 아니라 편성 해제이므로 `deadline` 을 보지 않는 것이 옳다 |
| `대기 건수 1건 · 2초 경과 → 대기` | 체이닝 삽입 |
| `대기 건수 batchSize 도달 → 즉시 전송` | 체이닝 삽입 |

**전부 확장이다.** 지키려던 것(임계선·편성 조건)은 그대로 두고 새 단계를 단정에 추가했다.

### 5-4. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | 0 (shared · be) |
| `pnpm typecheck` | 0 (shared · contracts · be · fe) |
| `pnpm depcruise` | violations 0 (274 modules / 1,143 deps) |

---

## 6. 계획서에서 달라진 것

### 6-1. 🔴 통합 테스트가 설계의 연쇄를 드러냈다 — 단정을 고쳤다

*"안 닿은 건은 `batchId` 가 `null` 이 된다"* 로 단정했더니 **`736n` 이 나왔다.**

원인은 코드가 아니라 **내 단정이 틀린 것**이었다. 회수는 틱 5번이고 편성은 6번이다. 그 베팅의 `deadline` 이 아직 남아 있었으므로 **같은 틱의 편성이 곧바로 새 배치에 실었다.** 논스 미사용 + 만료 전이면 **다시 보내는 것이 옳은 결과**이고, 계획서 §3-2 가 *"풀어 준 건을 6번이 같은 틱에 다시 실을 수 있다"* 고 이미 적어 둔 동작이다.

단정을 *"멈춘 배치에서 떨어졌고, 새로 제출된 배치와 같다"* 로 바꿨다 — **연쇄까지 확인하는 더 강한 테스트**가 됐다. 테스트 제목과 JSDoc 에도 이 연쇄를 적었다.

### 6-2. ✅ 변이 2 가 통합 테스트의 허점을 드러냈다 — 강화했다

처음 통합 테스트는 *"다음 틱에 `strandedManualReviewCount` 가 0"* 만 봤다. 변이 2(`failReason: null` 필터 제거)를 걸었더니 **그 테스트가 안 깨졌다.**

갱신 `where` 에도 `failReason: null` 가드가 있어, 후보로 다시 잡혀도 `count: 0` 이 되어 카운터는 0 이었기 때문이다. **카운터로는 "조회에서 빠졌는가" 를 증명할 수 없다** — 그래서는 RPC 만 낭비한다.

`isNonceUsed` 를 스파이해 **다음 틱에 논스를 다시 묻지 않는 것**을 단정으로 바꿨다. 그 뒤 변이 2 는 단위·통합 **둘 다** 깬다.

### 6-3. 분기를 하나 줄였다

계획서는 *"한 건이라도 `true` 면 종결시키지 않는다"* 를 별도 조건으로 적었는데, 구현하며 **`remaining > 0` 하나가 그것을 함께 만족시킨다**는 것을 확인했다 — 표식 붙은 건도 `QUEUED` 로 남아 그 카운트에 잡힌다. 조건을 따로 두지 않고 주석으로 그 사실을 적었다.

### 6-4. 그 외에는 계획서대로다

Q1(시간 + 논스 판정) · Q2(`failReason: null`) · Q3(10분) · Q4(상수만, 458 이 합침) · Q5(필드 2개) 전부 그대로다.

---

## 7. 아직 안 끝난 것 / 남은 위험

### 7-1. ⚠️ `STRANDED_MANUAL_REVIEW` 건은 **사람이 봐야 한다** — 자동 해소가 없다

이것이 이 티켓의 의도된 종착이다. 논스는 체인에 소비됐는데 인덱서가 로그를 못 붙인 상태이고, **여기서 자동으로 뭘 하면 반드시 틀린다** — 성사됐는지 거절됐는지를 알 방법이 이 자리에 없다.

**운영 질의**: `bets` 에서 `status = 'QUEUED' AND "failReason" LIKE 'STRANDED_MANUAL_REVIEW:%'`. 표식에 `batch=N` 이 들어 있어 원인 배치를 좇을 수 있다.

근본 해소는 인덱서 쪽이다 — **[476]**(replay 의 잔액 재구축) · **[460]**(인덱서 대사 경고)이 *"왜 로그를 못 붙였는지"* 를 다룬다.

### 7-2. 🟡 굶주림은 **줄었지만 완전히 없어지지 않았다**

| 스캔 | 앞줄을 차지할 수 있는 것 | 이 티켓 이후 |
|---|---|---|
| 만료 (449) | 451 의 보류 베팅 | **줄었다** — 10분 뒤 회수가 표식을 붙이면 만료 후보에서도 빠진다 |
| 복구 (448) | 477 의 보류 배치 | **줄었다** — 안 나간 배치는 `HELD_BATCH_NEVER_SENT` 로 종결된다 |
| 회수 (450) | 표식 붙기 전의 후보 | 표식이 붙으면 빠진다 |

⚠️ **남은 경우**: 인덱서가 오래 멈춰 있고 `isNonceUsed` 조회도 계속 실패하면, 세 스캔 모두 표식을 못 붙여 후보가 쌓인다. 그때는 상한(각 20) 때문에 뒤쪽이 굶는다.

**그래도 자금 손실이 아니라 처리 지연**이고, 체인이 돌아오면 표식이 붙어 스스로 풀린다.

### 7-3. ⚠️ `pending` 도 확정이 아니다 (443·451 에서 그대로 물려받음)

공개 RPC 로드밸런싱 때문에 그 tx 를 못 본 노드에 걸리면 `false` 가 온다 → **닿은 건을 안 닿았다고 보고 편성을 푼다.** 그것이 재전송으로 이어질 수 있다.

**창은 좁다** — 이 판정은 배치 전송 후 **10분이 지난** 건에만 도는데, 그 시점에 그 tx 가 아직 멤풀에 살아 있을 확률은 낮다(대개 채굴되거나 드롭됐다). 드롭됐으면 `false` 가 정답이다.

**미측정 항목**: Amoy 로드밸런싱의 실제 심각도. 443·451 결과 문서에도 같은 내용이 있다.

### 7-4. ⚠️ 실체인 미검증

목 어댑터(`MockChainAdapter.markNonceUsed`)로 대신했다. 로컬 체인에 컨트랙트가 없고 실체인 스펙은 `CHAIN_E2E` 없이 스킵된다(감사 `TST-06`, **[463]** 예정). 443·451·448 과 같은 한계다.

보증 범위는 *"논스 판정 결과에 따라 실 DB 의 `batchId`·`failReason`·배치 상태가 정확히 갈린다"* 까지다.

### 7-5. 🔵 인덱스가 없다

- `bets.batchId` 는 인덱스가 있지만 `batch: { submittedAt }` 관계 필터의 `tx_batches.submittedAt` 은 인덱스 밖이다
- `failReason` 도 인덱스 밖이다(운영 질의는 드물어 문제 없다)

**[468]** 의 몫(마이그레이션).

### 7-6. 손대지 않은 것

| 항목 | 왜 |
|---|---|
| 베팅 `failReason` 접두사 카탈로그 파일 | **[458]**. 상수 하나만 `relayer.service.ts` 에 두고 **458 이 옮기도록 JSDoc 에 적었다** |
| 경보·메트릭 | **[457]** health 노출 · **[460]** |
| 인덱서가 로그를 못 붙이는 원인 (`bet.ts` 의 `none`/`ambiguous`) | 별개 결함 |
| I7 대사 | **[462]** |

---

## 8. 이 티켓이 남기는 것

```
423 ✅  SUBMITTED 를 종착으로 확정
477 ✅  결과 모르는 배치를 되돌리지 않게 했다        → 450 이 보류 배치를 종결시킨다
443 ✅  멤풀을 볼 수 있게 만들었다                   → 450 이 세 번째 소비자
451 ✅  만료 전에 체인에 묻는다                      → 450 이 보류 베팅을 걷는다
449 ✅  만료 조회에 상한·정렬·투영
448 ✅  성공 배치를 복구 후보에서 제외 (blockNumber) → 450 의 판정 근거
450 ✅  묶인 베팅을 걷고, 못 걷는 건은 사람에게 넘긴다 ← 여기
─────────────────────────────────────────────────────
460     인덱서가 로그를 못 붙인 사실을 경보로
462     I7 대사
476     replay 의 잔액 재구축 — STRANDED_MANUAL_REVIEW 의 근본 해소
458     베팅 failReason 카탈로그 — 이 티켓의 표식을 합친다
468     tx_batches.submittedAt · bets.deadline 인덱스
```

**`RLY-16`·`RLY-01`·`RLY-17` 이 함께 닫혔다.** 릴레이어의 세 반복 스캔(만료·복구·회수)이 모두 상한·정렬·투영을 갖고, **자동으로 판단할 수 없는 것은 사람이 찾을 수 있는 형태로 남는다.**

남은 것은 *"인덱서가 멈추면 사람이 봐야 하는 줄이 쌓인다"* 이고 — **자금 손실이 아니라 운영 부담**이며, 이제 **찾을 수 있다.**
