# 백엔드 환경 세팅 가이드

## 사전 준비물

| 도구 | 버전 | 확인 |
|---|---|---|
| Node.js | **22.x** | `node -v` |
| pnpm | 10.x | `pnpm -v` |
| Docker Desktop | WSL2 백엔드 | `docker -v` |
| Git | — | `git -v` |

### Node 22 설치 (Windows)

fnm(Fast Node Manager)을 권장합니다. `.nvmrc`를 읽어 폴더 진입 시 자동으로 버전을 전환해줍니다.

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

`pnpm generate`를 빼먹으면 `pnpm typecheck`가 `Cannot find module '../../generated/prisma/client'`로 실패합니다. Prisma Client는 생성물이라 저장소에 없고, `pnpm i`가 만들어주지도 않습니다. DB 연결은 필요 없으니 이 시점에 돌려두면 됩니다.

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
pnpm chain:deploy:demo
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

### 6. 마이그레이션 및 기동

```powershell
pnpm --filter be exec prisma migrate dev
pnpm dev
```

마이그레이션에서 `Datasource "db": PostgreSQL database "app" ... at "localhost:5442"`가 보이면 연결 성공입니다.

### 7. 테스트 DB 준비 (최초 1회)

통합 테스트는 `db-test`(**5443**)에 실제로 붙습니다. 테이블이 없으면 `The table public.demo_items does not exist`로 떨어집니다.

```powershell
$env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
pnpm --filter be exec prisma migrate deploy
```

이후 테스트는 `be/.env.test`가 알아서 5443을 가리킵니다.

```powershell
pnpm test
```

### 8. 체인이 필요한 테스트

`pnpm test` 안에는 **실제 Hardhat 노드를 요구하는 테스트**가 있습니다. 노드가 없으면 이렇게 실패합니다.

```
http://127.0.0.1:8545 에 체인이 없습니다.
  docker compose -f infra/docker-compose.yml --profile chain up -d
  pnpm chain:deploy:demo
```

**일부러 이렇게 만들었습니다.** 체인이 없을 때 조용히 건너뛰면 초록으로 보여서, 아무 데서도 안 도는 테스트가 됩니다.

```powershell
# A. 체인을 띄운다 (위 3-1 참고)
docker compose -f infra/docker-compose.yml --profile chain up -d
pnpm chain:deploy:demo
pnpm test

# B. 체인 테스트만 끈다
$env:CHAIN_TESTS="off"
pnpm test
```

체인 쪽을 만지지 않는 작업이라면 **B로 충분합니다.** CI도 러너에 노드가 없어 B를 씁니다.

---

## 부록. GitLab 러너를 새로 등록한다면

CI 파이프라인이 `pull_policy: if-not-present` 를 씁니다. 러너가 이 정책을 허용하지 않으면 잡이 이렇게 실패합니다.

```
ERROR: Job failed: invalid pull policy for image "postgres:16-alpine":
  pull_policy ([if-not-present]) defined in GitLab pipeline config is not
  one of the allowed_pull_policies ([always])
```

**러너 설정은 저장소에 없습니다.** 러너를 새로 등록했다면 `config.toml` 의 `[runners.docker]` 에 아래 한 줄을 넣으세요.

```toml
[runners.docker]
  allowed_pull_policies = ["always", "if-not-present"]
```

편집은 **파일을 꺼내서 편집기로** 하세요. 셸에서 `sed` 로 넣으면 PowerShell 이 큰따옴표를 벗겨 TOML 이 깨지고, 러너가 부팅에 실패해 재시작 루프에 빠집니다.

```powershell
docker cp gitlab-runner:/etc/gitlab-runner/config.toml .\config.toml
notepad .\config.toml
docker cp .\config.toml gitlab-runner:/etc/gitlab-runner/config.toml
docker restart gitlab-runner
```

넣은 뒤 반드시 확인하세요. `FATAL` 이 보이면 설정이 깨진 것입니다.

```powershell
docker logs gitlab-runner --tail 20
```

> ⚠️ `config.toml` 에는 러너 토큰이 평문으로 들어 있습니다. 저장소나 MR 본문에 붙이지 마세요.

---

## 다음

세팅이 끝났으면 [백엔드 아키텍처 문서](./ARCHITECTURE.md)를 보세요.
구조·데이터 흐름·API 규약과 자주 막히는 지점이 정리돼 있습니다.
