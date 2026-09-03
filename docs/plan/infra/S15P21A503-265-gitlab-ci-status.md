# [S15P21A503-265] Jenkins CI 결과 GitLab MR 상태 보고 — 계획

| | |
|---|---|
| **티켓** | [S15P21A503-265](https://ssafy.atlassian.net/browse/S15P21A503-265) — `[INFRA] Jenkins CI 결과 GitLab MR 상태 보고` |
| **브랜치** | `chore/S15P21A503-265-gitlab-ci-status` |
| **상위 에픽** | `S15P21A503-2` `[DEV] 개발 관련 기본 세팅 준비` |
| **담당** | 이현우 · Medium · 2 SP · `INFRA` |

**완료 기준**

1. FE·BE·AI·Contracts Jenkins CI가 GitLab에 각자의 `running` 상태를 보고한다.
2. 각 Job의 최종 결과가 `success`·`failed`·`canceled` 중 맞는 상태로 보고된다.
3. 담당 경로 변경이 없어 `Verify`가 skip된 Job도 성공 상태로 종료되어 MR을 막지 않는다.

---

## 1. 왜 이 작업이 필요한가

현재 GitLab Webhook은 Jenkins Job을 정상적으로 시작하지만 흐름이 한 방향으로만 연결되어 있다.

```text
GitLab ──Webhook──▶ Jenkins
GitLab ◀──상태 보고 없음── Jenkins
```

그래서 Jenkins Console에서는 CI 성공·실패를 확인할 수 있지만 GitLab MR에는 그 결과가 나타나지
않는다. 리뷰어는 MR 화면만 보고 Jenkins 검증 여부를 판단할 수 없고, GitLab의 파이프라인 성공
조건으로 Jenkins 결과를 사용할 수도 없다.

Jenkins의 GitLab API 연결은 이미 설정되어 있다는 사용자 확인을 전제로 한다. 이번 작업은
Jenkinsfile에서 GitLab Commit Status를 보내는 부분만 추가한다.

## 2. 현재 상태

파트별 CI는 다음 네 일반 Pipeline Job으로 분리되어 있다.

| 파트 | Jenkinsfile | GitLab 상태 이름(예정) |
|---|---|---|
| FE | `infra/jenkins/Jenkinsfile.fe.ci` | `fe-ci` |
| BE | `infra/jenkins/Jenkinsfile.be.ci` | `be-ci` |
| AI | `infra/jenkins/Jenkinsfile.ai.ci` | `ai-ci` |
| Contracts | `infra/jenkins/Jenkinsfile.contracts.ci` | `contracts-ci` |

현재 네 파일에는 다음만 있다.

- GitLab Webhook 변수를 사용한 소스 브랜치 checkout
- `has-changes.sh`를 통한 파트별 변경 감지
- 관련 변경이 있을 때만 실행되는 `Verify`

`updateGitlabCommitStatus` 호출이 없다. 따라서 Job 결과가 GitLab Commit Status API로
전송되지 않는다. Jenkins Job의 GitLab connection 선택과 API token 설정은 완료되어 있다.

### 262번 변경과의 관계

`S15P21A503-262`는 Merge Commit `53b153e`로 `develop`에 반영되었다. 265번 브랜치는 그
Merge Commit을 포함한 `672c867`에서 분기했으므로 CI skip 수정이 이미 들어 있다.

## 3. 무엇을 할 것인가

### 3-1. 파트별 CI Jenkinsfile 4개

Jenkins UI에서 각 Job에 선택된 GitLab connection을 그대로 사용한다. Connection name이나
credential ID를 Jenkinsfile에 중복으로 하드코딩하지 않는다.

checkout 성공 후 파트별 고유 이름으로 `running`을 보고한다.

```text
fe-ci / be-ci / ai-ci / contracts-ci
```

Pipeline의 `post`에서 최종 결과를 다음처럼 매핑한다.

| Jenkins 결과 | GitLab 상태 |
|---|---|
| `success` | `success` |
| `failure` 또는 `unstable` | `failed` |
| `aborted` | `canceled` |

변경 경로가 없어 `Verify`가 skip되어도 Pipeline 자체는 성공하므로 `success`를 보고한다. 파트가
관련 없다는 이유로 `skipped`를 보내지 않는다. 그래야 네 상태 중 비대상 파트가 MR 병합을 막지
않는다.

### 3-2. `infra/CI-CD.md`

Jenkins → GitLab API 연결과 파트별 상태 이름, MR에서 확인할 결과를 운영 절차에 추가한다.
Webhook Secret 및 저장소 clone credential과 GitLab API token의 용도가 다르다는 점도 명시한다.

### 3-3. 결과 문서

구현과 검증을 마친 뒤 다음 문서를 작성한다.

```text
docs/result/infra/S15P21A503-265-gitlab-ci-status.md
```

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 변경 범위 확인 | 네 CI Jenkinsfile, `infra/CI-CD.md`, 계획·결과 문서 외 변경이 없는지 `git diff`로 확인 |
| 2. 상태 이름 확인 | 네 Jenkinsfile에 서로 다른 상태 이름과 동일한 결과 매핑이 있는지 검색 |
| 3. 정적 검사 | `git diff --check` 및 Jenkins Pipeline 괄호·블록 구조 확인 |
| 4. 기존 경로 감지 보존 | 파트별 `PART_CHANGED` 초기화·판정·로그와 `Verify` 조건이 유지되는지 확인 |
| 5. Jenkins 런타임 | 머지 후 GitLab Webhook 실행에서 네 상태가 MR/Commit에 표시되는지 확인 |
| 6. 성공·skip 확인 | 대상 파트는 Verify 실행 후 success, 비대상 파트는 Verify skip 후 success인지 확인 |
| 7. 실패 확인 | 안전한 시험 브랜치에서 한 파트 CI를 실패시켜 해당 상태만 failed가 되는지 확인 |

### 머지 전 런타임 검증이 불가능한 이유

일반 Pipeline Job의 `Pipeline script from SCM`은 Jenkinsfile을 `*/develop`에서 먼저 읽는다.
그 후 Pipeline 내부 checkout만 Webhook의 소스 브랜치로 바뀐다. 따라서 265번 브랜치 자체의
Webhook은 아직 `develop`의 이전 Jenkinsfile을 실행한다.

실제 GitLab 상태 보고는 265번이 `develop`에 머지된 뒤 첫 Webhook부터 확인할 수 있다. 임시로
Jenkins Job의 Script Path 기준 브랜치를 바꾸는 방법도 있지만, 운영 Job 설정을 시험 때문에
바꾸지 않는다.

## 5. 하지 않을 것

- Jenkins credential, API token, connection 자체를 생성하거나 변경하지 않는다.
- GitLab Webhook URL·Secret Token을 변경하지 않는다.
- `.gitlab-ci.yml`의 GitLab Runner 파이프라인을 변경하지 않는다.
- CI 명령, 변경 경로 패턴, timeout, checkout 정책을 변경하지 않는다.
- CD Jenkinsfile에는 상태 보고를 추가하지 않는다.
- GitLab MR 자동 머지나 승인 정책을 변경하지 않는다.

## 6. 결정된 사항

### 6-1. GitLab connection은 Jenkins Job 설정을 사용한다

사용자가 Jenkins 내 설정 완료를 확인했다. Jenkinsfile에는 connection 이름을 하드코딩하지 않고
각 Job에 이미 선택된 GitLab connection으로 `updateGitlabCommitStatus`를 호출한다.

### 6-2. 262번은 이미 반영되었다

`origin/develop`의 `53b153e`와 네 Jenkinsfile의 실제 내용을 확인했다. 별도 merge 없이 265번
구현을 진행한다.

---

> 사용자 확인 완료. 이 계획에 따라 Jenkinsfile을 수정한다.
