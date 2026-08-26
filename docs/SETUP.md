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
```

### 5. 마이그레이션 및 기동

```powershell
cd be
pnpm prisma migrate dev
pnpm start:dev
```

마이그레이션에서 `Datasource "db": PostgreSQL database "app" ... at "localhost:5442"`가 보이면 연결 성공입니다.

---