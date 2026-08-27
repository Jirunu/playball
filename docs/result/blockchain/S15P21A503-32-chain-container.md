# [S15P21A503-32] chain 프로필 컨테이너 기동 — 작업 결과

- **티켓**: [S15P21A503-32](https://ssafy.atlassian.net/browse/S15P21A503-32) — `[INFRA] chain 프로필 컨테이너 기동 검증`
- **브랜치**: `chore/S15P21A503-32-chain-container`
- **계획 문서**: `docs/plan/blockchain/S15P21A503-32-chain-container.md`
- **완료 기준**: `--profile chain up -d` 후 `eth_chainId` 가 `0x7a69` 반환 → **충족 (§6에 실행 로그)**

이 문서는 이 저장소를 처음 보는 사람을 대상으로 합니다.
**먼저 구조를 설명하고(§1~§4), 그다음 코드를 한 줄씩 봅니다(§5).**

---

## 1. 한 문장 요약

터미널 하나를 계속 켜 둬야 했던 로컬 블록체인을, `docker compose` 명령 한 줄로 띄울 수 있게 만들었습니다.

---

## 2. 배경 — 무엇이 문제였나

### 2-1. "로컬 블록체인"이 뭔지부터

이 프로젝트는 스마트 컨트랙트를 씁니다. 컨트랙트를 개발하려면 붙을 **블록체인**이 필요한데,
진짜 이더리움에 올리면 돈이 들고 느립니다. 그래서 개발 중에는 **Hardhat** 이라는 도구가
제공하는 **가짜 체인**을 내 PC에 띄웁니다. 이게 "로컬 노드"입니다.

- 주소: `127.0.0.1:8545`
- 체인 ID: **31337** (16진수로 `0x7a69` — 이 숫자가 계속 나옵니다)
- 테스트용 이더가 가득 든 계정 20개가 자동으로 생성됩니다

### 2-2. 문제

지금까지 이 노드를 띄우는 방법은 이것뿐이었습니다.

```powershell
pnpm chain:node
```

이 명령은 **터미널을 점유한 채 계속 떠 있습니다.** 끄면 체인도 죽습니다.
그래서 개발자는 터미널 하나를 여기에 바쳐야 했습니다.

반면 데이터베이스(PostgreSQL)는 이미 Docker로 관리되고 있었습니다.

```powershell
docker compose -f infra/docker-compose.yml up -d    # DB 두 개가 백그라운드로
```

**같은 프로젝트인데 DB는 컨테이너, 체인은 수동 터미널** — 신규 팀원이 환경을 세팅할 때
절차가 두 갈래로 갈리는 상태였습니다.

### 2-3. 왜 지금까지 안 됐나

`infra/docker-compose.yml` 에는 `chain` 서비스가 **이미 적혀 있었습니다.**

```yaml
chain:
  build: ../contracts    # ← "contracts 폴더의 Dockerfile로 이미지를 만들어라"
  ports: [ "8545:8545" ]
  profiles: [ "chain" ]
```

그런데 **`contracts/Dockerfile` 파일이 없었습니다.** 이미지를 만들 설계도가 없으니
`--profile chain up` 은 빌드 단계에서 바로 죽었습니다.

> Dockerfile = "이 컨테이너 안에 무엇을 어떻게 설치하고, 뜰 때 무슨 명령을 실행할지" 적은 설계도

이 티켓은 그 설계도를 쓰는 작업입니다.

---

## 3. 바뀐 파일 — 전체 구조

```text
S15P21A503/
├── .dockerignore                 ← 신규  빌드할 때 Docker에 보내지 않을 파일 목록
├── contracts/
│   ├── Dockerfile                ← 신규  ★ 핵심. 체인 컨테이너 이미지 설계도
│   └── README.md                 ← 수정  "아직 미완" 경고 → 실제 사용법
├── infra/
│   └── docker-compose.yml        ← 수정  chain 서비스의 빌드 방식 · init
└── docs/
    ├── SETUP.md                  ← 수정  "3-1. 로컬 체인 기동" 단락 추가
    ├── plan/blockchain/S15P21A503-32-chain-container.md    ← 신규
    └── result/blockchain/S15P21A503-32-chain-container.md  ← 신규 (이 문서)
```

코드는 사실상 **`contracts/Dockerfile` 하나**이고, 나머지는 그것을 부르는 설정과 문서입니다.

---

## 4. 설계 판단 세 가지 (이게 이 티켓의 알맹이)

Dockerfile을 쓰는 일 자체는 몇 줄이면 끝납니다. 실제로 시간이 걸린 건 아래 세 가지 판단입니다.

### 4-1. 빌드 컨텍스트를 `contracts/` 에서 **저장소 루트로** 옮겼다

**"빌드 컨텍스트"란**, Docker가 이미지를 만들 때 **들여다볼 수 있는 폴더 범위**입니다.
Dockerfile은 이 범위 **밖의 파일은 복사할 수 없습니다.** (보안·재현성을 위한 제약입니다.)

원래 설정 `build: ../contracts` 는 컨텍스트가 `contracts/` 폴더 하나였습니다. 그런데:

```text
S15P21A503/
├── pnpm-lock.yaml       ← ★ 의존성 버전을 못 박아 둔 파일. 루트에만 있다.
├── package.json
├── be/
├── fe/
└── contracts/           ← 컨텍스트가 여기뿐이면 위의 lock 파일이 안 보인다
```

**`pnpm-lock.yaml` 이 뭐냐면**, "이 프로젝트는 hardhat을 정확히 2.29.1 버전으로 쓴다"처럼
**모든 패키지의 정확한 버전을 못 박아 둔 파일**입니다. 이게 있어야 누가 언제 설치해도
똑같은 버전이 깔립니다. 이 저장소는 pnpm **워크스페이스**(`be`/`fe`/`contracts` 를 한 저장소에서
같이 관리하는 구조)라서, lock 파일이 각 폴더가 아니라 **루트에 하나만** 있습니다.

컨텍스트가 `contracts/` 면 이 파일에 손이 닿지 않습니다. 그러면 컨테이너 안에서는
`package.json` 에 적힌 `"hardhat": "^2.29.1"` 만 보고 설치하게 되는데, `^` 는
"2.29.1 이상 3.0.0 미만 아무거나"라는 뜻입니다. 오늘 빌드하면 2.29.1, 두 달 뒤 빌드하면
2.35.0 이 깔릴 수 있습니다.

이 컨테이너의 존재 이유가 **"`pnpm chain:node` 와 같은 체인을 컨테이너로도 띄운다"** 인데,
버전이 갈리면 그 전제가 깨집니다. "내 로컬에선 되는데 컨테이너에선 안 되네"가 나옵니다.

그래서 컨텍스트를 루트로 올렸습니다.

```yaml
build:
  context: ..                        # 저장소 루트
  dockerfile: contracts/Dockerfile   # 설계도 위치는 그대로 contracts/
```

**대가**: 컨텍스트가 넓어지면 Docker에 전송되는 파일이 많아집니다(루트 `node_modules/` 는
수백 MB입니다). 그래서 `.dockerignore` 를 새로 만들어 제외 목록을 적었습니다.
실측 결과 전송량은 **420KB** 였습니다.

### 4-2. `--hostname 0.0.0.0` 은 Dockerfile 에만 둔다

Hardhat 노드는 기본적으로 `127.0.0.1` 에만 귀를 엽니다. `127.0.0.1` 은 **"나 자신"** 이라는
뜻의 특별한 주소입니다.

컨테이너는 자기만의 네트워크 공간을 가집니다. 그래서 컨테이너 안에서 `127.0.0.1` 로 열면
**컨테이너 안에서만** 접속됩니다. 포트를 밖으로 뚫어놔도(`ports: 8545:8545`) 소용없습니다.
`0.0.0.0` 은 **"어느 방향에서 오든 다 받는다"** 는 뜻이고, 이래야 밖에서 들어옵니다.

그렇다고 기존 `chain:node` 스크립트를 `0.0.0.0` 으로 바꾸면 안 됩니다.
호스트에서 그냥 실행했을 때 **같은 Wi-Fi의 다른 기기에 개발용 체인이 열립니다.**
개인키 20개가 콘솔에 그대로 찍히는 노드입니다.

| 실행 방식 | 바인딩 주소 | 정의된 곳 |
|---|---|---|
| `pnpm chain:node` (호스트) | `127.0.0.1` — 내 PC에서만 | `contracts/package.json` |
| 컨테이너 | `0.0.0.0` — 컨테이너 밖에서 접속 가능 | `contracts/Dockerfile` 의 `CMD` |

컨테이너의 `0.0.0.0` 은 위험하지 않습니다. 컨테이너 경계가 한 겹 더 있고,
compose의 `ports: "8545:8545"` 가 실제 노출 범위를 정하기 때문입니다.

> 계획 단계에서는 `chain:node:docker` 라는 스크립트를 하나 더 만들어 `CMD` 가 그걸
> 부르게 하려고 했습니다. 실제로는 **부르지 않기로 바꿨습니다** — 이유는 §5-2 마지막에 있습니다.
> 부르는 곳이 없어진 스크립트는 추가하지 않았습니다.

### 4-3. 컨테이너가 뜰 때 컨트랙트를 자동 배포하지 **않는다**

티켓의 완료 기준은 "`eth_chainId` 가 `0x7a69` 를 반환한다"까지입니다. 배포는 넣지 않았습니다.

컨테이너 안에서 배포하면 그 산출물(`deployments/31337.json` — 컨트랙트 주소가 적힌 파일)이
**컨테이너 안에만** 생깁니다. 저장소에 커밋돼 있는 같은 이름의 파일과 조용히 어긋나고,
백엔드가 어느 주소를 믿어야 할지 모호해집니다.

배포가 필요하면 호스트에서 기존 명령을 그대로 쓰면 됩니다. 실제로 확인했습니다(§6-3).

```powershell
pnpm chain:deploy:demo
```

---

## 5. 코드 설명

### 5-1. `contracts/Dockerfile` — 이미지 설계도

Dockerfile은 위에서부터 한 줄씩 실행되며, **각 줄이 이미지의 한 "층(layer)"** 이 됩니다.
Docker는 층 단위로 결과를 캐시하므로, 순서를 어떻게 짜느냐가 재빌드 속도를 좌우합니다.

#### (a) 베이스 이미지와 pnpm 준비

```dockerfile
FROM node:22-alpine

RUN corepack enable

WORKDIR /repo
```

| 줄 | 의미 |
|---|---|
| `FROM node:22-alpine` | Node.js 22가 미리 깔린 리눅스 이미지에서 출발한다. `alpine` 은 초경량 리눅스(약 50MB)로, 티켓이 지정한 베이스다 |
| `RUN corepack enable` | `corepack` 은 Node에 내장된 도구로, `package.json` 의 `packageManager` 필드(`pnpm@10.34.5`)를 읽어 **그 버전의 pnpm을 자동으로** 준비해 준다. pnpm을 손으로 설치하면 버전이 어긋날 수 있다 |
| `WORKDIR /repo` | 이후 명령의 작업 폴더. 컨테이너 안에서 저장소 루트에 해당하는 위치다 |

> **alpine을 써도 괜찮은가?** alpine은 표준 리눅스와 다른 C 라이브러리(musl)를 씁니다.
> Hardhat은 성능을 위해 네이티브 코드(Rust로 짠 EVM 엔진)를 쓰는데, 이게 musl에서도
> 도는지가 관건이었습니다. 작업 전에 `pnpm-lock.yaml` 에
> `@nomicfoundation/edr-linux-x64-musl` 항목이 있는 걸 확인했고, 실제 기동에도 성공했습니다.

#### (b) 매니페스트 먼저, 소스는 나중에

```dockerfile
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY be/package.json        be/
COPY fe/package.json        fe/
COPY contracts/package.json contracts/

RUN pnpm install --frozen-lockfile --filter contracts...
```

**왜 소스를 다 복사하지 않고 `package.json` 들만 먼저 복사하나?**

Docker의 층 캐시 때문입니다. 어떤 층의 입력이 바뀌면 **그 층부터 아래가 전부 다시 실행**됩니다.
의존성 설치는 30초 가까이 걸리는 무거운 작업입니다. 만약 소스를 먼저 복사했다면,
`.sol` 파일 한 글자만 고쳐도 설치가 통째로 다시 돕니다.

의존성 목록은 `package.json` 과 lock 파일에만 적혀 있습니다. 그것들만 먼저 복사해서
설치를 끝내 놓으면, 나중에 소스가 바뀌어도 **설치 층은 캐시에 맞습니다.**

**왜 `be/package.json` 과 `fe/package.json` 까지 복사하나?**

체인 컨테이너는 백엔드·프론트엔드 코드를 전혀 쓰지 않습니다. 그런데 pnpm은
`--filter` 로 대상을 좁혀도 **워크스페이스 전체를 lock 파일과 대조**합니다.
`pnpm-workspace.yaml` 이 `be`, `fe`, `contracts` 를 워크스페이스 멤버로 선언했으니,
그중 하나라도 `package.json` 이 없으면 "lock 파일과 실제 구성이 다르다"며 실패합니다.

즉 이 두 줄은 **검증을 통과시키기 위한 것**이고, 실제로 설치되는 패키지는 여전히
contracts 것뿐입니다.

> `packages/test-vectors` 는 복사하지 않습니다. `package.json` 이 없어(README만 있음)
> pnpm이 워크스페이스 프로젝트로 인식하지 않기 때문입니다.

**설치 명령의 두 옵션:**

| 옵션 | 의미 |
|---|---|
| `--frozen-lockfile` | lock 파일과 어긋나면 **조용히 새로 해석하지 말고 빌드를 실패시켜라.** §4-1에서 말한 버전 고정이 여기서 실제로 강제된다 |
| `--filter contracts...` | contracts 패키지와 그 의존성만 설치. `be`/`fe` 의 무거운 의존성은 받지 않는다. 끝의 `...` 이 "의존하는 것들까지"라는 뜻 |

#### (c) 소스 복사와 사전 컴파일

```dockerfile
COPY contracts/ contracts/
WORKDIR /repo/contracts
RUN pnpm exec hardhat compile
```

**왜 빌드 시점에 미리 컴파일하나?**

`hardhat node` 는 기동 직전에 컨트랙트를 한 번 컴파일합니다. 그런데 컴파일러(solc)는
Hardhat에 포함돼 있지 않고 **그때 인터넷에서 내려받습니다.** 그대로 두면:

- 컨테이너를 띄울 때마다 기동이 느려집니다
- 인터넷이 없으면 아예 뜨지 않습니다

빌드 시점에 한 번 받아 이미지에 구워 두면, 기동은 빠르고 오프라인에서도 뜹니다.
실제 빌드 로그에서 `Downloading compiler 0.8.28` → `Compiled 2 Solidity files successfully`
가 이 단계입니다.

#### (d) 헬스체크 — 티켓의 완료 기준을 코드로 옮긴 부분

```dockerfile
EXPOSE 8545

HEALTHCHECK --interval=10s --timeout=5s --start-period=40s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8545',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]})}).then(r=>r.json()).then(j=>process.exit(j.result==='0x7a69'?0:1)).catch(()=>process.exit(1))"]
```

`HEALTHCHECK` 는 Docker가 **주기적으로 실행해 컨테이너가 정상인지 판정**하는 명령입니다.
종료 코드가 `0` 이면 정상(`healthy`), `1` 이면 비정상(`unhealthy`)으로 봅니다.

여기 적힌 것은 **티켓의 완료 기준 그 자체**입니다. `eth_chainId` 를 쏴서 `0x7a69` 가
오는지 확인합니다. 풀어서 읽으면:

```js
fetch('http://127.0.0.1:8545', {                    // 컨테이너 안에서 자기 RPC로
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc:'2.0', id:1, method:'eth_chainId', params:[] })
})
  .then(r => r.json())
  .then(j => process.exit(j.result === '0x7a69' ? 0 : 1))   // 31337이면 0(정상)
  .catch(() => process.exit(1));                            // 응답이 없어도 비정상
```

- **왜 `curl` 이나 `wget` 을 안 쓰나**: Node 22에는 `fetch` 가 기본 내장돼 있어
  추가 패키지를 깔 필요가 없습니다. alpine은 최소 이미지라 `curl` 이 없습니다.
- **왜 `--start-period=40s` 인가**: 컨테이너가 막 뜬 직후에는 아직 노드가 준비되지 않았을
  수 있습니다. 이 기간 동안의 실패는 `unhealthy` 로 세지 않습니다.

이 덕분에 팀원은 RPC를 직접 쏴 보지 않고 `docker compose ps` 의 `healthy` 표시만
보면 됩니다.

#### (e) 실행 명령

```dockerfile
CMD ["node_modules/.bin/hardhat", "node", "--hostname", "0.0.0.0", "--port", "8545"]
```

`CMD` 는 컨테이너가 뜰 때 실행할 명령입니다. `--hostname 0.0.0.0` 이 §4-2에서 설명한 핵심입니다.

**왜 `pnpm chain:node` 같은 스크립트를 부르지 않고 hardhat 바이너리를 직접 부르나?**

`docker stop` 은 컨테이너 안 프로세스에게 **SIGTERM**("정리하고 끝내라")이라는 신호를 보냅니다.
프로세스가 여러 겹으로 겹쳐 있으면(`pnpm` → `hardhat`) 이 신호가 안쪽까지 전달되어야 하는데,
pnpm의 신호 전달은 보장되지 않습니다. 전달이 끊기면 Docker는 10초를 기다렸다가
강제 종료(SIGKILL)합니다. **종료할 때마다 10초씩 걸립니다.**

중간 껍데기를 없애고 hardhat을 직접 띄우면 신호가 곧장 갑니다. 실측에서 종료가
**0.6초**에 끝났습니다(§6-4).

> `["명령", "인자"]` 형태(exec 형식)로 쓴 것도 같은 이유입니다.
> `CMD hardhat node ...` 처럼 문자열로 쓰면 셸(`/bin/sh`)이 한 겹 끼어들어 신호가 막힙니다.

### 5-2. `infra/docker-compose.yml` — chain 서비스

```yaml
chain:
  # hardhat 로컬 노드 (chainId 31337)
  #
  # 컨텍스트가 contracts/ 가 아니라 저장소 루트인 이유:
  # pnpm 락파일이 루트에만 있어서, contracts/ 안에서는 의존성 버전을 고정할 수 없다.
  build:
    context: ..                        # infra/ 기준 상대 경로 → 저장소 루트
    dockerfile: contracts/Dockerfile
  ports: [ "8545:8545" ]
  profiles: [ "chain" ]                # 기본 `up -d` 에는 뜨지 않는다
  init: true
```

| 항목 | 설명 |
|---|---|
| `build.context: ..` | §4-1. `infra/` 기준 한 칸 위 = 저장소 루트 |
| `build.dockerfile` | 설계도 위치. 컨텍스트 기준 상대 경로라 `contracts/Dockerfile` |
| `ports: "8545:8545"` | `호스트포트:컨테이너포트`. 내 PC의 8545로 들어온 요청을 컨테이너 8545로 넘긴다 |
| `profiles: [ "chain" ]` | **이 서비스는 기본 `up -d` 에 포함되지 않는다.** `--profile chain` 을 붙여야 뜬다 |
| `init: true` | 아래 설명 |

**`profiles` 를 유지한 이유**: 백엔드·프론트엔드만 하는 팀원은 체인이 필요 없습니다.
기본 `up -d` 에 체인이 끼면 그 사람들도 1~2분짜리 이미지 빌드를 강제로 하게 됩니다.
이 격리는 실제로 유지되는지 확인했습니다(§6-5).

**`init: true` 를 넣은 이유**: 리눅스에서 **PID 1**(첫 번째 프로세스)은 특별 취급을 받습니다.
일반 프로세스와 달리 **신호의 기본 동작이 적용되지 않습니다.** 즉 Node가 PID 1이면
SIGTERM에 대한 기본 처리("종료")가 없어 그냥 무시됩니다. `init: true` 는 `tini` 라는
아주 작은 프로그램을 PID 1 자리에 넣고 hardhat을 그 자식으로 돌려서, 신호가 제대로
전달되게 합니다. §5-1(e)의 exec 형식 `CMD` 와 짝을 이루는 조치입니다.

### 5-3. 루트 `.dockerignore`

`.gitignore` 와 문법이 비슷하지만 대상이 다릅니다. **여기 적힌 경로는 Docker 데몬으로
아예 전송되지 않습니다.**

컨텍스트를 루트로 옮긴 대가를 여기서 치릅니다. 이게 없으면 루트 `node_modules/`(수백 MB)와
`.git/` 이 통째로 올라가 빌드가 크게 느려집니다. 실측 전송량은 **420KB** 입니다.

`.env` 를 제외하는 건 **보안** 목적입니다. 이미지 층에 한 번 들어간 파일은 나중에 지워도
이전 층에 남아 있어서, DB 비밀번호 같은 게 이미지에 영구히 박힙니다.

**주의해서 넣지 않은 것**: `be/` 와 `fe/` 를 통째로 제외하면 안 됩니다.
§5-1(b)에서 설명했듯 두 폴더의 `package.json` 이 lock 파일 검증에 필요합니다.

#### ★ `.gitignore` 와 결정적으로 다른 점 — 패턴의 매칭 범위

이게 이 파일에서 가장 실수하기 쉬운 부분입니다.

**`.dockerignore` 의 패턴은 컨텍스트 루트를 기준으로만 매칭됩니다.**
`.gitignore` 는 슬래시 없는 패턴을 "어느 깊이에서든" 적용하지만, `.dockerignore` 는 그러지
않습니다. 하위 폴더까지 걸려면 **`**/` 를 명시해야** 합니다.

작업 중 실제로 시험해 확인했습니다. 알파인 이미지에 컨텍스트를 통째로 복사한 뒤
무엇이 실제로 들어왔는지 `find` 로 찍어 보는 방식입니다.

| 패턴 | 루트의 `.env` | `contracts/.env` |
|---|---|---|
| `.env` | 제외됨 | **제외 안 됨** ← 함정 |
| `**/.env` | 제외됨 | 제외됨 |

Dockerfile 이 `COPY contracts/ contracts/` 를 하므로, `contracts/.env` 가 생기는 날
**그대로 이미지에 구워집니다.** `coverage/`, `*.log`, `*.tsbuildinfo` 도 같은 함정입니다.

그래서 하위 폴더에도 적용돼야 하는 항목은 전부 `**/` 형태로 적었습니다.

```
# ---- 환경변수 (이미지에 굽지 않는다) ----
**/.env
**/.env.*
!**/.env.example

# ---- 로그·캐시·커버리지 ----
**/*.log
**/logs/
**/coverage/
**/coverage.json
```

반대로 **경로가 확정된 항목은 `**/` 없이** 그대로 둡니다. 범위를 넓힐 이유가 없습니다.

```
contracts/artifacts/
contracts/cache/
contracts/typechain-types/
docs/
.git/
```

검증 결과 (같은 방식으로 재확인):

```
제외됨 : contracts/.env  contracts/.env.local  contracts/coverage/a.txt
         contracts/coverage.json  contracts/logs/x.log  contracts/app.log
         contracts/x.tsbuildinfo  be/.env
유지됨 : contracts/.env.example   ← 부정 패턴(!)이 하위 폴더에서도 동작
         be/package.json          ← lock 파일 검증에 필수. 반드시 살아야 한다
```

파일 맨 위에 이 규칙을 주석으로 남겨, 나중에 항목을 추가하는 사람이 같은 함정에
빠지지 않게 했습니다.

### 5-4. 문서 수정

| 파일 | 내용 |
|---|---|
| `docs/SETUP.md` | "3-1. 로컬 체인 기동 (선택)" 단락 추가 — 티켓 체크리스트 항목. `--profile chain` 이 필요한 이유, `eth_chainId` 확인법, `pnpm chain:node` 와 8545 포트가 충돌한다는 경고 |
| `contracts/README.md` | 기존의 "⚠️ 아직 미완, 티켓 32에서 다룸" 경고를 실제 사용법으로 교체 |

---

## 6. 검증 기록

Docker 엔진 29.7.2 에서 실제로 실행한 결과입니다.

### 6-1. 이미지 빌드

```
docker compose -f infra/docker-compose.yml --profile chain build chain
```

```
#6 [internal] load build context
#6 transferring context: 419.55kB 0.1s done          ← .dockerignore 가 동작했다

#14 [ 8/11] RUN pnpm install --frozen-lockfile --filter contracts...
#14 2.144 Lockfile is up to date, resolution step is skipped    ← 버전 고정 성공
#14 29.26 Done in 27.5s using pnpm v10.34.5

#17 [11/11] RUN pnpm exec hardhat compile
#17 1.294 Downloading compiler 0.8.28
#17 7.792 Compiled 2 Solidity files successfully (evm target: paris).

 Image infra-chain Built
```

`Lockfile is up to date` 가 §4-1의 목표가 달성됐다는 증거입니다.
`--frozen-lockfile` 이 통과했으니 컨테이너의 hardhat 버전은 호스트와 정확히 같습니다.

### 6-2. 기동 및 완료 기준 확인 ★

```
docker compose -f infra/docker-compose.yml --profile chain up -d
```

```
NAME            IMAGE         SERVICE   STATUS                    PORTS
infra-chain-1   infra-chain   chain     Up 12 seconds (healthy)   0.0.0.0:8545->8545/tcp
```

호스트에서 직접 RPC를 쏜 결과:

```
eth_chainId       -> 0x7a69  (= 31337)      ← ★ 티켓 완료 기준 충족
eth_blockNumber   -> 0x0
eth_accounts      -> 20개, 첫 계정 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266
```

`0xf39f...` 는 Hardhat이 항상 만드는 첫 번째 테스트 계정입니다. 계정 20개가 정상
생성됐고, `pnpm chain:node` 로 띄웠을 때와 동일합니다.

### 6-3. 기존 배포 스크립트 호환

컨테이너 체인에 **아무 수정 없이** 기존 스크립트가 붙는지 확인했습니다.

```
pnpm chain:deploy:demo
```

```
[deploy-demo] network=localhost chainId=31337
[deploy-demo] DemoEmitter 배포 완료
[deploy-demo]   address         = 0x5FbDB2315678afecb367f032d93F642f64180aa3
[deploy-demo]   deploymentBlock = 1
```

주소·배포 블록이 저장소에 커밋돼 있는 `contracts/deployments/31337.json` 과 **동일**합니다.
검증 때문에 바뀐 `deployedAt` 타임스탬프는 되돌려 놓았습니다(커밋에 포함되지 않습니다).

### 6-4. 종료 신호 처리 (`init: true` 효과)

```
docker stop 소요: 0.6s
exit code: 143
```

`143` = `128 + 15`, 즉 **SIGTERM(15)으로 정상 종료**됐다는 뜻입니다.
신호 전달이 끊겼다면 10초를 기다렸다가 SIGKILL로 죽어 `137`(128+9)이 나왔을 겁니다.

### 6-5. profile 격리 유지

DB만 필요한 팀원에게 영향이 없는지 확인했습니다.

```
docker compose config --services                   → db, db-test          (chain 없음)
docker compose --profile chain config --services   → chain, db, db-test
```

기본 `up -d` 에는 여전히 체인이 뜨지 않습니다.

### 6-6. 해석된 최종 설정

```yaml
chain:
  profiles: [ chain ]
  build:
    context: C:\Users\SSAFY\Desktop\project\S15P21A503     ← 저장소 루트로 해석됨
    dockerfile: contracts/Dockerfile
  init: true
  ports:
    - { target: 8545, published: "8545", protocol: tcp }
```

---

## 7. 티켓 체크리스트 대조

| 티켓 항목 | 상태 | 위치 |
|---|---|---|
| `contracts/Dockerfile` (node:22-alpine 베이스) | 완료 | `contracts/Dockerfile` (§5-1) |
| `hardhat node --hostname 0.0.0.0` 으로 기동 | 완료 | Dockerfile `CMD` (§5-1(e)) |
| `docs/SETUP.md` 에 체인 기동 절차 한 단락 추가 | 완료 | `docs/SETUP.md` §3-1 |
| **완료 기준**: `eth_chainId` 가 `0x7a69` 반환 | **충족** | §6-2 |

---

## 8. 남은 일 · 후속 티켓 후보

이 티켓 범위 밖이라 하지 않은 것들입니다.

| 항목 | 왜 안 했나 |
|---|---|
| 컨테이너 기동 시 DemoEmitter 자동 배포 | §4-3. 배포 산출물이 컨테이너 안에만 남아 호스트 파일과 어긋난다. 인덱서 개발이 본격화되면 별도로 판단할 문제다 |
| 체인 상태 영속화(볼륨) | 지금은 컨테이너를 내리면 체인이 초기화된다. 로컬 개발용으로는 오히려 매번 깨끗한 상태가 낫다 |
| CI에서 chain 컨테이너 사용 | `.gitlab-ci.yml` 은 이번 티켓에서 건드리지 않았다. 컨트랙트 테스트는 인메모리 체인에서 돌아 노드가 필요 없다 |
| `be` 서비스의 `depends_on: chain` | 백엔드는 기본값이 `CHAIN_ADAPTER=mock` 이라 체인 없이도 뜬다. RPC 어댑터가 기본이 되면 그때 연결한다. `healthcheck` 는 이미 넣어 뒀으므로 `condition: service_healthy` 를 바로 쓸 수 있다 |

---

## 9. 용어 정리

처음 보는 사람을 위한 최소한의 용어입니다.

| 용어 | 뜻 |
|---|---|
| **Hardhat** | 이더리움 스마트 컨트랙트 개발 도구. 컴파일·테스트·로컬 체인 실행을 담당 |
| **로컬 노드** | 내 PC에서 도는 가짜 블록체인. 진짜 돈이 들지 않는다 |
| **chainId 31337 / `0x7a69`** | Hardhat 로컬 체인의 관례적 식별 번호. 같은 값을 10진수와 16진수로 쓴 것뿐이다 |
| **RPC / JSON-RPC** | 블록체인에 질문을 던지는 방식. HTTP POST로 JSON을 보내면 JSON으로 답이 온다 |
| **`eth_chainId`** | "너 몇 번 체인이야?"를 묻는 가장 기본적인 RPC 호출 |
| **Dockerfile** | 컨테이너 이미지를 만드는 설계도 |
| **빌드 컨텍스트** | 이미지를 만들 때 Docker가 볼 수 있는 폴더 범위 |
| **이미지 / 컨테이너** | 이미지는 붕어빵 틀, 컨테이너는 찍어낸 붕어빵 |
| **compose profile** | 서비스 묶음에 이름표를 달아, 필요할 때만 띄우게 하는 기능 |
| **pnpm 워크스페이스** | 여러 패키지(`be`/`fe`/`contracts`)를 한 저장소에서 함께 관리하는 구조 |
| **lock 파일** | 모든 의존성의 정확한 버전을 못 박아 둔 파일. 누가 언제 설치해도 같은 결과를 보장 |
| **SIGTERM** | "정리하고 종료하라"는 리눅스 신호. `docker stop` 이 보낸다 |
| **PID 1** | 컨테이너 안 첫 번째 프로세스. 신호의 기본 동작이 적용되지 않는 특별 취급을 받는다 |
