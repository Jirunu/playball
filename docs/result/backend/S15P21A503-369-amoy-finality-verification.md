# S15P21A503-369 결과 — Amoy 최종 확정 기반 Hard 전환 검증

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-369](https://ssafy.atlassian.net/browse/S15P21A503-369) |
| 제목 | [BE] Amoy 최종 확정 기반 Hard 전환 검증 |
| 브랜치 | `feature/S15P21A503-369-amoy-finality-verification` (base `develop` = `57488f0`) |
| 계획서 | [`docs/plan/backend/S15P21A503-369-amoy-finality-verification.md`](../../plan/backend/S15P21A503-369-amoy-finality-verification.md) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) |
| SP · 우선순위 | 5 · Medium |

**한 줄 결과** — 확정 판정 네 경로를 실 Amoy 에 붙여 전부 확인했다. 그 과정에서 **`finalized` 태그의 지연은 태그의 성질이 아니라 노드의 성질이고, 같은 노드에서 한 시간 넘게 멈추기도 한다**는 것을 실측했다. 코드·문서 세 곳이 그 지연을 *"2~5초"* 로 단정하고 있었다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 넷

| 말 | 뜻 |
|---|---|
| **확정 경계** | 이 번호 **이하**의 블록은 확정으로 본다는 기준선. `finalized` 태그를 주는 노드에서는 그 번호가 곧 경계다 |
| **`finalized` 블록 태그** | 노드가 *"여기까지는 뒤집히지 않는다"* 고 답하는 블록. **무엇에 매핑할지는 제공자가 정한다** — 이 문서의 핵심 |
| **`safeHead`** | 인덱서가 *"여기까지 읽어도 안전하다"* 고 보는 블록. S15P21A503-509 이후 **확정 경계와 같은 값**이다 |
| **Soft → Hard 전환** | 선지급된 포인트를 온체인 확정 뒤 진짜 잔액으로 바꾸는 일. 이 티켓이 검증한 동작 |

---

## 1. 🔴 착수하자마자 전제가 흔들렸다

### 1-1. 지금까지 이 경로를 실환경에서 본 적이 없다

| 티켓 | 결과 문서 최초 커밋 | 그때의 확정 판정 |
|---|---|---|
| **368** Amoy 왕복 (실제 온체인 충전·베팅 완주) | **2026-09-09** | `finalized` **이전** — 확인 수 규칙 |
| 430 `finalized` 태그 도입 | 2026-09-10 | — |
| 509 인덱서 `safeHead` 를 태그로 | 2026-09-11 | — |
| 578 prod RPC 를 Alchemy 로 | 2026-09-15 | — |

**368 의 성공적인 왕복이 검증한 것은 지금의 코드 경로가 아니다.** 430 결과 문서 §5 가 스스로 적어 두었다.

> 1 · **Amoy 공개 RPC 가 `finalized` 를 주는지 실측하지 않았다** — 🔴 **미확인.**

### 1-2. 그리고 `.env.example` 의 근거가 실제로는 없었다

`be/.env.example` 은 *"prod 가 쓰는 Alchemy Amoy 는 finalized 태그를 지원한다 **(S15P21A503-578 실환경 확인)**"* 라고 적었다. 그런데 578 결과 문서 §5 검증표의 네 항목은 **전부 저장소 위생 검사**(키 grep · 금지 경로 · diff 위치)이고, 문서 자신이 *"EC2 쪽 검증은 사람이 했다. 이 문서 작성자는 EC2 에 접속하지 않았다"* 라고 적는다.

**지원 여부를 실제로 확인한 것은 이 티켓이다.** 근거 표기를 369 로 고쳤다.

### 1-3. 티켓 문구 하나는 그대로 받으면 안 됐다

티켓은 *"RPC 오류·미지원 시 **보류**"* 로 둘을 묶었다. **코드는 정반대로 처리하고 그것이 의도다.**

| 상황 | 포트 반환 | 인덱서 | 확정 판정 |
|---|---|---|---|
| 오류 (닿지 못함) | `UNKNOWN` | **보류** — 틱을 건너뛴다 | 큐 뒤로 밀고 상태 유지 |
| 미지원 (태그 없는 노드) | `UNSUPPORTED` | **폴백** — `latest − CHAIN_CONFIRMATIONS` | 확인 수 규칙으로 판정 |

`finality.port.ts:25-31` 이 이유를 적어 두었다 — 둘을 뭉개면 *"태그를 주는 노드의 일시적 조회 실패 하나가 그 틱을 확률적 규칙으로 끌어내린다."* 티켓 문구대로 기대했다면 **정상 동작을 실패로 적었을 것이다.**

---

## 2. 🔴 핵심 발견 — 지연은 태그가 아니라 **노드**의 성질이다

### 2-1. 같은 노드가 한 시간 만에 10시간 → 2블록

`polygon-amoy-bor-rpc.publicnode.com` 한 곳을 시간대별로 찍은 값이다 (2026-09-15).

| 시각 (KST) | `latest` | `finalized` | 격차 |
|---|---|---|---|
| 09:20 | 47,610,938 | 47,575,299 | **35,639 블록 = 9.90시간** |
| 10:05 | 47,612,198 | **47,575,299 (그대로)** | 36,652 블록 = 10.16시간 |
| 10:50 | 47,613,046 | 47,613,044 | **2 블록** |

**태그가 한 시간 넘게 같은 블록에 멈춰 있다가 한꺼번에 따라잡았다.** 상시 지연이 아니라 체크포인트 정체다. 같은 시각 `polygon-amoy.drpc.org` 는 47,576,754 로 publicnode 보다 1,455 블록 앞서 있었다 — **정체 지점조차 노드마다 다르다.**

### 2-2. prod 의 Alchemy 는 그 시간 내내 머리에 붙어 있었다

`/health` 는 `indexer.safeHead` 를 공개한다(`health.controller.ts:78`). 509 이후 그 값이 곧 `finalized` 이므로, **API 키 없이** prod 노드의 태그를 읽을 수 있다.

```json
{"success":true,"data":{"db":"ok","indexer":{
  "lastProcessedBlock":"47611951","safeHead":"47611951","lag":0,
  "lastTickAt":"2026-09-15T01:02:10.963Z","consecutiveFailures":0}}}
```

블록 #47,611,951 의 체인 타임스탬프는 `01:02:05Z` 다. 틱이 그 값을 기록한 `01:02:10.963Z` 기준 **6.0초 전 블록**이고, 그 사이의 DB·RPC 처리 시간을 빼면 조회 시점에 머리보다 **4~5 블록 뒤**였다.

그 값이 `latest − 5` 인지(폴백) milestone 인지 가르려고 `safeHead` 를 반복 표본으로 관찰했고, **불규칙하게 뛰는 것**을 확인했다. 폴백이면 `latest − 5` 를 초당 1블록씩 매끄럽게 따라간다. **milestone 매핑이다.**

| 제공자 | 매핑 | 머리와의 격차 |
|---|---|---|
| **Alchemy (prod)** | milestone | **0~16 블록**, 불규칙 |
| publicnode · drpc (공개) | L1 체크포인트 | 정상일 땐 1~3 블록, **정체 시 10시간** |

### 2-3. 그래서 무엇이 위험한가

509 이후 인덱서 `safeHead` 가 같은 태그를 쓴다.

```ts
// be/src/indexer/indexer.service.ts
const safeHead =
  finalizedHead.kind === 'FINALIZED'
    ? finalizedHead.blockNumber          // ← 태그가 멈추면 여기도 멈춘다
    : latest - BigInt(this.confirmations);
```

**태그가 멈추면 인덱싱 전체가 멈춘다** — 베팅 확정 표시 · 상금 수령 반영 · 정산 · Soft→Hard 가 전부 그 경로다.

🔴 **그런데 에러가 나지 않는다.** 커서가 멈춘 경계를 곧 따라잡으므로 `/health` 의 `lag` 은 **0** 이 된다. `lag = safeHead − lastProcessedBlock` 이라 *"목표를 얼마나 따라잡았나"* 만 보고, **목표 자체가 10시간 뒤라는 것은 보지 않는다.** 457 이 만든 관측 수단의 사각이다.

그리고 578 은 **하루에 RPC 제공자를 세 번 바꿨다.** 그 런북의 후보 노드 검증 항목은 `eth_getLogs` 뿐이라, **그 검사를 통과한 노드가 인덱서를 몇 시간 뒤로 보낼 수 있다.**

---

## 3. 구조 — 무엇이 어디에 생겼나

```text
be/test/amoy-finality.integration-spec.ts   신규 — 실 RPC 게이트 스펙 10건
be/src/clients/chain/adapters/
  rpc-finality.adapter.ts                   JSDoc: "2~5초" 단정 → 노드별 실측표
be/src/indexer/indexer.service.ts           JSDoc: 같은 단정 + lag 사각 경고
be/.env.example                             Amoy 절: 근거를 578 → 369, 제공자별 표,
                                            노드 교체 시 finalized 확인 절차
docs/plan|result/backend/…-369-….md         계획서 · 이 문서
```

**동작을 바꾼 코드는 없다.** `src/` 변경은 전부 주석이다.

### 3-1. 개인키 없이 실 체인을 검증하는 방법

확정 판정의 입력은 좌표 셋뿐이다 (`mint-finality.service.ts` 의 `judge`).

```text
실 Amoy RPC ──읽기──> 블록 번호 · 블록 해시
                          │
                          ▼
            chain_events + PAID 충전 줄 시드   (로컬 DB)
                          │
                          ▼
   MintFinalityService.tick() ─> RpcFinalityAdapter ─읽기─> 실 Amoy
                          │
                          ▼
              COMPLETED + hardBalance 증가
```

그래서 이 스펙은 `rpc-chain` 과 달리 **`CHAIN_E2E_*_PRIVATE_KEY` 를 받지 않는다.** URL 하나면 돈다.

```powershell
$env:CHAIN_E2E_RPC_URL="https://polygon-amoy-bor-rpc.publicnode.com"
$env:CHAIN_E2E_CHAIN_ID="80002"
pnpm --filter be exec jest --config ./test/jest-e2e.json test/amoy-finality
```

온체인 민팅은 368 이 이미 했고(`0x81136b25…02f9a18c`), 티켓도 *"기존 환경 설정·배포 작업은 중복하지 않는다"* 라고 적는다.

---

## 4. 코드 — 왜 그렇게 썼나

### 4-1. 격차가 좁을 때의 경합을 **스킵으로 덮지 않았다**

첫 구현은 `beforeAll` 에서 읽은 `latest` 를 *"확정 전 블록"* 으로 썼다. 격차가 2 블록이던 시각에 **3건이 깨졌다** — 검사가 도는 몇 초 사이에 그 블록이 확정된 것이다.

다음 판에서 *"격차 3 미만이면 건너뛴다"* 로 막았더니 **통과는 했지만 두 건이 스킵됐다.**

```text
Tests: 9 passed   ← 초록불
[amoy-finality] 격차 2 블록은 시드 경합을 못 피해 H 를 건너뛴다
[amoy-finality] 격차 1 블록은 시드 경합을 못 피해 혼합 케이스를 건너뛴다
```

🔴 **그건 완료 기준 1번(확정 전 차단)이 검증되지 않은 채 초록불이 된 것이다.** S15P21A503-469 에서 겪은 *"경계 양쪽 응답이 같아 변이가 0건을 잡은"* 것과 같은 종류의 공허함이다. 그래서 스킵을 버리고 두 가지로 바꿨다.

**① 창을 줄였다.** 좌표를 비워 시드해 두고, 머리를 읽은 **직후 UPDATE 한 번**으로 채운 뒤 바로 틱을 돈다.

```ts
return {
  chargeId: charge.id,
  // 🔴 **경합 창이 이 한 문장이다.**
  pointAt: async (ref: BlockRef) => {
    await prisma.chainEvent.update({
      where: { id: event.id },
      data: { blockNumber: ref.number, blockHash: ref.hash },
    });
  },
};
```

**② 져도 다시 한다.** `untilWon` 이 상태를 되돌리고 새 머리로 최대 5회 재시도하며, **끝까지 지면 스킵이 아니라 실패**다 — 시도별 관측값을 메시지에 담는다.

### 4-2. `getFinalizedHead` 결과를 단정하지 않는다

```ts
expect(['FINALIZED', 'UNSUPPORTED']).toContain(result.kind);
```

지원 여부를 단정하면 **제공자를 바꾼 순간 빨간불이 뜨는데 그것은 코드 회귀가 아니다.** 이 테스트의 목적은 판정이 아니라 관측이라, 값을 콘솔에 남기는 쪽으로 만들었다.

### 4-3. provider 는 재사용하고 어댑터만 새로 만든다

어댑터가 `finalized` 지원 판정을 인스턴스에 캐시한다(`finalizedSupported`). 테스트마다 새 어댑터여야 앞 테스트가 굳힌 판정이 넘어오지 않는다. 반대로 provider 까지 새로 만들면 소켓이 테스트 수만큼 쌓인다 — `afterAll` 에서 `provider.destroy()` 한다.

### 4-4. 시드가 불변식을 먼저 깨지 않게 한다

사용자를 `softBalance: AMOUNT` 로 만들고 충전 줄을 둘 시드하면 **I3(`softBalance = Σ CHARGE.softGranted`)가 시드 단계에서 깨진다.** 그러면 `afterEach` 의 불변식 그물이 **판정 결과와 무관하게** 빨간불을 낸다. Soft 는 0 에서 시작하고 줄을 만들 때마다 같은 만큼 올린다.

---

## 5. 검증 결과

### 5-1. 실 Amoy 10건

```text
[amoy-finality] rpc=https://polygon-amoy-bor-rpc.publicnode.com chainId=80002
  latest    #47614050 0xc71a294dd6f4f30c0f61dbc1a15edd0a34134d50111e75554104efbfb645947f
  finalized #47614048 0xfa84d8bdef5cad511ce9600636e9ca6b1f1f1766edf463d104b94cedd2f99dd4
  gap       2 블록
[amoy-finality] A: kind=FINALIZED #47614050 (그 시점 gap=3)

Tests: 10 passed, 10 total
```

**스킵 0건이다.**

| # | 검증 | 결과 |
|---|---|---|
| A | `getFinalizedHead` 가 `FINALIZED` 를 준다 | ✅ #47,614,050 |
| B | 확정 경계 **위** 블록 → `PENDING` | ✅ 첫 시도에 이김 |
| C | 확정 경계 **이하** 블록 → `FINAL` | ✅ |
| D | 해시 불일치 → `REORGED` | ✅ |
| E | 다른 체인 → `UNKNOWN` | ✅ |
| F | 닿지 않는 노드 → `check`·`getFinalizedHead` `UNKNOWN`, `getReorgWatchFloor` `null` | ✅ |
| G | **확정 전에는 전환하지 않는다** — `PAID` 유지 · Hard 0 | ✅ |
| H | **확정 뒤 전환하고, 다시 돌려도 한 번만** | ✅ |
| I | **틱이 겹쳐도 한 번만** — 조건부 갱신 | ✅ |
| J | 확정·미확정이 섞여도 확정된 것만 전환 | ✅ |

### 5-2. 변이 실측 — 두 건 다 예측대로 잡혔다

**변이 1** — `decideFinality` 의 `blockNumber <= finalityBoundary` 를 `>` 로 뒤집었다.

```text
Tests: 6 failed, 4 passed
● 확정 경계 위의 블록은 PENDING …  #47613516 -> FINAL   (5회 전부)
● 확정 경계 이하의 블록은 FINAL …  Expected "FINAL" / Received "PENDING"
```

🔴 **B 와 C 가 서로 반대 방향으로 깨졌다.** 이것이 경계 테스트가 공허하지 않다는 증거다 — 한쪽만 깨졌다면 그 테스트는 경계를 보고 있지 않은 것이다.

**변이 2** — `complete()` 의 `where: { id, status: PAID }` 에서 `status` 를 뺐다.

```text
Tests: 1 failed, 9 passed
● 틱이 겹쳐도 한 번만 전환한다 — Expected: 1 / Received: 2
```

🔴 **이 변이를 잡은 것은 겹침 테스트 하나뿐이다.** 계획서 §5 의 4번은 원래 *"G 의 두 번째 틱"* 으로 잡겠다고 적었는데, **그것으로는 0건을 잡는다** — 순차 두 번째 틱에서 그 줄은 이미 `COMPLETED` 라 `findMany` 후보에서 빠지고 `complete()` 에 도달하지 않는다. 계획이 겨냥한 변이가 **닿지 않는 곳에 있었다.** 그래서 두 틱을 `Promise.all` 로 겹쳐 돌리는 테스트를 추가했다.

### 5-3. 회귀와 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest` (단위) | ✅ **61 suites · 1,256 tests passed** |
| `pnpm --filter be test:e2e` (통합·e2e) | ✅ **44 suites passed** / 48 (4 skipped) · 839 passed · 39 skipped · 3 todo |
| `pnpm lint` | ✅ (1회 재실행 — 아래) |
| `pnpm typecheck` | ✅ |
| `pnpm depcruise` | ✅ `no dependency violations found (334 modules, 1404 dependencies cruised)` |

`pnpm lint` 첫 실행에서 prettier 줄바꿈 1건이 걸려 **포맷만** 고치고 다시 돌렸다. 로직 변경은 없다.

### 5-4. 게이트가 조용히 통과하지 않는다

```text
[amoy-finality] CHAIN_E2E_RPC_URL 이 없어 실 체인 확정 판정 검증을 건너뜁니다
  (파일 머리말의 실행 방법 참고). 개인키는 필요 없습니다.
Test Suites: 1 skipped   Tests: 10 skipped
```

CI 는 이 환경변수가 없으므로 **항상 스킵된다.** 그것이 의도다 — 공개 노드를 CI 가 매 빌드 두드리면 578 이 겪은 레이트리밋 사고를 우리가 만든다.

### 5-5. 실행하지 못한 검증

- 🔴 **prod 의 Alchemy 에 이 스펙을 직접 붙이지 못했다.** URL 에 API 키가 들어 있어 받을 수 없다. Alchemy 에 대한 결론(§2-2)은 **`/health` 의 `safeHead` 관찰**에서 나온 것이고, 스펙 10건은 공개 노드에서 돌렸다.
- **미지원(`UNSUPPORTED`) 노드를 실물로 보지 못했다.** Amoy 공개 노드 두 곳이 모두 태그를 준다. 그 경로는 430 의 단위 스펙(`rpc-finality.adapter.spec.ts`)이 목으로 덮는다.
- **`finalized` 정체를 재현하지 못했다.** 09:20~10:05 사이에 실제로 관측했지만 원할 때 만들 수 있는 상황이 아니다. 정체 중의 인덱서 거동은 **측정이 아니라 코드로부터의 추론**이다(§2-3).

---

## 6. 완료 기준 대조

| 완료 기준 | 결과 |
|---|---|
| 최종 확정 전 Hard 전환 차단 | ✅ G — `PAID` 유지 · Hard 0 · `pending=1` |
| 확정 후 **1회** 전환 | ✅ H (순차 재실행) + I (겹친 틱) |
| RPC **오류** 시 보류 | ✅ F — `UNKNOWN`, 잔액 불변 |
| RPC **미지원** 시 | ⚠️ 실물 미지원 노드를 못 찾았다. 🔴 **그리고 기대값이 "보류" 가 아니라 "폴백" 이다** (§1-3) |
| **사용 RPC 와 판정 근거 기록** | ✅ §2 · §5-1 — 노드 · 블록 번호 · 해시 · 시각 원문 |
| 기존 환경 설정·배포 작업 중복 금지 | ✅ 온체인 쓰기 0건 · `be/.env` 무수정 · prod 무접속 |

---

## 7. 하지 않은 것

- **온체인 쓰기를 하지 않았다.** 민팅 · 베팅 · 이벤트 생성 전부.
- **개인키를 받지 않았다.**
- **`be/.env` 를 건드리지 않았다** (368 §3-7 의 함정).
- **`safeHead` 의 출처를 바꾸지 않았다.** 실측이 509 의 판단에 새 조건을 붙이지만 그것은 동작 변경이다 — §8-1.
- **`CHAIN_CONFIRMATIONS` 값을 바꾸지 않았다.** prod 가 milestone 경로를 타므로 431 의 5 는 유효하다.
- **인프라 런북(`docs/result/infra/…-578-….md`)을 고치지 않았다.** 다른 파트 영역이라 §8-1 로 넘긴다.

---

## 8. 남은 위험

### 8-1. 🔴 노드 교체 검증에 `finalized` 항목이 없다 — 후속 티켓이 필요하다

578 런북 ③ 은 후보 노드를 `eth_getLogs` 로만 검증한다. **그 검사를 통과한 노드가 인덱서를 몇 시간 뒤로 보낼 수 있고, 그동안 `/health` 는 `lag: 0` 으로 건강해 보인다.**

`be/.env.example` 에 확인 절차를 적어 두었지만, **런북 자체와 `/health` 의 관측 항목은 이 티켓의 범위 밖**이다. 두 가지가 후보다.

1. 런북 ③ 에 `finalized` 격차 확인을 추가한다 (인프라 영역).
2. `/health` 에 `latest − safeHead` 를 노출하거나, 그 격차가 임계를 넘으면 경보한다 (BE 영역, 457 의 연장).

### 8-2. 한 변수가 두 역할을 먹이는 문제는 그대로다

430 결과 문서 §5 3-1 이 이미 지목했다 — `CHAIN_CONFIRMATIONS` 가 *"인덱서 마진"* 과 *"폴백 확정 경계"* 를 겸한다. **지금 prod 는 milestone 경로라 이 값이 쓰이지 않아 드러나지 않을 뿐이다.** 제공자가 바뀌어 폴백으로 내려가면 5 가 곧 확정 경계가 되고, `.env.example` 은 그 경우 64 를 권한다. **그 전환을 알아채는 장치가 기동 로그 한 줄뿐이다.**

### 8-3. 이 스펙은 CI 가 돌리지 않는다

의도한 설계지만(§5-4), 그래서 **회귀를 자동으로 막지 못한다.** 확정 판정을 고칠 때 사람이 기억해서 돌려야 한다. 파일 머리말에 실행 방법을 적어 둔 것이 유일한 장치다.

### 8-4. 경합 재시도는 격차가 0 인 노드에서 실패한다

`untilWon` 이 5회 모두 지면 **실패**다. 확정 경계가 머리에 완전히 붙는 노드(로컬 hardhat 등)에서는 *"확정 전 블록"* 이 존재하지 않아 그렇게 된다. 스킵으로 덮지 않기로 한 대가이고, 실패 메시지에 시도별 격차를 담아 원인이 바로 보이게 했다.
