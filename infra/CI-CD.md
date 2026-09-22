# Jenkins CI/CD 운영 가이드

Jenkins는 FE/BE가 실행되는 EC2에 컨테이너로 배치한다. Jenkins와 서비스는 같은 Docker
daemon을 사용하지만 Compose project와 영속 볼륨은 분리한다. 이 문서는 Jenkins를 처음
기동하고 파트별 CI와 dev CD를 수동 검증하는 데 필요한 절차를 설명한다.

## 1. 배치 구조와 책임

| Compose project | 실행 위치 | 서비스 | 배포 기준 |
|---|---|---|---|
| `pred-block-infra` | EC2 | Jenkins | 공용 CI/CD 인프라 |
| `pred-block-dev` | EC2 | FE, BE, PostgreSQL | `develop` |
| `pred-block-prod` | EC2 | FE, BE, PostgreSQL | `master` |
| `pred-block-ai` | EC2 | AI, kbo-chatbot | `develop` / `master` |
| `pred-block-scraper` | EC2 | kbo-scraper | 수동 (자동 CD 미구성) |
| `pred-block-ai-data` | EC2 | pgvector | 수동 기동 / 영속 데이터 |

- `infra/compose/compose.infra.yml`은 Jenkins만 관리한다.
- `infra/compose/compose.yml`과 환경별 override는 FE/BE/PostgreSQL을 관리한다.
- infra Compose를 재시작해도 dev/prod Compose에는 직접 영향을 주지 않는다.
- `pred-block-ai`와 `pred-block-ai-data`는 `pred-block-ai-network` 외부 네트워크를 공유한다.
- backend와 AI는 `pred-block-backend-ai-network`, AI와 kbo-scraper는
  `pred-block-ai-scraper-network` 외부 네트워크를 각각 공유한다. backend는 scraper 연동망에
  참여하지 않으며, scraper 데이터는 AI를 거쳐 제공된다.
- Contracts는 CI만 수행하며 자동 CD 대상이 아니다.

CI 검증은 Jenkins가 담당하며 `.gitlab-ci.yml`은 제거했다. GitLab Webhook은 계속 네 Jenkins
CI Job을 시작하고 Jenkins가 Commit Status를 GitLab MR에 보고한다.

## 2. EC2 사전 준비

다음을 먼저 준비한다.

- Docker Engine과 Docker Compose plugin
- `/srv/pred-block/develop`에 checkout한 이 저장소
- GitLab webhook 연결 전에 준비할 Jenkins 도메인, Host Nginx와 TLS 인증서
- `/etc/pred-block/dev.env`, `/etc/pred-block/prod.env`, `/etc/pred-block/ai.env`
- 외부 Docker 네트워크 `pred-block-ai-network`, `pred-block-backend-ai-network`,
  `pred-block-ai-scraper-network`. **`infra/deploy/deploy-compose.sh`가 실행 시 없으면
  멱등하게 생성하므로 수동 준비는 선택 사항이다.** Compose가 `external: true`로 선언하는
  네트워크는 어떤 project도 자동 생성하지 않으므로, 배포 스크립트를 거치지 않고 직접
  `docker compose up`을 실행할 때는 먼저 만들어야 한다.

환경 파일 디렉터리와 권한은 Docker socket 그룹을 기준으로 설정한다. 비밀값을 명령행에
직접 출력하지 않는다.

```bash
DOCKER_GROUP="$(stat -c '%G' /var/run/docker.sock)"
sudo install -d -o root -g "$DOCKER_GROUP" -m 0750 /etc/pred-block
sudo chown root:"$DOCKER_GROUP" \
  /etc/pred-block/dev.env /etc/pred-block/prod.env /etc/pred-block/ai.env
sudo chmod 0640 /etc/pred-block/dev.env /etc/pred-block/prod.env
sudo chmod 0640 /etc/pred-block/ai.env
```

dev/prod 파일은 적어도 다음 원칙을 지킨다.

- 서로 다른 `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`를 사용한다.
- `DATABASE_URL`의 호스트와 포트는 `postgres:5432`로 설정한다.
- 배포 환경에는 `SHADOW_DATABASE_URL`을 설정하지 않는다.
- **`VITE_` 값은 이 파일에 넣지 않는다.** 넣어도 아무 효과가 없다 — FE 는 정적 번들을
  nginx가 서빙할 뿐이라 컨테이너 환경변수를 읽지 않고, `VITE_` 값은 Vite가 빌드 시점에
  번들로 인라인한다. 값이 들어갈 수 있는 시점은 `docker build`뿐이므로 커밋된
  [`infra/compose/fe.build.args`](./compose/fe.build.args)에 둔다. `run-local-cd.sh`가
  그 파일을 읽어 `--build-arg`로 넘긴다. 브라우저 번들에 그대로 박히므로 비밀값을 넣지
  않는다.
- `APP_ENV_FILE`, `FE_IMAGE`, `BE_IMAGE`는 배포 스크립트가 주입하므로 파일에 넣지 않는다.

FE/BE 서비스는 loopback에만 노출하고 Host Nginx가 외부 요청을 전달한다.

| 환경 · 서비스 | 외부 Nginx | 호스트 바인딩 (전부 loopback) |
|---|---:|---|
| dev | 8001 (평문) | FE 14001 · BE 13001 |
| prod | **443** · 80 · 8000 | FE 14000 · BE 13000 |
| AI (dev·prod 공용) | 없음 — 외부에 공개하지 않는다 | AI 8020 |

prod 는 **443 이 서비스 본체**다 (S15P21A503-552 · 공개 주소 `https://j15a503.p.ssafy.io`).
80 은 Let's Encrypt 갱신 검증 통로 겸 https 리다이렉트이고, **8000 은 옛 공개 주소를 살려 두는
`301` 리다이렉트**다 — 더 이상 서비스하지 않는다. 세 블록의 정본은
[`infra/nginx/pred-block-prod.conf`](./nginx/pred-block-prod.conf), 절차는
[`PROD-SETUP.md`](./PROD-SETUP.md) §4 다.

AI 스택(`compose.ai.yml`)은 dev/prod와 달리 환경별로 나뉘지 않는다. `pred-block-ai` Compose
project 하나를 두 환경이 함께 쓰고, 백엔드는 호스트 포트가 아니라 Compose network로
`http://ai:8000`에 접근한다. 호스트 바인딩 8020은 사람이 직접 확인할 때 쓰는 통로다.

> **8020은 `/etc/pred-block/ai.env`의 `AI_HOST_PORT`로 정한다.** `compose.ai.yml:10`의
> 기본값은 아직 `8000`이고 저장소 어디에도 `AI_HOST_PORT`를 넣은 곳이 없다 — 이 값은
> 호스트 env 파일에만 있다.

**prod의 8000이 오래 비어 있었던 이유가 이것이다.** AI 컨테이너가 `127.0.0.1:8000`을 잡고
있어서 prod Host Nginx를 `listen 8000`으로 띄울 수 없었다. 같은 포트를 두 프로세스가 쓸 수
없으므로 nginx가 기동에 실패한다. AI를 8020으로 옮기면서 **8000이 풀렸고, prod 사이트를 세웠다**
(S15P21A503-535 · -569). prod 사이트를 **다시** 세울 때는
`sudo ss -lntp | grep -E ':(443|80|8000)[[:space:]]'`로 세 포트가 실제로 비어 있는지 한 번 더
확인한다.

Host Nginx 설정의 정본은 [`infra/nginx/`](./nginx/)다. 적용 절차와 드리프트 확인은
[`infra/nginx/README.md`](./nginx/README.md)에 있다.

Host Nginx는 각 환경의 `/`를 FE로, `/api/v1/`를 BE로 전달한다. PostgreSQL은 호스트에
공개하지 않는다. dev/prod는 서로 다른 Compose project, network와 PostgreSQL named volume을
사용하므로 데이터도 논리적으로 분리된다.

Jenkins만 초기 설정을 위해 EC2의 `0.0.0.0:8080`에 직접 노출한다. EC2 보안 그룹의 8080
인바운드는 반드시 관리자 공인 IP의 `/32`로 제한한다. FE/BE/PostgreSQL 포트는 계속 loopback
또는 Compose 내부 network에만 둔다.

## 3. Jenkins 최초 기동

전용 Jenkins 이미지에는 Node.js 22, pnpm 10.34.5, Python 3.12, uv 0.8.22, Docker CLI와
Docker Compose plugin이 포함된다. EC2 Docker socket의 숫자 그룹 ID를 Compose에 전달한다.

```bash
cd /srv/pred-block/develop
git fetch origin
git switch develop
git pull --ff-only origin develop

export DOCKER_GID="$(stat -c '%g' /var/run/docker.sock)"
docker compose -p pred-block-infra \
  -f infra/compose/compose.infra.yml config --quiet
docker compose -p pred-block-infra \
  -f infra/compose/compose.infra.yml up -d --build
docker compose -p pred-block-infra \
  -f infra/compose/compose.infra.yml ps
```

컨테이너가 `healthy`가 될 때까지 로그를 확인한다.

```bash
docker compose -p pred-block-infra \
  -f infra/compose/compose.infra.yml logs --tail=200 jenkins
```

초기 관리자 비밀번호는 다음 명령으로 확인한다.

```bash
docker compose -p pred-block-infra \
  -f infra/compose/compose.infra.yml exec jenkins \
  cat /var/jenkins_home/secrets/initialAdminPassword
```

Jenkins는 EC2의 모든 IPv4 interface에 `8080`으로 바인딩되므로 보안 그룹에서 허용한 관리자
IP는 `http://<EC2_PUBLIC_IP>:8080`으로 초기 설정 화면에 접근할 수 있다. Setup Wizard에서
관리자 계정을 만든 뒤 Pipeline, Git, GitLab plugin이 설치되어 있는지 확인한다.

직접 HTTP 접근은 초기 설정용이다. GitLab webhook을 연결하기 전에는 Host Nginx에서 별도
Jenkins 도메인으로 reverse proxy하고 TLS를 적용하는 것을 권장한다. 8080을 인터넷 전체에
개방하거나 GitLab webhook URL에 관리용 HTTP 주소를 그대로 사용하지 않는다.

`jenkins-home` named volume이 설정과 빌드 기록을 보존한다. Jenkins를 갱신할 때는 `up -d
--build`를 사용하고, `docker compose down -v`는 이 볼륨을 삭제하므로 실행하지 않는다.

## 4. Jenkins 실행 환경 검증

Jenkins Job을 만들기 전에 컨테이너 내부 런타임과 호스트 Docker 접근을 확인한다.

```bash
cd /srv/pred-block/develop
export DOCKER_GID="$(stat -c '%g' /var/run/docker.sock)"

docker compose -p pred-block-infra \
  -f infra/compose/compose.infra.yml exec jenkins bash -lc '
    set -e
    node --version
    corepack --version
    pnpm --version
    python3 --version
    uv --version
    docker --version
    docker compose version
  '

docker compose -p pred-block-infra \
  -f infra/compose/compose.infra.yml exec jenkins \
  docker version
```

기대 결과는 Node.js `v22.x`, pnpm `10.34.5`, Python `3.12.x`, uv `0.8.22`이며 마지막
`docker version`에 Client와 Server가 모두 표시되어야 한다. `permission denied`가 나오면
`DOCKER_GID`가 socket의 GID와 같은지 확인한 뒤 Jenkins 컨테이너를 다시 생성한다.

```bash
stat -c 'socket gid=%g group=%G' /var/run/docker.sock
docker compose -p pred-block-infra \
  -f infra/compose/compose.infra.yml exec jenkins id
```

> `/var/run/docker.sock` 접근자는 호스트의 컨테이너와 파일시스템을 제어할 수 있어 사실상
> root에 준하는 권한을 갖는다. 교육/MVP의 단순화를 위한 선택이다. Jenkins 계정을 최소
> 권한으로 운영하고 외부 접근을 제한한다. 운영 확장 시 Jenkins 서버 분리와 Registry 도입을
> 우선 검토한다.

## 5. 파트별 CI

| 파트 | 실행 내용 |
|---|---|
| FE | frozen install → shared build → lint → typecheck → **배포 인자(`compose/fe.build.args`) 주입** → build → **번들 표지 검사** |
| BE | frozen install → Prisma generate → shared build → shared/BE lint·typecheck → depcruise → build → shared/BE unit 389건 → 임시 PostgreSQL migration·drift → integration/e2e 181건 |
| AI | locked dependency sync → Ruff → pytest |
| Contracts | frozen install → compile → test → typecheck |
| Infra | Compose config 렌더링 검증 → scraper host ports 부재 검사 → 배포 스크립트 shellcheck |

AI도 별도 Python agent/container를 만들지 않고 전용 Jenkins 컨테이너의 Python과 uv를 사용한다.
실제 명령의 기준은 `infra/jenkins/run-ci.sh`이다.

> 🔴 **FE 의 `build` 단계는 한동안 검증력이 없었다** (S15P21A503-633). `.env` 가 없는 CI
> 체크아웃에서는 Vite 가 `import.meta.env.VITE_*` 를 `undefined` 로 인라인해 어댑터 선택자의
> `throw` 가 상수로 접히고, rollup 이 **앱 트리를 통째로 제거한 뒤에도 빌드가 성공**했다.
> 실패가 아니라 침묵이었다. 지금은 `run-ci.sh` 가 배포 인자 정본
> [`compose/fe.build.args`](./compose/fe.build.args)의 `VITE_*` 를 환경변수로 주입해
> **배포와 같은 조합으로** 빌드하고, 빌드 뒤 `fe/dist/assets` 에 `/api/v1` 문자열이 있는지
> 확인해 없으면 실패시킨다 (`infra/jenkins/run-ci.sh:22-42`).

Infra CI는 컨테이너를 기동하지 않는 정적 검사만 수행한다. `infra/jenkins/verify-compose.sh`가
더미 값을 주입해 배포가 실제로 사용하는 Compose 조합을 모두 `config --quiet`로 렌더링하고,
`compose.scraper.yml`에 host `ports` 매핑이 없다는 불변식을 검사한다. shellcheck는 Jenkins
workspace가 named volume이라 호스트 daemon이 같은 경로를 볼 수 없으므로, 컨테이너에 stdin으로
스크립트를 넘겨 실행한다. 이미지 빌드와 컨테이너 기동은 CI 범위가 아니다.

BE CI의 `run-ci.sh`는 Test DB가 필요 없는 Shared·BE 단위 테스트까지 수행한다. Jenkinsfile은
`PART_CHANGED=true`일 때 `postgres:16-alpine`을 빌드별 임시 컨테이너로 시작하고 Jenkins
컨테이너를 빌드별 internal bridge 네트워크에 추가 연결한다. UUID 기반 DB 이름을
`DATABASE_URL`과 `SHADOW_DATABASE_URL`의 호스트로 사용하며 호스트 포트는 공개하지 않는다.
DB 내부 TCP 인증 쿼리와 `prisma_shadow` 생성, Jenkins에서 Prisma `SELECT 1` 확인 후
migration·drift·integration/e2e 검사를 수행한다. 기존 단위 테스트 명령은 유지한다.
종료 시 해당 실행의 소유 label로 DB와 익명 볼륨을 제거하고 Jenkins 연결과 네트워크를 정리한다.
정리가 실패하면 Job 실패로 보고한다. dev/prod PostgreSQL과 volume은 사용하지 않는다.

### BE 테스트 DB 격리 검증과 잔존 자원 복구

리소스에는 `pred-block.ci=be`, `pred-block.owner=<UUID>`, `pred-block.build=<BUILD_TAG>`가 붙는다.
Jenkins 강제 종료 시 post가 실행되지 않을 수 있다. 다음 명령으로 잔존 자원을 확인한다.

```bash
docker ps -a --filter label=pred-block.ci=be --format 'table {{.ID}}\t{{.Names}}\t{{.Status}}\t{{.Labels}}'
docker network ls --filter label=pred-block.ci=be
```

해당 빌드가 종료됐는지 Jenkins에서 확인하고, 선택한 DB·네트워크의 `pred-block.owner`가
같은지 inspect로 대조한다. 실행 중인 빌드 자원은 정리하지 않는다. 정확한 ID로 다음 순서를 따른다.

```bash
docker inspect <DB_ID> --format '{{json .Config.Labels}}'
docker network inspect <NETWORK_ID> --format '{{json .Labels}} {{json .Containers}}'
docker rm -fv <확인한_DB_ID>
docker network disconnect <확인한_NETWORK_ID> <연결된_JENKINS_ID>
docker network rm <확인한_NETWORK_ID>
```

이미 없어진 자원의 단계는 생략한다. `prune`이나 dev/prod 볼륨 삭제를 사용하지 않는다.
새 빌드는 UUID가 달라 잔존 DB와 5432를 공유하지 않지만 자원 누적은 별도로 정리해야 한다.

운영 검증은 격리된 두 테스트 DB를 동시에 띄워 각 DNS 이름으로 접속하고, 한쪽 데이터가
다른 쪽에 나타나지 않는지 확인한다. 한 DB가 남은 상태의 새 실행, 테스트 실패·취소·생성
중간 실패 후 정리, 정리를 두 번 실행하는 경우를 확인한다. Jenkins의 기존 GitLab/외부
네트워크 연결과 기본 경로가 유지되는지도 확인한다. Docker를 사용할 수 없는 로컬의
구문 검사만으로 이 검증을 대신하지 않는다.

모든 CI Job은 일반 Pipeline으로 만들며 Multibranch Pipeline을 사용하지 않는다. 각 Job에서
다음을 공통 설정한다.

1. **New Item → Pipeline**을 선택한다.
2. **Pipeline → Definition**은 `Pipeline script from SCM`을 선택한다.
3. **SCM**은 Git, Repository URL은 이 저장소, Credentials는 읽기 권한이 있는 GitLab
   credential을 선택한다.
4. **Branches to build**는 `*/develop`으로 둔다. 이는 Jenkinsfile을 읽는 기준이다. Webhook
   실행에서는 Jenkinsfile이 GitLab 이벤트의 정확한 SHA로 소스를 다시 checkout한다.
5. 아래 표의 Script Path를 입력한다.

| 권장 Job 이름 | Script Path | GitLab webhook |
|---|---|---|
| `A503-fe-ci` | `infra/jenkins/Jenkinsfile.fe.ci` | 사용 |
| `A503-be-ci` | `infra/jenkins/Jenkinsfile.be.ci` | 사용 |
| `A503-ai-ci` | `infra/jenkins/Jenkinsfile.ai.ci` | 사용 |
| `A503-contracts-ci` | `infra/jenkins/Jenkinsfile.contracts.ci` | 사용 |
| `A503-infra-ci` | `infra/jenkins/Jenkinsfile.infra.ci` | 사용 |

`gitlabSourceBranch`, `gitlabBranch`, `gitlabTargetBranch`, `gitlabBefore`와 같은 이름을 Job
parameter로 만들지 않는다. 일반 Pipeline에서는 같은 이름의 parameter가 webhook 값을
덮어써 변경 감지와 checkout을 잘못 만들 수 있다.

### 순차 실행과 커밋 고정

네 파트 CI는 `disableConcurrentBuilds()`로 같은 Job의 기존 실행이 끝날 때까지 대기한다.
다른 파트 Job은 병렬 실행할 수 있다. 이전 실행을 취소하는 `abortPrevious`는 사용하지 않는다.
단, Jenkins의 큐 이벤트 병합이나 webhook 전달 자체까지 보장하는 설정은 아니다.

`Resolve Commit`은 `currentBuild.getBuildCauses`로 실행 원인만 확인하고 플러그인이 제공한
환경변수를 명시적으로 읽는다. Cause JSON의 `data` 존재를 가정하지 않는다.
Job 파라미터/전역 환경변수에 `gitlab*` 값을 수동으로 주입하지 않는다. 수동 SHA 파라미터는 webhook을 덮어쓰지 않는다.

| 실행 | SHA 출처 | 자동 dev CD |
|---|---|---|
| Push | `env.gitlabAfter` | develop의 FE/BE 검증 성공·변경 감지 시 |
| MR | `env.gitlabMergeRequestLastCommit` | 없음 |
| 수동 | `CI_COMMIT_SHA` 파라미터 | 없음 |

이 Job의 checkout 저장소와 상태 보고 대상은 GitLab 프로젝트 `1444105`로 제한한다.
이벤트 출처는 `gitlabSourceRepoHttpUrl`(없으면 `gitlabSourceRepoURL`)을 저장소의 명시적 허용 URL과 비교한다.
값이 없거나 다른 저장소이면 실패한다. 전체 URL/환경변수는 로그에 출력하지 않는다.
다른 프로젝트의 fork MR, tag 이벤트, 원인을 알 수 없는 자동 실행은 거부한다.
SHA가 없거나 40자리 hexadecimal이 아니거나 전부 0이면 검증 전에 실패한다.
커밋을 가져올 수 없거나 checkout HEAD가 요청 SHA와 다르더라도 실패하며,
브랜치 최신 HEAD로 대체하지 않는다. 대기 중 브랜치가 갱신돼도 최초 요청 SHA를 유지한다.

수동 실행은 **Build with Parameters → CI_COMMIT_SHA**에 검증할 40자리 SHA를 입력한다.
파라미터가 아직 없으면 **Build Now**로 한 번 로드한다. 최초 빈 SHA 실행은 의도적으로
실패할 수 있다. 수동 실행도 해당 SHA에 CI 상태를 기록하므로 승인된 저장소 커밋만 입력한다.

이 변경은 수정된 Jenkinsfile이 Job에 로드된 이후 적용된다. 배포 시 기존 실행이 끝난 뒤
새 설정을 로드하고, `Superseded by` 대신 큐 대기가 발생하는지 확인한다.
SHA 고정은 소스 커밋 검증이며 최신 develop과 합쳐질 결과의 사전 검증은 아니다.

### 변경 경로 감지

GitLab webhook이 네 CI Job을 모두 시작한 뒤 `infra/jenkins/has-changes.sh`가 담당 경로를
판정한다. 변경이 없으면 해당 Job의 Verify stage만 skip한다.

- MR: `origin/${gitlabTargetBranch}`와 현재 HEAD의 전체 차이
- push: 유효한 `gitlabBefore`와 현재 HEAD의 차이
- 그 외 자동 실행: `GIT_PREVIOUS_SUCCESSFUL_COMMIT`, 없으면 `HEAD^`
- 기준 commit을 찾지 못함: 누락 방지를 위해 실행
- Jenkins UI의 **Build with Parameters**: SHA 입력 후 변경 감지를 생략하고 해당 파트 검증 전체 실행

공용 CI 파일인 `infra/jenkins/Dockerfile`, `has-changes.sh`, `run-ci.sh`가 바뀌면 네 파트를
모두 실행한다. `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` 변경은 적용되는
Node 파트를 모두 실행한다.

`contracts/` 변경은 Contracts CI와 BE CI를 모두 실행한다. Contracts CI는 컨트랙트 자체를
검증하고, BE CI는 ABI·이벤트 변경이 Shared·BE 단위 및 integration/e2e 테스트와 호환되는지
검증한다.

## 6. GitLab webhook 연결

각 CI Job의 **Build Triggers**에서 **Build when a change is pushed to GitLab**을 선택한다.

- Push Events와 Created Merge Request Events를 활성화한다.
- 열린 MR의 소스 브랜치 push도 다시 검사하도록 Rebuild open Merge Requests를 설정한다.
- Accepted/Closed Merge Request Events와 Tag Push Events는 활성화하지 않는다.
- Advanced에서 Job 전용 Secret Token을 생성한다.
- 저장 후 각 Job을 한 번 수동 실행해 Pipeline과 trigger 설정을 초기화한다.

GitLab 프로젝트의 **Settings → Webhooks**에 CI Job마다 다음 형태의 URL과 Job 전용 Secret
Token을 등록한다.

```text
https://<jenkins-domain>/project/A503-fe-ci
https://<jenkins-domain>/project/A503-be-ci
https://<jenkins-domain>/project/A503-ai-ci
https://<jenkins-domain>/project/A503-contracts-ci
https://<jenkins-domain>/project/A503-infra-ci
```

`/job/<name>/build`나 `/buildWithParameters` URL은 GitLab plugin을 우회하므로 사용하지 않는다.
GitLab의 webhook Test를 실행한 뒤 Jenkins Console Output에서 `Requested CI commit`, `Verified checkout`과
`Change detection base`를 확인한다. 한 파트만 바꾼 MR에서도 다섯 Job은 시작되며, 관련 없는
네 Job은 성공 상태로 Verify stage를 skip해야 한다.

### Jenkins 결과를 GitLab MR에 표시

Webhook Secret은 GitLab이 Jenkins Job을 시작할 때 사용한다. 반대 방향인 Jenkins → GitLab
상태 보고에는 GitLab `api` scope token으로 설정한 **GitLab connection**이 별도로 필요하다.
저장소 clone credential도 이 둘과 용도가 다르다. 각 Pipeline Job에서 올바른 GitLab
connection을 선택하고 **Test Connection**이 성공하는지 먼저 확인한다.

파트별 CI는 `Run CI`를 `gitlabCommitStatus`로 감싸 프로젝트 ID와 요청 SHA를 명시한다.
동적 SHA가 선언적 options에서 미리 평가되지 않도록 steps/script 안에서 SHA를 재검증한 뒤
wrapper를 호출한다. 내부 단계는 scripted stage/if로 실행하며 UNSTABLE이면 CD 전에 실패 처리한다.
checkout 전에 해당 SHA에 `running`을 보고하고, checkout·검증·CD 예약의 성공/예외 결과를
같은 SHA에 기록한다. SHA 확인 이전 실패는 이전 workspace의 커밋에 상태를 기록하지 않는다.
기존 `updateGitlabCommitStatus` 자동 대상 추론과 중복 보고는 제거했다.

| Job | GitLab status name | 성공 | 실패·unstable | 중단 |
|---|---|---|---|---|
| FE CI | `fe-ci` | `success` | `failed` | `canceled` |
| BE CI | `be-ci` | `success` | `failed` | `canceled` |
| AI CI | `ai-ci` | `success` | `failed` | `canceled` |
| Contracts CI | `contracts-ci` | `success` | `failed` | `canceled` |
| Infra CI | `infra-ci` | `success` | `failed` | `canceled` |

담당 경로 변경이 없어 `Verify`가 skip된 Job도 Pipeline은 정상 성공이므로 `success`를 보낸다.
MR에서는 다섯 status가 모두 표시되는지 확인한다. Jenkinsfile 자체는 일반 Pipeline Job의
`*/develop`에서 먼저 읽으므로 이 상태 보고 기능은 `develop` 머지 후 첫 Webhook부터 적용된다.

플러그인의 상태 API 오류는 Jenkins Console에만 기록되고 빌드가 계속될 수 있으므로,
Jenkins 성공 표시만으로 GitLab 상태 보고 성공까지 판단하지 않는다. 기존 HTTP 400 문제의
해결 여부는 실제 SHA의 external status를 조회해 별도 확인한다.

로컬 정책 회귀 검사: `groovy infra/jenkins/test-ci-policy.groovy` (Groovy 4).
실제 Jenkinsfile의 SHA 선택·검증·checkout·CD 조건 코드를 실행하며, Jenkins 플러그인과
큐 스케줄러는 모의 검사 범위에 포함되지 않는다. 운영에서는 플러그인 버전과 Pipeline
Syntax에서 `gitlabCommitStatus.builds.projectId/revisionHash` 지원을 확인하고,
서로 다른 브랜치의 연속 push와 동일 브랜치 A/B push로 SHA 일치·순차 대기를 검증한다.

구현 근거: [GitLab Pipeline steps](https://www.jenkins.io/doc/pipeline/steps/gitlab-plugin/),
[GitLab cause 데이터](https://github.com/jenkinsci/gitlab-plugin/blob/master/src/main/java/com/dabsquared/gitlabjenkins/cause/CauseData.java).

GitLab CI pipeline은 생성되지 않으므로 MR의 병합 조건은 Jenkins가 보고하는 `fe-ci`, `be-ci`,
`ai-ci`, `contracts-ci`, `infra-ci` external status를 기준으로 확인한다. 저장소의 **Pipelines must succeed**
설정이 external status를 정상적으로 인정하는지는 파일 제거 후 첫 MR에서 반드시 확인한다.

## 7. FE/BE CD

FE/BE CD는 Registry나 EC2 SSH를 사용하지 않는다. Jenkins가 commit SHA 태그의 로컬 이미지를
빌드하고 같은 Docker daemon의 Compose에서 사용한다.

```text
pred-block-fe:<git-commit-sha>
pred-block-be:<git-commit-sha>
pred-block-be-migration:<git-commit-sha>
```

| Job 이름 | Script Path | 현재 사용 범위 |
|---|---|---|
| `A503-fe-cd` | `infra/jenkins/Jenkinsfile.fe.cd` | 수동 실행 + develop CI 자동 호출 |
| `A503-be-cd` | `infra/jenkins/Jenkinsfile.be.cd` | 수동 실행 + develop CI 자동 호출 |
| `A503-ai-cd` | `infra/jenkins/Jenkinsfile.ai.cd` | 수동 실행 + develop AI CI 자동 호출 |
| `A503-infra-cd` | `infra/jenkins/Jenkinsfile.infra.cd` | **수동 실행만** (자동 호출 없음) |

FE/BE/AI CD Job도 일반 Pipeline과 `Pipeline script from SCM`으로 만든다. **Branches to build**는
`*/develop`으로 고정한다. 이는 Jenkinsfile을 읽는 기준일 뿐이며, 실제 배포 소스는 Pipeline이
아래 두 parameter를 검증한 뒤 명시적으로 checkout한다. GitLab webhook은 CD Job에 연결하지
않는다.

| Parameter | dev 배포 값 | 설명 |
|---|---|---|
| `DEPLOY_BRANCH` | `develop` | `develop → dev`, `master → prod`만 허용한다. |
| `GIT_COMMIT` | `git rev-parse origin/develop` 결과 | 배포할 branch 이력에 포함된 40자리 SHA만 허용한다. |

Declarative Pipeline의 parameter가 아직 Job 화면에 나타나지 않으면 **Build Now**를 한 번
실행한다. 첫 실행은 빈 `GIT_COMMIT` 때문에 의도대로 실패할 수 있으며, 이후 **Build with
Parameters**에서 위 값을 입력해 dev CD를 실행한다. CD는 전달받은 SHA가 `origin/develop`
이력에 포함됐는지 확인하고 해당 commit을 detached HEAD로 checkout한다.

CD는 다음 순서로 동작한다.

1. branch와 40자리 commit SHA 형식을 검증한다.
2. SHA가 대상 remote branch 이력에 포함됐는지 확인하고 정확히 그 commit을 checkout한다.
3. checkout한 SHA와 이미지 태그용 SHA가 같은지 다시 확인한다.
4. commit SHA 태그로 runtime 이미지를 빌드한다.
5. BE는 migration 이미지를 추가로 빌드한다.
6. PostgreSQL을 기동하고 healthcheck를 기다린다.
7. BE migration을 일회성 컨테이너로 실행한다.
8. 대상 서비스만 `--no-deps`로 교체한다.
9. 최대 150초 동안 healthcheck를 확인한다.
10. 실패하면 직전 이미지로 서비스 rollback을 시도하고 Job을 실패 처리한다.

`master → prod`는 checkout 검증 뒤에도 Jenkins의 별도 승인 입력을 통과해야 한다. 실제 prod
배포는 dev 이미지·migration·rollback 검증이 끝나기 전까지 승인하지 않는다.

FE와 BE 이미지 빌드는 병렬 실행될 수 있지만, 같은 환경의 migration과 Compose 갱신은
`jenkins-home/deploy-locks`의 환경별 잠금으로 직렬화한다. DB migration 자체는 자동
rollback하지 않는다. destructive schema 변경은 expand/contract 방식으로 배포해야 한다.

### 자동 CI → dev CD 연결

FE·BE·AI CI는 다음 조건을 모두 만족할 때만 해당 dev CD Job을 비동기로 예약한다.

- Jenkins 사용자가 누른 수동 CI가 아닌 GitLab Webhook 실행
- MR pipeline이 아닌 push 실행
- source branch가 정확히 `develop`
- 변경 경로 감지 결과 `PART_CHANGED=true`
- Verify stage 성공

CI는 `git rev-parse HEAD`로 실제 검증한 commit을 구하고 40자리 hexadecimal SHA인지 확인한 뒤
`DEPLOY_BRANCH=develop`, `GIT_COMMIT=<검증한 SHA>`를 전달한다. FE CI는 `A503-fe-cd`, BE CI는
`A503-be-cd`, AI CI는 `A503-ai-cd`를 호출한다. 공용 파일 변경으로 여러 파트가 모두
검증되면 해당 CD가 각각 예약되며,
Compose 갱신은 기존 환경별 deploy lock이 직렬화한다.

호출은 `wait: false`이므로 `fe-ci`·`be-ci` GitLab status는 코드 검증 결과만 나타낸다. 이미지
빌드, migration, healthcheck와 rollback 결과는 downstream CD Job에서 확인한다. Job 예약 자체가
실패하면 Trigger stage와 CI가 실패한다.

`master → prod`는 자동 호출하지 않는다. 기존 CD Job의 수동 parameter 입력과 production 승인
단계를 유지한다.

### Compose 설정만 반영하기

이미지를 바꾸지 않고 Compose 설정만 서버에 적용해야 할 때가 있다. 네트워크 추가처럼
`infra/compose` 아래만 변경된 경우다. 이때 파트 CD를 돌리면 이미지가 교체되고 BE CD는
DB 마이그레이션까지 실행하므로 변경 범위와 맞지 않는다.

이 반영은 `A503-infra-cd` Job으로 수행한다. Job은 다음 세 파라미터를 받는다.

| 파라미터 | 값 | 의미 |
|---|---|---|
| `DEPLOY_BRANCH` | `develop` \| `master` | 소스 리비전과 대상 환경. develop은 dev, master는 prod |
| `CONFIG_TARGET` | `app` \| `ai` | `app`은 FE/BE/PostgreSQL project, `ai`는 AI/chatbot project |
| `GIT_COMMIT` | 40자리 SHA | CI가 검증한 commit. 이 SHA로 detached checkout한다 |

`DEPLOY_BRANCH`와 `CONFIG_TARGET`은 서로 다른 축이다. `dev`/`prod`는 환경이고 `ai`는 환경
구분이 없는 단일 project이므로, 환경은 브랜치가 결정하고 대상만 따로 지정한다.
`master`를 고르면 파트 CD와 동일하게 Jenkins 승인 입력을 통과해야 한다.

Job은 `infra/jenkins/run-config-cd.sh`를 호출하고, 그 스크립트는 파트 CD와 **같은 lock 파일**로
`flock`을 잡아 같은 환경의 배포와 직렬화한다.

**자동 트리거는 없다.** infra CI가 성공해도 이 Job을 호출하지 않는다. `config` 모드에 롤백이
없고 project 전체를 `up -d`해 다운타임이 발생하므로, 사람이 시점을 정해 실행한다.

Jenkins를 쓸 수 없을 때는 EC2에서 직접 실행할 수 있다. 이 경우 checkout이 최신인지 반드시
먼저 확인한다. 뒤처진 checkout으로 실행하면 옛 스크립트가 돌아 엉뚱한 오류가 난다.

```bash
cd /srv/pred-block/develop
git fetch origin && git switch develop && git pull --ff-only origin develop
bash infra/deploy/deploy-compose.sh config dev
```

- 대상 서비스의 **현재 실행 중 이미지를 읽어 그대로 다시 사용한다.** 이미지 태그가 바뀌지
  않는다.
- 서비스가 실행 중이 아니면 이미지를 알 수 없으므로 **실패한다.** 최초 기동은 파트 CD가
  담당한다. 이는 존재하지 않는 placeholder 이미지로 컨테이너가 재생성되는 것을 막기 위한
  의도된 동작이다.
- **마이그레이션 컨테이너를 실행하지 않는다.** `build`와 `pull`도 실행하지 않는다.
- 파트 CD와 달리 `--no-deps` 없이 project 전체를 `up -d`한다. 설정 변경이 여러 서비스에
  걸칠 수 있기 때문이다.
- **롤백이 없다.** 실패 원인이 Compose 파일 자체이므로 스크립트가 되돌릴 수 없다. 실패하면
  저장소에서 설정을 되돌린 뒤 다시 실행한다.

## 8. 배포 상태와 rollback 확인

dev 수동 CD 후 EC2에서 Compose project와 health endpoint를 확인한다.

```bash
docker ps --filter label=com.docker.compose.project=pred-block-dev \
  --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
curl -fsS http://127.0.0.1:14001/
curl -fsS http://127.0.0.1:13001/api/v1/health
```

실패 검증은 prod가 아닌 dev에서만 수행한다. 기존 이미지 태그를 기록하고 healthcheck가 실패하는
후보 이미지를 배포했을 때 다음을 확인한다.

- Jenkins Job은 실패한다.
- Console Output에 `Deployment health check failed; rollback requested.`가 남는다.
- 대상 컨테이너의 최종 이미지는 기록한 기존 이미지로 돌아온다.
- endpoint가 다시 정상 응답한다.
- BE migration을 실행한 경우 DB schema는 자동 복구되지 않는다.

## 9. AI CD

AI CI와 AI CD는 FE/BE와 동일한 EC2에서 실행한다. `A503-ai-cd`는 일반 Pipeline Job으로
구성하며 Script Path는
`infra/jenkins/Jenkinsfile.ai.cd`, Branches to build는 `*/develop`으로 둔다. CD Job 자체에는
GitLab webhook을 연결하지 않는다.

AI CD는 FE/BE CD와 동일하게 `DEPLOY_BRANCH`와 `GIT_COMMIT`을 검증하고, 대상 브랜치 이력에
포함된 정확한 SHA를 detached checkout한다. `develop`은 `dev`, `master`는 `prod`로 매핑하며,
prod 배포는 별도 승인 입력을 거친다. AI CI의 develop push 성공 시에만 `GIT_COMMIT`을 전달해
CD를 비동기로 예약한다. MR·수동 CI·AI 비대상 변경에서는 자동 CD를 예약하지 않는다.

AI CD도 FE/BE CD와 동일하게 Jenkins가 실행되는 EC2의 Docker daemon을 사용한다. AI 이미지에는
`pred-block-ai:<commit-sha>` 태그를 붙이고, `/etc/pred-block/ai.env`를 주입한
`compose.ai.yml`에서 `ai`와 `chatbot` 컨테이너를 함께 교체한다. 챗봇 이미지는
`pred-block-ai-chatbot:<commit-sha>`로 태그하며, Registry·SSH credential은 필요하지 않다.
AI CD 실행 전에 `pred-block-ai-data`의 pgvector가 공유 네트워크에 연결되어 있어야 한다.
두 애플리케이션 컨테이너의 healthcheck가 모두 성공해야 배포가 완료되며, 실패하면 기존
AI·챗봇 이미지를 함께 rollback한다.

최초 AI 데이터 기동은 다음 순서로 수행한다.

```bash
docker network inspect pred-block-ai-network >/dev/null 2>&1 || \
  docker network create --driver bridge pred-block-ai-network
docker compose --env-file /etc/pred-block/ai-data.env \
  -f infra/compose/compose.ai-data.yml up -d
```

`/etc/pred-block/ai.env`에는 pgvector 서비스명을 사용한 `PGVECTOR_URL`과
`KBO_CHATBOT_BASE_URL=http://chatbot:8010`(기본값)을 설정한다.

## 10. 도입 검증 체크리스트

1. `pred-block-infra` Jenkins가 healthy이고 재생성 후에도 설정이 남는다.
2. Jenkins 컨테이너에서 Node, pnpm, Python, uv, Docker CLI/Compose 버전이 확인된다.
3. 컨테이너의 `docker version`에 Client와 Server가 모두 표시된다.
4. FE/BE/AI/Contracts CI를 한 번씩 수동 실행한다.
5. BE CI에서 임시 PostgreSQL 준비, migration·drift, 단위 389건과 integration/e2e 181건, 종료 후 컨테이너 정리를 확인한다.
6. FE 전용 변경과 공용 CI 변경으로 실행/skip 조합을 확인한다.
7. `contracts/` 변경에서 Contracts CI와 BE CI가 모두 실행되는지 확인한다.
8. GitLab CI pipeline이 생성되지 않고 Jenkins external status 다섯 개가 MR 병합 조건으로 인정되는지 확인한다.
9. MR과 push webhook의 `Change detection base`가 의도한 ref인지 확인한다.
10. FE/BE/AI CD에 `DEPLOY_BRANCH=develop`과 최신 develop의 40자리 `GIT_COMMIT`을 전달해 각각 수동 실행한다.
11. `pred-block-dev` 세 서비스와 내부 health endpoint를 확인한다.
12. dev에서 서비스 rollback을 검증하고 DB migration 비가역성을 확인한다.
13. develop push에서 대상 FE/BE/AI CI 성공 후 해당 CD만 예약되고, 전달한 SHA로 dev 배포되는지 확인한다.
14. MR·기능 브랜치·수동 CI·비대상 경로에서는 CD가 예약되지 않는지 확인한다.
15. prod 배포는 자동화하지 않고 기존 수동 승인 절차를 검증한다.

EC2 Jenkins runtime, 파트별 CI 실행/skip, GitLab Commit Status, FE·BE 수동 dev 배포와
rollback은 검증되었다. 자동 CI → dev CD 연결 변경은 `develop`에 머지된 뒤 다음 push에서 실제
downstream Job 예약, 전달 SHA와 최종 healthcheck를 확인한다.

## 11. dev/prod 체인 키 공유 제약과 dev 쓰기 중지 (S15P21A503-533 추가)

### 11-1. 제약 — **같은 배포를 공유할 때만** `CHAIN_ADAPTER=rpc` 가 한 환경이다

> ✅ **2026-09-18 해소.** 분리 배포(S15P21A503-704)로 dev·prod 가 **서로 다른 컨트랙트**를
> 쓰게 되면서 아래 제약의 전제가 사라졌다. **지금은 둘 다 `rpc` 인 것이 정상 구성이다.**
> 이 절은 *"왜 한때 금지였는가"* 와 *"어떤 조건에서 다시 금지가 되는가"* 를 남긴다.

**전에는 dev 와 prod 가 같은 Polygon Amoy 배포를 공유했다.** 지금은 갈라져 있다.

| 환경 | 배포 산출물 | `PredictionMarket` |
|---|---|---|
| dev | [`contracts/deployments/80002.dev.json`](../contracts/deployments/80002.dev.json) | `0x320a9be1EDCe06db54c62655FF7d73a8C40265f4` |
| prod | [`contracts/deployments/80002.prod.json`](../contracts/deployments/80002.prod.json) | `0x5738B08408DE16eA491A5810F470b7bDfA87bE24` |

`PredictionMarket`은 생성자에서 `admin`과 `relayer`를 고정하고 **이 둘을 바꾸는 setter가
없다.** 그래서 **하나의 배포를 두 환경이 공유하면** 두 `/etc/pred-block/*.env`가 **같은**
`CHAIN_ADMIN_PRIVATE_KEY`와 `CHAIN_RELAYER_PRIVATE_KEY`를 담을 수밖에 없다.

🔴 **그 경우에만 두 환경을 동시에 `CHAIN_ADAPTER=rpc`로 두지 않는다.** 배포가 갈라져 있으면
계정도 갈라지므로 아래 논스 경합이 성립하지 않는다.

⚠️ **다시 금지가 되는 조건은 하나다 — 두 환경의 `CHAIN_MARKET_ADDRESS` 가 같아질 때.**
재배포를 한쪽만 하거나, 주소를 복사해 넣으면 그렇게 된다. 판정은 11-7 에 있다.

논스는 계정당 하나의 순번이다. 두 백엔드가 같은 계정으로 쓰면 서로의 순번을 모른 채 같은
번호를 집는다(`be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts:264` —
`signer.getNonce('pending')`). 한쪽만 채굴되고 밀린 쪽은 `nonce too low`로 떨어진다.

**그 실패가 오류로 드러나지 않는 것이 이 제약의 핵심이다.** 같은 어댑터의
`broadcast()`가 `nonce too low`를 성공으로 흡수한다(같은 파일 `122-134`, `309-316`).
재브로드캐스트가 정상 동작이라 필요한 설계이며, **"같은 계정을 한 프로세스만 쓴다"를
전제로 안전하다.** 전제가 깨지면 이렇게 끝난다.

1. 밀린 민팅이 채굴되지 않는데 오류도 로그도 남지 않는다
2. 충전 원장 줄이 `PAID`로 남는다
3. 워커가 같은 바이트를 반복 재브로드캐스트한다
   (`be/src/modules/point-transactions/charge-mint.worker.ts:190-213`)
4. 상한에 닿으면 `MINT_DELAY_MANUAL_REVIEW:`가 붙고 자동 재시도가 멈춘다 — **사람이
   판단해야 한다**(`be/src/modules/point-transactions/charge-recovery.service.ts:232-247`)

관리자 계정은 민팅만 보내는 것이 아니다. `createEvent`·`settle`·`cancel`이 같은 계정을
쓰고, 서명한 논스를 브로드캐스트하지 못하면 그 번호가 비어 **후속 관리자 트랜잭션이 전부
막힌다**(`be/src/clients/chain/admin-tx.port.ts:147-151`).

릴레이어 계정(`placeBetBatch`·`claimFor`·`withdrawFor`)도 같은 충돌을 겪지만, 그쪽은
`nonce too low`를 흡수하지 않고 `NONCE_CONFLICT`로 올린다
(`be/src/clients/chain/adapters/ethers-error.ts:132-134`). **릴레이어 충돌은 시끄럽고
관리자 민팅 충돌은 조용하다.** 조용한 쪽이 더 위험하다.

⚠️ **코드에는 이를 막는 장치가 없다.** "이 키를 다른 인스턴스가 이미 쓰고 있는가"는
프로세스 밖의 사실이라 `env.schema.ts`가 검사할 수 없다. 사람이 지키는 규칙이고 이 절이
그 유일한 안전장치다.

### 11-2. 현재 운영 규칙

| 환경 | `CHAIN_ADAPTER` | 보는 배포 | 뜻 |
|---|---|---|---|
| prod (`/etc/pred-block/prod.env`) | `rpc` | `80002.prod.json` | 체인에 읽고 쓴다 |
| dev (`/etc/pred-block/dev.env`) | `rpc` | `80002.dev.json` | 체인에 읽고 쓴다 |

**둘 다 `rpc` 이고 그것이 정상이다** (2026-09-18, 분리 배포 이후). 서로 다른 컨트랙트라
관리자·릴레이어 계정도 갈라져 있어 논스를 다투지 않는다.

🔴 **이 표는 스냅샷이다. 실제로 어긋난 적이 있다** (S15P21A503-592, 2026-09-16). 믿지 말고
**11-7 로 확인한다.** 그때 위험했던 것은 *"둘 다 `rpc`"* 자체가 아니라 **같은 주소를 보면서
둘 다 `rpc`** 인 상태였다.

⚠️ **Alchemy 무료 티어의 월 30M CU 는 계정 단위다.** 인덱서 두 대가 한 계정을 나눠 쓰면
약 3.5일에 소진되고, 소진되면 느려지는 것이 아니라 **멈춘다.** 두 환경은 **서로 다른
Alchemy 계정**을 써야 한다 (S15P21A503-610).

**유저 테스트는 prod 에서 한다** (2026-09-16 결정). 결정은 그대로다 — 다만 **이유가 바뀌었다.**
전에는 *"dev 를 `rpc` 로 올릴 유인을 없애기 위해"* 였는데(11-1 의 금지), 지금은 dev 도 `rpc` 라
그 이유가 사라졌다. 남은 이유는 **실제로 내보내는 것과 같은 환경에서 검증한다**는 것이다.

아래는 dev 를 `mock` 으로 내려야 할 때(로컬 개발 집중·Alchemy 한도 절약) 잃는 것이다.

- 인덱서가 한 틱도 완주하지 않는다. dev 화면의 온체인 반영이 갱신되지 않는다
- 관리자·릴레이어 전송이 메모리에만 기록된다(`Mock*TxAdapter`)
- 온체인 왕복을 확인해야 하면 로컬 hardhat(`pnpm chain:node`)을 쓰거나 prod에서 본다

dev DB의 `indexer_cursors` 행은 남는다. `mock`에서는 커서를 갱신하는 지점까지 도달하지
않으므로(`be/src/indexer/indexer.service.ts:144`의 `if (safeHead <= 0n) return;`),
나중에 `rpc`로 되돌리면 멈춘 지점부터 이어서 읽는다.

### 11-3. 적용 ① — `/etc/pred-block/dev.env` 수정

EC2에서 수행한다. **파일 전체를 출력하지 않는다** — 같은 파일에 개인키와 JWT 시크릿이 있다.

```bash
# 백업. -a 가 소유·권한·타임스탬프를 함께 보존한다
sudo cp -a /etc/pred-block/dev.env \
  "/etc/pred-block/dev.env.bak-$(date +%Y%m%d%H%M%S)"

# 현재 값 확인. 이 한 줄만 출력한다
sudo grep -n '^CHAIN_ADAPTER=' /etc/pred-block/dev.env
```

출력이 `CHAIN_ADAPTER=rpc`이면 값을 바꾼다.

```bash
sudo sed -i 's/^CHAIN_ADAPTER=.*/CHAIN_ADAPTER=mock/' /etc/pred-block/dev.env
```

출력이 **아무것도 없으면** 줄 자체가 없는 것이므로 추가한다.

```bash
echo 'CHAIN_ADAPTER=mock' | sudo tee -a /etc/pred-block/dev.env >/dev/null
```

🔴 **줄을 지우거나 주석 처리하지 않는다.** `CHAIN_ADAPTER`에는 기본값이 없어
(`be/src/common/config/env.schema.ts:26` — `z.enum(['mock', 'rpc'])`) 값이 없으면 백엔드가
부팅에 실패한다.

🔴 **`CHAIN_RPC_URL`·주소 두 개·개인키 두 개를 지우지 않는다.** 스키마의 필수 검증은
`rpc`일 때만 걸리므로 `mock`에서는 남아 있어도 무해하고, 남겨 둬야 되돌리기가 한 줄로 끝난다.

편집 뒤 권한과 소유 그룹을 다시 못박는다. `sed -i`가 보존해 주기를 기대하지 않는다.
§2와 같은 값이다.

```bash
DOCKER_GROUP="$(stat -c '%G' /var/run/docker.sock)"
sudo chown root:"$DOCKER_GROUP" /etc/pred-block/dev.env
sudo chmod 0640 /etc/pred-block/dev.env
sudo stat -c '%U %G %a %n' /etc/pred-block/dev.env
```

마지막 명령이 `root <docker그룹> 640 /etc/pred-block/dev.env`를 출력해야 한다.
백업 파일도 같은 디렉터리에 있으므로 비밀값을 담고 있다. **되돌리기가 끝났다고 판단되면
지운다.**

### 11-4. 적용 ② — dev 백엔드만 재생성

`infra/deploy/deploy-compose.sh config dev`를 쓰지 않는다. 그쪽은 project 전체를
`up -d`해서 frontend와 PostgreSQL까지 재생성하고(같은 파일 `83`행), `--force-recreate`를
쓰지 않아 env 파일 변경만으로 컨테이너가 반드시 재생성되는지 보장되지 않는다.

```bash
cd /srv/pred-block/develop

# compose.yml 이 넷 다 ${...:?required} 로 요구한다. backend 하나만 올려도
# 파일 전체가 보간되므로 frontend 쪽 값까지 필요하다.
export APP_ENV_FILE=/etc/pred-block/dev.env
export BE_HOST_PORT=13001 FE_HOST_PORT=14001

# 이미지를 바꾸는 작업이 아니다. 실행 중인 이미지를 읽어 그대로 다시 쓴다.
be_cid="$(docker ps -q \
  --filter label=com.docker.compose.project=pred-block-dev \
  --filter label=com.docker.compose.service=backend)"
fe_cid="$(docker ps -q \
  --filter label=com.docker.compose.project=pred-block-dev \
  --filter label=com.docker.compose.service=frontend)"
BE_IMAGE="$(docker inspect --format '{{.Config.Image}}' "$be_cid")"
FE_IMAGE="$(docker inspect --format '{{.Config.Image}}' "$fe_cid")"
export BE_IMAGE FE_IMAGE
echo "BE_IMAGE=$BE_IMAGE"

docker compose --env-file /etc/pred-block/dev.env \
  -f infra/compose/compose.yml -f infra/compose/compose.dev.yml \
  up -d --no-deps --force-recreate backend
```

- `compose.dev.yml`이 `name: pred-block-dev`를 선언하므로 `-p`가 필요 없다.
- `--no-deps`가 PostgreSQL과 frontend를 건드리지 않게 한다.
- `--force-recreate`가 env 파일 변경을 확실히 반영시킨다.
- 재생성 동안 dev 백엔드는 잠깐 내려간다. prod에는 영향이 없다.
- `be_cid`나 `fe_cid`가 비면 그 서비스가 실행 중이 아니라는 뜻이다. 이 절차는 이미 떠
  있는 dev를 고치는 것이므로, 그때는 먼저 BE/FE CD로 정상 기동시킨다.

### 11-5. 적용 ③ — 적용됐는지 확인

세 가지를 본다. **①이 가장 직접적인 증거다.**

**① 기동 로그에 rpc 어댑터 표식이 없다**

rpc 분기에서만 찍히는 로그가 둘 있다 —
`be/src/clients/chain/admin-tx.module.ts:62-64`의 `관리자 전송 계정 0x…`와
`be/src/clients/chain/relayer-tx.module.ts:53-55`의 `릴레이어 전송 계정 0x…`다.
mock 분기는 그보다 먼저 return하므로 **이 두 줄이 아예 찍히지 않는다.**

```bash
be_cid="$(docker ps -q \
  --filter label=com.docker.compose.project=pred-block-dev \
  --filter label=com.docker.compose.service=backend)"
docker logs "$be_cid" 2>&1 | grep -cE '관리자 전송 계정|릴레이어 전송 계정'
```

**`0`이 나오면 통과다.** (`grep -c`는 0건일 때 종료코드 1을 낸다. 출력 숫자를 본다.)
`2`가 나오면 아직 rpc로 떠 있는 것이다 — env 파일을 다시 확인하고 11-4를 다시 실행한다.

**② 컨테이너에 주입된 값이 `mock`이다**

```bash
docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$be_cid" \
  | grep '^CHAIN_ADAPTER='
```

`CHAIN_ADAPTER=mock`이 나와야 한다. `grep`으로 한 줄만 남긴다 — 같은 목록에 개인키가 있다.

**③ 인덱서가 멈춰 있다**

```bash
curl -fsS http://127.0.0.1:13001/api/v1/health
```

`indexer.safeHead`와 `indexer.lastTickAt`이 `null`, `indexer.lag`도 `null`이어야 한다.
mock 체인의 블록 높이가 `0`이라 인덱서 틱이 `safeHead <= 0`에서 끝나고, 성공 기록이
한 번도 남지 않기 때문이다(`be/src/indexer/indexer.service.ts:144`,
`be/src/common/health/health.controller.ts:60-77`). `indexer.lastProcessedBlock`은 이전
Amoy 커서 값이 그대로 보일 수 있다 — **그 값이 더 이상 전진하지 않는 것**이 확인 지점이다.

**④ (선택) 체인 쪽에서 본다**

prod 백엔드 로그의 `관리자 전송 계정 0x…`에서 주소를 얻어
`https://amoy.polygonscan.com/address/<주소>`에서 트랜잭션을 본다. dev를 내린 뒤로는 prod가
보낸 것만 남아야 한다. 외부 서비스라 지연이 있을 수 있다.

### 11-6. 되돌리기

⚠️ **배포가 갈라진 지금은 prod 를 내릴 필요가 없다.** 두 환경이 서로 다른 컨트랙트를 보므로
동시에 `rpc` 여도 논스를 다투지 않는다 (11-1). **두 환경의 `CHAIN_MARKET_ADDRESS` 가 같을
때만** prod 를 먼저 내린다.

```bash
sudo sed -i 's/^CHAIN_ADAPTER=.*/CHAIN_ADAPTER=rpc/' /etc/pred-block/dev.env
```

백업에서 되돌려도 된다.

```bash
sudo cp -a /etc/pred-block/dev.env.bak-<타임스탬프> /etc/pred-block/dev.env
```

어느 쪽이든 11-3의 `chown`·`chmod`·`stat`을 다시 실행해 권한을 확인하고, 11-4로 백엔드를
재생성한다. 확인은 11-5의 ①을 뒤집어 읽는다 — 이번에는 다음이 **`2`**여야 한다.

```bash
docker logs "$be_cid" 2>&1 | grep -cE '관리자 전송 계정|릴레이어 전송 계정'
```

### 11-7. 어긋났는지 확인한다 — SSH 없이 (S15P21A503-592 추가)

11-2 의 표는 **스냅샷이라 낡는다.** 실제로 2026-09-16 에 **같은 배포를 보면서 둘 다 `rpc`**
인 것이 발견됐다. 문서는 옳았고 설정이 어긋나 있었다.

⚠️ **분리 배포(2026-09-18) 이후로는 `safeHead` 만으로 판정할 수 없다.** 둘 다 숫자인 것이
정상이 됐다. **주소까지 봐야 한다** — 아래 표 다음의 두 번째 확인이 그것이다.

🔴 **어긋나도 아무 경보가 없다.** 인덱서는 양쪽 다 정상으로 보이고(읽기라 논스를 쓰지
않는다), 위험은 **쓰기가 일어나는 순간** 조용히 터진다. 그래서 주기적으로 확인할 값싼
방법이 필요하다.

**헬스 엔드포인트의 `safeHead` 하나로 판정된다.** SSH 도 `docker exec` 도 필요 없다.

```bash
curl -sS https://j15a503.p.ssafy.io/api/v1/health        # prod
curl -sS http://j15a503.p.ssafy.io:8001/api/v1/health    # dev
```

| `indexer.safeHead` | `CHAIN_ADAPTER` | 판정 |
|---|---|---|
| **숫자** (+ `lastTickAt` 있음) | `rpc` | 체인에 붙어 있다 |
| **`null`** (+ `lag`·`lastTickAt` 도 `null`) | `mock` | 체인에 안 붙는다 |

`mock` 에서는 틱이 `safeHead <= 0` 에서 멈춰(`be/src/indexer/indexer.service.ts`) 그 위의
값들이 채워지지 않는다. `lastProcessedBlock` 은 **남는다** — 11-2 가 적은 대로 커서 행은
그대로이기 때문이고, 그 값만 보고 "돌고 있다" 고 판단하면 안 된다.

**둘 다 `safeHead` 가 숫자인 것은 이제 정상이다** (11-2). 문제는 그때 **같은 컨트랙트를
보는 경우**다.

```bash
docker exec pred-block-prod-backend-1 printenv CHAIN_MARKET_ADDRESS
docker exec pred-block-dev-backend-1  printenv CHAIN_MARKET_ADDRESS
```

🔴 **두 값이 같으면 11-1 의 금지 상태다.** 그 즉시 한쪽을 `mock` 으로 내린다(11-3 ~ 11-5).
어느 쪽을 내릴지는 **그 시점에 체인에 써야 하는 쪽이 어디인가**로 정한다.

⚠️ 이 확인만 SSH 가 필요하다. 헬스 응답은 주소를 노출하지 않는다 — 공개 엔드포인트에 배포
주소를 싣지 않는 편이 낫다고 보아 그대로 두었다.

> 이 확인이 가능해진 것은 S15P21A503-552 로 prod 에 TLS 가 서면서 공개 주소로 헬스를 읽을
> 수 있게 된 덕분이다. dev 는 원래 8001 로 열려 있었다.

그리고 `/api/v1/health`의 `indexer.lag`이 줄어드는지 본다. 멈춰 있던 동안 Amoy에 쌓인
블록을 따라잡아야 하므로 처음에는 큰 값이 나온다.

# AI CI 테스트 데이터 (S15P21A503-310 추가)

`run-ci.sh ai`는 기존 AI 테스트를 수정하거나 제외하지 않고 실행한다.
Git에서 제외된 `ai/dataset/kbo_2026_teamrank.json`이 없으면
`infra/jenkins/run-ai-tests.py`가 `fixtures/teamrank.json`의 합성 데이터를 임시로 준비한다.
이 데이터는 실제 시즌 기록이 아니며 운영 배포/크롤링에 사용하지 않는다.

기존 파일은 배타적 생성 모드로 보호하며 덮어쓰거나 삭제하지 않는다.
이번 실행이 만든 파일은 테스트 성공/실패 및 정상적인 SIGTERM 처리 후 제거한다.
SIGKILL, 전원 종료처럼 정리 코드를 실행할 수 없는 중단은 보장하지 않는다.
이 경우 Jenkins workspace의 해당 파일이 CI fixture인지 확인한 후 정리해야 한다.
테스트 실행 중 같은 workspace의 데이터 파일을 외부에서 교체하지 않는다.

`test-ai-dataset.py`는 데이터 준비·보존·예외 정리를 검사한 뒤 기존 AI 전체 테스트를 실행하도록 CI에 연결했다.
CI 통과는 운영 서버의 데이터 공급이나 파일 누락 대응이 해결됐음을 뜻하지 않는다.
