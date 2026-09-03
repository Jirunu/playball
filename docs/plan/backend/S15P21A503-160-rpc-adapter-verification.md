# [S15P21A503-160] 실제 체인 어댑터 전환 검증 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-160](https://ssafy.atlassian.net/browse/S15P21A503-160) — `[BE] 실제 체인 어댑터 전환 검증` |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **브랜치** | `feature/S15P21A503-160-rpc-adapter-verification` |
| **담당** | 이예준 · SP 3 · 우선순위 Medium · 라벨 BE |

**완료 기준 (티켓 원문)** — *"로그 파싱 · 커서 전진 · 배치 제출 · 거절 처리가 실제
체인에서 동작하고, 목 환경과 결과가 일치한다."*

---

## §1 착수 전 실측 — 🔴 지금 전환하면 **조용히 아무것도 안 읽는다**

계획을 세우기 전에 로컬 체인의 실제 상태를 확인했다. **커밋된 배포 기록이 살아 있는
노드와 맞지 않는다.**

### 1-1. 무엇을 확인했나

`contracts/deployments/31337.json`(커밋 대상, `deployedAt` 2026-09-02T01:56Z)의 기록:

```
DemoEmitter       0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9  block 4
PointToken        0x5FbDB2315678afecb367f032d93F642f64180aa3  block 1
PredictionMarket  0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512  block 2
```

살아 있는 노드(`infra-chain-1`, 8545, 블록 61)에 `eth_getCode` 를 물었다.

| 주소 | 기록상 | 실제 코드 |
|---|---|---|
| `0x5FbD…aa3` | PointToken | **있다** (675바이트) |
| `0xe7f1…512` | PredictionMarket | **없다** (`0x`) |
| `0x9fE4…6e0` | — | 없다 |
| `0xCf7E…Fc9` | DemoEmitter | **없다** (`0x`) |

코드가 있는 `0x5FbD…aa3` 에 세 컨트랙트의 인자 없는 view 함수를 모두 호출해 봤다.

```
PointToken.decimals()        → revert (function selector was not recognized)
PointToken.market()          → revert
PointToken.minter()          → revert
PredictionMarket.admin()     → revert
PredictionMarket.relayer()   → revert
PredictionMarket.token()     → revert
```

**전부 되돌린다. 그 주소에 있는 것은 PointToken 이 아니다.** (`DemoEmitter` 는 인자
없는 view 함수가 없어 같은 방법으로 확인할 수 없지만, 첫 배포 슬롯이라는 점에서
그쪽일 가능성이 높다.)

즉 **PointToken 도 PredictionMarket 도 지금 노드에 없다.** 노드가 중간에 초기화됐고
기록만 남은 것이다.

### 1-2. 왜 이것이 이 티켓의 핵심인가

`.env` 를 그 기록대로 채우고 `CHAIN_ADAPTER=rpc` 로 바꾸면 이렇게 된다.

```
eth_getLogs(address=0xe7f1…512)   →  []      코드가 없는 주소는 로그가 없다
                                              **에러가 아니다**
인덱서                            →  커서만 전진, 원장 0건, 프로젝션 0건
로그                              →  아무 경고도 없다
```

**화면은 비어 있는데 서버는 건강해 보인다.** `-257` 이 `chain.module.spec.ts` 를 만들
때 걱정한 것과 같은 종류이고(운영에서 목 주소를 반환하면 인덱서가 조용히 멈춘다),
그때는 **배선**을 잠갔지만 **주소에 실제로 컨트랙트가 있는지는 아무도 확인하지 않는다.**

---

## §2 현재 상태 — 완료 기준 4개 중 2개는 막혀 있다

`PredictionMarket.sol` 의 쓰기 함수를 하나씩 확인했다.

| 함수 | 상태 | 담당 |
|---|---|---|
| `createEvent` | ✅ **구현됨** | `-176` (이정태, 09-03 머지) |
| `settle` · `cancel` | ❌ `_stub()` | `-190` · `-194` 계열 |
| **`placeBetBatch`** | ❌ `_stub()` | **`-184` (이정태, 미착수)** |
| `claimFor` · `withdrawFor` | ❌ `_stub()` | `-196` · `-199` |

`PointToken.sol` 은 **스텁이 없다** — `mint` · `transfer` · `transferFrom` ·
`burnFrom` · `setMarket` 전부 동작한다 (`-173`).

### 2-1. 그래서 완료 기준을 이렇게 갈라야 한다

| 완료 기준 | 지금 가능한가 | 근거 |
|---|---|---|
| 로그 파싱 | ✅ | `EventCreated`(`createEvent`) · `Transfer`(`mint`) |
| 커서 전진 | ✅ | 실제 체인이면 됨 |
| **배치 제출** | ❌ | `placeBetBatch` 가 스텁 **+ 릴레이어(`-186`)가 없다** |
| **거절 처리** | ❌ | 같은 이유 — `BetRejected` 를 낼 방법이 없다 |
| 목 환경과 일치 | ✅ (가능한 절반에 대해) | |

**막힌 둘은 컨트랙트와 릴레이어 두 티켓에 동시에 걸려 있다.** `-184`(SP 5) 와
`-186`(SP 5) 이 끝나야 한다. 이 티켓을 열어 두고 기다리면 SP 3 이 2주를 끌 수 있다.

---

## §3 무엇을 할 것인가

```text
be/src/clients/chain/adapters/rpc-chain.adapter.ts   수정  코드 존재 확인 (§5 Q2)
be/test/rpc-chain.integration-spec.ts                신규  실제 체인 opt-in 검증
docs/SETUP.md                                        수정  rpc 전환 절차 (실측 기준)
```

### 3-1. 실제 체인 검증 — opt-in 통합 스펙

기존 통합 스펙이 실 DB 를 요구하는 것과 같은 방식으로, **실 체인까지 요구하는 스펙**을
하나 더 둔다. 환경변수가 없으면 `describe.skip` 으로 건너뛴다 — 없는 사람의 `pnpm test`
를 깨뜨리지 않는다.

시나리오는 **목 픽스처와 같은 모양**으로 짠다.

```
① pnpm chain:deploy:local 로 재배포 → 주소를 얻는다
② 관리자 키로 실제 트랜잭션 두 개
     token.mint(user, 10000)        →  Transfer(from=0x0)
     market.createEvent(hash, …)    →  EventCreated
③ RpcChainAdapter 로 인덱서 tick
④ 확인
     chain_events        2건, blockNumber·logIndex 실제 값
     point_transactions  COMPLETED + 좌표 4종
     users.pointBalance  +10000
     betting_events      1건 + betting_options
⑤ 같은 시나리오를 MockChainAdapter 로 다시 돌려 **프로젝션을 비교**
```

### 3-2. 🔴 "목 환경과 결과가 일치한다" 를 어떻게 볼 것인가

이 문장이 이 티켓의 어려운 부분이다. **좌표는 절대 같을 수 없다** — 실제 체인의
`txHash`·`blockNumber` 는 목 픽스처의 `0xaaa…`·`10n` 과 다르다.

그래서 **비교 대상을 프로젝션의 내용으로 좁힌다.**

| 비교한다 | 비교하지 않는다 |
|---|---|
| `betting_events` 의 title·category·status·minBet·maxBet·closesAt | `chainId`·`txHash`·`logIndex`·`blockNumber` |
| `betting_options` 의 optionIndex·label 목록 | `id` (autoincrement) |
| `point_transactions.status` · `amount` | `createdAt`·`updatedAt` |
| `users.pointBalance` | |

**`-158` 이 픽스처와 실제 로그의 *모양*이 같다는 것을 왕복 인코딩으로 증명했다.**
이 티켓은 그 사슬의 마지막 고리를 잇는다 — *같은 모양의 로그가 같은 프로젝션을 만든다.*

```
실제 체인 로그 ↔ 픽스처        S15P21A503-158 (왕복 증명)
픽스처 ↔ 파서                  args.spec.ts
파서 ↔ 프로젝션                핸들러 통합 스펙
실제 체인 → 프로젝션           ← 이 티켓
```

### 3-3. 개인키를 커밋하지 않는다

`env.schema` 가 `CHAIN_ADAPTER=rpc` 일 때 `CHAIN_ADMIN_PRIVATE_KEY` ·
`CHAIN_RELAYER_PRIVATE_KEY` 를 요구한다. 그런데 **`be/.env.test` 는 커밋 대상이다**
(`.gitignore` 에 `!.env.test`). 지금 그 파일에는 `CHAIN_ADAPTER=mock` 만 있다.

**키를 그 파일에 넣지 않는다.** 하드햇 기본 계정 키는 널리 알려진 공개 상수지만,
저장소에 개인키 형태의 문자열을 심는 습관 자체를 만들지 않는다. 스펙은 실행 시
환경변수로 받고, 없으면 건너뛴다. 받는 방법은 `docs/SETUP.md` 에 적는다.

---

## §4 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 재배포한 주소에 코드가 있다 | `eth_getCode` 길이 > 2 · view 함수 응답 |
| 2 | 실제 로그가 원장에 들어온다 | `chain_events` 2건, 실제 `txHash` 값 |
| 3 | 커서가 확정 머리 뒤를 따라간다 | `indexer_cursor.lastProcessedBlock` = `latest − 5` |
| 4 | 프로젝션이 만들어진다 | 이벤트·선택지·원장·잔액 실제 값 |
| 5 | **목과 프로젝션이 일치한다** | §3-2 표의 항목만 비교 |
| 6 | 코드 없는 주소를 감지한다 | 가드가 없는 주소에서 실패하는지 (§5 Q2) |
| 7 | 환경변수가 없으면 건너뛴다 | 변수 없이 `pnpm test:e2e` → skip, 실패 0 |
| 8 | **심은 위반이 잡힌다** | 주소를 한 글자 바꿔 보고 테스트가 깨지는지 · 치환 전후 출력으로 변형 적용 확인 |

6번이 §1 의 실측을 테스트로 바꾸는 항목이다.

MR 직전 `pnpm lint`·`pnpm typecheck` 각각 한 번, `pnpm test` 전체.

---

## §5 열린 질문 — **결정됨 (2026-09-03)**

네 건 모두 권장안. **A-1 · B-1 · C-1 · D-1.**

| # | 결정 |
|---|---|
| 5-1 | **A-1** — opt-in 통합 스펙 하나 |
| 5-2 | **B-1** — 첫 `getEvents` 에서 코드 존재를 확인하고, 없으면 던진다 |
| 5-3 | **C-1** — 이 티켓을 읽기 경로로 좁히고 배치·거절은 후속 티켓 |
| 5-4 | **D-1** — 재배포는 하되 갱신된 `31337.json` 은 커밋하지 않는다 |

아래는 결정에 이르기까지 검토한 선택지다. **판단 근거를 남기려고 지우지 않는다.**


### 5-1. 검증의 형태

- **A-1 (권장)** **opt-in 통합 스펙 하나.** 기존 `*.integration-spec.ts` 와 같은 자리·같은
  방식이고, 나중에 `-184`·`-186` 이 끝나면 **그 파일에 배치·거절을 더하면 된다**
- **A-2** 일회성 스크립트 + 결과 문서에 출력 붙이기. 오늘의 증거로는 충분하지만
  **다음에 누가 다시 돌릴지 알 수 없다**
- **A-3** 둘 다. 검증은 두터워지지만 SP 3 을 넘긴다

### 5-2. 🔴 코드 존재 확인 가드 — 어디에, 얼마나 강하게

§1 이 찾은 침묵을 막는 장치다. 네 갈래다.

- **B-1 (권장)** `RpcChainAdapter` 의 **첫 `getEvents` 에서 확인하고, 코드가 없으면
  던진다.** 인덱서 `tick()` 이 던지면 커서가 안 움직이고 스케줄러 로그에 계속 남는다 —
  **놓칠 수 없다.** `env.schema` 가 값이 틀리면 부팅을 실패시키는 것과 같은 판단이다
- **B-2** 같은 자리에서 확인하되 `ERROR` 로그만 남기고 계속 돈다. 개발 중 끊김이 없지만
  **로그를 보지 않으면 똑같이 조용하다** — 이 티켓이 막으려는 것이 바로 그것이다
- **B-3** `onModuleInit` 에서 확인해 **부팅을 실패시킨다.** 가장 이르게 잡지만, 체인이
  잠깐 죽어도 서버가 안 뜬다. RPC 는 네트워크 의존이라 부팅 조건으로 삼기엔 무겁다
- **B-4** 가드를 만들지 않고 §1 을 보고만 한다. 가장 작지만 **다음 사람이 같은 데서
  하루를 잃는다**

> B-1 의 대가를 적어 둔다. **로컬에서 노드를 띄우지 않고 `CHAIN_ADAPTER=rpc` 로 두면
> 인덱서가 매 틱 실패한다.** 지금 기본값이 `mock` 이라 실수로 그 상태가 되기는 어렵고,
> 실패 메시지에 "배포 후 주소를 `.env` 에 넣으라" 를 적어 두면 원인이 바로 보인다.

### 5-3. 막힌 절반(배치 제출·거절)을 어떻게 할지

- **C-1 (권장)** 이 티켓을 **읽기 경로 검증으로 좁히고**, 배치·거절 검증을 후속 티켓으로
  분리한다. 티켓 설명과 완료 기준을 그에 맞게 고치고, 후속 티켓은 `-184`·`-186` 에
  `blocks` 로 잇는다. **SP 3 이 2주를 끌지 않는다**
- **C-2** `-184`·`-186` 이 끝날 때까지 이 티켓을 `진행 중` 으로 둔다. 티켓 하나로
  깔끔하지만 **번다운에 3 SP 가 열린 채 남는다**
- **C-3** 지금 가능한 것만 하고 티켓을 완료로 바꾸되 후속 티켓을 만들지 않는다.
  **완료 기준 두 개가 검증되지 않은 채 닫힌다 — 이건 아니라고 본다**

### 5-4. 커밋된 `contracts/deployments/31337.json` 을 어떻게 할지

이 파일이 **지금 거짓이다.** 재배포하면 갱신되는데, 그 결과를 커밋하면 **내 노드
세션의 주소가 저장소에 들어간다** — 다음 사람의 노드에서는 또 거짓이 된다. 로컬 체인은
노드를 다시 띄우면 초기화되고 주소는 배포 순서로만 정해지기 때문이다
(`deploy-local.ts` 가 그 성질을 주석으로 적어 두었고 충돌 경고까지 넣어 두었다).

- **D-1 (권장)** **재배포는 하되 갱신된 파일은 커밋하지 않는다.** 대신 §5-2 의 가드가
  "기록이 거짓일 때 시끄럽게 실패" 를 보장하고, 결과 문서에 이 성질을 적는다
- **D-2** 갱신해서 커밋한다. 지금 당장은 사실이 되지만 **다음 노드 세션에 다시 거짓**이 된다
- **D-3** 이 파일을 gitignore 로 옮긴다. 근본적이지만 **`contracts/` 소유(이정태 님)**이고
  `-159` 가 "커밋 대상" 으로 정한 것을 뒤집는 결정이라 이 티켓 범위를 넘는다

> **✅ 결정 완료.** 위 표대로 A-1 · B-1 · C-1 · D-1 로 진행한다.
