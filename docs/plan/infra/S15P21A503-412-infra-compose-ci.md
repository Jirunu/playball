# S15P21A503-412 — infra Compose 설정 정적 검증 CI 추가 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-412](https://ssafy.atlassian.net/browse/S15P21A503-412) |
| 제목 | infra Compose 설정 정적 검증 CI 추가 |
| 브랜치 | `chore/S15P21A503-412-infra-compose-ci` |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2 — [DEV] 개발 관련 기본 세팅 준비](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| 완료 기준 | 모든 Compose 파일의 config 렌더링이 CI에서 검증되고, `compose.scraper.yml`에 host ports 매핑이 없다는 불변식이 회귀 테스트로 고정되며, 배포 스크립트 shellcheck가 실행된다. |

## 왜 이 작업이 필요한가

`infra/compose` 아래 파일을 검증하는 CI가 하나도 없다. 그 결과 설정 오류가 **배포 시점에야**
드러난다. 실제로 S15P21A503-398에서 다음이 발생했다.

- `compose.yml`에 `external: true` 네트워크를 추가했지만 아무도 만들지 않아, 머지 후
  자동 트리거된 dev CD가 실패했다. 로컬에서 `docker compose config`를 돌려봤을 때만
  드러나는 종류였다.
- `SCRAPER_ENV_FILE`이 Windows에서 상대 경로로 풀려 `config`가 실패했다. 사람이 손으로
  돌려서 발견했다.

또한 이 티켓이 지키려던 핵심 불변식 — **scraper의 8020을 공인망에 노출하지 않는다** —
이 지금은 문서와 리뷰에만 의존한다. 누군가 `compose.scraper.yml`에 `ports:`를 한 줄
추가하면 아무 경고 없이 통과한다. 이건 회귀 테스트로 고정할 수 있는 성질의 것이다.

Compose 검증은 컨테이너를 띄우지 않는 정적 검사라 CI에서 안전하게 돌릴 수 있다.

## 현재 상태

- CI Job은 `fe` · `be` · `ai` · `contracts` 넷이다. `infra`는 없다.
- 각 Job은 `Jenkinsfile.<part>.ci` → `has-changes.sh <part>` → `run-ci.sh <part>` 구조다.
- `has-changes.sh`의 `case`에 `infra` 분기가 없다 (`*) exit 2`로 떨어진다).
- `run-ci.sh`의 `case`에도 `infra` 분기가 없다.
- `contracts`는 CD가 없는 CI 전용 Job이라 이번 작업의 참고 대상이다
  (`Jenkinsfile.contracts.ci`에는 `Trigger Dev CD` 단계가 없다).
- Jenkins 이미지에 `docker-ce-cli`와 `docker-compose-plugin`이 이미 들어 있다
  (`infra/jenkins/Dockerfile:22`) → `docker compose config` 실행 가능.
- **`shellcheck`는 이미지에 없다.**
- `infra/compose`에는 검증 대상 Compose 파일이 7개 있다.
  `compose.yml` · `compose.dev.yml` · `compose.prod.yml` · `compose.ai.yml` ·
  `compose.ai-data.yml` · `compose.infra.yml` · `compose.scraper.yml`
- 이 파일들은 `${VAR:?required}` 형태의 필수 변수를 쓴다. 값 없이 `config`를 돌리면
  실패하므로 검증에는 더미 값 주입이 필요하다.

## 무엇을 할 것인가

### 1. `infra/jenkins/verify-compose.sh` (신규)

Compose 정적 검증을 담당하는 스크립트. CI와 로컬에서 같은 명령으로 돌릴 수 있게 한다.

- 필수 변수에 **더미 값**을 주입해 각 Compose 조합을 `config --quiet`로 렌더링한다.
  검증 대상 조합은 실제 배포가 쓰는 것과 같게 맞춘다.
  - `compose.yml` + `compose.dev.yml`
  - `compose.yml` + `compose.prod.yml`
  - `compose.ai.yml`
  - `compose.ai-data.yml`
  - `compose.infra.yml`
  - `compose.scraper.yml`
- 더미 값은 스크립트 안에 명시한다. 실제 비밀값을 쓰지 않는다.
- `SCRAPER_ENV_FILE`·`APP_ENV_FILE`·`AI_ENV_FILE`은 임시 파일을 만들어 가리킨다.
  `/etc/pred-block/*`에 의존하지 않는다.
- **불변식 검사**: 렌더링된 `compose.scraper.yml`에 `ports:` 키가 없음을 확인한다.
  있으면 실패시킨다. 이것이 이 티켓의 회귀 테스트다.
- 컨테이너를 기동하지 않는다. `up`·`build`·`pull`을 실행하지 않는다.

### 2. `infra/jenkins/has-changes.sh` (수정)

`case`에 `infra` 분기를 추가한다. 대상 경로는 이 Job이 실제로 검사하는 것에 한정한다.

```
infra) pattern='^(infra/compose/|infra/deploy/|infra/jenkins/(Dockerfile$|Jenkinsfile\.infra\.|has-changes\.sh$|run-ci\.sh$|verify-compose\.sh$))' ;;
```

기존 `fe`·`be`·`ai`·`contracts` 분기는 건드리지 않는다.

### 3. `infra/jenkins/run-ci.sh` (수정)

`case`에 `infra` 분기를 추가한다.

```
infra)
  bash infra/jenkins/verify-compose.sh
  # shellcheck — 3-1 결정에 따름
  ;;
```

기존 분기는 건드리지 않는다.

### 4. `infra/jenkins/Jenkinsfile.infra.ci` (신규)

`Jenkinsfile.contracts.ci`와 같은 구조로 만든다. CI 전용이므로 `Trigger Dev CD` 단계를
넣지 않는다.

- commit SHA 검증, fork 이벤트 차단, checkout SHA 재확인 — 기존과 동일한 방식
- `gitlabCommitStatus(name: 'infra-ci', ...)` 로 상태 보고
- `has-changes.sh infra` → `run-ci.sh infra`
- 타임아웃은 컨테이너를 띄우지 않으므로 10분으로 둔다

### 4-1. `infra/deploy/deploy-compose.sh` (수정) — 계획 외 추가

계획서 작성 시점에 예상하지 못한 변경이다. shellcheck 기준선을 확인한 결과 이 파일에
`SC2155` 경고 2건(25·26행 `export VAR="$(...)"`)이 이미 있었다. 경고를 남긴 채 CI 게이트를
붙이면 **머지 직후 infra CI가 실패한다.** 선택지는 셋이었다.

1. 경고를 고친다 (2줄, 기계적)
2. `--severity=error`로 경고를 무시한다
3. shellcheck를 이 티켓에서 뺀다

1번을 택했다. 2번은 게이트를 약화시키고, 3번은 완료 기준을 못 채운다. 변경은 선언과 대입을
분리하는 것뿐이고 동작은 같다. 이 파일은 S15P21A503-413에서 구조를 바꿀 예정이라 미리
깨끗하게 만들어 두는 편이 낫다.

**동작 변경은 없다.** 배포 로직·분기·순서를 건드리지 않았다.

### 5. `infra/CI-CD.md` (수정)

- CI Job 목록에 `infra-ci` 행을 추가한다.
- Jenkins Job 등록 절차에 이 Job을 추가한다 (기존 Job 등록 설명과 같은 형식).
- 검증 범위와 **컨테이너를 띄우지 않는다**는 점을 명시한다.

## 검증

1. `bash infra/jenkins/verify-compose.sh`를 로컬에서 실행한다
   → 모든 Compose 조합이 exit 0으로 렌더링되는지 확인한다.
2. `compose.scraper.yml`에 `ports: ["8020:8020"]`을 **일시적으로** 추가하고 다시 실행한다
   → 스크립트가 실패하는지 확인한다. 확인 후 되돌린다. (회귀 테스트가 실제로 작동하는지)
3. 필수 변수 하나를 더미 값에서 빼고 실행한다
   → `required variable ... is missing` 으로 실패하는지 확인한다. 확인 후 되돌린다.
4. `bash infra/jenkins/has-changes.sh infra`를 실행한다
   → 이번 브랜치 변경에 대해 exit 0인지 확인한다.
5. `bash -n`으로 수정한 스크립트 3개의 문법을 확인한다.
6. MR 직전 루트 `pnpm lint`와 `pnpm typecheck`를 각각 한 번 실행한다.

Jenkins Job 등록과 webhook 연결은 EC2 Jenkins에서만 가능하므로 결과 문서에 미실행으로
남긴다. `infra-ci`가 GitLab MR에 상태를 보고하는지도 Job 등록 후에만 확인된다.

## 하지 않을 것

- 컨테이너를 기동하는 검증(`up`, healthcheck, DNS 확인)을 CI에 넣지 않는다. 배포 검증의
  영역이고 CI를 느리고 불안정하게 만든다.
- Docker 이미지 빌드를 CI에 넣지 않는다. scraper 이미지는 3.59GB다.
- `run-cd.sh`(미사용 스크립트)를 삭제하거나 수정하지 않는다. 별도 판단이 필요하다.
- `deploy-compose.sh`의 동작을 바꾸지 않는다. S15P21A503-413의 범위다.
- infra CD Job을 만들지 않는다. S15P21A503-414의 범위다.
- 기존 `fe`·`be`·`ai`·`contracts` CI 동작을 바꾸지 않는다.
- Jenkins Job을 EC2에 등록하지 않는다. 저장소 변경까지만 한다.

## 열린 질문

**Q1. shellcheck를 어떻게 실행할까?** 결정이 필요하다.

| 방안 | 장점 | 단점 |
|---|---|---|
| (a) `docker run --rm koalaman/shellcheck` | Jenkins 이미지를 안 건드린다 | CI가 외부 이미지를 내려받는다 |
| (b) Jenkins 이미지에 `shellcheck` 설치 | 외부 의존 없음 | **Jenkins 컨테이너 재빌드가 필요하다**. `infra/jenkins/Dockerfile` 변경은 Jenkins 자체를 다시 띄워야 반영된다 |
| (c) 이번엔 shellcheck를 넣지 않는다 | 범위 최소 | 완료 기준을 못 채운다 |

**(a)를 권한다.** Jenkins를 재기동하지 않고 목표를 달성할 수 있고, Docker CLI는 이미 있다.
다만 CI가 외부 레지스트리에 의존하게 되는 점은 트레이드오프다. (b)는 Jenkins 재빌드
리스크가 이 티켓 이득보다 크다고 본다.

> **결정: (a) 채택.** 단, 구현 중 `-v "$PWD:/mnt"` 마운트 방식이 불가능함을 확인했다.
> `compose.infra.yml:19,29`에서 `jenkins-home`이 **named volume**이라 Jenkins workspace가
> 호스트 파일시스템에 같은 경로로 존재하지 않는다. 호스트 daemon이 그 경로를 볼 수 없어
> 빈 디렉터리가 마운트된다. 따라서 **스크립트를 stdin으로 넘기는 방식**(`docker run --rm -i
> koalaman/shellcheck:stable - < "$script"`)을 사용한다. 파일명이 출력에 남지 않으므로
> 실행 전 `echo`로 대상 경로를 찍는다.

**Q2. 더미 값 검증만으로 충분한가?**

`config`는 변수 치환과 스키마만 본다. 실제 배포 값에서만 드러나는 문제(예: 잘못된 이미지
태그)는 잡지 못한다. 그 이상을 원하면 컨테이너 기동이 필요하고, 그건 위 "하지 않을 것"에
넣었다. 현재 범위가 적절한지 확인이 필요하다.
