# S15P21A503-307 — 비즈니스 로직 없는 컨트랙트 전부 제거 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-307](https://ssafy.atlassian.net/browse/S15P21A503-307) |
| 브랜치 | `chore/S15P21A503-307-remove-non-domain-contracts` (from `develop`) |
| 계획서 | [S15P21A503-307-remove-non-domain-contracts.md](../../plan/blockchain/S15P21A503-307-remove-non-domain-contracts.md) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) — [DEV] 개발 관련 기본 세팅 준비 |

**한 줄 결과** — `contracts/` 에서 비즈니스 로직이 없는 컨트랙트 두 개(`DemoEmitter` · `Ping`)와
그 부속물을 전부 지웠다. 이제 `.sol` 은 `PointToken` · `PredictionMarket` 둘뿐이고,
로컬 배포 명령도 `pnpm chain:deploy:local` 하나로 모였다.

---

## 0. 개념 정리

이 문서에 계속 나오는 이름 넷을 먼저 잡는다.

| 이름 | 무엇 |
|---|---|
| **`Ping`** | 함수 하나(`ping()`)가 카운터를 올리는 컨트랙트. Hardhat 툴체인이 실제로 컴파일·배포·테스트를 하는지 확인하려고 `-30` 이 만들었다. 도메인과 아무 관계가 없다 |
| **`DemoEmitter`** | 상태를 저장하지 않고 `DemoCommitted` 로그만 뱉는 컨트랙트. 백엔드 인덱서가 **실제 노드 위에서** 로그를 읽어 DB에 넣는지 확인하려고 `-31` 이 만들었다 |
| **인덱서** | 체인의 로그를 읽어 백엔드 DB 를 갱신하는 폴러. ADR-0002 에 따라 DB 에 쓰는 유일한 주체다 |
| **프로젝션** | 인덱서가 로그로부터 만들어 내는 조회용 테이블. `DemoCommitted` 의 프로젝션이 `demo_items` 였다 |

`Ping` 과 `DemoEmitter` 는 **기능이 아니라 도구**였다. 둘 다 자기 파일 주석에
"실제 컨트랙트 작업이 시작되면 삭제해도 된다"고 적혀 있었고, 그 조건이 충족됐다.

- 도메인 컨트랙트 두 개의 쓰기 함수가 `-198` 까지 전부 구현됐다 (`NotImplemented()` 도 없다)
- 인덱서 감시 목록에서 `DemoCommitted` 가 빠졌고, `demo_items` 테이블은 마이그레이션
  `20260831060349_erd_v43` 에서 DROP 됐다
- 백엔드의 ABI 대조 대상이 `deployments/31337.json` 이 아니라
  `contracts/abi/PointToken.json` · `abi/PredictionMarket.json` 으로 옮겨졌다

## 1. 구조 — 무엇이 사라졌나

### 1-1. `contracts/` 폴더

```
contracts/
  contracts/
-   DemoEmitter.sol
-   Ping.sol
    PointToken.sol          ← 남음
    PredictionMarket.sol    ← 남음
  test/
-   DemoEmitter.ts
-   Ping.ts
    PointToken.ts           ← 남음
    PredictionMarket.ts     ← 남음
  scripts/
-   deploy-demo.ts
    deploy-local.ts         ← 남음 (도메인 2개 배포)
    export-abi.ts           ← 남음
  deployments/
    31337.json              ← DemoEmitter **항목만** 제거
```

### 1-2. 명령

| 명령 | 전 | 후 |
|---|---|---|
| `pnpm chain:deploy:demo` | `DemoEmitter` 를 로컬 노드에 배포 | **삭제** |
| `pnpm chain:deploy:local` | 도메인 2개를 로컬 노드에 배포 | 그대로 — 문서의 배포 안내가 전부 이쪽을 가리키게 바뀜 |

배포 스크립트가 둘이었던 것이 하나가 됐다. "로컬에 뭘 배포하지?" 라는 질문에 답이
하나뿐이라는 뜻이고, 새로 합류한 사람이 더미를 띄우는 사고가 없어진다.

### 1-3. 바뀐 파일 20개

| 분류 | 파일 |
|---|---|
| **삭제 (5)** | `contracts/contracts/DemoEmitter.sol` · `Ping.sol`, `contracts/test/DemoEmitter.ts` · `Ping.ts`, `contracts/scripts/deploy-demo.ts` |
| **스크립트 정의 (2)** | `contracts/package.json` · 루트 `package.json` |
| **배포 산출물 (1)** | `contracts/deployments/31337.json` |
| **주석 정리 (4)** | `contracts/scripts/deploy-local.ts` · `export-abi.ts`, `contracts/contracts/PredictionMarket.sol`, `contracts/test/PredictionMarket.ts` |
| **백엔드 테스트 (1)** | `be/test/replay.integration-spec.ts` |
| **문서 (7)** | 루트 `README.md` · `CLAUDE.md` · `AGENTS.md`, `docs/SETUP.md` · `docs/ARCHITECTURE.md`, `infra/README.md`, `contracts/README.md` |

순증감은 **+47 / −643** 이다.

## 2. 코드 — 무엇을 왜 그렇게 고쳤나

### 2-1. `deployments/31337.json` — 항목 하나만 뺀다

`contracts.DemoEmitter`(주소·배포블록·배포txHash·ABI)만 지우고 `PointToken` ·
`PredictionMarket` 은 **값 그대로** 뒀다. 재배포해서 파일을 새로 만들지 않았다 —
그러면 남은 두 컨트랙트의 주소·블록도 함께 바뀌어, 이 티켓과 무관한 diff가 섞인다.

### 2-2. 사라진 파일을 가리키던 주석

`deploy-demo.ts` 가 없어지면서 **존재하지 않는 파일을 근거로 드는 주석**이 여러 곳에
남게 됐다. 그 문장들만 고쳤고, 주변 설명은 건드리지 않았다.

| 파일 | 무엇이 바뀌었나 |
|---|---|
| `scripts/deploy-local.ts` | "`deploy-demo.ts` 는 건드리지 않았다" 문단 삭제. `DeploymentFile` 형식 설명·`readExisting` 이유·영수증 대기 주석에서 `deploy-demo.ts` 참조 제거 |
| `scripts/export-abi.ts` | 같은 이유의 문장 3곳. `CONTRACTS` 목록 docblock 에서 "`DemoEmitter`·`Ping` 을 왜 안 넣었나" 설명 삭제 — 없는 것을 설명할 이유가 없다 |
| `contracts/PredictionMarket.sol` | `indexed` 배치 근거로 `DemoEmitter.sol` 을 인용하던 괄호 제거 |
| `test/PredictionMarket.ts` | "`rpc-chain.adapter.spec.ts` 가 `DemoCommitted` 에 대해 같은 검사를 한다" → 실제로 그 spec 은 **커밋된 ABI** 와 대조한다. 사실대로 고쳤다 |

**`deploy-local.ts` 의 주소 충돌 경고는 남겼다.** 로컬 체인은 노드를 다시 띄우면
주소가 배포 순서로만 정해지므로, 개발자 로컬의 낡은 `31337.json` 에 남아 있는
`DemoEmitter` 항목이 새로 배포한 `PointToken` 과 같은 주소를 물 수 있다.
이 변경 **직후가 바로 그 상황**이므로 경고는 여전히 쓸모가 있다. 다만 안내 문구가
`pnpm chain:deploy:demo` 를 돌리라고 했는데 그 명령이 없어졌으므로,
"이 스크립트가 배포하지 않는 컨트랙트의 기록이니 직접 지우라"로 바꿨다.

### 2-3. `be/test/replay.integration-spec.ts` — 되살릴 수 없게 된 원본 제거

이 파일은 `it.todo` 6개 아래에 `DemoCommitted` 기준 원본 약 140줄을 블록 주석으로
달고 있었다. 전제가 "핸들러가 생기면 되살린다"였는데, 되살릴 기준(`DemoCommitted`)이
이 티켓으로 사라졌다.

주석 블록을 지우고 **`it.todo` 6개와 파일 상단 설명은 남겼다.** 검증 항목 목록과
"어떤 기법으로 검증했는가"(프로젝션을 고의로 망가뜨리기 · 원장 역순 INSERT 등)는
인계 대상으로 여전히 유효하고, 원본 코드가 필요하면 git 이력에 있다.
상단 주석에 그 사실을 적어 뒀다.

> 이 파일만 유일하게 `contracts/` 밖이다. `DemoCommitted` 를 직접 참조하는 유일한
> 코드였기 때문에 포함했다 (사용자 확인을 받고 범위에 넣었다).

### 2-4. 문서

배포 안내가 있던 5개 문서에서 `pnpm chain:deploy:demo` → `pnpm chain:deploy:local` 로
바꿨다. 루트 `README.md` 는 표에서 행을 통째로 지웠다 (더 이상 존재하지 않는 명령이므로).

`contracts/README.md` 는 손을 더 댔다.

| 절 | 처리 |
|---|---|
| "더미 컨트랙트 배포 (백엔드 인덱서 검증용)" | 삭제 |
| "이벤트 명세 (백엔드 인덱서용)" — `DemoCommitted` 의 topic0·필드 배치 표 | 삭제 |
| ↑ 두 절 자리에 "배포 산출물 (`deployments/<chainId>.json`)" 신설 | `deployments/*.json` 이 무엇이고 왜 커밋하는지, 파일명이 chainId 로 갈리는 이유는 **남겨야 할 설명**이었다. `PointToken` 기준 예시로 다시 썼다 |
| "참고" | `Ping`·`DemoEmitter` 임시 산출물 문단을 "`contracts/` 에는 비즈니스 로직이 도는 컨트랙트만 둔다"로 교체 |
| 명령 목록 · `abi/` vs `deployments/` 표 | `deploy:demo` 행 제거 |
| 백엔드가 읽는 대상 목록 | `rpc-chain.adapter.spec.ts` → `deployments/31337.json` (DemoEmitter) 라고 **틀리게** 적혀 있던 줄을 `abi/PredictionMarket.json` · `abi/PointToken.json` 으로 정정 |

`docs/ARCHITECTURE.md` 의 "나중에 지울 것들" 표에서 두 행의 상태를
`남음 — 실제 컨트랙트 작업 때` → `✅ 제거 (S15P21A503-307)` 로 바꿨다.

## 3. 검증 결과

전부 실제로 실행한 결과다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter contracts test` | ✅ **173 passing** (3s) |
| `pnpm --filter contracts run clean` → `typecheck` | ✅ `Compiled 2 Solidity files` · `Generating typings for: 3 artifacts` — `Ping`·`DemoEmitter` 타입이 사라졌다 |
| `pnpm --filter be test` (단위) | ✅ **26 suites / 455 tests passed** |
| `pnpm --filter be test:e2e` (통합·e2e) | ✅ **17 suites passed / 273 passed · 13 skipped · 6 todo** (todo 6개가 이 티켓이 남긴 `replay` 항목) |
| `pnpm lint` | ✅ `packages/shared` · `be` 둘 다 Done |
| `pnpm typecheck` | `packages/shared` ✅ · `contracts` ✅ · `be` ✅ · **`fe` ❌ (아래 §4-1)** |

잔여 참조 확인 — `DemoEmitter` · `DemoCommitted` · `deploy:demo` · `Ping.sol` 을
저장소 전체에서 grep 한 결과, 남은 것은 **의도적으로 남긴 설명**뿐이다.

- `docs/plan/` · `docs/result/` · `docs/adr/` — 과거 기록이므로 고치지 않았다
- `contracts/README.md` "참고" · `docs/ARCHITECTURE.md` — "제거했다"는 서술
- `be/test/replay.integration-spec.ts` 상단 — 왜 원본을 지웠는지 설명

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. `pnpm typecheck` 가 `fe` 에서 실패한다 — 이 변경과 무관

```
fe/src/features/betting-events/api/publicBettingEventsApi.ts(83,5): error TS2322:
  Property 'aiSummary' is missing in type '{...}' but required in type 'BettingEvent'.
```

`develop` 에서 이미 깨져 있던 상태다. 이 브랜치는 `fe/` 를 **한 글자도 건드리지
않았다**(`git status --porcelain fe/` 가 비어 있다). `-300`(AI 요약)과 `-298`(이벤트
목록 화면)이 각각 머지되면서 타입과 매퍼가 어긋난 것으로 보인다.
**이 티켓에서 고치지 않았다. FE 담당자에게 별도 티켓이 필요하다.**

### 4-2. 로컬 `deployments/31337.json` 이 낡은 사람이 있을 수 있다

커밋된 파일에서는 `DemoEmitter` 항목을 지웠지만, 개인 작업 디렉터리에 예전 파일이
남아 있으면 `pnpm chain:deploy:local` 이 주소 충돌 경고를 띄운다. 스크립트가
자동으로 지우지 않으므로(판단을 사람에게 남기는 설계) **직접 항목을 지우면 된다.**

### 4-3. 보고만 하고 고치지 않은 것

- `be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts:121` —
  "`rpc-chain.adapter.spec.ts` 가 `deployments/31337.json` 을 읽는 것과 같은 방식"
  이라는 주석이 사실이 아니다 (그 spec 은 `abi/*.json` 을 읽는다).
  `DemoEmitter` 와 무관한 기존 오류라 범위에서 제외했다.
- `docs/adr/0003-public-testnet.md:106` 이 `DemoEmitter` 를 언급하지만,
  ADR 은 결정 기록이고 해당 문장이 이미 "(또는 당시 컨트랙트)"로 열어 두었다.

### 4-4. 티켓 메타

스토리 포인트가 비어 있다. 컨벤션상 필수이며 이 작업은 **2** 정도로 보인다
(삭제 자체는 단순하지만 문서 정리 범위가 넓었다). 담당자가 채워야 한다.
