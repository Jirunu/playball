# [S15P21A503-258] 인덱서 불변식 테스트 — 계획

| | |
|---|---|
| **티켓** | [S15P21A503-258](https://ssafy.atlassian.net/browse/S15P21A503-258) — `[BE] 인덱서 불변식 테스트 추가 (배치 상한·재진입·트랜잭션 원자성)` |
| **브랜치** | `chore/S15P21A503-258-indexer-invariant-tests` |
| **상위 에픽** | `S15P21A503-2` `[DEV] 개발 관련 기본 세팅 준비` |
| **담당** | 이예준 · SP 3 · Medium · `BE` |
| **관련** | `S15P21A503-257` (설정 검증 테스트, 완료) |

**완료 기준**

1. 커서가 `safeHead` 를 넘지 않고 배치 상한이 실제로 걸리는 것을 **정확한 값**으로 단정한다
2. `tick` 이 겹칠 때 두 번째 호출이 아무것도 하지 않는 것을 단정한다
3. 핸들러가 던지면 원장 적재와 커서 전진이 함께 롤백되는 것을 단정하고, `it.todo` 를 지운다
4. 세 장치를 하나씩 지워 보고 테스트가 깨지는 것을 확인한다

---

## 1. 왜 이 작업이 필요한가

`indexer.integration-spec.ts` 가 8건으로 원장·커서·멱등을 본다. 그런데
`indexer.service.ts` 의 **안전 장치 셋이 검사되지 않는다.**

착수 시점에 다시 재봤다(변형이 실제로 적용됐는지 출력으로 확인했다).

| 심은 결함 | 통합 122건 |
|---|---|
| 배치 상한 `bigintMin` → `bigintMax` | **0건 실패** |
| 재진입 가드 `if (this.running) return` 삭제 | **0건 실패** |

셋째는 `it.todo` 로 남아 있다.

## 2. 현재 상태 — 왜 안 잡히나

### 2-1. 배치 상한

```ts
to: cursor >= safeHead ? null : bigintMin(cursor + BigInt(this.batchBlocks), safeHead),
```

`INDEXER_BATCH_BLOCKS` 기본값이 **500** 인데 테스트는 블록을 최대 10칸만 전진시킨다.
그래서 `cursor + 500` 이 항상 `safeHead` 보다 크고 **상한이 한 번도 걸리지 않는다.**

`min` → `max` 로 바뀌면 `to = cursor + 500` 이 되어 **커서가 `safeHead` 를 넘어간다.**
리오그 롤백 로직을 만들지 않는 대가로 확정 대기(`CHAIN_CONFIRMATIONS`)를 둔 설계가
무력화된다.

기존 커서 단정이 **정확한 값을 보지 않는다.**

```ts
expect(cursor?.lastProcessedBlock).toBeGreaterThan(0n);   // 18이든 16이든 통과
```

`확정 블록 수만큼 뒤에서 따라간다` 테스트도 `safeHead <= 0` 일 때 아무것도 안 하는 것만
보고, **커서가 `safeHead` 를 넘지 않는지는 보지 않는다.**

### 2-2. 재진입 가드

```ts
if (this.running) return;
this.running = true;
```

순차 테스트만 있어서 겹치는 `tick` 을 만들지 않는다. 주석이 위험을 적어 두었다 —
*"느린 RPC 에서 tick 이 겹치면 커서가 경합한다"*.

### 2-3. 트랜잭션 원자성 — 제가 "못 쓴다" 고 한 것이 틀렸다

`-178` 결과 문서와 이후 응답에서 *"핸들러가 설계상 던지지 않아 롤백 지점을 만들 방법이
없다"* 고 여러 번 적었다. **운영 핸들러만 생각한 것이었다.**

```ts
export const HANDLERS: Record<string, ProjectionHandler | undefined> = { ... }
```

`const` 는 바인딩만 묶고 **객체 내용은 변경 가능**하다. 그리고 `tick()` 은 `try/finally`
뿐 `catch` 가 없어 예외가 밖으로 나간다 — 스케줄러 스펙의 *"한 틱이 실패해도 폴러가 죽지
않는다"* 가 그 증거다.

## 3. 무엇을 할 것인가

```
be/test/indexer-invariants.integration-spec.ts  신규  배치 상한 · 재진입
be/test/indexer.integration-spec.ts             수정  it.todo → 원자성 테스트
```

**운영 코드는 건드리지 않는다.**

### 3-1. 파일을 왜 나누나

배치 상한 테스트는 **`INDEXER_BATCH_BLOCKS` 를 작게 바꿔야** 상한이 걸린다. 기본값 500 을
그대로 두고 500블록을 전진시킬 수도 있지만, 값을 낮추는 쪽이 의도가 드러난다.

기존 파일의 `beforeEach` 는 `process.env`(`.env.test`)를 그대로 검증한다.

```ts
validate: (c) => envSchema.parse(c),
```

여기에 오버라이드 경로를 끼우면 그 파일의 셋업이 두 갈래가 된다. **새 파일에서 오버라이드
버전을 쓰고, 기존 파일은 `it.todo` 한 줄만 교체한다** — 원자성 테스트는 그 todo 가 있던
자리가 맞다.

새 파일의 셋업은 이렇게 한다.

```ts
validate: (c) => envSchema.parse({ ...c, INDEXER_BATCH_BLOCKS: '3', ...overrides }),
```

### 3-2. 배치 상한 — 정확한 값을 본다

`INDEXER_BATCH_BLOCKS=3`, `CHAIN_CONFIRMATIONS` 기본 5 로 두고 블록을 충분히 전진시킨다.

```
latest = 21  →  safeHead = 16
tick 1 → cursor = min(0 + 3, 16) = 3
tick 2 → cursor = 6
...
tick 6 → cursor = min(15 + 3, 16) = 16     ← 상한이 아니라 safeHead 가 걸리는 지점
tick 7 → cursor >= safeHead 라 to = null   ← 그대로
```

단정할 것 셋이다.

- 한 틱에 **정확히 `batchBlocks` 만큼** 전진한다
- 마지막에 **`safeHead` 에서 멈춘다** — 넘지 않는다
- 더 틱해도 움직이지 않는다

`max` 로 바뀌면 첫 틱에서 `cursor = 3`(같음)이지만 마지막에 `18 > 16` 이 되어 두 번째·세
번째 단정이 깨진다.

### 3-3. 재진입 — 두 번째 호출이 아무것도 하지 않는다

`tick()` 을 `await` 하지 않고 두 개를 동시에 띄운다.

```ts
const first = indexer.tick();
const second = indexer.tick();   // running=true 라 즉시 return
await Promise.all([first, second]);
```

**커서가 한 번만 전진했는지**를 본다. 가드가 없으면 두 틱이 같은 구간을 겹쳐 읽고 커서를
두 번 쓴다.

> 이 테스트가 무엇을 증명하고 못 하는지는 결과 문서에 적는다. 겹친 `tick` 이 **실제로
> 경합했는지**까지는 못 본다 — 두 번째가 즉시 반환하는 것만 확인한다.

### 3-4. 원자성 — 던지는 핸들러를 끼운다

```ts
HANDLERS['BoomEvent'] = () => Promise.reject(new Error('boom'));
try {
  emit(MARKET, 'BoomEvent', '0xtx-boom');
  await expect(advanceAndTick()).rejects.toThrow('boom');
  expect(await prisma.chainEvent.count()).toBe(0);      // 원장도 롤백됐다
  expect(await prisma.indexerCursor.count()).toBe(0);   // 커서도 안 움직였다
} finally {
  delete HANDLERS['BoomEvent'];
}
```

`finally` 로 반드시 되돌린다 — **레지스트리는 모듈 전역이라 남기면 다른 스펙을 오염시킨다.**

`it.todo` 를 지우고 이것으로 바꾼다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 새 테스트가 통과하는가 | `pnpm --filter be test:e2e` |
| 2. **세 장치를 지우면 깨지는가** | 하나씩 망가뜨리고 실패 건수를 센다 |
| 3. 변형이 실제로 적용됐는가 | 치환 전후 개수를 출력해 확인한다 — `-257` 에서 이 단계를 빠뜨려 잘못 측정했다 |
| 4. `HANDLERS` 오염이 없는가 | 전체 스위트를 두 번 돌려 같은 결과인지 본다 |
| 5. 기존 테스트를 깨지 않았는가 | 유닛 264 + 통합 122 |

## 5. 하지 않을 것

- **`indexer.service.ts` 를 고치지 않는다.** 검증을 추가하는 티켓이다
- **`bigintMin` 을 `export` 하지 않는다.** 순수 함수를 따로 유닛 테스트하면 "서비스가
  그것을 쓰는가" 는 여전히 안 잡힌다. 커서 값으로 본다
- **`indexer.integration-spec.ts` 의 셋업을 두 갈래로 만들지 않는다** (§3-1)
- **`replay` 쪽 원자성은 다루지 않는다.** `replay.run()` 도 전체를 한 트랜잭션으로 감싸지만
  그것은 `-178`·`-175` 통합 스펙이 이미 재구축 결과로 본다
- **B급 항목(`ResponseInterceptor` · DTO 검증)을 넣지 않는다**

## 6. 열린 질문

없다. 세 항목의 테스트 형태가 티켓 본문과 위 §3 에서 정해졌다.
