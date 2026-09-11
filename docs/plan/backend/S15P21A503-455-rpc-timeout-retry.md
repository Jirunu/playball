# S15P21A503-455 계획 — 체인 어댑터에 타임아웃과 재시도 상한 설정

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-455](https://ssafy.atlassian.net/browse/S15P21A503-455) |
| 제목 | [BE] 체인 어댑터에 타임아웃과 재시도 상한 설정 |
| 브랜치 | `feature/S15P21A503-455-rpc-timeout-retry` (base `develop` = `0606d8c`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 2 · Medium |
| 해소 | `CHN-08` |

**완료 기준 (티켓 원문)**
> 프로바이더에 timeout 과 재시도 상한이 명시적으로 설정된다(어댑터 4곳). 응답하지 않는 노드를 물렸을 때 틱이 설정한 시간 안에 빠져나오는지 확인한다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. ethers 기본값이 사실상의 정책이 돼 있다

설치본(`ethers@6.17.0`)에서 직접 확인한 값이다.

```js
// utils/fetch.js
const MAX_ATTEMPTS = 12;
this.#timeout = 300000;                    // 5분
this.#throttle = { maxAttempts: MAX_ATTEMPTS };
```

**아무도 이 값을 고른 적이 없다.** 네 군데 모두 `new JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true })` 로 만들고 URL 문자열만 넘긴다 — 타임아웃은 `JsonRpcApiProviderOptions` 가 아니라 `FetchRequest` 에 있어서, 문자열로 넘기면 손댈 방법이 없다.

정체된 노드 하나가 워커 틱을 **최대 5분** 붙잡는다. 인덱서 폴링 주기가 3초인데.

### 1-2. 타임아웃은 재시도 전체의 마감시각이다 — 이게 중요하다

```js
send() {
  return this.#send(0, getTime() + this.timeout, 0, …);   // ← 여기서 한 번 계산
}
async #send(attempt, expires, …) {
  if (attempt >= this.#throttle.maxAttempts) { … }
  assert(getTime() <= expires, "timeout", "TIMEOUT", …);
}
```

`expires` 를 `send()` 진입 시 한 번 계산하고 모든 재시도가 그 마감을 공유한다. **즉 `timeout` 하나가 "한 RPC 호출이 재시도까지 포함해 최대 얼마"를 정한다.** 완료 기준의 *"설정한 시간 안에 빠져나오는지"* 가 이 성질로 성립한다.

### 1-3. 네 곳이 같은 값을 따로 갖게 하면 안 된다

| # | 위치 | 성격 |
|---|---|---|
| 1 | `adapters/rpc-chain.adapter.ts:95` | **읽기** — 인덱서 로그 조회·논스 조회·잔액 조회 |
| 2 | `finality.module.ts:40` | **읽기** — 확정 판정 |
| 3 | `adapters/rpc-admin-tx.adapter.ts:158` | **쓰기** — 민팅·정산 |
| 4 | `adapters/rpc-relayer-tx.adapter.ts:100` | **쓰기** — 베팅 배치·인출·수령 |

`ethers-error.ts` 가 이미 같은 교훈을 적어 두었다 — 분류가 두 어댑터에 **문자 단위로 복제**돼 있어 한쪽만 고쳐도 아무도 몰랐고, 감사가 근본 원인 A 로 묶은 🔴 8건이 거기서 나왔다. 같은 실수를 반복하지 않는다.

## 2. 현재 상태

**있는 것**

| 자산 | 위치 | 쓰임 |
|---|---|---|
| `FetchRequest.timeout` · `setThrottleParams` · `retryFunc` | ethers 6.17.0 | 이것으로 설정한다 |
| `JsonRpcProvider(url?: string \| FetchRequest, …)` | 같은 곳 | **`FetchRequest` 를 받는다** — 문자열 대신 넘기면 된다 |
| 네 곳 모두 `useFactory` + `ConfigService` | 각 모듈 | 설정값을 주입할 자리가 이미 있다 |
| `CHAIN_*` 환경변수 관례 | `env.schema.ts` | 새 키를 그 규칙으로 더한다 |
| 단일 구현 분리 선례 | `adapters/ethers-error.ts` | 같은 방식으로 뺀다 |

**없는 것**

- 타임아웃·재시도 상한 설정
- 그 값을 한 군데에 두는 자리

## 3. 무엇을 할 것인가

### 3-1. `be/src/clients/chain/adapters/rpc-connection.ts` — 신규

`FetchRequest` 를 만들어 타임아웃과 재시도 상한을 설정하는 단일 팩토리 함수와 기본 상수를 정의한다.

```ts
import { FetchRequest } from 'ethers';

/** 읽기·쓰기의 성격이 달라 값을 나눈다. §6 Q1 */
export interface RpcConnectionOptions {
  timeoutMs: number;
  maxAttempts: number;
}

/** 읽기 기본값: 타임아웃 10초, 재시도 3회 */
export const DEFAULT_READ_RPC_OPTIONS: Readonly<RpcConnectionOptions> = {
  timeoutMs: 10_000,
  maxAttempts: 3,
};

/** 쓰기 기본값: 타임아웃 30초, 재시도 없음(1회 시도 후 즉시 실패) */
export const DEFAULT_WRITE_RPC_OPTIONS: Readonly<RpcConnectionOptions> = {
  timeoutMs: 30_000,
  maxAttempts: 1,
};

/**
 * 주어진 RPC URL과 타임아웃/재시도 옵션을 적용한 FetchRequest 객체를 생성합니다.
 *
 * @param rpcUrl 노드 RPC 엔드포인트 URL
 * @param options 타임아웃(ms) 및 최대 시도 횟수
 * @returns 설정이 적용된 ethers FetchRequest
 */
export function createRpcConnection(
  rpcUrl: string,
  options: RpcConnectionOptions,
): FetchRequest {
  const req = new FetchRequest(rpcUrl);
  req.timeout = options.timeoutMs;
  req.setThrottleParams({ maxAttempts: options.maxAttempts });
  return req;
}
```

### 3-2. `env.schema.ts` — 설정 키 넷 추가

`be/src/common/config/env.schema.ts` 에 4개 키를 Zod 스키마로 선언한다.

```ts
    /** RPC 읽기 타임아웃 (ms, 기본 10초) */
    CHAIN_RPC_TIMEOUT_MS: z.coerce.number().int().min(100).default(10_000),
    /** RPC 읽기 최대 재시도 횟수 (기본 3회) */
    CHAIN_RPC_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(3),
    /** RPC 쓰기 타임아웃 (ms, 기본 30초) */
    CHAIN_RPC_SEND_TIMEOUT_MS: z.coerce.number().int().min(100).default(30_000),
    /** RPC 쓰기 최대 시도 횟수 (기본 1회 = 재시도 없음) */
    CHAIN_RPC_SEND_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(1),
```

| 키 | 기본값 | 왜 |
|---|---|---|
| `CHAIN_RPC_TIMEOUT_MS` | `10000` | 읽기. 폴링 주기 3초의 몇 배 안쪽 |
| `CHAIN_RPC_MAX_ATTEMPTS` | `3` | 읽기. ethers 기본 12는 과하다 |
| `CHAIN_RPC_SEND_TIMEOUT_MS` | `30000` | 쓰기. 느린 성공을 성급히 실패로 만들지 않도록 여유 확보 (§6 Q1) |
| `CHAIN_RPC_SEND_MAX_ATTEMPTS` | `1` | 쓰기 = **재시도 없음**. 중복 브로드캐스트/논스 꼬임 방지 (§6 Q2) |

### 3-3. 네 곳 배선 및 어댑터 생성자 변경

기존 테스트(`rpc-chain.adapter.spec.ts` 등)와의 **하위 호환성**을 위해, 어댑터 생성자의 `connectionOptions` 는 선택 인자로 두고 기본 상수를 대입한다.

#### ① `rpc-chain.adapter.ts` (읽기)
```ts
// be/src/clients/chain/adapters/rpc-chain.adapter.ts
export class RpcChainAdapter implements ChainPort {
  constructor(
    rpcUrl: string,
    private readonly chainId: number,
    connectionOptions: RpcConnectionOptions = DEFAULT_READ_RPC_OPTIONS,
  ) {
    this.provider = new JsonRpcProvider(
      createRpcConnection(rpcUrl, connectionOptions),
      chainId,
      { staticNetwork: true },
    );
    this.warnAboutMissingFragments();
  }
}
```

- 배선(`chain.module.ts`):
```ts
return new RpcChainAdapter(
  rpcUrl,
  config.get('CHAIN_ID', { infer: true }),
  {
    timeoutMs: config.get('CHAIN_RPC_TIMEOUT_MS', { infer: true }),
    maxAttempts: config.get('CHAIN_RPC_MAX_ATTEMPTS', { infer: true }),
  },
);
```

#### ② `finality.module.ts` (읽기)
`RpcFinalityAdapter` 는 이미 완성된 `JsonRpcProvider` 를 주입받으므로 어댑터 코드는 건드리지 않고 모듈 배선만 변경한다.
```ts
// be/src/clients/chain/finality.module.ts
const connection = createRpcConnection(rpcUrl, {
  timeoutMs: config.get('CHAIN_RPC_TIMEOUT_MS', { infer: true }),
  maxAttempts: config.get('CHAIN_RPC_MAX_ATTEMPTS', { infer: true }),
});

return new RpcFinalityAdapter(
  new JsonRpcProvider(connection, chainId, { staticNetwork: true }),
  chainId,
  config.get('CHAIN_CONFIRMATIONS', { infer: true }),
  config.get('REORG_WATCH_BLOCKS', { infer: true }),
);
```

#### ③ `rpc-admin-tx.adapter.ts` (쓰기)
```ts
// be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts
export class RpcAdminTxAdapter implements AdminTxPort {
  constructor(
    rpcUrl: string,
    marketAddress: string,
    pointTokenAddress: string,
    privateKey: string,
    private readonly chainId: number,
    connectionOptions: RpcConnectionOptions = DEFAULT_WRITE_RPC_OPTIONS,
  ) {
    const provider = new JsonRpcProvider(
      createRpcConnection(rpcUrl, connectionOptions),
      chainId,
      { staticNetwork: true },
    );
    this.provider = provider;
    // ...
  }
}
```

- 배선(`admin-tx.module.ts`):
```ts
const adapter = new RpcAdminTxAdapter(
  rpcUrl,
  marketAddress,
  pointTokenAddress,
  privateKey,
  chainId,
  {
    timeoutMs: config.get('CHAIN_RPC_SEND_TIMEOUT_MS', { infer: true }),
    maxAttempts: config.get('CHAIN_RPC_SEND_MAX_ATTEMPTS', { infer: true }),
  },
);
```

#### ④ `rpc-relayer-tx.adapter.ts` (쓰기)
```ts
// be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts
export class RpcRelayerTxAdapter implements RelayerTxPort {
  constructor(
    rpcUrl: string,
    marketAddress: string,
    privateKey: string,
    readonly chainId: number = 31337,
    connectionOptions: RpcConnectionOptions = DEFAULT_WRITE_RPC_OPTIONS,
  ) {
    this.provider = new JsonRpcProvider(
      createRpcConnection(rpcUrl, connectionOptions),
      chainId,
      {
        staticNetwork: true,
        cacheTimeout: -1,
      },
    );
    // ...
  }
}
```

- 배선(`relayer-tx.module.ts`):
```ts
const adapter = new RpcRelayerTxAdapter(
  rpcUrl,
  marketAddress,
  privateKey,
  chainId,
  {
    timeoutMs: config.get('CHAIN_RPC_SEND_TIMEOUT_MS', { infer: true }),
    maxAttempts: config.get('CHAIN_RPC_SEND_MAX_ATTEMPTS', { infer: true }),
  },
);
```

### 3-4. 변경 대상 파일 목록

| 구분 | 파일 경로 | 역할 |
|---|---|---|
| `NEW` | `be/src/clients/chain/adapters/rpc-connection.ts` | `createRpcConnection` 팩토리 함수 및 기본 옵션 상수 정의 |
| `NEW` | `be/src/clients/chain/adapters/rpc-connection.spec.ts` | 팩토리 단위 테스트 및 무응답 스텁 서버 기반 타임아웃 검증 |
| `MODIFY` | `be/src/common/config/env.schema.ts` | RPC 타임아웃/재시도 관련 환경변수 4종 Zod 스키마 추가 |
| `MODIFY` | `be/src/clients/chain/adapters/rpc-chain.adapter.ts` | 생성자에 `RpcConnectionOptions` 옵셔널 파라미터 및 팩토리 연동 |
| `MODIFY` | `be/src/clients/chain/chain.module.ts` | ConfigService에서 읽기 설정 주입 |
| `MODIFY` | `be/src/clients/chain/finality.module.ts` | JsonRpcProvider 생성 시 팩토리 연결 적용 |
| `MODIFY` | `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts` | 생성자에 `RpcConnectionOptions` 옵셔널 파라미터 및 팩토리 연동 |
| `MODIFY` | `be/src/clients/chain/admin-tx.module.ts` | ConfigService에서 쓰기 설정 주입 |
| `MODIFY` | `be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts` | 생성자에 `RpcConnectionOptions` 옵셔널 파라미터 및 팩토리 연동 |
| `MODIFY` | `be/src/clients/chain/relayer-tx.module.ts` | ConfigService에서 쓰기 설정 주입 |
| `MODIFY` | `be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts` | 생성된 Provider의 타임아웃/스로틀 설정 검증 테스트 추가 |

### 3-5. 커밋 계획

```bash
git add \
  be/src/clients/chain/adapters/rpc-connection.ts \
  be/src/clients/chain/adapters/rpc-connection.spec.ts \
  be/src/common/config/env.schema.ts \
  be/src/clients/chain/adapters/rpc-chain.adapter.ts \
  be/src/clients/chain/chain.module.ts \
  be/src/clients/chain/finality.module.ts \
  be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts \
  be/src/clients/chain/admin-tx.module.ts \
  be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts \
  be/src/clients/chain/relayer-tx.module.ts \
  be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts \
  docs/plan/backend/S15P21A503-455-rpc-timeout-retry.md \
  docs/result/backend/S15P21A503-455-rpc-timeout-retry.md

git commit -m "fix: [S15P21A503-455] 체인 어댑터에 타임아웃과 재시도 상한 설정"
```

---

## 4. 검증

### 4-1. 검증 단계 및 방법

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 결함을 먼저 드러낸다 | 기존 provider 의 `_getConnection().timeout` 이 **300000** 임을 단정(실패하는 테스트) |
| 2 | 완료 기준 (응답 없는 노드 실측) | `net.createServer` 로 소켓만 열고 응답 안 하는 서버를 띄워, 설정한 타임아웃(예: 150ms) 내에 `TIMEOUT` 오류로 빠져나오는지 실측 |
| 3 | 변이 A | `timeout` 설정 제거 시 → 기본값(300000) 단정 테스트 실패 확인 |
| 4 | 변이 B | `setThrottleParams` 제거 시 → 재시도 상한 테스트 실패 확인 |
| 5 | 변이 C | 쓰기 쪽에 읽기 값을 쓰도록 강제 시 → 읽기/쓰기 분리 테스트 실패 확인 |
| 6 | 회귀 | 체인 어댑터 스위트 개별 실행 (`rpc-chain.adapter.spec.ts`, `rpc-admin-tx.adapter.spec.ts`, `rpc-relayer-tx.adapter.spec.ts`, `chain.module.spec.ts` 등) |
| 7 | 정적 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

### 4-2. 완료 기준 실측 테스트 코드 스케치 (`rpc-connection.spec.ts`)

```ts
import * as net from 'net';
import { JsonRpcProvider } from 'ethers';
import { createRpcConnection } from './rpc-connection';

describe('무응답 노드 타임아웃 실측 (티켓 완료 기준)', () => {
  let server: net.Server;
  let serverUrl: string;

  beforeAll(async () => {
    // 연결은 받지만 HTTP 응답을 전혀 주지 않고 소켓을 열어둔 채 방치하는 스텁 서버
    server = net.createServer((_socket) => {
      // no response sent
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as net.AddressInfo;
    serverUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('타임아웃 150ms 설정 시 5분(300s)이 아니라 500ms 안에 TIMEOUT 으로 거절된다', async () => {
    const fetchReq = createRpcConnection(serverUrl, {
      timeoutMs: 150,
      maxAttempts: 1,
    });
    const provider = new JsonRpcProvider(fetchReq, 31337, { staticNetwork: true });

    const start = Date.now();
    await expect(provider.getBlockNumber()).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
    const elapsed = Date.now() - start;

    expect(elapsed).toBeGreaterThanOrEqual(140);
    expect(elapsed).toBeLessThan(1000); // 5분이 아니라 1초 미만에 빠져나옴
  });
});
```

---

## 5. 하지 않을 것

- **호출자(워커·인덱서)에 틱 전체 예산을 두지 않는다.** → §6 Q3 의 잔여 위험으로 남긴다.
- **재조회 백오프·서킷브레이커를 만들지 않는다.** 이 티켓은 *"한 호출이 언제 포기하는가"* 다.
- **`getlogs-range.ts`(456)를 건드리지 않는다.** 그쪽은 상한 거절만 다루고 타임아웃은 나누지 않는다 — 이미 그렇게 돼 있다.
- **`MockChainAdapter` 를 건드리지 않는다.** HTTP 를 타지 않는다.

---

## 6. 열린 질문

**Q1. 읽기와 쓰기에 같은 타임아웃을 줘도 되나?** — 🔴 **아니라고 본다**

짧은 타임아웃은 읽기에서 순수한 이득이다. 실패해도 다음 틱이 다시 읽으면 그만이다.

**쓰기는 다르다.** 전송 중 타임아웃은 *"실패"* 가 아니라 **"갔는지 모른다"** 이고, `classifyEthersError` 가 그것을 `CHAIN_UNREACHABLE` 로 옮긴다. 그 값은 `RESTORE_ON`·`FAIL_LEDGER_ON` 어디에도 없어서 원장 줄이 **미결 상태로 남아 복구 루틴을 기다린다** — 안전하지만 사람 손이 필요해질 수 있다.

즉 **쓰기 타임아웃을 짧게 잡으면 "느린 성공"을 "모르는 상태"로 바꾼다.** 그건 개선이 아니다.

→ **권고: 읽기 10초 / 쓰기 30초로 나눈다.** 값은 환경변수로 빼서 Amoy 실측 후 조정할 수 있게 한다.

**Q2. 쓰기에 HTTP 재시도를 허용해도 되나?** — 🔴 **아니라고 본다**

ethers 의 재시도는 스로틀(429) 응답에 걸린다. 노드가 `eth_sendRawTransaction` 을 **받고 나서** 429 를 준 경우, 재시도는 같은 서명본을 다시 보낸다. 같은 논스라 두 번째는 거절되겠지만, **이 저장소는 그 지점에서 이미 여러 번 데었다** — 359 의 `mintRawTx` 주석이 *"새 nonce 로 다시 서명하면 이중 민팅"* 을 적고 있고, 479(NonceManager 논스 겹침)가 아직 열려 있다.

→ **권고: 쓰기는 `maxAttempts: 1`(재시도 없음).** 재전송이 필요하면 그것은 **원장을 보고 판단하는 복구 루틴의 일**이지 HTTP 계층이 몰래 할 일이 아니다. 이 저장소가 재전송을 그렇게 설계해 두었다(`mintRawTx` 재브로드캐스트).

**Q3. 완료 기준의 *"틱이 설정한 시간 안에 빠져나오는지"* 를 어떻게 확인하나?**

두 가지가 섞여 있다.

- **한 RPC 호출**은 `timeout` 이 마감을 보장한다(§1-2). 이건 확인 가능하고 확인한다.
- **틱 전체**는 보장되지 않는다. `recoverStrandedBets` 는 한 틱에 `isNonceUsed` 를 최대 **20번 순차**로 부른다 — 전부 타임아웃이면 20 × 10초 = 200초다.

→ **권고: 이 티켓은 "한 호출"까지만 하고, 틱 예산은 잔여 위험으로 명시한다.** 틱 예산을 넣으려면 호출자 여러 곳에 `AbortSignal` 을 심어야 해서 SP 2 를 크게 넘고, 무엇보다 **지금 없는 것을 넣는 것보다 5분을 10초로 줄이는 것이 훨씬 큰 개선**이다.

실제 검증은 **응답하지 않는 스텁 서버**(`net.createServer` 로 소켓만 열고 응답 안 함)를 띄워 실측한다(§4-2). 목으로는 *"값이 실렸다"* 까지만 보이고 *"실제로 그 시간에 끊긴다"* 는 안 보인다.

⚠️ 그 테스트는 실제로 N초를 기다린다. 짧은 타임아웃(예: 150ms)을 주입해 돌려 테스트 시간을 묶는다.

**Q4. `pnpm test` 가 안 도는 상태에서 회귀를 어떻게 보나?**

456 에서 확인한 대로 로컬 Node 가 v26.4.0 이라 `engines(>=22 <23)` 에 걸려 `pnpm test` 가 실패한다. **내 변경과 무관하고 깨끗한 트리에서도 재현된다.**

→ **권고: 세 스위트를 개별 실행해 검증하고 결과 문서에 그 사실을 적는다.** Node 를 되돌리는 것은 별개 문제이고 사용자에게 이미 보고했다.

---

> ⛔ 여기서 멈춘다. 확인해 주시면 §3 부터 진행한다.

