# S15P21A503-509 — 인덱서 safeHead 를 `finalized` 블록 태그 기반으로 전환 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-509](https://ssafy.atlassian.net/browse/S15P21A503-509) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| 브랜치 | `feature/S15P21A503-509-indexer-finalized-safe-head` |
| 계획서 | [`docs/plan/backend/S15P21A503-509-indexer-finalized-safe-head.md`](../../plan/backend/S15P21A503-509-indexer-finalized-safe-head.md) |
| 결과 | **인덱서가 `finalized` 까지만 읽는다.** 태그를 주는 노드에서 베팅·수령·정산 프로젝션의 재조직 노출이 사라졌고, 못 주는 노드와 로컬은 기존 확인 수 규칙으로 그대로 동작한다 |

---

## §0 개념 정리

이 문서에 계속 나오는 네 낱말을 먼저 잡는다. **비슷하게 들리지만 서로 다른 숫자다.**

| 낱말 | 뜻 | 누가 쓰나 |
|---|---|---|
| **`latest`** | 체인의 최신 블록 번호. 재조직으로 **내려갈 수 있다** | — |
| **`finalized`** | 노드가 *"이 아래는 절대 안 바뀐다"* 고 알려주는 블록 번호. Polygon PoS 는 검증자 합의(milestone)에 매핑하므로 **결정적**이다 | 이 티켓 · 430 |
| **safeHead** | 인덱서가 *"여기까지는 읽어도 된다"* 고 보는 블록. 이 위의 블록은 읽지 않는다 | 인덱서 |
| **확정 경계** | 충전 잔액을 Soft→Hard 로 올려도 되는 블록. 판정 규칙의 일부다 | 충전 확정(`mint-finality`) |
| **재조직 감시 하한** | 재조직 감지기가 *"이 아래는 다시 안 봐도 된다"* 고 보는 블록 | 재조직 감지(431) |

**왜 헷갈리는가** — 셋(safeHead · 확정 경계 · 감시 하한)이 모두 `CHAIN_CONFIRMATIONS` 라는 **같은 환경변수 하나**에서 출발했기 때문이다. 430 이 확정 경계를, 431 이 감시 하한을, **이 티켓이 safeHead** 를 각각 태그 기반으로 옮겼다.

---

## 1. 무엇이 바뀌었나 — 한 장

```text
[전환 전]
  latest ─────────────────────────────────── 100  ← 체인 머리
                                              95  ← safeHead = latest − 5      🔴 뒤집힐 수 있다
  finalized ─────────────────────────────────  98  ← 확정 경계 (430) · 감시 하한

  🔴 96~98 은 이미 확정됐는데 인덱서가 안 읽고,
     99~100 은 확정 전인데 프로젝션에 들어와 있다  ← 노출 구간

[전환 후]
  latest ─────────────────────────────────── 100  ← 체인 머리
  finalized ─────────────────────────────────  98  ← safeHead · 확정 경계 · 감시 하한  ✅ 셋이 한 값

  ✅ 적재된 블록은 전부 finalized 아래다 → 프로젝션이 뒤집힐 수 없다
  ✅ 지연도 더 짧다 (95 대신 98 까지 읽는다)
```

### 규칙표

| 태그 조회 결과 | 언제 | safeHead | 지금까지와 비교 |
|---|---|---|---|
| `FINALIZED` | 태그를 주는 노드 (Amoy · 로컬 hardhat) | **`finalized`** | **바뀌었다 — 이 티켓** |
| `UNSUPPORTED` | 태그를 못 주는 노드 · `CHAIN_ADAPTER=mock` | `latest − CHAIN_CONFIRMATIONS` | 그대로 |
| `UNKNOWN` | 태그를 **주던** 노드가 이번에 못 줬다 · 노드 장애 | 🔴 **없다 — 이번 틱을 건너뛴다** | 새로 생겼다 (§3-2) |

로컬 hardhat 은 `finalized` 를 주고 그 값이 `latest` 다 — `CHAIN_CONFIRMATIONS=0` 이던 지금과 같은 값이다(§4-1 실측).

---

## 2. 구조 — 무엇이 어디에 생겼나

```text
be/src/
├─ clients/chain/
│  ├─ finality.port.ts                       ← ✏️ FinalizedHead 타입 + getFinalizedHead() 계약
│  └─ adapters/
│     ├─ rpc-finality.adapter.ts             ← ✏️ 구현 (기존 probe() 그대로 재사용)
│     ├─ rpc-finality.adapter.spec.ts        ← ✏️ 단위 테스트 8건
│     └─ mock-finality.adapter.ts            ← ✏️ 기본 UNSUPPORTED + 테스트용 세터
├─ indexer/
│  ├─ indexer.service.ts                     ← ✏️ safeHead 계산 교체 (핵심 7줄)
│  └─ indexer.module.ts                      ←   변경 없음 (이미 FinalityModule 을 import)
├─ reorg/reorg.service.ts                    ← ✏️ 주석 등식 갱신 (431 의 판단 근거)
└─ common/config/env.schema.ts               ← ✏️ CHAIN_CONFIRMATIONS 역할표 갱신

be/.env.example                              ← ✏️ 2곳 (로컬 절 · Amoy 전환 절)
docs/ARCHITECTURE.md                         ← ✏️ 불변식 "확정 블록" 행 + 로컬 함정 절
```

### 호출 흐름

```text
IndexerScheduler (3초)
  └─ IndexerService.tick()
       ├─ ChainPort.getLatestBlockNumber()      → latest   ┐ 병렬 (Promise.all)
       ├─ FinalityPort.getFinalizedHead(id)     → head     ┘
       │     └─ RpcFinalityAdapter.probe()  ← 지원 판정을 캐시해 둔다
       │           지원   → getBlock('finalized') → FINALIZED(번호)
       │                                 실패·null → UNKNOWN      ← 🔴 §3-2
       │           미지원 → RPC 없이 즉시           UNSUPPORTED
       ├─ head.kind === 'UNKNOWN'  → 보류 (커서 전진 없음)
       ├─ safeHead = FINALIZED ? 그 번호 : latest − CHAIN_CONFIRMATIONS
       └─ 커서 계획 → 로그 조회 → 원장 적재 + 프로젝션 + 커서 전진 (한 트랜잭션)
```

### 왜 포트가 폴백을 계산하지 않는가 — 이 설계의 핵심 판단

티켓 참고는 어댑터의 `resolveBoundary()`(*"지원하면 finalized, 아니면 `latest − 확인 수`"*)를 그대로 포트에 노출하라고 했다. **그 계약은 `MockFinalityAdapter` 가 만족할 수 없다** — 목에는 provider 가 없어 `latest` 를 알 방법이 아예 없다. 남는 선택이 둘뿐이었다:

| 선택 | 왜 못 쓰나 |
|---|---|
| 목에 경계를 테스트가 직접 심는다 | 통합 스펙 6개가 `advanceBlocks` 마다 경계를 함께 심어야 한다. `safeHead` **계산**이 테스트가 심은 상수로 대체되어 회귀 감지력이 떨어진다 |
| 목이 `latest − 확인 수` 를 재현한다 | 목 어댑터 주석이 명시적으로 금지한다 — *"규칙이 두 곳에 생기고, 규칙이 틀려도 목 위의 테스트는 계속 통과한다"* |

그래서 **체인이 결정적으로 답해 준 것만** 포트가 돌려주고, 답이 없을 때 무엇으로 대신할지는 호출자가 정하게 했다. 폴백값의 **뜻이 호출자마다 다르다**는 사실이 이 분리를 뒷받침한다 — 인덱서에게는 *"체인 머리보다 몇 블록 뒤에서 따라갈지"*, 충전 확정에게는 *"확정 경계"* 다. 게다가 `latest` 는 인덱서가 이미 조회해 두므로, 어댑터가 폴백을 계산하면 **같은 값을 노드에 한 번 더 묻는다.**

---

## 3. 코드

### 3-1. 포트 — `getFinalizedHead` ([`finality.port.ts`](../../../be/src/clients/chain/finality.port.ts))

```ts
export type FinalizedHead =
  | { kind: 'FINALIZED'; blockNumber: bigint }   // 태그가 준 번호
  | { kind: 'UNSUPPORTED' }                      // 이 노드는 안 준다 → 호출자가 폴백
  | { kind: 'UNKNOWN' };                         // 이번에 못 받았다 → 폴백 말고 보류

getFinalizedHead(chainId: number): Promise<FinalizedHead>;
```

| 상황 | 결과 | 호출자가 할 일 |
|---|---|---|
| 태그를 주는 노드 | `FINALIZED` | 그 번호를 쓴다 |
| 태그를 못 주는 노드 | `UNSUPPORTED` | 자기 폴백 규칙으로 계속한다 |
| 태그 조회가 이번에 실패했다 | `UNKNOWN` | 🔴 폴백하지 않고 건너뛴다 |
| 노드에 닿지 못했다 (지원 여부 미판정) | `UNKNOWN` | 같다 |
| 다른 체인의 요청 | `UNKNOWN` | 같다 |

🔴 **`UNSUPPORTED` 와 `UNKNOWN` 을 한 값으로 뭉개면 안 된다.** 앞은 *"이 노드는 원래 답을 안 준다"* 라서 폴백해야 하고, 뒤는 *"줄 수 있는 노드인데 지금 못 받았다"* 라서 폴백하면 안 된다. §3-2 가 그 이유다.

낱말은 기존 `Finality` 유니온에서 가져왔다 — 그쪽 `UNKNOWN` 도 *"판정에 필요한 값을 얻지 못했다"* 라는 같은 뜻이다.

### 3-2. RPC 어댑터 ([`rpc-finality.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-finality.adapter.ts))

```ts
async getFinalizedHead(chainId: number): Promise<FinalizedHead> {
  if (!this.sameChain(chainId)) return { kind: 'UNKNOWN' };
  if (this.finalizedSupported === false) return { kind: 'UNSUPPORTED' };  // RPC 0회

  try {
    const probed = await this.probe();
    if (probed === null) return { kind: 'UNKNOWN' };

    return probed.supported
      ? { kind: 'FINALIZED', blockNumber: probed.finalized }
      : { kind: 'UNSUPPORTED' };
  } catch (error) { … return { kind: 'UNKNOWN' }; }
}
```

#### 🔴 `probe()` 가 이미 구분하던 것을 버리지 않는 것이 이 메서드의 전부다

430 이 `probe()` 를 만들 때 *"지원 판정을 굳혀도 되는가"* 를 결정하려고 세 경우를 이미 갈라 놓았다. 그 구분을 그대로 전달한다.

| `probe()` | 뜻 | 결과 |
|---|---|---|
| `{ supported: true }` | 태그가 번호를 줬다 | `FINALIZED` |
| `{ supported: false }` | 태그를 안 주는 노드로 굳었다 | `UNSUPPORTED` |
| `null` | ① 굳은 지원 노드가 이번 태그를 안 줬다 ② 노드에 닿지 못해 판정 자체를 못 했다 | `UNKNOWN` |
| 예외 | 굳은 지원 노드의 태그 조회가 던졌다 | `UNKNOWN` |

**①이 이 설계의 이유다.** 뭉개서 `UNSUPPORTED` 로 돌려주면 호출자가 확률적 폴백으로 내려가고, 인덱서에서는 그것이 **확정 전 블록으로 프로젝션을 만드는 일**이다 — 509 가 없애려던 노출이 딱 그 순간 되살아난다. 그 노드는 다음 틱에 다시 태그를 줄 노드이므로 폴백이 아니라 보류가 맞다. ⚠️ `getBlockNumber()` 는 성공하면서 `getBlock('finalized')` 만 실패·`null` 로 오는 **부분 실패가 실제로 있다** — 애초에 `probe()` 가 `allSettled` 로 다루는 경우다.

`probe()` 는 **한 줄도 고치지 않았다.** 지원 판정·캐시·일시 장애 처리는 전부 430 의 코드다.

#### 미지원 노드에서 RPC 가 늘지 않는다

두 번째 줄(`finalizedSupported === false` 즉시 반환)이 그 장치다. `probe()` 는 미지원으로 굳은 뒤에도 `getBlockNumber()` 를 부른다 — 폴백 경계를 계산해야 해서다. 이 메서드에는 그 값이 필요 없으므로(폴백은 호출자가 자기 `latest` 로 한다) 바로 나간다. 그러지 않으면 미지원 노드에서 **인덱서 틱마다 RPC 가 하나씩 늘어난다**(3초 주기면 하루 28,800회). 단위 테스트가 호출 수로 잠갔다.

### 3-3. 목 어댑터 ([`mock-finality.adapter.ts`](../../../be/src/clients/chain/adapters/mock-finality.adapter.ts))

기본값이 `{ kind: 'UNSUPPORTED' }` 다 — *"목 체인에는 `finalized` 태그가 없다"* 는 정직한 진술이고, 규칙을 복제하지 않는다. 테스트가 지원 노드를 흉내 낼 때만 `setFinalizedHead({ kind: 'FINALIZED', blockNumber: 10n })` 으로 심는다.

**이 기본값 하나가 회귀를 막았다.** 로컬(`CHAIN_ADAPTER=mock`)과 통합 스펙 전부가 전환 이전과 같은 경로를 타므로, 기존 단정을 한 줄도 고치지 않았다.

🔴 기본값이 `UNKNOWN` 이면 **로컬 인덱서가 한 틱도 돌지 않는다** — 그쪽은 폴백 없이 멈추는 값이다. 세 상태 중 어느 것을 기본으로 두는지가 로컬 동작을 가른다.

### 3-4. 인덱서 ([`indexer.service.ts`](../../../be/src/indexer/indexer.service.ts))

```ts
const [latest, finalizedHead] = await Promise.all([
  this.chain.getLatestBlockNumber(),
  this.finality.getFinalizedHead(this.chainId),
]);

// 🔴 태그를 못 주는 노드와 태그를 이번에 못 받은 것은 다르게 처리한다.
if (finalizedHead.kind === 'UNKNOWN') return;      // 폴백하지 않고 보류

const safeHead =
  finalizedHead.kind === 'FINALIZED'
    ? finalizedHead.blockNumber
    : latest - BigInt(this.confirmations);
if (safeHead <= 0n) return;
```

- 두 조회를 `Promise.all` 로 묶었다. 틱의 왕복 수는 늘지 않는다.
- **`UNKNOWN` 보류는 영구 정지가 아니다.** 커서가 전진하지 않을 뿐이라, 태그가 돌아오면 그 틱에 밀린 범위를 그대로 따라잡는다(기본 3초 주기). 테스트가 그 복귀까지 잠갔다.
- **여기서 warn 을 남기지 않았다.** `UNKNOWN` 이면 어댑터가 이미 warn 을 남겼거나(굳은 지원 노드의 조회 실패), 같은 노드를 보는 `latest` 조회도 함께 실패해 이 틱이 예외로 끝나 스케줄러가 `틱 실패` 를 기록한다. 여기에 또 남기면 같은 사건이 두 줄이 된다.
- 그 아래(`planAddresses` · 배치 상한 · 커서 전진 · 트랜잭션)는 **한 줄도 건드리지 않았다.** `safeHead` 가 어디서 오든 그 뒤 계산은 같다.
- `if (safeHead <= 0n) return;` 을 남겼다. `finalized` 가 0 인 갓 띄운 체인에서 그대로 필요하다.

### 3-5. 주석·문서 정합 — 이 변경이 **직접 틀리게 만든** 것만

| 위치 | 무엇이 틀리게 됐나 |
|---|---|
| [`env.schema.ts`](../../../be/src/common/config/env.schema.ts) | *"인덱서 safeHead — 그대로다. 430 이 건드리지 않았다"*, *"인덱서까지 옮길지는 별도 판단거리다"* → 이 티켓이 그 판단이다. 표를 *"둘 다 폴백 전용"* 으로 다시 썼다 |
| [`.env.example`](../../../be/.env.example) 로컬 절 | *"두 역할이 완전히 갈라지면 변수를 나누는 것이 맞지만"* → **갈라지는 대신 둘 다 태그로 넘어갔다.** 분리가 필요 없어졌다 |
| [`.env.example`](../../../be/.env.example) Amoy 절 | *"5 로 내리면 프로젝션이 재조직에 노출된다"* → 지원 노드에서는 없어졌다. 폴백 노드에서만 유효하다고 조건을 붙였다 |
| [`reorg.service.ts`](../../../be/src/reorg/reorg.service.ts) | 등식 `적재된 최신 블록 = latest − CHAIN_CONFIRMATIONS` → 이제 `= finalized` 다 (§6 참고) |
| [`ARCHITECTURE.md`](../../ARCHITECTURE.md) | 불변식 *"체인 머리보다 `CHAIN_CONFIRMATIONS` 만큼 뒤에서 따라간다"*, 로컬 함정 절이 `mock` 에만 해당된다는 조건 |

---

## 4. 검증 결과

### 4-1. 로컬 하드햇이 `finalized` 를 주는지 — 실측

전환의 유일한 회귀 위험이 로컬이었다. 추측하지 않고 임시 노드(포트 8546)를 띄워 직접 물었다.

```text
latest = 0x0    finalized = 0x0    safe = 0x0
hardhat_mine 0x14 →
latest = 0x14   finalized = 0x14
```

**하드햇은 `finalized` 를 주고 그 값이 `latest` 다.** 로컬 rpc 의 safeHead 는 `CHAIN_CONFIRMATIONS=0` 이던 지금과 같은 값이 되고, 리오그가 없는 체인이므로 옳은 답이기도 하다. (조사 후 노드와 임시 설정 파일은 정리했다.)

### 4-2. 새 테스트

| 파일 | 무엇을 잠갔나 | 결과 |
|---|---|---|
| `rpc-finality.adapter.spec.ts` | 지원 → `FINALIZED`+번호 · 미지원 → `UNSUPPORTED`(폴백값을 계산해 주지 않는다) · **미지원 확정 후 RPC 0회** · 🔴 **태그를 주던 노드의 `null` 응답·예외 → `UNKNOWN`**(그 뒤 복귀하면 다시 `FINALIZED`) · 판정 전 노드 장애 → `UNKNOWN` · 다른 체인 → `UNKNOWN`(조회 없음) | 8건 통과 |
| `indexer.integration-spec.ts` | ① `FINALIZED`(10) · 높이 20 · 확인 수 5 → 커서가 **10**(옛 규칙이면 15) 이고 블록 12 이벤트가 적재되지 않는다 ② `UNSUPPORTED` → **15** 이고 둘 다 적재된다 ③ 🔴 `UNKNOWN` → **커서 행이 생기지도 않는다**(폴백 금지) ④ `UNKNOWN` 뒤 태그 복귀 → 그 틱에 10 까지 따라잡는다 ⑤ `finalized` 가 멈춰 있으면 머리가 30 까지 자라도 커서가 10 에서 멈춘다 | 5건 통과 |

**짝으로 놓은 단정이 두 쌍이다.**

| 쌍 | 뭉개면 어떻게 깨지나 |
|---|---|
| ① vs ② | `finalized` 규칙과 확인 수 규칙이 다른 값(10 vs 15)을 내는 상황이다. 한쪽만 있으면 규칙을 뒤집어도 통과할 수 있다 |
| ② vs ③ | **같은 체인 상태**에서 `UNSUPPORTED` 는 15, `UNKNOWN` 은 전진 없음이다. 두 상태를 한 값으로 뭉개는 구현은 ③에서 15 를 내며 반드시 깨진다 |

### 4-3. 실행한 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` | ✅ **48 스위트 · 970건 통과** |
| `pnpm --filter be test:e2e` | ✅ **36 스위트 · 718건 통과** (skip 29 · todo 6) |
| `pnpm depcruise` | ✅ 위반 없음 (280 모듈 · 1,168 의존성) |
| `pnpm lint` | ✅ `be` · `packages/shared` 통과 |
| `pnpm --filter be --filter @app/shared --filter fe typecheck` | ✅ 셋 다 통과 |

기존 통합 스펙의 단정은 **한 줄도 고치지 않았다.** 손댄 것은 프로바이더 한 줄(`FINALITY_PORT`)뿐이다 — 단정을 고쳐야 했다면 그건 회귀라는 신호였다.

### 4-4. `tsc` 가 잡았지만 jest 는 놓친 것

포트에 메서드가 늘면서 `FinalityPort` 를 `implements` 한 테스트 더블 3개가 계약을 못 채웠다.

```text
mint-finality.service.spec.ts  StubFinality
reorg.service.spec.ts          FakeFinality
test/reorg.integration-spec.ts FakeFinality
```

**jest 는 그 시점 967건 전부 통과했는데 `tsc --noEmit` 이 잡았다** — 그 서비스들이 새 메서드를 호출하지 않으므로 런타임에는 문제가 없었기 때문이다. 세 곳에 *"이 서비스는 부르지 않는다"* 는 주석과 함께 `UNSUPPORTED` 를 돌려주는 구현을 넣었다. 타입체크를 안 돌렸다면 다음 사람의 MR 에서 터졌을 항목이다.

---

## 5. 착수 후 설계가 한 번 바뀐 지점 — 리뷰 지적

처음 구현은 포트가 `Promise<bigint | null>` 을 돌려줬다. 계획서 §3-1 의 표에 *"노드 장애 → `null` → 폴백. 같은 노드의 `latest` 조회도 실패해 틱 자체가 예외로 끝난다(무해)"* 라고 적었는데, **그 판단이 틀렸다.**

전체 장애만 놓고 본 것이고 **부분 실패를 빼먹었다** — `getBlockNumber()` 는 성공하면서 `getBlock('finalized')` 만 실패·`null` 로 올 수 있다. 애초에 `probe()` 가 `allSettled` 로 그 경우를 다루고 있었다.

그래서 `null` 하나로는 두 상황을 가릴 수 없었다.

| 상황 | `null` 로 뭉갰을 때 | 옳은 처리 |
|---|---|---|
| 태그를 **못 주는** 노드 | 확인 수 폴백 | ✅ 폴백이 맞다 |
| 태그를 **주는** 노드의 일시적 실패 | 확인 수 폴백 | 🔴 **틀렸다.** 그 틱이 확정 전 블록을 프로젝션한다 — **이 티켓이 없애려던 노출이 되살아난다** |

반환형을 세 상태(`FinalizedHead`)로 바꿨다. 고친 것은 포트의 반환형·인덱서의 분기·테스트뿐이고, **`probe()` 는 한 줄도 손대지 않았다** — 필요한 구분이 이미 거기 있었고 내가 버리고 있었을 뿐이다. 계획서에도 이 수정을 적어 두었다(§3-1 *"안 B 수정"*).

---

## 6. 이 전환이 431 의 재조직 감지기에 미치는 영향

`reorg.service.ts` 의 *"충전만 자동 처방을 갖는다"* 판단은 이 등식에 기대고 있었다.

```text
[전환 전]  적재된 최신 블록 = latest − CHAIN_CONFIRMATIONS   ← 감시 하한(finalized)보다 얕을 수 있다
[전환 후]  적재된 최신 블록 = finalized = 감시 하한            ← 같은 값
```

지원 노드에서 **감시 하한 위에 적재된 블록이 아예 남지 않는다** → 감지기가 훑을 대상이 0건이 된다. 431 이 도메인별 되돌림을 만들지 않은 근거(*"실행되지 않을 코드"*)가 **더 강해지는 방향**이다.

감지기 코드는 그대로 남겨 두었다. 폴백 노드에서는 적재 경계(`latest − CHAIN_CONFIRMATIONS`)가 감시 하한(`latest − REORG_WATCH_BLOCKS`)보다 얕아 그때는 실제로 일한다.

---

## 7. 아직 안 끝난 것 · 남은 위험

### 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| 지원 노드에서 인덱서가 `finalized` 까지만 읽는다 | ✅ 통합 테스트 정확값 단정 |
| 모든 도메인의 프로젝션이 재조직으로 뒤집히지 않는다 | ✅ 구조적으로 성립(적재 블록 ≤ `finalized`). ⚠️ 실체인 실측은 없다 — 아래 1 |
| 미지원 노드에서 기존 확인 수 규칙으로 폴백한다 | ✅ 단위 + 통합 테스트 |
| 로컬(31337)이 그대로 동작한다 | ✅ mock 경로는 테스트, rpc 경로는 §4-1 실측 |

### 실행하지 못한 검증

1. **Amoy 실측을 하지 않았다.** 착수 전 결정으로 범위 밖에 두었다(계획서 §6). *"`finalized` 지연이 실제로 2~5초인가"*, *"Amoy 노드가 태그를 주는가"* 는 실제 배포 환경에서 확인해야 한다. 🔴 **만약 Amoy RPC 가 태그를 주지 않으면 이 티켓은 아무 동작도 바꾸지 않는다**(폴백으로 떨어져 전환 전과 같다). 그때는 `CHAIN_CONFIRMATIONS` 를 64 로 되돌리는 판단이 여전히 필요하다 — `.env.example` Amoy 절에 그 조건을 적어 두었다.
2. **`rpc-chain.integration-spec.ts` 는 이번에도 skip 됐다.** `CHAIN_E2E_*` 환경변수가 있어야 도는 스펙이고(기존 조건), 이 티켓이 그 조건을 바꾸지 않았다. 그 파일에 넣은 프로바이더 한 줄은 `tsc` 로만 검증됐다. 함께 skip 된 것은 `rpc-claim` · `rpc-withdrawal` 이다.
3. **`contracts` 타입체크가 실패한다** — `contracts/node_modules` 에 `dotenv` 가 없다(`hardhat.config.ts(2,25) TS2307`). **이 티켓과 무관한 기존 설치 상태 문제**이고 contracts 파일은 하나도 건드리지 않았다. 그래서 `pnpm typecheck` 대신 `be`·`shared`·`fe` 로 좁혀 돌렸다. 🔴 **CI 는 루트 명령을 쓰므로 이 상태로 MR 을 올리면 CI 가 실패할 수 있다** — `pnpm install` 로 워크스페이스 설치를 맞춰야 한다(별건).

### 남은 위험

| 위험 | 크기 | 왜 그렇게 보나 |
|---|---|---|
| 지원 노드에서 `finalized` 가 오래 멈추면 인덱싱이 함께 멈춘다 | 낮음 | 화면이 늦어질 뿐 잘못된 데이터가 들어오지는 않는다. 커서는 전진하지 않으므로 태그가 다시 오르면 그대로 따라잡는다. 재조직 노출과 맞바꾼 값이고, 이 방향이 안전한 쪽이다 |
| **`UNKNOWN` 이 오래 이어지면 인덱싱이 조용히 멈춘 것처럼 보인다** | 중간 | 어댑터가 틱마다 warn 을 남기므로 **로그에는 나온다**(`finalized 블록을 얻지 못해…`). 다만 그 warn 이 *"인덱서가 멈췄다"* 고는 말하지 않아, 노드가 오래 플래핑하면 운영이 알아채는 데 시간이 걸릴 수 있다. 🔴 지표·알림은 이 티켓 범위 밖이다 — 필요하면 별건으로 뗀다 |
| 태그 지원 판정이 캐시된다 | 낮음 | 430 이 만든 성질 그대로다. 미지원으로 굳은 뒤 노드를 교체하면 재시작이 필요하다 |
| 폴백 노드에서는 노출이 그대로 | 중간 | 431 의 감지기가 경보를 남긴다. `.env.example` 이 그때 64 로 되돌리라고 적고 있다 |
