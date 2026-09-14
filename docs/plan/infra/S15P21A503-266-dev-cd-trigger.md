# [S15P21A503-266] develop CI 성공 시 dev CD 자동 실행 — 계획

| | |
|---|---|
| **티켓** | [S15P21A503-266](https://ssafy.atlassian.net/browse/S15P21A503-266) — `[INFRA] develop CI 성공 시 dev CD 자동 실행` |
| **브랜치** | `chore/S15P21A503-266-dev-cd-trigger` |
| **상위 에픽** | `S15P21A503-2` `[DEV] 개발 관련 기본 세팅 준비` |
| **담당** | 이현우 · Medium · 3 SP · `INFRA` |

**완료 기준**

1. `develop` push에서 FE 또는 BE 변경이 검증되면 해당 dev CD Job이 자동 실행된다.
2. CD에는 CI가 실제 검증한 40자리 commit SHA와 `DEPLOY_BRANCH=develop`이 전달된다.
3. MR·기능 브랜치·수동 CI 및 변경이 없어 Verify가 skip된 파트에서는 CD가 실행되지 않는다.
4. 자동 FE·BE dev 배포가 기존 healthcheck와 rollback 절차를 그대로 사용해 정상 완료된다.
5. 기존 GitLab CI의 유효한 검증이 파트별 Jenkins CI로 이관되고 `.gitlab-ci.yml`이 제거된다.
6. BE CI는 Shared·BE 단위 테스트 389건과 Test DB 기반 integration/e2e 181건을 실행한다.
7. `contracts/` 변경 시 Contracts CI뿐 아니라 BE 호환성 검증도 실행된다.

---

## 1. 왜 이 작업이 필요한가

현재 GitLab Webhook은 FE·BE CI를 자동으로 시작하고 결과도 GitLab Commit Status로 보고한다.
FE·BE CD Job은 commit SHA 검증, 정확한 revision checkout, 이미지 빌드, Compose 교체,
healthcheck와 rollback까지 구현되어 있지만 Jenkins에서 사용자가 직접 parameter를 입력해야 한다.

최초 범위는 검증된 CI와 수동 CD 사이를 연결하는 것이었다. MR 검토 중 기존 GitLab CI 실패와
Jenkins 검증 누락이 확인되어, 유효한 GitLab 검증을 Jenkins로 이관하고 `.gitlab-ci.yml`을
제거하는 범위가 추가되었다. CD 구현은 CI 안에 복제하지 않고 기존 CD Job을 downstream으로
호출해 CI와 CD의 책임 분리를 유지한다.

```text
develop push
  → 파트별 변경 감지
  → 파트별 Jenkins Verify
      BE: static/build + unit 389 + temporary DB + e2e 181
      Contracts 변경: Contracts CI + BE compatibility CI
  → FE/BE Verify 성공
  → 검증한 SHA로 해당 dev CD Job 예약
  → 기존 CD Job이 build / migration / Compose / healthcheck / rollback 수행
```

## 2. 현재 상태

### 이미 구현·검증된 것

- GitLab push Webhook → FE·BE CI 자동 실행
- `has-changes.sh` 기반 파트별 실행/skip
- Jenkins CI 결과 → GitLab의 `fe-ci`·`be-ci` 상태 보고
- FE·BE CD의 `DEPLOY_BRANCH`·`GIT_COMMIT` 검증
- `develop → dev`, `master → prod` 환경 매핑
- FE·BE 수동 dev 배포, healthcheck와 rollback
- BE migration image 실행 및 환경별 deploy lock

### 아직 없는 것

- FE CI 성공 후 FE CD Job 자동 호출
- BE CI 성공 후 BE CD Job 자동 호출
- MR·기능 브랜치·수동 실행·비대상 경로에서 자동 배포를 차단하는 명시적 gate
- Jenkins BE CI의 Shared·BE 단위 테스트 389건
- Jenkins BE CI의 독립 Test DB와 integration/e2e 181건
- Prisma migration 적용·drift 검사의 Jenkins 이관
- `contracts/` 전체 변경에 대한 BE 호환성 검증 trigger
- `.gitlab-ci.yml` 제거와 Jenkins 단일 CI 운영 문서

## 3. 무엇을 할 것인가

### 3-1. `infra/jenkins/Jenkinsfile.fe.ci`

`Verify` 뒤에 FE dev CD 예약 stage를 추가한다. 다음 조건을 모두 만족할 때만 실행한다.

- 빌드 원인이 Jenkins 사용자의 수동 실행이 아니다.
- GitLab MR IID가 없다.
- Webhook source branch가 정확히 `develop`이다.
- `PART_CHANGED == 'true'`이다.

stage 안에서 `git rev-parse HEAD`를 실행하고 소문자 40자리 hexadecimal SHA인지 검증한 뒤,
FE CD Job에 다음 parameter를 전달한다.

```text
DEPLOY_BRANCH=develop
GIT_COMMIT=<CI가 검증한 HEAD SHA>
```

### 3-2. `infra/jenkins/Jenkinsfile.be.ci`

FE와 동일한 gate와 SHA 검증을 적용하되 BE CD Job만 호출한다. 공용 파일 변경으로 FE·BE가 모두
검증된 경우 두 CD Job은 각각 호출될 수 있다. 실제 Compose 갱신은 기존 환경별 deploy lock이
직렬화한다.

### 3-3. 호출 방식

CI는 downstream CD Job을 `wait: false`로 예약한다.

- CI의 GitLab status는 코드 검증 결과만 나타낸다.
- CD의 build·migration·healthcheck 실패가 이미 성공한 CI를 `failed`로 덮지 않는다.
- 배포 결과는 독립된 CD Job에서 확인한다.
- Job 예약 자체가 실패하면 CI stage가 실패하므로 구성 오류는 감춰지지 않는다.

동기 호출은 CD가 최대 30분 걸릴 수 있는데 현재 FE CI timeout은 20분, BE CI timeout은 30분이다.
또한 CD 실패를 `fe-ci`·`be-ci` 실패로 표시해 CI와 CD 의미를 섞으므로 사용하지 않는다.

### 3-4. `infra/CI-CD.md`

다음을 운영 절차에 반영한다.

- 자동 호출 조건과 제외 조건
- 전달 parameter와 commit pinning
- CI 성공과 CD 결과를 어디서 각각 확인하는지
- 공용 변경에서 FE·BE CD가 모두 실행될 수 있음
- `master → prod`는 계속 수동 실행과 승인 입력을 유지함
- AI CD와 Contracts는 이번 범위에서 제외됨

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 변경 범위 | `.gitlab-ci.yml`, BE CI Jenkinsfile, `run-ci.sh`, `has-changes.sh`, `infra/CI-CD.md`, 계획·결과 문서만 변경됐는지 확인. FE CI Jenkinsfile은 기존 자동 CD 변경 외 추가 수정 없음 |
| 정적 gate | develop·비 MR·비수동·`PART_CHANGED=true` 조건이 FE·BE에 동일하게 있는지 확인 |
| SHA 전달 | `git rev-parse HEAD` 결과를 40자리로 검사하고 CD parameter에 전달하는지 확인 |
| 기존 CI 보존 | Verify, GitLab Commit Status, 변경 감지 로직이 유지되는지 확인 |
| 저장소 검사 | MR 직전 `pnpm lint`, `pnpm typecheck`, `git diff --check`를 각각 한 번 실행 |
| 비대상 파트 | FE-only 변경에서 BE Verify와 BE CD가 skip되는지 Jenkins Console에서 확인 |
| develop 자동 배포 | develop push 후 대상 CI 성공 → 해당 CD 예약 → healthcheck 성공 확인 |
| branch 차단 | feature/MR push와 수동 CI에서 CD가 예약되지 않는지 확인 |
| 배포 commit | 실행된 컨테이너 이미지 태그가 CI가 전달한 SHA인지 확인 |

## 5. 하지 않을 것

- `master → prod` 자동 배포를 활성화하지 않는다.
- Jenkins의 production 승인 단계를 제거하지 않는다.
- AI CD strategy나 GPU 서버 credential을 변경하지 않는다.
- Contracts CD를 추가하지 않는다.
- FE·BE CD의 build, migration, healthcheck, rollback 구현을 바꾸지 않는다.
- GitLab Webhook이나 Commit Status 설정을 변경하지 않는다.
- CD 로직을 CI Jenkinsfile에 복제하지 않는다.

## 6. 결정된 사항

### 6-1. Jenkins UI의 실제 CD Job 이름

저장소 문서는 `pred-block-fe-cd`와 `pred-block-be-cd`를 사용하지만, 실제 CI Job URL에서는
`A503-fe-ci` 형식이 확인된 적이 있다. Jenkins `build job:` 호출은 정확한 downstream Job 이름이
필요하다.

사용자 확인 결과 실제 Job 이름은 다음과 같다.

```text
A503-fe-cd
A503-be-cd
```

Job 이름은 credential처럼 비밀값은 아니며, Pipeline 간 연결 계약이므로 Jenkinsfile과 운영
문서에 명시한다.

---

> 기존 자동 CD 연결 범위는 사용자 확인 및 구현 완료. 아래 §7은 GitLab CI 실패로 인해
> 2026-09-03 추가 요청된 범위이며, 사용자 확인 전에는 구현하지 않는다.

## 7. 추가 범위 — GitLab CI 검증을 Jenkins로 이관

### 7-1. 조사 결과와 BE 담당자 확인

프로젝트의 실제 실행 명령과 테스트 파일을 전체 파트에서 대조한 뒤 BE 담당자에게 유효 범위와
Jenkins 이관 단위를 확인했다.

| 파트 | 현재 Jenkins CI | 추가할 검사 | 판단 |
|---|---|---|---|
| FE | shared build, lint, typecheck, production build | FE 테스트 스크립트 없음 | 현재 검사 유지 |
| BE | Prisma generate, shared build, BE lint·typecheck·depcruise·build | Shared lint·typecheck, 단위 389건, Prisma migration·drift, Test DB 기반 e2e 181건 | Jenkins BE CI에 추가 |
| AI | Ruff, pytest | 추가 테스트 명령 없음 | 현재 검사 유지 |
| Contracts | compile, test, typecheck | 추가 테스트 명령 없음 | 현재 검사 유지 |

BE 담당자 요청은 다음 세 가지다.

1. `run-ci.sh`의 BE 분기에 `be test + @app/shared test` 단위 테스트 389건을 추가한다.
2. `has-changes.sh`의 BE 감시 대상에 `contracts/` 전체를 추가해 ABI 변경 시 BE 검증을 시작한다.
3. 나머지 integration/e2e 181건은 Jenkins용 Test DB 컨테이너 연결 후 실행한다.

#### 파트별 CI·테스트 파일 인벤토리

아래 목록은 생성물과 `node_modules`를 제외하고 저장소에서 실제로 발견한 테스트 소스다.
Jenkins에는 파일 경로를 하나씩 하드코딩하지 않고 각 파트의 기존 test script를 호출한다.
그래야 이후 같은 규칙으로 추가되는 테스트도 자동으로 포함된다.

**Shared — 4개 파일, `run-ci.sh be` 단위 테스트 389건에 포함**

```text
packages/shared/src/
├── metadata-hash.spec.ts
├── nonce.spec.ts
├── reject-reasons.spec.ts
└── statuses.spec.ts
```

**FE — 테스트 파일 및 test script 없음**

`fe/package.json`에는 lint, typecheck, build만 있고 test script가 없다. 이번 티켓에서 테스트
프레임워크나 테스트 파일을 새로 만들지 않고 `Jenkinsfile.fe.ci`의 기존 세 검사를 유지한다.

**BE 단위 테스트 — 17개 파일, `run-ci.sh be` 단위 테스트 389건에 포함**

```text
be/src/
├── clients/chain/
│   ├── admin-tx.module.spec.ts
│   ├── chain.module.spec.ts
│   └── adapters/
│       ├── mock-admin-tx.adapter.spec.ts
│       ├── mock-chain.adapter.spec.ts
│       ├── rpc-admin-tx.adapter.spec.ts
│       └── rpc-chain.adapter.spec.ts
├── common/config/env.schema.spec.ts
├── indexer/
│   ├── indexer.scheduler.spec.ts
│   └── handlers/
│       ├── args.spec.ts
│       ├── bet.spec.ts
│       ├── event-created.spec.ts
│       └── transfer.spec.ts
└── modules/
    ├── auth/
    │   ├── auth.service.spec.ts
    │   ├── password.spec.ts
    │   ├── wallet-challenge.spec.ts
    │   └── guards/jwt-auth.guard.spec.ts
    └── users/users.service.spec.ts
```

**BE integration/e2e 테스트 — 11개 파일·181건, Jenkins BE CI의 Test DB 단계에 포함**

```text
be/test/
├── app.e2e-spec.ts
├── auth-guard.e2e-spec.ts
├── auth-login.e2e-spec.ts
├── bet-confirm-reject.integration-spec.ts
├── event-created.integration-spec.ts
├── indexer-invariants.integration-spec.ts
├── indexer.integration-spec.ts
├── mint-confirm.integration-spec.ts
├── my-profile.e2e-spec.ts
├── replay.integration-spec.ts
└── fixtures/chain-events.integration-spec.ts
```

`be/test/jest-e2e.json`, `setup-env.ts`, `fixtures/chain-events.ts`, `fixtures/scenarios.ts`는 테스트
실행을 지원하는 설정·fixture이므로 원본 그대로 위 테스트들과 함께 사용한다.

**AI server — 6개, 기존 Jenkins AI CI의 `uv run pytest`에 이미 포함**

```text
ai/server/tests/
├── test_health.py
├── test_prediction_filter.py
├── test_qna_router.py
├── test_qna_service.py
├── test_summary_router.py
└── test_summary_service.py
```

**Contracts — 4개, 기존 Jenkins Contracts CI에 포함**

```text
contracts/test/
├── DemoEmitter.ts
├── Ping.ts
├── PointToken.ts
└── PredictionMarket.ts
```

**AI web prototype — 테스트 없음, 이번 CI 이관에서 제외**

`ai/kbo-web-prototype`은 별도 `package-lock.json`을 가진 독립 prototype이며 test script와 테스트
파일이 없다. 기존 파트별 Jenkins 구성의 대상도 `ai/server`이므로 새 검사를 추측해 추가하지 않는다.

#### Jenkins 반영 매핑

| Jenkins Job | 변경 후 호출 | 포괄하는 테스트 |
|---|---|---|
| FE CI | 기존 `run-ci.sh fe` | 테스트 없음; lint·typecheck·build |
| BE CI | 변경된 `run-ci.sh be` + Test DB 기반 migration·e2e 검사 | Shared·BE 단위 389건 + BE integration/e2e 181건 |
| AI CI | 기존 `run-ci.sh ai` | AI server 6 |
| Contracts CI | 기존 `run-ci.sh contracts` | Contracts 4 |

Contracts 테스트는 Contracts CI에서 수행한다. `contracts/` 변경은 BE CI도 시작하게 해
ABI·이벤트 변경이 BE 단위 및 integration/e2e 570건과 호환되는지 함께 검증한다.

#### 삭제 전 `.gitlab-ci.yml` 항목별 이관 판단

| GitLab CI 항목 | Jenkins 반영 | 처리 |
|---|---|---|
| `workflow.rules` | Jenkins Webhook 및 `disableConcurrentBuilds` | GitLab 전용 중복 pipeline 제어이므로 명령 이관 불필요 |
| `timeout: 10m` | BE Jenkinsfile `timeout: 30m` | 전체 테스트와 DB 준비 시간을 고려해 기존 Jenkins timeout 유지 |
| `postgres:16-alpine` service | BE Jenkinsfile의 임시 PostgreSQL 컨테이너 | 동일 major version으로 대체 |
| DB 환경 변수·shadow DB 생성 | BE Jenkinsfile environment·DB 준비 stage | 이관 필요 |
| Node 22 image | 전용 Jenkins image의 Node 22 | 이미 충족 |
| `pnpm i --frozen-lockfile` | 기존 `run-ci.sh be` | 이미 충족 |
| `pnpm generate` | 기존 `run-ci.sh be` | 이미 충족 |
| 루트 `pnpm build` | 기존 Shared build | 같은 `@app/shared build`를 호출하므로 이미 충족 |
| 루트 `pnpm lint` | BE lint는 기존, Shared lint는 `run-ci.sh be`에 추가 | 일부 이관 필요 |
| 루트 `pnpm typecheck` | FE·BE·Contracts는 각 Job에 존재, Shared typecheck는 `run-ci.sh be`에 추가 | 일부 이관 필요 |
| `pnpm depcruise` | 기존 `run-ci.sh be` | 이미 충족 |
| `prisma migrate deploy` | BE Jenkinsfile | 이관 필요 |
| `prisma migrate diff --exit-code` | BE Jenkinsfile | 이관 필요 |
| 루트 `pnpm test` | 파트별 Jenkins 검사로 분리 | Shared·BE 단위는 `run-ci.sh be`, Contracts는 Contracts CI, BE e2e는 BE Jenkinsfile |
| `pull_policy: if-not-present` | Docker가 로컬 image cache를 기본 사용 | GitLab Runner 전용 설정이므로 직접 이관 불필요 |

GitLab `rules.changes`에는 `contracts/**/*`가 포함되어 컨트랙트 변경도 BE 회귀 테스트를 실행한다.
현재 Jenkins의 BE 변경 패턴은 `contracts/deployments/`만 포함하므로 BE 담당자 요청에 따라
`has-changes.sh`의 BE 패턴을 `contracts/` 전체로 넓힌다.

### 7-2. `infra/jenkins/Jenkinsfile.be.ci`

기존 checkout·변경 감지·GitLab status·자동 dev CD stage는 유지하고, BE Verify에 필요한 임시
PostgreSQL 준비와 GitLab CI의 누락 검사를 추가한다.

1. 빌드별로 충돌하지 않는 이름의 `postgres:16-alpine` 컨테이너를 Jenkins와 같은 network
   namespace에서 시작한다. 현재 Jenkins가 이미 사용하는 Docker socket을 이용하므로 별도
   Compose 파일이나 영구 DB는 추가하지 않는다.
2. `pg_isready`로 준비 완료를 기다리고 `prisma_shadow` 데이터베이스를 생성한다.
3. Jenkins 환경에 테스트용 `DATABASE_URL`과 `SHADOW_DATABASE_URL`을 주입한다.
4. `run-ci.sh be`를 실행해 기존 검사와 Shared·BE 단위 테스트 389건을 수행한다.
5. migration을 Test DB에 적용하고 migration directory와 schema 사이 drift를 검사한다.
6. `pnpm --filter be test:e2e`로 integration/e2e 테스트 181건을 실행한다.
7. 성공·실패·중단 여부와 무관하게 `post { always { ... } }`에서 임시 DB 컨테이너를 제거한다.

Test DB는 배포용 dev/prod DB와 분리하고 영속 volume을 사용하지 않는다. Jenkins 컨테이너와
network namespace를 공유하므로 테스트는 `localhost:5432`로 접속한다. 준비 확인과 shadow DB
생성은 PostgreSQL 컨테이너 내부의 `pg_isready`·`psql`을 사용해 Jenkins image에
`postgresql-client`를 추가하지 않는다.

컨테이너 이름은 Jenkins build 식별자를 Docker 이름에 안전한 문자로 정규화해 빌드마다 다르게
만든다. DB stage는 `PART_CHANGED=true`일 때만 실행하고, cleanup은 컨테이너 이름이 설정된 경우에만
수행한다. cleanup 명령은 컨테이너가 이미 없더라도 본래 테스트 성공·실패 결과를 덮지 않게
`returnStatus`로 처리하되, 비정상 cleanup은 Console에 경고를 남긴다.

### 7-3. `infra/jenkins/run-ci.sh`

BE 분기에 다음을 추가한다.

```text
pnpm --filter @app/shared lint
pnpm --filter @app/shared typecheck
pnpm --filter @app/shared test
pnpm --filter be test
```

앞의 두 명령은 `.gitlab-ci.yml`의 루트 lint·typecheck 범위를 복원하고, 뒤의 두 명령은 담당자가
확인한 단위 테스트 389건을 실행한다. Test DB가 필요한 `test:e2e`는 이 스크립트에 넣지 않고
Jenkinsfile에서 DB를 준비한 뒤 실행한다.

### 7-4. `infra/jenkins/has-changes.sh`

BE 패턴의 `contracts/deployments/`를 `contracts/`로 넓힌다. ABI·이벤트 변경 시 Contracts CI와
BE CI가 모두 실행되고, BE 쪽에서는 단위 테스트와 Test DB 기반 integration/e2e를 검증한다.

### 7-5. `.gitlab-ci.yml`

최초 계획은 기존 정의를 보존하고 pipeline 생성만 비활성화하는 것이었다. 이후 팀원이 원본
브랜치에서 파일을 삭제했다는 사용자 확인을 받아 현재 작업 브랜치에서도 파일을 제거한다.
유효한 검사 명령과 변경 감지 의도는 앞 절에 따라 Jenkins로 이관한다.

### 7-6. 문서

`infra/CI-CD.md`에서 GitLab CI와 Jenkins가 중복 실행된다는 기존 설명을 삭제 상태에 맞게
바꾸고, Jenkins BE CI의 DB·migration·전체 테스트 절차와 임시 컨테이너 정리 방식을 기록한다.
구현·검증 후 결과 문서의 구조, 검증 결과와 남은 운영 위험도 갱신한다.

### 7-7. 추가 검증

| 단계 | 확인 방법 |
|---|---|
| GitLab CI 제거 | `.gitlab-ci.yml`이 삭제되고 유효한 검사 명령이 Jenkins에 이관됐는지 확인 |
| 원본 테스트 무변경 | 테스트 파일과 package script에 diff가 없는지 확인 |
| DB 수명주기 | 시작·readiness·shadow DB 생성·`post always` 정리가 동일 컨테이너 이름을 쓰는지 확인 |
| DB 연결 전제 | Jenkins 컨테이너의 `$HOSTNAME`이 같은 Docker daemon에서 inspect 가능하고 Test DB가 `localhost:5432`로 연결되는지 수동 Job에서 확인 |
| 단위 테스트 | `run-ci.sh be`에서 Shared·BE 단위 테스트 389건이 실행되는지 확인 |
| Shared 검사 | `run-ci.sh be`에 Shared lint·typecheck가 포함되는지 확인 |
| 이관 검사 | Test DB 준비 → migrate deploy → migrate diff `--exit-code` → BE e2e 181건 순서 확인 |
| 변경 감지 | contracts source만 변경해도 BE CI가 전체 회귀 테스트를 실행하는지 확인 |
| 실패 전파 | migration 또는 테스트가 실패하면 Verify가 실패해 CD stage가 실행되지 않는 구조인지 확인 |
| 저장소 검사 | MR 갱신 직전 `pnpm lint`, `pnpm typecheck`, `git diff --check`를 각각 한 번 실행 |
| Jenkins 런타임 | 수동 BE CI에서 임시 DB 생성·전체 테스트·정리를 확인한 후 MR CI를 재확인 |
| GitLab 보호 규칙 | GitLab pipeline이 생성되지 않아도 Jenkins external status 4개가 MR 병합 조건으로 인정되는지 확인 |

### 7-8. 추가로 하지 않을 것

- 원본 테스트 파일을 수정하거나 삭제하지 않는다.
- 테스트 프레임워크, 의존성 또는 package script를 추가·변경하지 않는다.
- FE에 존재하지 않는 테스트 체계를 새로 만들지 않는다.
- AI·Contracts Jenkins CI의 이미 충족된 검사를 중복 추가하지 않는다.
- 배포용 dev/prod PostgreSQL을 CI 테스트 DB로 사용하지 않는다.
- 기존 자동 CD gate와 FE/BE CD 구현은 바꾸지 않는다.

### 7-9. 남은 운영 확인

- 이 작업은 최초 3 SP의 자동 CD 연결보다 범위가 커졌다. Jira 266 설명·완료 기준과 Story Points가
  현재 추가 범위를 반영하는지는 Jira에서 갱신 확인이 필요하다.
- Test DB의 network namespace 방식은 현재 `compose.infra.yml`처럼 Jenkins 컨테이너가 Docker
  socket을 공유하고 별도 hostname을 지정하지 않는 구성을 전제로 한다. 첫 수동 BE Job에서
  `$HOSTNAME` inspect와 `localhost:5432` 연결을 확인한 뒤 GitLab CI를 최종 대체한다.
- `.gitlab-ci.yml`을 제거한 뒤 GitLab의 “Pipelines must succeed” 보호 규칙이 Jenkins가 만든
  external commit status를 병합 조건으로 인정하는지 MR 화면에서 확인한다.

> **2026-09-03 추가 범위 사용자 확인 완료.** 위 계획에 따라 구현한다.

## 8. 추가 범위 — FE production API base path 정정

### 배경

FE API 함수들은 `/api/v1/auth`, `/api/v1/me`, `/api/v1/admin/betting-events`처럼 이미 version
prefix가 포함된 절대 경로를 `apiRequest`에 전달한다. `client.ts`는 Docker build-time
`VITE_API_BASE_URL`을 이 경로 앞에 그대로 붙인다.

현재 `fe/Dockerfile` 기본값 `/api/v1`을 사용하면 `/api/v1/api/v1/...`가 되어 production API가
404를 반환한다. 사용자가 확인한 Host Nginx의 `proxy_pass`는 끝에 슬래시가 없어 원래
`/api/v1/...` 경로를 BE에 그대로 전달한다.

### 변경

- `fe/Dockerfile`의 `ARG VITE_API_BASE_URL=/api/v1`을 빈 기본값으로 변경한다.
- FE API 코드, Host Nginx, compose와 환경 파일은 변경하지 않는다.

### 검증

1. Dockerfile 기본값이 빈 문자열인지 diff로 확인한다.
2. API 상수와 URL 조합을 대조해 기본 production 요청이 `/api/v1/...`가 되는지 확인한다.
3. `pnpm --filter fe build`로 production build가 통과하는지 확인한다.

> **2026-09-03 사용자 확인 완료.** 설명한 한 줄 변경을 구현한다.
