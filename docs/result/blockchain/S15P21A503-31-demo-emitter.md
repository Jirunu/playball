# [S15P21A503-31] 로컬 검증용 더미 이벤트 컨트랙트 — 결과 문서

> 이 문서는 **블록체인을 처음 보는 사람**도 읽을 수 있게 썼습니다.
> §0에서 배경 개념을 잡고 → §1에서 전체 구조를 보고 → §2부터 코드를 한 줄씩 봅니다.

- **티켓**: [S15P21A503-31](https://ssafy.atlassian.net/browse/S15P21A503-31) — `[BE] 로컬 검증용 더미 이벤트 컨트랙트 구축`
- **브랜치**: `feature/S15P21A503-31-demo-emitter`
- **계획 문서**: [plan/blockchain/S15P21A503-31-demo-emitter.md](../../plan/blockchain/S15P21A503-31-demo-emitter.md)
- **결과**: 컴파일 · 테스트 9개 통과 · 로컬 노드 배포 · `commit()` 로그 조회 확인

---

## §0. 먼저 알아야 할 개념 5개

이 문서에 계속 나오는 말들입니다. 이것만 잡으면 나머지는 술술 읽힙니다.

### 0-1. 컨트랙트(Contract)

블록체인 위에 올라가 있는 **프로그램**입니다. 한 번 올리면 주소(`0x5FbD…`)를 갖고,
누구든 그 주소로 함수를 호출할 수 있습니다. 서버에 배포한 API 같은 것인데,
**한 번 올리면 코드를 못 고친다**는 점이 다릅니다.

### 0-2. 트랜잭션(Transaction)과 블록(Block)

컨트랙트의 함수를 호출하는 **행위 한 건**이 트랜잭션입니다.
트랜잭션들이 여러 개 묶여 **블록** 하나가 되고, 블록이 1번, 2번, 3번… 계속 쌓입니다.
"몇 번 블록에서 일어난 일"이라는 표현이 이래서 나옵니다.

### 0-3. 이벤트(Event)와 로그(Log)

컨트랙트가 **"나 이런 일 했다"고 밖에 남기는 기록**입니다.
`console.log`와 비슷한데, 지워지지 않고 블록에 영구히 남고 **바깥에서 검색할 수 있습니다.**

- 솔리디티 코드에서 선언한 것 → **이벤트(event)**
- 그게 실제로 체인에 남은 결과물 → **로그(log)**

같은 것의 두 이름입니다.

### 0-4. `indexed` 와 topics/data

이벤트의 필드는 두 자리 중 하나에 저장됩니다.

| | 어디에 | 검색 | 비유 |
|---|---|---|---|
| `indexed` 붙임 | `topics` 배열 | **가능** | DB 인덱스 걸린 컬럼 |
| 안 붙임 | `data` (한 덩어리로 인코딩) | 불가 | 인덱스 없는 컬럼 |

이 구분이 이번 작업의 핵심입니다. 인덱서가 "특정 아이템의 로그만 주세요"라고
요청하려면 그 필드에 `indexed`가 붙어 있어야 합니다.

### 0-5. 인덱서(Indexer)

**체인에 쌓인 로그를 읽어 우리 DB에 옮겨 담는 백엔드 모듈**입니다.
프론트가 매번 체인을 뒤지는 건 느리고 비싸므로, 백엔드가 미리 읽어 DB에 정리해 둡니다.

> **이 티켓이 존재하는 이유**: 인덱서를 만들려면 **읽을 로그가 실제로 있어야** 하는데,
> 로컬 체인이 텅 비어 있어 인덱서 개발자가 검증할 대상이 없었습니다.
> 그래서 **로그를 뱉어주는 최소 컨트랙트**를 만들어 올려둔 것이 이번 작업입니다.

---

## §1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일 지도

```text
S15P21A503/
├── contracts/                       ← 컨트랙트 워크스페이스 (티켓 30에서 만듦)
│   ├── contracts/
│   │   ├── Ping.sol                 (기존) 툴체인 스모크 테스트
│   │   └── DemoEmitter.sol          ★ 신규 — 이벤트만 뱉는 더미 컨트랙트
│   ├── scripts/
│   │   └── deploy-demo.ts           ★ 신규 — 배포하고 결과를 파일로 남김
│   ├── test/
│   │   ├── Ping.ts                  (기존)
│   │   └── DemoEmitter.ts           ★ 신규 — 이벤트 "명세"를 지키는 테스트 6개
│   ├── deployments/
│   │   └── 31337.json               ★ 신규(커밋됨) — 주소·ABI·배포블록
│   ├── package.json                 ○ 수정 — deploy:demo 스크립트 추가
│   └── README.md                    ○ 수정 — 사용법 + 이벤트 명세
├── package.json                     ○ 수정 — chain:deploy:demo 패스스루
└── be/.env.example                  ○ 수정 — RPC 전환 안내 주석
```

### 1-2. 세 조각이 어떻게 맞물리나

```text
 ┌─────────────────────┐
 │ DemoEmitter.sol     │  ① 로그를 만드는 쪽 (솔리디티)
 │  event DemoCommitted│
 │  commit()           │
 └─────────┬───────────┘
           │ 컴파일 (hardhat compile)
           ▼
 ┌─────────────────────┐
 │ artifacts/ (git 무시)│  ABI + bytecode 생성  ← 저장소에 안 올라감
 └─────────┬───────────┘
           │ 배포 (deploy-demo.ts)
           ▼
 ┌───────────────────────────────┐          ┌──────────────────┐
 │ 로컬 체인 (127.0.0.1:8545)     │─────────▶│ deployments/     │
 │  0x5FbD…에 컨트랙트가 살아있음  │ 주소·블록  │  31337.json ★커밋 │
 └───────────────┬───────────────┘          └────────┬─────────┘
                 │ commit() 호출 → 로그 발생           │ 주소·ABI·시작블록
                 ▼                                    ▼
        ┌────────────────────────────────────────────────┐
        │ 백엔드 인덱서 (다음 티켓)                        │
        │  eth_getLogs 로 로그를 읽어 DB에 적재            │
        └────────────────────────────────────────────────┘
```

**`deployments/31337.json`이 이 그림의 다리입니다.**
`artifacts/`는 `.gitignore` 대상이라 백엔드가 볼 수 없으니,
백엔드에게 필요한 것(주소·ABI·시작 블록)만 골라 **커밋되는 파일**로 복사해 둔 것입니다.

### 1-3. 실행 흐름 (사람이 치는 명령 기준)

```text
터미널 A                          터미널 B
─────────────────                 ────────────────────────────
pnpm chain:node                   (노드가 뜰 때까지 대기)
  → 8545 포트에 빈 체인            pnpm chain:deploy:demo
  → 계속 켜 둔다                     → 컴파일 → 배포 → 31337.json 기록
                                     → 주소 출력
```

> ⚠️ 노드를 끄면 체인이 통째로 초기화됩니다. 다시 켰다면 **배포도 다시** 해야 합니다.
> (주소는 매번 같게 나오지만, 그 주소에 아무것도 없는 상태가 됩니다.)

---

## §2. 코드 — `DemoEmitter.sol`

전체 파일: [contracts/contracts/DemoEmitter.sol](../../../contracts/contracts/DemoEmitter.sol)

### 2-1. 머리말

```solidity
// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;
```

- `SPDX-License-Identifier`: 라이선스 표기. 없으면 컴파일러가 경고를 냅니다.
  이 프로젝트는 비공개라 `UNLICENSED`.
- `pragma solidity 0.8.28`: **이 버전으로만 컴파일하라**는 뜻입니다.
  `^0.8.28`(0.8.x 아무거나)이 아니라 딱 고정한 이유는,
  컴파일러 버전이 바뀌면 **같은 소스에서 다른 바이트코드**가 나와서
  "내 컴퓨터에선 되는데" 문제가 생기기 때문입니다.
  `hardhat.config.ts`의 `solidity.version`과 같은 값입니다.

### 2-2. 이벤트 선언 — 이 파일에서 제일 중요한 한 줄

```solidity
event DemoCommitted(bytes32 indexed itemId, uint256 amount);
```

| 조각 | 뜻 |
|---|---|
| `event` | 로그를 남기는 선언 |
| `DemoCommitted` | 이벤트 이름 |
| `bytes32 itemId` | 32바이트 고정 길이 식별자 |
| `indexed` | **이 필드로 검색할 수 있게 하라** |
| `uint256 amount` | 부호 없는 256비트 정수. 이더리움의 기본 숫자 타입 |

**왜 `string`이 아니라 `bytes32`인가?**
`string`은 길이가 정해지지 않아 저장·비교 비용이 큽니다.
`bytes32`는 딱 32바이트라 싸고, **`indexed` 필터에 값 그대로 쓸 수 있습니다.**
(`string`에 `indexed`를 붙이면 원본이 아니라 해시가 topics에 들어가 원본을 못 읽습니다.)

**`itemId`에만 `indexed`를 붙인 이유**
인덱서가 "3번 아이템 로그만 주세요"라고 물을 수 있어야 하기 때문입니다.
`amount`는 그렇게 물을 일이 없습니다("금액이 정확히 1000인 로그만"은 쓸모가 없죠).

> 이더리움은 이벤트당 `indexed`를 **최대 3개**까지만 허용합니다. 공짜가 아니라서
> 정말 필터가 필요한 필드에만 붙입니다.

이 선언 하나가 만들어내는 실제 로그의 모양:

```text
topics[0] = 0xfe44014e…  ← keccak256("DemoCommitted(bytes32,uint256)")  "무슨 이벤트냐"
topics[1] = 0x60aab787…  ← itemId 값 그대로                              "어느 아이템이냐"
data      = 0x…00003039  ← amount(12345)를 32바이트로 채운 값             "얼마냐"
```

`0x3039` = 12345. `data`는 그냥 헥사 덩어리라 **ABI로 디코딩해야** 사람이 읽습니다.
그래서 백엔드가 ABI를 필요로 하고, 그래서 `31337.json`에 ABI를 넣어준 것입니다.

### 2-3. `commit()` — 기본 케이스

```solidity
function commit(bytes32 itemId, uint256 amount) external {
    emit DemoCommitted(itemId, amount);
}
```

- `external`: **바깥에서만** 호출 가능. 컨트랙트 내부용이면 `internal`을 씁니다.
  바깥에서 부를 함수는 `external`이 `public`보다 가스가 조금 쌉니다.
- `emit`: 이벤트를 실제로 발생시키는 키워드.
- 함수 본문이 이 한 줄뿐입니다. **일부러** 그렇습니다.
  티켓이 "이벤트 하나만 emit"을 요구했고, 인덱서 검증에는 이 이상이 필요 없습니다.

**왜 `view`가 아닌가?**
상태를 바꾸지 않으니 `view`를 붙이고 싶어지지만, 붙이면 안 됩니다.
`view` 함수는 **트랜잭션 없이 조회만** 되는데,
**트랜잭션이 아니면 블록에 실리지 않고, 블록에 실리지 않으면 로그가 남지 않습니다.**
로그를 남기는 게 목적이므로 반드시 상태 변경 함수여야 합니다.

### 2-4. `commitMany()` — 왜 이걸 추가했나

```solidity
function commitMany(bytes32[] calldata itemIds, uint256[] calldata amounts) external {
    require(itemIds.length == amounts.length, "DemoEmitter: length mismatch");

    for (uint256 i = 0; i < itemIds.length; i++) {
        emit DemoCommitted(itemIds[i], amounts[i]);
    }
}
```

티켓은 "이벤트 하나만"이라고 했습니다. 그 말은 **이벤트 종류가 하나**라는 뜻이지
함수가 하나라는 뜻이 아니라고 읽었고, 이벤트는 여전히 `DemoCommitted` 하나뿐입니다.

**추가한 이유**: 인덱서 버그는 **한 트랜잭션에 로그가 여러 개일 때** 가장 잘 터집니다.

- 로그를 `txHash`로만 구분하면 → 같은 트랜잭션의 로그 3개가 1개로 뭉개짐
- 커서를 블록 단위로만 저장하면 → 재시작 시 같은 로그를 중복 삽입
- `logIndex`를 안 보면 → 순서가 뒤바뀜

`commit()`만 있으면 이런 상황을 **아예 재현할 수가 없습니다.** 그럼 인덱서는
"로컬에선 잘 되던데" 상태로 통과했다가 실제 컨트랙트에서 터집니다.

| 문법 | 뜻 |
|---|---|
| `bytes32[] calldata` | 배열 파라미터. `calldata`는 **읽기 전용 원본 자리**로, `memory`(복사)보다 쌉니다 |
| `require(조건, "메시지")` | 조건이 거짓이면 **전체를 되돌리고**(revert) 메시지를 던짐 |

`require`를 넣은 이유: 두 배열 길이가 다르면 짧은 쪽 기준으로 돌다가
**조용히 일부만 emit**하거나 인덱스 초과로 터집니다. 잘못된 입력은
애매하게 성공하는 것보다 **명확하게 실패**하는 게 낫습니다.

---

## §3. 코드 — `scripts/deploy-demo.ts`

전체 파일: [contracts/scripts/deploy-demo.ts](../../../contracts/scripts/deploy-demo.ts)

이 스크립트가 하는 일은 한 문장입니다.
**"컨트랙트를 체인에 올리고, 백엔드가 필요로 하는 정보를 파일로 남긴다."**

### 3-1. 산출물 타입 정의

```ts
interface DeploymentFile {
  chainId: number;
  network: string;
  deployedAt: string;
  contracts: Record<string, DeployedContract>;
}

interface DeployedContract {
  address: string;
  deploymentBlock: number;   // 인덱서가 과거 로그를 훑을 때 스캔 시작점
  deploymentTxHash: string;
  abi: unknown[];
}
```

**`contracts`로 한 겹 감싼 이유**: 앞으로 컨트랙트가 늘어날 때
같은 파일에 키만 추가하면 됩니다. 최상단에 바로 `address`를 두면
두 번째 컨트랙트가 생기는 순간 구조를 갈아엎어야 하고, 그러면 백엔드 파서도 같이 깨집니다.

**`deploymentBlock`을 넣은 이유**:
인덱서는 "과거 로그를 지금까지 다 읽어와"를 해야 합니다. 시작점을 모르면 **0번 블록부터**
훑는데, 컨트랙트가 존재하지도 않던 구간을 헛도는 셈입니다. 로컬에선 블록이 몇 개 없어
티가 안 나지만, 실제 체인이면 수백만 블록을 낭비합니다.
**인덱서 로직을 처음부터 올바른 모양으로 짜게 하려고** 지금 넣어둡니다.

### 3-2. 기존 파일을 먼저 읽는다

```ts
function readExisting(path: string, chainId: number, networkName: string): DeploymentFile {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as DeploymentFile;
    return { ...parsed, contracts: parsed.contracts ?? {} };
  } catch {
    return { chainId, network: networkName, deployedAt: '', contracts: {} };
  }
}
```

파일이 없거나(첫 배포) JSON이 깨졌으면 **빈 골격**을 돌려줍니다.
`try/catch` 하나로 "파일 없음"과 "파싱 실패"를 함께 처리했습니다 — 대응이 어차피 같기 때문입니다.

이렇게 읽고 시작하는 이유는 §3-1의 확장성과 짝입니다.
매번 새로 쓰면 먼저 배포해 둔 다른 컨트랙트 정보가 날아갑니다.

### 3-3. 배포와 영수증

```ts
const contract = await ethers.deployContract(CONTRACT_NAME);
await contract.waitForDeployment();
const address = await contract.getAddress();

const deployTx = contract.deploymentTransaction();
if (deployTx === null) throw new Error('[deploy-demo] 배포 트랜잭션을 찾을 수 없습니다.');

const receipt = await deployTx.wait();
if (receipt === null) throw new Error('[deploy-demo] 배포 트랜잭션 영수증을 받지 못했습니다.');
```

`await`가 여러 번 나오는 게 어색할 수 있는데, 배포는 **두 단계**이기 때문입니다.

```text
1) 트랜잭션을 체인에 보냄        → 아직 "대기 중". 블록 번호가 없다 (null)
2) 채굴되어 블록에 실림          → 이제 blockNumber 가 확정된다
```

`deploymentTransaction()`은 1번 시점의 정보라 `blockNumber`가 `null`일 수 있습니다.
그래서 `.wait()`로 **영수증(receipt)** 까지 기다려 확정된 값을 씁니다.

`null` 체크가 두 번 있는 건 `strict` 모드 TypeScript 때문입니다.
ethers v6는 이 값들을 `T | null`로 선언해 두었고, 우리 `tsconfig.json`은 `strict: true`라
검사 없이 쓰면 컴파일이 막힙니다. 형식적인 방어가 아니라 **실제로 일어날 수 있는 상황**입니다.

### 3-4. ABI를 복사해 오는 부분

```ts
const { abi } = await artifacts.readArtifact(CONTRACT_NAME);
```

`artifacts/DemoEmitter.json`에는 ABI와 바이트코드가 다 들어 있지만
**`artifacts/`는 `.gitignore` 대상**이라 백엔드가 저장소에서 볼 수 없습니다.

여기서 ABI만 뽑아 커밋되는 파일에 넣는 것이 **§1-2 그림의 다리**입니다.
바이트코드는 뺐습니다 — 배포하는 쪽만 필요하고, 로그를 읽는 쪽에는 쓸모가 없는데 파일만 커집니다.

### 3-5. 파일명을 chainId로 정하는 부분

```ts
const { chainId } = await ethers.provider.getNetwork();
const chainIdNumber = Number(chainId);
// …
const outPath = join(DEPLOYMENTS_DIR, `${chainIdNumber}.json`);
```

티켓 문구는 `deployments/31337.json` 고정이었지만, **접속한 체인의 chainId를 읽어**
파일명을 정하도록 했습니다. 로컬에서 돌리면 결과가 `31337.json`이라 티켓 요구와 같습니다.

- 나중에 Sepolia(11155111)에 올려도 스크립트를 안 고쳐도 됩니다 → `11155111.json`이 따로 생김
- 하드코딩했다면 다른 체인 배포가 **로컬 주소를 조용히 덮어써서**
  백엔드가 존재하지 않는 주소를 바라보게 됩니다. 이 쪽이 훨씬 위험합니다.

`Number(chainId)`로 감싼 이유: ethers v6는 chainId를 `bigint`(`31337n`)로 줍니다.
`JSON.stringify`는 `bigint`를 만나면 **예외를 던지므로** 반드시 변환해야 합니다.

### 3-6. 마무리

```ts
writeFileSync(outPath, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
```

`null, 2`는 들여쓰기 2칸으로 예쁘게 씁니다. 사람이 읽고 **git diff로 바뀐 줄을 확인**해야 하니까요.
끝에 개행을 붙인 건 "파일은 개행으로 끝난다"는 관례입니다 (없으면 diff에 잡음이 낍니다).

```ts
main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
```

실패 시 **종료 코드를 1로** 만듭니다. 나중에 CI에서 배포를 자동화할 때
종료 코드가 0이면 CI는 성공했다고 착각합니다.
`process.exit(1)` 대신 `process.exitCode = 1`을 쓴 건, 즉시 죽이지 않고
**남은 출력이 다 흘러나간 뒤** 정상적으로 끝나게 하기 위해서입니다.

---

## §4. 코드 — `test/DemoEmitter.ts`

전체 파일: [contracts/test/DemoEmitter.ts](../../../contracts/test/DemoEmitter.ts)

이 테스트가 지키는 것은 컨트랙트의 "기능"이 아니라 **이벤트 명세**입니다.
백엔드 인덱서가 이 명세에 맞춰 파서를 짜므로, 명세가 흔들리면 인덱서가 **조용히** 깨집니다.

> 이 테스트는 매번 **새 인메모리 체인**에서 돕니다. `pnpm chain:node`가 꺼져 있어도 됩니다.

### 4-1. 준비

```ts
const ITEM_A = ethers.id('item-a');   // keccak256("item-a") → bytes32
const ITEM_B = ethers.id('item-b');
```

`ethers.id()`는 문자열을 keccak256 해시로 바꿔 **32바이트** 값을 만듭니다.
`bytes32` 파라미터에 문자열을 그대로 넣을 수 없으니, 임의의 `bytes32`를 만드는 관용적인 방법입니다.

### 4-2. 테스트 6개가 각각 무엇을 막나

| # | 테스트 | 이게 없으면 생기는 일 |
|---|---|---|
| 1 | `commit()`이 정확한 인자로 이벤트를 낸다 | 인자 순서가 바뀌어도 아무도 모름 |
| 2 | `commitMany()`가 배열 길이만큼 로그를 낸다 | 다중 로그 시나리오가 검증 안 됨 |
| 3 | 배열 길이가 다르면 revert | 잘못된 입력이 조용히 일부만 처리됨 |
| 4 | `itemId`로 필터링이 된다 | `indexed`를 빼먹어도 통과 → 인덱서가 필터를 못 씀 |
| 5 | topics/data 배치가 명세와 일치 | 백엔드에 전달한 명세 문서와 실제가 어긋남 |
| 6 | 남는 상태가 없다 | 더미가 아니게 되어도 모름 |

### 4-3. 4번 — `indexed`가 진짜 도는지

```ts
await (await demo.commit(ITEM_A, 10n)).wait();
await (await demo.commit(ITEM_B, 20n)).wait();
await (await demo.commit(ITEM_A, 30n)).wait();

const onlyItemA = await demo.queryFilter(demo.filters.DemoCommitted(ITEM_A));

expect(onlyItemA.length).to.equal(2);
expect(onlyItemA.map((log) => log.args.amount)).to.deep.equal([10n, 30n]);
```

로그 3개를 만든 뒤 `ITEM_A`로 필터해서 **2개만** 잡히는지 봅니다.
`demo.filters.DemoCommitted(ITEM_A)`는 **백엔드 인덱서가 쓰게 될 것과 같은 topic 필터**입니다.

`10n`처럼 뒤에 `n`이 붙은 건 JavaScript의 `BigInt` 리터럴입니다.
`uint256`은 최대 약 1.15 × 10^77 까지 가는데 JS의 `number`는 약 9 × 10^15 에서
정밀도가 깨지므로, 체인의 숫자는 항상 `BigInt`로 다룹니다.

**`indexed`를 빼먹어도 컴파일과 배포는 멀쩡히 됩니다.** 이 테스트만이 그걸 잡습니다.

### 4-4. 5번 — 문서와 실제를 묶어두는 테스트

```ts
expect(log.topics.length).to.equal(2);
expect(log.topics[0]).to.equal(ethers.id('DemoCommitted(bytes32,uint256)'));
expect(log.topics[1]).to.equal(ITEM_A);
expect(log.data).to.equal(ethers.zeroPadValue(ethers.toBeHex(777n), 32));
```

- `topics[0]`: 이벤트 시그니처 문자열의 keccak256 해시. **이벤트의 지문**입니다.
  파라미터 이름은 빼고 타입만 씁니다 (`DemoCommitted(bytes32,uint256)`).
- `topics[1]`: `indexed`인 `itemId`.
- `data`: `amount`를 32바이트로 왼쪽 0 패딩한 값.
  `toBeHex(777n)` → `0x0309`, `zeroPadValue(…, 32)` → `0x00…000309`.

§2-2 표에 적어 백엔드에 넘긴 명세가 **실제 로그와 일치한다**는 걸 코드로 못 박은 것입니다.
누가 `indexed` 위치를 바꾸면 이 테스트가 먼저 빨개집니다.

### 4-5. 6번 — 더미임을 못 박기

```ts
const slot0 = await ethers.provider.getStorage(await demo.getAddress(), 0);
expect(BigInt(slot0)).to.equal(0n);
```

컨트랙트의 **0번 스토리지 슬롯**을 직접 읽습니다. 상태 변수를 하나라도 선언해 쓰면
여기가 0이 아니게 됩니다. "이건 로그만 뱉는 더미다"라는 약속을 코드로 지키는 장치입니다.

---

## §5. 산출물 — `deployments/31337.json`

전체 파일: [contracts/deployments/31337.json](../../../contracts/deployments/31337.json)

```jsonc
{
  "chainId": 31337,
  "network": "localhost",
  "deployedAt": "2026-08-26T07:37:39.310Z",
  "contracts": {
    "DemoEmitter": {
      "address": "0x5FbDB2315678afecb367f032d93F642f64180aa3",
      "deploymentBlock": 1,
      "deploymentTxHash": "0x64811657ac3fc6d07911af9c0f6cc2319b45ec0ef6bdeb225c7942b92b6e499c",
      "abi": [ /* DemoCommitted 이벤트 + commit + commitMany */ ]
    }
  }
}
```

| 키 | 백엔드가 어디에 쓰나 |
|---|---|
| `address` | `CHAIN_CONTRACT_ADDRESS` — 어느 컨트랙트의 로그를 볼지 |
| `abi` | `data`를 사람이 읽는 값으로 디코딩 |
| `deploymentBlock` | 과거 로그 스캔 시작 블록 |
| `deploymentTxHash` | 문제 생겼을 때 배포 트랜잭션 추적용 |
| `chainId` / `network` | 엉뚱한 체인의 주소를 쓰고 있지 않은지 대조 |

**주소가 항상 `0x5FbD…aa3`로 같은 이유**: 컨트랙트 주소는
`(배포자 주소, nonce)`로 결정되는데, Hardhat 로컬 노드는 매번 **같은 테스트 계정**을
같은 순서로 씁니다. 그래서 노드를 껐다 켜고 다시 배포해도 주소가 재현됩니다.
**로컬 한정 성질입니다** — 실제 체인에서는 매번 달라집니다.

### 이 파일을 왜 커밋하나

`.gitignore`는 `contracts/artifacts/`, `cache/`, `typechain-types/`만 무시합니다.
`deployments/`는 **일부러** 빠져 있습니다.

- 백엔드 개발자가 컨트랙트를 직접 배포하지 않고도 **주소·ABI를 바로 얻습니다.**
- 값이 바뀌면 git diff에 남아 **"주소가 언제 왜 바뀌었나"** 를 추적할 수 있습니다.

---

## §6. 함께 바꾼 설정 파일들

### 6-1. `contracts/package.json`

```json
"deploy:demo": "hardhat run scripts/deploy-demo.ts --network localhost",
```

`--network localhost`가 핵심입니다. 이걸 빼면 Hardhat은 기본값인 **인메모리 체인**에
배포하는데, 그 체인은 명령이 끝나는 순간 사라집니다. 파일만 생기고 실제로는
**아무것도 배포되지 않은 상태**가 됩니다. `localhost` 네트워크 정의(8545, chainId 31337)는
티켓 30에서 만든 `hardhat.config.ts`에 이미 있습니다.

### 6-2. 루트 `package.json`

```json
"chain:deploy:demo": "pnpm --filter contracts deploy:demo",
```

기존 `chain:node`와 같은 패턴입니다. 저장소 루트에서 두 명령이 나란히 보이도록 맞췄습니다.

### 6-3. `be/.env.example`

주석만 추가했습니다. **어댑터 구현 코드는 건드리지 않았습니다** — 그건 인덱서 티켓의 몫이고,
지금 손대면 다른 사람 작업과 충돌합니다.

```bash
# --- CHAIN_ADAPTER=rpc 로 전환할 때만 채운다 ---
# CHAIN_RPC_URL=http://127.0.0.1:8545
#
# 주소는 직접 적지 말고 `pnpm chain:deploy:demo` 가 만든
# contracts/deployments/31337.json 의 contracts.DemoEmitter.address 에서 읽어온다.
# CHAIN_CONTRACT_ADDRESS=0x5FbDB2315678afecb367f032d93F642f64180aa3
```

`be/src/common/config/env.schema.ts`를 보면 `CHAIN_ADAPTER=rpc`일 때
`CHAIN_RPC_URL`과 `CHAIN_CONTRACT_ADDRESS`가 **둘 다 있어야** 부팅되도록 검증하고 있습니다.
그 두 값이 어디서 오는지를 예시 파일에 적어둔 것입니다.

---

## §7. 검증 기록 (실제로 돌린 것)

Node **22.23.2** 에서 진행했습니다 (프로젝트가 `engine-strict`로 22를 고정).

### 7-1. 컴파일

```text
Generating typings for: 1 artifacts in dir: typechain-types for target: ethers-v6
Successfully generated 6 typings!
Compiled 1 Solidity file successfully (evm target: paris).
```

### 7-2. 테스트 — 9개 전부 통과

```text
  DemoEmitter (인덱서 검증용 더미 컨트랙트)
    ✔ commit() 은 DemoCommitted 를 정확한 인자로 낸다 (436ms)
    ✔ commitMany() 는 한 트랜잭션에서 배열 길이만큼 로그를 낸다
    ✔ commitMany() 는 배열 길이가 다르면 되돌린다
    ✔ itemId 가 indexed 이므로 특정 아이템만 필터링할 수 있다
    ✔ 로그의 topics·data 배치가 명세와 일치한다
    ✔ emit 만 하므로 컨트랙트에 남는 상태가 없다

  Ping (툴체인 스모크 테스트)
    ✔ 로컬 체인의 chainId 가 31337 이다
    ✔ 배포 직후 count 는 0 이다
    ✔ ping() 은 count 를 1 올리고 Pinged 이벤트를 낸다

  9 passing (556ms)
```

기존 `Ping` 테스트 3개도 그대로 통과합니다 (§8-3 참고).

### 7-3. 로컬 노드 기동 확인

```text
POST http://127.0.0.1:8545  {"method":"eth_chainId"}
→ {"jsonrpc":"2.0","id":1,"result":"0x7a69"}
```

`0x7a69` = 31337. 정상입니다.

### 7-4. 배포

```text
[deploy-demo] network=localhost chainId=31337
[deploy-demo] DemoEmitter 배포 완료
[deploy-demo]   address         = 0x5FbDB2315678afecb367f032d93F642f64180aa3
[deploy-demo]   deploymentBlock = 1
[deploy-demo]   기록 위치        = …\contracts\deployments\31337.json
```

### 7-5. 완료 기준 — "commit() 호출 로그가 조회된다"

배포된 컨트랙트에 `commit()` 1회 + `commitMany()` 1회(로그 2개)를 호출한 뒤,
**백엔드가 보게 될 것과 같은 방식**(`eth_getLogs`, `fromBlock = deploymentBlock`)으로 조회했습니다.

```text
commit() tx mined at block 2
eth_getLogs 로 조회된 로그 개수 = 3

{ "blockNumber": 2, "logIndex": 0,
  "topics": ["0xfe44014e…", "0x60aab787…"],
  "data": "0x…3039" }                      ← commit(item, 12345)

{ "blockNumber": 3, "logIndex": 0,
  "topics": ["0xfe44014e…", "0x3ac22516…"],
  "data": "0x…0001" }                      ← commitMany 첫 번째

{ "blockNumber": 3, "logIndex": 1,
  "topics": ["0xfe44014e…", "0xb5553de3…"],
  "data": "0x…0002" }                      ← commitMany 두 번째
```

확인된 것:

- ✅ `commit()` 로그가 조회된다 → **완료 기준 충족**
- ✅ 모든 로그의 `topics[0]`이 동일 (`0xfe44014e…`) — 같은 이벤트 지문
- ✅ `topics[1]`이 아이템마다 다름 — `indexed` 필터가 실제로 동작
- ✅ **블록 3번에 `logIndex` 0과 1이 함께 존재** — 인덱서가 다뤄야 할 다중 로그 상황이 재현됨

> 이 검증용 스크립트는 임시로 만들어 돌린 뒤 삭제했습니다. 저장소에는 커밋되지 않습니다.

### 7-6. PR 직전 점검 (`git_convention.md` 요구)

```text
pnpm lint       → 통과 (경고·에러 없음)
pnpm typecheck  → be / fe / contracts 3개 워크스페이스 모두 Done
```

---

## §8. 판단 근거 정리

### 8-1. 티켓 문구를 그대로 따르지 않은 곳

| 티켓 문구 | 실제 구현 | 이유 |
|---|---|---|
| `deployments/31337.json` 고정 | `deployments/<chainId>.json` | 로컬 결과는 동일. 다른 체인 배포가 로컬 주소를 덮어쓰는 사고를 막음 (§3-5) |
| "`DemoCommitted` 하나만" | 이벤트는 하나, **함수는 둘** | "이벤트 하나"는 이벤트 **종류**를 뜻한다고 읽음. 다중 로그 재현이 인덱서 검증의 핵심 (§2-4) |

두 결정 모두 작업 전에 확인을 거쳤습니다 (계획 문서 §4).

### 8-2. 티켓 체크리스트 대조

| 체크리스트 | 상태 |
|---|---|
| `DemoEmitter.sol` — `DemoCommitted(bytes32 indexed itemId, uint256 amount)` 하나만 | ✅ 이벤트는 이것 하나뿐 |
| `scripts/deploy-demo.ts` — 배포 후 주소·ABI를 `deployments/31337.json`에 기록 | ✅ + `deploymentBlock`·`deploymentTxHash` 추가 |
| `deployments/31337.json` 커밋 | ✅ `.gitignore` 대상 아님을 확인 |
| 이벤트 명세를 정리해 백엔드에 전달 | ✅ `contracts/README.md`와 이 문서 §9에 |

### 8-3. `Ping.sol`을 남겨둔 이유

티켓 30 문서에 "실제 컨트랙트 작업이 시작되면 삭제해도 된다"고 적혀 있지만
이번 커밋에 섞지 않았습니다. **하나의 커밋은 하나의 목적**이라는 git 컨벤션 때문입니다.
`Ping`은 여전히 툴체인 스모크 테스트로 기능하고 있고, 삭제는 별도 정리 커밋으로 미룹니다.

---

## §9. 다음 사람이 할 일

### 백엔드 인덱서 담당에게

1. 로컬 노드를 띄우고 배포합니다.

   ```powershell
   pnpm chain:node          # 터미널 A — 켜 둔 채로
   pnpm chain:deploy:demo   # 터미널 B
   ```

2. `be/.env`를 채웁니다. 주소는 `contracts/deployments/31337.json`에서 읽습니다.

   ```bash
   CHAIN_ADAPTER=rpc
   CHAIN_RPC_URL=http://127.0.0.1:8545
   CHAIN_CONTRACT_ADDRESS=0x5FbDB2315678afecb367f032d93F642f64180aa3
   ```

3. 인덱서를 짤 때 다음 세 가지를 반드시 다뤄 주세요. 이 컨트랙트로 전부 재현됩니다.
   - **다중 로그**: `commitMany([a,b],[1,2])` → 한 트랜잭션에 로그 2개.
     `(txHash, logIndex)`를 함께 키로 써야 중복·유실이 안 납니다.
   - **스캔 시작점**: `deploymentBlock`부터 훑습니다. 0번부터 돌지 마세요.
   - **topic 필터**: `itemId`는 `topics[1]`에서 그대로 읽히고, `amount`는 `data`를 ABI 디코딩해야 나옵니다.
4. 노드를 재시작했다면 **배포도 다시** 해야 합니다 (체인이 초기화됨).

### 이벤트 명세 (전달용 요약)

```solidity
event DemoCommitted(bytes32 indexed itemId, uint256 amount);
```

| 필드 | 타입 | indexed | 로그에서의 위치 |
|---|---|---|---|
| (시그니처) | — | — | `topics[0]` = `0xfe44014ee6eb631e3490d2c7fbe8e607d62278bfcf07681a7be07afac6a21401` |
| `itemId` | `bytes32` | **O** | `topics[1]` — 값으로 필터링 가능 |
| `amount` | `uint256` | X | `data` (32바이트 ABI 인코딩) — 디코딩 필요 |

| 함수 | 로그 수 | revert 조건 |
|---|---|---|
| `commit(bytes32,uint256)` | 1 | 없음 |
| `commitMany(bytes32[],uint256[])` | 배열 길이만큼 | 두 배열 길이가 다르면 `DemoEmitter: length mismatch` |

### 실제 슬라이스 개발이 시작되면

`DemoEmitter.sol` · `test/DemoEmitter.ts` · `scripts/deploy-demo.ts` · `deployments/`는
`Ping.sol`과 함께 **삭제 대상**입니다. 이 티켓의 산출물은 전부 임시입니다.

---

## §10. 관련 문서

| 문서 | 경로 |
|---|---|
| 작업 계획 | [plan/blockchain/S15P21A503-31-demo-emitter.md](../../plan/blockchain/S15P21A503-31-demo-emitter.md) |
| 이해도 퀴즈 | [quiz/blockchain/S15P21A503-31-demo-emitter.md](../../quiz/blockchain/S15P21A503-31-demo-emitter.md) |
| 퀴즈 해설 | [answer/blockchain/S15P21A503-31-demo-emitter.md](../../answer/blockchain/S15P21A503-31-demo-emitter.md) |
| 선행 티켓(30) 결과 | [result/blockchain/S15P21A503-30-hardhat-setup.md](S15P21A503-30-hardhat-setup.md) |
| 컨트랙트 패키지 README | [contracts/README.md](../../../contracts/README.md) |
