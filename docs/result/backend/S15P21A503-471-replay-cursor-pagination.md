# S15P21A503-471 결과 · replay 페이지네이션을 커서 방식으로 전환

| | |
|---|---|
| **티켓** | [S15P21A503-471](https://ssafy.atlassian.net/browse/S15P21A503-471) |
| **브랜치** | `feature/S15P21A503-471-replay-cursor-pagination` (base `develop` = `9421b5d`) |
| **계획서** | [`docs/plan/backend/S15P21A503-471-replay-cursor-pagination.md`](../../plan/backend/S15P21A503-471-replay-cursor-pagination.md) |
| **한 줄 결과** | `skip` 을 걷어내 O(n²) → O(n) 이 됐다. 🔴 **완료 기준이 적은 *"마지막 id 기준"* 은 쓰지 않았다** — 그대로 하면 결과가 달라진다 |

---

## §0 개념 정리 — 두 가지 페이지네이션

| 방식 | 다음 쪽을 어떻게 찾나 | 비용 |
|---|---|---|
| **OFFSET** (`skip: n`) | 앞의 n 행을 **읽고 버린다** | 마지막 쪽이 전체를 읽는다 → 전체 O(n²) |
| **커서** | *"마지막으로 본 값보다 큰 것"* 을 `WHERE` 로 찾는다 | 인덱스가 받치면 쪽마다 O(배치) → 전체 O(n) |

**커서의 전제는 "정렬 순서와 커서 값의 순서가 같다"** 는 것이다. 이 전제가 이 티켓의
전부다 (§2).

---

## §1 구조

```
be/src/indexer/replay/replay.service.ts   순회 루프 교체 + 주석 2블록
be/test/replay.integration-spec.ts        it.todo 두 개를 실제 테스트로 채움
```

```diff
- for (let offset = 0; offset < total; offset += batchSize) {
-   const batch = await tx.chainEvent.findMany({
-     orderBy: [{ blockNumber: 'asc' }, { logIndex: 'asc' }],
-     skip: offset,
-     take: batchSize,
-   });
+ let cursor: { blockNumber: bigint; logIndex: number } | null = null;
+
+ for (;;) {
+   const batch = await tx.chainEvent.findMany({
+     where: cursor === null ? {} : {
+       OR: [
+         { blockNumber: { gt: cursor.blockNumber } },
+         { blockNumber: cursor.blockNumber, logIndex: { gt: cursor.logIndex } },
+       ],
+     },
+     orderBy: [{ blockNumber: 'asc' }, { logIndex: 'asc' }],
+     take: batchSize,
+   });
+
+   const last = batch[batch.length - 1];
+   if (last === undefined) break;
+   cursor = { blockNumber: last.blockNumber, logIndex: last.logIndex };
```

**정렬은 한 글자도 바꾸지 않았다.** 바뀐 것은 *"어디서부터 읽을지"* 를 말하는 방식뿐이다.

---

## §2 🔴 완료 기준의 *"마지막 id 기준"* 을 쓰지 않았다

완료 기준은 이렇게 적혀 있다.

> replay 조회가 **커서(마지막 id 기준)** 방식으로 바뀌고 **결과가 기존과 동일**하다.

**두 문장이 서로 모순된다.** `id` 커서를 쓰면 결과가 동일하지 않다.

### 왜 모순인가

이 루프의 정렬은 `(blockNumber, logIndex)` 이고, 코드 주석이 그 이유를 못 박고 있다.

```ts
// 폴러가 처리한 순서와 같아야 결과가 같다.
```

`chain_events.id` 는 **삽입 순서**다. 평소에는 블록 순서와 일치하지만 **항상은 아니다** —
재조직 뒤 늦게 도착한 이벤트, 복구 경로로 뒤늦게 적재된 줄이 있으면 갈린다.

**커서와 정렬이 갈리면 줄이 빠지거나 겹친다.** 커서는 *"이미 본 것"* 을 가리키는데, 정렬이
다른 순서로 주면 아직 안 본 줄이 커서보다 "작아서" 영영 안 나오거나, 이미 본 줄이 다시
나온다. 핸들러 적용 순서가 달라지는 것도 같은 뿌리다.

### 그래서 정렬 키 자체를 커서로 썼다

`(blockNumber, logIndex)` 는 한 체인에서 유일하다. 커서 조건은 사전식 비교를 그대로 편 것이다.

```
blockNumber > 커서.blockNumber
  OR (blockNumber = 커서.blockNumber AND logIndex > 커서.logIndex)
```

- **정렬과 커서가 같은 순서**라 §2 의 문제가 없다
- `@@index([blockNumber, logIndex])` 가 이 `WHERE` 를 **그대로 받친다** — 감사 DB-11 이
  적은 대로 마이그레이션이 필요 없다

### Prisma 의 `cursor` 옵션을 쓰지 않은 이유

`cursor` + `skip: 1` 은 **유일 필드 하나**를 요구해 복합 정렬 키에 맞지 않는다. 거기에
`id` 를 넘기면 위 문제로 돌아간다.

---

## §3 부수 변경 둘

### 3-1. 마지막 배치에서 한 번 더 읽지 않는다

```ts
if (batch.length < batchSize) break;
```

없으면 매 실행이 **빈 배치를 한 번 더** 읽는다. 기능에는 영향이 없지만 공짜로 줄일 수 있다.

### 3-2. `batch` 에 타입을 명시했다 — 안 하면 컴파일이 멈춘다

처음 작성했을 때 `tsc` 가 **TS7022** 로 막혔다.

```
'batch' implicitly has type 'any' because it does not have a type annotation
and is referenced directly or indirectly in its own initializer.
```

`batch → last → cursor → where → batch` 가 **자기 자신을 참조하는 고리**가 된다. `cursor` 에
타입을 붙여 뒀는데도 걸린다 — TS 가 좁힌 타입을 쓰려면 아래 대입을 봐야 하고, 그 대입이
`batch` 에서 오기 때문이다. `const batch: ChainEvent[]` 한 줄로 고리를 끊었다.

**커서 순회로 바꾸면 반드시 만나는 문제**라 주석에 남겼다.

### 3-3. `total` 의 의미가 바뀌어 주석을 달았다

`COUNT` 는 전에 **루프 상한이자 보고값**이었다. 이제는 보고값뿐이다 — `ReplayResult.total`
과 종료 로그만 쓴다. 한 번 도는 `COUNT` 는 O(n) 이라 이 티켓이 없애려는 O(n²) 와 무관하다.

---

## §4 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① | 기존 replay 검증이 그대로 통과 | ✅ replay 관련 **5 suites / 31 tests** 통과 |
| ② | 🔴 **순서가 어긋난 원장에서 한 줄도 빠지거나 겹치지 않는가** | ✅ 신규 테스트 통과 (§5) |
| ③ | 🔴 **변이** — 커서 조건의 둘째 항 제거 | ✅ **실패했다** — `skipped` 기대 5, 실제 **4** |
| ④ | 회귀 (단위) | ✅ **65 suites / 1,305 tests** — `develop` 기준선과 동일 |
| ⑤ | 회귀 (e2e) | ✅ 통과 |
| ⑥ | 린트·타입체크·경계 | ✅ `pnpm lint` · `pnpm typecheck` · `depcruise` |

### ③ 이 이 티켓의 핵심이다

변이를 넣자 **`(30, 1)` 한 줄이 통째로 사라졌다.** 한 블록에 로그가 둘 이상인 것은
일상이므로, 그 항이 없으면 **배치 경계에 걸친 줄이 조용히 유실된다** — 예외도 오류도 없이
원장 한 줄이 재생되지 않는다.

기존 테스트만으로는 이것을 못 잡는다. 원장이 작으면 배치가 하나라 경계가 없다.

---

## §5 신규 테스트 — 왜 이렇게 생겼나

`it.todo('원장이 블록 역순으로 쌓여 있어도 블록 순서대로 재생한다')` 와
`it.todo('핸들러가 없는 이벤트는 건너뛴다')` 두 자리를 실제 테스트로 채웠다.

| 설계 | 이유 |
|---|---|
| **삽입 순서를 블록 순서의 역으로** 심는다 | 평소에는 둘이 일치해 **`id` 커서로도 통과해 버린다.** 일치하지 않는 원장을 일부러 만든다 |
| `(30, 0)` 과 `(30, 1)` 이 **배치 경계를 걸치게** 둔다 | `batchSize = 5` 라 첫 배치가 `(30, 0)` 에서 끊긴다. 둘째 항이 없으면 `(30, 1)` 이 사라진다 |
| **핸들러 없는 이벤트**를 쓴다 | 부수효과 없이 순회만 잰다. 그 줄이 `skipped` 로 세어지는 것 자체가 두 번째 `todo` 의 확인이다 |
| `applied === 1` 도 단언 | 순회를 고치면서 **재생 자체를 망가뜨리지 않았는지** 본다 |

`skipped` 를 세는 것이 핵심이다 — **빠뜨리면 5보다 작고 겹치면 5보다 크다.**

---

## §6 성능은 재지 않았다

알고리즘 변화가 자명하고(`skip` 제거), **원장 100만 건을 심는 비용이 이 티켓의 값보다
크다**고 판단했다. 계획서 §4 에 그렇게 적었고 그대로 따랐다.

S15P21A503-468·588 에서는 인덱스가 실제로 쓰이는지가 **플래너의 판단**에 달려 있어 실측이
필요했다. 여기서는 판단할 주체가 없다 — `skip: 900000` 이 90만 행을 읽는 것은 선택이 아니라
동작이다.

---

## §7 남은 위험

- 🔴 **순서 자체는 테스트가 직접 재지 않는다.** §5 의 테스트가 보는 것은 **완성도와
  중복 없음**이다. 적용 순서가 맞다는 보장은 `orderBy` 를 안 건드렸다는 사실에서 나온다 —
  핸들러 적용 순서를 관찰하려면 부수효과를 세야 하는데, 그러면 테스트가 특정 핸들러의
  동작에 묶인다.
- **`total` 과 실제 순회 건수가 갈릴 수 있다.** `COUNT` 는 트랜잭션 밖에서 읽는다. replay 는
  단일 인스턴스 전용이라 실제로는 같지만, **보장은 아니다.** 주석에 적었다.
- **`(blockNumber, logIndex)` 가 유일하다는 전제**에 기대고 있다. 같은 체인에서 그 쌍이
  겹치면 줄이 빠진다. 지금은 `@@unique([chainId, txHash, logIndex])` 와 블록 구조가 그것을
  보장하지만, **여러 체인의 원장을 한 표에 섞으면 깨진다** — 그때는 커서에 `chainId` 를
  더해야 한다.
- **트랜잭션 타임아웃(5분)은 그대로 뒀다.** 루프가 빨라져 여유가 늘었지만, 근거 없이
  줄이지 않았다.
