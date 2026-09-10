# [S15P21A503-441] mapEthersError 중복 구현을 단일 모듈로 합치기 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-441](https://ssafy.atlassian.net/browse/S15P21A503-441) — `[BE] mapEthersError 중복 구현을 단일 모듈로 합치기` |
| **브랜치** | `refactor/S15P21A503-441-unify-ethers-error-mapping` (기준 `9aaf301` — 452·454·459 머지 후) |
| **담당** | 이예준 · SP 2 · 우선순위 High · 레이블 `BE` |
| **에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| **후속** | 이 티켓이 [442](https://ssafy.atlassian.net/browse/S15P21A503-442) `체인 실패 분류에 UNKNOWN 도입` 을 막고 있다 (`blocks`) |

### 완료 기준 (티켓 원문)

> 두 어댑터가 같은 분류 모듈을 쓰고 **동작이 바뀌지 않는다**(기존 테스트가 그대로 통과).
> 감사 계획서 §7 1단계의 선행 작업이다.

🔴 **이 티켓은 동작을 바꾸지 않는다.** 분류 규칙을 고치는 것은 442 다.
합치기와 규칙 변경을 한 커밋에 섞으면 리뷰어가 **무엇이 바뀌었는지 볼 수 없다**
(git-convention: "포맷만 바뀐 diff 를 기능 변경과 섞지 않는다").

---

## §1. 왜 먼저 합쳐야 하는가

442 가 고칠 것은 **분류 규칙 하나**인데, 지금 그 규칙이 **두 파일에 문자 단위로 복제**돼 있다.
한쪽만 고치면 다른 쪽이 그대로 남고, **그 상태를 잡아 줄 테스트가 없다** — 두 스펙이 각자 자기
어댑터만 보기 때문이다.

감사가 근본 원인 A 로 묶은 🔴 8건이 이 함수 하나에서 나온다. 고치기 전에 **고칠 자리를 하나로** 만든다.

---

## §2. 현재 상태 — 무엇이 얼마나 같은가

### 2-1. 두 구현이 문자 단위로 같다

`rpc-admin-tx.adapter.ts:81-116` 과 `rpc-relayer-tx.adapter.ts:68-103`.

```ts
// 양쪽에 같은 함수가 있다 (이름·본문 동일)
function pick(error: unknown, key: string): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
```

```ts
// switch 도 같다. 다른 것은 생성하는 오류 클래스뿐이다.
  switch (code) {
    case 'INSUFFICIENT_FUNDS':          → 'INSUFFICIENT_GAS_FUNDS'
    case 'NETWORK_ERROR':
    case 'SERVER_ERROR':
    case 'TIMEOUT':                     → 'CHAIN_UNREACHABLE'
    case 'NONCE_EXPIRED':
    case 'REPLACEMENT_UNDERPRICED':     → 'NONCE_CONFLICT'
    default:                            → 'REVERTED'      // ← 442 가 고칠 자리
  }
```

`detail` 을 뽑는 우선순위(`reason` → `shortMessage` → `message`)도 같다.

### 2-2. 실패 타입 유니온도 같다

| 파일 | 타입 | 값 |
|---|---|---|
| `be/src/clients/chain/admin-tx.port.ts:218` | `AdminTxFailure` | `REVERTED` · `INSUFFICIENT_GAS_FUNDS` · `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` |
| `be/src/clients/chain/relayer-tx.port.ts:157` | `RelayerTxFailure` | **같은 4종** |

오류 클래스도 이름(`this.name`)과 타입만 다르고 생성자 모양이 같다.

### 2-3. 호출부는 셋 + 둘

| 파일 | 호출 위치 |
|---|---|
| `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts` | `:300` · `:321` · `:410` |
| `be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts` | `:244` · `:264` |

두 `mapEthersError` 는 **모듈 밖으로 export 돼 있고 각자의 스펙이 직접 import 한다**
(`rpc-admin-tx.adapter.spec.ts:7`, `rpc-relayer-tx.adapter.spec.ts:2`).

---

## §3. 무엇을 할 것인가

### 3-1. 새 파일 `be/src/clients/chain/adapters/ethers-error.ts`

분류만 하고 **오류 객체는 만들지 않는다.** 그래야 양쪽 어댑터가 자기 오류 클래스를 쓸 수 있다.

```ts
/** 체인 전송 실패의 분류. 두 포트의 실패 유니온이 이것과 같은 값을 쓴다. */
export type ChainTxFailure =
  | 'REVERTED'
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'
  | 'NONCE_CONFLICT';

export interface ClassifiedEthersError {
  failure: ChainTxFailure;
  detail?: string;
}

export function classifyEthersError(error: unknown): ClassifiedEthersError;
```

- `pick(error, key)` 도 이 파일의 파일 내부 헬퍼(private)로 옮긴다(두 어댑터 파일에서 중복 제거).
- `switch (code)` 분류 로직과 `detail` 추출 우선순위(`reason` → `shortMessage` → `message`)를 그대로 이관한다.

### 3-2. 두 어댑터 — `mapEthersError` 를 래퍼로 남긴다

```ts
// rpc-admin-tx.adapter.ts
export function mapEthersError(error: unknown): AdminTxError {
  const { failure, detail } = classifyEthersError(error);
  return new AdminTxError(failure, detail);
}
```

```ts
// rpc-relayer-tx.adapter.ts
export function mapEthersError(error: unknown): RelayerTxError {
  const { failure, detail } = classifyEthersError(error);
  return new RelayerTxError(failure, detail);
}
```

**이름과 시그니처를 유지하는 이유**: 호출부 5곳과 스펙 2개가 그대로 돈다.
이 티켓에서 바뀌는 것은 **분류 로직의 위치 하나**여야 한다.

### 3-3. 등가성 검증 전용 스펙 `ethers-error.spec.ts` 신설

지금까지 "두 구현이 같다" 를 **손으로** 유지해 왔고 그것을 확인하는 장치가 없었다.
합친 뒤에도 누군가 한쪽에 특수한 케이스를 넣으면 다시 갈라진다.

기존 두 스펙 파일(`rpc-admin-tx.adapter.spec.ts`, `rpc-relayer-tx.adapter.spec.ts`)은 **단 한 줄도 수정하지 않고(diff 0줄 유지)**,
신규 파일 `be/src/clients/chain/adapters/ethers-error.spec.ts`에 **두 래퍼가 모든 케이스에서 완전히 동일하게 분류하는지**를 검증하는 등가성 테스트를 배치한다.

```ts
// be/src/clients/chain/adapters/ethers-error.spec.ts
import { mapEthersError as mapAdmin } from './rpc-admin-tx.adapter';
import { mapEthersError as mapRelayer } from './rpc-relayer-tx.adapter';

describe('ethers-error equivalence', () => {
  const testCases = [
    { code: 'INSUFFICIENT_FUNDS', message: 'insufficient funds' },
    { code: 'NETWORK_ERROR', message: 'connection error' },
    { code: 'SERVER_ERROR', message: 'internal error' },
    { code: 'TIMEOUT', message: 'timeout' },
    { code: 'NONCE_EXPIRED', message: 'nonce too low' },
    { code: 'REPLACEMENT_UNDERPRICED', message: 'replacement fee too low' },
    { code: 'CALL_EXCEPTION', reason: 'revert reason' },
    { code: 'UNKNOWN_CODE', shortMessage: 'unknown' },
    new Error('plain error'),
    null,
    undefined,
  ];

  it.each(testCases)('입력 %p 에 대해 두 어댑터 래퍼가 동일한 failure와 detail을 산출한다', (input) => {
    const adminRes = mapAdmin(input);
    const relayerRes = mapRelayer(input);

    expect(adminRes.failure).toBe(relayerRes.failure);
    expect(adminRes.detail).toBe(relayerRes.detail);
  });
});
```

### 3-4. 변경 대상 파일 및 커밋 계획 (codex-work-rule 준수)

| 파일 | 구분 | 작업 내용 |
|---|---|---|
| `be/src/clients/chain/adapters/ethers-error.ts` | **NEW** | `ChainTxFailure`, `ClassifiedEthersError`, `classifyEthersError`, `pick` 단일 구현 |
| `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts` | **MODIFY** | 중복 `pick` 및 `switch` 로직 제거, `classifyEthersError` 호출 래퍼로 축소 |
| `be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts` | **MODIFY** | 중복 `pick` 및 `switch` 로직 제거, `classifyEthersError` 호출 래퍼로 축소 |
| `be/src/clients/chain/adapters/ethers-error.spec.ts` | **NEW** | 두 어댑터 래퍼 간 등가성 검증 테스트 (기존 스펙 무변경 불변식 보장) |
| `docs/plan/backend/S15P21A503-441-unify-ethers-error-mapping.md` | **NEW** | 본 계획서 |
| `docs/result/backend/S15P21A503-441-unify-ethers-error-mapping.md` | **NEW** | 결과 문서 |

- **커밋 메시지 계획**:
  ```text
  refactor: [S15P21A503-441] mapEthersError 중복 구현을 ethers-error 모듈로 단일화
  ```
- **`git add` 대상 파일 목록**:
  ```text
  be/src/clients/chain/adapters/ethers-error.ts
  be/src/clients/chain/adapters/ethers-error.spec.ts
  be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts
  be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts
  docs/plan/backend/S15P21A503-441-unify-ethers-error-mapping.md
  docs/result/backend/S15P21A503-441-unify-ethers-error-mapping.md
  ```

---

## §4. 🔴 함정과 대응

### 4-1. 이 티켓의 위험은 "조용히 동작이 바뀌는 것" 하나뿐이다

순수 이동이므로 컴파일만 통과하면 대체로 맞다. 그런데 **`default:` 하나만 잘못 옮겨도**
442 가 고치려는 바로 그 결함이 다른 모양으로 남는다. 그래서 검증의 중심을 **기존 테스트가
한 건도 바뀌지 않고 통과하는 것**에 둔다.

기존 스펙이 이미 조밀하다.

| 스펙 | 무엇을 보나 |
|---|---|
| `rpc-admin-tx.adapter.spec.ts:53-111` | 코드별 분류 표 · `default` 폴백 3종 · `detail` 우선순위 3단 |
| `rpc-relayer-tx.adapter.spec.ts:5-32` | 코드별 분류 4건 |

**두 스펙 파일은 이 티켓에서 절대 수정하지 않는다(diff 0줄).** 수정하면 "동작이 안 바뀌었다" 는 근거가 사라진다.
등가성 테스트는 §3-3 대로 신규 파일 `ethers-error.spec.ts`에 독립 분리하여 기존 스펙의 무변경 불변식을 보존한다.

### 4-2. 포트의 유니온을 건드리지 않는다

`ChainTxFailure` 를 만들면 `AdminTxFailure = ChainTxFailure` 로 별칭 처리하고 싶어진다.
**하지 않는다.**

- `admin-tx.port.ts` 가 `adapters/` 를 import 하게 되어 **포트가 어댑터에 의존**한다. depcruise 규칙이
  금지하는 방향(`modules|indexer → clients/*/adapters`)은 아니지만 포트-어댑터 역전 위험이 생긴다.
- 유니온을 한 곳으로 모으는 것은 **442 가 `UNKNOWN` 을 넣을 때** 함께 판단하는 것이 맞다.

지금은 값이 같은 세 유니온이 공존한다. 그 중복은 **442 까지 의도적으로 남긴다** — §6 Q1.

### 4-3. `develop` 기준 브랜치 최신 상태 확인

현재 브랜치 기준 커밋은 **`9aaf301`** (MR !333: 452·454·459 머지 완료 시점)이다.
- 452·454 머지로 `rpc-chain.adapter.ts`의 `deployedChecks` 및 `INDEXER_START_BLOCK` 가드가 develop에 반영 완료되었다.
- 441 대상 파일인 `rpc-admin-tx.adapter.ts`와 `rpc-relayer-tx.adapter.ts`의 라인과 구조를 실사한 결과, `mapEthersError`와 `pick`의 위치(`81-116`, `68-103`) 및 시그니처가 정확히 온전함을 확인하였다.
- 따라서 이전 커밋(`50830ca`) 대비 충돌 가능성이나 코드 드리프트 위험은 없다.

---

## §5. 검증

**순수 리팩터의 검증은 "새 테스트가 통과한다" 가 아니라 "옛 테스트가 안 바뀌고 통과한다" 다.**

| # | 단계 | 검증 명령 | 기대 결과 |
|---|---|---|---|
| **1** | 기존 스펙 무변경 통과 | `pnpm --filter be test be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts be/src/clients/chain/adapters/rpc-relayer-tx.adapter.spec.ts` | 32 passed, 0 failed |
| **2** | 기존 스펙 diff 0줄 검증 | `git diff be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts be/src/clients/chain/adapters/rpc-relayer-tx.adapter.spec.ts` | 출력 없음 (0줄 변경) |
| **3** | 등가성 검증 | `pnpm --filter be test be/src/clients/chain/adapters/ethers-error.spec.ts` | 모든 입력에 대해 admin/relayer 분류 결과 동일 통과 |
| **4** | 중복 소멸 확인 | `git grep -c "case 'NONCE_EXPIRED'" be/src` | 정확히 **1** (이전은 2) |
| **5** | 변이 — 옮긴 분류가 진짜 그 자리인가 | 새 모듈의 `INSUFFICIENT_FUNDS` 분기를 임시 주석 처리 후 1번 테스트 실행 | **양쪽 스펙이 함께** 실패 (합침 전에는 한쪽만 깨짐) |
| **6** | 전체 백엔드 회귀 | `pnpm test` | 전체 테스트 스위트 통과 |
| **7** | 모듈 경계 검사 | `pnpm depcruise` | violations 0 |
| **8** | 정적 검사 (MR 직전 1회) | `pnpm lint` · `pnpm typecheck` | 오류 0 |

**5번이 이 티켓의 값을 보여 준다.** 합치기 전에는 한쪽 분기를 지워도 다른 쪽 스펙이 통과했다.
합친 뒤에는 양쪽이 함께 깨진다 — 그것이 "고칠 자리가 하나가 됐다" 는 뜻이다.

---

## §6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| **분류 규칙 변경 (`default:` → `UNKNOWN` 등)** | 442 다. 이 티켓은 동작 무변경이 완료 기준이다 |
| **`AdminTxFailure`·`RelayerTxFailure` 를 `ChainTxFailure` 로 별칭** | §4-2 (포트-어댑터 의존 방지 및 442 이관) |
| **기존 두 스펙 파일 수정** | 무변경 통과가 유일한 근거다 (§4-1) |
| **`mapEthersError` 이름 변경·호출부 정리** | 호출부 5곳이 바뀌면 diff 에서 리팩터가 안 보인다 |
| **`isAlreadyKnown` 등 다른 오류 판별 함수 통합** | 중복이 아니다. 관련 없는 코드를 건드리지 않는다(AGENTS.md §2-3) |

---

## §7. 열린 질문

### Q1. 세 유니온(`ChainTxFailure`·`AdminTxFailure`·`RelayerTxFailure`)을 지금 합칠까

- **결정: 아니오.** 값이 같은 유니온이 셋 공존하는 상태를 442 까지 남긴다.
  442 가 `UNKNOWN` 을 넣을 때 세 곳을 함께 보게 되고, 그때 별칭으로 묶을지 판단하는 것이 맞다.
- 반론도 있다 — 442 에서 셋을 다 고치는 것을 잊으면 타입 불일치로 컴파일이 깨진다.
  **그건 조용한 실패가 아니므로** 지금 합치지 않아도 안전하다.

### Q2. `mapEthersError` 를 두 어댑터에 래퍼로 남길까, 호출부를 `classifyEthersError` 로 바꿀까

- **결정: 래퍼로 남긴다.** 호출부 5곳과 스펙 2개가 무변경이고, 이 티켓의 diff 가
  "로직이 한 파일로 이동" 하나로 읽힌다.

### Q3. 등가성 테스트는 어디에 배치할 것인가

- **결정: 신규 파일 `ethers-error.spec.ts`에 배치한다.**
  기존 두 어댑터 스펙 파일을 수정하면 "기존 테스트가 전혀 바뀌지 않고 통과했다"는 불변식(diff 0줄)이 깨진다.
  새 파일에 두 어댑터 래퍼의 등가성을 단정함으로써, 기존 스펙 무변경을 100% 보장하고 두 어댑터 간 동작 일치를 엄격히 증명한다.

---

> ⛔ **여기서 멈춘다.** 계획서 확인 후 사용자 허락을 받아 코드 작업을 시작한다.
