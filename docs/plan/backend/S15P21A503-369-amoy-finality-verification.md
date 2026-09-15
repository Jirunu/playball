# S15P21A503-369 계획 — Amoy 최종 확정 기반 Hard 전환 검증

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-369](https://ssafy.atlassian.net/browse/S15P21A503-369) |
| 제목 | [BE] Amoy 최종 확정 기반 Hard 전환 검증 |
| 브랜치 | `feature/S15P21A503-369-amoy-finality-verification` (base `develop` = `57488f0`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) [DEV] 1.0 사용자가 포인트를 충전한다 |
| SP · 우선순위 | 5 · Medium |
| 링크 | implements [269](https://ssafy.atlassian.net/browse/S15P21A503-269) · relates [363](https://ssafy.atlassian.net/browse/S15P21A503-363) · [368](https://ssafy.atlassian.net/browse/S15P21A503-368) · [370](https://ssafy.atlassian.net/browse/S15P21A503-370) · blocks [453](https://ssafy.atlassian.net/browse/S15P21A503-453) |

**완료 기준 (티켓 원문)**
> 최종 확정 전 Hard 전환 차단, 확정 후 1회 전환, RPC 오류·미지원 시 보류를 확인하고 **사용 RPC와 판정 근거를 기록**한다. 기존 환경 설정·배포 작업은 중복하지 않는다.

---

## 1. 착수 전에 실측한 것 — 전제가 흔들린다

계획을 쓰기 전에 Amoy 공개 노드 두 곳에 직접 물었다. **결과가 코드·문서의 전제와 다르다.**

### 1-1. Amoy 의 `finalized` 는 약 10시간 뒤다

2026-09-15 측정. 두 노드가 독립적으로 같은 결론을 준다.

| 노드 | `latest` | `finalized` | 격차 |
|---|---|---|---|
| `polygon-amoy-bor-rpc.publicnode.com` | #47,610,938 | #47,575,299 | **35,639 블록 / 35,640초 = 9.90시간** |
| `polygon-amoy.drpc.org` | #47,610,940 | #47,576,754 | **34,186 블록 / 34,187초 = 9.50시간** |

두 노드의 `finalized` 가 서로 1,455 블록 다르다 — 완전히 멈춘 것이 아니라 **체크포인트가 그 간격으로 드문드문 올라오고 있다**는 뜻이다.

부수 관측:

- `safe` 태그는 **미지원**이다 — `{'code': -32000, 'message': 'safe block not found'}`.
- `bor_getLatestMilestone` 은 공개 노드에 **노출되지 않는다** (`-32601 method does not exist`).
- `rpc-amoy.polygon.technology` 는 **DNS 가 안 된다** (S15P21A503-578 §1-7 ①의 기록과 같은 증상).

### 1-2. 코드와 문서는 "2~5초" 라고 말한다

| 자리 | 문구 |
|---|---|
| `be/src/clients/chain/adapters/rpc-finality.adapter.ts:20-22` | *"Polygon PoS 는 Aalborg 이후 milestone 기반 결정적 최종성을 제공하고 `finalized` 블록 태그가 거기에 매핑된다. 확인 수 규칙보다 **빠르면서 강하다** — 2~5초"* |
| `be/src/indexer/indexer.service.ts:108-109` | *"그러면서 지연은 더 짧다 (Amoy 2~5초)"* |
| `be/.env.example` Amoy 절 | *"milestone 기반 결정적 최종성(2~5초)이라 확인 수 규칙보다 빠르고 강하다"* |

**실측은 9.5~9.9시간이다.** `finalized` 태그가 milestone 이 아니라 **L1 체크포인트**에 매핑되고 있다고 보면 설명이 된다. 어느 쪽이든 *"2~5초"* 는 이 노드들에서 사실이 아니다.

### 1-3. 그 차이가 그냥 문서 오류가 아닌 이유

S15P21A503-509 이후 **인덱서의 `safeHead` 가 곧 `finalized`** 다.

```ts
// be/src/indexer/indexer.service.ts:140-144
const safeHead =
  finalizedHead.kind === 'FINALIZED'
    ? finalizedHead.blockNumber          // ← 태그를 주면 무조건 이 값
    : latest - BigInt(this.confirmations);
```

`finalized` 가 10시간 뒤라면 **인덱서는 10시간 전 블록까지만 읽는다.** 베팅 확정 표시·상금 수령 반영·정산이 전부 그 경로이므로 화면 반영이 10시간 늦는다. 그리고 이 티켓의 주제인 Soft→Hard 전환도 같은 태그를 쓰므로(`RpcFinalityAdapter.resolveBoundary`) **충전이 10시간 동안 Soft 에 머문다.**

### 1-4. 🔴 지금까지 이 경로를 실환경에서 검증한 적이 없다

날짜를 맞춰 보면 드러난다.

| 티켓 | 결과 문서 최초 커밋 | 그때 확정 판정 경로 |
|---|---|---|
| 368 Amoy 왕복 (실제 온체인 충전·베팅 완주) | **2026-09-09** | `finalized` **이전** — 확인 수 규칙 |
| 430 `finalized` 태그 도입 | 2026-09-10 | — |
| 509 인덱서 `safeHead` 를 태그로 | 2026-09-11 | — |
| 578 prod RPC 를 Alchemy 로 | 2026-09-15 | — |

**368 의 성공적인 Amoy 왕복은 지금의 코드 경로가 아니다.** 그 뒤에 확정 판정과 인덱싱이 모두 태그로 넘어갔고, 그 조합은 Amoy 에서 한 번도 측정되지 않았다. 430 결과 문서 §5 가 스스로 그렇게 적어 두었다.

> 1 · **Amoy 공개 RPC 가 `finalized` 를 주는지 실측하지 않았다** — 🔴 **미확인.**

**이 티켓이 그 항목이다.**

### 1-5. 🔴 `.env.example` 의 Alchemy 근거는 검증표에 없다

`be/.env.example` 은 이렇게 단정한다.

> ✅ prod 가 쓰는 Alchemy Amoy 는 finalized 태그를 지원한다 — 그래서 5 를 유지한다 **(S15P21A503-578 실환경 확인)**

그런데 578 결과 문서 §5 검증 결과 표에는 그 측정이 **없다.** 네 항목 전부 저장소 위생 검사(키 grep · 금지 경로 · diff 위치)이고, 문서는 *"EC2 쪽 검증은 사람이 했다. 이 문서 작성자는 EC2 에 접속하지 않았다"* 라고 적는다.

**"지원한다" 와 "얼마나 뒤처지는가" 는 다른 질문이다.** 위 두 공개 노드도 태그를 *지원*한다 — 다만 10시간 뒤를 가리킨다. 지원 여부만 보고 `CHAIN_CONFIRMATIONS=5` 를 유지한 판단은 그 구분을 건너뛰었다.

---

## 2. 그래서 이 티켓이 무엇을 하는가

완료 기준 네 가지를 **Amoy 실 RPC 에 붙여** 확인하고, 위에서 드러난 어긋남을 기록·정정한다.

| # | 완료 기준 | 어떻게 확인하나 |
|---|---|---|
| 1 | 최종 확정 **전** Hard 전환 차단 | 실제 Amoy `latest` 근처 블록으로 `check()` → `PENDING` |
| 2 | 확정 **후** 1회 전환 | 실제 `finalized` 아래 블록으로 시드 → `tick()` 1회에 `COMPLETED`+Hard 증가, 2회째는 변화 없음 |
| 3 | RPC **오류** 시 보류 | 닿지 않는 URL → `check()` = `UNKNOWN`, `getFinalizedHead()` = `UNKNOWN` |
| 4 | RPC **미지원** 시 | 태그를 안 주는 노드 → `UNSUPPORTED` + 확인 수 폴백 |
| 5 | **사용 RPC 와 판정 근거 기록** | 결과 문서에 노드·블록 번호·해시·시각을 원문 그대로 |

### 2-1. 🔴 티켓 문구 하나를 그대로 받으면 안 된다 — "미지원 시 보류"

티켓은 *"RPC 오류·미지원 시 **보류**"* 라고 둘을 묶었다. **코드는 둘을 정반대로 처리하고, 그것이 의도다.**

| 상황 | 포트 반환 | 인덱서 | 확정 판정 |
|---|---|---|---|
| 오류 (닿지 못함) | `UNKNOWN` | **보류** — 틱을 건너뛴다 | `UNKNOWN` — 큐 뒤로 밀고 상태 유지 |
| 미지원 (태그 없는 노드) | `UNSUPPORTED` | **폴백** — `latest − CHAIN_CONFIRMATIONS` | 확인 수 규칙으로 판정 |

`finality.port.ts:25-31` 이 그 이유를 적어 두었다 — 둘을 뭉개면 *"태그를 주는 노드의 일시적 조회 실패 하나가 그 틱을 확률적 규칙으로 끌어내린다."*

**그러므로 4번의 기대값은 "보류" 가 아니라 "폴백" 이다.** 티켓 문구대로 보류를 기대하면 정상 동작을 실패로 적게 된다. 결과 문서에 이 구분을 남긴다.

### 2-2. 개인키가 필요 없다 — 검증을 읽기 전용으로 설계한다

⛔ **나는 Amoy 개인키를 받지 않는다.** 그런데 이 티켓의 네 항목은 **전부 읽기 전용으로 확인할 수 있다.**

핵심은 **확정 판정의 입력이 좌표 3개(체인 · 블록 번호 · 블록 해시)뿐**이라는 점이다 (`mint-finality.service.ts:179-207`). 그 좌표를 **실제 Amoy 체인에서 읽어 와** DB 에 시드하면, 온체인 쓰기 없이 실제 체인의 판정을 그대로 받는다.

```text
실제 Amoy RPC ──읽기──> 블록 번호 · 블록 해시
                            │
                            ▼
              chain_events 시드 + PAID 충전 줄 시드   (로컬 DB)
                            │
                            ▼
    MintFinalityService.tick() ─> RpcFinalityAdapter ─읽기─> 실제 Amoy
                            │
                            ▼
                COMPLETED + hardBalance 증가
```

**온체인 민팅은 368 이 이미 했다** (2026-09-09, `0x81136b25…02f9a18c`). 이 티켓이 다시 할 이유가 없고, 티켓도 *"기존 환경 설정·배포 작업은 중복하지 않는다"* 라고 적는다.

---

## 3. 무엇을 만들 것인가 — 파일 단위

| 구분 | 파일 | 내용 |
|---|---|---|
| `NEW` | `be/test/amoy-finality.integration-spec.ts` | 실 RPC 게이트 스펙. `CHAIN_E2E_RPC_URL` · `CHAIN_E2E_CHAIN_ID` 가 있을 때만 돈다 |
| `MODIFY` | `be/src/clients/chain/adapters/rpc-finality.adapter.ts` | JSDoc 의 *"2~5초"* 를 실측값으로 정정 (§1-2) |
| `MODIFY` | `be/src/indexer/indexer.service.ts` | 같은 문구 정정 |
| `MODIFY` | `be/.env.example` | Amoy 절의 *"2~5초"* 와 578 근거 표기 정정 (§1-5) |
| `NEW` | `docs/plan/backend/S15P21A503-369-amoy-finality-verification.md` | 이 문서 |
| `NEW` | `docs/result/backend/S15P21A503-369-amoy-finality-verification.md` | 결과 문서 — 사용 RPC · 블록 · 해시 · 시각을 원문 기록 |

### 3-1. 스펙의 게이트는 `rpc-chain.integration-spec.ts` 를 따른다

이미 있는 관례를 그대로 쓴다 (`rpc-chain.integration-spec.ts:117-125`, `:1189-1196`).

```ts
const RPC_URL = process.env.CHAIN_E2E_RPC_URL ?? '';
const CHAIN_ID = Number(process.env.CHAIN_E2E_CHAIN_ID ?? '31337');
const READY = RPC_URL !== '';
const maybe = READY ? describe : describe.skip;
// 건너뛴 이유를 반드시 출력한다 — 초록불만 보고 "검증됐다" 고 읽지 않게
```

**차이는 하나다 — 개인키를 받지 않는다.** `rpc-chain` 은 `CHAIN_E2E_ADMIN_PRIVATE_KEY` 가 있어야 돌지만 이 스펙은 읽기만 하므로 URL 하나면 된다.

### 3-2. 스펙이 확인할 것

| 블록 | 확인 |
|---|---|
| A. 태그 실측 | `getFinalizedHead()` 가 `FINALIZED` 인가, 그 번호와 `latest` 의 격차는 몇 블록 · 몇 초인가 **(값을 출력해 기록에 남긴다)** |
| B. 확정 전 차단 | `latest` 블록의 실제 해시로 `check()` → **`PENDING`** |
| C. 확정 후 FINAL | `finalized` 이하 블록의 실제 해시로 `check()` → **`FINAL`** |
| D. 해시 불일치 | 같은 번호에 가짜 해시 → **`REORGED`** |
| E. RPC 오류 | 닿지 않는 URL 어댑터 → `check()` · `getFinalizedHead()` 둘 다 **`UNKNOWN`** |
| F. 다른 체인 | `check(31337, …)` → **`UNKNOWN`** |
| G. 1회 전환 | 실제 확정 블록 좌표로 시드 → `tick()` → `COMPLETED` · Hard 증가 → **다시 `tick()` → 변화 없음** |
| H. 확정 전 보류 | `latest` 좌표로 시드 → `tick()` → `PAID` 유지 · Hard 0 · `pending=1` |

**G · H 가 완료 기준 1 · 2 의 본체다.** 나머지는 그 판정이 왜 그렇게 나왔는지의 근거다.

### 3-3. 미지원 노드(4번 항목)는 무엇으로 보나

Amoy 공개 노드 두 곳이 모두 태그를 **준다.** 미지원 노드를 Amoy 에서 찾는 것은 이 티켓의 목적이 아니므로, 미지원 경로는 **로컬 hardhat**(`pnpm chain:node`)으로 확인한다. 하드햇이 태그를 주면 그 사실을 기록하고, 미지원 경로는 430 이 이미 단위 스펙으로 덮은 범위(`rpc-finality.adapter.spec.ts`)임을 명시한다.

---

## 4. 함정과 대응

| # | 함정 | 근거 | 대응 |
|---|---|---|---|
| 1 | **`be/.env` 가 Amoy 를 가리키면 로컬 통합 스펙 12/14 가 깨진다** | 368 §3-7 — `ConfigModule` 이 `envFilePath` 없이 cwd 의 `.env` 를 읽는다 | `be/.env` 를 **건드리지 않는다.** 현재 `CHAIN_ADAPTER=mock` · `CHAIN_ID=31337` 이고 그대로 둔다. 실 RPC 값은 `CHAIN_E2E_*` 로 **실행 시에만** 준다 |
| 2 | **`finalized` 가 10시간 뒤라 C · G 의 "확정된 블록" 이 아주 옛 블록이다** | §1-1 | 공개 노드는 pruning 일 수 있어 그 높이의 블록 헤더 조회가 실패할 수 있다. 실패하면 `UNKNOWN` 이고 그것은 **테스트 실패가 아니라 관측 결과**다 — 그 경우를 결과 문서에 그대로 적는다 |
| 3 | **레이트리밋** | 578 §2-2 — 공개 노드 처리량 부족으로 prod 가 죽었다 | 스펙의 RPC 호출을 **10회 미만**으로 설계한다. 블록 조회를 반복하지 않고 한 번 읽어 재사용한다 |
| 4 | **`getFinalizedHead` 는 지원 판정을 인스턴스에 캐시한다** | `rpc-finality.adapter.ts:34`, `:215-247` | 경로별로 **어댑터를 새로 만든다.** 한 인스턴스를 재사용하면 앞 테스트가 굳힌 판정이 뒤 테스트를 오염시킨다 |
| 5 | **E 항목(닿지 않는 URL)이 `CHAIN_RPC_TIMEOUT_MS` 기본 10초를 기다린다** | `env.schema.ts:146` | 어댑터 생성 시 짧은 타임아웃을 주고(`createRpcConnection`) jest 타임아웃을 명시한다 |
| 6 | **H 의 `PENDING` 은 `failReason` 을 남기지 않는다** | `mint-finality.service.ts:213-216` — `PENDING` 은 집계만 올리고 `deferFinality` 를 부르지 않는다 | `PENDING` 검증은 `failReason` 이 아니라 **집계값 `result.pending`** 과 상태 `PAID` 로 본다 |
| 7 | **드문드문 오는 체크포인트 때문에 격차가 측정 시점마다 다르다** | §1-1 — 두 노드가 1,455 블록 차이 | 격차를 **단정하지 않는다.** 측정 시각과 노드를 함께 적고 범위로 기록한다 |
| 8 | **prod 의 Alchemy 는 내가 측정할 수 없다** | URL 에 API 키가 들어 있다 (578 §2-3) | §7 Q1 — 사용자에게 키 없는 출력만 요청한다 |

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 게이트가 없으면 조용히 통과하지 않는다 | `CHAIN_E2E_*` 없이 실행 → skip 되고 **이유가 콘솔에 찍힌다** |
| 2 | 실 RPC 로 A~H 가 돈다 | `CHAIN_E2E_RPC_URL=<Amoy 공개 노드> CHAIN_E2E_CHAIN_ID=80002` 로 실행 |
| 3 | **변이 검증 1** | `decideFinality` 의 `blockNumber <= finalityBoundary` 를 `>` 로 뒤집어 B · C 가 **서로 반대로** 실패하는지 본다. 한쪽만 실패하면 그 테스트는 경계를 보고 있지 않다 |
| 4 | **변이 검증 2** | `complete()` 의 `where: { id, status: PAID }` 에서 `status` 를 빼고 G 의 2회째가 **중복 전환되어 실패**하는지 본다 |
| 5 | 기존 회귀 | `pnpm test` — 특히 `mint-confirm` · `charge-recovery` · `indexer` 통합 |
| 6 | 정적 검사 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` **각각 1회** |

**3 · 4 를 넣는 이유**: S15P21A503-469 에서 **경계 양쪽의 응답이 같으면 경계 테스트가 성립하지 않는다**는 것을 겪었다(존재하지 않는 id 도 404 라 변이가 0건을 잡았다). B · C 는 같은 `check()` 를 부르고 기대값만 다르므로, 변이가 **둘 다** 건드리는지 반드시 본다.

---

## 6. 하지 않을 것

- **온체인 쓰기를 하지 않는다.** 민팅 · 베팅 · 이벤트 생성 전부. 368 이 했고 티켓도 중복하지 말라고 적었다.
- **개인키를 받지 않는다.** 검증은 읽기 전용으로 설계한다 (§2-2).
- **`be/.env` 를 Amoy 로 바꾸지 않는다** (함정 1).
- **`safeHead` 의 출처를 바꾸지 않는다.** 실측 결과가 509 의 판단을 흔들더라도 그것은 **동작 변경**이고 이 티켓은 검증이다 — §7 Q3.
- **`CHAIN_CONFIRMATIONS` 값을 바꾸지 않는다.** 배포 환경변수는 저장소에 없다.
- **prod 에 접속하지 않는다.**

---

## 7. 열린 질문 — 착수 전 결정이 필요하다

### Q1. prod Alchemy 의 `finalized` 실측을 어떻게 얻을까

**내가 못 한다** — URL 에 API 키가 들어 있고, prod `/health` 는 이 환경에서 타임아웃이다(세 경로 모두 시도).

두 가지 중 하나를 부탁드린다. **둘 다 키를 노출하지 않는다.**

**(a) prod `/health` 한 줄** — `indexer.safeHead` 가 곧 Alchemy 의 `finalized` 다.

```bash
curl -s https://j15a503.p.ssafy.io/api/health
```

**(b) EC2 에서 태그만 물어보기** — 출력에 URL 이 들어가지 않는다.

```bash
source /path/to/prod.env
curl -s -X POST "$CHAIN_RPC_URL" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getBlockByNumber","params":["finalized",false]}' \
  | python3 -c 'import sys,json; print("finalized", int(json.load(sys.stdin)["result"]["number"],16))'
curl -s -X POST "$CHAIN_RPC_URL" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' \
  | python3 -c 'import sys,json; print("latest   ", int(json.load(sys.stdin)["result"],16))'
```

숫자 두 개만 주시면 된다. **없어도 티켓은 진행할 수 있다** — 공개 노드 실측으로 완료 기준은 채워지고, Alchemy 항목은 결과 문서에 미확인으로 남긴다.

### Q2. *"2~5초"* 문구 정정을 이 티켓에서 할까

세 곳이다 — `rpc-finality.adapter.ts` · `indexer.service.ts` · `.env.example`.

- **권고: 이 티켓에서 한다.** 완료 기준이 *"판정 근거를 기록한다"* 이고, **틀린 근거가 코드에 남아 있는 채로 기록만 더하면 두 서술이 충돌한다.** S15P21A503-589 에서 방금 겪은 모양이다 — 부분 정정이 나머지를 승인한 것처럼 보이게 했다.
- 문구만 고치고 **동작은 건드리지 않는다.**

### Q3. 실측이 509 의 판단을 흔들면 어떻게 할까

`finalized` 가 10시간 뒤라는 것이 Alchemy 에서도 사실이면 **인덱서가 10시간 뒤를 읽고 충전이 10시간 Soft 에 머문다.** 그건 이 티켓이 고칠 범위가 아니다(동작 변경 + 509 재검토).

- **권고: 새 티켓을 만들어 링크한다.** 이 티켓은 **측정과 기록**으로 끝내고, 대응(예: 인덱싱 마진과 확정 경계를 분리, 또는 태그 격차 상한을 두고 폴백)은 그쪽에서 판단한다.
- 430 결과 문서 §5 3-1 이 이미 *"한 변수가 두 역할을 먹이는 것 자체가 남은 위험"* 이라고 같은 방향을 가리킨다.

### Q4. 브랜치 타입을 `feature` 로 잡았다

검증용 스펙 파일이 새로 생기므로 `docs` 가 아니다. git-convention 의 다섯 타입 중 `feature` 가 가장 가깝다고 보고 그렇게 만들었다. 다른 의견이 있으면 지금 바꾼다.

---

## 8. 커밋 계획 (참고 — 결과 문서 작성 후 다시 허락을 받는다)

- **커밋 메시지**: `test: [S15P21A503-369] Amoy 실 RPC 로 최종 확정 기반 Hard 전환 검증`
- 문구 정정을 별도 커밋으로 나눌지는 변경량을 보고 결과 문서에서 제안한다.
