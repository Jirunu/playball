# S15P21A503-412 — infra Compose 설정 정적 검증 CI 추가 (결과)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-412](https://ssafy.atlassian.net/browse/S15P21A503-412) |
| 브랜치 | `chore/S15P21A503-412-infra-compose-ci` |
| 계획서 | [S15P21A503-412-infra-compose-ci.md](../../plan/infra/S15P21A503-412-infra-compose-ci.md) |
| 결과 요약 | infra 전용 CI Job을 추가해 Compose 파일 6개 조합을 정적 검증하고, scraper의 8020 미노출을 회귀 테스트로 고정했다. |

## 0. 개념 정리

- **`docker compose config`**: 컨테이너를 만들지 않고 Compose 파일의 변수를 치환해 최종
  형태를 계산하는 명령이다. 문법 오류와 필수 변수 누락이 여기서 드러난다.
- **필수 변수**: 이 저장소의 Compose 파일은 `${BE_IMAGE:?required}` 형태를 쓴다. 값이 없으면
  `config`가 실패한다. 그래서 검증에는 더미 값 주입이 필요하다.
- **불변식(invariant)**: 코드가 바뀌어도 항상 참이어야 하는 성질. 여기서는 "scraper의 8020을
  호스트에 바인딩하지 않는다"가 그것이고, 이번에 자동 검사로 고정했다.
- **named volume**: Docker가 관리하는 저장 공간. 호스트 파일시스템의 특정 경로에 대응하지
  않는다. Jenkins workspace가 여기 있어서 shellcheck 실행 방식이 결정됐다(§2 참고).

## 1. 구조

```
infra/jenkins/
├── Jenkinsfile.infra.ci      (신규) infra CI Pipeline 정의
├── verify-compose.sh         (신규) Compose 정적 검증 + 불변식 검사
├── has-changes.sh            (수정) infra 분기 추가
├── run-ci.sh                 (수정) infra 분기 추가
└── Jenkinsfile.{fe,be,ai,contracts}.ci   (변경 없음)

infra/deploy/
└── deploy-compose.sh         (수정) shellcheck SC2155 2건 — 계획 외

infra/CI-CD.md                (수정) Job 목록·webhook·status 표 갱신
```

CI Job은 기존 파트와 같은 3단 구조를 따른다.

```text
Jenkinsfile.infra.ci
  → has-changes.sh infra     변경 경로가 infra인지 판단
  → run-ci.sh infra          verify-compose.sh + shellcheck
```

`contracts`와 마찬가지로 **CD가 없는 CI 전용 Job**이다. `Trigger Dev CD` 단계가 없다.

## 2. 파일별 내용

### `infra/jenkins/verify-compose.sh` (신규)

배포가 실제로 사용하는 조합과 같게 6가지를 렌더링한다.

| 조합 | 대응 배포 |
|---|---|
| `compose.yml` + `compose.dev.yml` | dev FE/BE/PostgreSQL |
| `compose.yml` + `compose.prod.yml` | prod FE/BE/PostgreSQL |
| `compose.ai.yml` | AI + chatbot |
| `compose.ai-data.yml` | pgvector |
| `compose.infra.yml` | Jenkins |
| `compose.scraper.yml` | kbo-scraper |

- 필수 변수 17개에 `ci-dummy` 계열 더미 값을 주입한다. **실제 비밀값을 쓰지 않는다.**
- `env_file:`은 `config` 시점에 파일이 존재해야 하므로 `mktemp -d`에 빈 파일 3개를 만들어
  가리킨다. `/etc/pred-block/*`에 의존하지 않는다.
- **불변식 검사**: 렌더링된 `compose.scraper.yml`에 `ports:` 키가 있으면 실패시킨다.
- `up`·`build`·`pull`을 실행하지 않는다. 컨테이너가 뜨지 않는다.

Windows 로컬 실행을 위해 `host_path()` 헬퍼를 뒀다. Compose CLI가 Windows 네이티브인 경우
MSYS 경로(`/c/...`)를 이해하지 못해 `cygpath -w`로 변환한다. Linux에서는 그대로 통과한다.
이는 S15P21A503-398에서 실제로 겪은 실패다.

### `infra/jenkins/has-changes.sh` (수정)

`case`에 한 줄을 추가했다. 기존 4개 분기는 건드리지 않았다.

```
infra) pattern='^(infra/compose/|infra/deploy/|infra/jenkins/(Dockerfile$|Jenkinsfile\.infra\.|has-changes\.sh$|run-ci\.sh$|verify-compose\.sh$))' ;;
```

`infra/README.md`처럼 문서만 바뀐 경우는 의도적으로 제외했다. CI가 검사하지 않는 대상이다.

### `infra/jenkins/run-ci.sh` (수정)

`case`에 `infra` 분기를 추가했다. 기존 분기는 건드리지 않았다.

shellcheck는 **스크립트를 stdin으로 넘긴다.**

```bash
docker run --rm -i koalaman/shellcheck:stable - < "$script"
```

`-v "$PWD:/mnt"` 마운트를 쓸 수 없다. `compose.infra.yml:19,29`에서 `jenkins-home`이 named
volume이므로 Jenkins workspace가 호스트에 같은 경로로 존재하지 않는다. 호스트 daemon이 그
경로를 볼 수 없어 빈 디렉터리가 마운트된다. stdin 방식은 파일명을 출력에 남기지 않으므로
실행 전 `echo`로 대상을 찍는다.

### `infra/jenkins/Jenkinsfile.infra.ci` (신규)

`Jenkinsfile.contracts.ci`를 복사해 4곳만 바꿨다. 구조를 임의로 재설계하지 않았다.

| 항목 | contracts | infra |
|---|---|---|
| 타임아웃 | 20분 | **10분** (컨테이너를 띄우지 않음) |
| GitLab status | `contracts-ci` | `infra-ci` |
| 변경 감지 | `has-changes.sh contracts` | `has-changes.sh infra` |
| 검증 | `run-ci.sh contracts` | `run-ci.sh infra` |

commit SHA 검증, fork 이벤트 차단, checkout SHA 재확인은 기존과 동일하다.

### `infra/deploy/deploy-compose.sh` (수정) — 계획 외

계획서에 없던 파일이다. shellcheck 기준선을 확인하니 이 파일에 `SC2155` 경고 2건이 이미
있었고, **그대로 두면 머지 직후 infra CI가 실패한다.** 선언과 대입을 분리했다.

```bash
# before
export BE_HOST_PORT="$( [[ "$environment" == dev ]] && echo 13001 || echo 13000 )"
# after
BE_HOST_PORT="$( [[ "$environment" == dev ]] && echo 13001 || echo 13000 )"
export BE_HOST_PORT
```

**배포 동작은 바뀌지 않았다.** 분기·순서·명령을 건드리지 않았다. 판단 근거는 계획서 §4-1에
적었다.

### `infra/CI-CD.md` (수정)

Job 목록·webhook URL·GitLab status 표에 `infra-ci`를 추가하고, Job 개수에 의존하는 서술
3곳("네 Job" → "다섯 Job" 등)을 함께 고쳤다. Infra CI가 컨테이너를 띄우지 않는다는 점과
shellcheck의 stdin 방식 근거를 §5에 적었다.

## 3. 검증 결과

| 검증 | 명령 | 결과 |
|---|---|---|
| Compose 6개 조합 렌더링 | `bash infra/jenkins/verify-compose.sh` | 통과 (exit 0) |
| **불변식이 실제로 실패하는가** | `compose.scraper.yml`에 `ports: ["8020:8020"]` 임시 추가 후 실행 | **의도대로 실패** (exit 1) — 확인 후 원복 |
| 필수 변수 누락 감지 | `export POSTGRES_DB` 임시 제거 후 실행 | `config FAILED`로 감지 — 확인 후 원복 |
| 변경 경로 패턴 | infra 경로 6종 · 비-infra 3종 대조 | infra만 매치, BE·FE·문서 제외 |
| 스크립트 문법 | `bash -n` (수정한 3개) | 통과 |
| shellcheck 전체 | `run-ci.sh infra` | 6개 스크립트 전부 경고 없음 |
| **CI 전체 경로** | `bash infra/jenkins/run-ci.sh infra` | **통과 (exit 0)** |
| `pnpm lint` | 1회 | 통과 (exit 0) |
| `pnpm typecheck` | 1회 | 통과 (exit 0) — contracts·shared·be·fe |

TS/JS 변경이 없어 lint·typecheck는 이 티켓에서 실질 검증 대상이 아니지만, MR 직전 규칙에
따라 각 1회 실행해 결과를 남겼다.

## 4. 아직 안 끝난 것 / 남은 위험

- **Jenkins Job 등록과 webhook 연결은 미실행이다.** 저장소 변경까지만 했다. EC2 Jenkins에서
  `A503-infra-ci` Job을 만들고 webhook을 등록해야 실제로 동작한다. 절차는
  `infra/CI-CD.md`에 적었다.
- **`infra-ci`가 GitLab MR에 상태를 보고하는지 확인하지 못했다.** Job 등록 후에만 확인된다.
  기존 Job과 동일한 방식이라 구조적 위험은 낮다고 본다.
- **CI가 외부 레지스트리에 의존한다.** `koalaman/shellcheck:stable`을 내려받는다. Docker Hub가
  불가하거나 rate limit에 걸리면 infra CI가 실패한다. 계획서 Q1에서 Jenkins 이미지 재빌드
  리스크와 비교해 선택한 트레이드오프다.
- **`config`는 실제 배포값을 검증하지 않는다.** 변수 치환과 스키마만 본다. 잘못된 이미지
  태그처럼 실제 값에서만 드러나는 문제는 잡지 못한다. 컨테이너 기동 검증은 범위에서
  제외했다.
- **`run-cd.sh`가 여전히 미사용 상태다.** shellcheck 대상에는 들어갔지만 호출하는 곳이 없다.
  삭제 여부는 별도 판단이 필요해 이 티켓에서 다루지 않았다.
- **후속 티켓과의 관계**: `deploy-compose.sh`의 설정 적용·이미지 교체 분리는
  [S15P21A503-413](https://ssafy.atlassian.net/browse/S15P21A503-413), infra CD Job은
  [S15P21A503-414](https://ssafy.atlassian.net/browse/S15P21A503-414)에서 진행한다(413 blocks 414).
