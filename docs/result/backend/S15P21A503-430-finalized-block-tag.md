# [S15P21A503-430] 최종 확정 판정을 `finalized` 블록 태그로 전환 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-430](https://ssafy.atlassian.net/browse/S15P21A503-430) — `[BE] 최종 확정 판정을 finalized 블록 태그 기반으로 전환` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **브랜치** | `feature/S15P21A503-430-finalized-block-tag` |
| **계획서** | [`S15P21A503-430-finalized-block-tag.md`](../../plan/backend/S15P21A503-430-finalized-block-tag.md) |
| **담당** | 이정태 (BE) |

**한 줄 결과** — 충전 확정 판정이 노드의 `finalized` 블록 태그를 먼저 쓴다. 태그를 주지 않는 노드에서는 기존 확인 수 규칙으로 런타임 폴백하며, 두 경로 모두 해시 대조를 유지한다. 재조직 감시 하한도 같은 태그에서 나온다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 네 단어

처음 보는 사람이 §1 부터 읽을 수 있게 먼저 잡는다.

| 용어 | 뜻 |
|---|---|
| **재조직 (reorg)** | 체인이 이미 만든 블록을 버리고 다른 갈래로 갈아타는 것. 그 블록에 들어 있던 트랜잭션은 **없던 일이 된다** |
| **최종성 (finality)** | 어떤 블록이 이제 재조직으로 뒤집히지 않는다는 보증. **확률적**(깊어질수록 뒤집힐 확률이 낮아짐)과 **결정적**(검증자가 합의로 못 박음)이 있다 |
| **확정 경계** | *"이 번호 이하의 블록은 확정이다"* 를 나타내는 숫자 하나. **이 티켓이 도입한 개념이다** |
| **감시 하한** | 재조직 감지가 다시 볼 블록의 아래쪽 끝. *"이 번호 이하는 다시 안 봐도 된다"* |

**확정 경계와 감시 하한은 같은 숫자가 아니다.** 이 구분이 이 티켓 설계의 중심이라 §3-3 에서 다시 다룬다.

### 왜 이게 중요한가

충전이 확정되면 사용자의 **Hard Balance** 가 오르고, Hard Balance 는 **인출의 유일한 근거**다. 뒤집힐 블록을 확정으로 읽으면 원장에는 "완료"가 찍히는데 체인에는 토큰이 없고, 그 인출은 온체인에서 거절된다.

전환 전 판정은 `깊이 ≥ CHAIN_CONFIRMATIONS` 였다 — **우리가 고른 숫자**다. Polygon 메인넷에는 157블록 재조직 전례가 있고 Amoy 는 검증자가 더 적다.

| | 전환 전 (`CHAIN_CONFIRMATIONS`) | 전환 후 (`finalized` 태그) |
|---|---|---|
| 소요 | 5블록 ≈ 5초 / 64블록 ≈ 64초 | **2~5초** |
| 성질 | **확률적** | **결정적** (milestone 합의) |
| 근거 | 우리가 정한 추측 | 체인이 준 보증 |

**더 빠르면서 더 강하다.** 보통은 둘 중 하나를 골라야 하는데 여기는 아니다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

### 1-1. 바뀐 파일

```text
be/
├── .env.example                                        주석 3곳 (로컬 · 폴백 · Amoy 절)
└── src/
    ├── clients/chain/
    │   ├── finality.port.ts                            ★ getReorgWatchFloor() 추가
    │   ├── finality.decision.ts                        ★ 사실 2개 → 확정 경계 1개
    │   ├── finality.decision.spec.ts                     픽스처 갱신 (기대값 불변)
    │   ├── finality.module.ts                            provider 를 만들어 주입
    │   └── adapters/
    │       ├── rpc-finality.adapter.ts                 ★★ 태그 우선 · 지원 판정 · 폴백
    │       ├── rpc-finality.adapter.spec.ts            ★ 신규 (18 케이스)
    │       └── mock-finality.adapter.ts                  getReorgWatchFloor() 구현
    ├── common/config/env.schema.ts                       두 변수 주석 갱신
    ├── indexer/mint-finality.service.spec.ts             스텁에 메서드 추가
    └── modules/point-transactions/
        ├── charge-recovery.service.ts                  ★ 감시 하한을 포트에 묻는다
        └── charge-recovery.service.spec.ts               더블·기대 갱신

be/test/charge-recovery.integration-spec.ts               더블에 메서드 추가
```

### 1-2. 판정이 흐르는 길

```text
                     MintFinalityService          ChargeRecoveryService
                     (충전 확정 → Hard)            (재조직 감지 → 복구)
                            │                             │
                       check(...)              getReorgWatchFloor(chainId)
                            │                             │
                            ▼                             ▼
        ┌──────────────────────  FinalityPort  ──────────────────────┐
        │                     RpcFinalityAdapter                     │
        │                             │                              │
        │                        probe()  ← 지원 여부 1회 판정 후 캐시  │
        │              ┌──────────────┴──────────────┐               │
        │        지원 (finalized)                 미지원 (폴백)         │
        │              │                              │              │
        │   경계 = finalized 번호        경계 = 최신 − CHAIN_CONFIRMATIONS │
        │   하한 = finalized 번호        하한 = 최신 − REORG_WATCH_BLOCKS  │
        │              └──────────────┬──────────────┘               │
        └─────────────────────────────┼──────────────────────────────┘
                                      ▼
                              decideFinality()
                    ① 해시 다름 → REORGED  (두 경로 공통)
                    ② 번호 ≤ 경계 → FINAL, 아니면 PENDING
```

**조회는 어댑터, 해석은 순수 함수.** 전환 전의 이 분리를 그대로 유지했다 — 판정 규칙을 어댑터에 복제하면 목 어댑터와 규칙이 갈라져, 규칙이 틀려도 목 위의 테스트는 계속 통과한다.

### 1-3. 설정값의 역할이 어떻게 바뀌었나

| 변수 | 전환 전 | 전환 후 |
|---|---|---|
| `CHAIN_CONFIRMATIONS` | ① 인덱서 `safeHead` ② **확정 경계** | ① 그대로 ② **폴백 전용** |
| `REORG_WATCH_BLOCKS` | 감시 하한 (임의의 값) | **폴백 전용** — 지원 노드에서는 태그가 하한을 준다 |

---

## 2. 핵심 결정 — 두 규칙을 숫자 하나로 접었다

판정 함수에 `if (finalized 지원) … else …` 를 넣지 않았다. **두 방식이 결국 같은 것을 만들기 때문이다: 확정 경계라는 숫자 하나.**

그 근거는 대수적이다.

```text
옛 규칙   깊이 ≥ 확인 수        ⟺   최신 − 번호 ≥ 확인 수
새 규칙   번호 ≤ 확정 경계      ⟸   경계 = 최신 − 확인 수
```

**두 식이 항등이다.** 그래서 폴백 노드의 판정 결과가 전환 전후로 한 건도 달라지지 않는다 — 완료 기준의 *"358의 기존 스펙이 그대로 통과한다"* 가 우연이 아니라 이 항등식 때문에 보장된다.

분기를 함수 안에 뒀다면 판정 규칙이 둘이 되고, 하나가 틀려도 다른 쪽 테스트가 통과한다.

---

## 3. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 3-1. `finality.decision.ts` — 사실 두 개가 경계 하나로

```ts
export interface FinalityFacts {
  blockNumber: bigint;
  recordedHash: string;
  currentHash: string;
  finalityBoundary: bigint;   // ← latestBlockNumber + confirmations 를 대체
}

export function decideFinality(facts): Exclude<Finality, 'UNKNOWN'> {
  if (recordedHash.toLowerCase() !== currentHash.toLowerCase()) return 'REORGED';
  return blockNumber <= finalityBoundary ? 'FINAL' : 'PENDING';
}
```

**해시 우선순위를 건드리지 않았다.** 이 함수의 가장 중요한 성질이고, 뒤집히면 재조직이 *"조금 더 기다리면 되는 상태"* 로 취급되어 그 충전이 영원히 판정을 기다린다.

🔴 **`finalized` 노드에서도 해시 대조를 건너뛰지 않는다** (요구사항 4). 경계가 결정적이라는 것은 *"경계 이하는 뒤집히지 않는다"* 는 뜻이지 *"우리가 기록한 해시가 그 블록의 것이 맞다"* 는 뜻이 아니다. 관측이 경계 **위**에서 이뤄졌다면 그 사이에 뒤집혔을 수 있고, 그것을 잡는 것이 해시 대조다.

### 3-2. `rpc-finality.adapter.ts` — 지원 판정을 한 번의 왕복에 담았다

```ts
private finalizedSupported: boolean | null = null;   // null = 아직 모른다
```

지원 여부를 물을 때 **`finalized` 와 `latest` 를 함께 던지고 결과를 대조한다.**

| `finalized` | `latest` | 결론 |
|---|---|---|
| 성공 | — | 지원. `true` 로 굳힌다 |
| 실패·`null` | 성공 | **미지원.** `false` 로 굳히고 warn 1회 |
| 실패 | 실패 | 노드 장애. **굳히지 않는다** — 다음 틱에 다시 판정 |

🔴 **3행이 이 설계의 핵심이다.** 실패를 무조건 "미지원"으로 굳히면 **첫 틱의 일시적 네트워크 오류 하나가 재시작 전까지 결정적 최종성을 영구히 꺼 버린다.** 같은 왕복에서 `getBlockNumber()` 가 성공했다는 것이 *"노드에는 닿았고 이 태그만 못 준다"* 의 증거다.

**RPC 호출 수는 전환 전과 같다.**

| 상태 | 호출 |
|---|---|
| 첫 호출 (지원 판정) | `getBlock('finalized')` + `getBlockNumber()` + `getBlock(n)` = 3 |
| 이후 · 지원 | `getBlock('finalized')` + `getBlock(n)` = 2 |
| 이후 · 미지원 | `getBlockNumber()` + `getBlock(n)` = 2 |

판정이 굳으면 **필요 없는 쪽을 아예 부르지 않는다.** 매 판정마다 지원 여부를 다시 물으면 미지원 노드의 RPC 가 두 배가 된다(요구사항 2 의 목적).

> ⚠️ **요구사항의 *"기동 시 1회"* 를 *"첫 호출 시 1회"* 로 읽었다.** 이 어댑터는 `useFactory` 로 만들어져 생성자에서 `await` 할 수 없고, 기동 시점에 노드가 안 떠 있으면 위 표 3행의 오판이 그대로 일어난다. 요구의 목적(*"매 판정마다 시도하지 않는다"*)은 그대로 만족한다.

### 3-3. `finality.port.ts` · `charge-recovery.service.ts` — 감시 하한을 포트가 준다

전환 전에는 복구 서비스가 직접 계산했다.

```ts
// 전환 전
const head = await this.chain.getLatestBlockNumber();
const floor = head > this.reorgWatchBlocks ? head - this.reorgWatchBlocks : 0n;
```

지금은 포트에 묻는다.

```ts
// 전환 후
const floor = await this.finality.getReorgWatchFloor(this.chainId);
if (floor === null) { /* 이번 틱 감지 건너뜀 */ }
```

#### 🔴 왜 확정 경계를 그대로 쓰지 않았나

`finalized` 지원 노드에서는 **둘이 같다** — 결정적이라 확정된 것이 뒤집히지 않으므로 다시 볼 이유가 없다.

**폴백에서는 달라야 한다.** 확인 수 규칙은 확률적이라 **한 번 `FINAL` 로 찍은 블록도 뒤집힐 수 있다.** 하한을 확정 경계(`최신 − 64`)에 맞추면 그 블록이 재검사 대상에서 빠져 재조직을 영영 못 잡는다. 359 가 `REORG_WATCH_BLOCKS=500`(확정 깊이 64의 약 7.8배)을 고른 이유가 이것이다.

| 노드 | 확정 경계 | 감시 하한 | 둘의 관계 |
|---|---|---|---|
| `finalized` 지원 | `finalized` 번호 | `finalized` 번호 | **같다** |
| 미지원 (폴백) | 최신 − `CHAIN_CONFIRMATIONS` | 최신 − `REORG_WATCH_BLOCKS` | **하한이 더 깊다** |

> 📌 **티켓 본문은 `REORG_WATCH_BLOCKS` 제거를 범위로 잡았지만, 폴백 경로가 요구사항 1 로 남아 있는 한 지울 수 없다.** 계획서 §4 에서 세 안을 제시하고 **B(폴백 전용으로 축소)** 로 확인받았다. 티켓이 기대한 *"경계가 체인이 알려주는 정확한 값이 된다"* 는 지원 노드에서 그대로 달성된다.

#### `null` 을 `0n` 으로 대신하지 않는다

```ts
if (floor === null) {
  this.logger.warn('재조직 감시 하한을 얻지 못해 재조직 감지 건너뜀');
  return [];
}
```

`0n` 은 *"전부 감시 대상"* 이라는 뜻이다. 노드가 죽은 상태에서 그 값을 쓰면 확정된 줄 전부를 매 틱 판정하려 들고, **그 판정은 어차피 전부 `UNKNOWN`** 이다.

### 3-4. `finality.module.ts` — provider 를 밖에서 만든다

생성자를 `rpcUrl: string` → `provider: JsonRpcProvider` 로 바꿨다. 어댑터가 URL 로 직접 만들면 **가짜 provider 를 넣을 자리가 없어 지원 판정과 폴백 경로를 단위 테스트로 볼 수 없다.**

형제 어댑터(`rpc-chain` · `rpc-admin-tx` · `rpc-relayer-tx`)는 건드리지 않았다 — 이 티켓 범위가 아니다.

### 3-5. `rpc-finality.adapter.spec.ts` — 신규

이 티켓이 넣은 것은 전부 런타임 분기다. 테스트가 없으면 **미지원 경로가 실제 미지원 노드를 만나기 전까지 한 번도 실행되지 않고, 그때는 이미 확정 판정이 멈춰 있다.**

판정 **규칙**은 여기서 보지 않는다(`finality.decision.spec.ts` 의 몫). 여기서 보는 것은 *"어떤 숫자를 경계로 넘겼는가"* 와 *"노드에 몇 번 물었는가"* 다.

---

## 4. 검증 결과

전부 실제로 실행한 명령과 그 출력이다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest` (단위) | ✅ **44 suites · 847 tests passed** |
| `pnpm --filter be test:e2e` (통합·e2e) | ✅ **35 suites passed · 705 tests passed** (3 suites · 29 tests skipped, 6 todo) |
| `pnpm lint` | ✅ 통과 |
| `pnpm typecheck` | ✅ 통과 |
| `pnpm depcruise` | ✅ `no dependency violations found (271 modules, 1130 dependencies cruised)` |

### 계획서 §5 의 검증 항목 대조

| # | 항목 | 결과 |
|---|---|---|
| 1 | 판정 규칙이 경계 기반으로 바뀌어도 결과가 같다 | ✅ `finality.decision.spec.ts` — **기대값 수정 없이** 픽스처만 갱신 후 통과 |
| 2 | 지원 노드에서 `finalized` 로 판정한다 | ✅ 신규 스펙 |
| 3 | 미지원 노드에서 확인 수로 폴백한다 | ✅ 신규 스펙 |
| 4 | 지원 판정이 1회만 일어난다 | ✅ `finalizedCalls(getBlock)` 로 호출 인자를 세어 확인 |
| 5 | warn 이 1회만 찍힌다 | ✅ `Logger.prototype.warn` 스파이 |
| 6 | 해시 불일치가 여전히 `REORGED` | ✅ 양쪽 스펙 |
| 7 | 358 의 기존 스펙이 그대로 통과한다 | ✅ `mint-confirm` · `charge-recovery` · `point-charge` 통합 전부 통과 |
| 8 | 모듈 경계 | ✅ `pnpm depcruise` |
| 9 | 린트 · 타입 | ✅ 각각 1회 실행 |

### 스킵된 3개 통합 스펙에 대하여

`rpc-chain` · `rpc-claim` · `rpc-withdrawal` 통합 스펙이 스킵됐다. **이 변경과 무관하다** — 로컬 hardhat 노드가 떠 있을 때만 도는 스펙이고(`const maybe = READY ? describe : describe.skip`), 셋 다 `FinalityPort` 를 쓰지 않는다.

---

## 5. 아직 안 끝난 것 · 남은 위험

| # | 항목 | 상태 |
|---|---|---|
| 1 | **Amoy 공개 RPC 가 `finalized` 를 주는지 실측하지 않았다** | 🔴 **미확인.** 요구사항 1 이 *"미리 단정하지 않는다"* 이므로 코드는 양쪽 다 동작하지만, 실제로 어느 경로를 타는지는 기동 로그로 확인해야 한다 — `finalized 블록 태그를 지원하지 않는 노드입니다` warn 이 **없으면** 태그를 쓰고 있는 것이다 |
| 2 | **실제 Amoy 배포 환경변수의 `CHAIN_CONFIRMATIONS`** | 🔴 **이 티켓 범위 밖.** `.env.example` 은 예시일 뿐이라 배포에 반영되지 않는다. 폴백을 탈 경우 64 가 필요하고, 인덱서 `safeHead` 는 태그 지원 여부와 무관하게 이 값을 쓴다 |
| 3 | **인덱서 `safeHead` 는 여전히 `CHAIN_CONFIRMATIONS` 다** | 의도적으로 남겼다. 인덱서는 확정 전 블록도 읽어야 화면 지연이 줄어 확정 판정과 **같은 문제가 아니다.** 🔴 그래서 *"이제 폴백 전용이니 낮춰도 된다"* 가 아니다 — 낮추면 인덱서가 확정 전 블록을 읽기 시작한다 |
| 3-1 | 🔴 **한 변수가 두 역할을 먹이는 것 자체가 남은 위험이다** | **인덱서를 빠르게 하려고 이 값을 낮추면, `finalized` 미지원 노드에서 확정 경계까지 함께 얕아진다.** 지원 여부를 실측하지 않았으므로(1번), *"인덱서만 빠르게"* 가 조용히 *"확정도 얕게"* 가 되는 경로가 열려 있다. 폴백 전용 변수(`FINALITY_FALLBACK_CONFIRMATIONS` 등)로 분리하면 닫힌다 — **이 티켓에서는 하지 않았고 별도 판단거리로 남긴다** |
| 4 | **폴백 경로의 `REORG_WATCH_BLOCKS` 는 여전히 임의의 값** | 그보다 깊은 재조직은 못 잡는다. 지원 노드에서는 해소됐다 |
| 5 | **로컬 hardhat 의 `finalized` 응답을 확인하지 않았다** | 로컬은 `CHAIN_ADAPTER=mock` 이라 이 어댑터를 타지 않는다. `rpc` 로 로컬 hardhat 에 붙이는 경우 태그 응답에 따라 경로가 갈리는데, 어느 쪽이든 재조직이 없어 동작에 차이가 없다 |
| 6 | **재조직 감지부 자체는 여전히 충전 모듈 안에 있다** | [431](https://ssafy.atlassian.net/browse/S15P21A503-431) 이 도메인 횡단으로 들어 올릴 자리다. 이 티켓은 하한 계산만 포트로 옮겼다 |

### 완료 기준 대조

> 지원 노드에서 `finalized` 기준으로 판정하고 → ✅
> 미지원 노드에서는 기존 확인 수 규칙으로 폴백하며 → ✅
> 해시 불일치는 여전히 `REORGED` 로 판정한다 → ✅
> 358의 기존 스펙이 그대로 통과한다 → ✅

**완료 기준 4개를 모두 충족했다.** 다만 위 1번(Amoy 실측)은 완료 기준에 없는 사후 확인 항목이고, 실제로 어느 경로를 타는지는 배포 후 로그로만 알 수 있다.
