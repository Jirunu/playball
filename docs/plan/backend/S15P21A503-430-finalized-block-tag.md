# [S15P21A503-430] 최종 확정 판정을 `finalized` 블록 태그로 전환 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-430](https://ssafy.atlassian.net/browse/S15P21A503-430) — `[BE] 최종 확정 판정을 finalized 블록 태그 기반으로 전환` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **브랜치** | `feature/S15P21A503-430-finalized-block-tag` |
| **담당** | 이정태 (BE) · 우선순위 High |
| **선행 티켓** | [358](../../result/backend/S15P21A503-358-mint-finality-hard-balance.md) 확정 전환 · [359](../../result/backend/S15P21A503-359-charge-failure-recovery.md) 장애 복구 — **둘 다 `develop` 에 머지됨** |

**완료 기준 (티켓 본문 그대로)**

> 지원 노드에서 `finalized` 기준으로 판정하고, 미지원 노드에서는 기존 확인 수 규칙으로 폴백하며, 해시 불일치는 여전히 `REORGED` 로 판정한다. 358의 기존 스펙이 그대로 통과한다.

**요구사항 (티켓 본문 그대로)**

1. `provider.getBlock('finalized')` 우선. 미지원 노드면 기존 확인 수 규칙으로 **런타임 폴백**한다
2. 지원 여부는 기동 시 1회 판정해 캐시한다
3. 미지원이면 warn 로그를 1회 남긴다
4. **해시 대조는 유지한다**
5. `CHAIN_CONFIRMATIONS` 는 폴백 전용으로 의미가 좁아진다. `.env.example` 주석을 갱신한다

---

## 1. 왜 이 작업이 필요한가

### 1-1. 지금 판정은 우리가 정한 추측이다

[`finality.decision.ts`](../../../be/src/clients/chain/finality.decision.ts) 의 규칙은 한 줄이다.

```ts
const depth = latestBlockNumber - blockNumber;
return depth >= BigInt(facts.confirmations) ? 'FINAL' : 'PENDING';
```

`confirmations` 는 `CHAIN_CONFIRMATIONS` 다. **체인이 준 보증이 아니라 우리가 고른 숫자다.** Polygon PoS 는 메인넷에서 157블록 재조직 전례가 있고 Amoy 는 검증자가 더 적다.

이 판정으로 올린 Hard Balance 는 **인출의 유일한 근거**다. 뒤집힐 블록을 확정으로 읽으면 그 인출이 온체인에서 거절된다 — 원장은 "완료"라고 적혀 있는데 체인에는 토큰이 없다.

### 1-2. `finalized` 는 트레이드오프가 없다

Polygon PoS 는 Aalborg 이후 milestone 기반 **결정적** 최종성을 제공하고, `finalized` 블록 태그가 거기에 매핑된다.

| | 지금 (`CHAIN_CONFIRMATIONS`) | `finalized` 태그 |
|---|---|---|
| 소요 | 5블록 ≈ 5초 / 64블록 ≈ 64초 | **2~5초** |
| 성질 | **확률적** (뒤집힐 수 있다) | **결정적** (검증자 합의) |
| 근거 | 우리가 정한 추측 | 체인이 준 보증 |

**더 빠르면서 더 강하다.** 보통은 둘 중 하나를 골라야 하는데 여기는 아니다.

### 1-3. 359 가 남긴 두 개의 임의 값을 정리한다

359 는 이 티켓을 전제로 스톱갭 두 개를 뒀다.

| 값 | 지금 | 이 티켓 이후 |
|---|---|---|
| `.env.example` Amoy `CHAIN_CONFIRMATIONS=64` | 5블록이 얕아서 올린 값 | 폴백 전용으로 역할 축소 |
| `REORG_WATCH_BLOCKS=500` | 재조직 감시 창. **임의의 값** | §4 열린 질문 — 결정 필요 |

---

## 2. 지금 무엇이 있는가

### 2-1. 확정 판정 계층

```text
be/src/clients/chain/
├── finality.port.ts               FinalityPort 인터페이스 · Finality 4값
├── finality.decision.ts           decideFinality() — 순수 판정 규칙 ★ 대상
├── finality.decision.spec.ts      판정 규칙 단위 테스트
├── finality.module.ts             CHAIN_ADAPTER 로 rpc / mock 바인딩
└── adapters/
    ├── rpc-finality.adapter.ts    실체인 조회 → decideFinality ★ 대상
    └── mock-finality.adapter.ts   심어 둔 값을 그대로 반환
```

조회는 어댑터가 하고 해석은 `decideFinality` 가 한다. **판정 규칙이 한 곳에만 있다** — 이 분리를 이 티켓에서도 유지한다.

### 2-2. `FinalityPort` 소비자는 둘이다

| 소비자 | 쓰는 방식 |
|---|---|
| [`mint-finality.service.ts`](../../../be/src/indexer/mint-finality.service.ts) | `PAID` 충전 줄마다 `check()` → `FINAL` 이면 `COMPLETED` + Hard 반영 |
| [`charge-recovery.service.ts`](../../../be/src/modules/point-transactions/charge-recovery.service.ts) | 감시 창 안의 관측 **블록**마다 `check()` → `REORGED` 면 복구 처방 |

두 번째가 `REORG_WATCH_BLOCKS` 를 쓴다 (`findReorgedBlocks()`, [L486-507](../../../be/src/modules/point-transactions/charge-recovery.service.ts#L486-L507)):

```ts
const floor = head > this.reorgWatchBlocks ? head - this.reorgWatchBlocks : 0n;
const observed = await this.prisma.chainEvent.findMany({
  where: { chainId: this.chainId, blockNumber: { gt: floor } }, ...
});
```

### 2-3. `RpcFinalityAdapter` 에는 단위 테스트가 없다

`JsonRpcProvider` 를 생성자 안에서 URL 로 직접 만들기 때문에 주입할 자리가 없다. 통합 테스트(`.env.test`)는 `CHAIN_ADAPTER=mock` 이라 이 어댑터를 타지 않는다. **이 티켓이 넣는 로직(지원 판정 · 캐시 · 폴백)이 전부 이 어댑터 안에 들어가므로 검증 수단이 필요하다** — §3-4.

---

## 3. 무엇을 할 것인가

### 3-1. 핵심 아이디어 — "확정 경계"라는 한 개의 숫자

두 규칙(`finalized` / 확인 수)을 판정 함수에 둘 다 넣지 않는다. **둘 다 결국 같은 것을 만든다: 이 번호 이하는 확정이라는 경계 하나.**

```text
finalized 지원   →  경계 = getBlock('finalized').number
미지원(폴백)     →  경계 = latest − CHAIN_CONFIRMATIONS
```

`depth >= confirmations` 와 `blockNumber <= latest − confirmations` 는 **정확히 같은 식**이다. 그래서 폴백 경로의 판정 결과가 지금과 한 건도 달라지지 않는다 (완료 기준의 *"358의 기존 스펙이 그대로 통과한다"*).

경계를 구하는 것은 어댑터, 경계와 비교하는 것은 판정 함수. 지금의 역할 분리가 그대로 유지된다.

### 3-2. `finality.decision.ts` — 사실 두 개를 경계 하나로

```ts
export interface FinalityFacts {
  blockNumber: bigint;
  recordedHash: string;
  currentHash: string;
  /** 확정 경계 — 이 번호 이하의 블록은 확정으로 본다 */
  finalityBoundary: bigint;      // ← latestBlockNumber + confirmations 를 대체
}

export function decideFinality(facts: FinalityFacts): Exclude<Finality, 'UNKNOWN'> {
  if (recordedHash.toLowerCase() !== currentHash.toLowerCase()) return 'REORGED';   // 요구사항 4 — 그대로
  return blockNumber <= finalityBoundary ? 'FINAL' : 'PENDING';
}
```

- 해시 우선순위는 **건드리지 않는다.** 이 함수의 가장 중요한 성질이다
- `finality.decision.spec.ts` 는 픽스처를 기계적으로 바꾼다 — `latestBlockNumber: 105n, confirmations: 5` → `finalityBoundary: 100n`. **기대값(FINAL/PENDING/REORGED)은 한 건도 바뀌지 않는다**

> 대안으로 `finalizedBlockNumber` 를 선택 필드로 **추가**하고 함수 안에서 분기할 수도 있다. 그러면 판정 규칙이 둘이 되고, 하나가 틀려도 다른 쪽 테스트가 통과한다. 경계로 접는 쪽을 택한다.

### 3-3. `rpc-finality.adapter.ts` — 지원 판정 · 캐시 · 폴백

```ts
/** null = 아직 판정 안 함. 확정 답을 얻었을 때만 true/false 로 굳는다 */
private finalizedSupported: boolean | null = null;
```

**한 번의 프로브에서 두 값을 함께 묻는다.**

```text
Promise.allSettled([ getBlock('finalized'), getBlockNumber() ])

  finalized 성공            → supported = true,  경계 = finalized.number
  finalized 실패 · latest 성공 → supported = false, 경계 = latest − confirmations,  warn 1회
  둘 다 실패                → 캐시하지 않는다. UNKNOWN
```

🔴 **세 번째 줄이 핵심이다.** 실패를 무조건 "미지원"으로 굳히면, 첫 틱의 일시적 네트워크 오류 하나가 재시작 전까지 결정적 최종성을 영구히 꺼 버린다. 같은 왕복에서 `getBlockNumber()` 가 성공했다는 것이 *"노드에는 닿았고 이 태그만 못 준다"* 의 증거다.

**요구사항 2 의 "기동 시 1회"를 지연 프로브로 읽는다.** 이 어댑터는 `useFactory` 로 만들어져 생성자에서 `await` 할 수 없고, 기동 시점에 노드가 안 떠 있으면 위의 오판이 그대로 일어난다. **의도는 "매 판정마다 시도하지 않는다"** 이고 지연 1회 프로브가 그것을 만족한다. 계획서에 명시해 두고 결과 문서에도 남긴다.

RPC 호출 수 (요구사항 2 의 목적):

| 상태 | 호출 |
|---|---|
| 프로브 1회 | `getBlock('finalized')` + `getBlockNumber()` + `getBlock(n)` = 3 |
| 이후 · 지원 | `getBlock('finalized')` + `getBlock(n)` = 2 (지금과 동일) |
| 이후 · 미지원 | `getBlockNumber()` + `getBlock(n)` = 2 (지금과 동일) |

**정상 상태에서 지금보다 늘지 않는다.**

`UNKNOWN` 이 되는 경우가 하나 늘어난다 — 폴백에서 `latest < confirmations` 라 경계가 음수인 경우(체인이 아주 짧을 때). 지금은 `depth` 가 음수라 `PENDING` 이 나오는데, 새 식에서도 경계를 `0n` 으로 클램프하면 같은 결과다. **클램프한다** — 동작 변화를 만들지 않기 위해서다.

### 3-4. `RpcFinalityAdapter` 단위 테스트 — 생성자에서 provider 를 받는다

지원 판정 · 캐시 · 폴백은 전부 런타임 분기라 테스트 없이 넣으면 **미지원 경로가 실제 미지원 노드를 만나기 전까지 한 번도 실행되지 않는다.**

생성자를 `rpcUrl: string` → `provider: JsonRpcProvider` 로 바꾸고 `finality.module.ts` 가 provider 를 만들어 넘긴다. 자리 하나 옮기는 변경이고, 형제 어댑터(`rpc-chain.adapter.ts` 등)는 **건드리지 않는다** — 이 티켓 범위가 아니다.

새 `rpc-finality.adapter.spec.ts` 가 보는 것:

| 케이스 | 기대 |
|---|---|
| `finalized` 지원 · 경계 이하 | `FINAL` |
| `finalized` 지원 · 경계 초과 | `PENDING` |
| `finalized` 지원 · 해시 불일치 | `REORGED` (요구사항 4) |
| `finalized` 실패 · latest 성공 | 확인 수 규칙으로 폴백 · warn 1회 |
| 미지원 확정 후 2회차 | `getBlock('finalized')` 를 **다시 부르지 않는다** (요구사항 2) |
| 미지원 warn | **한 번만** 찍힌다 (요구사항 3) |
| 둘 다 실패 | `UNKNOWN` · 지원 여부를 캐시하지 **않는다** |
| 다른 체인 ID | `UNKNOWN` (기존 동작) |

### 3-5. 설정 문서 갱신 (요구사항 5)

| 파일 | 변경 |
|---|---|
| `be/src/common/config/env.schema.ts` | `CHAIN_CONFIRMATIONS` 주석 — 확정 판정에서는 폴백 전용이 됨을 명시 |
| `be/.env.example` L19-26 · Amoy 절 | 같은 내용. `finalized` 가 우선이고 이 값은 미지원 노드용임을 적는다 |

> 🔴 **티켓 본문의 *"`CHAIN_CONFIRMATIONS` 는 폴백 전용으로 의미가 좁아진다"* 는 절반만 맞다.**
> 이 값은 [`indexer.service.ts:69`](../../../be/src/indexer/indexer.service.ts#L69) 의 `safeHead` 에도 쓰인다 — 인덱서가 체인 머리보다 몇 블록 뒤에서 따라갈지다. **그쪽은 이 티켓이 건드리지 않으므로 Amoy 64 는 여전히 인덱서 지연 64초로 살아 있다.**
> 주석에 "폴백 전용"이라고만 쓰면 다음 사람이 이 값을 낮춰도 된다고 읽는다. **"확정 판정에서는 폴백 전용, 인덱서 지연은 그대로"** 로 정확히 쓴다. 인덱서 쪽도 `finalized` 로 옮길지는 별도 판단거리라 §6 에 남긴다.

---

## 4. 열린 질문 — `REORG_WATCH_BLOCKS` 를 어떻게 할 것인가

> ✅ **결정: B (폴백 전용으로 축소).** 2026-09-10 사용자 확인. 변수를 남기되 `finalized` 미지원 노드에서만 쓴다.

티켓 본문은 *"그 임시 환경변수를 제거하는 것까지 이 티켓의 범위로 본다"* 라고 적었다. 그런데 요구사항 1 이 **폴백 경로의 존재를 요구**하기 때문에, 그냥 지우면 폴백 노드에서 감시 창이 사라진다. 두 숫자가 원래 다른 것이다.

```text
확정 경계   = "이 아래는 확정이다"          → FINAL/PENDING 판정
감시 하한   = "이 아래는 다시 안 봐도 된다"  → 재조직 재검사 대상
```

`finalized` 지원 노드에서는 **둘이 같다** (결정적이므로 확정된 것은 뒤집히지 않는다). 폴백에서는 **달라야 한다** — 확인 수 규칙은 확률적이라, 이미 `FINAL` 로 찍은 블록도 다시 봐야 하기 때문이다. 359 가 500(확정 깊이 64의 약 7.8배)을 고른 이유가 이것이다.

| | A. 티켓 문자 그대로 | **B. 폴백 전용으로 축소 (권장)** | C. 이번엔 안 건드림 |
|---|---|---|---|
| `REORG_WATCH_BLOCKS` | **삭제** | **유지** — 폴백에서만 쓰임 | 유지 — 지금 그대로 |
| 감시 하한 (지원) | `finalized` 번호 | `finalized` 번호 | `head − 500` (부정확) |
| 감시 하한 (폴백) | `head − CHAIN_CONFIRMATIONS` | `head − REORG_WATCH_BLOCKS` | `head − 500` |
| `FinalityPort` | 메서드 1개 추가 | 메서드 1개 추가 | 변경 없음 |
| 🔴 위험 | **폴백에서 이미 `FINAL` 인 블록을 다시 안 본다** — 359 의 안전망이 사라진다 | 없음. 두 값 모두 폴백 전용이 되어 대칭적 | 지원 노드에서도 창이 임의의 값으로 남는다. 티켓 미완 |

**B 를 권장한다.** `CHAIN_CONFIRMATIONS` 가 "폴백 전용"으로 남는 것과 정확히 같은 취급이고, 두 값이 함께 폴백 절로 내려가 문서가 단순해진다. 티켓이 기대한 *"경계가 체인이 알려주는 정확한 값이 된다"* 는 **지원 노드에서 그대로 달성된다** — 실제로 쓰는 Amoy 가 여기 해당한다.

B 를 택하면 `FinalityPort` 에 메서드 하나를 더한다:

```ts
/** 재조직이 더는 일어날 수 없다고 볼 수 있는 블록 번호(포함). 이 번호 이하는 다시 보지 않는다. */
getReorgWatchFloor(chainId: number): Promise<bigint | null>;   // null = 판정 불가
```

- `charge-recovery.service.ts` 의 `findReorgedBlocks()` 가 `chain.getLatestBlockNumber()` + 뺄셈 대신 이것을 부른다. `null` 이면 지금 조회 실패 때와 같이 **감지를 건너뛴다**
- `MockFinalityAdapter` 는 심어 둔 값을 돌려준다 (기본 `0n` — 전부 감시 대상. 목 체인에는 재조직이 없으므로 비용이 없다)
- 티켓 본문의 *"`FinalityPort` 인터페이스는 바꾸지 않는다"* 는 **359 와의 병렬 진행을 위한 제약이었다. 359 는 이미 머지됐으므로 그 이유가 사라졌다** (`4747048`)
- A 를 택해도 이 메서드는 똑같이 필요하다. 인터페이스 변경 여부는 A·B 를 가르지 않는다

> C 를 택하면 `REORG_WATCH_BLOCKS` 관련 변경을 전부 빼고 §3-2 ~ §3-5 만 한다. 이 경우 티켓 본문의 마지막 문단이 미완으로 남으므로 별도 티켓이 필요하다.

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 판정 규칙이 경계 기반으로 바뀌어도 결과가 같다 | `pnpm --filter be test finality.decision` — 기대값 수정 없이 통과 |
| 2 | 지원 노드에서 `finalized` 로 판정한다 | 새 `rpc-finality.adapter.spec.ts` (§3-4 표) |
| 3 | 미지원 노드에서 확인 수로 폴백한다 | 같은 스펙 · 가짜 provider 가 `finalized` 에만 실패 |
| 4 | 지원 판정이 1회만 일어난다 | 같은 스펙 · `getBlock` 호출 인자 검사 |
| 5 | warn 이 1회만 찍힌다 | 같은 스펙 · `Logger.warn` 스파이 호출 수 |
| 6 | 해시 불일치가 여전히 `REORGED` | 같은 스펙 + 기존 `finality.decision.spec.ts` |
| 7 | 358 의 기존 스펙이 그대로 통과한다 | `pnpm test` — `mint-confirm.integration-spec` · `charge-recovery.integration-spec` · `point-charge.e2e-spec` |
| 8 | 모듈 경계가 깨지지 않았다 | `pnpm depcruise` |
| 9 | 린트 · 타입 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 1회** |

**실체인 검증은 이 티켓에서 하지 않는다.** 통합 테스트는 `CHAIN_ADAPTER=mock` 이고 로컬 hardhat 의 `finalized` 응답은 실제 Amoy 와 다르다. Amoy 왕복 확인은 §6 의 남은 위험으로 넘긴다.

---

## 6. 하지 않을 것

- **`indexer.service.ts` 의 `safeHead` 를 `finalized` 로 바꾸지 않는다.** 인덱서는 확정 전 블록도 읽어야 하는 다른 문제다 (`CHAIN_CONFIRMATIONS` 는 거기서 계속 쓰인다 — §3-5 경고)
- **형제 RPC 어댑터의 생성자 형태를 통일하지 않는다.** `rpc-chain` · `rpc-admin-tx` · `rpc-relayer-tx` 는 그대로 둔다
- **`MockFinalityAdapter` 에 판정 규칙을 넣지 않는다.** 지금처럼 심어 둔 값을 돌려준다
- **실제 Amoy 배포 환경변수를 이 티켓에서 바꾸지 않는다.** 티켓 본문의 🔴 항목이고 배포 담당자와 별도로 처리한다 (`.env.example` 은 예시일 뿐이다)
- **재조직 감지부 자체를 옮기지 않는다.** [431](https://ssafy.atlassian.net/browse/S15P21A503-431) 이 도메인 횡단으로 들어 올릴 자리다
- 사후 검증 필요: **Amoy 공개 RPC 가 `finalized` 를 주는지 실측하지 않았다.** 요구사항 1 이 *"미리 단정하지 않는다"* 이므로 코드는 양쪽 다 동작하지만, 실제로 어느 경로를 타는지는 Amoy 기동 로그(warn 유무)로 확인해야 한다

---

## 7. 사용자 결정이 필요한 것

**§4 의 A · B · C 중 하나.** 나머지는 위 설계대로 진행한다.
