# 백엔드 환경 세팅 가이드

## 사전 준비물

| 도구 | 버전 | 확인 |
|---|---|---|
| Node.js | **22.18 이상의 22.x** | `node -v` |
| pnpm | 10.x | `pnpm -v` |
| Docker Desktop | WSL2 백엔드 | `docker -v` |
| Git | — | `git -v` |

### Node 22 설치 (Windows)

fnm(Fast Node Manager)을 권장합니다. `.nvmrc`를 읽어 폴더 진입 시 자동으로 버전을 전환해줍니다.

> ⚠️ **22.18 이상**이어야 합니다. 기동 훅이 쓰는 `be/prisma/db-sync.mts`는 Node가 TypeScript를
> 직접 실행하는 기능(22.18부터 기본 활성화)에 의존합니다. 더 낮은 22.x에서는 `pnpm dev`가
> `SyntaxError: Unexpected token ':'`로 멈춥니다. `fnm install 22`는 최신 22.x를 설치하므로
> 새로 세팅한다면 신경 쓸 것이 없습니다.

```powershell
winget install Schniz.fnm
```

**설치 후 PowerShell을 완전히 종료했다가 새로 여세요.** VS Code를 쓴다면 터미널 탭이 아니라 **VS Code 자체를 재시작**해야 합니다.

```powershell
fnm --version                  # 인식되면 성공
```

프로필에 자동 전환을 등록합니다.

```powershell
if (-not (Test-Path $PROFILE)) { New-Item -ItemType File -Path $PROFILE -Force }
Add-Content $PROFILE 'fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression'
```

다시 터미널을 열고 Node를 설치합니다.

```powershell
fnm install 22
fnm default 22
node -v                        # v22.x 확인
```

## 세팅 절차

### 1. 클론

```powershell
git clone <저장소 주소>
cd S15P21A503
git config --global core.autocrlf false     # .gitattributes가 줄바꿈을 관리합니다
```

### 2. pnpm 준비 및 의존성 설치

```powershell
corepack enable
pnpm -v                        # 10.x 확인
pnpm i
pnpm generate                  # Prisma Client 생성
```

`package.json`의 `packageManager` 필드에 적힌 버전이 자동으로 활성화됩니다.

Prisma Client는 생성물이라 저장소에 없고 `pnpm i`가 만들어주지도 않습니다. DB 연결은 필요 없으니 이 시점에 한 번 돌려두면 IDE가 곧바로 타입을 인식합니다.

빼먹어도 검사 명령은 막히지 않습니다 — `pnpm lint` · `pnpm typecheck` · `pnpm test`가 실행 전에 알아서 생성합니다(S15P21A503-402). **스키마가 바뀐 브랜치를 받았을 때도 마찬가지라, 낡은 클라이언트 때문에 나는 `Cannot find module` · `Unsafe call of a type that could not be resolved` 류의 오류는 신경 쓰지 않아도 됩니다.**

⚠️ **DB 쪽은 다릅니다.** 마이그레이션 적용(`migrate deploy`)은 검사 명령에 붙어 있지 않습니다 — 도커가 꺼져 있어도 린트는 되어야 하기 때문입니다. 그쪽은 `pnpm dev`와 `pnpm --filter be test:e2e`가 기동 시 맞춥니다(S15P21A503-272).

### 3. 컨테이너 기동

```powershell
docker compose -f infra/docker-compose.yml up -d
docker compose -f infra/docker-compose.yml ps
```

| 컨테이너 | 호스트 포트 | 용도 |
|---|---|---|
| `infra-db-1` | **5442** | 개발용 |
| `infra-db-test-1` | **5443** | 통합 테스트용 |

### 3-1. 로컬 체인 기동 (선택)

블록체인 연동 작업을 할 때만 필요합니다. 체인은 `chain` **profile** 로 묶여 있어서
위의 `up -d` 만으로는 뜨지 않습니다. `--profile chain` 을 붙여야 합니다.

```powershell
docker compose -f infra/docker-compose.yml --profile chain up -d
docker compose -f infra/docker-compose.yml --profile chain ps
```

`infra-chain-1` 이 `Up (healthy)` 가 되면 `127.0.0.1:8545` 에 chainId **31337** 인
Hardhat 노드가 뜬 것입니다. 첫 빌드는 이미지를 만들어야 해서 1~2분 걸리고, 그 다음부터는
몇 초면 뜹니다.

확인:

```powershell
Invoke-RestMethod -Uri http://127.0.0.1:8545 -Method Post -ContentType application/json `
  -Body '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```

`result` 가 `0x7a69` (= 31337) 이면 정상입니다. 이 확인은 컨테이너의 `HEALTHCHECK` 가
10초마다 자동으로 수행하므로, `ps` 의 `healthy` 표시로 갈음해도 됩니다.

> ⚠️ **`pnpm chain:node` 와 동시에 쓸 수 없습니다.** 둘 다 호스트 8545를 잡으므로
> 하나만 띄우세요. 컨테이너 쪽을 쓰다가 터미널 방식으로 바꾸려면 먼저 내려야 합니다.
>
> ```powershell
> docker compose -f infra/docker-compose.yml --profile chain down
> ```

체인은 **컨테이너를 내리면 초기화됩니다.** 배포해 둔 컨트랙트가 사라지므로,
다시 띄운 뒤에는 배포를 한 번 더 하세요. 배포 스크립트는 터미널 방식과 동일합니다.

```powershell
pnpm chain:deploy:local
```

컨트랙트 자체에 대한 설명은 `contracts/README.md` 를 보세요.

### 4. 환경변수

```powershell
Copy-Item be\.env.example be\.env
```

`be/.env`의 `DATABASE_URL`이 **5442**를 가리키는지 확인하세요.

```
DATABASE_URL="postgresql://dev:dev@localhost:5442/app"
SHADOW_DATABASE_URL="postgresql://dev:dev@localhost:5442/prisma_shadow"
```

### 5. 셰도우 DB 생성 (최초 1회)

`prisma migrate dev`와 CI의 스키마 드리프트 검사는 **셰도우 DB**를 따로 씁니다. Prisma 7은 이 주소를 `prisma.config.ts`에서만 읽고, **DB 자체는 미리 만들어져 있어야** 합니다.

```powershell
docker exec -it infra-db-1 psql -U dev -d app -c "CREATE DATABASE prisma_shadow;"
```

건너뛰면 다음에서 막힙니다.

```
Error: You must set `datasource.shadowDatabaseUrl` in your `prisma.config.ts`
       if you want to diff a migrations directory.
```

### 6. 기동

```powershell
pnpm dev
```

마이그레이션을 따로 돌릴 필요가 없습니다. `pnpm dev`는 서버를 띄우기 전에 **미적용 마이그레이션 적용
(`prisma migrate deploy`)과 Prisma Client 생성(`prisma generate`)을 먼저 수행합니다** (S15P21A503-272).
`Datasource "db": PostgreSQL database "app" ... at "localhost:5442"`가 보이면 연결 성공입니다.

DB 컨테이너가 꺼져 있으면 서버가 뜨기 전에 이렇게 멈춥니다. 3번으로 돌아가세요.

```
✖ DB 에 연결할 수 없다 — localhost:5442 (be/.env 의 DATABASE_URL)
  컨테이너가 꺼져 있을 가능성이 높다. 먼저 실행:

      pnpm infra:up
```

> **스키마를 직접 바꿀 때만** `migrate dev`를 씁니다. 새 마이그레이션 파일을 만드는 명령이라
> 기동 훅에는 들어 있지 않습니다.
>
> ```powershell
> pnpm migrate
> ```

### 7. 테스트

통합·e2e 테스트는 `db-test`(**5443**)에 실제로 붙습니다. 이쪽도 `test:e2e` 앞에서 자동으로 맞춰지므로
`$env:DATABASE_URL`을 손으로 넣을 필요가 없습니다.

```powershell
pnpm test
```

e2e만 돌릴 때도 마찬가지입니다.

```powershell
pnpm --filter be test:e2e
```

> `db-test`에는 볼륨이 없습니다. `pnpm infra:down`을 하면 테스트 DB의 테이블이 전부 사라지는데,
> 다음 `test:e2e`가 알아서 다시 만듭니다.

### 8. 컨트랙트 테스트

`pnpm test` 는 컨트랙트 테스트도 함께 돌립니다.

```
@app/shared  →  contracts  →  be (단위)  →  be (e2e)
```

**노드를 띄울 필요가 없습니다.** `hardhat test` 가 매번 인메모리 체인을 새로 띄우기 때문입니다. 3-1 의 `chain` 컨테이너나 `pnpm chain:node` 는 배포 스크립트(`pnpm chain:deploy:*`)를 돌릴 때만 필요합니다.

컨트랙트만 확인하고 싶으면 이렇게 씁니다.

```powershell
pnpm --filter contracts test
```

> ⚠️ **CI 는 이 `pnpm test` 를 부르지 않습니다.** 루트 스크립트가 아니라 패키지 스크립트를
> 직접 부르고, **덮는 범위가 다릅니다** (`infra/jenkins/run-ci.sh`).
>
> | | CI 가 돌리는가 |
> |---|---|
> | `@app/shared` 단위 · `be` 단위 (`be-ci` 잡) | ✅ |
> | `contracts` (`contracts-ci` 잡) | ✅ |
> | **`be` 통합 · e2e (`test:e2e`)** | ❌ **없습니다** |
>
> 통합·e2e 는 실 DB 가 필요해 CI 에 없습니다. 그래서 **DB 를 쓰는 경로는 로컬에서
> `pnpm test` 를 돌리는 것이 유일한 방어**입니다. 특히 ABI 나 이벤트 `topic0` 이 바뀌면
> 인덱서가 조용히 고장 나므로, 컨트랙트를 만졌다면 백엔드 테스트를 함께 돌려 주세요.

### 9. 실제 체인 어댑터 전환 및 검증 (선택)

기본 설정은 `CHAIN_ADAPTER=mock` 으로 동작합니다. 로컬 노드에 컨트랙트를 배포하고
실제 체인과 통신하려면 다음 절차를 따릅니다.

1. **로컬 체인 기동 및 배포**
   ```powershell
   # 컨테이너 또는 pnpm chain:node 기동 후
   pnpm chain:deploy:local
   ```

2. **`be/.env` 에 배포된 주소 및 키 입력**
   ```env
   CHAIN_ADAPTER="rpc"
   CHAIN_RPC_URL="http://127.0.0.1:8545"
   CHAIN_ID="31337"
   CHAIN_CONFIRMATIONS="0"            # 로컬은 0. 빠뜨리면 기본값 5로 인덱서가 멈춘다
   CHAIN_MARKET_ADDRESS="0x..."        # deploy:local 출력 주소
   CHAIN_POINT_TOKEN_ADDRESS="0x..."   # deploy:local 출력 주소
   CHAIN_PLAYER_CARD_ADDRESS="0x..."   # deploy:local 출력 주소. rpc 면 필수
   CHAIN_ADMIN_PRIVATE_KEY="0x..."     # Hardhat Account #0
   CHAIN_RELAYER_PRIVATE_KEY="0x..."   # Hardhat Account #1
   ```

   > 🔴 **`CHAIN_PLAYER_CARD_ADDRESS` 를 빠뜨리면 서버가 아예 뜨지 않습니다.**
   > `CHAIN_ADAPTER="rpc"` 일 때 필수라서 `env.schema.ts:728-729` 가 부팅을 거부합니다.
   > 마켓·포인트 토큰 주소와 **같은 값을 넣어도 거부**됩니다(`:737-744`).

   > 💡 **주소에 컨트랙트 코드가 없으면 인덱서가 즉시 에러를 발생시킵니다.**
   > 노드가 리셋되어 주소가 달라졌다면 `pnpm chain:deploy:local` 로 다시 배포하고 주소를 갱신하세요.

3. **실제 체인 통합 테스트 실행 (Opt-in)**
   실제 체인과의 연동을 검증하려면 전용 환경변수를 주고 Jest를 실행합니다.
   ```powershell
   $env:CHAIN_E2E_RPC_URL="http://127.0.0.1:8545"
   $env:CHAIN_E2E_CHAIN_ID="31337"
   $env:CHAIN_E2E_MARKET_ADDRESS="<배포된 마켓 주소>"
   $env:CHAIN_E2E_POINT_TOKEN_ADDRESS="<배포된 토큰 주소>"
   $env:CHAIN_E2E_ADMIN_PRIVATE_KEY="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
   $env:CHAIN_E2E_RELAYER_PRIVATE_KEY="<chain:node 출력의 Account #1 Private Key>"
   pnpm --filter be exec jest --config ./test/jest-e2e.json test/rpc-chain
   ```

   > ⚠️ **다섯 개를 다 채워야 합니다.** 하나라도 비면 스펙이 조용히 `describe.skip` 이 되고,
   > 실행 끝에 `🔴 CHAIN_E2E 미설정` 배너가 빠진 변수를 알려줍니다.
   > 스킵을 실패로 승격시키려면 `$env:CHAIN_E2E_REQUIRED="1"` 를 함께 주세요.

---

## 다음

세팅이 끝났으면 [백엔드 아키텍처 문서](./ARCHITECTURE.md)를 보세요.
구조·데이터 흐름·API 규약과 자주 막히는 지점이 정리돼 있습니다.
