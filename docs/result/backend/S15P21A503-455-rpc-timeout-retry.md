# S15P21A503-455 결과 — 체인 어댑터에 타임아웃과 재시도 상한 설정

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-455](https://ssafy.atlassian.net/browse/S15P21A503-455) |
| 브랜치 | `feature/S15P21A503-455-rpc-timeout-retry` (base `develop` = `0606d8c`) |
| 계획서 | [`docs/plan/backend/S15P21A503-455-rpc-timeout-retry.md`](../../plan/backend/S15P21A503-455-rpc-timeout-retry.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 해소 | `CHN-08` |

**한 줄 결과**
> 정체된 노드 하나가 워커 틱을 **5분** 붙잡을 수 있었다. 아무도 고른 적 없는 ethers 기본값이었고, 이제 **읽기 10초 · 쓰기 30초**를 우리가 정해서 건다.

---

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| **`FetchRequest`** | ethers 가 HTTP 요청에 쓰는 객체. **타임아웃·재시도 설정이 여기 있다.** |
| **`timeout`** | 한 RPC 호출이 **재시도까지 포함해** 기다릴 최대 시간. 각 시도가 아니라 전체 마감이다. |
| **`maxAttempts`** | 최대 시도 횟수. ethers 는 `429` 응답에만 재시도한다. |
| **읽기 / 쓰기** | 조회(`eth_getLogs`·`eth_call`) vs 전송(`eth_sendRawTransaction`). **실패의 뜻이 다르다.** |

---

## 1. 무엇이 문제였나

### 1-1. 아무도 고른 적 없는 값이 정책이었다

설치본(`ethers@6.17.0`)에서 직접 확인했다.

```js
// utils/fetch.js
const MAX_ATTEMPTS = 12;
this.#timeout = 300000;   // 5분
```

네 군데 모두 `new JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true })` 로 만들고 **URL 을 문자열로 넘겼다.** 타임아웃은 `JsonRpcApiProviderOptions` 가 아니라 `FetchRequest` 에 있어서, 문자열로 넘기는 동안에는 **손댈 방법 자체가 없었다.**

인덱서 폴링 주기가 3초인데 한 호출이 5분을 붙잡을 수 있었다.

### 1-2. `timeout` 이 재시도 전체의 마감시각이다

이 성질이 완료 기준을 성립시킨다.

```js
send() {
  return this.#send(0, getTime() + this.timeout, …);   // ← 여기서 한 번 계산
}
async #send(attempt, expires, …) {
  if (attempt >= this.#throttle.maxAttempts) { … }
  assert(getTime() <= expires, "timeout", "TIMEOUT", …);
}
```

`expires` 를 진입 시 한 번 계산하고 모든 재시도가 그 마감을 공유한다. **그래서 값 하나가 "한 호출이 최대 얼마"를 정한다.**

### 1-3. 네 곳이 값을 따로 들면 안 된다

| # | 위치 | 성격 |
|---|---|---|
| 1 | `adapters/rpc-chain.adapter.ts` | 읽기 — 로그·논스·잔액 조회 |
| 2 | `finality.module.ts` | 읽기 — 확정 판정 |
| 3 | `adapters/rpc-admin-tx.adapter.ts` | 쓰기 — 민팅·정산 |
| 4 | `adapters/rpc-relayer-tx.adapter.ts` | 쓰기 — 베팅 배치·인출·수령 |

`ethers-error.ts` 가 같은 교훈을 이미 적어 두었다 — 분류가 두 어댑터에 문자 단위로 복제돼 있어 한쪽만 고쳐도 아무도 몰랐고, 감사가 근본 원인 A 로 묶은 🔴 8건이 거기서 나왔다.

---

## 2. 구조

```text
be/src/clients/chain/
├── adapters/
│   ├── rpc-connection.ts        ← 신규: 값과 팩토리를 여기 하나에 둔다
│   ├── rpc-connection.spec.ts   ← 신규: 실측 포함 (+6)
│   ├── rpc-chain.adapter.ts     ← 읽기
│   ├── rpc-admin-tx.adapter.ts  ← 쓰기
│   └── rpc-relayer-tx.adapter.ts← 쓰기
├── chain.module.ts              ← 읽기 값 주입
├── finality.module.ts           ← 읽기 값 주입 (provider 를 직접 만드는 유일한 모듈)
├── admin-tx.module.ts           ← 쓰기 값 주입
└── relayer-tx.module.ts         ← 쓰기 값 주입

be/src/common/config/env.schema.ts  ← 키 4종
be/.env.example                     ← 그 키의 설명
```

### 2-1. 읽기와 쓰기를 나눈 것이 이 티켓의 핵심 판단이다

```text
읽기  timeout 10초 · maxAttempts 3   ← 실패해도 다음 틱이 다시 읽는다
쓰기  timeout 30초 · maxAttempts 1   ← 실패의 뜻이 다르다
```

---

## 3. 코드

### 3-1. 🔴 쓰기 타임아웃을 짧게 잡으면 안 되는 이유

짧은 타임아웃은 **읽기에서는 순수한 이득**이다. 조회가 실패해도 커서가 안 움직이니 다음 틱이 다시 읽는다.

**쓰기는 다르다.** 전송 중 타임아웃은 *"실패"* 가 아니라 **"갔는지 모른다"** 다. `classifyEthersError` 가 그것을 `CHAIN_UNREACHABLE` 로 옮기는데, 그 값은 `RESTORE_ON`·`FAIL_LEDGER_ON` 어디에도 없어서 원장 줄이 **미결로 남아 복구 루틴을 기다린다.**

즉 **쓰기 타임아웃을 짧게 잡으면 "느린 성공"을 "모르는 상태"로 바꾼다.** 안전하긴 하지만 개선이 아니다 — 사람 손이 필요한 줄만 늘어난다.

### 3-2. 🔴 쓰기는 재시도하지 않는다 (`maxAttempts: 1`)

ethers 의 재시도는 스로틀(429) 응답에 걸린다. 노드가 `eth_sendRawTransaction` 을 **받고 나서** 429 를 주면, 재시도는 같은 서명본을 다시 보낸다.

이 저장소는 그 지점에서 여러 번 데었다 — 359 의 `mintRawTx` 주석이 *"새 nonce 로 다시 서명하면 이중 민팅"* 을 적고 있고, **479(NonceManager 논스 겹침)는 아직 열려 있다.**

**재전송은 원장을 보고 판단하는 복구 루틴의 일**이지 HTTP 계층이 몰래 할 일이 아니다. 이 저장소가 재전송을 이미 그렇게 설계해 두었다(`mintRawTx` 재브로드캐스트).

### 3-3. 어댑터 인자는 선택이다

```ts
connection: RpcConnectionOptions = DEFAULT_READ_RPC_OPTIONS,
```

기존 스펙이 `new RpcChainAdapter(url, chainId)` 로 부른다. 필수로 두면 **설정 하나를 붙이려고 도메인 스펙 여럿을 고쳐야** 한다. 457 의 `@Optional()` 과 같은 판단이다.

### 3-4. `finality.module.ts` 만 모양이 다르다

`RpcFinalityAdapter` 는 이미 완성된 provider 를 주입받는다(그쪽 스펙이 가짜 provider 를 넣기 위해 그렇게 설계돼 있다). 그래서 **어댑터를 건드리지 않고 모듈의 provider 생성만** 바꿨다.

---

## 4. 검증 결과

### 4-1. 결함을 먼저 드러냈다

스펙을 먼저 쓰고 모듈이 없어 실패하는 것을 확인한 뒤 구현했다.

```
● Test suite failed to run
  Cannot find module './rpc-connection'
```

### 4-2. 🔴 완료 기준 — 응답 없는 노드에 실측

목으로는 *"값이 실렸다"* 까지만 보인다. **응답을 주지 않는 소켓**을 띄워 실제로 그 시간에 끊기는지 쟀다.

```ts
server = net.createServer((socket) => { sockets.push(socket); });  // 응답을 주지 않는다
…
const provider = new JsonRpcProvider(
  createRpcConnection(url, { timeoutMs: 150, maxAttempts: 1 }), 31337, …);

await expect(provider.getBlockNumber()).rejects.toMatchObject({ code: 'TIMEOUT' });
expect(elapsed).toBeGreaterThanOrEqual(140);
expect(elapsed).toBeLessThan(3_000);   // 5분이 아니다
```

### 4-3. 🔴 재시도 상한은 **행동으로** 확인해야 했다

`FetchRequest` 는 throttle 설정을 읽는 게터를 주지 않는다. *"값을 넣었다"* 를 단정할 수 없다.

처음에는 상수만 단정했는데, **그러면 `setThrottleParams` 를 지워도 아무 테스트가 안 죽는다**는 것을 변이 B 를 준비하며 발견했다. ethers 는 `429` 에만 재시도하므로(`fetch.js` 의 `else if (response.statusCode === 429)`), **429 만 주는 서버에 물려 요청 수를 세는** 테스트로 바꿨다.

| 설정 | 실제 요청 수 |
|---|---|
| `maxAttempts: 1` | **1** |
| `maxAttempts: 3` | **3** |
| 설정 없음(변이 B) | **8** |

### 4-4. 변이 실측 3건

| # | 되돌린 것 | 결과 |
|---|---|---|
| A | `request.timeout = …` 제거 | **4 failed / 45** — 타임아웃 단정 + 실측 + 어댑터 배선 |
| B | `setThrottleParams` 제거 | **2 failed / 6** — 재시도 실측 둘만 (3회가 8회가 됨) |
| C | 쓰기 기본값을 읽기와 같게 | **1 failed / 6** — 읽기/쓰기 분리 단정만 |

셋 다 의도한 테스트만 죽였다. 원복 후 전체 통과 확인.

### 4-5. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **58 passed** |
| `be` 단위 | **1125 passed** (59 suites) — +34 |
| `be` e2e·통합 | **755 passed** · 29 skipped · 6 todo — +2 |

### 4-6. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | **0** — prettier 1건을 `eslint --fix` 로 정리 |
| `pnpm typecheck` | **0** (shared · contracts · be · fe) |
| `pnpm depcruise` | **violations 0** (321 modules / 1,321 deps) |

---

## 5. 도중에 겪은 것

### 5-1. 🔴 테스트가 통과하는데 프로세스가 안 끝났다

무응답 서버 테스트를 처음 돌렸을 때 **4건 다 통과했는데 jest 가 종료하지 않아** 300초 타임아웃에 걸렸다.

원인은 `server.close()` 다 — 이 서버는 응답을 주지 않으므로 연결이 끝나지 않고, `close()` 는 **기존 연결이 끝나기를 기다리기만 한다.** 열린 소켓을 배열에 모아 두었다가 `afterAll` 에서 `destroy()` 하도록 고쳤다.

> 테스트가 *"통과했는데 안 끝나는"* 것은 CI 에서 타임아웃 실패로 보인다. 실제 서버를 띄우는 테스트를 쓸 때는 **핸들을 직접 닫는 것까지가 테스트**다.

### 5-2. 계획서에 없던 파일을 하나 더 고쳤다

`be/.env.example` 이다. 계획서 §3-4 파일 목록에 없었는데, 이 저장소는 `CHAIN_*` 키를 그 파일에 설명과 함께 적어 두는 관례가 있고 **420(env example alignment)이 그 드리프트를 고치려고 만들어진 티켓**이다. 새 키 넷을 넣지 않으면 같은 드리프트를 새로 만드는 셈이라 함께 채웠다.

### 5-3. `pnpm test` 는 여전히 환경 때문에 안 돈다

456 에서 확인한 그대로다 — 로컬 Node 가 **v26.4.0** 인데 `engines` 가 `>=22 <23` 이라 `be` 의 test 스크립트가 중첩 `pnpm` 을 부르는 지점에서 `ERR_PNPM_UNSUPPORTED_ENGINE` 으로 끊긴다. **내 변경과 무관하고 깨끗한 트리에서도 재현된다.**

세 스위트를 개별 실행해 검증했다.

```powershell
pnpm --filter @app/shared exec jest            # 58
pnpm --filter be exec jest                     # 1125
node prisma/db-sync.mts .env.test
pnpm exec jest --config test/jest-e2e.json     # 755
```

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. 🔴 틱 전체 예산은 여전히 없다

이 티켓이 묶은 것은 **한 RPC 호출**이다. 한 틱이 RPC 를 순차로 여러 번 부르면 그만큼 곱해진다.

| 경로 | 최대 순차 호출 | 최악 |
|---|---|---|
| `recoverStrandedBets` 의 `isNonceUsed` | 20 | 20 × 10초 = **200초** |
| `recoverStrandedWithdrawals` | 20 | 같음 |
| `getEvents` 반분(456) | 7 | 상한 거절에만 나뉘고 타임아웃은 안 나뉜다 — 곱해지지 않는다 |

**그래도 5분을 10초로 줄인 것이 훨씬 큰 개선**이라 여기까지 했다. 틱 예산을 넣으려면 호출자 여러 곳에 `AbortSignal` 을 심어야 하고 SP 2 를 크게 넘는다. 필요해지면 별도 티켓이 맞다.

> 457 이 넣은 `consecutiveFailures` 와 `lastTickAt` 이 이 상황을 **보이게** 한다.

### 6-2. 🟡 값은 실측 없이 고른 것이다

10초·30초·3회·1회는 *"폴링 주기 3초의 몇 배 안쪽"* 같은 추론으로 정했다. **Amoy 실측 데이터가 없다.** 그래서 전부 환경변수로 뺐다 — 369·371(Amoy 인수 검증)에서 실제 응답 시간을 보고 조정하는 것이 맞다.

### 6-3. 🔵 `cacheTimeout: -1` 은 그대로 뒀다

릴레이어 어댑터에만 있는 설정이다. 응답 캐시 금지라 이 티켓의 축(인내심)과 다르다.

### 6-4. 🔵 `MockChainAdapter` 는 손대지 않았다

HTTP 를 타지 않아 해당이 없다. 로컬·테스트는 이 설정의 영향을 받지 않는다.

### 6-5. T0 가 닫혔다

```
446 ✅ 인출 논스 중복 → P2002 → 커서 영구 정지
457 ✅ 정지를 관측할 수단
456 ✅ getLogs 상한 거절 → 영원히 재시도
455 ✅ 타임아웃 없음 → 틱 5분 점유          ← 여기
```

**인덱서 정지 계열 네 건이 모두 끝났다.**
