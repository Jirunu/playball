# S15P21A503-456 결과 — getLogs 응답 상한에 범위 반분으로 대응

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-456](https://ssafy.atlassian.net/browse/S15P21A503-456) |
| 브랜치 | `feature/S15P21A503-456-getlogs-range-halving` (base `develop` = `5fbd985`) |
| 계획서 | [`docs/plan/backend/S15P21A503-456-getlogs-range-halving.md`](../../plan/backend/S15P21A503-456-getlogs-range-halving.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 해소 | `CHN-09` |

**한 줄 결과**
> 공개 RPC 가 조회 범위를 거절하면 인덱서가 **영원히 같은 자리에서 실패**했다. 이제 범위를 반으로 갈라 다시 묻고, 그래도 안 되면 **어디까지 좁혔는지 남기고** 포기한다.

---

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| **`eth_getLogs`** | 블록 범위를 주고 그 안의 이벤트 로그를 받아 오는 JSON-RPC 호출. 인덱서의 유일한 수집 수단이다. |
| **응답 상한** | 공개 RPC 가 거는 제한 — *"결과가 N건을 넘는다"* 또는 *"블록 범위가 너무 넓다"*. 노드마다 값도 문구도 다르다. |
| **반분(halving)** | 거절당한 범위를 절반으로 갈라 각각 다시 묻는 것. |
| **인덱서 커서** | 어디까지 읽었는지 기록한 값. **전진해야만** 다음 틱이 다른 범위를 본다. |

---

## 1. 무엇이 문제였나 — 거절이 영구 정지가 된다

`getEvents` 는 범위를 그대로 한 번 물어봤다.

```ts
const logs = await this.provider.getLogs({
  address: [...addresses],
  fromBlock: Number(fromBlock),
  toBlock: Number(toBlock),
});
```

거절되면 이렇게 흘렀다.

```text
getLogs(from, to) 거절
  └─ getEvents 가 던진다
       └─ tick() 이 던진다 (커서 갱신 트랜잭션까지 못 감)
            └─ safeTick 이 잡아 로그만 남긴다
                 └─ 다음 틱이 **같은 범위**를 다시 묻는다  ← 커서가 안 움직였으므로
                      └─ 영원히 같은 자리에서 실패
```

🔴 **커서가 전진하지 않는 것이 곧 재시도 범위가 그대로라는 뜻**이라 스스로 빠져나올 길이 없다. 재시도 로직이 없어서가 아니라 **재시도해도 같은 요청**이기 때문이다.

### 1-1. Amoy 로 가면 현실이 된다

로컬 hardhat 은 상한이 없어 드러나지 않았다. `INDEXER_BATCH_BLOCKS` 기본값이 **500** 이라 한 번에 500블록을 묻는데, 공개 RPC 는 흔히 그보다 좁게 자른다.

### 1-2. 457 이 보이게 했고, 이 티켓이 낫게 한다

오늘 넣은 헬스체크가 `consecutiveFailures` 를 올리고 `lag` 을 벌린다. **보이는 것과 낫는 것은 다르다.**

---

## 2. 구조

```text
be/src/clients/chain/adapters/
├── getlogs-range.ts          ← 신규: 상한 판정 + 반분 재귀 (순수 함수)
├── getlogs-range.spec.ts     ← 신규: 규칙 자체 (+23)
├── rpc-chain.adapter.ts      ← getLogs 호출부만 감쌌다
└── rpc-chain.adapter.spec.ts ← 배선 확인 (+1)
```

**순수 함수로 뺀 이유**: 어댑터 메서드 안에 재귀를 넣으면 검증할 때 `JsonRpcProvider` 를 통째로 흉내 내야 한다. 조회 한 번을 콜백으로 받으면 **재귀 규칙과 상한 판정만 따로** 볼 수 있고, 어댑터 스펙은 *"배선이 됐는가"* 만 보면 된다.

```text
getEvents
   └─ fetchLogsByHalving(fetch = provider.getLogs 한 번, from, to, 깊이 6)
         ├─ 성공        → 그대로 (평시에는 조회가 한 번뿐)
         ├─ 상한        → 왼쪽 → 오른쪽 순차 재귀
         └─ 그 밖 오류  → 즉시 던진다
```

---

## 3. 코드

### 3-1. 🔴 상한 판정을 좁히되, 네트워크 장애를 먼저 쳐낸다

기존 `classifyEthersError` 를 재사용하고 싶었지만 **하면 안 됐다.** 그쪽은 상한 거절을 `SERVER_ERROR → CHAIN_UNREACHABLE` 로 옮긴다. 그 분류로 반분을 걸면 **노드가 죽었을 때도 범위를 쪼갠다** — 응답도 못 하는 노드에 헛 호출을 퍼붓는 셈이다.

그래서 이 모듈은 그 함수를 쓰지 않고 자기 판정을 갖는다.

```ts
// ① 죽은 노드에는 다시 묻지 않는다
const NETWORK_FAILURE_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND',
  'EAI_AGAIN', 'EPIPE', 'ETIMEDOUT', 'NETWORK_ERROR', 'TIMEOUT',
]);

// ② JSON-RPC 코드
const LIMIT_RPC_CODES = new Set([-32005, -32602, -32600]);

// ③ 문구 — 짧게 유지한다
const LIMIT_MESSAGE_KEYWORDS = [
  'more than', 'block range', 'response size', 'limit exceeded', 'range too large',
];
```

**코드와 문구 중 하나라도 맞으면 상한으로 본다.** 넓게 잡는 근거는 **오판 대가의 비대칭**이다.

| 오판 | 결과 |
|---|---|
| 상한인데 못 알아봄 | **지금과 같다** — 영구 정지. 잃을 것이 없다 |
| 상한이 아닌데 상한으로 봄 | 헛 호출 몇 번 뒤 던진다. **깊이 상한이 그 대가를 묶는다** |

깊이 상한이 있는 한 관대한 쪽이 안전하다. 다만 그 관대함이 죽은 노드까지 덮으면 안 되므로 ①을 먼저 본다.

### 3-2. 왼쪽 → 오른쪽 **순차** 재귀

```ts
const left  = await fetchLogsByHalving(fetch, from, mid, maxDepth, depth + 1, logger);
const right = await fetchLogsByHalving(fetch, mid + 1n, to, maxDepth, depth + 1, logger);
return [...left, ...right];
```

`Promise.all` 이 아닌 이유 셋:

1. 결과가 블록 순서대로 쌓인다 (호출자가 정렬하더라도, 뒤집힌 배열을 돌려주는 것은 그 자체로 놀랍다)
2. **이미 거절한 노드에 동시 부하를 두 배로 주지 않는다**
3. 왼쪽이 깊이 초과로 던지면 오른쪽은 아예 부르지 않는다 — §4-3 이 이것을 수치로 보여 준다

### 3-3. 🔴 부분 성공을 돌려주지 않는다

오른쪽이 실패하면 왼쪽 결과까지 버리고 던진다. 절반만 돌려주면 호출자는 그것이 전부인 줄 알고 **커서를 전진시킨다** — 그 구간의 이벤트가 조용히 사라진다. 자금이 걸린 로그(`BetPlaced`·`Withdrawn`·`Claimed`)라 되돌릴 수 없다.

### 3-4. 포기할 때 근거를 남긴다

```
getLogs 반분을 더 진행할 수 없다 (깊이 6/6) — [1, 8] 8블록에서도 상한 거절.
INDEXER_BATCH_BLOCKS 를 낮추는 것을 검토하라.
```

적응형 배치(좁혀진 범위를 기억)를 넣지 않기로 한 대신, **운영이 손으로 조정할 근거**를 준다. 이 문구가 없으면 얼마로 낮춰야 할지 알 수 없다.

---

## 4. 검증 결과

### 4-1. 결함을 먼저 재현했다

```
● 🔴 상한 거절을 만나면 범위를 반분해 다시 묻는다 (S15P21A503-456)
    expect(received).resolves.toEqual()
    Received promise rejected instead of resolved
Tests: 1 failed, 39 passed
```

### 4-2. 변이 실측 3건

| # | 되돌린 것 | 결과 |
|---|---|---|
| A | `isRangeTooLargeError` 를 항상 `true` 로 | **8 failed / 63** — 네트워크 장애 6종 + 그 밖 오류 + *"나누지 않고 던진다"* |
| B | `[...left, ...right]` → `[...left]` | **2 failed / 63** — 결과 합침 계열만 |
| C | 깊이 상한 검사(`depth >= maxDepth`) 제거 | **1 failed / 63** — 폭주 상한 테스트만 |

셋 다 의도한 테스트만 죽였다. 원복 후 전체 통과 확인.

### 4-3. ⚠️ 테스트를 쓰면서 내 예상이 틀린 것을 발견했다

깊이 소진 테스트에서 호출 수가 **완전 이진 트리(15회)** 일 줄 알았는데 **4회**였다.

```
Expected length: 15
Received array:  [[1n,1000n], [1n,500n], [1n,250n], [1n,125n]]
```

순차 재귀라 **왼쪽 가지가 깊이를 소진해 던지는 순간 그 예외가 위로 전파되어 오른쪽 가지는 아예 불리지 않는다.** 전부 거절당하는 경우 호출은 가장 왼쪽 경로 `깊이 + 1` 번뿐이다.

즉 **최악 폭주는 이론값(`2^(깊이+1) − 1`)보다 훨씬 작다.** 완전 트리에 가까워지는 것은 *"일부는 통과하고 일부만 거절"* 인 경우인데, 그때의 호출은 헛 호출이 아니라 **실제로 필요한 조회**다.

테스트를 그 사실대로 고치고(상한 단정 + 실제 경로 단정) 이유를 JSDoc 에 남겼다.

### 4-4. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **58 passed** |
| `be` 단위 | **1091 passed** (57 suites) — +24 |
| `be` e2e·통합 | **753 passed** · 29 skipped · 6 todo — 변동 없음 |

신규 24건: 상한 판정 12 · 반분 규칙 11 · 어댑터 배선 1.

### 4-5. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | **0** — prettier 4건 + `no-unsafe-member-access` 1건을 고쳤다 |
| `pnpm typecheck` | **0** (shared · contracts · be · fe) |
| `pnpm depcruise` | **violations 0** (310 modules / 1,272 deps) |

---

## 5. 🔴 도중에 겪은 것 — `pnpm test` 가 환경 때문에 실패한다

전체 테스트를 돌리자 이렇게 끝났다.

```
ERR_PNPM_UNSUPPORTED_ENGINE  Unsupported environment (bad pnpm and/or Node.js version)
ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  be@0.0.1 test: `pnpm --filter @app/shared build && jest`
```

**현재 셸의 Node 가 v26.4.0 인데 루트 `package.json` 의 `engines` 는 `>=22 <23`** 이다. `be` 의 `test` 스크립트가 중첩 `pnpm` 을 부르는 지점에서 엔진 검사에 걸린다.

**내 변경과 무관함을 확인했다** — 작업물을 `git stash` 하고 깨끗한 트리에서 같은 명령을 돌려도 똑같이 실패한다.

우회해서 검증했다.

```powershell
pnpm --filter @app/shared exec jest      # 58
pnpm --filter be exec jest               # 1091
node prisma/db-sync.mts .env.test
pnpm exec jest --config test/jest-e2e.json   # 753
```

`@app/shared` 소스를 건드리지 않은 티켓이라 빌드 단계를 건너뛰어도 결과가 같다.

> ⚠️ **CI 도 `pnpm test` 를 쓴다.** CI 러너의 Node 가 22.x 면 문제가 없지만, 로컬에서 `pnpm test` 가 안 도는 상태는 그대로다. `.nvmrc` 가 22 를 가리키므로 **로컬 Node 를 22.x 로 되돌리는 것이 정답**이고, 이 티켓의 범위는 아니다. 오늘 오전까지는 같은 명령이 돌았으므로 그 사이 셸의 Node 가 바뀐 것으로 보인다.

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. 🟡 매 틱 처음부터 500 으로 묻는다

좁혀진 범위를 기억하지 않기로 했다(계획서 Q3). 상한이 낮은 노드에서는 **매 틱 거절 한 번을 헛되이 쓴다.** 대신 상태가 없어 노드를 바꿔도 틀릴 것이 없다.

반복이 실제로 부담이 되면 두 갈래가 있다 — `INDEXER_BATCH_BLOCKS` 를 낮추거나(설정, 지금 가능), 적응형 배치를 별도 티켓으로 만들거나.

### 6-2. 🟡 문구 목록은 시간이 지나면 낡는다

노드가 문구를 바꾸면 그 상한을 못 알아본다. 다만 **그때의 결과가 "지금과 같음"(정지)이라 새로 나빠지지는 않는다.** JSON-RPC 코드 쪽이 문구보다 안정적이라 둘을 함께 본다.

새 문구를 더할 때는 **실제로 그 문구를 준 노드를 확인하고** 더한다 — 목록이 길어질수록 상한이 아닌 오류를 삼킬 확률이 오른다.

### 6-3. 🔵 재시도는 넣지 않았다

상한은 기다린다고 풀리지 않는다. 일시적 오류 재시도·타임아웃은 **455** 의 영역이고, 한 함수에 섞으면 어느 쪽이 동작했는지 알 수 없게 된다.

### 6-4. 🔵 실제 공개 RPC 로 확인하지 못했다

목 스텁으로 반분 경로를 검증했다. **어떤 문구·코드가 실제로 오는지는 Amoy 에서 확인해야** 한다 — 369·371(Amoy 인수 검증)이 그 자리다. 그때 실제 오류를 보고 §6-2 의 목록을 조정하는 것이 맞다.

### 6-5. 남은 정지 요인

```
446 ✅ 인출 논스 중복 → P2002
457 ✅ 정지를 관측할 수단
456 ✅ getLogs 상한 거절            ← 여기
455    타임아웃 없음 (Medium) — 정지는 아니고 틱 5분 점유
```

**T0(인덱서 정지 계열) 넷 중 셋이 끝났다.** 남은 455 는 정지가 아니라 지연이다.
