# [S15P21A503-272] 로컬 개발 서버 기동 시 Prisma 스키마 동기화 자동화 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-272](https://ssafy.atlassian.net/browse/S15P21A503-272) — `[BE] 로컬 개발 서버 기동 시 Prisma 스키마 동기화 자동화` |
| **브랜치** | `chore/S15P21A503-272-prisma-sync-on-dev` |
| **계획서** | [`docs/plan/backend/S15P21A503-272-prisma-sync-on-dev.md`](../../plan/backend/S15P21A503-272-prisma-sync-on-dev.md) |
| **상위 에픽** | `S15P21A503-2` `[DEV] 개발 관련 기본 세팅 준비` |

**한 줄 결과** — `pnpm dev` 와 `pnpm --filter be test:e2e` 가 서버·테스트를 시작하기 전에 미적용
마이그레이션을 적용하고 Prisma Client 를 생성한다. 스키마가 바뀐 브랜치를 받아도 손으로 칠 것이 없고,
DB 가 꺼져 있으면 `pnpm infra:up` 을 안내하며 멈춘다. **추가되는 기동 시간은 약 2.7초.**

---

## 0. 개념 정리 — 등장인물 넷

이 문서를 읽으려면 아래 넷의 구분이 필요하다. 문제도 해법도 전부 이 넷의 **어긋남**에 관한 것이다.

| # | 무엇 | 어디에 있나 | 커밋되나 |
|---|---|---|---|
| ① | **스키마 파일** `be/prisma/schema.prisma` | 저장소 | ✅ |
| ② | **마이그레이션 SQL** `be/prisma/migrations/*/migration.sql` | 저장소 | ✅ |
| ③ | **실제 DB** (테이블·데이터) | Docker 컨테이너 `localhost:5442` | ❌ 각자 로컬 |
| ④ | **생성 클라이언트** `be/src/generated/prisma` | 각자 디스크 (1.4MB TypeScript) | ❌ `.gitignore` |

④는 DB 가 아니다. `prisma.user.findMany()` 를 쓸 때 `user` 에 어떤 필드가 있는지 알려주는
**타입 정의와 쿼리 코드**다. 데이터는 들어 있지 않다.

`git pull` 은 **①②만 갱신한다.** ③④는 각자 로컬에 있으므로 그대로 남는다.

### 명령 세 개

| 명령 | 하는 일 | DB 접속 | 누가 쓰나 |
|---|---|---|---|
| `prisma generate` | ①을 읽어 ④를 만든다 | **불필요** | 모두 |
| `prisma migrate dev` | ①과 ③을 비교해 **②를 만들고** ③에 적용하고 ④까지 만든다 | 필요 | 스키마를 **고친** 사람 |
| `prisma migrate deploy` | ②를 읽어 ③에 **적용만** 한다 | 필요 | 스키마를 **받은** 사람 |

`migrate deploy` 의 판단 근거는 DB 안의 `_prisma_migrations` 테이블이다. "여기까지 적용했다"가
거기 기록되어 있고, 기록에 없는 파일만 이름 순서대로 실행한다.

### 왜 기동 훅에는 `deploy` 만 들어가나

훅은 팀원 전원의 컴퓨터에서 **자동으로** 돈다. 자동 실행에서 두 명령의 성질이 정반대다.

| 성질 | `migrate dev` | `migrate deploy` |
|---|---|---|
| 질문을 하나 | 한다 (마이그레이션 이름) | **안 한다** |
| DB 를 리셋하나 | **할 수 있다** (drift 감지 시 `All data will be lost` 프롬프트) | **절대 안 한다** |
| 파일을 만드나 | 만든다 | **안 만든다** |
| 셰도우 DB | 필요 | **불필요** |

두 번째가 결정적이다. `pnpm dev` 안에서 리셋 프롬프트가 튀어나오면, 무심코 엔터 친 사람의 로컬 DB 가
통째로 날아간다. **그래서 훅에는 `deploy` 만 넣었고, `migrate dev`(= `pnpm migrate`)는 그대로 수동이다.**

### 이 티켓이 잡은 실패 모드

`generate` 는 **③을 보지 않는다.** ①만 보고 ④를 만든다. 그래서 이런 상태가 성립한다.

```text
① 스키마     : tokenVersion 있음   (git pull 로 최신)
④ 클라이언트 : tokenVersion 있음   (①에서 생성 — 타입체크 통과!)
③ 실제 DB    : tokenVersion 없음   (migrate deploy 를 안 돌림)
```

TypeScript 는 불평하지 않는다. ④가 ①과 일치하니까. **컴파일도 되고 서버도 정상적으로 뜬다.**
그 API 를 실제로 호출하는 순간에야 Postgres 가 `column ... does not exist` 를 던진다.
단위 테스트도 전부 통과한다 — Prisma 를 목으로 갈아끼우므로 ③을 보지 않기 때문이다.
실 DB 에 붙는 통합·e2e 만 터진다.

---

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일

```text
be/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   ├── seed.ts
│   └── db-sync.mts        ← 신규 (136줄). 동기화 한 번을 담당한다
└── package.json           ← 수정. start:dev · test:e2e · lint 글롭

docs/
└── SETUP.md               ← 수정. Node 하한 명시, 6·7절 수동 절차 제거
```

새 의존성은 없다. `dotenv` 는 이미 `be` 의 devDependency 였고 나머지는 Node 표준 모듈이다.

### 1-2. 흐름 — 전후 비교

**전**

```text
pnpm dev
  └─ pnpm --filter be start:dev
      └─ nest start --watch          ← ③④를 맞추는 단계가 없다
```

**후**

```text
pnpm dev
  └─ pnpm --filter be start:dev
      └─ node prisma/db-sync.mts  &&  nest start --watch
         └────────┬─────────────┘    └┬┘
                  │                   └ 앞이 성공(exit 0)해야 실행된다
                  │
                  ├ ① .env 로드          → DATABASE_URL 확보
                  ├ ② TCP 연결 확인      → 실패하면 pnpm infra:up 안내 후 exit 1
                  ├ ③ migrate deploy     → 실제 DB 를 맞춘다
                  └ ④ generate           → 생성 클라이언트를 맞춘다
```

`test:e2e` 도 같은 스크립트를 쓰되 `.env.test` 를 넘겨 **5443** 을 향한다.

### 1-3. 어느 명령이 무엇을 보장하나

| 명령 | 대상 DB | 전에는 | 후에는 |
|---|---|---|---|
| `pnpm dev` | 5442 (`app`) | 사람이 `migrate dev` 를 기억해야 했다 | 자동 |
| `pnpm --filter be test:e2e` | 5443 (`app_test`) | `$env:DATABASE_URL` 주입 + `migrate deploy` 수동 | 자동 |
| `pnpm test` | 5443 | 위와 같음 (마지막에 `test:e2e` 를 부른다) | 자동 |
| `pnpm migrate` | 5442 | 스키마를 고칠 때 쓴다 | **그대로** (의도적으로 수동) |

---

## 2. 코드

### 2-1. `be/prisma/db-sync.mts` (신규)

세 단계다. 실패는 전부 종료 코드 1 로 끝나므로 `&&` 뒤가 실행되지 않는다.

#### ① env 로드 — 셸 값이 항상 이긴다

```typescript
config({ path: envFile, quiet: true });
```

`dotenv` 는 **이미 설정된 환경변수를 덮지 않는다.** 이게 이 스크립트에서 가장 중요한 성질이다.

- `be/.env` 는 커밋되지 않으므로 **CI 서버에는 그 파일이 없다.** Jenkins 는 `DATABASE_URL` 을
  환경변수로 주입한다 (`Jenkinsfile.be.ci`, `localhost:5432`).
- 만약 `.env.test`(5443)가 그 값을 덮으면, CI 는 존재하지 않는 5443 에 붙으려다 **통째로 깨진다.**

`be/test/setup-env.ts` 가 이미 같은 규칙을 쓰고 있다. 그 규약을 그대로 따랐다.

#### ② 연결 확인 — 완료 기준 4

```typescript
function probe(host: string, port: number): Promise<boolean> {
  const socket = createConnection({ host, port });
  socket.setTimeout(PROBE_TIMEOUT_MS);   // 1500ms
  socket.once('connect', () => finish(true));
  socket.once('timeout', () => finish(false));
  socket.once('error', () => finish(false));
}
```

포트가 열려 있는지만 본다. 인증도 쿼리도 하지 않는다 — 컨테이너 생사만 가리면 되기 때문이다.

Prisma 도 `P1001: Can't reach database server` 로 알려 주지만 **무엇을 하라는 말이 없다.**
Prisma 는 이 저장소에 `pnpm infra:up` 이라는 명령이 있다는 걸 모른다. 그 한 줄을 위해 먼저 본다.

```text
✖ DB 에 연결할 수 없다 — localhost:5442 (be/.env 의 DATABASE_URL)
  컨테이너가 꺼져 있을 가능성이 높다. 먼저 실행:

      pnpm infra:up
```

부수 효과로 **실패가 빨라진다.** Prisma 는 재시도하느라 수 초를 쓰지만 이 확인은 0.12초에 끝난다.

#### ③ 동기화 — prisma 실행 파일을 cwd 기준으로 찾는다

```typescript
const PRISMA_BIN =
  process.platform === 'win32'
    ? 'node_modules\\.bin\\prisma.CMD'
    : 'node_modules/.bin/prisma';
```

처음에는 `spawnSync('prisma', ...)` 로 **PATH 에 기댔다.** pnpm 이 스크립트를 돌릴 때
`node_modules/.bin` 을 PATH 에 넣어 주므로 `pnpm dev` 경로에서는 문제가 없다. 그런데 셸에서
`node prisma/db-sync.mts` 로 직접 부르면 이렇게 끝났다.

```text
'prisma' is not recognized as an internal or external command,
```

검증 중에 실제로 이 함정에 빠져서, **cwd(= `be/`) 기준 상대 경로**로 바꿨다. 상대 경로라
저장소 경로에 공백이 있어도 따옴표 문제가 생기지 않는다. `pnpm i` 를 안 한 경우를 위해
`existsSync` 확인도 함께 둔다.

```typescript
runPrisma(['migrate', 'deploy'], databaseUrl);   // ③ 실제 DB
runPrisma(['generate'], databaseUrl);            // ④ 생성 클라이언트
```

둘은 **대상이 다르므로 어느 하나로 갈음할 수 없다.** `generate` 는 스키마만 읽으므로 캐시를
넣을 수도 있었지만 넣지 않았다 — 1.3초를 아끼려고 캐시가 틀리는 경우를 만들면, 이 티켓이
없애려는 사고가 그대로 돌아온다 (mtime 은 브랜치 전환·stash·파일 복사에서 역전될 수 있다).

### 2-2. `be/package.json` (수정)

```diff
- "start:dev": "nest start --watch",
+ "start:dev": "node prisma/db-sync.mts && nest start --watch",

- "test:e2e": "jest --config ./test/jest-e2e.json"
+ "test:e2e": "node prisma/db-sync.mts .env.test && jest --config ./test/jest-e2e.json"

- "lint":     "eslint \"{src,apps,libs,test,prisma}/**/*.ts\"",
- "lint:fix": "eslint \"{src,apps,libs,test,prisma}/**/*.ts\" --fix",
+ "lint":     "eslint \"{src,apps,libs,test,prisma}/**/*.{ts,mts}\"",
+ "lint:fix": "eslint \"{src,apps,libs,test,prisma}/**/*.{ts,mts}\" --fix",
```

루트 `package.json` 은 **손대지 않았다.** `pnpm dev` 가 `pnpm --filter be start:dev` 를 부르고,
루트 `pnpm test` 가 `pnpm --filter be test:e2e` 를 부르기 때문이다. `be` 쪽에 걸면
`pnpm --filter be start:dev` 를 직접 치는 사람도 함께 보호된다.

### 2-3. 왜 `.mts` 인가 — 세 번의 선택

| 선택지 | 기동 비용 | lint | typecheck | 탈락 이유 |
|---|---:|---|---|---|
| `be/scripts/db-sync.mjs` | 60ms | ✗ | ✗ | 검사 사각지대 |
| `be/prisma/db-sync.ts` + `ts-node` | 730ms | ✅ | ✅ | 매 기동 0.7초 |
| `be/prisma/db-sync.ts` + `node` | 78ms | ✅ | ✅ | **경고**(아래) |
| **`be/prisma/db-sync.mts` + `node`** | **78ms** | ✅ | ✅ | — 채택 |

**위치를 `be/prisma/` 로 잡은 이유**: 그 폴더가 이미 lint 글롭과 `tsconfig.json` 의 `include` 에
들어 있고(`tsconfig.build.json` 은 반대로 `exclude` 하므로 `dist` 에 섞이지 않는다),
`seed.ts` 라는 선례가 있다. 새 폴더를 만들 이유가 없었다.

**확장자를 `.mts` 로 잡은 이유**: Node 22.18+ 는 `.ts` 를 그대로 실행하지만, 확장자가 `.ts` 면
모듈 종류가 불분명해서 매 기동마다 이 경고가 나온다.

```text
[MODULE_TYPELESS_PACKAGE_JSON] Warning: ... doesn't parse as CommonJS.
Reparsing as ES module ... This incurs a performance overhead.
To eliminate this warning, add "type": "module" to ...\be\package.json
```

마지막 줄이 문제다. **팀원이 이 안내를 따르면 NestJS 앱이 통째로 깨진다.** 매 기동마다 위험한
조언을 출력할 수는 없어서 `.mts` 로 모듈 종류를 못 박았다.

**확장자를 바꾸면 검사 사각지대가 다시 생기지 않나** — 그래서 lint 글롭에 `mts` 를 함께 더했다.
typecheck 는 손댈 것이 없었다. `tsconfig.json` 의 `include` 가 확장자가 아니라 **디렉터리**
(`["src", "test", "prisma"]`)로 잡혀 있어서 `.mts` 를 자동으로 포함하기 때문이다.

세 가지를 실제로 확인했다.

| 확인할 것 | 방법 | 결과 |
|---|---|---|
| typecheck 가 이 파일을 본다 | 실제 작업 중 top-level `await` 를 썼더니 | `prisma/db-sync.mts(136,1): error TS1378` ✅ |
| lint 가 이 파일을 본다 | 포맷 전 `pnpm lint` | `prettier/prettier` 오류가 파일명과 함께 보고됨 ✅ |
| **타입 인식** lint 규칙까지 붙는다 | `await 1;` 을 임시로 심고 lint | `@typescript-eslint/await-thenable` 이 잡음 ✅ |

세 번째가 중요하다. `await-thenable` 은 `1` 이 Thenable 이 아니라는 것을 **타입 정보로만** 알 수
있는 규칙이다. 이게 동작한다는 것은 `recommendedTypeChecked` 전체가 `.mts` 에도 적용된다는 뜻이다.

### 2-4. `docs/SETUP.md` (수정)

- 사전 준비물의 Node 버전을 `22.x` → **`22.18 이상의 22.x`** 로 고치고, 왜 그런지와 낮은 버전에서
  나는 증상(`SyntaxError: Unexpected token ':'`)을 적었다
- 6절 "마이그레이션 및 기동" → **"기동"**. `migrate dev` 수동 실행을 지우고, DB 가 꺼졌을 때 나오는
  메시지를 실물로 실었다. `migrate dev` 는 "스키마를 직접 바꿀 때만" 이라는 안내로 남겼다
- 7절 "테스트 DB 준비 (최초 1회)" → **"테스트"**. `$env:DATABASE_URL` 주입 절차를 지웠다
- 5절(셰도우 DB)은 **그대로 뒀다.** `migrate dev` 전용이라 기동 훅과 무관하다

---

## 3. 검증 결과

전부 실제로 실행한 것이다. 환경: Node 22.23.2 · Windows 11 · pnpm 10.34.5.

### 3-1. 완료 기준별

| # | 완료 기준 | 결과 |
|---|---|---|
| 1 | `pnpm dev` 가 마이그레이션 적용과 클라이언트 생성을 먼저 수행 | ✅ 3-2 |
| 2 | 스키마가 바뀐 브랜치를 받아 `pnpm dev` 만 쳐도 정상 기동 | ✅ 3-2 |
| 3 | e2e 용 테스트 DB(5443)도 같은 방식으로 맞춰짐 | ✅ 3-3 |
| 4 | DB 컨테이너가 꺼져 있을 때 원인을 알 수 있는 메시지로 멈춤 | ✅ 3-4 |
| 5 | 기동 시간 증가를 실측으로 남김 | ✅ 3-6 |

### 3-2. 완료 기준 1·2 — 스키마가 바뀐 브랜치 재현

개발 DB(5442)에서 마지막 마이그레이션을 **실제로 되돌려** "받기만 하고 아직 적용 안 한 상태"를
만들었다. `pending_event_metadata` 는 행이 0개임을 먼저 확인했다.

```sql
DROP INDEX IF EXISTS "pending_event_metadata_metadataHash_key";
ALTER TABLE "pending_event_metadata" DROP COLUMN IF EXISTS "category";
ALTER TABLE "pending_event_metadata" DROP COLUMN IF EXISTS "metadataHash";
ALTER TABLE "pending_event_metadata" ALTER COLUMN "chainEventId" SET NOT NULL;
DELETE FROM _prisma_migrations WHERE migration_name = '20260902174612_pending_metadata_hash_category';
```

`be/src/generated/prisma` 도 통째로 지웠다. 그 상태에서 **`pnpm dev` 만** 실행한 결과:

```text
> node prisma/db-sync.mts && nest start --watch

Datasource "db": PostgreSQL database "app", schema "public" at "localhost:5442"
5 migrations found in prisma/migrations
Applying migration `20260902174612_pending_metadata_hash_category`
All migrations have been successfully applied.
✔ Generated Prisma Client (7.9.1) to .\src\generated\prisma in 106ms

[11:18:18] Found 0 errors. Watching for file changes.
[Nest] LOG [RouterExplorer] Mapped {/api/v1/admin/betting-events, POST} route
[Nest] LOG [NestApplication] Nest application successfully started
```

동기화 출력이 **Nest 배너보다 먼저** 나왔고, 컴파일 오류 0, 서버 정상 기동. 이후 DB 를 다시 조회해
`category`·`metadataHash` 컬럼과 `_prisma_migrations` 5행이 복구된 것을 확인했다.

### 3-3. 완료 기준 3 — 테스트 DB(5443)

3-4 의 `pnpm infra:down` 으로 테스트 DB 가 **통째로 비워진 상태**에서 시작했다
(`db-test` 에는 볼륨이 없어서 컨테이너를 내리면 데이터가 사라진다 — 이 사실 자체가 그동안
수동 절차를 자주 놓치게 만든 원인이었다).

```powershell
pnpm --filter be test:e2e
```

```text
> node prisma/db-sync.mts .env.test && jest --config ./test/jest-e2e.json

Datasource "db": PostgreSQL database "app_test", schema "public" at "localhost:5443"
Applying migration `20260826080647_init_ledger`
... (5건 전부)
Test Suites: 12 passed, 12 total
Tests:       6 todo, 199 passed, 205 total
Time:        16.291 s
```

`$env:DATABASE_URL` 을 손으로 넣지 않았다.

**CI 무회귀도 확인했다.** 셸에 값을 주입하고 `.env.test` 를 인자로 넘겨, 셸 값이 이기는지 봤다.

```powershell
$env:DATABASE_URL = "postgresql://dev:dev@localhost:5442/app"
node prisma/db-sync.mts .env.test
# → Datasource "db": PostgreSQL database "app" ... at "localhost:5442"   (셸 승 ✅)
```

여기서 `.env.test` 의 5443 이 이겼다면 Jenkins(5432)가 깨졌을 것이다.

### 3-4. 완료 기준 4 — DB 가 꺼졌을 때

```powershell
pnpm infra:down
pnpm dev
```

```text
> node prisma/db-sync.mts && nest start --watch

✖ DB 에 연결할 수 없다 — localhost:5442 (be/.env 의 DATABASE_URL)
  컨테이너가 꺼져 있을 가능성이 높다. 먼저 실행:

      pnpm infra:up

 ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  be@0.0.1 start:dev
Exit status 1
```

종료 코드 1, **Nest 는 시작조차 하지 않았다.** 전체 992ms 만에 끝났다.

### 3-5. 회귀

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ `packages/shared` · `be` 둘 다 Done |
| `pnpm typecheck` | ✅ shared · contracts · fe · be 전부 Done |
| `pnpm test` | ✅ shared 50 · contracts 101 · be 단위 353 · be e2e 205(199 passed, 6 todo) |

`pnpm typecheck` 는 **한 번 실패했고 그게 이 배치의 값을 증명했다.** 처음에 top-level `await` 를
썼는데 `tsconfig.json` 의 `module: "commonjs"` 아래에서는 금지(TS1378)라 걸렸다.
검사 대상 밖인 `.mjs` 였다면 그대로 커밋됐을 것이다. `main().catch(...)` 로 고쳤다.

### 3-6. 완료 기준 5 — 기동 시간 실측

`Measure-Command` 로 3회씩 측정했다. 5442·5443 모두 `Database schema is up to date!` 인
상태(= 적용할 것이 없는 평상시 경우)다.

**추가되는 비용 — `db-sync` 전체**

| 경로 | 1회 | 2회 | 3회 |
|---|---:|---:|---:|
| 개발 DB (`.env`, 5442) | 2,679 ms | 2,690 ms | 2,700 ms |
| 테스트 DB (`.env.test`, 5443) | 3,048 ms | 2,687 ms | 2,710 ms |
| **DB 가 꺼졌을 때 (중단까지)** | **123 ms** | **120 ms** | **121 ms** |

**내역**

| 구성 요소 | 1회 | 2회 | 3회 |
|---|---:|---:|---:|
| `prisma migrate deploy` (적용분 없음) | 1,260 ms | 1,234 ms | 1,233 ms |
| `prisma generate` | 1,330 ms | 1,295 ms | 1,315 ms |
| Node 기동 (`.ts` 타입 스트리핑) | 82 ms | 76 ms | 78 ms |
| *(참고)* `ts-node` 기동 — 채택하지 않음 | 11,790 ms | 729 ms | 741 ms |

**결론: `pnpm dev` 한 번에 약 2.7초.** 비용의 94%가 Prisma CLI 두 번이고, 스크립트 자체는 0.08초다.

**`--watch` 재시작에는 이 비용이 붙지 않는다.** 훅은 `nest start` 전에 딱 한 번 돌고, 이후 파일
저장에 따른 재시작은 nest 내부에서 일어난다. 즉 비용은 `pnpm dev` 를 **새로 치는 횟수** × 2.7초다.

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. Node 22.18 미만에서는 안내 없이 깨진다

`.mts` 를 `node` 로 직접 실행하는 것은 Node 22.18 부터 가능하다. 그보다 낮은 22.x 에서는
`pnpm dev` 가 이렇게 멈춘다.

```text
SyntaxError: Unexpected token ':'
```

**이 실패는 우리 코드가 실행되기 전에 일어나므로 친절한 메시지를 붙일 방법이 없다.**
`docs/SETUP.md` 에 하한과 증상을 적어 두는 것으로 덮었다.

`.nvmrc` 는 `22` 그대로 두었다 — Node 하한을 올리는 것은 FE·AI 를 포함한 전 파트에 영향이 가므로
별도 티켓 사안이다. `fnm install 22` 는 최신 22.x(현재 22.23.2)를 설치하므로 새로 세팅하는
사람에게는 문제가 없고, 위험은 예전에 낮은 버전을 고정해 둔 사람에게만 있다.

### 4-2. CI 빌드마다 약 2.7초가 더 든다

`Jenkinsfile.be.ci` 는 이미 `prisma migrate deploy` 와 `pnpm generate` 를 돌린 뒤 `test:e2e` 를
부른다. 훅이 붙었으므로 **이미 적용된 상태를 한 번 더 확인**하게 된다.

CI 스크립트를 고쳐 중복을 없앨 수도 있었지만 하지 않았다. 이 티켓의 범위는 "로컬만 자동"이고,
CI 를 건드리면 다른 파트의 파이프라인에 손을 대게 된다. **다른 파트의 CI 시간에 닿는 결정이므로
MR 설명에 명시한다.**

### 4-3. 마이그레이션이 반쯤 적용된 DB 는 `pnpm dev` 로 복구되지 않는다

검증 중에 실수로 만든 상태다 — `_prisma_migrations` 의 기록만 지우고 컬럼은 남아 있으면,
`migrate deploy` 가 이미 있는 컬럼을 다시 만들려다 실패한다. 그러면 `&&` 때문에 서버도 안 뜬다.

이건 손으로 DB 를 건드린 경우에만 생기고, 정상적인 `git pull` 로는 발생하지 않는다.
복구는 `prisma migrate resolve --applied <이름>` 이다. 이 안내를 스크립트에 넣지는 않았다 —
드문 데다 상황마다 처방이 달라서, 잘못된 안내가 오히려 해롭다고 판단했다.

### 4-4. 넣지 않기로 한 것

| | 판단 |
|---|---|
| `generate` mtime 캐시 | 1.3초를 아끼려고 캐시가 틀리는 경우를 만들면 이 티켓이 없애려는 사고가 돌아온다 |
| `SKIP_DB_SYNC` 탈출구 | DB 없이 서버만 띄우던 사용 사례가 실제로 없다. 탈출구가 있으면 에러를 읽지 않고 반사적으로 붙이게 된다 |
| 셰도우 DB 자동 생성 | `migrate dev` 전용이라 기동 훅과 무관하다. `docs/SETUP.md` 5절의 최초 1회 절차로 남겼다 |
| `generated/` 커밋 | 생성물이고, `.gitignore` 정책 변경은 별건이다 |

### 4-5. 실행하지 못한 검증

- **다른 팀원의 컴퓨터에서 확인하지 못했다.** macOS·Linux 경로(`node_modules/bin/prisma`,
  타입 스트리핑, 줄바꿈)는 코드상 분기해 두었으나 실측하지 못했다. 특히 **Windows 외 OS 에서
  한 번도 돌려보지 못했다.**
- **CI 에서의 동작을 확인하지 못했다.** 셸 주입이 `.env.test` 를 이기는 것은 로컬에서 모사해
  확인했지만, Jenkins 파이프라인 자체는 이 브랜치가 아직 돌지 않았다. MR 후 CI 결과로 확인해야 한다.
- **`.nvmrc` 를 22.18 로 올릴지**는 결론을 내지 않았다. 별도 티켓으로 논의가 필요하다.
