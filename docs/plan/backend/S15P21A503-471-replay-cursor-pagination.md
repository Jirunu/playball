# S15P21A503-471 · replay 페이지네이션을 커서 방식으로 전환

| | |
|---|---|
| **티켓** | [S15P21A503-471](https://ssafy.atlassian.net/browse/S15P21A503-471) |
| **브랜치** | `feature/S15P21A503-471-replay-cursor-pagination` (base `develop` = `9421b5d`) |
| **담당** | 이예준 · SP 3 · Low · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **완료 기준** | replay 조회가 커서(마지막 id 기준) 방식으로 바뀌고 **결과가 기존과 동일**하다. 기존 replay 재구축 검증이 그대로 통과한다 |
| **출처** | 감사 DB-11 |

---

## 1. 무엇이 문제인가

```ts
// replay.service.ts:94-101
for (let offset = 0; offset < total; offset += batchSize) {
  const batch = await tx.chainEvent.findMany({
    orderBy: [{ blockNumber: 'asc' }, { logIndex: 'asc' }],
    skip: offset,
    take: batchSize,
  });
```

`@@index([blockNumber, logIndex])` 가 정렬은 받쳐 주지만, **`skip` 은 건너뛴 행을 실제로
읽고 버린다.** 원장 100만 건이면 마지막 배치가 100만 행을 읽는다 — 전체 비용이 건수의
제곱이다.

**replay 는 ADR-0002 가 약속한 재구축 경로다.** 평소엔 안 돌리지만, 돌려야 하는 상황은
이미 무언가 잘못된 상황이고 그때 못 돌면 곤란하다.

---

## 2. 🔴 티켓의 *"마지막 id 기준"* 을 그대로 쓰면 순서가 바뀐다

완료 기준이 *"커서(마지막 id 기준)"* 라고 적었는데, **`id` 로 커서를 잡으면 정렬 기준이
바뀐다.**

이 루프의 정렬은 `(blockNumber, logIndex)` 이고, 코드 주석이 그 이유를 못 박고 있다.

```ts
// 폴러가 처리한 순서와 같아야 결과가 같다.
```

`chain_events.id` 는 **삽입 순서**다. 평소에는 블록 순서와 일치하지만 **항상은 아니다** —
재조직 뒤 늦게 들어온 이벤트, 리플레이·복구 경로로 뒤늦게 적재된 줄이 있으면 `id` 순서와
`(blockNumber, logIndex)` 순서가 갈린다. 순서가 갈리면 핸들러 적용 순서가 달라지고,
그것은 **결과가 달라진다는 뜻**이다 — 완료 기준의 *"결과가 기존과 동일"* 을 정면으로 깬다.

### 그래서 커서는 **정렬 키 자체**로 잡는다

```ts
where: cursor === null ? {} : {
  OR: [
    { blockNumber: { gt: cursor.blockNumber } },
    { blockNumber: cursor.blockNumber, logIndex: { gt: cursor.logIndex } },
  ],
},
orderBy: [{ blockNumber: 'asc' }, { logIndex: 'asc' }],
take: batchSize,
```

- **정렬이 그대로다** → 결과가 그대로다
- `@@index([blockNumber, logIndex])` 가 이 `WHERE` 를 **그대로 받친다** — 인덱스가 이미
  정확히 맞아서 마이그레이션이 필요 없다 (감사 DB-11 이 적은 그대로다)
- `(blockNumber, logIndex)` 는 이 표에서 **유일**하다(`@@unique([chainId, txHash, logIndex])`
  와 별개로, 한 블록의 한 로그 인덱스는 하나다) → 건너뛰거나 겹치는 줄이 없다

Prisma 의 `cursor` + `skip: 1` 은 쓰지 않는다 — **유일 필드 하나**를 요구해서 복합 정렬
키에 맞지 않고, `id` 를 넘기면 §2 의 순서 문제로 돌아간다.

---

## 3. 무엇을 할 것인가

### 3-1. 루프를 커서로 바꾼다

`for (offset…)` → `while (true)` + 마지막 행의 `(blockNumber, logIndex)` 를 커서로 이월,
배치가 `batchSize` 미만이면 종료.

### 3-2. `total` 은 남긴다

`const total = await this.prisma.chainEvent.count()` 는 **루프 종료 조건이 아니라 보고용**
이 된다. `ReplayResult.total` 이 그 값을 쓰고 마지막 로그가 *"원장 N건 중 …"* 를 찍는다.
한 번만 도는 `COUNT` 는 O(n) 이라 O(n²) 문제와 무관하다.

⚠️ 다만 **의미가 미묘하게 바뀐다** — 지금은 `total` 이 루프 범위이기도 해서 둘이 같았다.
커서 방식에서는 `count` 와 실제 순회 건수가 갈릴 수 있다(트랜잭션 안이라 실제로는 같다).
그 사실을 주석에 남긴다.

### 3-3. 주석

왜 `id` 커서가 아니라 `(blockNumber, logIndex)` 커서인지(§2)를 남긴다. **이 선택은
되돌리기 쉬워 보이고 되돌리면 조용히 틀린다** — 그래서 근거가 코드에 있어야 한다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 결과 동일성 | 기존 replay 스펙이 그대로 통과 (`replay` 관련 단위·통합 스펙) |
| ② 🔴 순서 보존 | **정렬 키와 삽입 순서가 다른 원장**을 심고 전후 결과가 같은지 본다 — `id` 커서였다면 깨질 배치를 일부러 만든다 |
| ③ 변이 | 커서 조건의 둘째 항(`blockNumber 같고 logIndex 큼`)을 지우면 **한 블록에 로그가 둘 이상일 때 줄이 누락**돼야 한다 |
| ④ 회귀 | `pnpm --filter be test` · `test:e2e` |
| ⑤ 린트·타입체크·경계 | MR 직전 1회 + `depcruise` |

**②가 이 티켓의 핵심 검증이다.** 순서가 보존되는지를 안 보면 *"돌아는 간다"* 만 확인하고
결과 동일성은 확인하지 않은 것이다.

성능 자체(O(n²) → O(n))는 **재지 않는다** — 원장 100만 건을 심는 비용이 이 티켓의 값보다
크고, 알고리즘 변화가 자명하다. 그 판단을 결과 문서에 적는다.

---

## 5. 하지 않을 것

- **`resetProjections` · 핸들러 적용 로직** — 순회 방식만 바꾼다
- **트랜잭션 옵션** (`timeout: 5분`) — 루프가 빨라지면 여유가 늘 뿐이다. 근거 없이 줄이지 않는다
- **잔액 재구축** — ADR-0011 이 범위 밖으로 정했고 로그가 그것을 알린다. 그대로 둔다
- **`batchSize` 기본값 1000** — 바꿀 근거가 없다

---

## 6. 변경 대상 파일

| 파일 경로 | 변경 유형 | 설명 |
|---|---|---|
| `docs/plan/backend/S15P21A503-471-replay-cursor-pagination.md` | `NEW` | 작업 계획서 (본 문서) |
| `be/src/indexer/replay/replay.service.ts` | `MODIFY` | `skip` 기반 오프셋 루프를 `(blockNumber, logIndex)` 복합 커서 순회로 전환 |
| `be/src/indexer/replay/replay.service.spec.ts` | `MODIFY` | 삽입 순서(id)와 블록 정렬 순서가 다른 원장 데이터에 대한 순서 보존 검증 테스트 추가 |
| `docs/result/backend/S15P21A503-471-replay-cursor-pagination.md` | `NEW` | 작업 결과 문서 |

---

## 7. 커밋 계획

`git-convention` 및 `codex-work-rule` 에 따라 명시적 커밋을 진행한다.

- **브랜치**: `feature/S15P21A503-471-replay-cursor-pagination`
- **커밋 메시지**:
  ```text
  perf: [S15P21A503-471] replay 원장 순회를 offset(skip)에서 복합 커서 방식으로 전환
  ```
- **스테이징 계획**:
  ```bash
  git add docs/plan/backend/S15P21A503-471-replay-cursor-pagination.md
  git add be/src/indexer/replay/replay.service.ts
  git add be/src/indexer/replay/replay.service.spec.ts
  git add docs/result/backend/S15P21A503-471-replay-cursor-pagination.md
  ```
