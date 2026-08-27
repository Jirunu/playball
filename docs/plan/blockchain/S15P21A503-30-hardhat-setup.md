# [S15P21A503-30] 컨트랙트 프로젝트 초기 세팅 작업 계획

- **티켓**: [S15P21A503-30](https://ssafy.atlassian.net/browse/S15P21A503-30) — `[BE] 컨트랙트 프로젝트 초기 세팅 (Hardhat · 로컬 노드)`
- **브랜치**: `chore/S15P21A503-30-hardhat-setup`
- **담당**: 이정태
- **완료 기준**: 저장소 루트에서 `pnpm chain:node` 실행 시 로컬 노드가 **8545** 포트에 뜬다.

---

## 1. 왜 이 작업이 필요한가

지금 저장소는 `be`(NestJS) · `fe`(React) · `ai` · `infra` 네 덩어리로 나뉘어 있고,
블록체인 쪽 코드가 들어갈 자리가 아직 없다. 이 티켓은 **스마트 컨트랙트를 짜고
테스트하고 로컬 체인에 올릴 수 있는 작업대**를 만드는 일이다.

앞으로 나올 컨트랙트 관련 티켓(컨트랙트 작성, 배포 스크립트, BE 연동)은 전부
여기서 만든 `contracts/` 패키지 위에서 진행된다. 그래서 이 티켓은 High 우선순위이고
다른 일을 막고 있다.

---

## 2. 사전 조사 결과 (작업 전에 확인한 것들)

계획을 세우기 전에 저장소와 로컬 환경을 먼저 확인했다. 결정의 근거가 되므로 남긴다.

| 확인한 것 | 결과 | 계획에 미치는 영향 |
|---|---|---|
| `docs/git_convention.md` | 브랜치·커밋·PR 규칙 정의됨 | 브랜치명·커밋 메시지를 여기에 맞춤 (§3) |
| 기존 브랜치명 | `chore/S15P21A503-29-node-pnpm-env` 등 | 컨벤션 문서와 일치함을 교차 확인 |
| 기존 커밋 메시지 | `chore: [S15P21A503-29] 로컬 Node·pnpm 실행 환경 정리` | 컨벤션 문서와 일치함을 교차 확인 |
| 루트 `.gitignore` | **이미 `contracts/artifacts/`, `contracts/cache/`, `contracts/typechain-types/` 가 등록돼 있음** | 팀이 **Hardhat 2 + TypeChain** 레이아웃을 전제하고 미리 깔아둔 것 → 버전 선택의 결정적 근거 (§4) |
| `pnpm-workspace.yaml` | `be`, `fe`, `packages/*` | `contracts` 추가 필요 |
| 루트 `tsconfig.json` | `be`, `fe` 를 참조하는 solution 스타일 | contracts 편입 여부 판단 필요 (§5-4) |
| `be/.npmrc`, `fe/.npmrc` | `engine-strict=true` | contracts도 동일하게 맞춰야 일관성 유지 |
| `be/.nvmrc`, `fe/.nvmrc` | `22` | contracts도 Node 22 고정 |
| 로컬 Node | 현재 셸은 **v24.18.0**, fnm에 **v22.23.2** 설치돼 있음 | 검증은 반드시 Node 22로 해야 함 (§6) |
| `hardhat` npm 태그 | `latest = 3.14.0`, `hh2 = 2.29.1` | 메이저 버전 선택 필요 (§4) |

---

## 3. 브랜치 · 커밋 규칙

`docs/git_convention.md`을 따른다.

```text
브랜치   <type>/<JIRA-KEY>-<short-description>
커밋     <type>: [<JIRA-KEY>] <변경 내용>
```

- prefix는 `feature` / `bugfix` / `hotfix` / `docs` / `chore` 중에서 고른다.
  이번 작업은 기능 추가가 아니라 **설정·의존성 세팅**이므로 **`chore`**.
- 기능 설명은 **영문 소문자와 하이픈만** 사용한다 → `hardhat-setup`
- 따라서 브랜치는 **`chore/S15P21A503-30-hardhat-setup`**,
  커밋은 **`chore: [S15P21A503-30] 컨트랙트 프로젝트 초기 세팅 (Hardhat · 로컬 노드)`**

master 히스토리도 교차 확인했고 컨벤션과 일치했다.

```
chore/S15P21A503-29-node-pnpm-env      ← 브랜치 형식 일치
chore: [S15P21A503-29] 로컬 Node·pnpm 실행 환경 정리   ← 커밋 형식 일치
```

### PR 전 필수 절차 (컨벤션 §Pull Request 규칙)

> 최종 PR 작성 **직전에** `pnpm lint` 와 `pnpm typecheck` 를 **각각 한 번** 실행한다.
> 작업 중에는 반복 실행하지 않는다.

§6 검증 계획의 마지막 단계로 포함한다.

### ⚠️ 확인이 필요한 지점 — 병합 대상 브랜치

컨벤션은 `main` ← `develop` ← `feature/*` 구조를 정의하고 "일반 작업은 `develop`으로
병합한다"고 규정한다. 그런데 **현재 저장소에는 `develop` 브랜치가 없고**, 기존 작업들은
전부 `master`로 직접 병합돼 있다.

이 티켓 범위에서 브랜치 구조를 바꾸는 것은 월권이므로, 일단 **`master`에서 분기**하고
**MR 대상은 팀에 확인**한다. (§8 리스크 참고)

---

## 4. 결정 사항 — Hardhat 2 vs Hardhat 3

가장 중요한 갈림길이라 근거를 명시한다. **Hardhat 2 (`2.29.1`)** 를 선택한다.

| 근거 | 내용 |
|---|---|
| ① `.gitignore` 증거 | 팀이 이미 `contracts/typechain-types/` 를 등록해 뒀다. TypeChain 타입 생성은 **Hardhat 2 + `@nomicfoundation/hardhat-toolbox`** 조합의 산출물이다. Hardhat 3은 이 디렉터리를 만들지 않는다. |
| ② 티켓 문구 | 티켓이 `networks.hardhat.chainId = 31337` 을 콕 집어 요구한다. 이건 **Hardhat 2의 설정 형태**다. Hardhat 3은 같은 자리에 `type: "edr-simulated"` 를 필수로 요구하는 다른 스키마를 쓴다. |
| ③ 유지보수 상태 | Hardhat 2는 `hh2` dist-tag로 계속 릴리스 중(2.29.1). 버려진 버전이 아니다. |
| ④ 학습 비용 | 팀이 참고할 자료(문서·튜토리얼·블로그)의 절대다수가 Hardhat 2 기준이다. 프로젝트 기간을 고려하면 실질적인 요소다. |

즉 **팀이 이미 내려둔 결정(.gitignore)과 티켓 문구를 그대로 따르는 것**이 이 선택의 핵심 근거다.

### 함께 쓸 패키지

`@nomicfoundation/hardhat-toolbox@6.1.2` (hh2 태그) 를 쓴다. 컨트랙트 개발에 필요한
표준 도구 묶음이다: `ethers v6`, `chai matchers`, `network-helpers`, `TypeChain`,
`hardhat-verify`, `gas-reporter`, `solidity-coverage`, `hardhat-ignition`.

> **pnpm 주의**: toolbox는 위 도구들을 전부 `peerDependencies`로만 선언한다.
> pnpm의 엄격한 `node_modules` 구조에서 플러그인 로딩이 깨지지 않도록,
> **peer 목록 전체를 `contracts/package.json`의 `devDependencies`에 명시적으로 적는다.**
> (자동 peer 설치에 기대지 않는다 — 티켓의 "기본값에 기대지 않는다" 원칙과 같은 맥락)

---

## 5. 작업 단계

### 5-1. `contracts/` 패키지 뼈대 생성

`pnpm create hardhat` 대화형 초기화는 **쓰지 않는다.** 대화형 프롬프트가 비대화형 셸에서
멈추고, 루트 `.gitignore`·`.npmrc`·워크스페이스 설정을 제멋대로 덮어쓰기 때문이다.
대신 **필요한 파일만 직접 작성**해서 기존 저장소 규칙과 어긋나지 않게 한다.

```
contracts/
├── .npmrc                 # engine-strict=true       (be/fe와 동일)
├── .nvmrc                 # 22                        (be/fe와 동일)
├── package.json
├── tsconfig.json
├── hardhat.config.ts      # ★ 완료 기준의 핵심
├── README.md
├── contracts/             # .sol 소스 (Hardhat 기본 경로)
│   └── Ping.sol           # 툴체인 검증용 최소 샘플
└── test/
    └── Ping.ts            # 툴체인 검증용 최소 테스트
```

`Ping.sol` / `Ping.ts` 는 **툴체인이 실제로 도는지 증명하기 위한 스모크 테스트**다.
`solc 다운로드 → 컴파일 → TypeChain 타입 생성 → ethers 배포 → chai 단언`
전 구간을 한 번에 통과시킨다. 실제 컨트랙트 티켓이 시작되면 지워도 되는 파일이며,
결과 문서에 그렇게 명시한다.

### 5-2. `hardhat.config.ts`

완료 기준과 직결되는 파일. **기본값에 기대지 않고 전부 명시**한다.

- `networks.hardhat.chainId = 31337` ← 티켓 필수 요구사항
- `networks.localhost` = `http://127.0.0.1:8545`, `chainId 31337`
  (띄운 노드에 붙는 쪽 설정)
- `solidity` 버전 고정 + optimizer 설정
- `paths` 명시 — `contracts/contracts/` 라는 중첩 구조가 실수가 아니라
  의도된 Hardhat 기본 경로임을 파일만 보고 알 수 있게
- `typechain.outDir = "typechain-types"` — 루트 `.gitignore`에 이미 등록된 경로와 일치시킴

### 5-3. 워크스페이스 편입 · 루트 스크립트

- `pnpm-workspace.yaml` 의 `packages`에 `- "contracts"` 추가
- 루트 `package.json` 에 스크립트 추가:
  ```json
  "chain:node": "pnpm --filter contracts chain:node"
  ```
  기존 루트 스크립트(`dev`, `fe:dev`, `infra:up` …)가 전부
  `pnpm --filter <패키지> <스크립트>` 형태이므로 그 패턴을 그대로 따른다.
- `contracts/package.json` 의 `chain:node` 는
  `hardhat node --hostname 127.0.0.1 --port 8545`
  → 포트/호스트도 기본값에 기대지 않고 명시

### 5-4. 루트 `tsconfig.json` 은 건드리지 않는다 (의도적 결정)

루트 `tsconfig.json`은 `be`·`fe`를 references로 묶은 solution 스타일이다.
여기에 `contracts`를 넣고 싶은 유혹이 있지만 **넣지 않는다.**

이유: `contracts/tsconfig.json`은 **컴파일 시 생성되는** `typechain-types/`에 의존한다.
갓 클론한 상태에서는 이 디렉터리가 없으므로, 루트 references에 넣으면
**클론 직후 팀원 IDE에 빨간 줄이 뜨고 루트 `tsc -b`가 깨진다.**

대신 `contracts` 자체의 `typecheck` 스크립트가 컴파일을 먼저 돌리게 만든다:

```json
"typecheck": "hardhat compile && tsc --noEmit"
```

이러면 루트 `pnpm typecheck`(= `pnpm -r typecheck`)는 정상 동작하면서도
생성물 의존 문제를 피한다. 이 판단은 결과 문서에도 남긴다.

---

## 6. 검증 계획

현재 셸의 Node가 **v24.18.0**인데 프로젝트는 **Node 22**를 요구한다(`engines: >=22 <23`).
fnm이 PATH에 안 잡혀 있으므로, 검증할 때는 fnm이 설치해 둔
`v22.23.2` 경로를 PATH 앞에 직접 붙여서 **Node 22 환경으로** 실행한다.

| # | 검증 항목 | 방법 | 기대 결과 |
|---|---|---|---|
| 1 | 워크스페이스 인식 | `pnpm install` (루트) | `contracts` 패키지가 목록에 잡힘 |
| 2 | 컴파일 | `pnpm --filter contracts compile` | solc 내려받고 `Ping.sol` 컴파일 성공, `typechain-types/` 생성 |
| 3 | 테스트 | `pnpm --filter contracts test` | `Ping` 테스트 통과 |
| 4 | 타입체크 | `pnpm typecheck` (루트) | be·fe·contracts 전부 통과 |
| 5 | **완료 기준** | `pnpm chain:node` (루트) | 로컬 노드 기동, **8545 포트 LISTEN** |
| 6 | **chainId 확인** | 노드 기동 상태에서 `eth_chainId` RPC 호출 | `0x7a69` (= 31337) 응답 |
| 7 | PR 전 필수 절차 | `pnpm lint` (컨벤션 §PR 생성 기준) | 통과 |

5·6번이 티켓의 완료 기준이다. 특히 6번은 "chainId를 기본값에 기대지 말라"는
티켓 요구가 실제로 지켜졌는지 확인하는 절차이므로 반드시 수행한다.

7번(`pnpm lint`)과 4번(`pnpm typecheck`)은 컨벤션이 요구하는 PR 직전 1회 실행이므로,
작업 중 반복하지 않고 **마지막에 한 번씩만** 돌린다.

---

## 7. 산출 문서

파일명은 `<티켓키>-<핵심작업내용>.md` 형식으로 통일한다.
문서 종류는 상위 폴더(`plan` / `result` / `quiz` / `answer`)가 구분한다.

| 경로 | 내용 |
|---|---|
| `docs/plan/blockchain/S15P21A503-30-hardhat-setup.md` | 이 문서 |
| `docs/result/blockchain/S15P21A503-30-hardhat-setup.md` | 결과물 설명 — **구조 먼저, 그 다음 코드** 순서 |
| `docs/quiz/blockchain/S15P21A503-30-hardhat-setup.md` | 이해도 확인 퀴즈 |
| `docs/answer/blockchain/S15P21A503-30-hardhat-setup.md` | 퀴즈 정답 및 해설 |

---

## 8. 리스크 및 대응

| 리스크 | 대응 |
|---|---|
| **`pnpm-lock.yaml` 대량 변경** (티켓에도 명시된 주의사항) | 이 브랜치를 **단독 MR로 먼저 머지**하고 mm으로 공지한다. 이예준이 새 브랜치를 열기 전에 끝내야 한다. |
| pnpm 엄격 구조에서 toolbox 플러그인 로딩 실패 | peer 의존성 전체를 `devDependencies`에 명시 (§4) |
| solc 최초 다운로드로 컴파일이 느림/실패 | 네트워크 문제일 수 있으므로 재시도. 성공 후 `cache/`에 남아 이후엔 빨라짐 |
| 팀원 Node 버전 불일치 | `.nvmrc`(22) + `.npmrc`(engine-strict) 로 be/fe와 동일하게 차단 |
| 8545 포트 선점 | 검증 시 포트 점유 여부를 먼저 확인. 충돌 시 결과 문서에 해결법 기재 |
| **`develop` 브랜치 부재** — 컨벤션은 `develop` 병합을 규정하나 저장소에 없음 (§3) | `master`에서 분기해 작업하고, MR 대상 브랜치는 팀에 확인한다 |

---

## 9. 작업 범위에서 **뺀** 것

티켓 체크리스트에 없는 항목은 넣지 않는다. 다음은 후속 티켓에서 다룰 일이다.

- 실제 비즈니스 컨트랙트 작성 (`Ping.sol`은 스모크 테스트용일 뿐)
- 배포 스크립트 / Hardhat Ignition 모듈
- BE(NestJS) ↔ 컨트랙트 연동, ABI 공유 방식
- 테스트넷 배포 및 `hardhat-verify` 설정
- 루트 `chain:compile` / `chain:test` 스크립트 (티켓은 `chain:node`만 요구)
- `develop` 브랜치 신설 등 브랜치 구조 변경 (§3 — 팀 논의 사항)
