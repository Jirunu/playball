# [S15P21A503-266] develop CI 성공 시 dev CD 자동 실행 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-266](https://ssafy.atlassian.net/browse/S15P21A503-266) — `[INFRA] develop CI 성공 시 dev CD 자동 실행` |
| **브랜치** | `chore/S15P21A503-266-dev-cd-trigger` |
| **계획서** | [`docs/plan/infra/S15P21A503-266-dev-cd-trigger.md`](../../plan/infra/S15P21A503-266-dev-cd-trigger.md) |
| **담당** | 이현우 · Medium · 3 SP · `INFRA` |

**한 줄 결과** — develop push에서 FE 또는 BE 변경을 실제로 검증한 CI만 검증 commit SHA를
해당 dev CD Job에 전달해 비동기로 배포를 예약하도록 연결했다.

---

## §0 개념 — CI 성공과 CD 성공은 다른 결과다

CI는 source code의 lint, typecheck와 build 가능 여부를 검증한다. CD는 이미 검증한 revision으로
이미지를 만들고 실행 환경의 서비스를 교체한 뒤 healthcheck를 확인한다.

이번 연결은 CI가 CD를 **예약**하지만 두 결과를 하나로 합치지 않는다.

```text
GitLab develop push
  → FE/BE CI: 코드 검증과 GitLab status
  → 해당 파트 CD 예약: 검증한 SHA 전달
  → FE/BE CD: 이미지·migration·Compose·healthcheck·rollback
```

CI가 downstream CD 완료를 기다리면 CD 실패가 `fe-ci` 또는 `be-ci` 실패로 보이고, 최대 30분인
CD가 20분인 FE CI timeout을 초과할 수도 있다. 그래서 예약은 `wait: false`이고 배포 결과는
독립된 CD Job에서 확인한다.

## 1. 구조 — 무엇이 어디에서 연결되는가

```text
infra/
├── jenkins/
│   ├── Jenkinsfile.fe.ci  ──▶ A503-fe-cd
│   └── Jenkinsfile.be.ci  ──▶ A503-be-cd
└── CI-CD.md               자동 호출 조건과 검증 절차

docs/
├── plan/infra/S15P21A503-266-dev-cd-trigger.md
└── result/infra/S15P21A503-266-dev-cd-trigger.md
```

기존 `Jenkinsfile.fe.cd`, `Jenkinsfile.be.cd`, `run-local-cd.sh`는 변경하지 않았다. build,
migration, Compose 갱신, healthcheck와 rollback은 수동 검증을 마친 기존 CD 구현을 그대로 쓴다.

## 2. 코드 — 자동 배포가 허용되는 조건

FE·BE CI의 `Verify` 다음에 `Trigger Dev CD` stage를 추가했다. 다음 조건을 전부 만족해야 한다.

| 조건 | 차단하는 실행 |
|---|---|
| Jenkins 사용자 실행 원인이 없음 | Build Now로 실행한 수동 CI |
| `gitlabMergeRequestIid`가 없음 | MR pipeline |
| source branch가 `develop` | feature branch와 `master` |
| `PART_CHANGED == 'true'` | 비대상 경로로 Verify가 skip된 파트 |
| 앞선 Verify 성공 | lint·typecheck·build가 실패한 source |

Webhook source branch는 기존 checkout과 같은 `gitlabSourceBranch ?: gitlabBranch` 순서로 읽는다.
따라서 checkout 기준과 자동 배포 gate가 서로 다른 branch 변수를 사용하지 않는다.

## 3. 코드 — 검증한 commit을 CD에 고정

gate를 통과하면 CI workspace에서 다음 값을 구한다.

```text
git rev-parse HEAD
```

결과가 소문자 hexadecimal 40자리인지 확인한 후 해당 CD Job에 전달한다.

```text
DEPLOY_BRANCH=develop
GIT_COMMIT=<CI workspace의 HEAD>
```

FE CI는 `A503-fe-cd`, BE CI는 `A503-be-cd`만 예약한다. CD는 전달받은 SHA가
`origin/develop`에 포함되는지 다시 검사하고 정확한 commit을 detached HEAD로 checkout하므로,
CI 이후 branch가 움직여도 다른 revision을 배포하지 않는다.

## 4. 공용 변경과 동시 실행

`package.json`, workspace lockfile, Compose와 일부 Jenkins 공용 파일은 FE·BE 변경 패턴에 모두
포함될 수 있다. 이 경우 두 CI가 성공한 뒤 FE·BE CD가 각각 예약되는 것이 정상이다.

이미지 빌드는 병렬로 진행될 수 있지만 서비스 갱신은 `run-local-cd.sh`의 환경별 deploy lock이
직렬화한다. 이번 변경은 lock이나 rollback 정책을 수정하지 않는다.

## 5. 운영 문서 변경

`infra/CI-CD.md`에 실제 Jenkins Job 이름, 자동 호출 조건, parameter 전달, 비동기 결과 확인
방식과 머지 후 검증 절차를 반영했다.

운영 정책은 다음과 같이 유지된다.

- develop → dev만 자동 호출
- master → prod는 수동 parameter 입력과 Jenkins 승인 유지
- AI CD는 GPU 서버 전달 방식을 결정할 때까지 제외
- Contracts는 CI만 수행

## 6. 검증 결과

### 변경 범위와 구조

```text
git diff --check
  → 통과

Jenkinsfile.fe.ci 중괄호
  → 32 / 32

Jenkinsfile.be.ci 중괄호
  → 32 / 32
```

FE·BE 각각에서 다음 항목이 한 번씩 존재함을 확인했다.

```text
Trigger Dev CD stage = 1
git rev-parse HEAD    = 1
wait: false           = 1
```

기존 Checkout Source, Report Running, Check Changes, Verify와 Pipeline `post` 상태 보고는 그대로
유지했다.

### 저장소 필수 검사

```text
pnpm lint
  → 통과 (shared, BE)

pnpm typecheck
  → 통과 (Contracts compile/typecheck, shared, BE, FE)
```

## 7. 아직 안 끝난 것 / 남은 위험

### develop 머지 후 Jenkins 런타임 검증

일반 Pipeline Job은 Jenkinsfile을 `*/develop`에서 먼저 읽는다. 따라서 이 브랜치의 Webhook은
아직 `develop`의 이전 Jenkinsfile을 실행하며, 자동 downstream 호출은 머지 후에만 검증할 수 있다.

머지 후 실제 develop push에서 다음을 확인해야 한다.

1. FE-only 변경은 `A503-fe-cd`만 예약한다.
2. BE-only 변경은 `A503-be-cd`만 예약한다.
3. 공용 변경은 두 CD를 예약하고 deploy lock으로 서비스 갱신이 직렬화된다.
4. CD parameter의 `GIT_COMMIT`이 CI Console의 `git rev-parse HEAD`와 같다.
5. 최종 컨테이너 이미지 태그와 healthcheck 결과가 전달 SHA와 일치한다.
6. MR·feature branch·수동 CI·비대상 파트에서는 CD가 예약되지 않는다.

### downstream Job 이름과 권한

실제 Job 이름 `A503-fe-cd`, `A503-be-cd`는 사용자 확인을 받았다. Jenkins에서 CI Job 실행
주체가 두 downstream Job에 대한 Build 권한을 가져야 한다. 이름 불일치나 권한 부족이면
`Trigger Dev CD` stage가 실패해 GitLab CI status도 실패한다.

### 비동기 CD 결과

CD가 예약된 뒤 실패해도 이미 종료된 `fe-ci`·`be-ci` status를 실패로 바꾸지 않는다. 배포 결과는
Jenkins CD Job에서 확인해야 한다. GitLab에 별도 `fe-cd`·`be-cd` status를 보고하는 기능은 이번
티켓 범위에 포함하지 않았다.

코드와 저장소 검증은 완료됐지만 실제 자동 dev 배포 확인은 머지 후 남아 있다. Jira 티켓은 MR
머지와 Jenkins 런타임 검증 전까지 `진행 중`으로 유지한다.

## 8. 추가 구현 — GitLab CI 검증의 Jenkins 이관

MR 병합 전에 다른 파트가 작성한 GitLab CI가 통과하지 않는 문제가 확인되어, 사용자와 BE
담당자가 확인한 유효 검사를 Jenkins로 이관했다. 최초에는 `.gitlab-ci.yml` 정의를 보존하고
비활성화했지만, 팀원이 원본 브랜치에서 파일을 삭제했다는 사용자 확인에 따라 이 브랜치에서도
파일을 제거했다.

```text
GitLab Webhook
  ├── FE Jenkins CI
  ├── BE Jenkins CI
  │     ├── Shared·BE 정적 검사와 build
  │     ├── Shared 50 + BE unit 339 = 389 tests
  │     ├── temporary PostgreSQL 16
  │     ├── migration deploy + schema drift
  │     └── BE integration/e2e 181 tests
  ├── AI Jenkins CI
  └── Contracts Jenkins CI

.gitlab-ci.yml
  └── removed after valid checks moved to Jenkins
```

### 8-1. `run-ci.sh` — BE 단위 테스트

BE 분기에 Shared lint·typecheck와 다음 단위 테스트를 추가했다.

```text
pnpm --filter @app/shared test  → 50 tests
pnpm --filter be test           → 339 tests
```

Prisma Client 생성과 Shared build가 앞에서 실행된 뒤 테스트하므로 `@app/shared`와 생성된 Prisma
Client를 사용하는 테스트도 Jenkins에서 해석할 수 있다. 테스트 파일과 package script는 수정하지
않았다.

### 8-2. `has-changes.sh` — ABI 변경 감지

BE 변경 패턴의 `contracts/deployments/`를 `contracts/`로 넓혔다. 컨트랙트 source, ABI 또는
배포 정보가 바뀌면 Contracts CI와 BE CI가 모두 실행된다. Contracts CI는 컨트랙트 자체를,
BE CI는 백엔드 호환성을 검증한다.

### 8-3. `Jenkinsfile.be.ci` — 임시 Test DB와 e2e

`PART_CHANGED=true`인 빌드만 빌드 식별자 기반의 고유한 이름으로 `postgres:16-alpine`을
시작한다. Test DB는 Jenkins 컨테이너의 network namespace를 공유하므로 Jenkins process는
`localhost:5432`로 연결한다.

```text
Start Test Database
  → pg_isready
  → CREATE DATABASE prisma_shadow
  → 기존 BE verify + unit 389
  → prisma migrate deploy
  → prisma migrate diff --exit-code
  → pnpm --filter be test:e2e
  → post always: temporary DB removal
```

배포용 dev/prod DB와 volume은 사용하지 않는다. 준비 확인과 DB 생성은 PostgreSQL 컨테이너 내부
도구를 사용하므로 Jenkins image에 PostgreSQL client 의존성도 추가하지 않았다. cleanup 실패는
경고를 남기되 본래 테스트 결과를 덮지 않는다.

### 8-4. `.gitlab-ci.yml` 제거

기존 PostgreSQL service, backend Job, 검사 명령과 변경 감지 의도를 Jenkins로 이관한 뒤 파일을
제거했다. 팀원이 원본 브랜치에서 이미 삭제한 상태라는 사용자 확인을 반영한 최종 결정이다.

## 9. 추가 검증 결과와 남은 위험

### 완료한 검증

```text
Git Bash shell syntax
  run-ci.sh       → 통과
  has-changes.sh  → 통과

Shared unit
  4 suites / 50 tests → 통과

BE unit
  17 suites / 339 tests → 통과

합계
  21 suites / 389 tests → 통과

Jenkinsfile brace balance
  BE 44 / 44
  FE 32 / 32

git diff --check
  → 통과

pnpm lint
  → 통과 (BE, Shared)

pnpm typecheck
  → 통과 (Shared, Contracts compile/typecheck, BE, FE)
```

첫 단위 테스트 시도는 Prisma Client 생성과 Shared build를 생략해 module resolution 단계에서
실패했다. Jenkins의 실제 순서대로 `pnpm generate → Shared build → Shared test → BE test`를
실행한 재검증에서는 389건이 모두 통과했다. 테스트 파일 변경으로 우회하지 않았다.

### Jenkins에서 남은 검증

현재 로컬 Windows 환경에는 Docker CLI가 없어 다음은 실행하지 못했다.

1. Jenkins 컨테이너의 `$HOSTNAME`을 같은 Docker daemon에서 inspect할 수 있는지 확인
2. network namespace를 공유한 PostgreSQL에 `localhost:5432`로 연결
3. migration deploy와 schema drift 검사
4. integration/e2e 181건 통과
5. 성공·실패·중단 후 임시 DB 컨테이너 제거

GitLab CI를 제거한 첫 MR에서 Jenkins external status 네 개가 저장소의
**Pipelines must succeed** 병합 조건으로 인정되는지 확인해야 한다. 위 런타임 검증 전에는 MR을
머지하거나 Jira 266을 완료 처리하지 않는다.

## 10. 추가 수정 — FE production API base path

FE API 경로 자체에 이미 `/api/v1`이 포함되어 있는데 Docker image의 기본
`VITE_API_BASE_URL`도 `/api/v1`이어서 `/api/v1/api/v1/...`가 만들어지는 문제를 수정했다.

```text
변경 전: /api/v1 + /api/v1/auth/log-in
         → /api/v1/api/v1/auth/log-in

변경 후: (empty) + /api/v1/auth/log-in
         → /api/v1/auth/log-in
```

`fe/Dockerfile`의 build argument 기본값만 빈 문자열로 바꿨다. Host Nginx의 `proxy_pass`에 끝
슬래시가 없다는 사용자 확인에 따라 요청 경로가 잘리지 않고 BE의 `/api/v1/...`로 전달된다.
FE API 코드와 Nginx 설정은 변경하지 않았다.

검증 결과:

```text
pnpm --filter fe build
  → 통과 (TypeScript build + Vite production build, 268 modules)

git diff --check
  → 통과
```
