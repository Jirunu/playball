# S15P21A503-520 계획 — 배치 편성의 `reservedSoft = 0` 필터를 테스트로 잠그기

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-520](https://ssafy.atlassian.net/browse/S15P21A503-520) |
| 제목 | [BE] 배치 편성의 reservedSoft = 0 필터를 테스트로 잠그기 |
| 브랜치 | `chore/S15P21A503-520-lock-batching-soft-filter` (base `develop` = `3d188a6`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| SP · 우선순위 | 1 · High |
| 관련 | [444](https://ssafy.atlassian.net/browse/S15P21A503-444) (`relates to`) |

**완료 기준 (티켓 원문)**
> `relayer.service.spec.ts` 가 두 편성 쿼리의 `where` 에 `reservedSoft: 0` 이 있음을 각각 단정한다. 필터를 지우는 변이를 넣으면 그 테스트만 실패해야 한다.

---

## 1. 왜 이 작업이 필요한가

444 의 🔴 *"`consumeReservation('BET')` 이 I4 를 영구 붕괴시킨다"* 를 오늘 릴리즈 차단인지 가리려고 도달가능성을 조사했다. 결론은 **결함은 실재하지만 도달할 수 없다**였고, 도달 불가를 만드는 사슬은 이렇다.

```text
reservedSoft > 0 인 베팅
   └─ 릴레이어가 배치에 싣지 않는다        ← relayer.service.ts:937 · :1017
        └─ 체인에 베팅을 넣는 함수는 placeBetBatch 하나뿐
             └─ 그 함수는 릴레이어만 부를 수 있다   ← PredictionMarket.sol:700
                  └─ 따라서 BetPlaced 가 오지 않는다
                       └─ consumeReservation 이 그 행에 닿지 않는다
```

사슬의 **첫 고리만 사람이 지운 규칙**이고, 나머지는 컨트랙트 권한이라 실수로 넓어지지 않는다. 그런데 그 첫 고리를 **잠그는 테스트가 없다.**

`relayer.service.spec.ts` 에서 `reservedSoft` 가 나오는 곳은 두 군데인데 둘 다 다른 것을 본다.

| 위치 | 무엇을 보나 |
|---|---|
| `:473` | 만료 처리가 예약을 0 으로 **해제**하는지 |
| `:541` | 만료 조회의 `select` 에 `reservedSoft` 가 **없는지**(투영 최소화) |

**`where` 절의 필터를 단정하는 곳은 없다.** 지금 두 쿼리에서 `reservedSoft: 0` 줄을 지워도 **테스트는 전부 통과한다.**

### 1-1. 🔴 더 나쁜 것 — 두 주석이 이 필터의 목적을 다르게 말한다

같은 한 줄인데 설명이 갈린다.

```ts
// relayer.service.ts:1012-1014 — "최적화다"
// **이 조건은 컨트랙트 방어를 대체하는 것이 아니라 가스를 아끼는 최적화다** —
// `hardBalance` 는 DB 투영이라 체인과 어긋날 수 있고, 그때도 최후 방어선은 여전히 컨트랙트다.
```

```ts
// ledger.ts:268-270 — "안전 보장이다"
// 🔴 **회수 대상은 `reservedSoft > 0` 인 베팅뿐이다.** 릴레이어가 집는 베팅은
// `reservedSoft = 0` 이라 두 집합이 겹치지 않는다 … 조건을 넓히면 그 보장이 깨진다.
```

`relayer.service.ts` 만 읽은 사람은 **"최적화니까 조금 넓혀도 되겠다"** 고 판단할 수 있다. 그 판단이 정확히 444 의 I4 붕괴를 열어젖힌다. 주석은 CI 에서 실패하지 않는다.

> 두 주석 중 **틀린 쪽은 없다.** `:1012` 는 *"Soft 를 실었을 때 온체인에서 어떻게 되는가"* 를 말하고, `ledger.ts` 는 *"실리지 않는다는 사실에 무엇이 기대고 있는가"* 를 말한다. 문제는 전자만 읽으면 후자를 모른다는 것이다.

## 2. 현재 상태

**있는 것**

- `relayer.service.spec.ts:502` 에 이미 **조회 모양을 통째로 단정하는 선례**가 있다 (449 가 만들었다).
  ```ts
  // 🔴 단정을 통째로 하는 것이 의도다 (S15P21A503-449 에서 확장). 조회 모양이
  // 조용히 바뀌면 상한·정렬·투영이 함께 흔들리므로, 임계선만 따로 보지 않는다.
  expect(mockBetFindMany).toHaveBeenNthCalledWith(1, { where: { … } });
  ```
  `expireStaleBets`(1번 호출)에만 걸려 있다.
- `processBatches` 안에서 `bet.findMany` 호출 순서가 고정돼 있다.

  | # | 부르는 곳 | 지금 단정 |
  |---|---|---|
  | 1 | `expireStaleBets` | ✅ 통째로 (`:502`) |
  | 2 | `drainClosedEventsBatches` | ❌ 없음 ← **이번 대상** |
  | 3 | `recoverStrandedBets` | 부분 (450) |
  | 4 | `planAndSubmitBatch` | ❌ 없음 ← **이번 대상** |

  (`closeExpiredEvents` · `recoverStaleSubmittedBatches` 는 `bet.findMany` 를 부르지 않는다.)

**없는 것**

- 2번·4번 조회의 `where` 를 단정하는 테스트
- `:1017` 주석에 I4 의존을 알리는 문장

## 3. 무엇을 할 것인가

### 3-1. `be/src/relayer/relayer.service.spec.ts` — 테스트 2건 추가

449 의 선례를 그대로 따라 **`where` 를 통째로 단정**한다. `reservedSoft` 한 줄만 뽑아 보지 않는 이유는 449 의 주석에 이미 적혀 있다 — 조회 모양이 조용히 바뀌면 필터·마감 임계선·이벤트 상태가 함께 흔들린다.

두 테스트를 **독립된 `it(...)` 으로 분리**하여 작성한다. 그래야 변이 1과 변이 2가 각각 해당하는 단 하나의 테스트만 실패시키며 완벽한 1:1 결함-테스트 잠금이 성립한다.

```ts
it('🔴 마감 이벤트 드레인은 Soft 에 걸친 베팅을 후보에서 뺀다 (S15P21A503-520)', async () => {
  const now = new Date('2026-09-03T12:00:00.000Z');

  mockBetFindMany
    .mockResolvedValueOnce([]) // 1. expireStaleBets
    .mockResolvedValueOnce([]) // 2. drainClosedEventsBatches
    .mockResolvedValueOnce([]) // 3. recoverStrandedBets
    .mockResolvedValueOnce([]); // 4. planAndSubmitBatch
  mockBettingEventFindMany.mockResolvedValueOnce([]);
  mockTxBatchFindMany.mockResolvedValueOnce([]);

  await service.processBatches(now);

  // 2번째 호출: drainClosedEventsBatches
  expect(mockBetFindMany).toHaveBeenNthCalledWith(2, {
    where: {
      status: 'QUEUED',
      batchId: null,
      reservedSoft: 0,
      deadline: { gt: new Date('2026-09-03T12:00:10.000Z') },
      event: {
        status: 'CLOSED',
      },
    },
    include: {
      event: {
        select: {
          chainEventId: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
    take: 2, // mockConfig 의 RELAYER_BATCH_SIZE
  });
});

it('🔴 정상 편성은 Soft 에 걸친 베팅을 후보에서 뺀다 (S15P21A503-520)', async () => {
  const now = new Date('2026-09-03T12:00:00.000Z');

  mockBetFindMany
    .mockResolvedValueOnce([]) // 1. expireStaleBets
    .mockResolvedValueOnce([]) // 2. drainClosedEventsBatches
    .mockResolvedValueOnce([]) // 3. recoverStrandedBets
    .mockResolvedValueOnce([]); // 4. planAndSubmitBatch
  mockBettingEventFindMany.mockResolvedValueOnce([]);
  mockTxBatchFindMany.mockResolvedValueOnce([]);

  await service.processBatches(now);

  // 4번째 호출: planAndSubmitBatch
  expect(mockBetFindMany).toHaveBeenNthCalledWith(4, {
    where: {
      status: 'QUEUED',
      batchId: null,
      reservedSoft: 0,
      deadline: { gt: new Date('2026-09-03T12:00:10.000Z') },
      event: {
        status: 'OPEN',
      },
    },
    include: {
      event: {
        select: {
          chainEventId: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
    take: 2, // mockConfig 의 RELAYER_BATCH_SIZE
  });
});
```

각 테스트에 **왜 이 한 줄이 안전 장치인지**를 주석으로 적는다 — 위 §1 의 사슬. 테스트 이름만 보고 "가스 최적화 테스트" 로 오해하면 다음 사람이 그냥 지운다.

### 3-2. `be/src/relayer/relayer.service.ts:1007-1017` — 주석 한 문단 보강

**코드는 건드리지 않는다.** `:1012` 의 *"최적화다"* 옆에 I4 의존을 한 문단 더한다.

```text
⚠️ 다만 **이 줄에 기대고 있는 것이 하나 더 있다.** `consumeReservation('BET')` 은
users.softReserved 를 정산하지 않으므로(444), reservedSoft > 0 인 베팅이 체인에 올라
BetPlaced 가 오면 불변식 I4 가 영구히 깨진다. 그 일이 일어나지 않는 이유가 이 조건이다.
넓히려면 444 를 먼저 처리해라. — 잠금: relayer.service.spec.ts (S15P21A503-520)
```

`drainClosedEventsBatches:935` 의 주석은 *"대기열 조회와 같은 이유로 제외한다"* 라 이 문단을 자동으로 상속한다. 건드리지 않는다.

### 3-3. 파일 목록 및 커밋 계획

| 파일 | 구분 | 변경 |
|---|---|---|
| `be/src/relayer/relayer.service.spec.ts` | MODIFY | 마감 드레인·정상 편성의 `reservedSoft: 0` 조회 모양 단정 2건 추가 |
| `be/src/relayer/relayer.service.ts` | MODIFY | `:1012` 주석에 불변식 I4 보호 사유 한 문단 보강 |
| `docs/plan\|result/backend/S15P21A503-520-*.md` | NEW | 계획서 및 결과 문서 |

**커밋 메시지**

```text
chore: [S15P21A503-520] 배치 편성의 reservedSoft = 0 필터 테스트 잠금 및 주석 보강
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 정상 편성 필터 검증 | **변이 1**: `:1017` 의 `reservedSoft: 0` 삭제 → 새 테스트 2번째만 실패 (`reservedSoft` 누락 지목) |
| 2 | 마감 드레인 필터 검증 | **변이 2**: `:937` 의 `reservedSoft: 0` 삭제 → 새 테스트 1번째만 실패 (`reservedSoft` 누락 지목) |
| 3 | 독립성 확인 | **변이 3**: 둘 다 삭제 → 새 테스트 2건 모두 실패, 기존 테스트는 영향 없음 |
| 4 | 회귀 확인 | `pnpm test` — 단위·e2e 전부 통과 |
| 5 | 정적 검사 | `pnpm lint` · `pnpm typecheck` 각 1회 (MR 직전) |

> ⚠️ 변이를 넣었을 때 **기존 테스트가 함께 죽으면** 그것도 기록한다 — 이미 다른 곳에서 우연히 잠그고 있었다는 뜻이고, 그러면 이 티켓의 전제(§1 의 *"지금 지워도 전부 통과한다"*)가 틀린 것이다. 그 경우 계획을 고치고 알린다.

`pnpm depcruise` 는 실행 대상이 아니다 — 모듈 경계를 바꾸지 않는다(테스트 + 주석).

---

## 5. 하지 않을 것

- **`consumeReservation` 을 고치지 않는다.** 그것이 444 다. 여기서 같이 하면 SP 1 이 3 이 되고, 릴리즈 당일에 원장 코드를 건드리게 된다.
- **필터를 `where` 헬퍼 상수로 추출하지 않는다.** 두 곳뿐이고, 추출하면 두 쿼리가 서로 독립이라는 사실이 흐려진다 — 한쪽만 넓히는 실수를 오히려 못 잡는다.
- **`ledger.ts:268-270` 주석을 손대지 않는다.** 이미 옳고 충분하다.
- **`recoverStrandedBets`(3번 호출)의 조회 모양을 통째로 단정하도록 넓히지 않는다.** 450·510 이 그 자리를 이미 다뤘고, 이 티켓의 사슬과 무관하다.

---

## 6. 열린 질문

**Q1. 주석 보강(§3-2)을 이 티켓에 포함하는 게 맞나?**

티켓 완료 기준은 테스트만 말한다. 그런데 §1-1 의 *"두 주석이 목적을 다르게 말한다"* 가 이 위험의 절반이다 — 테스트만 넣으면 다음 사람은 여전히 `:1012` 를 읽고 "최적화" 로 이해한 뒤, 실패하는 테스트를 보고 **테스트가 과하다고 판단해 지울 수** 있다. 테스트와 주석이 같이 있어야 잠금이 성립한다고 본다.

→ **권고: 포함한다.** 한 문단이고 코드 변경이 아니다. 반대하시면 §3-1 만 하고 주석은 별도 티켓으로 뺀다.

**Q2. 호출 순번(`Nth`)에 기대는 것이 취약하지 않나?**

`toHaveBeenNthCalledWith(2, …)` / `(4, …)` 는 `processBatches` 안의 호출 순서에 묶인다. 단계가 하나 추가되면 번호가 밀려 **엉뚱한 쿼리를 단정하게 된다** — 조용히 통과하지는 않고 실패하겠지만, 실패 메시지가 원인을 가리키지 않는다.

대안은 호출 목록에서 `event.status` 로 골라내는 것이다(`OPEN` 이면 편성, `CLOSED` 면 드레인).

→ **권고: `Nth` 를 쓴다.**
1. 449 가 이미 그렇게 했고(`:502`), 저장소 안에서 한 파일이 두 방식을 섞는 쪽이 더 나쁘다.
2. `Nth` 단정은 단순한 쿼리 검증뿐만 아니라 **배치 파이프라인의 실행 순서(`expire` → `drain` → `recover` → `plan`)가 어긋나지 않았음을 함께 잠그는 안전장치**가 된다.
3. 각 테스트에 *"이 번호는 `processBatches` 의 몇 번째 `bet.findMany` 인가"* 를 주석으로 남겨 밀렸을 때 바로 파악할 수 있게 한다.

---

> ⛔ 여기서 멈춘다. 확인해 주시면 §3 부터 진행한다.
