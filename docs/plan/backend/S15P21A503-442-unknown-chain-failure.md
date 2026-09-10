# [S15P21A503-442] 체인 실패 분류에 UNKNOWN 도입 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-442](https://ssafy.atlassian.net/browse/S15P21A503-442) — `[BE] 체인 실패 분류에 UNKNOWN 도입` |
| **브랜치** | `feature/S15P21A503-442-unknown-chain-failure` (기준 `20abbbe`) |
| **담당** | 이예준 · SP 3 · 우선순위 High · 레이블 `BE` |
| **에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| **선행** | [441](https://ssafy.atlassian.net/browse/S15P21A503-441) 분류 단일화 — **머지 완료** |
| **후속** | [477](https://ssafy.atlassian.net/browse/S15P21A503-477) 배치 실패 시 실패 종류를 보고 되돌리기 (`blocks`) |

### 완료 기준 (티켓 원문)

> `AdminTxFailure`·`RelayerTxFailure` 에 `UNKNOWN` 을 추가하고, Node 소켓 코드는 `CHAIN_UNREACHABLE` 로,
> `CALL_EXCEPTION` 은 `data` 가 hex 일 때만 `REVERTED` 로, 나머지는 `UNKNOWN` 으로 분류한다.
> 역방향 잠금 테스트(TST-04 등)를 함께 뒤집는다.
>
> 해소: `CHN-01` · `CHN-02` · `CHN-03` · `PT-01` · `WD-02` · `EVT-01` · `TST-04` · `CMN-03`

---

## §1. 왜 이 작업인가 — 방향이 정반대다

실패 타입 넷이 전부 *"무슨 일이 일어났는지 안다"* 를 전제한다. 실제 실패의 상당수는 *"모른다"* 인데
그 자리가 없으니 `default:` 가 **가장 단정적인 값**(`REVERTED` — 체인이 거절했다)으로 떨어진다.

감사가 ethers 6.17 소스로 확인한 세 경로가 전부 이리로 온다.

| | 실제 | 지금 분류 |
|---|---|---|
| **CHN-01** | Node 소켓 오류(`ECONNREFUSED`·`ECONNRESET`·`ENOTFOUND`)를 ethers 가 **감싸지 않는다** — `ErrorCode` 16종 어디에도 안 걸린다 | `default` → `REVERTED` |
| **CHN-02** | `eth_call`·`estimateGas` 의 **모든** 오류를 `CALL_EXCEPTION` 으로 만든다. 진짜 revert 인지는 `error.data` 유무로만 갈린다 | `REVERTED` |
| **CHN-03** | `broadcastTransaction` 이 `Promise.all` 로 `eth_blockNumber` 를 동반 호출한다 — **tx 가 멤풀에 들어간 뒤에도** 부수 조회 실패로 던진다 | `REVERTED` |

`REVERTED` 는 **"체인에 아무것도 남지 않았다"** 는 뜻이라 호출자가 되돌린다.
그런데 실제로는 나갔을 수 있다. 여기서 자금이 어긋난다.

---

## §2. 🔴 현재 상태 조사 — 소비자를 고칠 필요가 없다

착수 전에 `.failure` 를 읽는 곳을 전수 확인했다. **예상과 다른 결과가 나왔고, 이것이 이 티켓의 범위를 크게 줄인다.**

### 2-1. 세 소비자가 전부 허용목록이다

| 위치 | 이름 | 값 |
|---|---|---|
| `be/src/modules/point-transactions/charge-mint.worker.ts:57` | `FAIL_LEDGER_ON` | `REVERTED` · `INSUFFICIENT_GAS_FUNDS` |
| `be/src/modules/point-transactions/withdrawals.service.ts:96` | `RESTORE_ON` | **같은 둘** |
| `be/src/modules/betting-events/betting-events.service.ts:86` | `DISCARD_PENDING_ON` | **같은 둘** |

셋 다 `.has(cause.failure)` 로 검사하고, **목록에 없으면 안전한 쪽으로 간다.**

```ts
// charge-mint.worker.ts:416
const confirmed = failure !== null && FAIL_LEDGER_ON.has(failure);
if (!confirmed) { /* PAID 유지 · Soft 유지 · 재전송 후보로 남긴다 */ }
```

**`UNKNOWN` 을 유니온에 넣기만 하면 세 곳 모두 자동으로 안전 분기로 간다.** 소비자 코드는 한 줄도 고치지 않는다.

> 📌 이 허용목록 설계가 이미 *"모르면 파괴하지 않는다"* 를 전제하고 있었다.
> 빠져 있던 것은 **분류기가 "모른다" 를 만들어 내지 못했다**는 것뿐이다.

### 2-2. 나머지 소비는 동등 비교뿐이다

`betting-events.service.ts:1005` · `claims.service.ts:606` · `withdrawals.service.ts:578` 이
`cause.failure === 'REVERTED'` 로 전용 409 응답을 고른다. `UNKNOWN` 은 그 조건을 타지 않고
기존 일반 경로(502 `CHAIN_SEND_FAILED`)로 간다 — 의도한 결과다.

### 2-3. 완전 열거 `switch` 가 없다

유니온 값을 남김없이 나열하는 `switch` 나 `Record<AdminTxFailure, …>` 가 **한 곳도 없다.**
`UNKNOWN` 을 추가해도 **컴파일이 깨지는 곳은 유니온 선언 3곳뿐**이다.

| 선언 | 위치 |
|---|---|
| `ChainTxFailure` | `be/src/clients/chain/adapters/ethers-error.ts:29` |
| `AdminTxFailure` | `be/src/clients/chain/admin-tx.port.ts:218` |
| `RelayerTxFailure` | `be/src/clients/chain/relayer-tx.port.ts:157` |

441 이 셋을 일부러 남긴 이유가 이것이었다 — 여기서 함께 본다.

---

## §3. 무엇을 할 것인가

### 3-1. 세 유니온에 `UNKNOWN` 추가

값의 뜻을 주석으로 못 박는다 — **"실패했다" 가 아니라 "결과를 모른다"** 다.
호출자가 이 값을 파괴적 분기에 넣지 않도록 하는 것이 이 값의 존재 이유다.

```ts
export type ChainTxFailure =
  | 'REVERTED'
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'
  | 'NONCE_CONFLICT'
  | 'UNKNOWN'; // ← 결과 불확실 (재시도/보류 대상, 파괴 금지)
```

`AdminTxFailure` 와 `RelayerTxFailure` 에도 동일하게 추가한다.

### 3-2. `classifyEthersError` 규칙 교체 (`be/src/clients/chain/adapters/ethers-error.ts`)

```ts
/**
 * CALL_EXCEPTION 예외에 컨트랙트 되돌림(revert) 바이트 데이터가 실려 있는지 판별.
 * 0x 로 시작하는 hex 문자열이 존재할 때만 체인이 명시적으로 되돌린 것으로 간주한다.
 */
function hasRevertData(error: unknown): boolean {
  const data = pickErrorString(error, 'data');
  return typeof data === 'string' && data.startsWith('0x');
}
```

```ts
export function classifyEthersError(error: unknown): ClassifiedEthersError {
  const detail =
    pickErrorString(error, 'reason') ??
    pickErrorString(error, 'shortMessage') ??
    pickErrorString(error, 'message');
  const code = pickErrorString(error, 'code');

  switch (code) {
    case 'INSUFFICIENT_FUNDS':
      return { failure: 'INSUFFICIENT_GAS_FUNDS', detail };

    // 1) ethers 표준 네트워크/서버 장애
    case 'NETWORK_ERROR':
    case 'SERVER_ERROR':
    case 'TIMEOUT':
    // 2) Node 소켓 레벨 시스템 에러 (CHN-01: ethers가 감싸지 않고 던짐)
    case 'ECONNREFUSED':
    case 'ECONNRESET':
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
    case 'EPIPE':
    case 'ETIMEDOUT':
      return { failure: 'CHAIN_UNREACHABLE', detail };

    case 'NONCE_EXPIRED':
    case 'REPLACEMENT_UNDERPRICED':
      return { failure: 'NONCE_CONFLICT', detail };

    // 3) CALL_EXCEPTION (CHN-02: revert data가 있을 때만 진짜 되돌림)
    case 'CALL_EXCEPTION':
      return {
        failure: hasRevertData(error) ? 'REVERTED' : 'UNKNOWN',
        detail,
      };

    // 4) 그 밖의 모든 알 수 없는 오류 (기존의 무조건 REVERTED 단정 제거)
    default:
      return { failure: 'UNKNOWN', detail };
  }
}
```

### 3-3. 역방향 잠금 뒤집기 — **이번엔 기존 스펙을 고친다**

441 과 정반대다. 441 은 스펙 무변경이 근거였지만, 442 는 **단정을 뒤집는 것이 완료 조건**이다
(감사 §8: *"뒤집지 않으면 고친 코드가 기존 테스트에서 실패한다 — 그것이 정상이고, 그 실패가 곧 수정이 유효하다는 증거다"*).

| 스펙 파일 | 현재 단정 | 바뀔 값 및 수정 내용 |
|---|---|---|
| `rpc-admin-tx.adapter.spec.ts:61` | `['CALL_EXCEPTION', 'REVERTED']` | `data` 없으므로 `['CALL_EXCEPTION', 'UNKNOWN']`<br>＋ `{ code: 'CALL_EXCEPTION', data: '0x08c379a0' }` → `REVERTED` 행 신설 |
| `rpc-admin-tx.adapter.spec.ts:66-71` | 모르는 코드·`Error`·`undefined` → `REVERTED` | `toBe('UNKNOWN')` 으로 전수 변경 |
| `rpc-admin-tx.adapter.spec.ts:109` | `mapped.failure` → `REVERTED` | `toBe('UNKNOWN')` (해당 fixture 최상위에 `data` 가 없음) |
| `rpc-relayer-tx.adapter.spec.ts:27-32` | `CALL_EXCEPTION` (data 없음) → `REVERTED` | `toBe('UNKNOWN')`<br>＋ `data: '0x1234'` 포함 시 `REVERTED` 테스트 신설 |

`detail` 우선순위를 보는 단정(`:73-97`)은 분류와 무관해 **그대로 통과**한다.
441 이 만든 `ethers-error.spec.ts` 의 등가성 단정도 분류값을 특정하지 않아 그대로 통과한다.

### 3-4. 새 테스트 케이스 확충

감사 §7 1단계 item 4 가 요구한 항목들을 스펙에 명시적으로 추가한다:
1. **Node 소켓 코드 6종**: `ECONNREFUSED` · `ECONNRESET` · `ENOTFOUND` · `EAI_AGAIN` · `EPIPE` · `ETIMEDOUT` → `CHAIN_UNREACHABLE`
2. **`CALL_EXCEPTION`의 revert data 유/무 분기**:
   - `data: '0x'` 또는 `data: '0x08c3...'` → `REVERTED`
   - `data` 없음, 빈 문자열, 비-hex 문자열 → `UNKNOWN`
3. **완전 미분류/새로운 예외 객체**:
   - `{ code: 'UNEXPECTED_RPC_RESPONSE' }` → `UNKNOWN`
   - `new TypeError('parsing failed')` → `UNKNOWN`
4. **소비자 단위 스펙에 `UNKNOWN` 케이스 보강**:
   - `betting-events.service.spec.ts:435`, `withdrawals.service.spec.ts:521`, `charge-mint.worker.spec.ts`의 안전 분기 파라미터에 `'UNKNOWN'`을 포함하여 실제로 폐기/회수하지 않음을 직접 확인.

### 3-5. 변경 대상 파일 및 커밋 계획 (codex-work-rule 준수)

| 파일 | 구분 | 작업 내용 |
|---|---|---|
| `be/src/clients/chain/adapters/ethers-error.ts` | **MODIFY** | `ChainTxFailure`에 `UNKNOWN` 추가, `hasRevertData` 헬퍼 추가, 소켓 에러 6종 매핑, `CALL_EXCEPTION` data 분기, `default: UNKNOWN` |
| `be/src/clients/chain/admin-tx.port.ts` | **MODIFY** | `AdminTxFailure`에 `UNKNOWN` 추가 및 JSDoc 보강 |
| `be/src/clients/chain/relayer-tx.port.ts` | **MODIFY** | `RelayerTxFailure`에 `UNKNOWN` 추가 및 JSDoc 보강 |
| `be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts` | **MODIFY** | 역방향 잠금 단정 정정(`UNKNOWN`), `CALL_EXCEPTION` data 유/무 및 소켓 에러 테스트 추가 |
| `be/src/clients/chain/adapters/rpc-relayer-tx.adapter.spec.ts` | **MODIFY** | 역방향 잠금 단정 정정(`UNKNOWN`), `CALL_EXCEPTION` data 유/무 테스트 추가 |
| `be/src/clients/chain/adapters/ethers-error.spec.ts` | **MODIFY** | 소켓 에러 및 UNKNOWN 입력 케이스 확충, 양 어댑터 등가성 검증 유지 |
| `be/src/modules/betting-events/betting-events.service.spec.ts` | **MODIFY** | 안전 분기 검증 파라미터에 `UNKNOWN` 추가 |
| `be/src/modules/point-transactions/withdrawals.service.spec.ts` | **MODIFY** | 안전 분기 검증 파라미터에 `UNKNOWN` 추가 |
| `be/src/modules/point-transactions/charge-mint.worker.spec.ts` | **MODIFY** | 안전 분기 검증 케이스에 `UNKNOWN` 추가 |
| `docs/plan/backend/S15P21A503-442-unknown-chain-failure.md` | **NEW** | 본 계획서 |
| `docs/result/backend/S15P21A503-442-unknown-chain-failure.md` | **NEW** | 결과 문서 |

- **커밋 메시지 계획**:
  ```text
  fix: [S15P21A503-442] 체인 실패 분류에 UNKNOWN 도입 및 미분류 에러의 오분류 방지
  ```
- **`git add` 대상 파일 목록**:
  ```text
  be/src/clients/chain/adapters/ethers-error.ts
  be/src/clients/chain/adapters/ethers-error.spec.ts
  be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts
  be/src/clients/chain/adapters/rpc-relayer-tx.adapter.spec.ts
  be/src/clients/chain/admin-tx.port.ts
  be/src/clients/chain/relayer-tx.port.ts
  be/src/modules/betting-events/betting-events.service.spec.ts
  be/src/modules/point-transactions/withdrawals.service.spec.ts
  be/src/modules/point-transactions/charge-mint.worker.spec.ts
  docs/plan/backend/S15P21A503-442-unknown-chain-failure.md
  docs/result/backend/S15P21A503-442-unknown-chain-failure.md
  ```

---

## §4. 🔴 함정과 대응

### 4-1. 진짜 revert 인데 `UNKNOWN` 이 될 수 있다

`data` 없는 revert 가 존재한다 — 노드에 따라 `require` 실패에 payload 를 안 싣거나,
가스 추정 실패가 `CALL_EXCEPTION` 으로 오는 경우다. 그러면 **되돌려야 할 것을 안 되돌린다.**

**그래도 이 방향이 맞다.** 두 오류의 무게가 다르기 때문이다.

| 오분류 | 결과 |
|---|---|
| 진짜 revert 를 `UNKNOWN` 으로 | 줄이 `PAID`/`REQUESTED` 로 남아 **복구 루틴이 걷어 간다.** 사람이 볼 수 있다 |
| 안 나간 줄 알았는데 나간 것을 `REVERTED` 로 | **이중 지급·잔액 불일치.** 되돌릴 수 없다 |

`UNKNOWN` 은 **더 느리지만 되돌릴 수 있는 실패**다. 지금은 반대쪽에 서 있다.

### 4-2. 실체인 통합 스펙이 `REVERTED` 를 단정한다

`be/test/rpc-claim.integration-spec.ts:33` 이 *"되돌림이 `RelayerTxError('REVERTED')` 로 분류되는가"* 를 본다.
실제 컨트랙트 revert 는 `data` 를 실으므로 **`REVERTED` 가 유지될 것으로 본다.**

⚠️ 다만 그 스펙은 `CHAIN_E2E` 가 없으면 스킵된다(감사 `TST-06`). **CI 에서는 확인되지 않는다.**
로컬 hardhat 을 띄워 직접 돌려 보고, 안 되면 결과 문서에 미검증으로 남긴다.

### 4-3. `UNKNOWN` 이 늘면 사용자 응답이 502 로 바뀐다

지금 `REVERTED` 로 분류되던 것 중 일부가 `UNKNOWN` 이 되면, 사용자는 409(체인이 거절)가 아니라
502(`CHAIN_SEND_FAILED`)를 받는다. **의미상 더 정확하다** — 서버가 결과를 모르는 것이 맞다.
FE 계약을 바꾸지는 않는다(두 코드 모두 이미 존재).

### 4-4. 이 티켓만으로는 절반이다

배치 릴레이어는 `failure` 를 **보지도 않고 무조건 되돌린다**(`RLY-02`). `UNKNOWN` 을 만들어도
그쪽은 달라지지 않는다 — [477](https://ssafy.atlassian.net/browse/S15P21A503-477)이 소비 쪽이고
이 티켓이 그것을 막고 있다. 결과 문서에 명시한다.

---

## §5. 검증

| # | 단계 | 검증 명령 | 기대 결과 |
|---|---|---|---|
| **1** | **역방향 잠금이 실제로 깨지는가** | 코드만 먼저 고치고 스펙은 그대로 둔 채 단위 테스트 실행 | **기존 스펙 깨짐 확인** (단정이 뒤집혀 실패해야 함) |
| **2** | 어댑터 스펙 단정 정정 | `rpc-admin-tx.adapter.spec.ts` · `rpc-relayer-tx.adapter.spec.ts` 단정 정정 및 케이스 추가 | 단위 테스트 통과 |
| **3** | 등가성 검증 | `pnpm --filter be test be/src/clients/chain/adapters/ethers-error.spec.ts` | 새 규칙에서도 admin/relayer 분류 결과 동일 |
| **4** | 어댑터 스펙 일괄 통과 | `pnpm --filter be test be/src/clients/chain/adapters/` | 어댑터 단위 테스트 전체 통과 |
| **5** | 소비자 무변경 확인 | `git diff be/src/modules/point-transactions/charge-mint.worker.ts be/src/modules/point-transactions/withdrawals.service.ts be/src/modules/betting-events/betting-events.service.ts` | **출력 없음 (diff 0줄)** — 소비자 프로덕션 코드 무변경 |
| **6** | 소비자 안전 분기 검증 | `pnpm --filter be test be/src/modules/betting-events/betting-events.service.spec.ts be/src/modules/point-transactions/withdrawals.service.spec.ts be/src/modules/point-transactions/charge-mint.worker.spec.ts` | `UNKNOWN` 입력 시 안전 분기(보류/재전송 후보) 동작 통과 |
| **7** | 전체 백엔드 회귀 | `pnpm test` | 전체 단위/통합 테스트 통과 |
| **8** | 모듈 경계 검사 | `pnpm depcruise` | violations 0 |
| **9** | 정적 검사 (MR 직전 1회) | `pnpm lint` · `pnpm typecheck` | 오류 0 |
| **10** | 실체인 통합 검증 (선택) | `pnpm chain:node` 기동 후 `CHAIN_E2E=true pnpm test:integration be/test/rpc-claim.integration-spec.ts` | 실제 revert 에서 `data` 보유로 `REVERTED` 유지 확인 (환경 부재 시 결과 문서에 명시) |

**1번이 이 티켓의 핵심 검증이다.** 역방향 잠금은 "고치면 깨진다" 가 성립해야 진짜 잠금이었다는 뜻이다.

---

## §6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| **세 허용목록(`FAIL_LEDGER_ON` 등) 수정** | §2-1 — `UNKNOWN` 이 자동으로 안전 분기로 간다. 프로덕션 소비 코드를 건드리지 않는다 |
| **배치 릴레이어의 되돌림 판단** | [477](https://ssafy.atlassian.net/browse/S15P21A503-477) 로 이관 |
| **세 유니온을 하나로 통합** | 포트가 어댑터를 import 하게 되는 계층 역전 방지. 현행 유지 |
| **`isAlreadyKnown` 의 문자열 매칭 수정** | 중복도 아니고 감사도 지적하지 않았다 (AGENTS.md §2-3) |
| **재시도·타임아웃 도입** | `CHN-08` → [455](https://ssafy.atlassian.net/browse/S15P21A503-455) 로 이관 |

---

## §7. 열린 질문 및 확정된 결정

### Q1. 목 어댑터에 `failNextRaw(error)` 를 추가할까

- **결정: 추가하지 않는다.**
  목 어댑터의 표면을 불필요하게 늘리지 않는다. 단위 테스트에서는 `failNext('UNKNOWN')`으로 소비자 안전 분기를 직접 검증하고, 실제 에러 객체의 분류는 `ethers-error.spec.ts`와 어댑터 스펙에서 100% 검증한다. (AGENTS.md §2-2 단순함 우선 원칙)

### Q2. Node 소켓 코드 목록을 어디까지 넣을까

- **결정: `ECONNREFUSED` · `ECONNRESET` · `ENOTFOUND` · `EAI_AGAIN` · `EPIPE` · `ETIMEDOUT` 6종 확정.**
  감사가 지목한 3종에 실무 빈발 3종을 더해 `CHAIN_UNREACHABLE`로 분류한다. 누락된 소켓 코드가 발생하더라도 `default: UNKNOWN`으로 떨어져 파괴적이지 않다.

### Q3. `CALL_EXCEPTION` 의 `data` 판정을 얼마나 엄격히 할까

- **결정: A안 (`pickErrorString(error, 'data')?.startsWith('0x') ?? false`).**
  `0x`로 시작하는 hex 문자열이 있을 때만 컨트랙트의 명시적 되돌림(`REVERTED`)으로 판정한다. 빈 `0x`도 노드가 되돌림으로 답한 것이므로 `REVERTED`로 취급한다. 데이터가 없거나 형식이 다르면 모두 `UNKNOWN`으로 보낸다.

---

> ⛔ **여기서 멈춘다.** 계획서 확인 후 사용자 허락을 받아 코드 작업을 시작한다.
