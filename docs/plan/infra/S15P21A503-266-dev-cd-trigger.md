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

---

## 1. 왜 이 작업이 필요한가

현재 GitLab Webhook은 FE·BE CI를 자동으로 시작하고 결과도 GitLab Commit Status로 보고한다.
FE·BE CD Job은 commit SHA 검증, 정확한 revision checkout, 이미지 빌드, Compose 교체,
healthcheck와 rollback까지 구현되어 있지만 Jenkins에서 사용자가 직접 parameter를 입력해야 한다.

이번 작업은 검증된 CI와 수동 CD 사이만 연결한다. CD 구현을 CI 안에 복제하지 않고 기존 CD Job을
downstream으로 호출해 CI와 CD의 책임 분리를 유지한다.

```text
develop push
  → 파트별 변경 감지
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
| 변경 범위 | FE·BE CI Jenkinsfile, `infra/CI-CD.md`, 계획·결과 문서만 변경됐는지 확인 |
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

> 사용자 확인 완료. 이 계획에 따라 Jenkinsfile 구현을 진행한다.
