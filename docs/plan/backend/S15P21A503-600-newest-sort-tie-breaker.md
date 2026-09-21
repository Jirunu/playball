# [S15P21A503-600] 등록 최신순 정렬에 `id` 동률 키 추가 — 계획

| | |
|---|---|
| 티켓 | [S15P21A503-600](https://ssafy.atlassian.net/browse/S15P21A503-600) `[BE] 등록 최신순 정렬에 id 동률 키 추가` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `bugfix/S15P21A503-600-newest-sort-tie-breaker` (base `develop` = `ee77dca0`) |
| 담당 | 조은진 (BE) |

**완료 기준**

1. `createdAt` 정렬에 `id` 2차 키 추가
2. 서비스 스펙으로 확인

---

## 1. 왜 이 작업이 필요한가

`readNewestPage` 의 `orderBy` 가 `createdAt` 하나뿐이다. 동률일 때 Postgres 가 어떤 순서로 줄지 정하지 않으므로, **같은 조건으로 1쪽과 2쪽을 부르면 경계에서 카드가 중복되거나 빠진다.** 쪽마다 새 쿼리가 나가고 그때마다 순서가 달라질 수 있기 때문이다.

### 1-1. 🔴 동률은 "날 수도 있는" 것이 아니라 **반드시 난다**

티켓은 *"같은 시각이 나올 수 있고"* 로 적었지만 실제로는 구조적으로 보장된다.

```ts
// indexer.service.ts:186 — 틱 하나가 통째로 한 트랜잭션이다
await this.prisma.$transaction(async (tx) => {
  for (const event of events) {        // ← 그 틱이 읽은 로그 전부
    ...
    if (handler) await handler(tx, event);
  }
  ...
});
```

`createdAt` 은 `@default(now())` → `DEFAULT CURRENT_TIMESTAMP` 이고, Postgres 에서 그 값은 **트랜잭션 시작 시각**이다. 한 틱에서 만들어진 `betting_events` 행은 **밀리초까지 같은 값**을 갖는다. 서로 다른 시각이 될 수가 없다.

그리고 이벤트 생성 워커는 그날 경기들을 한 번에 만든다. 인덱서 틱은 블록 **범위**를 읽으므로 그 로그들이 한 틱에 같이 잡힌다 → **하루치 5건이 통째로 같은 `createdAt`.**

### 1-2. 노출되는 경로

| 경로 | 기본 정렬 | 쪽 크기 | 영향 |
|---|---|---|---|
| `listEventsForAdmin` (관리자 목록) | `createdAt` | 20 (`AdminEventList.tsx`) | **기본 경로가 그대로 탄다** |
| `listEvents` + `?sort=createdAt` | 명시 시 | 8 | 탄다 |
| `listEvents` 기본 (`closesAt`) | — | 8 | 안 탄다. 584 가 이미 `id` 를 넣었다 |

관리자 목록은 20건씩 쪽을 나눠 부르므로, 하루치 5건이 20칸 경계에 걸리는 순간 재현된다.

## 2. 현재 상태

```ts
// betting-events.service.ts:907 — readNewestPage
orderBy: { createdAt: 'desc' },   // ← 2차 키 없음
```

마감 임박순 경로는 `EVENT_TIE_BREAKER`(`[{ id: 'asc' }]`)를 두 그룹 모두에 붙여 이미 결정적이다 (S15P21A503-584). **최신순 경로만 빠졌다.**

스펙 두 곳이 지금 모양을 정답으로 고정하고 있다 — 고치면 깨진다 (역방향 잠금).

- `betting-events.service.spec.ts:1014` `sort=createdAt 은 등록 최신순으로 정렬하고…`
- `betting-events.service.spec.ts:1973` `sort=createdAt 은 그룹을 가르지 않고 한 번만 조회한다`

## 3. 무엇을 할 것인가

### 3-1. `be/src/modules/betting-events/betting-events.service.ts`

```ts
orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
```

**`desc` 다.** 결정성만 따지면 `asc` 도 되지만, `createdAt: 'desc'`(최신 먼저) 목록 안에서 같은 시각이면 **나중에 들어온 행이 더 최신**이다. `asc` 를 쓰면 최신순 목록의 동률 구간만 가장 오래된 것부터 나온다.

**`EVENT_TIE_BREAKER` 를 재사용하지 않는다.** 그 상수는 `id: 'asc'` 이고 docstring 이 *"마감 시각이 같을 때"* 로 적혀 있어 다른 축의 규칙이다. 방향이 달라 그대로는 못 쓰고, 재사용하려고 `asc` 를 택하면 위 이유로 순서가 어색해진다.

왜 `id` 인가 — `@id @default(autoincrement())` 라 **유일**하다. 유일한 칸이 2차 키에 있어야 쪽 경계가 결정적이다.

### 3-2. `be/src/modules/betting-events/betting-events.service.spec.ts`

- 위 두 스펙의 기댓값을 `[{ createdAt: 'desc' }, { id: 'desc' }]` 로 고친다
- 신규 1건 — `createdAt` 이 같은 행들이 `id` 내림차순으로 나온다

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 정렬 인자 | 위 스펙 3건 통과 |
| 2 | 회귀 | `pnpm test` — 목록·상세 스펙이 그대로 통과 |
| 3 | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

`readClosingSoonPage` 쪽 스펙은 손대지 않으므로 그대로 통과해야 한다. 깨지면 범위를 넘은 것이다.

## 5. 하지 않을 것

- **`EVENT_TIE_BREAKER` 수정.** 마감 임박순 경로는 이미 결정적이다
- **복합 인덱스 추가.** `@@index([createdAt])` 가 있고 한 쪽이 20건이라 지금 규모에서 필요 없다
- **`readClosingSoonPage` · `fetchPools` · DTO · Swagger** — 응답 내용이 아니라 순서만 바뀐다
- **`count` 수정** — 정렬과 무관하다

> 📌 보고만 — `EVENT_TIE_BREAKER` 는 참여 불가 그룹(`closesAt: 'desc'`)에도 `id: 'asc'` 로 붙는다. 3-1 의 논리대로면 그쪽도 `desc` 가 자연스럽지만, **결정성은 이미 확보돼 있어 버그가 아니고** 이 티켓 범위 밖이다. 고칠지는 별도 판단.

## 6. 열린 질문

없다. 3-1 의 `desc` 선택만 확인해 주시면 된다.
