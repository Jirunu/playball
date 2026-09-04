# contracts

스마트 컨트랙트 개발 워크스페이스입니다. **Hardhat 2 + TypeScript** 기반입니다.

컨트랙트는 백엔드의 하위 산출물이 아니라 도메인 **규칙의 원본**이므로 저장소 최상위에 둔다.
로컬 노드는 체인 ID **31337** 로 띄운다.

## 사전 준비

Node **22.x** 가 필요합니다 (`.nvmrc` 참고). `engine-strict=true` 이므로 다른 버전이면 설치가 막힙니다.

```powershell
fnm use            # .nvmrc 를 읽어 22 로 전환
pnpm i             # 저장소 루트에서
```

## 로컬 노드 띄우기

저장소 **루트**에서:

```powershell
pnpm chain:node
```

`127.0.0.1:8545` 에 chainId **31337** 인 로컬 체인이 뜨고, 잔액이 채워진 테스트 계정 20개가 출력됩니다.
**종료하지 말고 터미널을 열어 둔 채로** 다른 터미널에서 배포·연동 작업을 하세요.

붙어 있는지 확인:

```powershell
Invoke-RestMethod -Uri http://127.0.0.1:8545 -Method Post -ContentType application/json `
  -Body '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```

`result` 가 `0x7a69` (= 31337) 이면 정상입니다.

### 컨테이너로 띄우기

터미널을 점유하지 않고 띄우는 방법입니다. `infra/docker-compose.yml` 의 `chain` 서비스가
이 폴더의 `Dockerfile` 로 이미지를 만듭니다.

```powershell
docker compose -f infra/docker-compose.yml --profile chain up -d
docker compose -f infra/docker-compose.yml --profile chain ps    # Up (healthy) 확인
```

`chain` 은 **profile 로 묶여 있어** 그냥 `up -d` 하면 뜨지 않습니다. DB만 필요한 사람이
체인까지 받지 않게 하려는 의도이므로, `--profile chain` 을 반드시 붙이세요.

노출 포트·chainId·계정 20개는 `pnpm chain:node` 와 완전히 동일합니다.
배포 스크립트도 그대로 붙습니다.

```powershell
pnpm chain:deploy:demo
```

몇 가지 알아둘 점:

- **둘 중 하나만 쓰세요.** `pnpm chain:node` 와 컨테이너는 같은 호스트 8545를 잡습니다.
- 컨테이너를 내리면(`down`) **체인이 초기화됩니다.** 상태를 볼륨에 남기지 않습니다.
  다시 띄웠다면 `pnpm chain:deploy:demo` 를 다시 실행하세요.
- 이미지의 `HEALTHCHECK` 가 10초마다 `eth_chainId` 를 쏴서 `0x7a69` 인지 확인합니다.
  `ps` 에 `healthy` 로 보이면 RPC가 실제로 응답하고 있다는 뜻입니다.
- 의존성은 저장소 루트의 `pnpm-lock.yaml` 로 고정해 설치합니다. 그래서 빌드 컨텍스트가
  `contracts/` 가 아니라 **저장소 루트**입니다 (`context: ..`).
  컨테이너의 hardhat 버전이 여러분 로컬과 어긋나지 않습니다.

로컬 개발용 이미지입니다. 테스트넷·운영에 쓰라고 만든 것이 아닙니다.

## 이 패키지 안에서 쓰는 명령

```powershell
pnpm --filter contracts compile     # 컴파일 + TypeChain 타입 생성
pnpm --filter contracts test        # 테스트 (매번 새 인메모리 체인에서 실행)
pnpm --filter contracts typecheck   # 컴파일 후 tsc --noEmit
pnpm --filter contracts deploy:demo # DemoEmitter 를 로컬 노드(8545)에 배포
pnpm --filter contracts deploy:local # 도메인 컨트랙트 2개를 로컬 노드(8545)에 배포
pnpm --filter contracts export-abi  # abi/*.json 갱신 (노드 불필요)
pnpm --filter contracts clean       # artifacts/ cache/ 정리
```

## 도메인 컨트랙트

`PointToken` 과 `PredictionMarket` 이 도메인 컨트랙트입니다. 표면(ABI)은
[S15P21A503-151](https://ssafy.atlassian.net/browse/S15P21A503-151) 이 먼저 확정했고
— 백엔드가 그것을 기다리느라 막혀 있었습니다 — 본문은 슬라이스별로 채웠습니다.

**`-198` 로 두 컨트랙트의 본문이 전부 채워졌습니다.** 스텁이 남아 있지 않으므로
`error NotImplemented()` 와 `_stub()` 도 제거됐습니다.

| 대상 | 상태 |
|---|---|
| **`PointToken` 전체** | ✅ **구현 완료** (`-173`, 설계 근거 ADR-0005 = `-166`) |
| `PredictionMarket` 권한·의존 주소 (`token`·`admin`·`relayer`) | ✅ 구현 완료 (`-173`, `-184`) |
| `PredictionMarket.createEvent` | ✅ **구현 완료** (`-176`) |
| `PredictionMarket.isNonceUsed` (비트맵 논스) | ✅ **구현 완료** (`-183`) |
| `PredictionMarket.placeBetBatch` | ✅ **구현 완료** (`-184`) |
| `PredictionMarket.settle` · `cancel` | ✅ **구현 완료** (`-190`) |
| `PredictionMarket.claimFor` | ✅ **구현 완료** (`-195`) |
| `PredictionMarket.withdrawFor` | ✅ **구현 완료** (`-198`) |

### `abi/` 와 `deployments/` 는 다른 것입니다

| 경로 | 담는 것 | 노드 필요 | 만드는 명령 |
|---|---|---|---|
| `abi/<Contract>.json` | **계약 정의.** 주소 없음 | 불필요 | `export-abi` |
| `deployments/<chainId>.json` | **배포 결과.** 주소·배포블록·배포txHash 포함 | 필요 | `deploy:demo` · `deploy:local` |

백엔드는 둘 다 테스트에서만 읽습니다 (런타임에는 자기 ABI 조각만 들고 돕니다).

- `be/.../rpc-admin-tx.adapter.spec.ts` → `abi/PredictionMarket.json`
- `be/.../rpc-chain.adapter.spec.ts` → `deployments/31337.json` (DemoEmitter)

**`.sol` 을 고쳤으면 `export-abi` 를 다시 돌려야 합니다.** 잊으면
`test/PointToken.ts` · `test/PredictionMarket.ts` 의 "ABI 가 컴파일 산출물과 같다" 가 잡습니다.

### 테스트가 두 층으로 나뉘는 이유

`test/PredictionMarket.ts` 는 **계약(ABI)** 을 지킵니다 — 관리자 함수 셀렉터 3개,
도메인 이벤트 8종의 `topic0`, `indexed` 배치, `stateMutability`, 커스텀 에러 셀렉터를
리터럴로 못 박습니다. 쓰기 함수가 아직 스텁이라 확인할 기능이 없기 때문입니다.

`test/PointToken.ts` 는 그 계약 층에 **동작 층**을 더합니다 (`-173`) —
권한 저장·발행·전송·소각과, 마켓이 `approve` 없이 잔액을 옮기는 경로까지 봅니다.
계약 층을 그대로 남겨 둔 이유는 아래와 같습니다.

`stateMutability` 를 고정하는 것이 특히 중요합니다. 그것은 JSON ABI 의 일부이고,
ethers 는 `view`/`pure` 로 선언된 함수를 트랜잭션이 아니라 `eth_call` 로 보냅니다.
셀렉터가 맞아도 mutability 가 틀리면 전송이 조용히 실패합니다.
컴파일러가 `pure` 로 좁히라고 권하는 자리마다 따르지 않은 이유가 이것입니다 —
`PredictionMarket` 은 스텁 본문이 전부 `revert` 라서(`_stub()` 주석),
`PointToken` 은 `name`·`symbol`·`decimals` 가 사실상 상수를 돌려주기 때문입니다.
앞의 둘은 저장된 문자열을 읽고(OpenZeppelin ERC20 과 같은 모양), `decimals` 는
`virtual` 로 경고만 억제했습니다. `virtual` 은 ABI 에 나타나지 않습니다.

## 로컬 배포 (도메인 컨트랙트)

[S15P21A503-159](https://ssafy.atlassian.net/browse/S15P21A503-159).
`PointToken` · `PredictionMarket` 을 로컬 노드에 올려 백엔드가 `CHAIN_ADAPTER=rpc` 로
전환할 수 있게 합니다.

```powershell
# 터미널 A — 노드를 띄워 둔 채로
pnpm chain:node

# 터미널 B — 배포
pnpm chain:deploy:local
```

`--network localhost` 가 아니면 스크립트가 **거부합니다.** `hardhat run` 은 네트워크를
주지 않으면 인메모리 체인에 배포하는데, chainId 가 똑같이 31337 이라 검사로 못 걸러집니다.
그대로 두면 스크립트가 끝나는 순간 사라지는 체인의 주소를 `deployments/31337.json` 에
적게 됩니다.

배포가 끝나면 출력된 값을 `be/.env` 에 넣습니다.

```dotenv
CHAIN_ADAPTER=rpc
CHAIN_RPC_URL=http://127.0.0.1:8545
CHAIN_ID=31337
CHAIN_POINT_TOKEN_ADDRESS=0x...   # 출력에서 복사
CHAIN_MARKET_ADDRESS=0x...        # 출력에서 복사
CHAIN_ADMIN_PRIVATE_KEY=0x...     # Account #0 의 키
CHAIN_RELAYER_PRIVATE_KEY=0x...   # Account #1 의 키
```

개인키는 **스크립트가 출력하지 않습니다.** `pnpm chain:node` 가 시작할 때 20개 계정의
주소와 개인키를 순서대로 찍으므로 그쪽에서 복사합니다. 배포 스크립트까지 키를 찍으면
그 값을 테스트넷에 그대로 붙이는 사고가 쉬워집니다 — 로컬 하드햇 키는 **전 세계가 아는
고정값**입니다.

`env.schema.ts` 가 admin 과 relayer 를 **서로 다른 계정**으로 요구하므로 #0·#1 을 각각 씁니다.

### 노드를 리셋했으면 백엔드 DB 도 리셋하세요

로컬 체인은 메모리에만 있어서 노드를 끄면 블록·상태가 전부 사라지고 계정 nonce 도
0 으로 돌아갑니다. **주소는 배포 순서로만 정해지므로 같은 순서로 다시 배포하면
같은 주소가 재현됩니다** — 그래서 `.env` 를 매번 고칠 필요는 없습니다.

문제는 반대쪽입니다. **인덱서의 진행 위치는 Postgres 에 남습니다**
(`indexer_cursors.lastProcessedBlock`). 체인만 0 으로 돌아가면 인덱서는
"501 부터 읽으면 된다" 고 믿는데 새 체인은 블록 3 입니다. 그 사이 블록을 영영 못 읽습니다.
배포 txHash 까지 재현되므로 `chain_events` 의 유일 제약과도 충돌합니다.

```powershell
docker compose -f infra/docker-compose.yml down -v   # -v 로 DB 볼륨까지 지운다
pnpm infra:up
pnpm migrate
```

근거와 근본 해결 후보는
[`docs/result/blockchain/S15P21A503-159-local-deploy-script.md`](../docs/result/blockchain/S15P21A503-159-local-deploy-script.md) §5-4 에 있습니다.

### 권한 연결 — 배포 순서가 정해져 있습니다

[S15P21A503-173](https://ssafy.atlassian.net/browse/S15P21A503-173) 이 채웠습니다.
스크립트가 세 단계를 순서대로 실행합니다.

```text
① PointToken 배포            constructor(minter)                  민터 = 관리자 계정
② PredictionMarket 배포       constructor(token, admin, relayer)
③ token.setMarket(마켓주소)    민터만 · 1회만 — 이후 되돌릴 수 없습니다
```

**왜 ③ 이 따로 필요한가.** 두 컨트랙트는 서로의 주소를 알아야 하는데, 토큰을 배포하는
시점에 마켓이 아직 존재하지 않습니다. 반대 방향(마켓 → 토큰)은 ② 시점에 토큰이 이미
있으므로 `constructor` + `immutable` 로 끝납니다. 그래서 **방향은 둘인데 setter 는 하나**입니다.
`setMarket` 은 `_market` 이 비어 있을 때만 통과하므로(`MarketAlreadySet`) 한 번 정하면
바뀌지 않습니다. 근거는 [ADR-0005](../docs/adr/0005-closed-point-token.md).

연결이 끝나면 스크립트가 다섯 값을 **실제로 읽어 기대값과 대조**하고, 하나라도 다르면
배포를 실패시킵니다 (`decimals !== 0` 을 실패로 치는 것과 같은 판단입니다).

```text
[deploy-local] ── 온체인 권한 (읽어서 대조 완료) ──
[deploy-local]   PointToken.market()        = 0xe7f1…0512   ← 마켓 주소
[deploy-local]   PointToken.minter()        = 0xf39F…2266   ← Account #0 (관리자)
[deploy-local]   PredictionMarket.token()   = 0x5FbD…0aa3
[deploy-local]   PredictionMarket.admin()   = 0xf39F…2266
[deploy-local]   PredictionMarket.relayer() = 0x70997…79C8   ← Account #1
```

**민터 전용 계정은 없습니다.** `mint` 는 관리자 키로 보냅니다 (ADR-0005 §근거 4).
`env.schema.ts` 가 요구하는 키도 관리자·릴레이어 둘뿐입니다.

### 사용자 간 포인트 전송은 막혀 있습니다

포인트를 옮길 수 있는 주소는 **마켓뿐**입니다. `transfer` · `transferFrom` 은
마켓이 아닌 호출자를 `NotMarket` 으로 거부하고, `approve` 는 항상 `TransfersDisabled` 입니다.

| 흐름 | 부르는 주소 | 함수 |
|---|---|---|
| 충전 | 관리자(= 민터) | `mint` |
| 베팅 예치 | 마켓 | `transferFrom` |
| 배당·환불 | 마켓 | `transfer` |
| 인출 | 마켓 | `burnFrom` |
| **사용자 간 송금** | — | **없습니다** |

세 함수를 함께 막은 이유는 우회로입니다 — `transfer` 만 막아도
`approve` → 제3자 `transferFrom` 으로 같은 이전이 성립합니다. 그리고 **차단은 컨트랙트에서만
가능합니다.** 사용자는 자기 지갑으로 노드에 직접 트랜잭션을 보낼 수 있어서, 백엔드나 화면에서
막는 것은 효과가 없습니다.

표면(`approve`·`allowance`)은 그대로 남깁니다 — 지갑·탐색기가 이 토큰을 ERC20 으로
인식해야 합니다. `allowance()` 는 항상 0 이고, 이제 실제로도 0 입니다.

rpc 어댑터로 전환한 뒤 두 컨트랙트에서 무엇을 검증할 수 있는지입니다.
`-198` 로 양쪽 다 실제 노드 위에서 끝까지 돌려 볼 수 있게 됐습니다.

| | `PointToken` | `PredictionMarket` |
|---|---|---|
| 쓰기 함수 | **동작합니다** — `mint`(민터) · `transfer`·`transferFrom`·`burnFrom`(마켓) | **동작합니다** — 관리자 3개(`createEvent`·`settle`·`cancel`) · 릴레이어 3개(`placeBetBatch`·`claimFor`·`withdrawFor`) |
| 권한 검사 | **동작합니다** — `NotMinter` · `NotMarket` · `TransfersDisabled` | **동작합니다** — `NotAdmin` · `NotRelayer`, 그리고 릴레이어 경로는 항목별 EIP-712 서명까지 봅니다 |
| 이벤트 | **방출합니다** — `Transfer`(발행은 `from=0x0`, 소각은 `to=0x0`) | **방출합니다** — 8종 전부 |
| 정산·배당 산식 | 해당 없음 | `-190`(집계·수수료) · `-195`(지급) |

## 더미 컨트랙트 배포 (백엔드 인덱서 검증용)

`DemoEmitter` 는 **이벤트 하나만 뱉는 더미 컨트랙트**입니다.
백엔드가 실제 노드 위에서 인덱서를 검증할 수 있게 하려고 둔 것이며,
실제 슬라이스 컨트랙트 작업이 시작되면 삭제 대상입니다.

```powershell
# 터미널 A — 노드를 띄워 둔 채로
pnpm chain:node

# 터미널 B — 배포
pnpm chain:deploy:demo
```

배포가 끝나면 `contracts/deployments/31337.json` 이 생기거나 갱신됩니다.
**이 파일은 커밋합니다.** 백엔드가 여기서 주소·ABI·스캔 시작 블록을 읽기 때문입니다.

```jsonc
{
  "chainId": 31337,
  "network": "localhost",
  "deployedAt": "2026-08-26T07:37:39.310Z",
  "contracts": {
    "DemoEmitter": {
      "address": "0x5FbDB2315678afecb367f032d93F642f64180aa3",
      "deploymentBlock": 1,          // 인덱서는 이 블록부터 스캔하면 된다
      "deploymentTxHash": "0x6481…",
      "abi": [ /* … */ ]
    }
  }
}
```

> 파일명은 접속한 체인의 chainId 로 정해집니다. 로컬(31337)이면 `31337.json`,
> 나중에 테스트넷에 올리면 `11155111.json` 처럼 따로 생기므로 로컬 주소를 덮어쓰지 않습니다.

`hardhat node` 를 껐다 켜면 체인이 초기화되어 **주소는 같아도 배포는 사라집니다.**
노드를 다시 띄웠다면 `pnpm chain:deploy:demo` 를 다시 실행하세요.

### 이벤트 명세 (백엔드 인덱서용)

```solidity
event DemoCommitted(bytes32 indexed itemId, uint256 amount);
```

| 필드 | 타입 | indexed | 로그에서의 위치 |
|---|---|---|---|
| (시그니처) | — | — | `topics[0]` = `keccak256("DemoCommitted(bytes32,uint256)")` = `0xfe44014ee6eb631e3490d2c7fbe8e607d62278bfcf07681a7be07afac6a21401` |
| `itemId` | `bytes32` | **O** | `topics[1]` — 값으로 필터링 가능 |
| `amount` | `uint256` | X | `data` (32바이트 ABI 인코딩) — 필터링 불가, 디코딩해야 읽힘 |

이벤트를 발생시키는 함수는 둘입니다.

| 함수 | 로그 수 | 용도 |
|---|---|---|
| `commit(bytes32 itemId, uint256 amount)` | 1 | 기본 케이스 |
| `commitMany(bytes32[] itemIds, uint256[] amounts)` | 배열 길이만큼 | **한 트랜잭션에 로그 여러 개** — `logIndex` 처리와 중복 삽입 방지를 검증하는 용도 |

`commitMany` 는 두 배열의 길이가 다르면 `DemoEmitter: length mismatch` 로 revert 합니다.

## 디렉터리

| 경로 | 설명 | git |
|---|---|---|
| `contracts/` | `.sol` 소스 | 커밋 |
| `test/` | 테스트 | 커밋 |
| `scripts/` | 배포·운영 스크립트 | 커밋 |
| `abi/` | 도메인 컨트랙트의 ABI (백엔드 테스트가 대조) | **커밋** |
| `deployments/` | 배포된 주소·ABI·배포 블록 (백엔드가 읽음) | **커밋** |
| `hardhat.config.ts` | Hardhat 설정 | 커밋 |
| `artifacts/` | 컴파일 산출물(ABI·bytecode) | 무시 |
| `cache/` | 컴파일 캐시 | 무시 |
| `typechain-types/` | 컴파일 시 생성되는 TS 타입 | 무시 |

> `contracts/contracts/` 로 한 겹 더 들어가는 구조는 Hardhat 기본 레이아웃입니다.
> 바깥 `contracts/` 는 pnpm 워크스페이스 패키지, 안쪽 `contracts/` 는 `.sol` 소스 폴더입니다.

## 테스트 픽스처 공유

정산·미리보기 산식 테스트는 `packages/test-vectors` 의 픽스처를 백엔드와 공유한다. (규칙 1)

## 참고

`contracts/Ping.sol` 과 `test/Ping.ts` 는 **툴체인이 도는지 확인하는 스모크 테스트**입니다.
비즈니스 로직이 아니므로, 실제 컨트랙트 작업이 시작되면 삭제해도 됩니다.

`contracts/DemoEmitter.sol` · `test/DemoEmitter.ts` · `scripts/deploy-demo.ts` 는
**백엔드 인덱서 검증용 임시 산출물**입니다. 실제 슬라이스 컨트랙트가 들어오면 함께 정리합니다.

> `deployments/` 는 여기서 빠집니다. `-159` 부터 도메인 컨트랙트 주소가 같은 파일에
> 들어가므로 더 이상 임시 산출물이 아닙니다. `DemoEmitter` **항목**만 `-178` 이 지웁니다.
>
> 도메인 컨트랙트 스텁이 들어왔지만(`-151`) **아직 지우지 않았습니다.**
> `docs/ARCHITECTURE.md` 는 "첫 실제 프로젝션 핸들러(`EventCreated`)를 만드는 사람이
> 되살린다" 고 하고, 인덱서는 아직 `DemoCommitted` 를 봅니다
> (`be/.../rpc-chain.adapter.ts` 의 `WATCHED_EVENTS`).
> 지금 지우면 실체인 위에서 인덱서를 검증할 수단이 사라집니다.
> 정리 시점은 `-178`(이벤트 생성 인덱서 핸들러)입니다.
