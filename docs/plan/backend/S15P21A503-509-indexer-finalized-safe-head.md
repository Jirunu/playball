# S15P21A503-509 — 인덱서 safeHead 를 `finalized` 블록 태그 기반으로 전환

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-509](https://ssafy.atlassian.net/browse/S15P21A503-509) |
| 제목 | [BE] 인덱서 safeHead 를 finalized 블록 태그 기반으로 전환 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| 브랜치 | `feature/S15P21A503-509-indexer-finalized-safe-head` |
| 담당 | 이정태 (BE) |
| 완료 기준 | 지원 노드에서 인덱서가 `finalized` 까지만 읽어 **모든 도메인의 프로젝션이 재조직으로 뒤집히지 않고**, 미지원 노드에서는 기존 확인 수 규칙으로 폴백한다. 로컬(31337)이 그대로 동작한다 |

---

## 1. 왜 이 작업이 필요한가

한 환경변수가 두 역할을 겸하고 있었고, 그중 하나를 조정한 결과가 **다른 쪽에 노출을 만들었다.**

```text
CHAIN_CONFIRMATIONS  ①  인덱서 safeHead        = latest − 이 값   (인덱싱 마진)
                     ②  충전 확정 경계          = latest − 이 값   (확정 판정)
```

- **S15P21A503-430** 이 ②를 `finalized` 블록 태그로 옮겼다. 태그를 주는 노드에서 ②는 이 변수를 쓰지 않는다 → ②는 **폴백 전용**이 됐다.
- **S15P21A503-431** 이 그 사실을 근거로 Amoy 권장값을 **64 → 5** 로 내렸다. 64블록(약 64초) 인덱싱 지연이 과했고, 남은 역할이 ① 하나였기 때문이다.

그 결과가 지금 상태다. 베팅 확정·상금 수령·정산 프로젝션이 **체인 머리에서 5블록 깊이**에서 일어난다 — 즉 재조직이 여전히 가능한 구간이다. 431 의 감지기가 그 블록을 잡아 경보를 남기지만, **자동 되돌림은 충전에만 있다** (431 이 그렇게 판단한 근거는 [431 계획서 §3-4](./S15P21A503-431-cross-domain-reorg-recovery.md) 에 있다).

`finalized` 는 Polygon PoS 의 milestone 기반 **결정적** 최종성에 매핑된다. 그 아래 블록만 읽으면 프로젝션이 뒤집힐 수 없다. 그리고 지연은 오히려 **줄어든다** — Amoy 에서 2~5초로, 지금의 5블록(약 5초)과 비슷하거나 더 짧다.

즉 이 전환은 **노출을 없애면서 지연을 늘리지 않는다.** 늘리는 것이 없어서 트레이드오프가 없는 드문 경우다.

---

## 2. 현재 상태

### 2-1. 지금 있는 것

| 있는 것 | 위치 |
|---|---|
| `safeHead = latest − CHAIN_CONFIRMATIONS` | [`indexer.service.ts:93`](../../../be/src/indexer/indexer.service.ts) |
| `finalized` 지원 판정 · 캐시 · 폴백 (`probe()`) | [`rpc-finality.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-finality.adapter.ts) |
| 확정 경계 계산 `resolveBoundary()` — **`private`** | 같은 파일 |
| 재조직 감시 하한 `getReorgWatchFloor()` — 이미 포트에 노출 | [`finality.port.ts:74`](../../../be/src/clients/chain/finality.port.ts) |
| `IndexerModule` → `FinalityModule` import | [`indexer.module.ts:19`](../../../be/src/indexer/indexer.module.ts) |

> 🔴 **티켓 본문의 참고 한 줄이 실제와 다르다.** *"`IndexerModule` 이 `FinalityModule` 을 import 하지 않고 있어 배선 추가가 필요하다"* — 이미 import 하고 있다. `MintFinalityService` 가 같은 모듈에 있어서 430 이 그때 배선했다. **모듈 변경은 필요 없다.** (루트 `CLAUDE.md` §3 — 문서와 코드가 다르면 코드를 믿고 차이를 보고한다)

### 2-2. 사실 확인 — 로컬 하드햇은 `finalized` 를 준다

이 전환의 유일한 회귀 위험은 로컬이다. **추측하지 않고 실제로 물어봤다.** (하드햇 노드를 임시 포트 8546 에 띄워 JSON-RPC 직접 호출, 조사 후 종료)

```text
latest    = 0x0     finalized = 0x0     safe = 0x0
hardhat_mine 0x14 →
latest    = 0x14    finalized = 0x14
```

**하드햇에서 `finalized` = `latest` 다.** 로컬 rpc 경로의 `safeHead` 는 지금(`CHAIN_CONFIRMATIONS=0` → `latest − 0`)과 **정확히 같은 값**이 된다. 리오그가 없는 체인이므로 옳은 답이기도 하다.

### 2-3. 회귀 주의 지점 — `MockFinalityAdapter` 는 `latest` 를 모른다

`CHAIN_ADAPTER != rpc` 면 `FinalityModule` 이 `MockFinalityAdapter` 를 바인딩한다. 이 목에는 **provider 가 없다** — `latest` 를 조회할 수단이 아예 없다. 그리고 이 목을 타는 곳이 로컬만이 아니다:

| 파일 | `IndexerService` 를 직접 프로바이더로 조립 |
|---|---|
| `be/test/indexer.integration-spec.ts` | ✅ |
| `be/test/indexer-invariants.integration-spec.ts` | ✅ |
| `be/test/bet-confirm-reject.integration-spec.ts` | ✅ |
| `be/test/event-created.integration-spec.ts` | ✅ |
| `be/test/settle.integration-spec.ts` | ✅ |
| `be/test/rpc-chain.integration-spec.ts` | ✅ (실제 하드햇 노드에 붙는 스펙) |
| `be/test/mint-confirm.integration-spec.ts` | ✅ — **이미 `FINALITY_PORT` 를 제공한다** |

이 스펙들은 `.env.test` 가 `CHAIN_CONFIRMATIONS` 를 정하지 않아 스키마 기본값 **5** 를 쓰고, `advanceBlocks(20) → safeHead 15` 같은 **정확값 단정**을 갖고 있다. 목이 경계를 돌려주는 설계를 고르면 이 단정 전부가 손으로 심는 값에 의존하게 된다 — §3-1 이 그것을 피한다.

---

## 3. 무엇을 할 것인가

### 3-1. 포트에 무엇을 노출하는가 — 두 안 (🔴 결정 필요)

티켓 참고는 *"`resolveBoundary()` 가 이미 지원하면 finalized, 아니면 latest − 확인 수를 계산한다. `private` 라 포트에 노출이 필요하다"* 고 적었다. 그대로 읽으면 **안 A** 인데, 목 어댑터에서 막힌다. 둘을 함께 적는다.

#### 안 A — `resolveBoundary()` 를 그대로 노출

```ts
getFinalityBoundary(chainId): Promise<bigint | null>
//  지원   → finalized
//  미지원 → latest − CHAIN_CONFIRMATIONS   ← 어댑터가 계산
//  실패   → null                            ← 호출자는 이번 틱 건너뜀
```

- 인덱서가 `safeHead = boundary` 한 줄이 된다. 폴백 식이 인덱서에서 사라진다.
- 🔴 **`MockFinalityAdapter` 가 이 계약을 만족할 수 없다.** `latest` 를 모르니 폴백값을 계산할 수 없고, 남는 선택은 두 가지뿐이다 — ① 목에 경계를 손으로 심는다(위 6개 스펙이 `advanceBlocks` 마다 `setBoundary(...)` 를 함께 불러야 하고, `safeHead` 계산이 **테스트가 심은 상수로 대체**되어 회귀 감지력이 떨어진다) ② 목이 `latest − 확인 수` 를 재현한다 — **목 어댑터 주석이 명시적으로 금지한다** (*"판정 규칙을 재현하지 않는다. 규칙이 두 곳에 생기고, 규칙이 틀려도 목 위의 테스트는 계속 통과한다"*).
- 로컬(`CHAIN_ADAPTER=mock`)에서 목이 `null` 을 주면 **인덱서가 매 틱 아무것도 하지 않는다.**

#### 안 B — 결정적인 부분만 노출한다 ✅ 권장

```ts
getFinalizedBlock(chainId): Promise<bigint | null>
//  지원 노드가 준 finalized 번호, 또는 그 값을 얻지 못했으면 null
//    (미지원 노드 · 노드 장애 · 다른 체인 — 셋 다 null)
```

인덱서가 폴백을 갖는다. **오늘 이미 인덱서에 있는 그 식 그대로다.**

```ts
const latest = await this.chain.getLatestBlockNumber();
const finalized = await this.finality.getFinalizedBlock(this.chainId);
const safeHead = finalized ?? latest - BigInt(this.confirmations);
```

| 환경 | `getFinalizedBlock` | `safeHead` | 지금과 비교 |
|---|---|---|---|
| Amoy · 태그 지원 | `finalized` | `finalized` | **바뀐다 — 이 티켓의 목적** |
| 태그 미지원 노드 | `null` | `latest − 확인 수` | 그대로 |
| 로컬 rpc (하드햇) | `finalized`(= latest) | `latest` | 그대로 (§2-2 실측) |
| 로컬·테스트 mock | `null` | `latest − 확인 수` | **그대로 — 회귀 없음** |
| 노드 장애 | `null` | `latest − 확인 수` | 같은 노드의 `latest` 조회도 실패해 **틱 자체가 예외로 끝난다.** 커서는 전진하지 않는다 |

- 목은 `Promise.resolve(null)` 이 기본이면 된다 — *"목 체인에는 `finalized` 태그가 없다"* 는 정직한 진술이고, 규칙을 복제하지 않는다. 6개 스펙은 **프로바이더 한 줄만** 추가하면 기존 단정이 전부 그대로 통과한다.
- 대가: 폴백 식이 인덱서와 rpc 어댑터 두 곳에 남는다. **오늘과 같다** — 그리고 두 곳의 역할이 다르다(어댑터 = 확정 경계, 인덱서 = 인덱싱 마진). 합칠 수 있는 중복이 아니다.

> **안 B 로 진행하는 것을 권한다.** 안 A 는 인덱서 한 줄을 줄이는 대신 목 어댑터의 설계 원칙을 깨고 통합 테스트 6개의 단정을 약화시킨다.

#### 🔴 안 B 수정 — 반환형을 세 상태로 (구현 중 리뷰 지적)

위 표의 **마지막 줄이 틀렸다.** *"노드 장애면 `latest` 조회도 함께 실패해 틱이 예외로 끝난다"* 는 **전체 장애만 놓고 본 판단**이고, 부분 실패를 빼먹었다 — `getBlockNumber()` 는 성공하면서 `getBlock('finalized')` 만 실패·`null` 로 올 수 있다. 애초에 `probe()` 가 `allSettled` 로 그 경우를 다루고 있다.

그래서 `bigint | null` 은 **두 가지를 구분할 수 없다:**

| 상황 | `null` 로 뭉갰을 때 | 옳은 처리 |
|---|---|---|
| 태그를 **못 주는** 노드 | 확인 수 폴백 | ✅ 폴백이 맞다 |
| 태그를 **주는** 노드의 일시적 실패 | 확인 수 폴백 | 🔴 **틀렸다.** 그 틱이 확정 전 블록을 프로젝션한다 — 이 티켓이 없애려던 노출이 되살아난다 |

반환형을 세 상태로 바꾼다. 기존 `Finality` 유니온과 같은 어휘(`UNKNOWN` = *"판정에 필요한 값을 얻지 못했다"*)를 쓴다.

```ts
export type FinalizedHead =
  | { kind: 'FINALIZED'; blockNumber: bigint }   // 태그가 준 번호
  | { kind: 'UNSUPPORTED' }                      // 이 노드는 안 준다 → 호출자가 폴백
  | { kind: 'UNKNOWN' };                         // 이번에 못 받았다 → 폴백하지 말고 보류

getFinalizedHead(chainId): Promise<FinalizedHead>
```

```ts
if (finalizedHead.kind === 'UNKNOWN') return;   // 이번 틱 건너뜀
const safeHead = finalizedHead.kind === 'FINALIZED'
  ? finalizedHead.blockNumber
  : latest - BigInt(this.confirmations);
```

- **`probe()` 는 손대지 않는다.** 이미 세 상태를 구분하고 있다(430 이 캐시 판정을 위해 그렇게 만들었다) — `null` 반환이 정확히 `UNKNOWN` 두 경우에 대응한다. 버리고 있던 구분을 전달하는 것이 변경의 전부다.
- **목 기본값은 `{ kind: 'UNSUPPORTED' }`** 다. `UNKNOWN` 이 기본이면 로컬 인덱서가 한 틱도 돌지 않는다.
- 보류는 영구 정지가 아니다 — 커서가 전진하지 않을 뿐이라 태그가 돌아오면 다음 틱(3초)에 따라잡는다.
- 테스트로 잠근다: 같은 체인 상태에서 `UNSUPPORTED` 는 15, `UNKNOWN` 은 전진 없음. 두 스펙이 짝이라 뭉개는 구현은 반드시 깨진다.

### 3-2. 파일별 변경 (안 B 기준)

| # | 파일 | 무엇을 |
|---|---|---|
| 1 | `be/src/clients/chain/finality.port.ts` | `FinalizedHead` 세 상태 타입과 `getFinalizedHead(chainId)` 추가. **세 상태가 각자 다른 처리를 받는 이유**와 왜 폴백을 호출자에게 맡기는지, `getReorgWatchFloor` 와 어떻게 다른지 계약에 적는다 |
| 2 | `be/src/clients/chain/adapters/rpc-finality.adapter.ts` | 새 메서드 구현. 기존 `probe()` 재사용(손대지 않는다). 🔴 `finalizedSupported === false` 면 RPC 를 **한 번도 쏘지 않고** 즉시 `UNSUPPORTED` — 그러지 않으면 미지원 노드에서 인덱서 틱마다 `getBlockNumber()` 가 한 번 더 나간다(인덱서는 그 값을 이미 갖고 있다) |
| 3 | `be/src/clients/chain/adapters/mock-finality.adapter.ts` | `getFinalizedHead()` → 기본 `UNSUPPORTED`. 테스트용 `setFinalizedHead()` 세터 |
| 4 | `be/src/indexer/indexer.service.ts` | `FINALITY_PORT` 주입, `safeHead` 계산 교체(§3-1), 로그·주석 갱신 |
| 5 | `be/src/indexer/indexer.module.ts` | **변경 없음** — 이미 `FinalityModule` 을 import 한다 (§2-1) |

### 3-3. 테스트

| # | 파일 | 무엇을 |
|---|---|---|
| 6 | `rpc-finality.adapter.spec.ts` | 새 메서드 단위 테스트 — 지원 노드는 `FINALIZED`+번호, 미지원은 `UNSUPPORTED` **이면서 RPC 를 쏘지 않는 것**, 🔴 **태그를 주던 노드의 일시적 실패는 `UNSUPPORTED` 가 아니라 `UNKNOWN`**(그 뒤 복귀도), 판정 전 노드 장애·다른 체인은 `UNKNOWN` |
| 7 | `indexer.integration-spec.ts` | 새 케이스 5건 — ① `FINALIZED`(10) · 높이 20 이면 커서가 **10** 에서 멈춘다(`latest−5=15` 가 아니다) ② `UNSUPPORTED` 면 오늘처럼 15 ③ 🔴 **`UNKNOWN` 이면 폴백하지 않고 전진 없음**(②와 짝이다 — 뭉개는 구현은 여기서 15 를 내며 깨진다) ④ `UNKNOWN` 뒤 태그 복귀 시 따라잡는다 ⑤ `finalized` 가 멈춰 있으면 머리가 자라도 전진하지 않는다 |
| 8 | 나머지 5개 스펙 | `{ provide: FINALITY_PORT, useValue: new MockFinalityAdapter() }` 프로바이더 한 줄. **기존 단정은 건드리지 않는다** — 손대야 하면 그건 회귀라는 신호다 |

### 3-4. 주석·문서 정합 (이 변경이 직접 무효화하는 것만)

| # | 위치 | 지금 뭐라고 적혀 있나 |
|---|---|---|
| 9 | `env.schema.ts` `CHAIN_CONFIRMATIONS` 표 | *"인덱서 safeHead — **그대로다.** 430 이 건드리지 않았다"*, *"인덱서까지 `finalized` 로 옮길지는 별도 판단거리다"* → 이 티켓이 그 판단이다 |
| 10 | `be/.env.example` (2곳) | 19~36행 *"두 곳이 이 값을 쓰는데 역할이 다르다 … 두 역할이 완전히 갈라지면 변수를 나누는 것이 맞지만"* → **갈라지지 않고 없어진다.** 분리가 필요 없어졌다는 것을 적는다. 276~280행 Amoy 절의 *"재조직 가능 구간"* 경고도 사라진다 |
| 11 | `be/src/reorg/reorg.service.ts` §"충전만 자동 처방" | 등식 `적재된 최신 블록 = latest − CHAIN_CONFIRMATIONS` 이 틀리게 된다. 지원 노드에서는 `= finalized = 감시 하한` 이라 **감지기가 훑을 블록이 아예 남지 않는다** — 431 이 도메인 되돌림을 만들지 않은 근거가 더 강해지는 방향이다 |
| 12 | `docs/ARCHITECTURE.md:60` | *"체인 머리보다 `CHAIN_CONFIRMATIONS` 만큼 뒤에서 따라간다"* 한 줄 |

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 지원 노드에서 `finalized` 를 넘지 않는다 | `indexer.integration-spec` 새 케이스 ① — 커서 정확값 `10` 단정 |
| 2 | 미지원·목에서 기존 규칙으로 폴백한다 | 기존 통합 스펙 6개가 **수정 없이** 통과 (`pnpm --filter be test:e2e`) |
| 3 | 미지원 노드에서 RPC 가 늘지 않는다 | `rpc-finality.adapter.spec` 에서 `getBlockNumber` 호출 수 단정 |
| 4 | 로컬(31337) 이 그대로 동작한다 | ① §2-2 실측(하드햇 `finalized` = `latest`) ② `CHAIN_ADAPTER=mock` 경로는 검증 2가 덮는다 |
| 5 | 단위 테스트 | `pnpm --filter be test` |
| 6 | 린트·타입체크 | MR 직전 `pnpm lint`, `pnpm typecheck` **각각 한 번** |

> ⚠️ 통합·e2e 스펙은 Postgres 가 필요하다(`test:e2e` 가 `.env.test` 로 `db-sync` 를 돈다). `pnpm infra:up` 이 떠 있어야 한다.
> ⚠️ 루트 `pnpm test` 는 `contracts` 테스트까지 돈다. 지금 `contracts/node_modules` 에 `dotenv` 가 없어(설치가 오래됐다) **이 티켓과 무관하게** 실패할 수 있다. 그래서 `pnpm --filter be ...` 로 범위를 좁혀 돌린다.

---

## 5. 하지 않을 것

- **`CHAIN_CONFIRMATIONS` 를 지우거나 변수를 나누지 않는다.** 폴백 경로에서 여전히 필요하고, 이 전환 뒤에는 남은 두 용도(폴백 확정 경계 · 폴백 인덱싱 마진)가 **같은 뜻**이라 나눌 이유가 없다.
- **`.env.example` 의 Amoy 권장값(5)을 바꾸지 않는다.** 폴백 전용이 됐을 뿐, 폴백에서는 그 값이 그대로 맞다.
- **`reorg.service.ts` 의 감지 로직을 바꾸지 않는다.** 지원 노드에서 훑을 블록이 없어지는 것은 의도된 결과다. 코드는 폴백 노드를 위해 남는다.
- **`mint-finality` 경로를 건드리지 않는다.** 확정 판정은 430 이 이미 태그로 옮겼다.
- **인덱서에 재조직 롤백을 만들지 않는다.** 이 전환의 목적은 롤백이 필요한 상황을 없애는 것이다.
- **Amoy 실측은 이 티켓에서 하지 않는다** (§6-2 참고).

---

## 6. 열린 질문 — **착수 전 결정 완료**

| # | 질문 | 결정 |
|---|---|---|
| 1 | §3-1 의 안 A / 안 B | **안 B** — `getFinalizedBlock` 만 노출하고 폴백은 인덱서가 갖는다. 티켓 참고는 안 A 를 가리켰지만 목 어댑터가 그 계약을 만족할 수 없다 |
| 2 | §3-4 의 문서 정합(#9~#12) | **이 커밋에 포함한다.** 이 변경이 그 문장들을 직접 틀리게 만든다. 특히 #11 은 431 의 판단 근거였던 등식이라 그대로 두면 다음 사람이 잘못된 전제를 읽는다 |
| 3 | Amoy 실측 | **넣지 않는다.** 완료 기준에 없고 Amoy RPC·배포 환경 접근이 필요하다. 검증은 단위·통합 테스트와 §2-2 로컬 실측으로 한다 |
