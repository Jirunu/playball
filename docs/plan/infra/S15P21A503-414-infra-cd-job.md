# S15P21A503-414 — infra 설정 반영 CD Job 추가 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-414](https://ssafy.atlassian.net/browse/S15P21A503-414) |
| 제목 | infra 설정 반영 CD Job 추가 |
| 브랜치 | `chore/S15P21A503-414-infra-cd-job` |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2 — [DEV] 개발 관련 기본 세팅 준비](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| 완료 기준 | 검증된 commit SHA로 Compose 설정만 반영하는 CD Job이 동작하고, 그 과정에서 이미지 교체와 DB 마이그레이션이 일어나지 않는다. |
| 선행 | [S15P21A503-413](https://ssafy.atlassian.net/browse/S15P21A503-413) 완료 (`blocks` 해제). `config dev`가 EC2에서 성공 확인됨 |

## 왜 이 작업이 필요한가

413이 `deploy-compose.sh config <dev|prod|ai>` 모드를 만들었다. 이미지를 바꾸지 않고 Compose
설정만 반영하며 마이그레이션을 실행하지 않는다. EC2에서 `config dev` 성공을 확인했다.

그런데 **이 모드를 호출하는 Jenkins Job이 없다.** 사람이 EC2에 SSH로 들어가 직접 실행해야
한다. 그 방식의 문제는 셋이다.

- **어느 commit의 Compose 파일이 반영됐는지 기록이 남지 않는다.** 기존 CD는 40자리 SHA를
  검증하고 detached checkout하지만, 수동 실행은 그 시점 checkout 상태에 의존한다.
  실제로 서버 checkout이 151 커밋 뒤처져 옛 스크립트가 실행된 사고가 있었다.
- **prod 승인 절차를 거치지 않는다.** 기존 CD는 prod 배포 전 Jenkins `input` 승인을 요구한다.
- **동시 실행 잠금이 없다.** 기존 CD는 `flock`으로 환경별 배포를 직렬화한다. 수동 실행이
  파트 CD와 겹치면 같은 Compose project를 동시에 조작한다.

## 현재 상태

- CD Job은 `fe`·`be`·`ai` 셋이다. `Jenkinsfile.infra.cd`는 없다.
- 세 CD는 같은 구조다. `Validate Deployment` → `Checkout Verified Commit` →
  `Approve Production`(prod만) → `Build and Local Deploy`(`run-local-cd.sh`).
- `run-local-cd.sh`는 **이미지를 빌드한다.** 설정 반영에는 쓸 수 없다.
  마지막에 `flock`으로 `$DEPLOY_LOCK_DIR/$DEPLOY_ENV.lock`을 잡고
  `DEPLOY_ROOT="$(pwd)/infra"`로 `deploy-compose.sh`를 호출한다.
- `deploy-compose.sh`의 `config` 모드는 external 네트워크를 멱등 생성하고, 실행 중 이미지를
  읽어 재사용하며, 마이그레이션·build·pull을 실행하지 않는다.
- `Jenkinsfile.infra.ci`(412)는 CD 트리거 단계가 없다. Compose 정적 검증만 한다.
- CD Job 이름은 `A503-fe-cd`·`A503-be-cd`·`A503-ai-cd`다 (`Jenkinsfile.be.ci:147` 참고).
- `config` 모드의 대상 `dev`·`prod`는 환경별 Compose project이고, `ai`는 환경 구분이 없는
  단일 project다. `deploy-compose.sh`의 `ai` 경로는 `environment` 인자를 쓰지 않고 항상
  `/etc/pred-block/ai.env`를 읽는다.

## 무엇을 할 것인가

### 1. `infra/jenkins/run-config-cd.sh` (신규)

Jenkinsfile을 얇게 유지하는 기존 패턴을 따른다. 412의 infra CI가 `infra/jenkins/*.sh`를
shellcheck하므로 이 파일도 자동으로 검사 대상에 들어간다.

- `DEPLOY_ENV`(dev|prod)와 `CONFIG_TARGET`(app|ai)을 환경변수로 받는다.
- `GIT_COMMIT`이 40자리 hex이고 `git rev-parse HEAD`와 일치하는지 확인한다
  (`run-local-cd.sh`와 같은 방식).
- `deploy-compose.sh`에 넘길 대상을 정한다. `app`이면 `$DEPLOY_ENV`, `ai`면 `ai`.
- **`flock`으로 `$DEPLOY_LOCK_DIR/$DEPLOY_ENV.lock`을 잡는다.** 파트 CD와 같은 lock 파일을
  써야 실제로 직렬화된다.
- `DEPLOY_ROOT="$(pwd)/infra"`로 `deploy-compose.sh config <대상>`을 호출한다.
- 이미지를 빌드하지 않는다. `docker build`를 쓰지 않는다.

### 2. `infra/jenkins/Jenkinsfile.infra.cd` (신규)

`Jenkinsfile.ai.cd`와 같은 구조로 만든다. 차이는 다음뿐이다.

| 항목 | 기존 CD | infra CD |
|---|---|---|
| 파라미터 | `DEPLOY_BRANCH`, `GIT_COMMIT` | 동일 + **`CONFIG_TARGET`**(`app`\|`ai`) |
| `environment` 블록 | `DOCKERFILE`, `BUILD_CONTEXT` 등 | **없음** (빌드하지 않음) |
| 마지막 단계 | `run-local-cd.sh` | **`run-config-cd.sh`** |
| 타임아웃 | 30분 | **15분** (빌드가 없음) |

commit SHA 검증, fork 차단, detached checkout, checkout SHA 재확인, prod 승인은 기존과
동일하게 유지한다. 구조를 임의로 재설계하지 않는다.

### 3. `infra/CI-CD.md` (수정)

- CD Job 표에 `A503-infra-cd` 행을 추가한다.
- "Compose 설정만 반영하기" 절(413에서 추가)에 **Job으로 실행하는 방법**을 덧붙이고, 수동
  실행은 Job을 쓸 수 없을 때의 대안으로 위치를 조정한다.
- `CONFIG_TARGET`의 의미와 `DEPLOY_BRANCH`와의 관계를 적는다.
- 자동 트리거가 없다는 점을 명시한다(아래 Q2).

## 검증

1. `bash -n`으로 새 스크립트 문법을 확인한다 → 통과.
2. `docker run --rm -i koalaman/shellcheck:stable - < infra/jenkins/run-config-cd.sh`
   → 경고 없음.
3. `bash infra/jenkins/run-ci.sh infra` → exit 0. 412 CI 게이트를 통과해야 한다.
4. `GIT_COMMIT` 불일치로 실행한다 → 거부되는지 확인한다.
5. `CONFIG_TARGET`에 잘못된 값을 넣는다 → 거부되는지 확인한다.
6. lock 파일 경로가 `run-local-cd.sh`와 같은지 대조한다 → 파트 CD와 직렬화되는지 확인.
7. MR 직전 루트 `pnpm lint`·`pnpm typecheck`를 각각 한 번 실행한다.

**Jenkins Job 등록과 실제 실행은 EC2에서만 가능하다.** 저장소 변경까지만 하고, Job 등록 후
확인해야 할 항목을 결과 문서에 남긴다. 로컬에서는 인자 검증 경로와 shellcheck까지 확인한다.

## 하지 않을 것

- **infra CI에서 CD를 자동 호출하지 않는다.** 아래 Q2 참고.
- `deploy-compose.sh`를 수정하지 않는다. 413에서 완료됐다.
- 기존 `fe`·`be`·`ai` CD Job과 `run-local-cd.sh`를 수정하지 않는다.
- scraper를 CD 대상에 넣지 않는다. `config` 모드 자체가 scraper를 다루지 않는다.
- Jenkins Job을 EC2에 등록하지 않는다. 저장소 변경까지만 한다.
- `run-cd.sh`(미사용 스크립트)를 손대지 않는다.
- ~~`infra/CI-CD.md`의 CI Job 이름 표와 서버 경로 오류를 이 티켓에서 고치지 않는다.~~
  **범위에 포함하기로 변경했다.** 실제 값을 담당자에게 확인했다 — CI Job은 `A503-*-ci`,
  서버 checkout은 `/srv/pred-block/develop`이 맞다. 문서가 틀린 채로 남으면 다음 사람이
  같은 오류를 겪으므로(실제로 이번 세션에서 잘못된 경로를 안내해 명령이 실패했다) 이
  티켓에서 함께 고친다. 문서 수정만이고 코드 변경은 없다.

## 열린 질문

**Q1. `CONFIG_TARGET`을 어떤 형태로 둘까?**

| 방안 | 장점 | 단점 |
|---|---|---|
| (a) `CONFIG_TARGET` = `app` \| `ai`, 환경은 `DEPLOY_BRANCH`가 결정 | 기존 CD 파라미터 관례를 유지한다. prod 승인 게이트가 그대로 작동한다 | 파라미터가 하나 늘어난다 |
| (b) `CONFIG_TARGET` = `dev` \| `prod` \| `ai` 직접 지정 | 명령과 1:1로 대응해 직관적이다 | `ai`일 때 어느 브랜치를 checkout할지 불명확하다. prod 승인 조건도 흐려진다 |
| (c) Job을 둘로 나눈다 (`infra-app-cd`, `infra-ai-cd`) | 각 Job이 단순하다 | Job과 문서가 늘어난다 |

**(a)를 권한다.** `dev`/`prod`는 환경이고 `ai`는 project라는 서로 다른 축이므로, 환경은
기존처럼 `DEPLOY_BRANCH`가 결정하고 대상만 별도 파라미터로 두는 편이 일관된다.

**Q2. infra CI 성공 시 dev에 자동 반영할까?**

`Jenkinsfile.be.ci`에는 develop push에서 CI가 성공하면 dev CD를 호출하는 `Trigger Dev CD`
단계가 있다. 같은 패턴을 infra에도 넣을 수 있다.

**넣지 않는 것을 권한다.** 이유는 셋이다.

- `config` 모드는 **롤백이 없다.** 자동으로 적용되면 실패 시 사람이 개입할 때까지 서비스가
  깨진 상태로 남는다.
- `--no-deps` 없이 project 전체를 `up -d`하므로 **다운타임이 발생한다.** 문서 수정처럼
  무해한 변경에도 걸릴 수 있다(현재 `has-changes.sh`의 `infra` 패턴은 `infra/compose/`와
  `infra/deploy/`를 잡는다).
- 이 티켓의 완료 기준은 "검증된 SHA로 동작하는 Job"이며 자동 트리거를 요구하지 않는다.

수동 Job으로 한동안 운영해 안정성을 확인한 뒤 별도 티켓에서 판단하는 것이 맞다고 본다.
자동화를 원하면 알려 달라.

**Q3. Job 이름을 `A503-infra-cd`로 할까?**

기존 CD가 `A503-fe-cd`·`A503-be-cd`·`A503-ai-cd`이고, 412에서 만든 CI Job이 `A503-infra-ci`다.
`A503-infra-cd`가 일관된다. 다른 이름을 원하면 알려 달라.
