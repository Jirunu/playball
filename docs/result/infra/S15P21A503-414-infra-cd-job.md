# S15P21A503-414 — infra 설정 반영 CD Job 추가 (결과)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-414](https://ssafy.atlassian.net/browse/S15P21A503-414) |
| 브랜치 | `chore/S15P21A503-414-infra-cd-job` |
| 계획서 | [S15P21A503-414-infra-cd-job.md](../../plan/infra/S15P21A503-414-infra-cd-job.md) |
| 결과 요약 | `A503-infra-cd` Job을 추가해 검증된 commit SHA로 Compose 설정만 반영한다. 이미지 교체와 마이그레이션은 일어나지 않는다. |

## 0. 개념 정리

- **CD Job**: Jenkins Pipeline. 배포할 commit SHA를 파라미터로 받아 그 SHA로 소스를 다시
  checkout한 뒤 배포 명령을 실행한다.
- **detached checkout**: 브랜치가 아니라 특정 commit을 직접 가리키게 checkout하는 것.
  "지금 브랜치 끝"이 아니라 "검증된 그 commit"을 배포하기 위해 쓴다.
- **`flock`**: 파일 하나를 잠금으로 써서 같은 작업이 동시에 두 번 돌지 않게 하는 도구.
  두 배포가 같은 Compose project를 동시에 조작하는 것을 막는다.
- **`config` 모드**: S15P21A503-413에서 만든 `deploy-compose.sh`의 실행 모드. 실행 중
  이미지를 읽어 재사용하며 설정만 반영한다.

## 1. 구조

```text
Jenkins Job: A503-infra-cd
   │
   │  파라미터 3개
   │    DEPLOY_BRANCH  develop | master   ← 소스 리비전과 대상 환경
   │    CONFIG_TARGET  app | ai           ← 대상 Compose project
   │    GIT_COMMIT     40자리 SHA          ← 검증할 commit
   │
   ├─ Validate Deployment       파라미터 3개 검증
   ├─ Checkout Verified Commit  SHA가 브랜치 이력에 있는지 확인 후 detached checkout
   ├─ Approve Production        prod일 때만 승인 입력
   └─ Apply Compose Config      run-config-cd.sh
                                   │
                                   └─ flock → deploy-compose.sh config <대상>
```

파라미터 두 개가 **서로 다른 축**이다.

| `DEPLOY_BRANCH` | `CONFIG_TARGET` | 실행되는 명령 | Compose project |
|---|---|---|---|
| `develop` | `app` | `config dev` | `pred-block-dev` |
| `master` | `app` | `config prod` | `pred-block-prod` |
| `develop` 또는 `master` | `ai` | `config ai` | `pred-block-ai` |

`dev`/`prod`는 환경이고 `ai`는 환경 구분이 없는 단일 project다. `deploy-compose.sh`의 `ai`
경로는 `environment` 인자를 쓰지 않고 항상 `/etc/pred-block/ai.env`를 읽는다. 그래서 환경은
브랜치가 결정하고 대상만 별도 파라미터로 뒀다. `master`를 고르면 파트 CD와 동일하게 승인
입력을 통과해야 한다.

## 2. 코드

### `infra/jenkins/run-config-cd.sh` (신규)

Jenkinsfile을 얇게 유지하는 기존 패턴을 따랐다. 412의 infra CI가 `infra/jenkins/*.sh`를
shellcheck하므로 이 파일도 자동으로 검사 대상에 들어간다 (실제로 CI 실행 로그에
`shellcheck: infra/jenkins/run-config-cd.sh`가 찍힌다).

핵심은 **lock 파일을 파트 CD와 같은 경로로 맞춘 것**이다.

```bash
) 9>"$lock_dir/$DEPLOY_ENV.lock"
```

`run-local-cd.sh:32`와 동일하다. 다르게 두면 잠금이 갈라져 설정 반영과 이미지 교체가 같은
환경에서 동시에 실행될 수 있다.

대상 결정은 이렇게 한다.

```bash
target="$DEPLOY_ENV"
if [[ "$CONFIG_TARGET" == ai ]]; then target=ai; fi
```

`&&`로 쓰지 않았다. `set -e` 아래에서 조건이 거짓이면 복합 명령이 1을 반환해 스크립트가
종료된다.

인자 검증은 `run-local-cd.sh`와 같은 방식으로 맨 `[[ ]]` 단정을 쓴다. 메시지 없이 종료하지만
실제 경로에서는 Jenkinsfile이 먼저 명확한 메시지로 거부하므로, 이 단정은 이중 방어다.

이미지를 빌드하지 않는다. `docker build`가 없다.

### `infra/jenkins/Jenkinsfile.infra.cd` (신규)

`Jenkinsfile.ai.cd`를 기준으로 만들고 다음만 바꿨다. 구조를 임의로 재설계하지 않았다.

| 항목 | `ai.cd` | `infra.cd` |
|---|---|---|
| 타임아웃 | 30분 | **15분** (빌드가 없음) |
| 파라미터 | 2개 | **3개** (`CONFIG_TARGET` 추가 + 검증) |
| `environment` 블록 | `DOCKERFILE`·`BUILD_CONTEXT` 등 5개 | **없음** |
| 마지막 단계 | `Build and Local Deploy` → `run-local-cd.sh` | **`Apply Compose Config` → `run-config-cd.sh`** |
| prod 승인 문구 | "Deploy ... to production?" | "Apply ... compose config ... to production?" |

commit SHA 검증, fork 이벤트 차단, `merge-base --is-ancestor` 확인, detached checkout, checkout
SHA 재확인은 기존과 동일하다.

### `infra/CI-CD.md` (수정)

- CD Job 표에 `A503-infra-cd` 행을 추가했다. 사용 범위는 **수동 실행만**으로 명시했다.
- "Compose 설정만 반영하기" 절을 Job 중심으로 다시 썼다. 파라미터 표와 두 축의 관계,
  자동 트리거가 없는 이유, lock 공유를 적었다.
- EC2 직접 실행은 Jenkins를 쓸 수 없을 때의 대안으로 위치를 내리고, **checkout이 최신인지
  먼저 확인하라는 경고**를 붙였다. 뒤처진 checkout으로 실행해 옛 스크립트가 돌았던 사고가
  실제로 있었다.
- **기존 오류 2건을 함께 고쳤다.** CI Job 이름 표와 webhook URL을 `pred-block-*-ci`에서
  실제 이름인 `A503-*-ci`로, 서버 checkout 경로를 `/srv/pred-block/repository`에서
  `/srv/pred-block/develop`으로 바꿨다. 계획서에서 범위 밖으로 뒀던 항목인데, 담당자가 실제
  값을 확인해 주어 포함했다. 이 세션에서 문서를 믿고 잘못된 경로를 안내해 명령이 실패한
  일이 있었다.

### 자동 트리거를 넣지 않은 이유

`Jenkinsfile.be.ci`에는 develop push에서 CI 성공 시 dev CD를 호출하는 `Trigger Dev CD` 단계가
있다. infra에는 넣지 않았다.

- `config` 모드는 **롤백이 없다.** 자동 적용되면 실패 시 사람이 개입할 때까지 서비스가 깨진
  상태로 남는다.
- `--no-deps` 없이 project 전체를 `up -d`하므로 **다운타임이 발생한다.** `has-changes.sh`의
  `infra` 패턴은 `infra/compose/`와 `infra/deploy/`를 모두 잡아서, 무해한 변경에도 걸린다.
- 이 티켓의 완료 기준은 자동 트리거를 요구하지 않는다.

## 3. 검증 결과

| 검증 | 결과 |
|---|---|
| `bash -n` | 통과 |
| shellcheck (`koalaman/shellcheck:stable`) | 경고 없음 |
| `bash infra/jenkins/run-ci.sh infra` (412 게이트) | 통과 exit 0. 새 스크립트가 shellcheck 대상에 자동 포함됨 |
| `Jenkinsfile.ai.cd` 대비 diff | 계획한 5개 항목만 차이 |
| lock 경로가 `run-local-cd.sh`와 동일 | 확인 — 둘 다 `$lock_dir/$DEPLOY_ENV.lock` |
| `GIT_COMMIT` HEAD 불일치 | 거부 exit 1 |
| `GIT_COMMIT` 형식 오류 (`abc`) | 거부 exit 1 |
| `CONFIG_TARGET=scraper` | 거부 exit 1 |
| `DEPLOY_ENV=staging` | 거부 exit 1 |
| 필수 환경변수 누락 | 거부 exit 1, `parameter null or not set` |
| `pnpm lint` | 통과 exit 0 |
| `pnpm typecheck` | 통과 exit 0 — contracts·shared·be·fe |

### `flock` 가용성

로컬 Git Bash(Windows)에 `flock`이 없어 **`flock` 이후 구간을 로컬에서 실행하지 못했다.**
`flock: command not found`로 exit 127. 다만 대상 환경에는 존재한다.

- Jenkins 이미지에 `util-linux`가 설치돼 있다 (`infra/jenkins/Dockerfile:15`). `flock`을 제공한다.
- **기존 `run-local-cd.sh:30`이 동일한 `flock -x 9`를 쓰고 EC2에서 정상 동작한다.**

## 4. 아직 안 끝난 것 / 남은 위험

- **Jenkins Job 등록과 실제 실행은 미실행이다.** 저장소 변경까지만 했다. EC2 Jenkins에
  `A503-infra-cd` Job을 만들어야 동작한다. 등록 절차는 기존 CD Job과 같다
  (`Pipeline script from SCM`, Branches to build `*/develop`, Script Path
  `infra/jenkins/Jenkinsfile.infra.cd`).
- **`run-config-cd.sh`의 `flock` → `deploy-compose.sh` 인계 구간이 로컬에서 검증되지 않았다.**
  호출되는 `config` 모드 자체는 EC2에서 `config dev` 성공으로 확인됐고, `flock` 사용 방식은
  기존 스크립트와 동일하다. Job 첫 실행이 이 구간의 검증이다.
- **`config` 모드의 한계가 그대로 남는다.** 롤백이 없고, project 전체 `up -d`로 짧은
  다운타임이 발생한다. Job이 이 성질을 바꾸지는 않는다.
- **CD webhook은 연결하지 않는다.** 기존 CD와 마찬가지로 GitLab webhook을 CD Job에 걸지
  않는다. 수동 파라미터 실행만 지원한다.
- `infra/CI-CD.md`의 별개 오류 2건은 **이 티켓에서 함께 고쳤다.** 담당자 확인 결과 CI Job은
  `A503-*-ci`, 서버 checkout은 `/srv/pred-block/develop`이 맞다. Job 목록 표 4행, webhook URL
  4줄, 서버 경로 3곳을 수정했다. `Jenkinsfile.be.ci:84-85`의 `pred-block-be-ci-db-*`는 Job
  이름이 아니라 테스트 DB 컨테이너·네트워크 이름이므로 건드리지 않았다.
