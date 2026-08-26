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

### 컨테이너로 띄우기 (아직 미완)

`infra/docker-compose.yml` 에 `chain` 프로필이 정의돼 있습니다.

```powershell
docker compose -f infra/docker-compose.yml --profile chain up -d
```

> ⚠️ 이 서비스는 `build: ../contracts` 로 **`contracts/Dockerfile` 을 필요로 하는데 아직 없습니다.**
> 컨테이너 기동은 별도 티켓(S15P21A503-32)에서 다룹니다. 그때까지는 위의 `pnpm chain:node` 를 쓰세요.

## 이 패키지 안에서 쓰는 명령

```powershell
pnpm --filter contracts compile     # 컴파일 + TypeChain 타입 생성
pnpm --filter contracts test        # 테스트 (매번 새 인메모리 체인에서 실행)
pnpm --filter contracts typecheck   # 컴파일 후 tsc --noEmit
pnpm --filter contracts clean       # artifacts/ cache/ 정리
```

## 디렉터리

| 경로 | 설명 | git |
|---|---|---|
| `contracts/` | `.sol` 소스 | 커밋 |
| `test/` | 테스트 | 커밋 |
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
