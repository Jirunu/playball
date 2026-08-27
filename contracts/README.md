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
pnpm --filter contracts clean       # artifacts/ cache/ 정리
```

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

`contracts/DemoEmitter.sol` · `test/DemoEmitter.ts` · `scripts/deploy-demo.ts` · `deployments/` 도
**백엔드 인덱서 검증용 임시 산출물**입니다. 실제 슬라이스 컨트랙트가 들어오면 함께 정리합니다.
