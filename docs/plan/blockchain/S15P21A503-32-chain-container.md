# [S15P21A503-32] chain 프로필 컨테이너 기동 작업 계획

- **티켓**: [S15P21A503-32](https://ssafy.atlassian.net/browse/S15P21A503-32) — `[INFRA] chain 프로필 컨테이너 기동 검증`
- **브랜치**: `chore/S15P21A503-32-chain-container`
- **담당**: 이정태
- **선행 티켓**: [S15P21A503-30](https://ssafy.atlassian.net/browse/S15P21A503-30) (`is blocked by`, 완료됨)
- **완료 기준**: `docker compose -f infra/docker-compose.yml --profile chain up -d` 후 `eth_chainId` 가 `0x7a69`(31337)를 반환한다.

---

## 1. 왜 이 작업이 필요한가

지금 로컬 체인을 쓰려면 **터미널 하나를 `pnpm chain:node` 로 계속 점유**해야 한다.
DB(`db`, `db-test`)는 이미 compose로 뜨는데 체인만 수동이라, 신규 팀원이 개발 환경을
세팅할 때 절차가 두 갈래로 갈린다.

`infra/docker-compose.yml` 에는 `chain` 서비스 **자리는 이미 있다.**

```yaml
chain:
  # hardhat 로컬 노드
  build: ../contracts # infra/ 기준 상대 경로
  ports: [ "8545:8545" ]
  profiles: [ "chain" ]
```

그런데 `contracts/Dockerfile` 이 없어서 `--profile chain up` 은 빌드 단계에서 바로 죽는다.
`contracts/README.md` 에도 "아직 미완, 별도 티켓(S15P21A503-32)에서 다룬다"고 적혀 있다.
이 티켓이 그 구멍을 메운다.

---

## 2. 사전 조사 결과 (작업 전에 확인한 것들)

| 확인한 것 | 결과 | 계획에 미치는 영향 |
|---|---|---|
| `docs/git_convention.md` | `<type>/<JIRA-KEY>-<short-description>` | 브랜치·커밋 형식 결정 (§3) |
| `infra/docker-compose.yml` | `chain` 서비스가 `build: ../contracts`, `profiles: ["chain"]` 로 이미 존재 | Dockerfile만 채우면 되는 구조. 단 빌드 컨텍스트 문제가 있음 (§4-1) |
| `contracts/package.json` | `chain:node` 가 `--hostname 127.0.0.1` 로 **고정** | 컨테이너 안에서 그대로 쓰면 밖에서 접속 불가 → 별도 진입점 필요 (§4-3) |
| `contracts/hardhat.config.ts` | `hardhat` 네트워크에 `chainId: 31337` 명시 | `hardhat node` 가 그대로 31337로 뜬다 → 완료 기준 충족 |
| `contracts/.npmrc` | `engine-strict=true` | 베이스 이미지가 Node 22가 아니면 설치가 막힌다 → `node:22-alpine` 사용 (티켓 지정과 일치) |
| 루트 `pnpm-lock.yaml` | `@nomicfoundation/edr-linux-x64-musl` 항목 존재 | **alpine(musl)에서도 hardhat 네이티브 애드온이 설치된다** — alpine 베이스가 안전 |
| `pnpm-workspace.yaml` | 워크스페이스는 `be`, `fe`, `contracts`, `packages/*` | 락파일 검증에 이 매니페스트들이 전부 필요 (§5-1) |
| `packages/test-vectors` | `package.json` 없음 (README만) | pnpm이 워크스페이스 프로젝트로 잡지 않는다 → 복사 대상 아님 |
| 루트 `.dockerignore` | **없음** | 루트 컨텍스트로 바꾸면 `node_modules/` 가 통째로 업로드된다 → 새로 만들어야 함 |
| Docker 엔진 | 29.7.2 (BuildKit 기본) | 최신 Dockerfile 문법을 쓸 수 있지만, 굳이 실험적 기능은 안 쓴다 |

---

## 3. 브랜치 · 커밋 규칙

`docs/git_convention.md` 을 따른다.

```text
브랜치   <type>/<JIRA-KEY>-<short-description>
커밋     <type>: [<JIRA-KEY>] <변경 내용>
```

- 새 기능이 아니라 **컨테이너·빌드 설정** 작업이므로 prefix는 **`chore`**.
  (티켓 라벨도 `INFRA`다. 티켓 31은 컨트랙트 코드 추가라 `feature` 였고, 성격이 다르다.)
- 설명은 영문 소문자·하이픈만 → `chain-container`

| | 값 |
|---|---|
| 브랜치 | `chore/S15P21A503-32-chain-container` |
| 커밋 | `chore: [S15P21A503-32] chain 프로필 컨테이너 기동` |

---

## 4. 설계 결정 (사용자 확인 완료)

작업 전에 세 가지를 물어 결정했다.

### 4-1. 빌드 컨텍스트 — **저장소 루트로 변경**

이게 이번 티켓에서 제일 중요한 판단이다.

지금 compose의 `build: ../contracts` 는 **빌드 컨텍스트가 `contracts/` 폴더 하나**라는 뜻이다.
Dockerfile은 그 밖을 볼 수 없다. 그런데 이 저장소는 pnpm 워크스페이스라
**`pnpm-lock.yaml` 이 저장소 루트에만 있다.** 즉 `contracts/` 안에서는 락파일을 읽을 수 없다.

| | 컨텍스트 유지 (`../contracts`) | 컨텍스트를 루트로 |
|---|---|---|
| compose 수정 | 없음 | `context: ..` + `dockerfile: contracts/Dockerfile` |
| 의존성 설치 | `pnpm install --ignore-workspace` (락파일 없음) | `pnpm install --frozen-lockfile --filter contracts...` |
| 버전 재현성 | ✗ `package.json` 의 `^` 범위를 매 빌드마다 새로 해석 | ✓ 호스트 `pnpm i` 와 **완전히 같은 버전** |
| 부작용 | 없음 | 루트 `.dockerignore` 를 새로 만들어야 함 |

**루트 컨텍스트를 택한다.** 이 컨테이너의 존재 이유가 "`pnpm chain:node` 와 같은 체인을
컨테이너로도 띄운다"인데, hardhat 버전이 호스트와 달라지면 그 전제가 깨진다.
`hardhat@^2.29.1` 은 오늘 빌드하면 2.29.x, 두 달 뒤 빌드하면 2.3x.x 가 될 수 있고,
그때 "내 로컬에선 되는데 컨테이너에선 안 된다"가 발생한다. 락파일 고정이 이걸 막는다.

티켓 문구는 "compose에 자리는 이미 있으나"라고 적었지만 자리를 손대지 말라는 뜻은
아니라고 읽는다. compose의 `chain` 서비스가 **뜨게 만드는 것**이 완료 기준이기 때문이다.

### 4-2. 기동 시 DemoEmitter 자동 배포 — **하지 않는다**

완료 기준은 `eth_chainId` 가 `0x7a69` 를 반환하는 데까지다. 배포는 넣지 않는다.

- 이미지가 단순해진다 (엔트리포인트 스크립트가 필요 없음).
- 컨테이너 안에서 배포하면 `deployments/31337.json` 이 **컨테이너 안에만** 생긴다.
  호스트에 커밋돼 있는 파일과 조용히 어긋나고, 백엔드가 어느 쪽을 믿어야 할지 모호해진다.
- 배포가 필요하면 호스트에서 `pnpm chain:deploy:demo` 를 8545로 쏘면 그대로 된다.
  컨테이너 체인도 호스트 8545로 나와 있으므로 기존 스크립트가 수정 없이 동작한다.

### 4-3. `chain:node` 스크립트 — **건드리지 않는다**

`contracts/package.json` 의 `chain:node` 는 `--hostname 127.0.0.1` 로 고정돼 있다.
컨테이너 안에서 `127.0.0.1` 에 바인딩하면 **컨테이너 네트워크 네임스페이스 안에서만**
열리므로, 포트를 매핑해도 호스트에서 접속되지 않는다. 티켓 체크리스트가 짚은 지점이다.

그렇다고 기존 스크립트를 `0.0.0.0` 으로 바꾸면, 호스트에서 `pnpm chain:node` 를 돌릴 때
**같은 네트워크의 다른 기기에 개발용 체인이 열린다.** 잔액이 채워진 개인키 20개가
콘솔에 그대로 찍히는 노드다. 로컬 실행은 `127.0.0.1` 로 두는 게 맞다.

→ `chain:node` 는 그대로 두고, `--hostname 0.0.0.0` 은 **Dockerfile 의 `CMD` 에만** 둔다.

처음에는 `chain:node:docker` 스크립트를 하나 더 만들어 `CMD` 가 그걸 부르게 하려 했는데,
그러면 `docker stop` 이 보내는 SIGTERM 이 tini → pnpm → hardhat 으로 두 단계를 거친다.
pnpm 의 시그널 전달은 보장되지 않아서, `CMD` 는 hardhat 바이너리를 exec 형식으로
직접 띄우기로 했다. 그 결과 스크립트를 부르는 곳이 없어져 추가하지 않는다.
호스트명·포트가 정의되는 곳은 `chain:node`(호스트용)와 `CMD`(컨테이너용) 두 군데뿐이고,
둘은 바인딩 주소가 **의도적으로** 다르다.

---

## 5. 만들 것

```text
contracts/
├── Dockerfile                   ← 신규: node:22-alpine 기반 hardhat 노드 이미지
└── README.md                    ← 수정: "아직 미완" 경고 제거 + 사용법

infra/docker-compose.yml         ← 수정: chain 서비스 빌드 컨텍스트 · init
.dockerignore                    ← 신규(루트): 빌드 컨텍스트에서 제외할 것들
docs/SETUP.md                    ← 수정: 체인 기동 절차 한 단락 (티켓 체크리스트)
```

### 5-1. `contracts/Dockerfile`

레이어 캐시가 먹도록 **매니페스트 → 설치 → 소스 → 컴파일** 순서로 쌓는다.

```dockerfile
FROM node:22-alpine
WORKDIR /repo
RUN corepack enable

# (1) 락파일 검증에 필요한 매니페스트만 먼저
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY be/package.json      be/
COPY fe/package.json      fe/
COPY contracts/package.json contracts/

# (2) contracts 와 그 의존성만 설치
RUN pnpm install --frozen-lockfile --filter contracts...

# (3) 소스는 그 다음에 — 소스만 바뀌면 (2)는 캐시 히트
COPY contracts/ contracts/
WORKDIR /repo/contracts
RUN pnpm exec hardhat compile
```

- `be/package.json`·`fe/package.json` 을 복사하는 이유: pnpm은 `--filter` 를 줘도
  **워크스페이스 전체를 락파일과 대조**한다. 매니페스트가 하나라도 없으면
  `--frozen-lockfile` 이 불일치로 실패한다. 설치되는 건 여전히 contracts 것뿐이다.
- 빌드 단계에서 `hardhat compile` 을 미리 돌리는 이유: `hardhat node` 는 기동 직전에
  컴파일을 한 번 하는데, 그때 solc 컴파일러를 **네트워크에서 받는다.**
  빌드 시점에 받아 이미지에 구워 두면 컨테이너 기동이 빠르고 오프라인에서도 뜬다.
- alpine은 musl libc라 네이티브 애드온이 문제될 수 있는데, 락파일에
  `@nomicfoundation/edr-linux-x64-musl` 이 들어 있는 걸 확인했다 (§2).

`HEALTHCHECK` 는 **티켓의 완료 기준을 그대로 코드로 옮긴다.** 즉 `eth_chainId` 를 쏴서
`0x7a69` 가 오는지 본다. Node 22에는 전역 `fetch` 가 있으니 추가 패키지가 필요 없다.

`CMD` 는 exec 형식으로 hardhat 바이너리를 직접 띄운다.

### 5-2. `infra/docker-compose.yml`

```yaml
chain:
  build:
    context: ..                        # 저장소 루트 (§4-1)
    dockerfile: contracts/Dockerfile
  ports: [ "8545:8545" ]
  profiles: [ "chain" ]
  init: true
```

`init: true` 를 넣는 이유: Node 프로세스가 PID 1이면 `docker stop` 이 보내는 SIGTERM에
기본 핸들러가 없어 무시된다. 10초 뒤 SIGKILL로 강제 종료되는데, 매번 종료가 10초씩
걸린다. `init` 은 tini를 PID 1로 넣어 시그널을 제대로 전달한다.

### 5-3. 루트 `.dockerignore`

컨텍스트가 루트가 되면서 `node_modules/`(수백 MB)가 빌드 데몬으로 통째로 올라간다.
제외 대상: `node_modules`, `.git`, 빌드 산출물, `.env`, 파이썬 가상환경 등.

**`be/`·`fe/` 를 통째로 제외하면 안 된다.** 매니페스트가 필요하기 때문이다 (§5-1).

### 5-4. `docs/SETUP.md`

티켓 체크리스트 항목이다. 현재 "3. 컨테이너 기동" 단락은 DB 두 개만 다루고 `chain` 은
언급이 없다. 기본 profile에 없어서 `up -d` 만으로는 안 뜬다는 점, `--profile chain` 이
필요하다는 점, 검증용 `eth_chainId` 호출을 적는다.

---

## 6. 검증 절차

Docker Desktop을 띄운 상태에서 진행한다 (엔진 29.7.2 확인 완료).

```powershell
docker compose -f infra/docker-compose.yml --profile chain build chain
docker compose -f infra/docker-compose.yml --profile chain up -d
docker compose -f infra/docker-compose.yml --profile chain ps      # healthy 확인
```

완료 기준 확인 — 호스트에서 직접 RPC를 쏜다.

```powershell
Invoke-RestMethod -Uri http://127.0.0.1:8545 -Method Post -ContentType application/json `
  -Body '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```

`result` 가 `0x7a69` 여야 한다.

추가로 볼 것:

- `docker stop` 이 10초를 기다리지 않고 바로 끝나는가 (`init: true` 효과)
- 컨테이너 체인에 기존 배포 스크립트가 그대로 붙는가 (`pnpm chain:deploy:demo`)
- `docker compose --profile chain down` 후 기본 `up -d` 에는 chain이 안 뜨는가
  (profile 격리가 유지되는지 — DB만 필요한 팀원에게 영향이 없어야 한다)

마지막으로 PR 직전 1회: `pnpm lint`, `pnpm typecheck`.

---

## 7. 예상되는 위험

| 위험 | 징후 | 대응 |
|---|---|---|
| alpine에서 hardhat 네이티브 애드온 실패 | 기동 시 `edr` 로드 에러 | 락파일에 musl 빌드가 있는 걸 확인했으나, 실패하면 `node:22-bookworm-slim` 으로 교체 (티켓의 alpine 지정에서 벗어나므로 그 이유를 결과 문서에 남긴다) |
| alpine에서 solc 네이티브 바이너리 미동작 | 컴파일이 느려짐 | hardhat이 solcjs(wasm)로 자동 폴백한다. 컨트랙트가 2개뿐이라 체감 차이가 없다 |
| `--frozen-lockfile` 불일치 | 빌드 중 `ERR_PNPM_OUTDATED_LOCKFILE` | 워크스페이스 매니페스트 복사 목록이 빠진 것 — §5-1 목록을 맞춘다 |
| 호스트 8545 포트 충돌 | `up` 실패 또는 엉뚱한 체인에 붙음 | 호스트에서 `pnpm chain:node` 가 이미 떠 있으면 충돌한다. 둘 중 하나만 쓰라는 안내를 문서에 넣는다 |

---

## 8. 산출 문서

| 문서 | 경로 |
|---|---|
| 계획 | `docs/plan/blockchain/S15P21A503-32-chain-container.md` (이 파일) |
| 결과 | `docs/result/blockchain/S15P21A503-32-chain-container.md` |
