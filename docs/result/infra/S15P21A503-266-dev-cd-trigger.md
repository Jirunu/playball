# [S15P21A503-266] develop CI 성공 시 dev CD 자동 실행 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-266](https://ssafy.atlassian.net/browse/S15P21A503-266) — `[INFRA] develop CI 성공 시 dev CD 자동 실행` |
| **브랜치** | `chore/S15P21A503-266-dev-cd-trigger` |
| **계획서** | [`docs/plan/infra/S15P21A503-266-dev-cd-trigger.md`](../../plan/infra/S15P21A503-266-dev-cd-trigger.md) |
| **담당** | 이현우 · Medium · 3 SP · `INFRA` |

**한 줄 결과** — develop push에서 FE 또는 BE 변경을 실제로 검증한 CI만 검증 commit SHA를
해당 dev CD Job에 전달해 비동기로 배포를 예약하도록 연결했다.

---

## §0 개념 — CI 성공과 CD 성공은 다른 결과다

CI는 source code의 lint, typecheck와 build 가능 여부를 검증한다. CD는 이미 검증한 revision으로
이미지를 만들고 실행 환경의 서비스를 교체한 뒤 healthcheck를 확인한다.

이번 연결은 CI가 CD를 **예약**하지만 두 결과를 하나로 합치지 않는다.

```text
GitLab develop push
  → FE/BE CI: 코드 검증과 GitLab status
  → 해당 파트 CD 예약: 검증한 SHA 전달
  → FE/BE CD: 이미지·migration·Compose·healthcheck·rollback
```

CI가 downstream CD 완료를 기다리면 CD 실패가 `fe-ci` 또는 `be-ci` 실패로 보이고, 최대 30분인
CD가 20분인 FE CI timeout을 초과할 수도 있다. 그래서 예약은 `wait: false`이고 배포 결과는
독립된 CD Job에서 확인한다.

## 1. 구조 — 무엇이 어디에서 연결되는가

```text
infra/
├── jenkins/
│   ├── Jenkinsfile.fe.ci  ──▶ A503-fe-cd
│   └── Jenkinsfile.be.ci  ──▶ A503-be-cd
└── CI-CD.md               자동 호출 조건과 검증 절차

docs/
├── plan/infra/S15P21A503-266-dev-cd-trigger.md
└── result/infra/S15P21A503-266-dev-cd-trigger.md
```

기존 `Jenkinsfile.fe.cd`, `Jenkinsfile.be.cd`, `run-local-cd.sh`는 변경하지 않았다. build,
migration, Compose 갱신, healthcheck와 rollback은 수동 검증을 마친 기존 CD 구현을 그대로 쓴다.

## 2. 코드 — 자동 배포가 허용되는 조건

FE·BE CI의 `Verify` 다음에 `Trigger Dev CD` stage를 추가했다. 다음 조건을 전부 만족해야 한다.

| 조건 | 차단하는 실행 |
|---|---|
| Jenkins 사용자 실행 원인이 없음 | Build Now로 실행한 수동 CI |
| `gitlabMergeRequestIid`가 없음 | MR pipeline |
| source branch가 `develop` | feature branch와 `master` |
| `PART_CHANGED == 'true'` | 비대상 경로로 Verify가 skip된 파트 |
| 앞선 Verify 성공 | lint·typecheck·build가 실패한 source |

Webhook source branch는 기존 checkout과 같은 `gitlabSourceBranch ?: gitlabBranch` 순서로 읽는다.
따라서 checkout 기준과 자동 배포 gate가 서로 다른 branch 변수를 사용하지 않는다.

## 3. 코드 — 검증한 commit을 CD에 고정

gate를 통과하면 CI workspace에서 다음 값을 구한다.

```text
git rev-parse HEAD
```

결과가 소문자 hexadecimal 40자리인지 확인한 후 해당 CD Job에 전달한다.

```text
DEPLOY_BRANCH=develop
GIT_COMMIT=<CI workspace의 HEAD>
```

FE CI는 `A503-fe-cd`, BE CI는 `A503-be-cd`만 예약한다. CD는 전달받은 SHA가
`origin/develop`에 포함되는지 다시 검사하고 정확한 commit을 detached HEAD로 checkout하므로,
CI 이후 branch가 움직여도 다른 revision을 배포하지 않는다.

## 4. 공용 변경과 동시 실행

`package.json`, workspace lockfile, Compose와 일부 Jenkins 공용 파일은 FE·BE 변경 패턴에 모두
포함될 수 있다. 이 경우 두 CI가 성공한 뒤 FE·BE CD가 각각 예약되는 것이 정상이다.

이미지 빌드는 병렬로 진행될 수 있지만 서비스 갱신은 `run-local-cd.sh`의 환경별 deploy lock이
직렬화한다. 이번 변경은 lock이나 rollback 정책을 수정하지 않는다.

## 5. 운영 문서 변경

`infra/CI-CD.md`에 실제 Jenkins Job 이름, 자동 호출 조건, parameter 전달, 비동기 결과 확인
방식과 머지 후 검증 절차를 반영했다.

운영 정책은 다음과 같이 유지된다.

- develop → dev만 자동 호출
- master → prod는 수동 parameter 입력과 Jenkins 승인 유지
- AI CD는 GPU 서버 전달 방식을 결정할 때까지 제외
- Contracts는 CI만 수행

## 6. 검증 결과

### 변경 범위와 구조

```text
git diff --check
  → 통과

Jenkinsfile.fe.ci 중괄호
  → 32 / 32

Jenkinsfile.be.ci 중괄호
  → 32 / 32
```

FE·BE 각각에서 다음 항목이 한 번씩 존재함을 확인했다.

```text
Trigger Dev CD stage = 1
git rev-parse HEAD    = 1
wait: false           = 1
```

기존 Checkout Source, Report Running, Check Changes, Verify와 Pipeline `post` 상태 보고는 그대로
유지했다.

### 저장소 필수 검사

```text
pnpm lint
  → 통과 (shared, BE)

pnpm typecheck
  → 통과 (Contracts compile/typecheck, shared, BE, FE)
```

## 7. 아직 안 끝난 것 / 남은 위험

### develop 머지 후 Jenkins 런타임 검증

일반 Pipeline Job은 Jenkinsfile을 `*/develop`에서 먼저 읽는다. 따라서 이 브랜치의 Webhook은
아직 `develop`의 이전 Jenkinsfile을 실행하며, 자동 downstream 호출은 머지 후에만 검증할 수 있다.

머지 후 실제 develop push에서 다음을 확인해야 한다.

1. FE-only 변경은 `A503-fe-cd`만 예약한다.
2. BE-only 변경은 `A503-be-cd`만 예약한다.
3. 공용 변경은 두 CD를 예약하고 deploy lock으로 서비스 갱신이 직렬화된다.
4. CD parameter의 `GIT_COMMIT`이 CI Console의 `git rev-parse HEAD`와 같다.
5. 최종 컨테이너 이미지 태그와 healthcheck 결과가 전달 SHA와 일치한다.
6. MR·feature branch·수동 CI·비대상 파트에서는 CD가 예약되지 않는다.

### downstream Job 이름과 권한

실제 Job 이름 `A503-fe-cd`, `A503-be-cd`는 사용자 확인을 받았다. Jenkins에서 CI Job 실행
주체가 두 downstream Job에 대한 Build 권한을 가져야 한다. 이름 불일치나 권한 부족이면
`Trigger Dev CD` stage가 실패해 GitLab CI status도 실패한다.

### 비동기 CD 결과

CD가 예약된 뒤 실패해도 이미 종료된 `fe-ci`·`be-ci` status를 실패로 바꾸지 않는다. 배포 결과는
Jenkins CD Job에서 확인해야 한다. GitLab에 별도 `fe-cd`·`be-cd` status를 보고하는 기능은 이번
티켓 범위에 포함하지 않았다.

코드와 저장소 검증은 완료됐지만 실제 자동 dev 배포 확인은 머지 후 남아 있다. Jira 티켓은 MR
머지와 Jenkins 런타임 검증 전까지 `진행 중`으로 유지한다.
