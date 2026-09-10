# S15P21A503-449 — 만료 갱신의 경쟁 조건 차단과 조회 상한

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-449](https://ssafy.atlassian.net/browse/S15P21A503-449) |
| 제목 | `[BE] 만료 갱신의 경쟁 조건 차단과 조회 상한` |
| 브랜치 | `bugfix/S15P21A503-449-expiry-guard-and-limit` (base `develop` = `0c5a8bb`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| SP | 2 |
| 해소 대상 | `RLY-19` 🟠 · `DB-03` 🟠 (조회 상한) · `RLY-20` 🟡 · `BAL-04` 🟠 · `BET-04` 🟡 (경쟁 조건) |

**완료 기준 (티켓 원문)**

> 만료 조건부 갱신 `where` 에 `deadline lte` 조건이 들어가고, 조회에 `take` 상한과 `select` 가 붙는다. 상한을 넘긴 잔여 건이 다음 틱에 처리되는지 통합 테스트로 확인한다.

---

## 1. 왜 이 작업이 필요한가

한 함수(`expireStaleBets`)의 **서로 다른 두 결함**이다. 같은 두 문장을 만지므로 한 티켓으로 묶여 있다.

### 1-A. 조회에 상한이 없다 (`RLY-19` · `DB-03`)

```ts
const staleBets = await this.prisma.bet.findMany({
  where: { status: 'QUEUED', batchId: null, deadline: { lte: expiryThreshold } },
});   // take 없음 · select 없음 · orderBy 없음
```

조건에 맞는 **모든 행의 모든 컬럼**을 메모리에 올린다. `signature`(TEXT)까지 포함된다.

**같은 파일의 다른 네 스캔은 전부 상한이 있다** — `take: batchSize`(편성·드레인), `take: 20`(배치 복구), `MAX_DRAIN_ITERATIONS = 50`(드레인 루프). **여기만 없다.**

**예약 모델이 새로 만든 위험이다** (감사 RLY-19). 체인·민팅이 지연되면 Soft 베팅이 편성에서 제외된 채 쌓이는 것이 **설계상 정상**이고, 그 전부가 `closesAt` 근처에서 한꺼번에 만료 대상이 된다.

건당 비용도 싸지 않다. `releaseReservation` 이 `findUniqueOrThrow` + raw + `bet.update` + `rebalanceReservations` 를 돌고, 마지막 것은 **그 사용자의 대기 Soft 전체를 재스캔**한다 — 한 사용자 k건이면 O(k²).

### 1-B. 🔴 451 이 이 위험을 키웠다 — 그래서 지금 잡는다

**451 이 이 루프 안에 건당 RPC 왕복을 넣었다.** 451 결과 문서 §6-1 이 *"이 MR 이 만드는 유일한 회귀 위험"* 으로 기록해 둔 것이다.

```ts
for (const bet of staleBets) {
  reachedChain = await this.chain.isNonceUsed(...);   // ← 451. 건당 네트워크 왕복
  ...
}
```

| | 451 이전 | 451 이후 |
|---|---|---|
| 건당 비용 | DB 쓰기(로컬) | DB 쓰기 **+ RPC 왕복 100–300ms(Amoy)** |
| 200건일 때 | 수 초 | **20–60초** |

그동안 `isProcessing = true`(`:88`)라 **마감 플러시·편성·복구가 전부 정지**한다. `RELAYER_POLL_MS` 는 3초다.

즉 이 티켓은 감사 결함 해소이면서 동시에 **451 이 남긴 빚을 갚는 일**이다.

### 1-C. 조건부 갱신에 `deadline` 가드가 없다 (`RLY-20` · `BAL-04` · `BET-04`)

```ts
// 후보 선정 (트랜잭션 밖)
where: { status: 'QUEUED', batchId: null, deadline: { lte: expiryThreshold } }
...
// 건별 조건부 갱신 (트랜잭션 안) — deadline 이 없다
where: { id: bet.id, status: 'QUEUED', batchId: null }
```

선정과 갱신 사이에 그 행이 **다른 값으로 바뀌었는데도 세 조건이 다시 참**이 되는 경로가 있다.

```
① findMany → staleBets = [ …, X(QUEUED · deadline 임박), … ]
② 루프 도중 인덱서가 X 를 REJECTED 로 바꾼다
③ 사용자가 재참여 → 재활용(-315)이 **같은 행 id 를** QUEUED 로 되살린다
     bets.service.ts:563-571 `updateManyAndReturn` 이 deadline 을 **새 값(먼 미래)** 으로 덮는다
④ 루프가 X 차례에 도달 → { id, QUEUED, batchId: null } 이 그대로 맞는다
     → 갓 접수된 베팅을 `DEADLINE_EXPIRED` 로 죽인다
```

**사용자는 201 을 받은 직후 베팅이 사라진 것을 본다.**

- **금전 손실은 없다** — 같은 트랜잭션의 `releaseReservation` 이 새 예약을 정확히 되돌린다. 깨지는 것은 **접수 결과 정합성**이다
- **재활용(-315) 이전에는 없던 창이다.** 그때는 `deadline` 이 행 생성 후 바뀌지 않아 이 가드로 충분했다
- **`staleBets` 가 많을수록 루프가 길어져 창이 넓어진다** — 1-A 와 같은 뿌리다. 451 의 RPC 왕복이 루프를 늘렸으므로 **451 이 이 창도 넓혔다**

> 감사가 이 결함에 세 개의 ID(`RLY-20` 🟡 · `BAL-04` 🟠 · `BET-04` 🟡)를 붙였다. 세 영역이 각각 발견한 같은 줄이다.

---

## 2. 현재 상태

`be/src/relayer/relayer.service.ts` `expireStaleBets` (451 머지 후)

```ts
// ⚠️ `select` 를 붙이게 되면 `walletAddress` 와 `nonce` 를 반드시 남겨야 한다
// (S15P21A503-449 예정). 아래 논스 조회가 그 둘을 쓴다.
const staleBets = await this.prisma.bet.findMany({
  where: { status: 'QUEUED', batchId: null, deadline: { lte: expiryThreshold } },
});
```

451 이 **이 티켓을 위한 주석을 그 자리에 남겨 두었다.** 그것을 지우고 실제 `select` 로 대체하는 것이 이 작업의 일부다.

루프가 실제로 쓰는 필드는 다섯이다.

| 필드 | 쓰는 곳 |
|---|---|
| `id` | 조건부 갱신 · `releaseReservation` · 로그 · `heldIds` |
| `walletAddress` | `isNonceUsed` (451) |
| `nonce` | `isNonceUsed` (451) · 오류 로그 |
| `userId` | 만료 로그 |
| `amount` | 만료 로그 |

**`signature`(TEXT)·`optionIndex`·`eventId`·`reservedSoft`·`reservedHard`·`createdAt` 등은 한 번도 안 쓴다.** `signature` 가 DB-03 이 지목한 바로 그 컬럼이다.

---

## 3. 무엇을 할 것인가

건드리는 파일은 **하나**다 (+ 스펙 둘, 문서 둘).

### 3-1. 조회에 `take` · `select` · `orderBy`

```ts
const staleBets = await this.prisma.bet.findMany({
  where: {
    status: 'QUEUED',
    batchId: null,
    deadline: { lte: expiryThreshold },
  },
  // 오래된 것부터. 상한에 걸려 남는 건이 생기므로 **어느 것을 먼저 볼지 정해야 한다**.
  orderBy: { deadline: 'asc' },
  take: EXPIRE_SCAN_LIMIT,
  select: {
    id: true,
    userId: true,
    amount: true,
    // 🔴 논스 조회(S15P21A503-451)가 쓴다. 빼면 만료 판정이 체인에 못 묻는다.
    walletAddress: true,
    nonce: true,
  },
});
```

**`orderBy` 를 함께 넣는 이유.** `take` 만 넣으면 *"어느 20건인지"* 가 정해지지 않는다. 감사가 `recoverStaleSubmittedBatches` 의 `take: 20` 을 **`orderBy` 가 없다는 이유로** 결함(`RLY-01`)으로 잡았다 — 같은 실수를 새로 만들지 않는다. `deadline asc` 는 *"가장 오래 기다린 것부터"* 라는 공정성 순서이기도 하다.

### 3-2. `EXPIRE_SCAN_LIMIT` 상수와 그 값의 근거

```ts
/**
 * 한 틱에 만료 판정할 최대 건수 (S15P21A503-449).
 *
 * ## 이 값을 정하는 것은 DB 가 아니라 **RPC 왕복**이다
 *
 * 451 이후 후보 한 건마다 `isNonceUsed` 네트워크 왕복이 든다(Amoy 실측 100–300ms).
 * 그동안 `isProcessing = true` 라 마감 플러시·편성·복구가 전부 멈추므로,
 * **상한 × 왕복 시간 = 틱이 다른 일을 못 하는 시간**이다.
 *
 *   20 × 300ms ≈ 6초  (RELAYER_POLL_MS 는 3초, CLOSE_MARGIN_SECONDS 는 로컬 15 / Amoy 45)
 *
 * 남는 건은 다음 틱이 가져간다 — 이미 deadline 이 지난 건이라 늦어져도 잘못되지 않는다.
 * `RELAYER_BATCH_SIZE` 를 쓰지 않는다. 그 값은 **한 트랜잭션에 몇 건을 싣는가**이고
 * 여기는 **한 틱에 몇 건을 조회하는가**다 — 함께 움직여야 할 이유가 없다.
 */
const EXPIRE_SCAN_LIMIT = 20;
```

모듈 상수로 둔다. 같은 파일의 `MAX_DRAIN_ITERATIONS = 50` 과 같은 자리·같은 모양이다. **env 로 빼지 않는다** — 요청받지 않은 설정 옵션을 만들지 않는다(CLAUDE §2-2).

### 3-3. 조건부 갱신에 `deadline` 가드

```ts
const res = await tx.bet.updateMany({
  where: {
    id: bet.id,
    status: 'QUEUED',
    batchId: null,
    // 🔴 후보 선정 때와 **같은 조건을 다시 본다** (S15P21A503-449).
    // 재활용(-315)이 같은 행 id 를 되살리면서 deadline 을 먼 미래로 덮으므로,
    // 이것이 없으면 **갓 접수된 베팅을 DEADLINE_EXPIRED 로 죽인다**(감사 BAL-04·BET-04).
    deadline: { lte: expiryThreshold },
  },
  data: { status: 'REJECTED', failReason: 'DEADLINE_EXPIRED' },
});
```

`res.count === 0` 이면 아무 일도 안 하고 넘어간다 — **이미 있는 동작**이다(`if (res.count > 0)`). 가드가 걸리면 그 건은 다음 틱에 다시 판정된다.

### 3-4. 파일 목록 및 커밋 계획

| 파일 | 구분 | 변경 내용 |
|---|---|---|
| `be/src/relayer/relayer.service.ts` | MODIFY | `EXPIRE_SCAN_LIMIT = 20` 모듈 상수 정의 · `expireStaleBets` 조회에 `take: EXPIRE_SCAN_LIMIT`, `orderBy: { deadline: 'asc' }`, `select` 5필드 지정 · 조건부 갱신 `where`에 `deadline: { lte: expiryThreshold }` 가드 추가 |
| `be/src/relayer/relayer.service.spec.ts` | MODIFY | 기존 단위 테스트 역방향 잠금 3건 단정 갱신 (`findMany` 1건, `updateMany` 2건) · 신규 단위 테스트 추가 (상한·정렬·투영, `count: 0` 시 예약 미해제 가드) |
| `be/test/relayer.integration-spec.ts` | MODIFY | 만료 임박 베팅 25건 시딩 후 틱 1(상한 20건 거절), 틱 2(잔여 5건 거절) 처리 및 `deadline asc` 순서 검증 (티켓 완료 기준) |
| `docs/plan/backend/S15P21A503-449-expiry-guard-and-limit.md` | NEW | 작업 계획서 (본 문서) |
| `docs/result/backend/S15P21A503-449-expiry-guard-and-limit.md` | NEW | 작업 결과 문서 |

**DB 스키마 변경 없음. 마이그레이션 없음. API 계약 변경 없음.**

#### 커밋 계획 (Commit Plan)

- **`git add` 대상 파일 목록**:
  ```bash
  git add be/src/relayer/relayer.service.ts
  git add be/src/relayer/relayer.service.spec.ts
  git add be/test/relayer.integration-spec.ts
  git add docs/plan/backend/S15P21A503-449-expiry-guard-and-limit.md
  git add docs/result/backend/S15P21A503-449-expiry-guard-and-limit.md
  ```
- **커밋 메시지**:
  ```text
  fix: [S15P21A503-449] 만료 조회에 상한·투영을 넣고 갱신에 deadline 가드 추가
  ```

---

## 4. 검증

| # | 단계 | 확인 방법 | 실행 명령어 / 기대 결과 |
|---|---|---|---|
| 1 | 조회 모양 | 단위: `findMany` 1번 호출이 `take: 20` · `orderBy: { deadline: 'asc' }` · `select` 5필드를 갖는지 | `pnpm --filter be test -- src/relayer/relayer.service.spec.ts`<br>인자 검증 통과 |
| 2 | `signature` 를 안 가져온다 | 1번의 `select` 에 `signature` 가 **없음**을 단정 (DB-03 의 핵심) | `expect(selectArgs.signature).toBeUndefined()` |
| 3 | 451 이 계속 동작한다 | 단위: `select` 에 `walletAddress`·`nonce` 가 있고, 451 의 기존 테스트 6건이 전부 통과 | 451 테스트 6건 PASS |
| 4 | 갱신 가드 | 단위: `updateMany` 의 `where` 에 `deadline: { lte: expiryThreshold }` | `expect(mockBetUpdateMany).toHaveBeenCalledWith` 에 `deadline` 조건 포함 |
| 5 | 🔴 재활용된 건은 안 죽는다 | 단위: `updateMany` 가 `count: 0` 을 주면 `expiredCount` 가 안 오르고 `$executeRaw` 미호출 | `expiredCount === 0`, `mockExecuteRaw` 미호출 |
| 6 | 🔴 상한 초과분이 다음 틱에 처리된다 | **통합(실 DB)**: 만료 임박 건 25건 심고 틱 1회 → 20건 처리, 틱 2회 → 5건 처리 (완료 기준) | `pnpm --filter be test:e2e -- test/relayer.integration-spec.ts`<br>틱 1 `expiredCount: 20`, 틱 2 `expiredCount: 5` |
| 7 | 오래된 것부터 | 통합: 첫 틱이 처리한 20건의 `deadline`이 다음 틱으로 넘겨진 5건의 `deadline`보다 이름 | 잔여 5건의 deadline > 처리된 20건의 deadline |
| 8 | **변이 1** | `take` 제거 → 6번만 깨지는가 | 변이 확인 |
| 9 | **변이 2** | 갱신 `where` 의 `deadline` 제거 → 4·5번만 깨지는가 | 변이 확인 |
| 10 | **변이 3** | `select` 에서 `nonce` 제거 → 451 의 테스트가 깨지는가 (두 티켓의 결합을 잠근다) | 451 테스트 실패 확인 |
| 11 | 회귀 | 단위 + e2e 전체 회귀 확인 | `pnpm test` (또는 `pnpm --filter be test` + `pnpm --filter be test:e2e`) |
| 12 | 정적 | 린트 · 타입체크 · 의존성 경계 검사 각 1회 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` PASS |

### 역방향 잠금 (3건)

기존 테스트가 이전 시점의 인자 모양을 단정하고 있어, 변경 후 갱신이 필요하다.

1. **`findMany` 전체 객체 단정 1건**: `relayer.service.spec.ts:422`
   `만료 기준선이 정확히 now + margin 이고 경계를 포함한다` 에서 `mockBetFindMany` 1번 호출을 객체 통째로 단정.
   → `take: 20`, `orderBy: { deadline: 'asc' }`, `select` 5필드를 추가하여 새 형상으로 갱신.
2. **`updateMany` 조건부 갱신 단정 2건**: `relayer.service.spec.ts:381`, `relayer.service.spec.ts:546`
   기존 단정이 `{ where: { id: ..., status: 'QUEUED', batchId: null } }` 로 되어 있어 `deadline: { lte: ... }` 가 추가되면 불일치 발생.
   → 두 단정의 `where` 에 `deadline: { lte: expect.any(Date) }` (또는 해당 threshold 값)를 포함하도록 갱신.

**실행하지 못할 검증**: 없다. 이 티켓은 전부 DB 레벨이고 실체인이 필요 없다.

---

## 5. 하지 않을 것

- ❌ **`deadline` 인덱스 추가** — `DB-02`/`DB-03` 이 함께 검토하라고 한 것이고, 인덱스는 **[468]** `릴레이어·복구·응모 조회에 인덱스 추가` 의 몫이다. 마이그레이션이 붙는 순간 이 티켓의 성격이 달라진다
- ❌ **상한을 env 로 빼기** — 요청받지 않은 설정 옵션을 만들지 않는다
- ❌ **`rebalanceReservations` 의 O(k²)** — 감사 RLY-19 가 부수로 지적했지만 별개 결함이다. 상한이 생기면 한 틱의 최악 비용은 어차피 유계가 된다
- ❌ **`recoverStaleSubmittedBatches` 의 `take: 20` 에 `orderBy` 추가 (`RLY-01`)** — 같은 종류의 결함이지만 **[448]** 의 자리다
- ❌ **보류 건 회수** — `450`
- ❌ 다른 스캔(`planAndSubmitBatch`·`drain`)의 `select` 정리 — 그쪽은 `buildAndSubmitBatch` 가 `signature` 를 실제로 쓴다. 건드릴 이유가 없다

---

## 6. 함정과 대응

### 함정 1 — 🔴 `select` 가 451 을 깨뜨릴 수 있다

이 티켓의 **가장 큰 위험**이고, 451 이 코드 주석으로 미리 경고해 둔 것이다.

```ts
// ⚠️ `select` 를 붙이게 되면 `walletAddress` 와 `nonce` 를 반드시 남겨야 한다
```

감사 RLY-19 의 수정 제안은 `select`(id·userId·amount) **세 개**였다. 그대로 따르면 451 의 논스 조회가 `undefined` 를 넘기게 된다.

**타입이 잡아 줄까?** `select` 를 쓰면 Prisma 가 반환 타입을 좁히므로 `bet.walletAddress` 접근이 **컴파일 에러**가 된다. 즉 `pnpm typecheck` 가 막아 준다. 그래도 **검증 10번(변이 3)으로 실측**해 이 결합을 테스트에 못 박는다 — 타입만 믿으면 나중에 누가 `select` 를 넓은 타입으로 캐스팅했을 때 조용히 깨진다.

### 함정 2 — 🟠 `take` + 451 의 "보류" 가 만나면 **굶주림**이 생긴다

**계획서를 쓰며 새로 발견한 것이다. 감사에도 451 문서에도 없다.**

451 이 만든 *보류(held)* 건은 `QUEUED` + `batchId: null` + `deadline` 만료 상태로 **계속 남는다.** 그리고 후보 조회의 세 조건에 매 틱 다시 걸린다.

```
보류 건이 K 개 있고 상한이 20 일 때
  → orderBy: deadline asc 는 보류 건을 **앞쪽에** 놓는다 (가장 오래됐으므로)
  → K ≥ 20 이면 매 틱 같은 20건만 조회하고 **아무것도 만료되지 않는다**
```

**얼마나 현실적인가**: 보류는 *"논스는 체인에 있는데 인덱서가 아직 해소하지 못한"* 상태다. 정상 운영에서 인덱서는 폴링 한 주기 안에 해소하므로 K 는 0 에 가깝고 일시적이다. K 가 20 을 넘으려면 **인덱서가 멈춰 있어야** 하고, 그때는 이미 다른 것들이 더 크게 망가진 상태다.

**대응**: 이 티켓에서 구조적으로 풀지 않는다. 푸는 방법이 *"보류를 영속 표시하고 조회에서 제외한다"* 인데, 그것이 정확히 **[450]** 회수기가 할 일이다. 여기서는
1. `orderBy` 를 `deadline asc` 로 **명시**해 거동을 결정적으로 만들고
2. **코드 주석과 결과 문서에 이 상호작용을 적는다**
3. `EXPIRE_SCAN_LIMIT` 을 보류 예상치보다 넉넉히(20) 잡는다

굶주림이 나더라도 **자금 손실이 아니라 만료 지연**이다. 그리고 그 상황에서 지연되는 것이 오히려 안전한 쪽이다(451 의 판단과 같은 방향).

### 함정 3 — `orderBy` 없이 `take` 만 넣으면 결함을 새로 만든다

감사가 `RLY-01` 로 잡은 것이 정확히 그 모양이다(`take: 20` + `orderBy` 없음 → 20개 쌓이면 그 뒤는 영원히 미검사). 같은 실수를 반복하지 않는다. §3-1.

### 함정 4 — 갱신 가드가 **선정과 같은 임계값**을 써야 한다

`expiryThreshold` 는 `now` 로 한 번 계산해 루프 내내 쓴다. 갱신 가드가 `new Date()` 를 다시 부르면 루프가 길 때 임계가 미세하게 뒤로 밀려 *"선정될 때는 만료였는데 갱신할 때는 아닌"* 건이 생긴다. **같은 변수를 쓴다.**

### 함정 5 — 기존 테스트 단정이 깨진다 (역방향 잠금 3건: findMany 1건 + updateMany 2건)

§4 에 기술한 바와 같이, 기존 단위 테스트 중 세 곳이 이전 호출 인자를 엄격히 단정하고 있다.
1. `mockBetFindMany` (`relayer.service.spec.ts:422`): `take`, `orderBy`, `select` 추가로 불일치 발생 → 새 조회 조건으로 확장.
2. `mockBetUpdateMany` (`relayer.service.spec.ts:381`, `relayer.service.spec.ts:546`): `where` 에 `deadline: { lte: expiryThreshold }` 가드가 추가되어 단정 실패 발생 → `where` 에 `deadline` 조건 추가하여 갱신.

### 함정 6 — 통합 테스트가 `beforeEach` 청소에 기댄다

`relayer.integration-spec.ts` 의 `beforeEach` 는 두 테스트 사용자의 베팅을 전부 지우고 잔액을 시드로 되돌린다. 상한 초과 테스트는 **21건 이상**을 심어야 하는데, 남으면 다음 테스트가 오염된다. 청소가 `user.loginId` 기준이라 같은 사용자로 심으면 자동으로 지워진다 — **새 사용자를 만들지 않는다.**

또 `MockChainAdapter` 는 모듈 컴파일 때 한 번 만들어져 테스트 간 `usedNonces` 가 유지된다. 이 티켓의 테스트는 논스를 심지 않으므로 무관하지만, **다른 테스트와 겹치지 않는 논스 대역**을 쓴다(451 이 `80451` 을 쓴 것과 같은 방식).

---

## 7. 설계 결정 사항

### D1. `EXPIRE_SCAN_LIMIT = 20` 확정 (DB 비용이 아닌 RPC 왕복 기준)

- **결정**: `EXPIRE_SCAN_LIMIT` 은 20으로 고정한다.
- **근거**: 451 이후 후보마다 `isNonceUsed` RPC 조회가 발생(Amoy 실측 100~300ms)하므로, 20건 기준 최악 6초가 소요된다. 이는 릴레이어 폴링 주기(3초)의 2배 수준으로 `isProcessing = true` 락 점유 시간을 안전 유계 내로 통제하며, 화면 마감 마진(`CLOSE_MARGIN_SECONDS`: 로컬 15초, Amoy 45초)을 침범하지 않는다. 초과 잔여 건은 다음 틱에서 안전하게 연속 소화된다.

### D2. 보류(held) 건 누적으로 인한 잠재적 굶주림(starvation)은 `450`으로 이관 확정

- **결정**: 보류 건이 20건 이상 쌓여 최상단 `deadline asc` 를 독점하는 굶주림 시나리오(함정 2)는 현 티켓에서 풀지 않고 `450` 배치/베팅 회수기로 이관한다.
- **근거**: 이를 해결하려면 "보류" 상태를 DB 컬럼/테이블에 영속화해야 하며, 이는 DB 스키마 마이그레이션을 동반하여 본 티켓의 범위(SP 2, 로직 및 가드 보강)를 벗어난다. 또한 정상 환경에서는 인덱서가 1~2블록 내에 온체인 결과를 반영하므로 보류 건이 20건 이상 누적되는 경우는 인덱서 장애 상황에 국한된다. 본 티켓에서는 코드 주석과 결과 문서에 이 상호작용을 명시하고, `450` 계획서가 이를 인수하도록 한다.

### D3. 변이 검증 3 (`select`에서 `nonce` 제거 시 451 테스트 깨짐 확인) 포함 확정

- **결정**: 검증 계획의 10번 변이 테스트(`select`에서 `nonce` 제거)를 정식 검증 절차에 포함한다.
- **근거**: 449의 `select` 지정과 451의 `isNonceUsed` 결합은 회귀 위험이 가장 높은 지점(함정 1)이다. TypeScript 컴파일러가 1차적으로 방어하지만, 테스트 수준에서 두 티켓의 인터페이스 계약을 변이 테스트로 영구 잠금(lock-in)하는 것이 안전하다.

---

## 8. 이 티켓이 남기는 것

```
451 ✅  만료 전에 체인에 묻는다 (자금 누수 창을 닫았다)
449 ⬅   그 조회가 틱을 잡아먹지 않게 상한을 두고, 갱신 경쟁 조건을 막는다
450     보류된 채 인덱서가 끝내 주지 않는 건을 걷어 간다 (§6-함정2 도 함께)
448     recoverStaleSubmittedBatches 의 take 에 orderBy 를 붙인다 (같은 종류)
468     deadline 인덱스 (마이그레이션)
```

449 가 끝나면 **릴레이어의 다섯 단계가 전부 상한을 갖는다.**
