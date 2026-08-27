# [S15P21A503-30] 컨트랙트 프로젝트 초기 세팅 — 결과 보고서

> 이 문서는 **블록체인·Hardhat을 처음 보는 사람**을 대상으로 씁니다.
> 먼저 "무엇이 생겼는지(구조)"를 보고, 그 다음 "각 파일이 무슨 코드인지"를 봅니다.

- **티켓**: [S15P21A503-30](https://ssafy.atlassian.net/browse/S15P21A503-30)
- **브랜치**: `chore/S15P21A503-30-hardhat-setup`
- **완료 기준**: 저장소 루트에서 `pnpm chain:node` → 로컬 노드가 8545 포트에 기동 → **충족 (§5 검증 결과)**

---

# 0. 사전 지식 — 5분이면 됩니다

코드를 보기 전에 용어 4개만 알면 나머지가 전부 읽힙니다.

### 스마트 컨트랙트 (Smart Contract)

**블록체인 위에서 도는 프로그램**입니다. `Solidity`라는 언어(`.sol` 파일)로 짭니다.
일반 서버 코드와 다른 점은, 한 번 올리면 **아무도 마음대로 못 고치고**, 실행하려면
**수수료(gas)** 를 낸다는 것입니다.

### 블록체인 노드 (Node)

컨트랙트를 올리고 실행해 주는 **서버**입니다. 우리 프로젝트로 치면 DB 같은 존재입니다.
진짜 이더리움 노드에 올리면 진짜 돈이 들기 때문에, 개발 중에는
**내 PC에 가짜 블록체인을 띄워 놓고** 씁니다. 그게 이 티켓에서 만든 `pnpm chain:node`입니다.

### Hardhat

컨트랙트 개발 도구 모음입니다. 우리 프로젝트의 다른 도구에 빗대면 이렇습니다.

| Hardhat이 하는 일 | 우리 프로젝트의 비슷한 것 |
|---|---|
| `.sol` 컴파일 | `tsc` (TypeScript 컴파일) |
| 로컬 노드 띄우기 | `docker compose up` (로컬 DB) |
| 컨트랙트 테스트 | `jest` (be 테스트) |
| 컨트랙트 타입 생성 | `prisma generate` (DB 타입 생성) |

### chainId

**"이 체인이 어느 네트워크인가"를 나타내는 번호표**입니다.
이더리움 메인넷 = 1, 세폴리아 테스트넷 = 11155111, 그리고 **로컬 개발용 = 31337** 이 관례입니다.

지갑(MetaMask)이나 프론트가 체인에 붙을 때 이 번호가 맞는지 확인합니다.
**번호가 다르면 연결을 거부**하기 때문에, 이 티켓이 "31337을 반드시 명시하라"고 요구한 것입니다.

---

# 1. 구조 — 무엇이 생겼는가

## 1-1. 저장소 전체에서 보면

이번 작업으로 **`contracts/` 라는 네 번째 워크스페이스 패키지**가 추가됐습니다.

```
S15P21A503/
├── be/            NestJS 백엔드      (기존)
├── fe/            React 프론트엔드    (기존)
├── ai/                              (기존)
├── infra/         docker-compose     (기존)
├── contracts/     ★ 스마트 컨트랙트  (이번에 추가)
├── package.json          ← chain:node 스크립트 한 줄 추가
└── pnpm-workspace.yaml   ← "contracts" 한 줄 추가
```

## 1-2. `contracts/` 안쪽

```
contracts/                      ← ① pnpm 워크스페이스 패키지
├── package.json                의존성 · 스크립트
├── hardhat.config.ts           ★ 이 티켓의 핵심 파일
├── tsconfig.json               TypeScript 설정
├── .nvmrc                      "22"  → Node 버전 고정
├── .npmrc                      engine-strict=true
├── README.md                   사용법
│
├── contracts/                  ← ② .sol 소스 폴더  [커밋됨]
│   └── Ping.sol                    툴체인 검증용 최소 컨트랙트
│
├── test/                       ← 테스트          [커밋됨]
│   └── Ping.ts
│
├── artifacts/                  ← 컴파일 산출물(ABI·bytecode)  [git 무시]
├── cache/                      ← 컴파일 캐시                  [git 무시]
└── typechain-types/            ← 자동 생성 TS 타입            [git 무시]
```

### ⚠️ 헷갈리기 쉬운 지점: `contracts/contracts/`

`contracts` 가 두 번 나옵니다. **오타가 아니라 서로 다른 두 개**입니다.

| | 정체 |
|---|---|
| 바깥 `contracts/` (①) | **pnpm 워크스페이스 패키지 폴더.** `be/`, `fe/` 와 같은 급 |
| 안쪽 `contracts/` (②) | **`.sol` 파일을 두는 소스 폴더.** Hardhat의 기본 경로 |

`be/src/` 에서 `src`가 소스 폴더인 것과 똑같습니다. Hardhat은 그 폴더 이름이
기본적으로 `contracts`일 뿐입니다.

### 커밋되는 것 / 안 되는 것

`artifacts/`, `cache/`, `typechain-types/` 는 **컴파일하면 다시 생기는 파일**이라
git에 넣지 않습니다. `be/dist`, `be/generated` 를 안 넣는 것과 같은 이유입니다.

> 이 세 줄은 **루트 `.gitignore`에 이미 팀이 등록해 둔 상태**였습니다(53~55행).
> 이번 작업에서 `.gitignore`를 건드릴 필요가 없었던 이유이자,
> **Hardhat 2를 선택한 근거**이기도 합니다 (§4 참고).

## 1-3. 명령어 흐름

```
  pnpm chain:node          (루트)
        │
        │  pnpm --filter contracts chain:node
        ▼
  hardhat node --hostname 127.0.0.1 --port 8545
        │
        ▼
  ┌──────────────────────────────────┐
  │  로컬 블록체인                     │
  │  http://127.0.0.1:8545            │
  │  chainId 31337                    │
  │  10000 ETH 짜리 테스트 계정 20개   │
  └──────────────────────────────────┘
        ▲                    ▲
        │                    │
   배포 스크립트          BE(NestJS) / FE
   (다음 티켓)            (다음 티켓)
```

---

# 2. 코드 — 각 파일이 무슨 일을 하는가

## 2-1. `contracts/hardhat.config.ts` ★ 가장 중요

완료 기준과 직결되는 파일입니다. 한 덩어리씩 봅니다.

```ts
import type { HardhatUserConfig } from 'hardhat/config';

// hardhat-toolbox 하나로 ethers v6 · chai matchers · TypeChain · network-helpers ·
// verify · gas-reporter · solidity-coverage · ignition 이 한 번에 등록된다.
import '@nomicfoundation/hardhat-toolbox';
```

두 번째 `import`에 **변수 대입이 없는 게 포인트**입니다.
Hardhat 플러그인은 "불러오는 행위 자체"로 자신을 등록합니다.
이 한 줄 덕분에 아래에서 `ethers.deployContract(...)` 같은 걸 쓸 수 있게 됩니다.

```ts
/** 로컬 체인 고정값. 여러 곳에서 참조하므로 상수로 뽑아 둔다. */
const LOCAL_CHAIN_ID = 31337;
const LOCAL_RPC_URL = 'http://127.0.0.1:8545';
```

31337이 아래 두 군데(`hardhat`, `localhost`)에 쓰입니다.
숫자를 두 번 적으면 한쪽만 고치는 사고가 나므로 상수로 뺐습니다.

```ts
  solidity: {
    version: '0.8.28',
    settings: {
      optimizer: { enabled: true, runs: 200 },
    },
  },
```

- `version` — Solidity 컴파일러 버전을 **딱 하나로 고정**합니다.
  팀원마다 다른 버전으로 컴파일되면 배포 결과물이 달라지므로 고정이 필수입니다.
  (이 버전은 `pnpm --filter contracts compile` 첫 실행 때 자동으로 내려받습니다.)
- `optimizer` — 바이트코드를 줄여 **실행 수수료(gas)를 아끼는** 옵션입니다.
  `runs: 200`은 "배포는 가끔, 호출은 자주"를 가정한 표준값입니다.

```ts
  networks: {
    // `hardhat test` 가 매번 새로 띄우는 인메모리 체인.
    // chainId 는 기본값(31337)에 기대지 않고 명시한다 — 티켓 요구사항.
    hardhat: {
      chainId: LOCAL_CHAIN_ID,
    },

    // `pnpm chain:node` 로 띄워 둔 노드에 붙을 때 쓰는 설정.
    localhost: {
      url: LOCAL_RPC_URL,
      chainId: LOCAL_CHAIN_ID,
    },
  },
```

**여기가 이 티켓의 핵심입니다.** 이름이 비슷한 두 네트워크의 차이를 꼭 구분하세요.

| | `hardhat` | `localhost` |
|---|---|---|
| 정체 | 메모리 안에서 즉석으로 생겼다 사라지는 체인 | **이미 떠 있는** 노드에 붙는 접속 정보 |
| 언제 | `hardhat test` 실행할 때 자동 | `--network localhost` 를 붙였을 때 |
| 수명 | 명령 끝나면 소멸 | `pnpm chain:node` 터미널을 닫을 때까지 |
| `url` | 없음 (프로세스 내부) | 있음 (`http://127.0.0.1:8545`) |

`hardhat`의 chainId 기본값도 마침 31337이지만, 티켓이 **"기본값에 기대지 않는다"**
고 못박았기 때문에 명시했습니다. 기본값은 라이브러리 버전이 오르면 조용히 바뀔 수
있고, 그러면 지갑·프론트 연결이 원인 모르게 깨집니다.

```ts
  paths: {
    sources: './contracts',
    tests: './test',
    cache: './cache',
    artifacts: './artifacts',
  },
```

**전부 Hardhat 기본값과 똑같은 값**입니다. 그래도 적은 이유는,
§1-2에서 본 `contracts/contracts/` 중첩 구조가 **실수가 아니라 의도된 것**임을
이 파일만 보고도 알 수 있게 하기 위해서입니다.

```ts
  typechain: {
    outDir: 'typechain-types',
    target: 'ethers-v6',
  },
```

TypeChain은 `.sol`을 컴파일할 때 **거기에 맞는 TypeScript 타입을 자동 생성**합니다.
`prisma generate`가 스키마에서 타입을 뽑아 주는 것과 정확히 같은 역할입니다.

덕분에 테스트에서 `ping.count()`를 쓸 때 자동완성이 되고, 오타는 컴파일 단계에서 잡힙니다.
`outDir`은 루트 `.gitignore`에 등록된 `contracts/typechain-types/` 와 맞춘 값입니다.

## 2-2. `contracts/package.json`

```json
  "scripts": {
    "chain:node": "hardhat node --hostname 127.0.0.1 --port 8545",
    "compile": "hardhat compile",
    "test": "hardhat test",
    "clean": "hardhat clean",
    "typecheck": "hardhat compile && tsc --noEmit"
  },
```

- `chain:node` — **호스트와 포트도 기본값에 기대지 않고 명시**했습니다.
  `127.0.0.1`은 내 PC에서만 접속 가능하다는 뜻입니다. (`0.0.0.0`으로 하면 같은 와이파이의
  다른 사람도 내 체인에 붙을 수 있어, 개발용으로는 위험합니다.)
- `typecheck` — **`hardhat compile &&`이 앞에 붙은 게 의도적**입니다.
  `tsconfig.json`이 `typechain-types/`를 포함하는데, 이 폴더는 컴파일해야 생깁니다.
  갓 클론한 상태에서 `tsc`만 돌리면 "타입을 못 찾겠다"고 실패하므로,
  컴파일을 먼저 강제해서 루트 `pnpm typecheck`가 항상 통과하게 만들었습니다.

```json
  "engines": { "node": ">=22 <23", "pnpm": ">=9" },
```

`be`·`fe`와 똑같이 맞췄습니다. `.npmrc`의 `engine-strict=true`와 짝을 이뤄,
**Node 22가 아니면 설치 자체가 막힙니다.** 버전 차이로 생기는 "제 PC에선 되는데요"를
사전에 차단하는 장치입니다.

### devDependencies가 왜 이렇게 긴가

```json
    "@nomicfoundation/hardhat-toolbox": "^6.1.2",
    "@nomicfoundation/hardhat-chai-matchers": "^2.1.0",
    "@nomicfoundation/hardhat-ethers": "^3.1.3",
    "ethers": "^6.14.0",
    "chai": "^4.2.0",
    ... (총 19개)
```

`hardhat-toolbox` 하나만 적으면 될 것 같지만 그렇지 않습니다.
toolbox는 자기가 묶는 도구들을 **`peerDependencies`(= "이건 네가 직접 깔아")** 로만
선언합니다. pnpm은 `node_modules` 구조가 엄격해서, 명시하지 않으면
플러그인을 못 찾는 사고가 납니다.

그래서 **toolbox의 peer 목록 전체를 그대로 옮겨 적었습니다.** 자동 설치에 기대지 않는,
`chainId`를 명시한 것과 같은 원칙입니다.

## 2-3. `contracts/tsconfig.json`

```json
  "include": ["hardhat.config.ts", "test", "scripts", "typechain-types"],
  "exclude": ["node_modules", "artifacts", "cache"]
```

`typechain-types`가 `include`에 있어야 테스트에서 컨트랙트 타입이 잡힙니다.
`scripts`는 아직 없는 폴더지만, 다음 티켓에서 배포 스크립트가 들어올 자리라 미리 넣었습니다.
(TypeScript는 없는 경로를 조용히 넘어가므로 문제되지 않습니다.)

### 루트 `tsconfig.json`은 일부러 건드리지 않았습니다

루트 `tsconfig.json`은 `be`·`fe`를 `references`로 묶고 있습니다.
여기에 `contracts`도 넣는 게 언뜻 일관돼 보이지만 **넣지 않았습니다.**

`contracts/tsconfig.json`이 **컴파일해야 생기는** `typechain-types/`에 의존하기 때문입니다.
루트 references에 넣으면 **갓 클론한 팀원의 IDE에 빨간 줄이 뜨고 루트 `tsc -b`가 깨집니다.**

대신 §2-2의 `"typecheck": "hardhat compile && tsc --noEmit"` 로 해결했습니다.
루트 `pnpm typecheck`(= `pnpm -r typecheck`)는 각 패키지의 `typecheck` 스크립트를
부르는 방식이라, references 없이도 `contracts`가 정상 포함됩니다. (§5에서 확인)

## 2-4. `contracts/contracts/Ping.sol`

```solidity
// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

contract Ping {
    uint256 public count;

    event Pinged(address indexed from, uint256 count);

    function ping() external returns (uint256) {
        count += 1;
        emit Pinged(msg.sender, count);
        return count;
    }
}
```

> **이 컨트랙트는 비즈니스 로직이 아닙니다.** 툴체인이 실제로 도는지 증명하는
> 스모크 테스트용입니다. 실제 컨트랙트 작업이 시작되면 `test/Ping.ts`와 함께 지워도 됩니다.

Solidity를 처음 본다면 이것만 알면 됩니다.

| 코드 | 의미 |
|---|---|
| `// SPDX-License-Identifier` | 라이선스 표기. 없으면 컴파일러가 경고합니다 |
| `pragma solidity 0.8.28;` | 이 파일이 쓸 컴파일러 버전. config의 버전과 일치시킵니다 |
| `contract Ping { }` | 클래스와 비슷한 단위 |
| `uint256 public count;` | **블록체인에 영구 저장되는** 값. `public`이라 `count()` 조회 함수가 자동 생성됩니다 |
| `event Pinged(...)` | 바깥(프론트·백엔드)에서 구독할 수 있는 **로그**. 컨트랙트 내부에서는 못 읽습니다 |
| `indexed` | 그 필드로 이벤트를 **검색 가능**하게 함 (DB 인덱스와 같은 개념) |
| `external` | 바깥에서만 호출 가능한 함수 |
| `msg.sender` | **이 함수를 호출한 주소.** 별도 인자 없이 어디서나 쓸 수 있습니다 |

## 2-5. `contracts/test/Ping.ts`

```ts
import { expect } from 'chai';
import { ethers, network } from 'hardhat';

describe('Ping (툴체인 스모크 테스트)', () => {
  it('로컬 체인의 chainId 가 31337 이다', async () => {
    // hardhat.config.ts 에 적어 둔 값
    expect(network.config.chainId).to.equal(31337);

    // 실제로 붙은 체인이 응답하는 값 (설정이 먹었는지 확인)
    const { chainId } = await ethers.provider.getNetwork();
    expect(chainId).to.equal(31337n);
  });
```

**첫 번째 테스트가 곧 티켓 요구사항의 자동 검증입니다.**
설정 파일에 적은 값(`network.config.chainId`)과 체인이 실제로 응답한 값
(`getNetwork()`)을 **둘 다** 확인합니다. 앞의 것만 보면 "적어는 놨는데 안 먹은" 경우를
놓치기 때문입니다.

`31337n`의 `n`은 **BigInt** 표기입니다. 블록체인 숫자는 일반 `number`(약 9천조)를
훌쩍 넘기 때문에 ethers v6는 모든 체인 숫자를 BigInt로 다룹니다.
`31337 === 31337n`은 **false**이므로 타입을 꼭 맞춰야 합니다.

```ts
  it('ping() 은 count 를 1 올리고 Pinged 이벤트를 낸다', async () => {
    const [caller] = await ethers.getSigners();
    const ping = await ethers.deployContract('Ping');

    await expect(ping.ping()).to.emit(ping, 'Pinged').withArgs(caller.address, 1n);

    expect(await ping.count()).to.equal(1n);
  });
```

- `ethers.getSigners()` — 로컬 체인이 미리 만들어 둔 **테스트 계정 20개**를 가져옵니다.
  `[0]`번이 기본 호출자이므로, 컨트랙트 안의 `msg.sender`가 이 주소가 됩니다.
- `ethers.deployContract('Ping')` — 컴파일된 `Ping`을 체인에 **배포**합니다.
  각 `it` 블록이 배포부터 새로 하는 이유는, 테스트끼리 `count` 값이 섞이면 안 되기 때문입니다.
- `.to.emit(...).withArgs(...)` — `hardhat-chai-matchers`가 추가해 주는 단언입니다.
  **이벤트가 나왔는지 + 인자가 맞는지**를 한 번에 봅니다.
  (§2-1의 `import '@nomicfoundation/hardhat-toolbox'` 덕분에 쓸 수 있습니다.)

## 2-6. 기존 파일 변경 — 딱 2줄

`pnpm-workspace.yaml`

```diff
 packages:
   - "be"
   - "fe"
+  - "contracts"
   - "packages/*"
```

루트 `package.json`

```diff
   "fe:build": "pnpm --filter fe build",
+  "chain:node": "pnpm --filter contracts chain:node",
   "infra:up": "docker compose -f infra/docker-compose.yml up -d",
```

기존 루트 스크립트가 전부 `pnpm --filter <패키지> <스크립트>` 형태라 그 패턴을 따랐습니다.
`.gitignore`는 §1-2에서 말했듯 팀이 미리 등록해 둬서 **손댈 필요가 없었습니다.**

---

# 3. 써 보기

```powershell
# 0) Node 22 확인 (다르면 설치가 막힙니다)
node -v          # v22.x

# 1) 설치 — 저장소 루트에서
pnpm i

# 2) 로컬 노드 띄우기 ★ 완료 기준
pnpm chain:node
```

이렇게 나오면 성공입니다.

```
Started HTTP and WebSocket JSON-RPC server at http://127.0.0.1:8545/

Accounts
========
Account #0: 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 (10000 ETH)
Private Key: 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
... (20개)
```

> 출력에 개인키가 그대로 찍히는 건 **정상**입니다. 이 계정들은 전 세계가 아는
> 공개된 고정 키라서, 로컬 개발용으로만 쓰이고 실제 가치가 없습니다.
> 다만 그렇기 때문에 **이 키를 실제 네트워크에 절대 쓰면 안 됩니다.**

**이 터미널은 닫지 말고 그대로 두세요.** 다른 터미널에서:

```powershell
# 컴파일 (+ 타입 생성)
pnpm --filter contracts compile

# 테스트
pnpm --filter contracts test

# 노드가 살아있는지 직접 확인
Invoke-RestMethod -Uri http://127.0.0.1:8545 -Method Post -ContentType application/json `
  -Body '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```

마지막 명령의 `result`가 `0x7a69`(= 31337)이면 정상입니다.

---

# 4. 왜 Hardhat 3이 아니라 Hardhat 2인가

작업 시점 기준 `hardhat`의 최신은 **3.14.0**인데 **2.29.1**을 골랐습니다.
가장 큰 결정이라 근거를 남깁니다.

| # | 근거 |
|---|---|
| ① | **팀이 이미 정해 둔 것을 따랐습니다.** 루트 `.gitignore`에 `contracts/typechain-types/`가 이미 있었습니다. TypeChain 타입 생성은 **Hardhat 2 + toolbox**의 산출물이고, Hardhat 3은 이 폴더를 만들지 않습니다. |
| ② | **티켓 문구가 Hardhat 2 형식입니다.** 티켓은 `networks.hardhat.chainId = 31337`을 요구합니다. Hardhat 3은 같은 자리에 `type: "edr-simulated"`를 필수로 요구하는 다른 스키마입니다. |
| ③ | Hardhat 2는 `hh2` 태그로 계속 릴리스 중입니다(2.29.1). 방치된 버전이 아닙니다. |
| ④ | 참고 자료(공식 문서·튜토리얼·블로그)의 절대다수가 Hardhat 2 기준입니다. 프로젝트 기간을 생각하면 실질적인 요소입니다. |

나중에 Hardhat 3으로 올린다면 `hardhat.config.ts`의 `networks` 블록과
toolbox 계열 의존성을 바꾸면 됩니다. `.sol` 소스와 테스트는 대부분 그대로 갑니다.

---

# 5. 검증 결과

Node **v22.23.2** 환경에서 전부 실제로 실행했습니다.

| # | 항목 | 명령 | 결과 |
|---|---|---|---|
| 1 | 워크스페이스 인식 | `pnpm install` | ✅ `Scope: all 4 workspace projects` (be·fe·contracts·root) |
| 2 | 컴파일 | `pnpm --filter contracts compile` | ✅ `Downloading compiler 0.8.28` → `Compiled 1 Solidity file successfully` |
| 3 | 타입 생성 | (위와 동일) | ✅ `Successfully generated 6 typings!` |
| 4 | 테스트 | `pnpm --filter contracts test` | ✅ **3 passing** (chainId·초기값·이벤트) |
| 5 | 루트 타입체크 | `pnpm typecheck` | ✅ be·fe·contracts 3개 모두 `Done` |
| 6 | **완료 기준** | `pnpm chain:node` (루트) | ✅ `Started HTTP and WebSocket JSON-RPC server at http://127.0.0.1:8545/` |
| 7 | 포트 확인 | `Get-NetTCPConnection -LocalPort 8545` | ✅ `127.0.0.1  8545  Listen` |
| 8 | **chainId 확인** | `eth_chainId` RPC 호출 | ✅ `0x7a69` = **31337** |
| 9 | PR 전 필수 절차 | `pnpm lint` | ✅ 통과 |

6·7·8번이 티켓의 완료 기준입니다. 특히 8번은 "기본값에 기대지 말라"는 요구가
실제로 지켜졌는지를 체인에 직접 물어본 결과입니다.

5·9번은 `docs/git_convention.md`의 PR 규칙("최종 PR 작성 직전에 `pnpm lint`와
`pnpm typecheck`를 각각 한 번 실행한다")에 따라 마지막에 한 번씩 실행했습니다.

> 5번은 `hardhat clean`으로 `artifacts/`·`typechain-types/`를 **지운 상태에서** 돌렸습니다.
> 갓 클론한 팀원과 같은 조건에서도 통과한다는 뜻이고, §2-2에서 설명한
> `"typecheck": "hardhat compile && tsc --noEmit"` 설계가 실제로 동작함을 확인한 것입니다.
>
> 참고로 루트 `pnpm lint`는 현재 `be`만 검사합니다(`pnpm --filter be lint`).
> `contracts`에는 아직 lint 설정이 없으며, 이 티켓 범위가 아니라 추가하지 않았습니다.

---

# 6. 팀에 공유할 사항

### ⚠️ 1. `pnpm-lock.yaml`이 크게 바뀌었습니다 — 단독 MR로 먼저 머지해 주세요

티켓에도 적힌 주의사항입니다. 실제로 **283KB → 389KB** (+106KB)로 늘었습니다.
컨트랙트 툴체인 의존성 351개가 추가된 결과입니다.

**이예준님이 새 브랜치를 열기 전에 이 MR을 단독으로 머지하고 mm으로 공지해야 합니다.**
안 그러면 다른 브랜치들과 락파일 충돌이 크게 납니다.

### ⚠️ 2. `develop` 브랜치가 없습니다 — MR 대상 확인 필요

`docs/git_convention.md`은 `main` ← `develop` ← `feature/*` 구조를 정의하고,
"일반 작업은 `develop`으로 병합한다"고 규정합니다.

그런데 **현재 저장소에는 `develop` 브랜치가 없고**, 기존 작업들은 전부 `master`로
직접 병합돼 있습니다.

```
$ git branch -a
* master
  remotes/origin/master
  remotes/origin/chore/S15P21A503-19-frontend-setup
  remotes/origin/chore/S15P21A503-21-repo-skeleton
```

브랜치 구조를 바꾸는 건 이 티켓 범위가 아니라서, 일단 **`master`에서 분기**해 작업했습니다.
**MR을 어디로 보낼지 팀에서 정해 주세요.**

### 3. `pnpm i` 의 build script 경고는 무시해도 됩니다

```
Ignored build scripts: ... keccak@3.0.4, secp256k1@4.0.5 ...
```

둘 다 컨트랙트 툴체인이 쓰는 암호화 모듈인데, **미리 컴파일된 바이너리가 동봉**되어
있어 네이티브 빌드 없이도 정상 동작합니다(테스트 3개 통과가 그 증거).

참고로 `pnpm-workspace.yaml`의 기존 `allowBuilds:` 항목은 이 pnpm 버전(10.34.5)에서
**경고를 없애지 못합니다.** 이미 등록된 `prisma`·`unrs-resolver`도 똑같이 경고에
계속 나옵니다. 이 티켓 범위가 아니라서 건드리지 않았고, 정리하려면 별도 티켓이 필요합니다.

---

# 7. 이 티켓에서 하지 않은 것 (후속 티켓)

- 실제 비즈니스 컨트랙트 작성 (`Ping.sol`은 스모크 테스트일 뿐)
- 배포 스크립트 / Hardhat Ignition 모듈 (`contracts/scripts/` 자리는 마련해 둠)
- BE(NestJS) ↔ 컨트랙트 연동, ABI 공유 방식
- 테스트넷 배포 및 `hardhat-verify` 설정
- 루트 `chain:compile` / `chain:test` 스크립트 (티켓은 `chain:node`만 요구)
- `contracts` 전용 lint 설정 (루트 `pnpm lint`는 현재 `be`만 검사합니다)
- `develop` 브랜치 신설 등 브랜치 구조 변경 (§6-2 — 팀 논의 사항)
