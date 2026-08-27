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

---