# [S15P21A503-265] Jenkins CI 결과 GitLab MR 상태 보고 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-265](https://ssafy.atlassian.net/browse/S15P21A503-265) — `[INFRA] Jenkins CI 결과 GitLab MR 상태 보고` |
| **브랜치** | `chore/S15P21A503-265-gitlab-ci-status` |
| **계획서** | [`docs/plan/infra/S15P21A503-265-gitlab-ci-status.md`](../../plan/infra/S15P21A503-265-gitlab-ci-status.md) |
| **담당** | 이현우 · Medium · 2 SP · `INFRA` |

**한 줄 결과** — FE·BE·AI·Contracts Jenkins CI가 checkout 이후 각자의 `running` 상태를
GitLab에 보내고, Pipeline 종료 시 `success`·`failed`·`canceled`를 보고하도록 구성했다.

---

## §0 개념 — Webhook과 Commit Status는 반대 방향이다

기존 Webhook이 성공한다는 것은 GitLab이 Jenkins Job을 시작할 수 있다는 뜻이다. Jenkins의
결과가 MR에 보이려면 반대 방향의 GitLab API 호출이 추가로 필요하다.

```text
GitLab ──Webhook──▶ Jenkins            기존부터 동작
GitLab ◀──Commit Status API── Jenkins   이번 티켓에서 추가
```

Webhook Secret, 저장소 clone credential, GitLab API token은 서로 대체할 수 없다. 이번 코드는
각 Jenkins Job에 이미 선택된 GitLab connection과 API token 설정을 사용한다. connection 이름과
credential ID는 저장소에 하드코딩하지 않았다.

## 1. 구조 — 무엇이 어디에 추가되었는가

```text
infra/
├── jenkins/
│   ├── Jenkinsfile.fe.ci          fe-ci 상태 보고
│   ├── Jenkinsfile.be.ci          be-ci 상태 보고
│   ├── Jenkinsfile.ai.ci          ai-ci 상태 보고
│   └── Jenkinsfile.contracts.ci   contracts-ci 상태 보고
└── CI-CD.md                       Jenkins → GitLab 운영 절차

docs/
├── plan/infra/S15P21A503-265-gitlab-ci-status.md
└── result/infra/S15P21A503-265-gitlab-ci-status.md
```

네 Job은 서로 다른 status name을 사용하므로 MR에서 어느 파트가 실패했는지 바로 구분할 수 있다.

| 파트 | status name |
|---|---|
| FE | `fe-ci` |
| BE | `be-ci` |
| AI | `ai-ci` |
| Contracts | `contracts-ci` |

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. checkout 뒤에 `running` 보고

각 Jenkinsfile의 `Checkout Source` 다음에 `Report Running` stage를 추가했다.

```groovy
stage('Report Running') {
  steps {
    updateGitlabCommitStatus name: 'fe-ci', state: 'running'
  }
}
```

GitLab plugin은 checkout한 프로젝트와 revision을 기준으로 status를 보낸다. 그래서 소스 checkout
전에 보내지 않고, 실제 Webhook 브랜치를 checkout한 직후에 보낸다.

### 2-2. Pipeline 최종 결과 매핑

Declarative Pipeline의 `post`에서 결과를 한 번만 확정한다.

```groovy
post {
  success { updateGitlabCommitStatus name: 'fe-ci', state: 'success' }
  failure { updateGitlabCommitStatus name: 'fe-ci', state: 'failed' }
  unstable { updateGitlabCommitStatus name: 'fe-ci', state: 'failed' }
  aborted { updateGitlabCommitStatus name: 'fe-ci', state: 'canceled' }
}
```

`unstable`은 MR에서 성공으로 오해되지 않도록 `failed`로 보낸다. timeout이나 새 실행에 의한
중단은 `aborted`이므로 `canceled`로 보낸다.

### 2-3. 비대상 파트도 `success`

`S15P21A503-262`가 추가한 `PART_CHANGED` 판정과 `Verify`의 `when` 조건은 그대로 유지했다.
담당 경로 변경이 없으면 검증 명령만 skip되고 Pipeline 자체는 정상 종료한다. 이 경우 GitLab에는
`skipped`가 아니라 `success`를 보내 네 파트 상태가 모두 MR 병합 조건을 충족하게 한다.

### 2-4. 운영 문서

`infra/CI-CD.md`의 Webhook 절에 다음을 추가했다.

- Webhook Secret·clone credential·API token의 역할 구분
- 파트별 status name과 Jenkins → GitLab 결과 매핑
- 비대상 파트의 성공 처리
- 일반 Pipeline이 `develop`의 Jenkinsfile을 읽기 때문에 머지 후 적용된다는 제약

## 3. 검증 결과

### 3-1. 변경 범위와 정적 검사

```text
git diff --check
  → 통과

Jenkinsfile.*.ci 블록 검사
  → 네 파일 모두 여는/닫는 중괄호 25/25
```

각 Jenkinsfile에서 자동 확인한 결과는 동일하다.

```text
running=1, success=1, failed=2, canceled=1
part-init=1, part-log=1
```

`failed=2`인 이유는 `failure`와 `unstable`을 모두 GitLab `failed`로 매핑하기 때문이다.

### 3-2. 262번 변경 감지 보존

```text
infra/jenkins/has-changes.sh  → origin/develop 대비 변경 없음
infra/jenkins/run-ci.sh       → origin/develop 대비 변경 없음
```

네 Jenkinsfile의 `PART_CHANGED` 초기화·판정 로그·`Verify` 조건도 각각 한 번씩 유지되어 있다.

### 3-3. 저장소 필수 검사

```text
pnpm lint       → 통과
pnpm typecheck  → 통과
```

typecheck 범위에서 contracts compile, shared·BE·FE TypeScript 검사가 모두 통과했다. 생성된
contracts artifact와 typechain 파일은 변경 목록에 포함되지 않았다.

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. Jenkins와 GitLab 런타임 검증은 머지 후 필요하다

현재 일반 Pipeline Job은 Jenkinsfile을 `*/develop`에서 먼저 읽는다. 265번 브랜치의 Webhook은
아직 `develop`의 이전 Jenkinsfile을 실행하므로 이 브랜치 자체에서는 새 status 보고를 검증할
수 없다.

265번 머지 후 다음을 실제 MR 또는 시험 브랜치에서 확인해야 한다.

1. `fe-ci`·`be-ci`·`ai-ci`·`contracts-ci`가 MR에 표시된다.
2. 대상 파트는 Verify 실행 후 `success`가 된다.
3. 비대상 파트는 Verify skip 후에도 `success`가 된다.
4. 안전한 실패 커밋에서 해당 파트만 `failed`가 된다.
5. 중단된 Job은 `canceled`가 된다.

### 4-2. Jenkins Job 설정이 전제다

각 Job에 GitLab connection이 선택되어 있고 API token의 `api` scope와 Test Connection이
정상이어야 한다. 사용자가 설정 완료를 확인했으며, 저장소에서는 credential을 검증하거나
노출하지 않았다.

### 4-3. 완료 기준 대조

| 완료 기준 | 현재 상태 | 근거 |
|---|---|---|
| 네 파트가 `running` 보고 | 코드·정적 검증 완료 / 런타임 대기 | §2-1, §3-1, §4-1 |
| 최종 결과 매핑 | 코드·정적 검증 완료 / 런타임 대기 | §2-2, §3-1, §4-1 |
| 비대상 파트가 성공 처리 | 기존 skip 보존·코드 완료 / 런타임 대기 | §2-3, §3-2, §4-1 |

코드와 로컬 검증은 완료됐지만 실제 GitLab MR 표시 확인은 머지 후 남아 있다. 따라서 Jira 티켓은
MR 머지와 런타임 확인 전까지 `진행 중`으로 유지한다.
