# S15P21A503-472 · 견적 RPC 왕복과 응답 이중 직렬화 축소

| | |
|---|---|
| **티켓** | [S15P21A503-472](https://ssafy.atlassian.net/browse/S15P21A503-472) |
| **브랜치** | `refactor/S15P21A503-472-quote-rpc-roundtrips` (base `develop` = `9421b5d`) |
| **담당** | 이예준 · SP 2 · Low · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **완료 기준** | 견적·배당률 조회의 **RPC 왕복 수가 줄고** 응답 직렬화가 한 번만 일어난다. 기존 응답 형태가 바뀌지 않음을 e2e 로 확인한다 |
| **출처** | 감사 BET-14 (🔵) · CHN-10 (🟠) · CMN-17 (🔵) |

---

## 1. 🔴 묶인 세 항목의 방향이 서로 다르다 — 그대로 다 하면 안 된다

티켓은 세 감사 항목을 *"같은 축"* 으로 묶었다. 조사해 보니 **축이 같지 않다.**

| 항목 | 감사 심각도 | 감사의 권고 | 완료 기준과의 관계 |
|---|---|---|---|
| **BET-14** 견적 RPC 2회 | 🔵 | (제시 없음) | ✅ 왕복을 줄인다 |
| **CHN-10** 배당률 N콜 | 🟠 | `batchMaxCount: 10` | 🔴 **왕복이 오히려 는다** |
| **CMN-17** 이중 직렬화 | 🔵 | **"그대로 두는 쪽을 권한다"** | 🔴 감사가 반대한다 |

### 🔴 CHN-10 의 권고는 완료 기준과 반대 방향이다

감사가 권한 1번 안은 `JsonRpcProvider` 의 `batchMaxCount` 를 낮추는 것이고, 감사 스스로
**"대가는 왕복 횟수"** 라고 적었다. 목적이 다르기 때문이다.

- 완료 기준이 원하는 것: **왕복을 줄인다** (성능)
- CHN-10 이 막으려는 것: **배치가 통째로 거절돼 배당률이 사라진다** (가용성)

둘은 **맞바꾸는 관계**다. 공개 Amoy RPC 중 배치 크기를 10~20 으로 제한하는 곳이 흔하고,
지금은 목록 20건 × 선택지 3개 = `eth_call` 60건이 **한 POST** 로 나가 거절될 수 있다.
거절되면 장애는 아니지만 **목록의 배당률이 통째로 사라진다.**

감사의 2번 안(포트에 묶음 조회 추가)은 감사 스스로 **"모양만 바뀌고 실익이 없다"** 고
적었다 — 컨트랙트에 묶음 view 가 없어 어댑터가 여전히 N콜을 한다. 실익을 내려면
`previewOddsMany` 나 Multicall3 가 필요하고, 그건 **블록체인 파트 작업**이다.

### 🔴 CMN-17 은 감사가 하지 말라고 한 항목이다

> 정확성 문제는 없다. … 정 아끼려면 `JSON.stringify` 결과를 `res.type('json').send()` 로
> 직접 보내는 방법이 있으나 **인터셉터가 응답 객체를 직접 만지게 되어 복잡도가 는다.
> 지금 규모에서는 그대로 두는 쪽을 권한다.**

심각도 🔵 이고, 고치면 전역 인터셉터가 Express 응답 객체를 직접 다루게 된다. **모든 API 가
지나가는 자리**라 잘못되면 전면 장애다. CLAUDE.md §2-2 *"문제를 푸는 최소한의 코드"* 와도
어긋난다.

---

## 2. 그래서 무엇을 할 것인가 — 셋 중 하나만 한다

### ✅ 한다: BET-14 — 견적의 RPC 2회를 1회로

```ts
// bets.service.ts — 지금
const blockNumber = await this.chain.getLatestBlockNumber();   // RPC ①
const preview = await this.chain.previewOdds(…, blockNumber);  // RPC ②
```

**①이 존재하는 이유는 "한 응답의 모든 선택지가 같은 블록을 보게" 하기 위해서다**
(`rpc-chain.adapter.ts:184`). 그런데 **견적은 선택지 하나만 묻는다.** 맞출 상대가 없다.
게다가 그 블록 번호는 **응답에 나가지도 않는다** (견적 DTO 에 `blockNumber` 없음).

그래서 `blockTag` 를 `bigint | 'latest'` 로 넓히고 견적이 `'latest'` 를 넘긴다.
**왕복 2회 → 1회.**

⚠️ 포트를 넓히는 것이 비용이다. 다만 포트가 `blockTag` 에 기본값을 두지 않은 이유
(*"시점을 고르는 것이 이 조회의 절반이므로 호출자가 밝히게 한다"*)를 **깨지 않는다** —
`'latest'` 는 호출자가 시점을 **명시하는** 값이지 생략하는 값이 아니다.

목록 경로(`fetchOdds`)는 **지금처럼 블록을 고정한다** — 거기서는 선택지들이 같은 블록을
봐야 한다는 이유가 살아 있다.

### ❌ 안 한다: CHN-10 — 별도 판단이 필요하다

가용성과 성능을 맞바꾸는 결정이라 **이 티켓의 완료 기준만으로 정할 수 없다.** 판단에
필요한 사실(운영 RPC 가 알케미이고 배치 제한이 어떤지)을 나는 갖고 있지 않다.

§5 에 근거와 함께 남기고 **별도 티켓으로 올린다.**

### ❌ 안 한다: CMN-17 — 감사의 권고를 따른다

§1 의 이유. **§5 에 적어 다음 사람이 "왜 안 했나" 를 묻지 않게 한다.**

---

## 3. 🔴 완료 기준을 전부 채우지 못한다

솔직하게 적는다.

| 완료 기준 | 상태 |
|---|---|
| 견적·배당률 조회의 RPC 왕복 수가 줄고 | **절반만** — 견적은 준다(2→1). 배당률(목록)은 안 건드린다 |
| 응답 직렬화가 한 번만 일어난다 | ❌ **안 한다** (감사가 반대) |
| 기존 응답 형태가 바뀌지 않음을 e2e 로 확인 | ✅ 한다 |

**이대로 진행해도 될지 확인이 필요하다** (§6).

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 왕복 감소 실측 | 견적 스펙에서 `getLatestBlockNumber` 호출 수가 **0**, `previewOdds` 가 **1** 임을 단언 |
| ② 🔴 응답 형태 불변 | e2e 로 견적 응답 본문을 전후 대조 — **완료 기준이 명시한 검증이다** |
| ③ 목록 경로 무변경 | `fetchOdds` 가 여전히 블록을 고정하는지 스펙으로 확인 |
| ④ 회귀 | `pnpm --filter be test` · `test:e2e` |
| ⑤ 린트·타입체크·경계 | MR 직전 1회 + `depcruise` |

기존 스펙(`bets.service.spec.ts:180-199`)이 *"요청당 한 번만 묻는다"* 를 `previewOdds`
호출 수로만 잠그고 있다 — 감사가 지적한 그 빈틈을 ①이 메운다.

---

## 5. 하지 않을 것 — 별도 티켓으로 올릴 것

- **CHN-10 (배당률 N콜)** — 가용성 ↔ 성능 맞바꿈이라 별도 판단이 필요하다. 근본 해법
  (`previewOddsMany` · Multicall3)은 **블록체인 파트**다
- **CMN-17 (이중 직렬화)** — 감사가 반대했고 전역 인터셉터를 만지는 위험이 이득보다 크다
- **BET-15** (`placeBet` 트랜잭션 옵션) — 인접 항목이지만 이 티켓이 아니다

---

## 6. 열린 질문

**§3 의 완료 기준 미달을 받아들일까?**

| | |
|---|---|
| **권고** | 받아들이고 BET-14 만 한다. CHN-10·CMN-17 은 근거를 적어 별도 티켓으로 올린다 |
| 대안 | CHN-10 의 `batchMaxCount: 10` 까지 넣는다 — 배당률이 사라지는 사고는 막지만 **왕복이 늘어** 완료 기준의 문구와는 더 어긋난다 |

**티켓이 세 감사 항목을 묶은 것이 무리였다고 본다.** 하나는 방향이 반대고 하나는 감사가
반대한 것이라, 셋을 다 하면 *"완료 기준을 채웠다"* 가 아니라 *"감사를 거슬렀다"* 가 된다.

- **결정**: 권고안대로 **BET-14(견적 RPC 2회→1회 단축)만 집중 구현**하고, CHN-10(배당률 배치)과 CMN-17(이중 직렬화)은 감사 권고 및 아키텍처 안전성을 위해 이번 변경 범위에서 제외한다.

---

## 7. 변경 대상 파일

| 파일 경로 | 변경 유형 | 설명 |
|---|---|---|
| `docs/plan/backend/S15P21A503-472-quote-rpc-and-serialization.md` | `NEW` | 작업 계획서 (본 문서) |
| `be/src/clients/chain/chain.port.ts` | `MODIFY` | `previewOdds`의 `blockTag` 타입을 `bigint | 'latest'`로 확장 |
| `be/src/clients/chain/adapters/rpc-chain.adapter.ts` | `MODIFY` | `previewOdds`에서 `'latest'` 지원하도록 어댑터 수정 |
| `be/src/clients/chain/adapters/mock-chain.adapter.ts` | `MODIFY` | 목 어댑터의 `previewOdds` 타입 시그니처 동기화 |
| `be/src/modules/bets/bets.service.ts` | `MODIFY` | 견적 조회(`getQuote`) 시 불필요한 `getLatestBlockNumber` 호출 제거하고 `'latest'` 전달 |
| `be/src/modules/bets/bets.service.spec.ts` | `MODIFY` | 견적 조회 시 RPC 호출 횟수 단언 검증 추가 |
| `docs/result/backend/S15P21A503-472-quote-rpc-and-serialization.md` | `NEW` | 작업 결과 문서 |

---

## 8. 커밋 계획

`git-convention` 및 `codex-work-rule` 에 따라 명시적 커밋을 진행한다.

- **브랜치**: `refactor/S15P21A503-472-quote-rpc-roundtrips`
- **커밋 메시지**:
  ```text
  refactor: [S15P21A503-472] 단일 선택지 견적 조회 시 블록 조회 생략으로 RPC 왕복 단축
  ```
- **스테이징 계획**:
  ```bash
  git add docs/plan/backend/S15P21A503-472-quote-rpc-and-serialization.md
  git add be/src/clients/chain/chain.port.ts
  git add be/src/clients/chain/adapters/rpc-chain.adapter.ts
  git add be/src/clients/chain/adapters/mock-chain.adapter.ts
  git add be/src/modules/bets/bets.service.ts
  git add be/src/modules/bets/bets.service.spec.ts
  git add docs/result/backend/S15P21A503-472-quote-rpc-and-serialization.md
  ```
