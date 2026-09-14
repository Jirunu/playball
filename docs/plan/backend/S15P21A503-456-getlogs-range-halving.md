# S15P21A503-456 계획 — getLogs 응답 상한에 범위 반분으로 대응

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-456](https://ssafy.atlassian.net/browse/S15P21A503-456) |
| 제목 | [BE] getLogs 응답 상한에 범위 반분으로 대응 |
| 브랜치 | `feature/S15P21A503-456-getlogs-range-halving` (base `develop` = `5fbd985`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 3 · Medium |
| 해소 | `CHN-09` |

**완료 기준 (티켓 원문)**
> 상한 거절을 만나면 조회 범위를 반으로 나눠 재귀 조회한다. 오류 종류를 가리지 않도록 분류를 좁히고 재귀 깊이 상한을 둔다. 상한 오류를 주는 목 어댑터로 반분 경로가 실제로 도는지 확인한다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 거절이 영구 정지가 된다

[`rpc-chain.adapter.ts:293-297`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.ts#L293-L297) 은 범위를 그대로 한 번 물어본다.

```ts
const logs = await this.provider.getLogs({
  address: [...addresses],
  fromBlock: Number(fromBlock),
  toBlock: Number(toBlock),
});
```

공개 RPC 는 `eth_getLogs` 에 상한을 둔다 — *"결과가 N건을 넘는다"* 또는 *"블록 범위가 너무 넓다"*. 거절되면 이렇게 된다.

```text
getLogs(from, to) 거절
  └─ getEvents 가 던진다
       └─ tick() 이 던진다 (커서 갱신 트랜잭션까지 못 감)
            └─ safeTick 이 잡아 로그만 남긴다
                 └─ 다음 틱이 **같은 범위**를 다시 묻는다  ← 커서가 안 움직였으므로
                      └─ 영원히 같은 자리에서 실패
```

**커서가 전진하지 않는 것이 곧 재시도 범위가 그대로라는 뜻**이라, 스스로 빠져나올 길이 없다.

### 1-2. Amoy 로 가면 현실이 된다

로컬 hardhat 은 상한이 없어 지금까지 드러나지 않았다. `INDEXER_BATCH_BLOCKS` 기본값이 **500** 이라 한 번에 500블록을 묻는데, 공개 RPC 는 흔히 그보다 좁게 자른다.

### 1-3. 457 덕분에 이제 보이기는 한다

오늘 넣은 헬스체크가 `consecutiveFailures` 를 올리고 `lag` 을 벌린다. **보이는 것과 낫는 것은 다르다** — 이 티켓이 낫게 한다.

## 2. 현재 상태

**있는 것**

| 자산 | 위치 | 쓰임 |
|---|---|---|
| ethers 오류에서 문자열 꺼내기 | `adapters/ethers-error.ts` 의 `pickErrorString` (export 돼 있다) | 상한 판정에 재사용 |
| 오류 분류 선례 | 같은 파일 `classifyEthersError` | ⚠️ **그대로 쓰면 안 된다** — §6 Q1 |
| 어댑터 단위 스펙 | `adapters/rpc-chain.adapter.spec.ts` | 여기에 붙인다 |

**없는 것**

- 상한 거절 판정
- 범위 반분 재귀
- 깊이 상한

## 3. 무엇을 할 것인가

### 3-1. `be/src/clients/chain/adapters/getlogs-range.ts` — 신규 순수 함수 모듈

**순수 함수로 분리한다.** 어댑터 메서드 안에 재귀를 넣으면 테스트할 때 provider 를 통째로 흉내 내야 한다. 조회 한 번을 콜백(`fetch`)으로 받으면 **재귀 규칙과 상한 판정만 따로** 완벽히 검증할 수 있다.

```ts
import { Logger } from '@nestjs/common';

export const DEFAULT_MAX_HALVING_DEPTH = 6;

/**
 * 이 오류가 RPC 노드의 "결과 건수 초과" 또는 "블록 범위 초과" 거절인지 판정한다.
 *
 * 🔴 판정 기준:
 * 1. JSON-RPC 에러 코드: -32005 (Limit Exceeded), -32602 (Invalid params / Range), -32600
 * 2. 에러 메시지 키워드 (대소문자 무시):
 *    - 'more than' (Infura/Alchemy: "query returned more than 10000 results")
 *    - 'block range' (Polygon Amoy/Alchemy: "block range is too wide", "exceeds max block range")
 *    - 'response size' (Alchemy: "response size exceeded 150MB")
 *    - 'limit exceeded' (QuickNode/Generic RPC)
 *    - 'range too large'
 *
 * ⚠️ 명백한 네트워크 끊김/시스템 오류는 절대 상한으로 보지 않는다 (False Positive 방어):
 * - ECONNREFUSED, ENOTFOUND, ETIMEDOUT, NETWORK_ERROR, TIMEOUT 등은 즉시 false 반환!
 */
export function isRangeTooLargeError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;

  const err = error as Record<string, unknown>;
  const code = String(err.code ?? '');

  // 1. 네트워크/소켓 단선 오류는 즉시 제외 (죽은 노드에 반분 헛호출 방지)
  const networkCodes = ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'NETWORK_ERROR', 'TIMEOUT'];
  if (networkCodes.includes(code)) return false;

  // 2. RPC 내부 에러 코드 검사
  const rpcCode =
    (err.error as Record<string, unknown> | undefined)?.code ??
    (err.info as { error?: { code?: unknown } } | undefined)?.error?.code ??
    err.code;

  if (rpcCode === -32005 || rpcCode === -32602 || rpcCode === -32600) {
    return true;
  }

  // 3. 에러 메시지 문자열 검사
  const message = [
    err.message,
    err.shortMessage,
    (err.error as Record<string, unknown> | undefined)?.message,
    (err.info as { error?: { message?: unknown } } | undefined)?.error?.message,
  ]
    .filter((m): m is string => typeof m === 'string')
    .join(' ')
    .toLowerCase();

  const keywords = [
    'more than',
    'block range',
    'response size',
    'limit exceeded',
    'range too large',
  ];

  return keywords.some((kw) => message.includes(kw));
}

/**
 * 상한에 걸리면 범위를 반으로 갈라 순차적으로 재귀 조회하고 결과를 합친다.
 *
 * @param fetch 단일 구간 조회 함수 (fromBlock, toBlock) => Promise<T[]>
 * @param from 조회 시작 블록
 * @param to 조회 종료 블록
 * @param maxDepth 최대 반분 허용 깊이 (기본 6)
 * @param depth 현재 재귀 깊이 (기본 0)
 * @param logger 로깅용 인스턴스 (선택)
 */
export async function fetchLogsByHalving<T>(
  fetch: (from: bigint, to: bigint) => Promise<T[]>,
  from: bigint,
  to: bigint,
  maxDepth: number = DEFAULT_MAX_HALVING_DEPTH,
  depth: number = 0,
  logger?: Logger,
): Promise<T[]> {
  if (from > to) return [];

  try {
    return await fetch(from, to);
  } catch (error) {
    // 상한 에러가 아니면 나누지 않고 즉시 throw
    if (!isRangeTooLargeError(error)) {
      throw error;
    }

    // 단일 블록인데도 상한이거나, 최대 깊이를 초과했으면 더 이상 쪼갤 수 없음
    if (from === to || depth >= maxDepth) {
      logger?.error(
        `getLogs 반분 깊이 소진 (depth: ${depth}/${maxDepth}): ` +
          `[${from}, ${to}] (${to - from + 1n}개 블록) 구간에서도 상한 거절됨. ` +
          `INDEXER_BATCH_BLOCKS 하향 조정을 검토하세요.`,
      );
      throw error;
    }

    const mid = from + (to - from) / 2n;

    logger?.warn?.(
      `getLogs 상한 거절 감지: [${from}, ${to}] (depth ${depth}) → ` +
        `[${from}, ${mid}], [${mid + 1n}, ${to}] 로 반분 재시도`,
    );

    // 순서 보장 및 RPC 부하 분산을 위해 왼쪽 → 오른쪽 순차 실행 (Promise.all 지양)
    const left = await fetchLogsByHalving(fetch, from, mid, maxDepth, depth + 1, logger);
    const right = await fetchLogsByHalving(fetch, mid + 1n, to, maxDepth, depth + 1, logger);

    return [...left, ...right];
  }
}
```

**분기별 동작 규칙**

| 상황 | 동작 |
|---|---|
| 성공 | 그대로 돌려준다 |
| 상한 오류 + 아직 나눌 수 있음 (`from < to` & `depth < maxDepth`) | 반으로 갈라 **왼쪽 → 오른쪽** 순차 재귀 |
| 상한 오류 + `from === to` | 🔴 **던진다.** 한 블록은 더 쪼갤 수 없다 |
| 상한 오류 + 깊이 도달 (`depth >= maxDepth`) | 🔴 **던진다.** 어디까지 좁혔는지 에러 로깅 후 원본 throw |
| 상한 외 오류 (네트워크 단선 등) | 🔴 **즉시 던진다.** 절대 나누지 않는다 |

왼쪽부터 순차적으로 도는 이유:
1. 결과가 블록 순서대로 쌓이게 하기 위함.
2. `Promise.all`로 병렬 호출하면 이미 거절당한 RPC 노드에 동시성 부하를 2배로 가중시키기 때문.
3. 왼쪽에서 깊이 초과로 던지면 오른쪽은 아예 호출하지 않아 헛호출 절약.

### 3-2. `rpc-chain.adapter.ts` — `getEvents` 배선

배포 점검 루프는 그대로 두고, `provider.getLogs` 호출부만 `fetchLogsByHalving` 으로 감싼다. 디코딩 루프도 그대로다.

```ts
// be/src/clients/chain/adapters/rpc-chain.adapter.ts
import { fetchLogsByHalving, DEFAULT_MAX_HALVING_DEPTH } from './getlogs-range';

// getEvents 내부:
const logs = await fetchLogsByHalving(
  (from, to) =>
    this.provider.getLogs({
      address: [...addresses],
      fromBlock: Number(from),
      toBlock: Number(to),
    }),
  fromBlock,
  toBlock,
  DEFAULT_MAX_HALVING_DEPTH,
  0,
  this.logger,
);

// 아래 log 파싱 및 events.push(...) 루프는 기존 코드 100% 그대로 유지
```

### 3-3. 테스트 — `getlogs-range.spec.ts` (신규) · `rpc-chain.adapter.spec.ts` (기존 추가)

| 대상 | 세부 테스트 시나리오 | 검증 목적 |
|---|---|---|
| `getlogs-range.spec.ts` | • 정상 조회: 상한 에러가 없으면 `fetch` 를 정확히 1회만 호출하고 결과 반환 | 평시 비용 증가 없음 검증 |
| `getlogs-range.spec.ts` | 🔴 **1회 상한 오류 발생 시 2개 구간으로 분할 후 결과 합산** 반환 | 반분 동작 및 결과 누락 방지 검증 |
| `getlogs-range.spec.ts` | • 다단계 상한 오류: 깊이 3까지 분할되어 모든 결과가 순서대로 합쳐짐 | 다단계 재귀 검증 |
| `getlogs-range.spec.ts` | • 단일 블록(`from === to`)에서 상한 오류 발생 시 분할하지 않고 즉시 throw | 무한 재귀 차단 검증 |
| `getlogs-range.spec.ts` | • 최대 깊이(`depth >= maxDepth`) 도달 시 에러 로깅 후 원본 throw | 폭주 방지 및 상한 검증 |
| `getlogs-range.spec.ts` | • 최대 깊이 도달 시 총 호출 횟수가 트리 노드 상한($\sum_{i=0}^{\text{depth}} 2^i$)을 넘지 않음 | 호출 상한 수치 단정 |
| `getlogs-range.spec.ts` | • 네트워크 단선(`ECONNREFUSED` 등) 및 일반 에러는 분할하지 않고 즉시 throw | 좁혀진 분류 검증 |
| `getlogs-range.spec.ts` | 🔴 **부분 실패**: 왼쪽 성공 후 오른쪽에서 실패 시 결과를 일부만 반환하지 않고 전체 throw | **이벤트 조용히 잃음 방지** |
| `rpc-chain.adapter.spec.ts` | • 어댑터 `getEvents`: `provider.getLogs` 가 상한 에러 던질 때 반분되어 정상 파싱 | 어댑터 실 배선 검증 |

---

### 3-4. 파일 목록 및 커밋 계획

| 파일 | 구분 | 변경 내용 |
|---|---|---|
| `be/src/clients/chain/adapters/getlogs-range.ts` | NEW | `isRangeTooLargeError`, `fetchLogsByHalving` 순수 함수 구현 |
| `be/src/clients/chain/adapters/getlogs-range.spec.ts` | NEW | 반분 재귀 알고리즘 및 에러 판정 단위 테스트 (8개 시나리오) |
| `be/src/clients/chain/adapters/rpc-chain.adapter.ts` | MODIFY | `getEvents` 내부 `provider.getLogs` 호출부를 `fetchLogsByHalving` 으로 교체 |
| `be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts` | MODIFY | 상한 거절 스텁 프로바이더를 통한 어댑터 반분 통합 테스트 추가 |
| `docs/plan\|result/backend/S15P21A503-456-*.md` | NEW | 계획서 및 결과 문서 |

**커밋 메시지**
```text
fix: [S15P21A503-456] getLogs 응답 상한에 범위 반분으로 대응
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 결함을 먼저 드러낸다 | 상한 오류를 주는 스텁으로 지금 `getEvents` 가 **그대로 던지는지** 확인(실패하는 테스트) |
| 2 | 완료 기준 | 반분 경로가 돌고 결과가 합쳐지는지 |
| 3 | 변이 A | `isRangeTooLargeError` 를 `() => true` 로 → *"상한이 아니면 안 나눈다"* 테스트만 실패 |
| 4 | 변이 B | 재귀에서 오른쪽 절반을 빼고 왼쪽만 → *"합쳐서 돌려준다"* 테스트만 실패 |
| 5 | 변이 C | 깊이 상한 검사 제거 → 폭주 상한 테스트만 실패 |
| 6 | 회귀 | `pnpm test` 전체 |
| 7 | 정적 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

`depcruise` 는 새 파일이 `adapters/` 안이라 경계를 바꾸지 않을 것으로 보지만, **457 에서 한 대로 미리 넣어 둔다.**

## 5. 하지 않을 것

- **재시도(backoff)를 넣지 않는다.** 상한은 기다린다고 풀리지 않는다. 일시적 오류 재시도는 **455**(타임아웃·재시도 상한)의 영역이고, 두 개를 한 함수에 섞으면 어느 쪽이 동작했는지 알 수 없게 된다.
- **좁혀진 범위를 기억하지 않는다(적응형 배치).** 매 틱 처음부터 500 으로 묻고 걸리면 나누는 것이 이 티켓이다. 학습하는 편이 효율적이지만 상태가 생기고, 노드를 바꾸면 그 상태가 틀려진다. → §6 Q3.
- **`INDEXER_BATCH_BLOCKS` 기본값을 바꾸지 않는다.** 값을 바꾸면 이 기능이 필요한지조차 흐려진다. 운영이 낮추고 싶으면 환경변수로 낮춘다.
- **`classifyEthersError` 를 고치지 않는다.** → §6 Q1.
- **`MockChainAdapter` 에 상한 흉내를 넣지 않는다.** 그쪽은 `getLogs` 를 부르지 않아 반분 경로가 존재하지 않는다. 티켓의 *"목 어댑터"* 는 **스텁 조회 함수**로 읽는다.

## 6. 열린 질문

**Q1. 상한 오류를 어떻게 알아보나 — 이게 이 티켓에서 제일 위험한 부분이다**

`classifyEthersError` 를 재사용하고 싶지만 **하면 안 된다.** 그쪽은 상한 거절을 `SERVER_ERROR → CHAIN_UNREACHABLE` 로 옮긴다. 그 분류로 반분을 걸면 **노드가 죽었을 때도 범위를 쪼갠다** — 죽은 노드에 최대 `2^깊이 − 1` 번 더 묻는 셈이다.

좁게 보는 방법 둘.

| 방법 | 내용 | 위험 |
|---|---|---|
| A. JSON-RPC 코드 | 내부 `error.error.code === -32005`(limit exceeded) | 노드마다 코드가 다르다 — `-32602` 로 주는 곳도 있다 |
| B. 메시지 문구 | `more than N results` · `block range` · `response size` · `query returned more than` 등 소수의 문구 | 문구는 바뀔 수 있다 |

→ **권고: A ∪ B (둘 중 하나라도 맞으면 상한으로 본다), 단 문구 목록을 짧게 유지하고 소켓/네트워크 에러(`ECONNREFUSED` 등)를 먼저 쳐낸다.**

근거: **틀렸을 때의 대가가 비대칭이다.**
- 상한인데 못 알아보면 → **지금과 같다**(영구 정지). 잃을 것이 없다.
- 상한이 아닌데 상한으로 보면 → 최대 깊이 소진 후 던진다. **깊이 상한(`maxDepth = 6`)이 그 대가를 묶어 준다.**

즉 깊이 상한이 있는 한 넓게 잡는 쪽이 안전하다. 그래도 `CHAIN_UNREACHABLE` 전체를 삼키지는 않는다.

**Q2. 깊이 상한을 얼마로? — 트리 깊이와 최대 호출 횟수**

| 깊이 (`maxDepth`) | 500블록 기준 최소 구간 | 분할 깊이별 최대 호출 수 ($\sum_{i=0}^{\text{depth}} 2^i$) |
|---|---|---|
| 4 | ~31블록 | 31 |
| 5 | ~15블록 | 63 |
| **6** | **~7블록** | **127** (이진 트리 노드 수) |
| 8 | ~2블록 | 511 |

→ **권고: 6.** 공개 RPC 상한이 보통 *"결과 10,000건"* 이나 *"범위 2,000블록"* 수준이라 한두 번 나누면 대개 통과한다. 6이면 7블록까지 좁히고도 못 하는 상황을 *"이 노드로는 안 된다"* 로 판정하는데, 그건 사실이다.

⚠️ **최악 호출은 한 틱 안에서 벌어진다.** 폴링 주기가 3초라 다음 틱과 겹칠 수 있는데, `tick()` 의 `running` 재진입 가드가 막는다. 이것을 결과 문서에 적는다.

**Q3. 좁혀진 범위를 기억할까?**

기억하면 매 틱 반복되는 헛 호출이 사라진다. 하지만 상태가 생기고, 노드를 바꾸거나 트래픽이 줄면 그 값이 낡는다. 그리고 **적응형 배치는 그 자체로 티켓 하나**다.

→ **권고: 하지 않는다.** 대신 깊이를 소진해 던질 때 *"여기까지 좁혔는데도 안 된다"* 를 로그로 남겨 운영이 `INDEXER_BATCH_BLOCKS` 를 조정할 근거를 준다. 반복이 실제로 문제가 되면 그때 별도 티켓으로 만든다.

---

> ⛔ 여기서 멈춘다. 확인해 주시면 §3 부터 진행한다.
