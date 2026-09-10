# [S15P21A503-441] mapEthersError 중복 구현을 단일 모듈로 합치기 — 결과 문서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-441](https://ssafy.atlassian.net/browse/S15P21A503-441) — `[BE] mapEthersError 중복 구현을 단일 모듈로 합치기` |
| **브랜치** | `refactor/S15P21A503-441-unify-ethers-error-mapping` (기준 `9aaf301`) |
| **계획서** | [`docs/plan/backend/S15P21A503-441-unify-ethers-error-mapping.md`](../../plan/backend/S15P21A503-441-unify-ethers-error-mapping.md) |
| **담당** | 이예준 · SP 2 · 우선순위 High |
| **에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| **해제하는 것** | [442](https://ssafy.atlassian.net/browse/S15P21A503-442) `체인 실패 분류에 UNKNOWN 도입` (`blocks`) |

> **한 줄 결과** — 두 어댑터에 문자 단위로 복제돼 있던 실패 분류를 한 모듈로 합쳤다.
> **두 어댑터에서 55줄이 사라지고 15줄이 들어왔다.** 동작은 바뀌지 않았고,
> 그 근거는 **기존 두 스펙 파일이 diff 0줄로 통과한다는 것**이다.

---

## §0 이 티켓의 성격 — 먼저 짚을 것

**동작을 바꾸지 않는 것이 완료 기준이다.** 분류 규칙(특히 `default: → REVERTED`)이 틀렸다는 것은
감사가 이미 지적했지만, 고치는 것은 442 다.

왜 나눴는가. 지금 그 규칙이 **두 파일에 복제**돼 있어서, 합치기와 규칙 변경을 한 커밋에 넣으면
diff 에 "옮긴 것" 과 "바꾼 것" 이 섞인다. 리뷰어가 **무엇이 바뀌었는지 볼 수 없다**
(git-convention: *"포맷만 바뀐 diff 를 기능 변경과 섞지 않는다"*).

그래서 이 문서의 검증 절(§3)은 **"새 테스트가 통과한다" 가 아니라 "옛 테스트가 안 바뀌고 통과한다"** 를 중심에 둔다.

---

## §1 구조 — 무엇이 어디로 갔나

```
be/src/clients/chain/adapters/
├── ethers-error.ts          [NEW]  분류 단일 구현 · pickErrorString · ChainTxFailure
├── ethers-error.spec.ts     [NEW]  등가성 25건
├── rpc-admin-tx.adapter.ts  [MOD]  −37 +?  → mapEthersError 가 래퍼로
└── rpc-relayer-tx.adapter.ts[MOD]  −33 +?  → 같음
```

두 어댑터 합계 **+15 / −55**. 순감 40줄이 곧 없어진 복제다.

### 무엇이 복제였나

| 대상 | 상태 |
|---|---|
| `pick(error, key)` 헬퍼 | 이름·본문까지 동일 |
| `switch (code)` 분류 | 케이스·순서·`default` 동일 |
| `detail` 우선순위 (`reason` → `shortMessage` → `message`) | 동일 |
| **다른 것** | 생성하는 오류 클래스 하나뿐 (`AdminTxError` / `RelayerTxError`) |

---

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 분류만 하고 오류 객체는 만들지 않는다

```ts
export function classifyEthersError(error: unknown): ClassifiedEthersError
```

두 어댑터가 각자 `AdminTxError` · `RelayerTxError` 를 던져야 한다. 그 둘은 **값이 같은 유니온**을
쓰지만 서로 다른 타입이라, 공유 모듈에서 하나를 고를 수 없다. 그래서 경계를
`{ failure, detail }` 로 잡고 예외 인스턴스는 호출자가 씌운다.

```ts
// rpc-admin-tx.adapter.ts
export function mapEthersError(error: unknown): AdminTxError {
  const { failure, detail } = classifyEthersError(error);

  return new AdminTxError(failure, detail);
}
```

**`mapEthersError` 라는 이름과 시그니처를 유지했다.** 호출부 5곳(`:300`·`:321`·`:410` + `:244`·`:264`)과
스펙 2개가 그대로 돈다. 이 티켓의 diff 가 *"분류 로직이 한 파일로 이동"* 하나로 읽혀야 하기 때문이다.

### 2-2. 🔴 계획서에서 달라진 것 — `pick` 을 export 했다

계획서 §3-1 은 `pick` 을 새 모듈의 **파일 내부(private) 헬퍼**로 옮긴다고 적었다.
착수해 보니 그럴 수 없었다.

**`rpc-admin-tx.adapter.ts` 의 `isAlreadyKnown` 이 분류와 별개로 `pick` 을 세 번 쓴다**
(`:115` `:117` `:118`). 그것까지 옮기면 이 티켓의 범위를 넘고, 남겨 두면 `pick` 이 다시 두 곳에 존재한다.

→ **`pickErrorString` 이라는 이름으로 export 하고 관리자 어댑터가 import 한다.**

```ts
// rpc-admin-tx.adapter.ts
// `pick` 으로 별칭한다 — `isAlreadyKnown` 의 본문을 건드리지 않기 위해서다.
import { classifyEthersError, pickErrorString as pick } from './ethers-error';
```

**별칭을 쓴 이유**: `isAlreadyKnown` 본문 3줄이 byte 단위로 그대로 남는다. 이름을 바꿨다면
그 함수도 diff 에 들어와 "이 티켓이 무엇을 건드렸나" 가 흐려진다.
모듈 밖 이름은 `pick` 처럼 막연하면 안 되므로 export 이름만 구체적으로 지었다.

| | 계획서 | 실제 |
|---|---|---|
| `pick` 위치 | 새 모듈 private | 새 모듈에서 **export** |
| 관리자 어댑터 | `pick` 삭제 | `pickErrorString as pick` 로 import (본문 무변경) |
| 릴레이어 어댑터 | `pick` 삭제 | 삭제 (쓰는 곳이 분류뿐이었다) |

결과는 계획서의 목표와 같다 — **`pick` 구현이 저장소에 하나만 남는다.**

### 2-3. 세 유니온을 합치지 않았다 (계획서 Q1)

`ChainTxFailure` 를 만들었지만 `AdminTxFailure` · `RelayerTxFailure` 는 **그대로 뒀다.**
별칭으로 묶으면 `admin-tx.port.ts` 가 `adapters/` 를 import 하게 되어 **포트가 어댑터에 의존**한다.

값이 같은 유니온 셋이 공존하는 상태를 442 까지 남긴다. 그 대신 새 모듈에 경고를 적었다.

```ts
 * ⚠️ 값을 늘리면 두 포트의 유니온도 함께 늘려야 한다. 빠뜨리면 컴파일이 깨진다 —
 * 조용한 실패가 아니라서 지금은 그것으로 충분하다.
```

---

## §3 검증 결과

계획서 §5 의 7단계를 모두 실행했다.

| # | 단계 | 결과 |
|---|---|---|
| **1** | **기존 스펙 무변경 통과** | ✅ `rpc-admin-tx.adapter.spec.ts` · `rpc-relayer-tx.adapter.spec.ts` **diff 0줄**, 전부 통과 |
| **2** | 등가성 | ✅ 신규 **25건** |
| **3** | 중복 소멸 | ✅ `case 'NONCE_EXPIRED':` 를 가진 프로덕션 파일 **2 → 1** |
| **4** | **변이 — 합침이 성립하는가** | ✅ 아래 §3-1 |
| **5** | 회귀 `pnpm test` | ✅ shared **51** · be 단위 **869** · e2e **705** (29 skipped, 6 todo) |
| **6** | 모듈 경계 `pnpm depcruise` | ✅ violations 0 (273 modules / 1,135 deps) |
| **7** | `pnpm lint` · `pnpm typecheck` | ✅ 0 · 0 |

### 3-1. 🔴 변이 실측 — 이것이 이 티켓의 값이다

새 모듈에서 `INSUFFICIENT_FUNDS` 분기를 지우고 **두 어댑터 스펙을 함께** 돌렸다.

```
● RpcRelayerTxAdapter › mapEthersError › INSUFFICIENT_FUNDS 를 INSUFFICIENT_GAS_FUNDS 로 매핑한다
● mapEthersError › ethers INSUFFICIENT_FUNDS 를 INSUFFICIENT_GAS_FUNDS 로 좁힌다
Tests: 2 failed, 30 passed, 32 total
```

**양쪽이 함께 깨졌다.**

합치기 전에는 그럴 수 없었다. 각 스펙이 **자기 어댑터의 `switch` 만** 보기 때문이다
(`rpc-admin-tx.adapter.spec.ts` 는 `./rpc-admin-tx.adapter` 만, 릴레이어 스펙은 `./rpc-relayer-tx.adapter` 만 import).
한쪽 분기를 지우면 그쪽 스펙만 깨지고 다른 쪽은 초록으로 지나갔다 — **442 가 한쪽만 고쳐도 아무도 모르는 상태**가 정확히 그것이었다.

원복 후 재실행해 통과를 확인했다.

### 3-2. 등가성 스펙을 별도 파일로 둔 이유

분류 표는 기존 두 스펙이 이미 본다. 여기에 같은 표를 세 번째로 옮겨 적으면
**방금 없앤 복제를 테스트 쪽에 다시 만드는 셈**이다. 그래서 `ethers-error.spec.ts` 는
표를 복제하지 않고 **등가성만** 본다.

| 단정 | 무엇을 지키나 |
|---|---|
| 두 래퍼가 같은 `failure`·`detail` 을 낸다 (12입력) | 다시 갈라지는 것 |
| 두 래퍼가 공유 분류기의 결과를 **그대로** 쓴다 (12입력) | 래퍼가 자기 규칙을 갖기 시작하는 것 |
| 오류 클래스는 도메인별로 다르다 | **합친 것은 분류이지 예외 타입이 아니다** |

입력에는 분류되는 코드 6종과 분류되지 않는 경우(`CALL_EXCEPTION` · 미지의 코드 · 순수 `Error` ·
문자열 · `null` · `undefined`)를 함께 넣었다.

---

## §4 아직 안 끝난 것 / 남은 위험

### 4-1. 고치지 않은 것 — 442 의 몫

**분류 규칙은 그대로다.** `default: → REVERTED` 가 여전히 살아 있고, 그것이 감사 근본 원인 A
(🔴 8건)의 실체다. 전송 계층 오류와 공개 RPC 레이트리밋이 *"체인이 거절했다"* 로 굳는 상태는
이 MR 이후에도 그대로다.

새 모듈 주석에 그 사실과 442 를 명시해 뒀다 — **옮긴 코드를 읽는 사람이 "이게 맞는 규칙"이라고
오해하지 않게** 하기 위해서다.

### 4-2. 남은 위험

1. **값이 같은 유니온 셋이 공존한다** (`ChainTxFailure` · `AdminTxFailure` · `RelayerTxFailure`).
   442 가 `UNKNOWN` 을 넣을 때 **셋 다** 고쳐야 한다. 빠뜨리면 컴파일이 깨지므로 조용한 실패는 아니다.
2. **`pickErrorString` 이 export 됐다.** 어댑터 밖에서도 import 할 수 있게 됐지만,
   depcruise 가 `modules|indexer → clients/*/adapters` 를 막고 있어 도메인 코드가 끌어다 쓸 수는 없다.
3. **`isAlreadyKnown` 은 여전히 문자열 매칭이다** (`'already known'` · `'nonce too low'` 등).
   이번에 옮기지 않았고 감사도 별도로 지적하지 않았다. 관련 없는 코드를 건드리지 않는다는 원칙(CLAUDE.md §2-3)을 따랐다.

### 4-3. 실행하지 못한 검증

| 항목 | 상태 |
|---|---|
| 실제 ethers 예외로 분류 확인 | ❌ 스펙은 **모양만 흉내 낸 객체**를 넣는다. 실제 ethers 가 내보내는 오류 모양은 감사 `CHN-02` 의 영역이고 442 가 다룬다 |
| 실체인 전송 실패 재현 | ❌ 하지 않았다. 이 티켓은 동작 무변경이 완료 기준이다 |

### 4-4. 이 티켓에서 하지 않은 것

- 분류 규칙 변경 → [442](https://ssafy.atlassian.net/browse/S15P21A503-442)
- 세 유니온 통합 → 442 에서 함께 판단
- 기존 두 스펙 파일 수정 → **무변경이 근거다**
- `isAlreadyKnown` 등 다른 오류 판별 함수 통합 → 중복이 아니다
