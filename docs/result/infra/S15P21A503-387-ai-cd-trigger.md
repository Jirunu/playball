# S15P21A503-387 — AI CD 자동 배포 파이프라인 연동 결과

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-387
- 브랜치: `chore/S15P21A503-387-ai-cd-trigger`
- 계획서: [`docs/plan/infra/S15P21A503-387-ai-cd-trigger.md`](../../plan/infra/S15P21A503-387-ai-cd-trigger.md)
- 결과: AI CD를 SHA 고정 배포 방식으로 정비하고 AI CI의 develop push 자동 트리거를 연결했다.

## 구조

```text
AI GitLab push (develop)
  └─ ai-ci
      ├─ 이벤트 SHA checkout 및 AI 변경 감지
      ├─ AI Verify 성공
      └─ A503-ai-cd(비동기, 동일 SHA)
          ├─ DEPLOY_BRANCH/GIT_COMMIT 검증
          ├─ 대상 브랜치 이력 및 detached checkout
          └─ EC2 로컬 Docker Compose 배포 → healthcheck
```

변경 파일은 다음과 같다.

| 파일 | 변경 내용 |
|---|---|
| `infra/jenkins/Jenkinsfile.ai.cd` | FE/BE CD와 동일한 파라미터·SHA 검증·checkout·prod 승인·로컬 배포 흐름 적용 |
| `infra/jenkins/Jenkinsfile.ai.ci` | AI 변경 develop push의 Verify 성공 후 `A503-ai-cd` 예약 |
| `infra/jenkins/run-local-cd.sh` | AI 로컬 이미지 빌드와 Compose 배포 허용 |
| `infra/deploy/deploy-compose.sh` | 로컬 AI 이미지 배포 시 Registry pull 생략 |
| `infra/jenkins/test-ci-policy.groovy` | AI CD 예약 조건과 Job 호출 검증 추가 |
| `infra/CI-CD.md` | AI CD Job, credential, 자동 연결 및 운영 검증 절차 갱신 |

## 구현 내용

### `Jenkinsfile.ai.cd`

- `DEPLOY_BRANCH`는 `develop` 또는 `master`만 허용한다.
- `GIT_COMMIT`은 40자리 hexadecimal SHA만 허용한다.
- `origin/$DEPLOY_BRANCH`에 SHA가 포함되는지 확인한다.
- 검증한 SHA를 detached HEAD로 checkout하고 `GIT_COMMIT`에 설정한다.
- `develop → dev`, `master → prod` 매핑과 production 승인 단계를 적용한다.
- FE/BE와 동일하게 Jenkins EC2의 Docker daemon과 `run-local-cd.sh`를 사용한다.
- AI 로컬 이미지는 Registry pull 없이 `compose.ai.yml`에서 직접 실행한다.

### `Jenkinsfile.ai.ci`

- 수동 실행, MR, AI 비대상 변경은 CD를 예약하지 않는다.
- GitLab push이면서 source branch가 `develop`이고 `PART_CHANGED=true`인 경우에만 예약한다.
- checkout 후 `git rev-parse HEAD`와 `CI_COMMIT`이 같은지 확인한다.
- `A503-ai-cd`에 `DEPLOY_BRANCH=develop`과 동일한 `GIT_COMMIT`을 전달한다.
- downstream 결과를 기다리지 않는 `wait: false` 방식으로 기존 FE/BE CI와 동작을 맞췄다.

## 검증 결과

- `git diff --check`: 통과
- `groovy infra/jenkins/test-ci-policy.groovy`: 실행 불가 — Windows 작업 환경에 Groovy 실행기가 없음
- `pnpm lint`: Jenkinsfile·Markdown 변경만 포함되어 MR 직전 실행 예정
- `pnpm typecheck`: Jenkinsfile·Markdown 변경만 포함되어 MR 직전 실행 예정
- 실제 EC2 AI healthcheck: Jenkins Docker daemon과 `/etc/pred-block/ai.env`가 필요한 운영 검증으로 아직 실행하지 않음

## 남은 위험

- Jenkins에 `A503-ai-cd` Job과 저장소 checkout credential이 등록되어 있어야 한다.
- 배포 EC2의 Docker daemon과 `/etc/pred-block/ai.env`가 준비되어야 한다.
- 실제 downstream 예약과 동일 SHA 배포 성공 여부는 develop push 후 Jenkins에서 확인해야 한다.
