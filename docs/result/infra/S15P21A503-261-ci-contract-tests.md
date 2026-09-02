# [S15P21A503-261] CI 에 컨트랙트 테스트 추가 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-261](https://ssafy.atlassian.net/browse/S15P21A503-261) — `[INFRA] CI 에 컨트랙트 테스트 추가` |
| **브랜치** | `chore/S15P21A503-261-ci-contract-tests` |
| **계획서** | [`docs/plan/infra/S15P21A503-261-ci-contract-tests.md`](../../plan/infra/S15P21A503-261-ci-contract-tests.md) |
| **담당** | 이정태 · Medium · `INFRA` |

**한 줄 결과** — 루트 `package.json` 의 `test` 스크립트에 `contracts` 를 넣어 **CI 가 컨트랙트
테스트 101건을 실제로 돌게 했다.** 잡은 새로 만들지 않았다. 작업 중에 `rules:changes` 의
`contracts/**` 가 중첩 경로를 못 잡아 **컨트랙트만 바꾼 push 에는 파이프라인이 아예 생기지
않던 것**을 발견해 함께 고쳤다(§2-3). 죽어 있던 `CHAIN_TESTS` 변수도 걷어냈다.

---

## §0 개념 — 왜 "컴파일 통과" 가 "테스트 통과" 가 아닌가

처음 보면 헷갈리는 지점이라 먼저 잡는다.

이 저장소의 CI 잡은 **`backend-verify` 하나뿐**이고, 그 잡의 `script:` 는 명령 5개를 순서대로
부른다. 컨트랙트에 닿는 것은 그중 둘이다.

| 명령 | 컨트랙트에 하는 일 |
|---|---|
| `pnpm typecheck` (`pnpm -r typecheck`) | `contracts` 워크스페이스에서 `hardhat compile && tsc --noEmit` |
| `pnpm test` | **(이번 티켓 전) 아무것도 안 함** |

`hardhat compile` 은 **Solidity 가 컴파일되는지만** 본다. 함수 안의 로직이 옳은지는 보지 않는다.
그래서 권한 검사 한 줄을 지워도 컴파일은 성공하고, CI 는 초록불이 된다.

이 티켓 이전의 CI 는 컨트랙트에 대해 **"문법이 맞는다"** 까지만 보증하고 있었다.
**"동작이 맞는다"** 는 보증한 적이 없다.

### 이 문서에 계속 나오는 것들

| 용어 | 뜻 |
|---|---|
| `backend-verify` | `.gitlab-ci.yml` 의 유일한 잡. 이름은 backend 지만 실제로는 저장소 전체를 검사한다 |
| `local-docker` | 이 프로젝트의 유일한 GitLab 러너. **잡을 하나씩만 처리한다** |
| `topic0` | 이벤트 시그니처의 keccak 해시. 인덱서가 로그를 이 값으로 찾으므로 바뀌면 백엔드가 고장 난다 |
| 인메모리 체인 | `hardhat test` 가 매번 새로 띄우는 체인. 프로세스 안에서 돌아 실행 중인 노드가 필요 없다 |

---

## 1. 구조 — 무엇이 어디에 생겼는가

### 1-1. 바뀐 파일

```
S15P21A503/
├── package.json                 ← test 스크립트에 contracts 추가  (핵심 변경)
├── .gitlab-ci.yml               ← CHAIN_TESTS 변수 제거 · rules glob 수정 · 주석
└── docs/
    ├── ARCHITECTURE.md          ← 환경변수 표 · 테스트 3층 절 갱신
    ├── SETUP.md                 ← §8 을 "컨트랙트 테스트" 로 다시 씀
    ├── plan/infra/S15P21A503-261-ci-contract-tests.md    (신규)
    └── result/infra/S15P21A503-261-ci-contract-tests.md  (신규, 이 문서)
```

**최종 상태에서 `contracts/` 는 한 글자도 바뀌지 않았다.** `contracts/package.json` 의
`"test": "hardhat test"` 가 이미 있어 새로 만들 것이 없었다.

> 브랜치 이력에는 `contracts/contracts/PredictionMarket.sol` 을 건드린 커밋이 **두 개** 있다.
> 완료 기준 3번 검증용으로 일부러 깨뜨린 `a4f54cd` 와 그것을 되돌린 `75370df` 다.
> 서로 상쇄되며, 남겨 둔 이유는 §3-7 에 있다.

### 1-2. `pnpm test` 가 하는 일 — 전후

```
[이전]  @app/shared ──▶ be(단위) ──▶ be(e2e)
                                              contracts 는 아무도 부르지 않음

[이후]  @app/shared ──▶ contracts ──▶ be(단위) ──▶ be(e2e)
                          101건
```

`&&` 로 이어진 체인이다. 앞이 실패하면 뒤는 실행되지 않는다.

### 1-3. CI 파이프라인 안에서의 위치

```
backend-verify  (잡 1개, 러너 local-docker)
│
├─ before_script   pnpm i · pnpm generate · pnpm build · psql · prisma migrate deploy
│
└─ script
   ├─ pnpm lint
   ├─ pnpm typecheck        ← hardhat compile 이 여기서 돈다 (solc 다운로드·컴파일 캐시)
   ├─ pnpm depcruise
   ├─ prisma migrate diff
   └─ pnpm test             ← ★ 컨트랙트 테스트가 여기 들어왔다
```

**잡을 새로 만들지 않은 것이 이 설계의 핵심이다.** 러너가 `local-docker` 하나뿐이라
병렬 잡은 같은 러너를 두고 경합하고, 뒤로 밀린 잡은 시작조차 못 한 채 `timeout: 10m` 에
걸려 죽는다 (`S15P21A503-248` 의 실물 사고, 잡 475322 `job_execution_timeout` ·
475323 `stuck_or_timeout_failure`). 티켓의 명시 지시이기도 하다.

### 1-4. 추가 비용이 거의 없는 이유

| 보통 비싼 것 | 이 배치에서는 |
|---|---|
| solc 다운로드 | **없음** — 바로 위 `pnpm typecheck` 의 `hardhat compile` 이 이미 받아 뒀다 |
| Solidity 재컴파일 | **없음** — 같은 잡이라 `contracts/cache`·`contracts/artifacts` 가 warm |
| postgres | **불필요** — 컨트랙트 테스트는 DB 를 쓰지 않는다 |
| 체인 노드 | **불필요** — `hardhat` 네트워크가 인메모리다 |

`pnpm test` 전체가 로컬에서 27.6초, 그중 컨트랙트 구간이 약 5초다.

### 1-5. `CHAIN_TESTS` 참조가 사라진 곳

| 위치 | 전 | 후 |
|---|---|---|
| `.gitlab-ci.yml` `variables:` | `CHAIN_TESTS: "off"` + 주석 2줄 | 제거 |
| `docs/ARCHITECTURE.md` 환경변수 표 | `CHAIN_TESTS` 행 | 제거 |
| `docs/ARCHITECTURE.md` 테스트 3층 | "CI 는 `CHAIN_TESTS=off` 로 끕니다" | 컨트랙트 층 설명으로 교체 |
| `docs/SETUP.md` §8 | "체인이 필요한 테스트" | "컨트랙트 테스트" 로 다시 씀 |

---

## 2. 코드 — 파일별로 무엇을 왜 그렇게 썼는가

### 2-1. `package.json` (루트) — 이 티켓의 전부

```diff
- "test": "pnpm --filter @app/shared test && pnpm --filter be test && pnpm --filter be test:e2e"
+ "test": "pnpm --filter @app/shared test && pnpm --filter contracts test && pnpm --filter be test && pnpm --filter be test:e2e"
```

**한 줄이다.** `.gitlab-ci.yml` 의 **잡 구조**를 바꿀 필요가 없었던 것은 두 가지가 이미
맞춰져 있었기 때문이다.

| 필요한 것 | 이미 그랬나 |
|---|---|
| 잡이 하나뿐이다 (러너 경합 회피) | ✅ `backend-verify` 하나 |
| `script:` 가 `pnpm test` 를 부른다 | ✅ 부름 |
| 컨트랙트 변경 시 파이프라인이 뜬다 | ❌ **아니었다** → §2-3 에서 고쳤다 |

세 번째 항목이 이번 작업의 반전이다. 계획 단계에서는 `rules:changes` 에 `contracts/**` 가
적혀 있는 것을 보고 ✅ 로 판단했는데, **그 패턴이 실제로는 동작하지 않았다.**

**`contracts` 를 `be` 앞에 둔 이유.** `&&` 단축평가라 앞이 깨지면 뒤가 안 돈다.
ABI 나 `topic0` 이 깨졌다면 그 뒤 백엔드 테스트 실패는 **파생 증상**이다.
원인을 먼저 보여 주는 순서로 뒀다. 실제 CI 에서 이 효과가 확인됐다(§3-7) — 컨트랙트
2건 실패로 멈추고 백엔드 424건은 실행되지 않아, 잡 로그에 원인만 남았다.

`pnpm -r test` 로 바꾸는 방법은 쓰지 않았다. 실행 순서가 스크립트에서 보이지 않고,
`fe` 처럼 `test` 가 없는 패키지의 동작이 암묵적이 된다.

### 2-2. `.gitlab-ci.yml` — 죽은 변수 제거

```diff
      SHADOW_DATABASE_URL: "postgresql://test:test@db-test:5432/prisma_shadow"
-     # 러너에 hardhat 노드가 없다. 조용히 건너뛰지 않고 명시적으로 끈다.
-     CHAIN_TESTS: "off"
-
```

**읽는 코드가 저장소에 없다.** 확인한 방법:

```
grep -rn "CHAIN_TESTS" be/ packages/ contracts/ fe/ ai/ infra/
  → 결과 없음
```

원인은 `S15P21A503-151` 결과 문서 §3-4 에 적혀 있다 — 이 플래그를 읽던
`be/test/rpc-chain.integration-spec.ts` 가 `S15P21A503-226`(인덱서 통합 테스트 복구) 에서
사라졌다. 플래그가 그 파일과 함께 죽었는데 설정만 남아 있었다.

**이번 티켓에서 함께 정리한 이유가 있다.** 이 변경으로 CI 가 컨트랙트 테스트를 실제로
돌리기 시작하는데, 남겨 두면 `variables:` 에 "체인 테스트는 끈다" 가 적힌 잡이
컨트랙트 테스트 101건을 돌리는 모순이 된다. 다음 사람이 "그럼 지금 뭐가 도는 거지" 를
겪는다.

같은 파일의 `script:` 마지막 줄에는 **왜 별도 잡이 아닌지**를 주석으로 남겼다.
이 저장소의 CI 는 판단 근거를 주석으로 남기는 방식을 쓰고 있고(`workflow:` 블록),
같은 실수 — "테스트가 늘었으니 잡을 나누자" — 가 반복될 지점이기 때문이다.

```yaml
    # @app/shared → contracts → be(단위) → be(e2e) 를 순서대로 돈다.
    #
    # 컨트랙트 테스트를 **별도 job 으로 빼지 않는다.** 러너가 local-docker 하나뿐이라
    # 병렬 job 이 같은 러너를 두고 경합하고, ...
    - pnpm test
```

`rules:` · `before_script:` · `image:` · `services:` · 잡 구조는 건드리지 않았다.

### 2-3. `.gitlab-ci.yml` — `rules:changes` 의 glob 수정 (계획 밖에서 추가된 변경)

**계획서는 이 파일의 `rules:` 를 건드리지 않기로 했다.** `contracts/**` 가 이미 있으니
컨트랙트 변경 시 파이프라인이 뜬다고 봤기 때문이다. **그 전제가 실측으로 뒤집혔다**
(§3-6). 고치지 않으면 완료 기준 2번을 못 채우므로 범위에 넣었다.

```diff
       - ".gitlab-ci.yml"
-      - "contracts/**"
+      # (경위 주석 10줄)
+      - "contracts/**/*"
```

**왜 `contracts/**` 가 안 먹었나.** GitLab 은 `changes:` 를 Ruby `File.fnmatch` 에
`FNM_PATHNAME` 을 켜서 평가한다. 그 규칙에서 `**` 가 디렉터리 경계를 넘으려면
**`**/` 형태여야 한다.** 뒤에 `/` 가 없는 `contracts/**` 는 그냥 `*` 처럼 동작해서
`/` 를 넘지 못한다.

| 경로 | `contracts/**` | `contracts/**/*` |
|---|---|---|
| `contracts/package.json` | 매칭 | 매칭 |
| `contracts/contracts/PredictionMarket.sol` | **미매칭** | 매칭 |
| `contracts/test/PredictionMarket.ts` | **미매칭** | 매칭 |

**그래서 무슨 일이 벌어졌나.** 잡이 `backend-verify` 하나뿐이다. 그 잡의 `rules` 가 안
맞으면 **잡이 0개인 파이프라인**이 되고, GitLab 은 잡이 0개인 파이프라인을 아예 만들지
않는다. 즉 컨트랙트만 바꾼 push 에는 **CI 가 존재하지 않았다.**

같은 목록의 `be/**/*` · `packages/**/*` 는 올바른 형태다. **이 비대칭이 단서였다.**

> 티켓 설명의 "`rules:` 에 `contracts/**` 가 있어 파이프라인은 뜬다" 는 사실과 다르다.
> 실제 상황은 티켓이 파악한 것보다 나빴다 — 컨트랙트만 바꾼 MR 은 컴파일조차 안 됐다.

### 2-4. `docs/ARCHITECTURE.md` — 두 곳

**환경변수 표** — `CHAIN_TESTS` 행을 지웠다. 남은 것은 `SHADOW_DATABASE_URL` 하나라
"둘 있습니다" → "있습니다" 로 문장을 맞췄다.

**테스트 3층 절** — 이 절이 이번 변경으로 낡는 지점이었다. 원래 이렇게 적혀 있었다.

> 실제 체인이 필요한 테스트는 **노드가 없으면 실패합니다.** … 노드를 띄울 수 없는
> 환경(CI)은 `CHAIN_TESTS=off` 로 명시적으로 끕니다.

이 서술의 대상 테스트가 이미 없고, 게다가 CI 가 **컨트랙트 테스트를 돌리기 시작**했다.
사실로 바꿔 썼다 — 컨트랙트 테스트는 인메모리 체인에서 돌아 DB 도 노드도 요구하지 않고,
실행 중인 노드가 필요한 것은 테스트가 아니라 `pnpm chain:deploy:*` 같은 배포
스크립트라는 것.

### 2-5. `docs/SETUP.md` §8 — 절 전체를 다시 씀

원래 §8 "체인이 필요한 테스트" 는 **전체가 사실과 달랐다.** `pnpm test` 안에
Hardhat 노드를 요구하는 테스트가 있다고 설명하고, 없을 때의 오류 메시지와
`$env:CHAIN_TESTS="off"` 우회법까지 안내하고 있었다. 그 테스트가 없다.

새 §8 "컨트랙트 테스트" 는 세 가지를 말한다.

1. `pnpm test` 가 도는 순서 (`@app/shared → contracts → be → be(e2e)`)
2. **노드를 띄울 필요가 없다** — `hardhat test` 가 인메모리 체인을 새로 띄운다.
   3-1 의 `chain` 컨테이너는 `pnpm chain:deploy:*` 용이다
3. 컨트랙트만 보려면 `pnpm --filter contracts test`

그리고 새 세팅자가 반드시 알아야 할 것을 마지막에 뒀다 — **컨트랙트 테스트가 깨지면
백엔드만 고친 MR 도 막힌다.** 4-5 참고.

---

## 3. 검증 결과

§3-1 ~ §3-5 는 로컬, §3-6 ~ §3-8 은 실제 GitLab 파이프라인이다.

로컬 환경: Node v22.23.2 · `infra-db-test-1`(5443) 기동 중.

### 3-1. 컨트랙트 테스트가 `pnpm test` 안에서 돈다

```
pnpm test
> @app/shared@0.0.0 test    Test Suites: 4 passed, 4 total   Tests: 50 passed, 50 total
> contracts@0.0.1 test        101 passing (2s)                    ← ★
> be@0.0.1 test             Test Suites: 15 passed, 15 total  Tests: 278 passed, 278 total
> be@0.0.1 test:e2e         Test Suites: 9 passed, 9 total    Tests: 6 todo, 140 passed, 146 total
EXIT=0                      ELAPSED: 27.6 s
```

컨트랙트 101건이 새로 검증 대상에 들어왔다. 티켓이 말한 "101건" 과 일치한다.

### 3-2. 일부러 깨뜨리면 실패한다 — 그리고 그 전에는 안 그랬다

`contracts/contracts/PredictionMarket.sol:361` 의 권한 검사를 임시로 지웠다.

```solidity
- if (msg.sender != _admin) revert NotAdmin();
+ // TEMP-261: 권한 검사 제거 (검증용, 되돌린다)
```

**먼저 이 티켓 이전에 CI 가 하던 전부(`pnpm typecheck`)를 돌렸다.**

```
pnpm typecheck
contracts typecheck: Compiled 1 Solidity file successfully (evm target: paris).
TYPECHECK EXIT=0                                          ← 통과한다
```

권한 검사가 없어도 통과한다. **티켓의 전제가 그대로 확인됐다.**

그다음 `pnpm test` 를 돌렸다.

```
pnpm test
> @app/shared@0.0.0 test    Tests: 50 passed, 50 total
> contracts@0.0.1 test
      1) 관리자가 아니면 NotAdmin 으로 되돌린다
      2) 권한 실패는 이벤트를 만들지 않는다
  99 passing  2 failing
     AssertionError: Expected transaction to be reverted with custom error 'NotAdmin',
     but it didn't revert
 ELIFECYCLE  Test failed.
EXIT=2
```

`be` 구간은 실행되지 않았다 — `&&` 가 컨트랙트에서 끊었다. **로그에 원인만 남는다**
(2-1 의 순서 근거).

`pnpm test` 는 CI `script:` 의 마지막 명령이므로, 이 비영 종료가 곧 잡 실패다.

### 3-3. 되돌린 뒤 다시 통과

```
git status --short contracts/
  → (출력 없음)                     완전히 되돌아감

pnpm test
> contracts@0.0.1 test    101 passing (2s)
EXIT=0
```

### 3-4. lint · typecheck (MR 직전, 각각 한 번)

```
pnpm lint        packages/shared lint: Done    be lint: Done       EXIT=0
pnpm typecheck   contracts: Done   be: Done   fe: Done             EXIT=0
```

### 3-5. 겪은 것 — 로컬 `db-test` 마이그레이션 누락

첫 `pnpm test` 에서 `be test:e2e` 가 56건 실패했다.

```
PrismaClientKnownRequestError:
The column `tokenVersion of relation users` does not exist in the current database.
```

**이번 변경과 무관한 로컬 환경 문제다.** `S15P21A503-171` 이 넣은
`20260901072209_user_token_version` 마이그레이션이 로컬 `db-test` 에 적용되어 있지 않았다.
`SETUP.md` §7 대로 적용하고 해결했다.

```powershell
$env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
pnpm --filter be exec prisma migrate deploy
  → migrations/20260901072209_user_token_version/migration.sql  applied
```

**CI 에는 이 문제가 없다.** `backend-verify` 의 `before_script` 가 매번
`prisma migrate deploy` 를 돌린다. 다만 **develop 을 pull 한 뒤 e2e 가 갑자기 깨지면
여기를 먼저 보라** — 다음 사람이 같은 데서 시간을 쓸 지점이다.

---

### 3-6. CI 실물 — 파이프라인 4개로 확인했다

여기가 이 티켓의 핵심 증거다. **브랜치에 순서대로 push 하며 관찰했다.**

| # | sha | 바꾼 것 | 그때 glob | 파이프라인 | 소요 |
|---|---|---|---|---|---|
| 1 | `f394faf` | `package.json` · `.gitlab-ci.yml` · docs | `contracts/**` | `177225` **success** | 55s |
| 2 | `a4f54cd` | `contracts/` 만 (권한 검사 제거) | `contracts/**` | **생성 안 됨** | — |
| 3 | `43caf0c` | `.gitlab-ci.yml` (glob 수정) · 깨진 컨트랙트 잔존 | `contracts/**/*` | `177242` **failed** | 44s |
| 4 | `75370df` | `contracts/` 만 (되돌림) | `contracts/**/*` | `177247` **success** | 55s |

이 표가 세 가지를 동시에 증명한다.

**(가) 완료 기준 2번 — CI 에서 실제로 실행된다.** `177225`·`177247` 잡 로그에
컨트랙트 구간이 찍힌다.

```
> contracts@0.0.1 test /builds/s15-blockchain-pred-sub1/S15P21A503/contracts
  101 passing (1s)
Job succeeded
```

**(나) 완료 기준 3번 — 깨뜨리면 파이프라인이 실패한다.** `177242` (§3-7).

**(다) glob 이 실제로 고장 나 있었고 수정이 동작한다.** 2번과 4번은 **바꾼 파일의
모양이 같다** — `contracts/contracts/PredictionMarket.sol` 한 개다. 그런데 2번에는
파이프라인이 없고 4번에는 있다. **둘 사이의 유일한 차이가 glob 수정이다.**

`-176` 브랜치에서 같은 현상을 소급 확인했다 — 컨트랙트 4개 파일만 바꾼 `0e1b689` 에도
파이프라인이 없다. **이 구멍은 이번에 생긴 것이 아니라 원래 있었다.**

### 3-7. `177242` — 깨뜨린 상태의 파이프라인 실패

`43caf0c` 를 push 할 때 권한 검사가 아직 지워진 상태였다. 잡 `477375` 로그다.

```
> contracts@0.0.1 test
      1) 관리자가 아니면 NotAdmin 으로 되돌린다
      2) 권한 실패는 이벤트를 만들지 않는다
  99 passing (987ms)
  2 failing
     AssertionError: Expected transaction to be reverted with custom error 'NotAdmin',
     but it didn't revert
 ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  contracts@0.0.1 test: `hardhat test`
ERROR: Job failed: exit code 2
```

**`be` 구간은 로그에 없다** — `&&` 가 컨트랙트에서 끊었다. 잡이 하나뿐이라 이 실패가
곧 파이프라인 실패다.

> 깨뜨림(`a4f54cd`)과 되돌림(`75370df`) 커밋을 **MR 전에 정리하지 않고 남긴다.**
> 이 두 커밋이 완료 기준 3번의 증거이고, `git-convention` 4번의 "불필요한 커밋"이
> 아니라고 판단했다. 서로 상쇄되므로 머지 결과물에는 영향이 없다.

### 3-8. CI 소요 시간 — 기준선 안이다

| 파이프라인 | 브랜치 | 소요 |
|---|---|---|
| `177198` | develop (변경 전) | 48s |
| `177183` | develop (변경 전) | 59s |
| `177158` | develop (변경 전) | 55s |
| **`177225`** | **이 티켓** | **55s** |
| **`177247`** | **이 티켓** | **55s** |

**기존 편차 안에 들어간다.** 잡 로그의 타임스탬프로 컨트랙트 구간만 떼어 보면
`177225` 는 1.6초, `177247` 은 1.8초다.

그리고 §1-4 의 가정이 로그로 확인됐다.

```
07:16:52  contracts typecheck: Downloading compiler 0.8.28      ← typecheck 가 받는다
07:16:55  contracts typecheck: Compiled 4 Solidity files successfully
...
07:17:05  > contracts@0.0.1 test                                ← 재컴파일 로그 없음
07:17:06    101 passing (1s)
```

**solc 다운로드와 컴파일은 `pnpm typecheck` 이 이미 치렀고, `pnpm test` 는 캐시를
그대로 썼다.** 티켓이 추정한 "20~30초 추가" 보다 훨씬 작다.

---

## 4. 아직 안 끝난 것 / 남은 위험

### 4-0. 완료 기준 대조표

| 완료 기준 | 상태 | 근거 |
|---|---|---|
| 1. 루트 `test` 스크립트에 컨트랙트를 더한다 | ✅ | §2-1 |
| 2. CI 에서 실제로 실행된다 | ✅ | §3-6 (가) — 파이프라인 `177225`·`177247` 로그의 `101 passing` |
| 3. 깨뜨린 커밋에서 파이프라인이 실패한다 | ✅ | §3-7 — 파이프라인 `177242` failed, `exit code 2` |

**세 항목 모두 충족했다.** 계획 밖에서 발견한 `rules:changes` glob 버그도 같이 고쳤다(§2-3).

### 4-1. ⚠️ 이 구멍이 열려 있던 동안 머지된 컨트랙트 변경들

glob 버그는 이번에 생긴 것이 아니다. **`contracts/` 하위만 바꾼 커밋은 지금까지 CI 를
한 번도 통과한 적이 없다** — 파이프라인이 아예 안 만들어졌으므로 컴파일조차 검사되지
않았다. `-176` 의 `0e1b689` 가 실물 사례다(§3-6).

지금 `develop` 에 있는 컨트랙트 코드는 이 티켓의 `177247` 에서 **처음으로** CI 검증을
받았고 통과했다. 그래서 **현재 시점에 남은 위험은 없다.** 다만 다음은 사실로 남는다.

- 이 저장소의 과거 초록불 중 **컨트랙트만 바꾼 MR 의 초록불은 의미가 없었다.**
- 릴리스 노트나 품질 근거로 과거 파이프라인을 인용할 때 이 점을 감안해야 한다.

되짚어 확인하는 작업은 이 티켓 범위 밖이다. 필요하다고 판단되면 별도 티켓으로 다룬다.

### 4-2. 컨트랙트 테스트 실패가 백엔드 MR 을 막는다 — 팀에 알릴 것

잡이 하나이므로 필연이다. ABI·이벤트 `topic0` 이 깨지면 인덱서가 실제로 고장 나므로
**의도한 동작**이지만, 백엔드만 고친 사람이 "내가 안 건드린 것 때문에 CI 가 빨갛다" 를
겪는다.

- MR 설명에 넣는다
- 겪었을 때 볼 곳: `SETUP.md` §8 마지막 문단

### 4-3. ~~CI 실측 시간을 아직 모른다~~ → 측정 완료, 위험 아님

§3-8 에서 실측했다. 파이프라인 55초로 develop 기준선(48~59초) 안이고, 컨트랙트 구간은
1.6~1.8초다. 컴파일 캐시가 `pnpm typecheck` → `pnpm test` 로 이어진다는 가정도 잡 로그로
확인됐다. **티켓이 추정한 20~30초보다 훨씬 작다.**

### 4-4. 컨트랙트 커버리지는 대상이 아니다

`hardhat coverage` · gas report 는 넣지 않았다. 요청받지 않았고 시간이 크게 늘어난다.
필요하면 별도 티켓.

### 4-5. `pnpm test` 를 로컬에서 돌리려면 여전히 DB 가 필요하다

컨트랙트 구간은 DB 를 안 쓰지만 `be` 구간이 쓴다. 컨트랙트만 볼 때는
`pnpm --filter contracts test` 를 쓴다 (`SETUP.md` §8).
