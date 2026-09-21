# [S15P21A503-600] 등록 최신순 정렬에 `id` 동률 키 추가 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-600](https://ssafy.atlassian.net/browse/S15P21A503-600) `[BE] 등록 최신순 정렬에 id 동률 키 추가` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `bugfix/S15P21A503-600-newest-sort-tie-breaker` (base `develop` = `ee77dca0`) |
| 계획서 | [`S15P21A503-600-newest-sort-tie-breaker.md`](../../plan/backend/S15P21A503-600-newest-sort-tie-breaker.md) |

**한 줄 결과** — 등록 최신순 목록의 `orderBy` 에 `id` 내림차순을 2차 키로 더해, **같은 `createdAt` 을 가진 행들이 쪽 경계에서 중복·누락되던 것**을 없앴다. 계획서대로 한 줄 + 스펙 3건이다.

---

## 0. 먼저 알아야 할 것

### 0-1. 목록 정렬은 두 갈래다

| `sort` | 진입점 | 쓰는 함수 | 기본인 곳 |
|---|---|---|---|
| `closesAt` | `listEvents` | `readClosingSoonPage` | 공개 목록 |
| `createdAt` | `listEventsForAdmin` | `readNewestPage` | **관리자 목록** |

공개 목록도 `?sort=createdAt` 으로 뒤쪽 갈래를 부를 수 있다. 이번에 고친 것은 **`readNewestPage` 하나**다.

### 0-2. 쪽은 쿼리마다 새로 계산된다

이 프로젝트의 페이지네이션은 `skip`/`take`(= SQL `OFFSET`/`LIMIT`)다. 1쪽과 2쪽은 **서로 다른 쿼리**이고, 그때마다 DB 가 정렬을 다시 한다.

그래서 **정렬이 결정적이지 않으면 쪽 사이의 일관성이 깨진다.** 1쪽을 낼 때와 2쪽을 낼 때 동률 구간의 순서가 다르면, 어떤 행은 두 쪽 모두에 실리고 어떤 행은 어느 쪽에도 안 실린다.

### 0-3. 결정적 정렬의 조건

`ORDER BY` 의 키 조합이 **행마다 유일**해야 한다. `createdAt` 만으로는 유일하지 않으므로 유일한 칸(`id`)을 뒤에 붙인다.

---

## 1. 🔴 이 버그의 핵심 — 동률은 예외가 아니라 상시다

티켓은 *"같은 시각이 나올 수 있고"* 로 적었다. 조사해 보니 **반드시 난다.**

### 1-1. 인덱서 틱 하나가 통째로 한 트랜잭션이다

```ts
// be/src/indexer/indexer.service.ts:186
await this.prisma.$transaction(async (tx) => {
  for (const event of events) {          // ← 그 틱이 읽은 로그 전부
    const inserted = await this.insertIfAbsent(tx, event);
    if (!inserted) continue;
    const handler = HANDLERS[event.eventName];
    if (handler) await handler(tx, event);   // ← handleEventCreated 가 여기서 돈다
  }
  ...
});
```

### 1-2. `CURRENT_TIMESTAMP` 는 **트랜잭션** 시각이다

스키마의 `createdAt DateTime @default(now())` 는 마이그레이션에서 이렇게 나간다.

```sql
"createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
```

Postgres 에서 `CURRENT_TIMESTAMP` 는 **문장 시각이 아니라 트랜잭션 시작 시각**이다. 한 트랜잭션 안에서 몇 번을 INSERT 하든 같은 값이 박힌다.

### 1-3. 그래서 하루치가 통째로 동률이 된다

```
이벤트 생성 워커가 그날 경기 5건을 한 번에 만든다
        ↓  (온체인 EventCreated 로그 5개, 가까운 블록들)
인덱서 틱 하나가 블록 "범위" 를 읽어 5개를 같이 집는다
        ↓  한 트랜잭션
betting_events 5행의 createdAt 이 밀리초까지 동일
```

**이벤트 생성 워커가 정상 동작하기만 하면 매일 재현된다.** 드문 경합이 아니다.

### 1-4. 실제 Postgres 에서 확인했다

1-2 를 코드만 읽고 믿지 않고 돌려 봤다. 한 트랜잭션 안에서 **50ms 씩 쉬며** 3건을 넣어도 시각이 같다.

```
   note   |          created
----------+----------------------------
 tx1-a    | 2026-09-21 06:22:24.716+00   ← 한 트랜잭션
 tx1-b    | 2026-09-21 06:22:24.716+00   ← 같은 값
 tx1-c    | 2026-09-21 06:22:24.716+00   ← 같은 값
 tx2-단독 | 2026-09-21 06:22:24.821+00   ← 별도 트랜잭션이면 갈린다
 tx3-단독 | 2026-09-21 06:22:24.872+00
```

### 1-5. ⚠️ 그래서 로컬에서는 이 버그가 안 보인다

로컬 개발 DB 의 `betting_events` 17건에는 **동률이 하나도 없다.** 시드가 만든 행이기 때문이다.

```ts
// be/prisma/seed.ts:412 — 반복문 안에서 건마다 부른다
const created = await prisma.bettingEvent.create({ ... });
```

`create` 한 번이 트랜잭션 하나라 행마다 `createdAt` 이 갈린다. **동률을 만드는 것은 인덱서 경로뿐**이고 시드는 그 경로를 흉내 내지 않는다. 로컬에서 목록을 아무리 넘겨 봐도 재현되지 않는 이유다.

### 1-6. 노출 경로

관리자 목록은 20건씩 쪽을 나눠 부른다 (`fe/src/features/betting-events/components/AdminEventList.tsx` 의 `PAGE_SIZE = 20`). 동률 묶음이 20칸 경계에 걸리는 순간 재현된다.

공개 목록의 **기본** 경로는 영향이 없다 — `readClosingSoonPage` 는 S15P21A503-584 에서 이미 `EVENT_TIE_BREAKER`(`id` 오름차순)를 붙여 결정적이다. 최신순 갈래만 빠져 있었다.

---

## 2. 구조 — 무엇이 어디에 바뀌었나

```
be/src/modules/betting-events/
├── betting-events.service.ts        readNewestPage 의 orderBy 1줄 + 근거 주석
└── betting-events.service.spec.ts   기존 단언 2건 수정 + 신규 1건
```

**DB 도 API 도 안 바뀐다.** 스키마·마이그레이션·DTO·Swagger 어디에도 손대지 않았다. 응답의 *내용*은 그대로이고 *순서*만 결정적이 된다.

---

## 3. 코드

### 3-1. `betting-events.service.ts` — `readNewestPage`

```diff
-        orderBy: { createdAt: 'desc' },
+        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
```

`id` 는 `@id @default(autoincrement())` 라 **유일**하다. 0-3 의 조건을 이 칸 하나로 만족한다.

**방향을 `desc` 로 한 이유.** 결정성만 따지면 `asc` 도 된다. 그런데 `createdAt: 'desc'`(최신 먼저) 목록에서 같은 시각이면 **나중에 들어온 행이 더 최신**이고, 그 행의 `id` 가 더 크다. `asc` 를 쓰면 최신순 목록의 동률 구간만 가장 오래된 것부터 나와 목록의 뜻과 어긋난다.

**기존 `EVENT_TIE_BREAKER` 를 재사용하지 않았다.** 그 상수는 `[{ id: 'asc' }]` 이고 docstring 이 *"마감 시각이 같을 때"* 로 못 박은 **다른 축**의 규칙이다. 방향이 달라 그대로 못 쓰고, 맞추려고 `asc` 를 고르면 위 이유로 순서가 어색해진다. 상수를 공유하는 것보다 각 축이 자기 규칙을 갖는 편이 맞다고 판단했다.

함수 docstring에 1-1~1-3 의 근거를 남겼다. **왜 동률이 나는지를 모르면 이 2차 키가 과해 보이기 때문**이다.

### 3-2. `betting-events.service.spec.ts`

기존 단언 2건이 고치기 전 모양을 정답으로 고정하고 있었다 — 코드를 고치면 깨지는 **역방향 잠금**이다.

| 위치 | 스펙 | 한 일 |
|---|---|---|
| `:1013` | `sort=createdAt 은 등록 최신순으로 정렬하고 page 를 skip 으로 바꾼다` | 기댓값을 배열로 |
| `:1987` | `sort=createdAt 은 그룹을 가르지 않고 한 번만 조회한다` | 기댓값을 배열로 |

신규 1건:

```ts
it('등록 최신순의 2차 키는 id 내림차순이다', async () => {
  const { service, findMany } = createService();
  await service.listEvents(null, { sort: 'createdAt' });
  const [args] = findMany.mock.calls[0] as [{ orderBy: unknown }];
  expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
});
```

기존 둘은 `objectContaining` 안에서 다른 것(`skip`·`take`·호출 횟수)과 같이 본다. **동률 키 자체를 지키는 스펙**을 따로 둬서, 나중에 누가 저 둘의 초점을 바꿔도 이 계약은 남게 했다.

---

## 4. 검증 결과

### 4-1. 자동 검증

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest --testPathPatterns "betting-events.service.spec"` | **203 passed** (신규 1건 포함) |
| `pnpm test` (루트 전체) | **통과** — `@app/shared` → `contracts` → `be` 단위(82 suites · 1866) → `be` e2e(54 suites · 1063 passed) |
| `pnpm lint` | be · packages/shared · fe 전부 통과 |
| `pnpm typecheck` | be · fe · contracts · packages/shared 전부 통과 |

Node 는 저장소 고정 버전 `v22.23.2` 로 돌렸다.

⚠️ e2e 에서 **5 suites · 44 tests 가 skip** 됐다. 이 변경과 무관한 기존 상태이고 S15P21A503-463 (`CI 의 실체인 스펙 스킵을 소리나게 만들기`)이 다루는 사안이다.

### 4-2. 🔴 실DB 재현 — 고치기 전에 행이 실제로 사라진다

로컬 테스트 Postgres 에 하루 20건 × 3일치(같은 날은 `createdAt` 동률)를 넣고, **1쪽과 2쪽을 서로 다른 실행 계획으로** 뽑아 비교했다. 계획을 강제한 것은 *비결정성을 재현 가능하게* 만들기 위해서다 — Postgres 는 동률 순서를 약속하지 않으므로 두 계획 다 정당하다.

| | 1쪽 | 2쪽 | 중복된 행 | 16칸에서 실제로 본 행 |
|---|---|---|---|---|
| **고치기 전** (`createdAt DESC`) | 8 | 8 | **1** | **15** ← 한 행이 사라졌다 |
| **고친 뒤** (`createdAt DESC, id DESC`) | 8 | 8 | 0 | 16 |

16칸을 받았는데 서로 다른 행이 15개다. 하나가 두 쪽에 겹쳐 실리고, 그 대신 **다른 하나는 어느 쪽에서도 볼 수 없다.** 관리자가 목록을 넘기며 이벤트를 찾을 때 그 행은 존재하지 않는 것처럼 보인다.

---

## 5. 실행하지 못한 검증

없다. 계획서의 검증 3단계에 더해 루트 `pnpm test` 전체와 실DB 재현까지 돌렸다.

한 가지 단서 — 4-2 는 `enable_seqscan` · `enable_indexscan` 을 껐다 켜서 계획을 **강제로** 갈랐다. 운영에서 쪽을 넘길 때마다 계획이 바뀐다는 뜻은 아니다. 요점은 *"두 계획 다 정당한데 동률 순서가 다르다"* 이고, 통계 갱신 · 데이터 증가 · `OFFSET` 값 변화로 계획이 갈리는 순간 같은 일이 난다는 것이다. 유일한 2차 키는 **계획과 무관하게** 그 가능성을 없앤다.

## 6. 남은 위험 · 범위 밖

- **`EVENT_TIE_BREAKER` 는 건드리지 않았고, 건드리면 안 된다.** 3-1 의 `desc` 논리를 마감 임박순 경로에 옮기고 싶어질 수 있으나 그 경로는 사정이 다르다.

  ① `closesAt` 이 같은 두 이벤트는 **같은 순간에 마감**된다 — 어느 쪽이 "더 최신" 이라는 뜻이 없어 자연스러운 방향 자체가 없다. `createdAt` 은 `id` 와 같은 축(삽입 순서)이라 방향이 정해지지만 여기는 아니다.

  ② 🔴 **그 경로에는 `id` 키가 둘이다.** DB 의 `EVENT_TIE_BREAKER`(`asc`)가 *어느 행이 이 쪽에 실릴지* 를 정하고, 조회 뒤 `reorderTiesByParticipants` 가 *쪽 안의 표시 순서* 를 정하는데 그 마지막 대소 비교도 `id` **오름차순**이다(`:1918`). 지금 둘이 같은 방향이라 맞물려 있고, DB 쪽만 뒤집으면 **쪽을 자르는 기준과 화면에 세우는 기준이 어긋난다.**
- **복합 인덱스를 추가하지 않았다.** `@@index([createdAt])` 가 있고 한 쪽이 20건이라 지금 규모에서 필요 없다. 목록이 수천 건으로 커지고 뒤쪽 쪽 번호가 느려지면 `(createdAt DESC, id DESC)` 를 검토한다.
- 완료 기준 2건(`id` 2차 키 추가 · 서비스 스펙 확인)은 **모두 충족했다.**
