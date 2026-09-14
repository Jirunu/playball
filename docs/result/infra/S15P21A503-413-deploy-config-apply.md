# S15P21A503-413 — deploy-compose.sh 설정 적용과 이미지 교체 분리 (결과)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-413](https://ssafy.atlassian.net/browse/S15P21A503-413) |
| 브랜치 | `chore/S15P21A503-413-deploy-config-apply` |
| 계획서 | [S15P21A503-413-deploy-config-apply.md](../../plan/infra/S15P21A503-413-deploy-config-apply.md) |
| 결과 요약 | 이미지를 바꾸지 않고 Compose 설정만 반영하는 `config` 모드를 추가하고, external 네트워크 3개를 배포 스크립트가 멱등 생성하게 했다. |

## 0. 개념 정리

- **external network**: Compose 파일이 `external: true`로 선언한 네트워크. **어떤 Compose
  project도 자동 생성하지 않는다.** 없으면 `up`이 실패한다.
- **멱등(idempotent)**: 여러 번 실행해도 결과가 같은 성질. 여기서는 네트워크가 이미 있으면
  만들지 않고 성공으로 넘어간다.
- **설정 적용(config apply)**: 컨테이너의 이미지는 그대로 두고, Compose 파일이 정의한
  네트워크·포트·환경변수 같은 설정만 반영하는 것. Compose는 설정이 달라지면 이미지가
  같아도 컨테이너를 재생성한다.
- **placeholder 이미지**: `registry.invalid/be:unset` 같은 존재하지 않는 태그. Compose가
  `${BE_IMAGE:?required}`를 보간할 수 있게 하려고 스크립트가 넣는 기본값이다.

## 1. 구조

`infra/deploy/deploy-compose.sh` 한 파일이 변경의 중심이다.

```text
deploy-compose.sh <part> <environment> [image] [migration_image] [chatbot_image]

part = config          ← 신규. 이미지 교체 없이 설정만 반영
part = ai | fe | be    ← 기존. 이미지 교체 + health + 롤백
```

실행 순서가 이렇게 바뀌었다.

```text
[공통] external 네트워크 3개 멱등 생성      ← 신규. 이전에는 ai 분기에서 1개만
   │
   ├── part=config → 현재 이미지 해석 → up -d → health 확인 → 종료
   │                 (마이그레이션·build·pull 없음, 롤백 없음)
   │
   └── part=ai|fe|be → 기존 경로 그대로
                       (이미지 교체 → health → 실패 시 이전 이미지로 롤백)
```

`config` 모드의 대상은 셋이다.

| 명령 | Compose project | 확인하는 서비스 |
|---|---|---|
| `config dev` | `pred-block-dev` | postgres · backend · frontend |
| `config prod` | `pred-block-prod` | postgres · backend · frontend |
| `config ai` | `pred-block-ai` | chatbot · ai |

scraper는 대상이 아니다. CD가 없고 별도 Compose project라 현재 수동 절차로 충분하다.

## 2. 코드

### external 네트워크 멱등 생성 — 모든 분기 앞으로

이전에는 `ai` 분기 안에서 `AI_NETWORK_NAME` 하나만 만들었다. `fe`/`be` 분기는
`compose.yml`이 요구하는 `backend-ai`·`backend-scraper`를 만들지 않아, S15P21A503-398 머지 후
dev CD가 `network ... declared as external, but could not be found`로 실패했다.

```bash
ensure_network() {
  docker network inspect "$1" >/dev/null 2>&1 && return 0
  docker network create --driver bridge "$1" >/dev/null
}

ensure_network "$AI_NETWORK_NAME"
ensure_network "$BACKEND_AI_NETWORK_NAME"
ensure_network "$BACKEND_SCRAPER_NETWORK_NAME"
```

이름은 기존과 같은 환경변수 기본값을 쓴다. `app`은 external이 아니라 project별 자동
생성이므로 대상이 아니다.

### 공통 설정 추출

`config` 모드가 기존 분기와 **같은** 환경변수·Compose 파일 조합을 써야 한다. 그 부분만
`setup_ai_target`·`setup_app_target` 함수로 뺐다. health 확인·롤백·마이그레이션 로직은
건드리지 않았다.

### `config` 모드 — 현재 이미지를 읽어 재사용

가장 조심해야 할 지점이다. `compose.yml`은 `${BE_IMAGE:?required}`를 쓰므로 `docker compose ps`
조차 이미지 변수 없이는 실패한다. 그래서 placeholder를 먼저 넣어 `ps`를 돌리고, 실제 이미지를
읽은 뒤 `up` 전에 덮어쓴다.

```bash
export BE_IMAGE="${BE_IMAGE:-registry.invalid/be:unset}" FE_IMAGE="${FE_IMAGE:-registry.invalid/fe:unset}"
require_running_image backend; be_current="$resolved_image"
require_running_image frontend; fe_current="$resolved_image"
export BE_IMAGE="$be_current" FE_IMAGE="$fe_current"
```

**두 서비스 이미지를 모두 해석한다.** `fe`/`be` 분기는 `BE_IMAGE`와 `FE_IMAGE`를 둘 다
필요로 하므로, 한쪽만 알고 `up`하면 **다른 서비스가 placeholder 이미지로 재생성되어 죽는다.**
그래서 하나라도 못 읽으면 실패시킨다.

```bash
if [[ -z "$resolved_image" ]]; then
  echo "Cannot apply config: service '$service' is not running, so its image is unknown." >&2
  echo "Deploy that part first. Config mode never introduces a new image." >&2
  return 1
fi
```

`apply_config`는 `--no-deps` 없이 project 전체를 `up -d`한다. 설정 변경이 여러 서비스에 걸칠
수 있기 때문이다. 파트 CD가 한 서비스만 교체하는 것과 다른 점이다.

### env 파일 존재 확인 — 계획 외 추가

`require_running_image`가 `ps` 오류를 `2>/dev/null`로 삼키기 때문에, env 파일이 없을 때도
"서비스가 실행 중이 아니다"라는 오해를 부르는 메시지가 나왔다. 로컬 검증에서 실제로 겪었다.
`require_env_file`을 두어 먼저 명확히 실패시킨다. 기존 배포 경로에서도 compose가 어차피
실패했을 지점이므로 동작 변화가 아니라 메시지 개선이다.

### 인자 규칙 변경

`image`가 3번째 인자에서 **선택**으로 바뀌었다. `config` 모드는 이미지를 받지 않는다.
`ai`/`fe`/`be`에서는 이전과 같이 필수이며, 누락 시 메시지와 함께 exit 2로 끝난다.

### 문서

- `infra/CI-CD.md` — "Compose 설정만 반영하기" 절 신설. 사전 준비의 네트워크 항목을 세 개로
  고치고 배포 스크립트가 멱등 생성한다는 점을 명시했다.
- `infra/README.md` (계획 외) — S15P21A503-398에서 적은 "최초 한 번 생성" 지시가 불필요한
  필수 절차로 읽히므로, 배포 스크립트를 거치지 않을 때만 필요하다는 조건을 붙였다. 명령
  자체는 그대로 두었다.

## 3. 검증 결과

| 검증 | 결과 |
|---|---|
| `bash -n` | 통과 |
| shellcheck (`koalaman/shellcheck:stable`) | 경고 없음 |
| `bash infra/jenkins/run-ci.sh infra` (412 CI 게이트) | 통과 exit 0 |
| **네트워크 3개 삭제 후 스크립트 실행** | 세 개 모두 재생성됨 |
| **네트워크가 이미 있을 때 재실행** | 실패하지 않음 (멱등) |
| **서비스 미기동 시 이미지 해석** | 의도대로 실패 exit 1, 메시지 명확 |
| env 파일 부재 시 메시지 | `Env file not found: /etc/pred-block/ai.env` |
| `config` 모드에 마이그레이션 없음 | 정적 확인 — migration은 138·139행, config 블록은 118행에서 `exit 0` |
| `pnpm lint` | 통과 exit 0 |
| `pnpm typecheck` | 통과 exit 0 — contracts·shared·be·fe |

이미지 해석 실패 경로는 임시 env 파일을 만들어 env 가드를 통과시킨 뒤 확인하고 원복했다.

## 4. 아직 안 끝난 것 / 남은 위험

- **`config dev`·`config prod`의 전 구간을 실행해 보지 못했다.** 로컬에 BE·FE 운영 이미지와
  `/etc/pred-block/*.env`가 없다. 확인한 것은 네트워크 생성·멱등성·이미지 해석 실패 경로까지다.
  실제 재생성과 health 확인은 EC2에서만 검증된다.
- **`config` 모드에는 롤백이 없다.** 실패 원인이 Compose 파일 자체이므로 스크립트가 되돌릴 수
  없다. 저장소에서 설정을 되돌린 뒤 재실행해야 한다. 문서에 명시했다.
- **`up -d`의 영향 범위가 파트 CD보다 넓다.** `--no-deps`를 쓰지 않으므로 설정이 바뀐 모든
  서비스가 재생성된다. 짧은 다운타임이 발생할 수 있다.
- **infra CD Job이 아직 없다.** 이 모드를 호출할 Job은
  [S15P21A503-414](https://ssafy.atlassian.net/browse/S15P21A503-414)에서 만든다. 그때까지는
  EC2에서 직접 실행해야 한다.
- **`run-cd.sh`가 여전히 미사용이다.** 이번에도 손대지 않았다. 삭제 여부는 별도 판단이 필요하다.
