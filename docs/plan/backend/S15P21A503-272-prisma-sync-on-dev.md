# [S15P21A503-272] 로컬 개발 서버 기동 시 Prisma 스키마 동기화 자동화 — 계획

| | |
|---|---|
| **티켓** | [S15P21A503-272](https://ssafy.atlassian.net/browse/S15P21A503-272) — `[BE] 로컬 개발 서버 기동 시 Prisma 스키마 동기화 자동화` |
| **브랜치** | `chore/S15P21A503-272-prisma-sync-on-dev` |
| **상위 에픽** | `S15P21A503-2` `[DEV] 개발 관련 기본 세팅 준비` |
| **담당** | 조은진 · Medium · `BE` |

**완료 기준** (티켓 원문)

1. `pnpm dev` 가 미적용 마이그레이션 적용과 클라이언트 생성을 먼저 수행한다
2. 스키마가 바뀐 브랜치를 받아 `pnpm dev` 만 쳐도 서버가 정상 기동한다
3. e2e 용 테스트 DB(5443)도 같은 방식으로 맞춰진다
4. DB 컨테이너가 꺼져 있을 때 원인을 알 수 있는 메시지로 멈춘다
5. 기동 시간 증가를 결과 문서에 실측으로 남긴다

---

## 0. 개념 정리 — 등장인물 넷

이 문서 전체가 아래 네 가지의 **어긋남**에 관한 이야기다. 먼저 이것부터 구분해야 한다.

| # | 무엇 | 어디에 있나 | 커밋되나 |
|---|---|---|---|
| ① | **스키마 파일** `be/prisma/schema.prisma` | 저장소 | ✅ |
| ② | **마이그레이션 SQL** `be/prisma/migrations/*/migration.sql` | 저장소 | ✅ |
| ③ | **실제 DB** (테이블·데이터) | Docker 컨테이너 `localhost:5442` | ❌ 각자 로컬 |
| ④ | **생성 클라이언트** `be/src/generated/prisma` | 각자 디스크 (1.4MB TypeScript) | ❌ `.gitignore` |

④는 DB가 아니다. **`prisma.user.findMany()` 를 쓸 때 `user` 에 어떤 필드가 있는지 알려주는 타입 정의와 쿼리 코드**다. 데이터는 들어 있지 않다.

`git pull` 을 하면 **①②만 갱신된다.** ③④는 각자 로컬에 있어서 그대로 남는다.

```text
git pull  →  ① 스키마 최신     ② 마이그레이션 파일 최신
             ③ 내 DB 옛날 ✗    ④ 내 클라이언트 옛날 ✗
```

### 명령 세 개가 각각 무엇을 하나

| 명령 | 하는 일 | DB 접속 | 누가 쓰나 |
|---|---|---|---|
| `prisma generate` | ①을 읽어 ④를 만든다 | **불필요** | 모두 |
| `prisma migrate dev` | ①과 ③을 비교해 **②를 만들고** ③에 적용하고 ④까지 만든다 | 필요 | **스키마를 고친 사람** |
| `prisma migrate deploy` | ②를 읽어 ③에 **적용만** 한다 | 필요 | **스키마를 받은 사람** |

`migrate deploy` 의 판단 근거는 DB 안의 **`_prisma_migrations`** 라는 관리용 테이블이다. "나는 여기까지 적용했다"가 거기 기록되어 있다.

```text
② 저장소의 마이그레이션 파일        ③ 내 DB 의 _prisma_migrations 기록
   20260826080647_init_ledger          20260826080647_init_ledger      ✔
   20260827011722_demo_item…           20260827011722_demo_item…       ✔
   20260831060349_erd_v43              20260831060349_erd_v43          ✔
   20260901072209_user_token…          ← 없음
   20260902174612_pending_meta…        ← 없음

deploy 가 하는 일: 기록에 없는 2개만, 이름 순서대로, SQL 그대로 실행하고 기록에 추가한다
```

### 왜 기동 훅에는 `deploy` 만 넣을 수 있나

훅에 넣는다는 것은 **팀원 전원의 컴퓨터에서 자동으로 실행된다**는 뜻이다. 자동 실행에서 문제가 되는 성질이 셋인데, 두 명령이 정반대다.

| 성질 | `migrate dev` | `migrate deploy` | 자동 실행에서 왜 문제인가 |
|---|---|---|---|
| 질문을 하나 | 한다 (마이그레이션 이름) | **안 한다** | 프롬프트에서 멈추면 서버가 안 뜬다 |
| DB 를 리셋하나 | **할 수 있다** | **절대 안 한다** | 남의 로컬 데이터가 날아간다 |
| 파일을 만드나 | 만든다 | **안 만든다** | 컴퓨터마다 제각각인 마이그레이션이 생긴다 |
| 셰도우 DB | 필요 | **불필요** | 최초 1회 수동 준비가 또 필요해진다 |

두 번째가 결정적이다. `migrate dev` 는 DB 상태가 마이그레이션 이력과 안 맞으면(drift) 이렇게 묻는다.

```text
? We need to reset the "public" schema at "localhost:5442"
  Do you want to continue? All data will be lost. › (y/N)
```

`pnpm dev` 안에서 이게 자동으로 튀어나오면, 무심코 엔터 친 사람의 로컬 DB가 통째로 날아간다.
**그래서 훅에는 `deploy` 만 넣고, `migrate dev` 는 계속 사람이 `pnpm migrate` 로 직접 친다.**

### 셰도우 DB (`prisma_shadow`) 는 왜 있나

`migrate dev` 가 새 마이그레이션을 만들려면 두 가지를 비교해야 한다.

```text
(A) 마이그레이션 파일을 처음부터 전부 실행하면 나오는 스키마
(B) 지금 schema.prisma 가 원한다고 적혀 있는 스키마
(B) − (A) = 새로 만들 migration.sql
```

(A)를 알려면 실제로 실행해봐야 하는데, 개발 DB에서 하면 데이터가 날아간다. 그래서 같은 서버(5442) 안에 **빈 DB를 하나 더 두고** 거기서 실행한다. 그게 `prisma_shadow` 다.

`migrate deploy` 는 이 계산을 하지 않으므로 셰도우가 필요 없다. 위 표의 마지막 줄이 이 얘기다.

### 이 티켓이 잡으려는 실패 모드

`generate` 는 **③을 보지 않는다.** ①만 보고 ④를 만든다. 그래서 이런 상태가 만들어질 수 있다.

```text
① 스키마     : tokenVersion 있음   (git pull 로 최신)
④ 클라이언트 : tokenVersion 있음   (①에서 생성 — 타입체크 통과!)
③ 실제 DB    : tokenVersion 없음   (migrate deploy 를 안 돌림)
```

TypeScript는 아무 불평도 하지 않는다. ④가 ①과 일치하니까. **컴파일도 되고 서버도 정상적으로 뜬다.**
그리고 그 API를 실제로 호출하는 순간에야 Postgres가 `column "tokenVersion" does not exist` 를 던진다.

같은 이유로 **단위 테스트도 전부 통과한다.** 단위 테스트는 Prisma를 목(mock)으로 갈아끼우므로 ③을 보지 않는다
(`be/src/modules/users/users.service.spec.ts` 참고). 실 DB에 붙는 통합·e2e만 터진다.

---

## 1. 왜 이 작업이 필요한가

③과 ④를 맞추는 일이 지금은 **전부 수동**이다. 그래서 스키마를 바꾼 사람이 팀에 "migrate deploy 랑
generate 돌려 주세요" 라고 공지해야 하고, 공지를 놓친 사람은 위 §0 마지막의 실패 모드를 밟는다.

```text
git pull  →  pnpm dev  →  서버가 "정상적으로" 뜬다   ← 여기서 아무 경고가 없다
          →  그 API 를 호출하는 순간 "column does not exist"
          →  타입체크도 통과했는데 왜 터지는지 판단하는 데 시간이 든다
```

같은 일이 자동화되어 있는 곳과 비교하면 로컬만 비어 있다.

| 환경 | ③ 마이그레이션 | ④ 클라이언트 | 근거 |
|---|---|---|---|
| CI (Jenkins) | 자동 | 자동 | `Jenkinsfile.be.ci` 63행 · `run-ci.sh` 의 `pnpm generate` |
| dev 배포 | 자동 | 자동 | 이미지 빌드 파이프라인 |
| **로컬** | **수동** | **수동** | `docs/SETUP.md` 6·7절 — 사람이 기억해야 한다 |

S15P21A503-177 에서 실제로 이 문제가 드러났고, `docs/result/backend/S15P21A503-170-login-logout.md`
408행에도 같은 사고(테스트 DB 5443 에 `users.tokenVersion` 이 없어 e2e 실패)가 기록되어 있다.
한 번이 아니라 반복되는 사고다.

## 2. 현재 상태

### 2-1. 지금 있는 것

```text
package.json (루트)
  "dev"      : pnpm --filter be start:dev          ← deploy·generate 없음
  "migrate"  : prisma migrate dev                  ← 수동, 대화형 (그대로 둔다)
  "generate" : prisma generate                     ← 수동
  "test"     : … && pnpm --filter be test:e2e      ← deploy·generate 없음

be/package.json
  "start:dev": nest start --watch                  ← deploy·generate 없음
  "test:e2e" : jest --config ./test/jest-e2e.json  ← deploy·generate 없음
  "seed"     : ts-node prisma/seed.ts              ← prisma/ 에 스크립트가 사는 선례

be/prisma.config.ts        Prisma CLI 의 설정 파일
  import "dotenv/config"   → be/.env 를 process.env 에 싣는다 (이미 있는 값은 덮지 않는다)
  datasource.url                = process.env.DATABASE_URL
  datasource.shadowDatabaseUrl  = process.env.SHADOW_DATABASE_URL

be/.env       DATABASE_URL = postgresql://dev:dev@localhost:5442/app       (개발용, 커밋 안 됨)
be/.env.test  DATABASE_URL = postgresql://test:test@localhost:5443/app_test (테스트용, 커밋됨)

infra/docker-compose.yml
  db      → "5442:5432"   내 컴퓨터 5442 → 컨테이너 안 5432
  db-test → "5443:5432"
```

### 2-2. 없는 것

- `pnpm dev` 앞단에서 ③④를 맞춰 주는 단계
- `test:e2e` 앞단에서 5443 을 맞춰 주는 단계 — 지금은 `docs/SETUP.md` 7절대로
  `$env:DATABASE_URL` 을 손으로 주입하고 `migrate deploy` 를 한 번 쳐 줘야 한다
- DB 가 꺼져 있을 때 **무엇을 하라고** 알려 주는 메시지. 지금은 Prisma 의
  `P1001: Can't reach database server at localhost:5442` 만 나온다 (원인은 맞지만
  `pnpm infra:up` 을 치라는 안내가 없다)

## 3. 무엇을 할 것인가

### 3-1. `be/prisma/db-sync.ts` — 신규 (약 60줄)

동기화 한 번을 담당하는 단일 스크립트다. 인자로 **어떤 env 파일을 읽을지**만 받는다.

```text
node prisma/db-sync.ts            → be/.env      (개발 DB 5442)
node prisma/db-sync.ts .env.test  → be/.env.test (테스트 DB 5443)
```

하는 일은 순서대로 세 가지다.

| 단계 | 내용 | 실패하면 |
|---|---|---|
| ① env 로드 | `dotenv` 로 지정 파일을 읽어 `DATABASE_URL` 을 얻는다. **이미 프로세스에 설정된 값은 덮지 않는다** | `DATABASE_URL` 이 없으면 "`be/.env` 를 만들어라" 안내 후 exit 1 |
| ② 연결 확인 | URL 에서 host·port 를 뽑아 `node:net` 으로 1.5초 TCP 접속을 시도한다 | 아래 메시지를 찍고 exit 1 |
| ③ 동기화 | `prisma migrate deploy` → `prisma generate` 를 차례로 실행한다 (stdio 상속, 자식 env 에 `DATABASE_URL` 명시) | 자식의 종료 코드를 그대로 전파한다 |

②에서 찍을 메시지 (완료 기준 4):

```text
✖ DB 에 연결할 수 없다 — localhost:5442 (be/.env 의 DATABASE_URL)
  컨테이너가 꺼져 있을 가능성이 높다. 먼저 실행:

      pnpm infra:up
```

**새 의존성은 없다.** `dotenv` 는 이미 `be` 의 devDependency 이고 나머지는 Node 표준 모듈이다.

#### 왜 `be/prisma/` 에 `.ts` 로 두나

| | lint 대상 | typecheck 대상 | 빌드 산출물 |
|---|---|---|---|
| 글롭·설정 | `{src,apps,libs,test,prisma}/**/*.ts` | `include: ["src","test","prisma"]` | `tsconfig.build.json` 이 `prisma` 를 **exclude** |
| `be/prisma/db-sync.ts` | ✅ 포함 | ✅ 포함 | ✅ `dist` 에 안 들어감 |

새 폴더를 만들지 않고, 선례(`be/prisma/seed.ts`)를 따르며, **lint·typecheck 사각지대가 생기지 않는다.**
사각지대의 실제 위험은 정상 경로가 아니라 **에러 경로**에 있다 — 정상 경로는 매일 실행되어 버그가 즉시
드러나지만, "DB 가 꺼진 경로" 는 몇 주에 한 번 밟는다. 그 경로의 변수명 오타 하나가 완료 기준 4를
정면으로 깨뜨린다 (친절한 안내 대신 `ReferenceError` 가 뜬다).

#### 왜 `ts-node` 가 아니라 `node` 로 직접 실행하나

Node 22.18 부터 타입 스트리핑이 기본 활성화되어 `.ts` 를 그대로 실행한다. 실측(§4-1)으로
`ts-node` 는 매 기동 **+730ms**, `node` 직접 실행은 **+78ms** 다.

⚠️ **Node 22.18 미만에서는 `SyntaxError: Unexpected token ':'` 로 깨진다.** 이 실패는 우리 코드가
실행되기 전에 일어나므로 친절한 메시지를 붙일 수 없다. `docs/SETUP.md` 의 Node 설치 안내에
**22.18 이상**을 명시해 덮는다 (3-3). 지금 `.nvmrc` 는 `22` 이고 `fnm install 22` 는 최신 22.x
(현재 22.23.2)를 주므로 새로 세팅하는 사람에게는 문제가 없다.

### 3-2. `be/package.json` — 스크립트 2개 수정

```diff
- "start:dev": "nest start --watch",
+ "start:dev": "node prisma/db-sync.ts && nest start --watch",

- "test:e2e": "jest --config ./test/jest-e2e.json"
+ "test:e2e": "node prisma/db-sync.ts .env.test && jest --config ./test/jest-e2e.json"
```

`&&` 는 **앞이 성공(exit 0)해야 뒤가 실행된다**는 뜻이다. 동기화가 실패하면 서버가 뜨지 않는다 — 완료 기준 4.

루트 `pnpm dev` 는 `pnpm --filter be start:dev` 를 부르므로 **루트 `package.json` 은 손대지 않아도
완료 기준 1·2 가 충족된다.** `be` 쪽에 거는 이유는 `pnpm --filter be start:dev` 를 직접 치는 사람도
함께 보호되기 때문이다. `pnpm test` 도 마지막에 `test:e2e` 를 부르므로 완료 기준 3 이 함께 충족된다.

### 3-3. `docs/SETUP.md` — 절차 갱신

- Node 설치 안내에 **22.18 이상** 명시 (3-1의 타입 스트리핑 요구사항)
- 6절(마이그레이션 및 기동) · 7절(테스트 DB 준비)의 수동 단계를 "자동"으로 갱신
- 5절 셰도우 DB 생성은 `migrate dev` 전용이므로 **그대로 둔다**

### 3-4. 건드리지 않는 것

- `infra/jenkins/*` — CI 는 이미 `migrate deploy` + `generate` 를 명시적으로 돌린다.
  `test:e2e` 에 훅이 붙으면 CI 에서 한 번 더 돌지만 **이미 적용된 상태라 no-op**(§4-1 실측 2.6초)이고,
  CI 스크립트를 고치면 "로컬만 자동" 이라는 이 티켓의 범위를 넘어선다. MR 설명에 이 비용을 명시한다.
- `be/prisma/schema.prisma` · 마이그레이션 파일 — 스키마 변경 없음
- `be/prisma.config.ts` — 읽기만 하고 바꾸지 않는다

## 4. 검증

### 4-1. 착수 전 실측 (기준선)

측정 환경: Node 22.23.2 · Windows 11 · PowerShell `Measure-Command` · 5442·5443 모두
`Database schema is up to date!` 상태(= 적용할 마이그레이션이 없는 no-op 경우).

| | 1회 | 2회 | 3회 |
|---|---:|---:|---:|
| `prisma migrate deploy` (no-op) | 1,260 ms | 1,234 ms | 1,233 ms |
| `prisma generate` | 1,330 ms | 1,295 ms | 1,315 ms |
| **합계 (추가되는 비용)** | **2,590 ms** | **2,529 ms** | **2,548 ms** |
| `node` (빈 `.js`) | 67 ms | 56 ms | 58 ms |
| `node` (빈 `.ts`, 타입 스트리핑) | 82 ms | 76 ms | 78 ms |
| `ts-node` (빈 `.ts`) | 11,790 ms | 729 ms | 741 ms |

`--watch` 재시작에는 이 비용이 붙지 않는다. 훅은 `nest start` **전에 한 번만** 돌고, 이후 파일 저장에
따른 재시작은 nest 내부에서 일어난다. 즉 비용은 `pnpm dev` 를 새로 치는 횟수 × 약 2.6초다.

### 4-2. 완료 기준별 검증

| # | 확인할 것 | 방법 |
|---|---|---|
| 1 | 동기화가 먼저 돈다 | 컨테이너를 띄운 상태에서 `pnpm dev`. `migrate deploy` → `generate` 출력이 Nest 배너보다 **먼저** 나오는지 본다 |
| 2 | 스키마가 바뀐 브랜치 재현 | `be/src/generated/prisma` 를 지우고 `_prisma_migrations` 의 마지막 행을 지운 뒤 `pnpm dev` 만 친다. 서버가 뜨고 해당 컬럼을 쓰는 API 가 200 을 준다 |
| 3 | 5443 동기화 | `db-test` 를 비운 상태에서 `pnpm --filter be test:e2e`. `$env:DATABASE_URL` 을 손으로 넣지 않아도 통과하는지 본다 |
| 4 | **CI 무회귀** | `$env:DATABASE_URL` 을 셸에 주입한 채 `test:e2e` 를 돌려, `.env.test` 가 그 값을 **덮지 않는지** 확인한다. CI(`Jenkinsfile.be.ci`)는 5432 를 주입하므로 여기서 덮으면 CI 가 통째로 깨진다 |
| 5 | DB 꺼짐 | `pnpm infra:down` 후 `pnpm dev`. 3-1 의 메시지가 나오고 exit code 가 1 인지, 그리고 **Nest 가 뜨지 않는지** 본다 |
| 6 | 기동 시간 (완료 기준 5) | `node prisma/db-sync.ts` 단독 실행을 `Measure-Command` 로 3회 재서 4-1 표와 함께 결과 문서에 남긴다 |
| 7 | 회귀 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회. **새 스크립트가 두 검사에 실제로 포함되는지 확인한다** |

## 5. 결정된 사항

착수 전 논의에서 정리된 것들이다. 근거를 남겨 둔다.

| | 결정 | 근거 |
|---|---|---|
| 스크립트 위치·형식 | `be/prisma/db-sync.ts`, `node` 로 직접 실행 | lint·typecheck 사각지대가 없고(에러 경로 보호), `ts-node` 대비 매 기동 −650ms |

### 착수 후 바뀐 것 (구현 중 확인된 사실 반영)

| | 계획 | 실제 | 이유 |
|---|---|---|---|
| 확장자 | `db-sync.ts` | **`db-sync.mts`** | `.ts` 로 실행하면 매 기동마다 `MODULE_TYPELESS_PACKAGE_JSON` 경고가 뜨고, 그 경고가 권하는 해결책(`"type": "module"`)을 따르면 NestJS 앱이 깨진다. lint 글롭에 `mts` 를 더해 검사 범위는 유지했다 |
| prisma 실행 | PATH 에 의존 | **cwd 기준 상대 경로** | 셸에서 직접 부르면 `'prisma' is not recognized` 로 끝났다 (검증 중 실제로 밟았다) |

상세는 결과 문서 §2-3 · §2-1 에 있다.
| `generate` 캐시 | **넣지 않는다.** 매번 실행 | 1.3초를 아끼려고 캐시가 틀리는 경우를 만들면, 이 티켓이 없애려는 사고가 그대로 돌아온다. mtime 은 브랜치 전환·stash·파일 복사에서 역전될 수 있다 |
| `test:e2e` 훅의 CI 비용 | **감수한다** (+2.6초) | CI 전체 대비 무시 가능. 대신 팀원이 가장 자주 치는 `pnpm --filter be test:e2e` 한 줄로 5443 이 맞춰진다. 다른 파트의 CI 시간에 닿는 결정이라 MR 설명에 명시한다 |
| `SKIP_DB_SYNC` 탈출구 | **넣지 않는다** | DB 없이 서버만 띄우던 사용 사례가 실제로 없다. 탈출구가 있으면 에러를 읽지 않고 반사적으로 붙이게 되어 사고가 되돌아온다 (CLAUDE.md 2-2 "요청받지 않은 유연성을 만들지 않는다") |

## 6. 하지 않을 것

- **`migrate dev` 를 기동 훅에 넣지 않는다.** 대화형이고 DB 를 리셋할 수 있다 (§0). 새 마이그레이션
  생성은 계속 사람이 `pnpm migrate` 로 한다.
- **셰도우 DB 자동 생성을 넣지 않는다.** `migrate dev` 와 CI 드리프트 검사 전용이고,
  `docs/SETUP.md` 5절의 최초 1회 절차로 남긴다.
- **`generated/` 를 커밋하지 않는다.** 생성물이고, `.gitignore` 정책을 바꾸는 건 별건이다.
- **CI·CD 파이프라인을 고치지 않는다.** 이 티켓은 로컬만 대상이다.
- **`.nvmrc` 를 고치지 않는다.** Node 하한을 올리는 것은 전 파트에 영향이 가므로 별도 티켓 사안이다.
  이 티켓에서는 `docs/SETUP.md` 안내 문구로만 다룬다.
- **`seed` 를 기동 훅에 넣지 않는다.** 데이터를 넣는 일이라 성격이 다르다.
- **`fe:dev` 는 건드리지 않는다.** BE DB 와 무관하다.
