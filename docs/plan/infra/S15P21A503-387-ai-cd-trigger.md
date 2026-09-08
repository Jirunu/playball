# S15P21A503-387 — AI CD 자동 배포 파이프라인 연동 계획

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-387
- 담당: 이현우 / Medium / 5 SP
- 에픽: S15P21A503-2 [DEV] 개발 관련 기본 세팅 준비
- 브랜치: `chore/S15P21A503-387-ai-cd-trigger`
- 사용자 승인: AI CD 초안 확인 후 자동 연동 작업 진행 요청.

## 목표와 현재 상태

현재 `infra/jenkins/Jenkinsfile.ai.cd`와 `run-cd.sh`는 Registry·SSH·GPU 서버 배포를 위한
초안으로 존재하지만, 자동 연결 금지 상태이며 현재 CI의 SHA 고정 정책과 완전히 맞지 않는다.
`Jenkinsfile.ai.ci`에는 develop push 성공 후 CD를 예약하는 단계가 없다.

AI 변경이 포함된 develop push에서만 CI가 검증한 동일 커밋을 AI CD에 전달하고, GPU 서버의
AI 서비스가 해당 이미지로 배포·healthcheck 되도록 CI/CD 계약을 정비한다.

## 변경 계획

1. `Jenkinsfile.ai.cd`를 FE/BE CD와 같은 방식으로 정비한다.
   - `DEPLOY_BRANCH`와 `GIT_COMMIT` 파라미터를 검증한다.
   - `develop → dev`, `master → prod` 규칙을 적용한다.
   - 대상 브랜치 이력에 SHA가 포함되는지 확인하고 정확한 SHA를 detached checkout한다.
   - Registry·SSH·GPU credential 전달 및 `run-cd.sh` 호출 계약을 유지한다.
2. `Jenkinsfile.ai.ci`에 자동 CD 조건을 추가한다.
   - 수동 실행·MR·AI 비대상 변경에서는 예약하지 않는다.
   - develop push에서 `PART_CHANGED=true`이고 CI가 성공한 경우에만 `pred-block-ai-cd`를 예약한다.
   - 현재 checkout의 SHA를 검증한 뒤 `DEPLOY_BRANCH=develop`, `GIT_COMMIT`으로 전달한다.
3. `has-changes.sh` 호출과 AI CD의 변경 감지 로직을 현재 스크립트 계약에 맞춘다.
   - 사용하지 않는 인자 의존을 제거하고 push/MR 기준 SHA 정책을 유지한다.
4. 필요한 운영 문서(`infra/CI-CD.md`)를 실제 Job 이름·파라미터·자동 연결 정책에 맞게 갱신한다.

## 검증

1. Jenkinsfile 정적 검사와 diff 확인 → Groovy 문법 및 기존 FE/BE CD 계약과 비교.
2. AI CI 정책 회귀 검사 → 수동·MR·비대상 변경은 CD를 예약하지 않고, AI 변경 develop push만 예약하는지 확인.
3. `pnpm lint` 및 `pnpm typecheck` → 저장소 규칙에 따라 MR 직전에 각 한 번 실행한다(변경 범위에 따라 실행 결과 기록).
4. Jenkins 운영 검증 → AI CI 성공 후 downstream Job에 동일 SHA가 전달되고 Registry·SSH·GPU healthcheck가 성공하는지 확인.

## 하지 않을 것

- AI 테스트 파일·서비스 코드·Dockerfile의 기능을 수정하지 않는다.
- GPU 서버 credential 값이나 EC2의 `/etc/pred-block/ai.env`를 저장소에 추가하지 않는다.
- MR·수동 CI에서 자동 배포를 실행하지 않는다.
- 실제 GPU 서버에서의 배포 확인을 로컬 Docker 검증으로 대체하지 않는다.

## 열린 질문과 위험

- Jenkins에 `pred-block-ai-cd` Job과 `gitlab-registry`, `gitlab-registry-host`,
  `gitlab-registry-namespace`, `pred-block-gpu-host`, `pred-block-gpu-ssh` credential이
  등록되어 있어야 한다.
- GPU 서버의 Docker/NVIDIA runtime 및 `/etc/pred-block/ai.env`가 준비되지 않으면 코드 변경만으로
  운영 배포를 완료할 수 없다.
- AI CD는 현재 Registry·SSH 초안을 기반으로 하므로 운영 확인에서 credential·네트워크 문제가
  발견되면 별도 인프라 작업으로 분리한다.
