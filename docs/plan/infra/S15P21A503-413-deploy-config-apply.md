# S15P21A503-413 — deploy-compose.sh 설정 적용과 이미지 교체 분리 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-413](https://ssafy.atlassian.net/browse/S15P21A503-413) |
| 제목 | deploy-compose.sh 설정 적용과 이미지 교체 분리 |
| 브랜치 | `chore/S15P21A503-413-deploy-config-apply` |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2 — [DEV] 개발 관련 기본 세팅 준비](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| 완료 기준 | 실행 중 이미지를 유지한 채 Compose 설정만 적용하는 모드가 동작하고, 그 경로에서 마이그레이션이 실행되지 않으며, 필요한 external 네트워크를 멱등하게 생성한다. |
| 관계 | 이 티켓이 [S15P21A503-414](https://ssafy.atlassian.net/browse/S15P21A503-414)(infra CD Job)를 `blocks` 한다 |

## 왜 이 작업이 필요한가

**1. 설정만 바꾸려면 관련 없는 배포를 돌려야 한다.**
`deploy-compose.sh`는 "이미지 교체"와 "Compose 설정 적용"이 한 덩어리다. 네트워크 한 줄을
바꾸려면 BE CD를 실행해야 하고, 그 경로는 `be` 분기에서 **DB 마이그레이션 컨테이너를
실행한다**(`deploy-compose.sh:34`). 설정 변경 하나가 스키마 변경 작업을 끌고 오는 구조다.

**2. external 네트워크를 아무도 만들지 않는다.**
네트워크 생성 코드는 `ai` 분기 안에만 있고 `AI_NETWORK_NAME` 하나만 다룬다
(`deploy-compose.sh:18-20`). S15P21A503-398에서 `compose.yml`에 `backend-ai`·`backend-scraper`를
`external: true`로 추가했지만 생성 단계가 없어, 머지 후 자동 트리거된 dev CD가
`network ... declared as external, but could not be found`로 실패했다. 지금은 사람이 수동으로
만들어 해결한 상태이며 **코드에는 여전히 없다.** EC2를 재구성하거나 네트워크를 지우면
같은 곳에서 다시 깨진다.

## 현재 상태

`deploy-compose.sh <part> <environment> <image> [migration_image] [chatbot_image]`

| 분기 | 하는 일 |
|---|---|
| `ai` | `AI_IMAGE`·`CHATBOT_IMAGE`·`AI_ENV_FILE` 설정 → **AI 네트워크만** 멱등 생성 → chatbot·ai 순차 기동 → health 확인 → 실패 시 이전 이미지로 롤백 |
| `fe`/`be` | `APP_ENV_FILE`·host port·`BE_IMAGE`·`FE_IMAGE` 설정 → `up -d postgres` → **`be`면 마이그레이션 컨테이너 실행** → 해당 서비스만 `up -d --no-deps` → health 확인 → 실패 시 이전 이미지로 롤백 |

관련 사실:

- 호출자는 `infra/jenkins/run-local-cd.sh:31` 하나뿐이다. `DEPLOY_ROOT="$(pwd)/infra"`로
  Jenkins workspace의 Compose 파일을 쓴다.
- `run-cd.sh`는 아무도 호출하지 않는 미사용 스크립트다.
- 이미 이전 이미지를 읽는 코드가 있다 — `docker inspect --format '{{.Config.Image}}'`
  (`:51`, `:52`, `:80`). 롤백용이며, 설정 적용 모드에서 현재 이미지를 알아내는 데 그대로 쓸 수 있다.
- `fe`/`be` 분기는 `BE_IMAGE`와 `FE_IMAGE`를 **둘 다** 필요로 한다. 지정하지 않으면
  `registry.invalid/*:unset`이 기본값이다(`:27`). 즉 한쪽만 알고 `up`을 돌리면
  **다른 서비스가 존재하지 않는 이미지로 재생성된다.**
- `external: true`로 선언된 네트워크는 셋이다.
  - `AI_NETWORK_NAME` (기본 `pred-block-ai-network`) — `compose.ai.yml`, `compose.ai-data.yml`
  - `BACKEND_AI_NETWORK_NAME` (기본 `pred-block-backend-ai-network`) — `compose.yml`, `compose.ai.yml`
  - `BACKEND_SCRAPER_NETWORK_NAME` (기본 `pred-block-backend-scraper-network`) — `compose.yml`, `compose.scraper.yml`
  - `app`은 external이 아니라 project별 자동 생성이므로 대상이 아니다.

## 무엇을 할 것인가

### 1. `infra/deploy/deploy-compose.sh` — external 네트워크 멱등 생성

`ai` 분기 안의 네트워크 생성 코드를 **모든 분기 앞으로 옮기고**, 위 세 개를 대상으로 한다.

```bash
ensure_network() {
  docker network inspect "$1" >/dev/null 2>&1 || docker network create --driver bridge "$1" >/dev/null
}
```

`fe`/`be` 분기도 `compose.yml`의 `backend-ai`·`backend-scraper`를 필요로 하므로 분기와
무관하게 셋 다 보장한다. 이름은 기존과 같은 환경변수 기본값을 쓴다.

### 2. `infra/deploy/deploy-compose.sh` — 설정 적용 모드 추가

`part`에 `config` 값을 추가한다. 두 번째 인자로 대상을 받는다.

```
deploy-compose.sh config <dev|prod|ai>
```

동작:

- 현재 실행 중 컨테이너에서 **모든 관련 서비스의 이미지를 읽는다.**
  `dev`/`prod` → backend·frontend / `ai` → ai·chatbot
- 하나라도 읽을 수 없으면 **실패한다.** `registry.invalid`로 재생성되는 사고를 막는다.
- external 네트워크를 보장한다(1번).
- `docker compose up -d`로 설정을 적용한다. 이미지가 같아도 Compose가 설정 변화를 감지해
  컨테이너를 재생성하므로 네트워크 변경이 반영된다.
- health 확인은 기존 `wait_for_health`를 재사용한다.
- **마이그레이션 컨테이너를 실행하지 않는다.**
- `build`·`pull`을 실행하지 않는다.

### 3. 공통 설정 추출 (최소 범위)

`config` 모드가 기존 분기와 같은 환경변수·Compose 파일 조합을 써야 한다. 그 부분만 함수로
빼서 두 경로가 공유한다. **health 확인·롤백·마이그레이션 로직은 건드리지 않는다.**

### 4. `infra/CI-CD.md` (수정)

- `config` 모드의 용도와 호출 형식을 적는다.
- external 네트워크가 배포 스크립트에서 자동 생성된다는 점을 명시하고, 기존 "EC2 사전
  준비"에 수동 생성으로 적힌 부분과 어긋나지 않게 정리한다.
- 설정 적용 모드에는 롤백이 없다는 점(아래 열린 질문 Q3)을 적는다.

### 5. `infra/README.md` (수정) — 계획 외 추가

S15P21A503-398에서 이 문서에 "EC2에서 최초 한 번 두 external network를 생성합니다"라고 적었다.
이번에 배포 스크립트가 멱등 생성하므로 그 지시가 불필요한 수동 작업으로 남는다. 틀린 내용은
아니지만 읽는 사람이 필수 절차로 오해한다. 배포 스크립트를 거치지 않고 직접 `docker compose up`을
할 때만 필요하다는 조건을 붙였다. **명령 자체는 그대로 두었다.**

### 6. 계획 외 결정 — env 파일 존재 확인 추가

`require_running_image`가 `ps` 오류를 `2>/dev/null`로 삼키기 때문에, env 파일이 없을 때도
"서비스가 실행 중이 아니다"라는 오해를 부르는 메시지가 나왔다. 로컬 검증에서 실제로 겪었다.
`setup_ai_target`·`setup_app_target`에 `require_env_file`을 넣어 먼저 명확히 실패시킨다.
기존 배포 경로에서도 compose가 어차피 실패했을 지점이므로 동작 변화가 아니라 메시지 개선이다.

## 검증

1. `bash -n`으로 문법을 확인한다 → 통과.
2. `docker run --rm -i koalaman/shellcheck:stable - < infra/deploy/deploy-compose.sh`
   → 경고 없음. (412에서 추가한 게이트를 통과해야 한다)
3. `bash infra/jenkins/run-ci.sh infra` → exit 0. 기존 CI가 깨지지 않는지 확인한다.
4. 로컬에서 `compose.ai-data.yml`로 pgvector만 띄우고 `config ai`를 실행한다
   → ai·chatbot이 없으므로 **이미지 해석 실패로 종료**하는지 확인한다(2번 설계 의도).
5. 네트워크를 지운 뒤 `ensure_network` 경로를 실행한다
   → 셋이 다시 생성되는지 `docker network ls`로 확인한다. 이미 있을 때 재실행해도
   실패하지 않는지(멱등) 확인한다.
6. `config` 모드에서 마이그레이션이 실행되지 않는지 확인한다
   → 실행 로그에 migration 컨테이너 `docker run`이 없음을 확인한다.
7. MR 직전 루트 `pnpm lint`·`pnpm typecheck`를 각각 한 번 실행한다.

**로컬에서 dev/prod 전체 스택을 띄울 수 없다.** BE·FE 운영 이미지가 없고 `/etc/pred-block/*`
환경 파일도 없다. `config dev`의 전 구간 동작은 EC2에서만 확인 가능하므로 결과 문서에
미실행으로 남긴다. 로컬에서는 이미지 해석 실패 경로와 네트워크 멱등성까지 확인한다.

## 하지 않을 것

- infra CD Job을 만들지 않는다. S15P21A503-414의 범위다.
- scraper를 `config` 모드 대상에 넣지 않는다. scraper는 CD가 없고, 별도 Compose project라
  현재 수동 절차로 충분하다. 필요해지면 별도 티켓으로 다룬다.
- `run-cd.sh`를 삭제하거나 수정하지 않는다. 미사용 스크립트 처리는 별도 판단이 필요하다.
- 기존 `fe`·`be`·`ai` 배포 동작을 바꾸지 않는다. 이미지 교체·health·롤백·마이그레이션 순서를
  그대로 둔다.
- Jenkinsfile을 수정하지 않는다. `run-local-cd.sh`의 호출 형태도 바꾸지 않는다.
- Compose 파일을 수정하지 않는다.

## 열린 질문

**Q1. 호출 형식을 어떻게 할까?**

| 방안 | 장점 | 단점 |
|---|---|---|
| (a) `deploy-compose.sh config <target>` | 환경변수·Compose 조합 설정이 한 곳에 유지된다 | `part` 인자에 성격이 다른 값이 섞인다 |
| (b) 별도 스크립트 `apply-compose-config.sh` | 역할이 파일명으로 드러난다 | 환경변수·네트워크·Compose 조합 설정이 두 곳으로 갈라진다 |
| (c) 환경변수 플래그 `DEPLOY_APPLY_CONFIG_ONLY=true` | 기존 인자 구조 유지 | 플래그로 동작이 갈리는 것이 읽기 어렵다 |

**(a)를 권한다.** 이 스크립트에서 가장 틀리기 쉬운 부분이 환경변수와 Compose 파일 조합이고,
그것을 한 파일 안에 두는 편이 안전하다. (b)는 설정이 두 곳으로 갈라져 나중에 한쪽만
고치는 사고가 난다.

**Q2. 서비스가 아예 안 떠 있을 때 어떻게 할까?**

`config dev`인데 backend 컨테이너가 없으면 이미지를 알 수 없다. **실패시키는 것을 권한다.**
건너뛰면 `registry.invalid/be:unset`으로 재생성돼 서비스가 죽는다. 최초 기동은 CD로 하는
것이 맞다.

**Q3. 설정 적용 실패 시 롤백을 어떻게 할까?**

이미지 교체는 이전 이미지로 되돌릴 수 있지만, 설정 적용 실패는 **Compose 파일 자체가
원인**이라 스크립트가 되돌릴 수 없다. `config` 모드는 실패를 보고하고 멈추며, 복구는
저장소에서 설정을 되돌린 뒤 다시 실행하는 것으로 한다. 이 한계를 문서에 명시할 계획이다.
다른 방식을 원하면 알려 달라.
