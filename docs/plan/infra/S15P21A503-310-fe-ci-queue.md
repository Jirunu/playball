# S15P21A503-310 — 파트별 CI 이벤트 검증 신뢰성 보장

## 1. 작업 정보

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-310
- 제목: [INFRA] 파트별 CI 이벤트 검증 신뢰성 보장
- 브랜치: `bugfix/S15P21A503-310-fe-ci-queue` (기존 브랜치 유지)
- 담당: 이현우
- 상위 에픽: S15P21A503-2 — [DEV] 개발 관련 기본 세팅 준비
- 우선순위: High / 추정: 3 SP / 상태: 진행 중
- 완료 기준: 신규 실행이 이전 실행을 취소하지 않으며 이벤트 SHA·체크아웃 SHA·GitLab 상태 보고 SHA·FE/BE CD 전달 SHA가 일치한다. 수동 실행은 명시적 SHA를 사용하고 누락·잘못된 SHA는 실패 처리한다.

## 2. 배경과 현재 상태

네 파트 CI가 모두 `disableConcurrentBuilds(abortPrevious: true)`를 사용한다.
같은 Job을 공유하는 다른 브랜치의 이벤트도 이전 실행을 취소할 수 있다.
FE 로그에서 `Superseded by #292`와 `NOT_BUILT`가 확인됐다.

체크아웃은 `gitlabSourceBranch` 또는 `gitlabBranch`의 실행 시점 HEAD를 선택한다.
대기 중 추가 push가 들어오면 이벤트가 가리키는 커밋과 실제 검증 커밋이 달라질 수 있다.
현재 상태 보고는 `updateGitlabCommitStatus`의 기본 대상 선택에 의존한다.
FE/BE CD는 이미 실제 HEAD의 SHA를 전달받는다.

## 3. 구현 순서와 파일

### 1단계 — 순차 대기

`infra/jenkins/Jenkinsfile.fe.ci`, `Jenkinsfile.be.ci`, `Jenkinsfile.ai.ci`,
`Jenkinsfile.contracts.ci`의 옵션을 `disableConcurrentBuilds()`로 변경한다.
같은 Job 내 실행만 직렬화하며 서로 다른 파트 Job의 병렬 실행은 유지한다.

### 2단계 — 이벤트 SHA 고정

동일한 네 Jenkinsfile의 체크아웃과 상태 보고를 수정한다.

1. GitLab 플러그인의 공식 문서/구현으로 push·MR 이벤트 SHA와 프로젝트 식별값의 제공 방식을 확인한다. 운영 설치 버전과 이벤트 값이 확인되지 않으면 운영 검증 미완료로 남긴다. 전체 환경변수나 토큰은 출력하지 않는다.
2. 이벤트 SHA를 40자리 비영(非零) hexadecimal 값으로 검증한다. 잘못되거나 누락된 이벤트 SHA를 브랜치 HEAD로 대체하지 않는다.
3. 해당 커밋 객체를 가져와 SHA 기준으로 checkout한다. 가져올 수 없는 커밋은 명확한 메시지와 함께 실패한다. 쉘에 검증되지 않은 이벤트 값을 삽입하지 않는다.
4. 실제 HEAD와 요청 SHA가 일치하는지 확인한 후 검증을 시작한다.
5. GitLab 상태 보고 대상을 동일 프로젝트/커밋으로 명시한다. checkout 실패 후 과거 workspace 커밋에 상태를 보고하지 않도록 방어한다.
6. FE/BE CD는 검증된 SHA만 전달하며 기존 develop push/변경 감지/수동 실행 제외 조건을 유지한다.
7. 수동 CI는 별도 SHA 파라미터를 필수 입력받는다. webhook 이벤트 SHA를 수동 파라미터로 덮어쓰지 않는다.

`infra/CI-CD.md`에 수동 실행 방법, 상태 보고 SHA 확인법, 순차 대기의 운영 절차를 갱신한다.
필요한 회귀 검증은 `infra/jenkins/` 내 신규 검증 파일로 추가하고 기존 파트 테스트 파일은 수정하지 않는다.
결과는 `docs/result/infra/S15P21A503-310-fe-ci-queue.md`에 기록한다.

## 4. 검증

- 순차 설정 → 네 CI에서 abortPrevious가 제거되고 CD 옵션은 변경되지 않았는지 diff 확인.
- 이벤트 처리 → push/MR/수동 실행의 정상 SHA, 누락, 잘못된 형식, 영 SHA, 가져올 수 없는 SHA 검증.
- 대기 중 브랜치 변경 → A 이벤트 이후 B push가 발생해도 A 실행은 A를 checkout하는지 검증.
- 상태 보고 → 이벤트 SHA와 실제 HEAD, GitLab 상태 보고 대상, downstream SHA 대조.
- 회귀 → 파트별 기존 Verify 명령과 BE DB 정리, CD 호출 조건이 보존되는지 확인.
- MR 직전 → `pnpm lint`, `pnpm typecheck` 각각 한 번과 `git diff --check` 실행.
- 운영 → Jenkins에서 연속 이벤트로 선행 실행 유지/후속 실행 대기를 확인하고 MR/Push 상태를 확인한다. 운영 연결이 없으면 실행하지 못한 검증으로 보고한다.

## 5. 범위 밖과 남은 위험

- BE 테스트 DB 5432 포트 충돌/네트워크 격리, 데이터 삭제, 원본 테스트 변경은 하지 않는다.
- AI/Contracts CD 추가, CD 배포 정책 변경, merge 결과 사전 검증은 하지 않는다.
- 순차 대기로 대기열이 늘 수 있으며, 큐 이벤트 병합 여부는 Jenkins 운영 설정에서 별도 확인한다. 모든 push가 반드시 별도 실행된다고 보장하지 않는다.
- 고정 SHA는 GitLab 저장소에서 객체를 가져올 수 있어야 한다. 삭제/force-push 등으로 유실되면 검증 실패로 남긴다.
- 수정된 Jenkinsfile이 운영 Job에 로드되기 전에는 기존 취소 정책이 남는다.
- 수정 버전은 310 생성 시 미지정 상태이며, 적용 릴리스 확인 후 지정해야 한다.

## 6. 확인 요청

본 계획은 기존 FE 한 줄 수정 범위를 네 파트 순차 실행과 이벤트 SHA 고정으로 확대한 것이다.
계획 확인 후 구현을 시작하며, 커밋·푸시·MR은 별도 허락을 받는다.

## 7. 추가 계획 — FE 병합 반영 및 AI CI 데이터 준비 (2026-09-06)

사용자 요청에 따라 별도 브랜치 대신 310에서 진행한다. 이 추가 계획은 구현 전 확인 대상이다.

- 배경: develop의 `97fece8`은 공개 목록의 aiSummary 매핑을 추가했다. AI 테스트는 Git에서 제외된 `ai/dataset/kbo_2026_teamrank.json`을 읽어 실패한다.
- 보존: 314의 미커밋 네 파일은 stash `c6f5cddd7159bd32af10269376a3eecd9558d556`에 보관했다. 이 변경은 310에 포함하지 않는다.
- FE 반영: develop 변경을 310에 통합하되 FE 코드를 중복 수정하지 않는다. 병합 커밋은 커밋 허락 전 생성하지 않는다.
- AI 변경: `infra/jenkins/`에 CI 전용 고정 순위/상대전적 fixture와 준비·정리 로직을 추가하고 `run-ci.sh`의 AI 경로에서 사용한다. 원본 AI 소스와 테스트는 수정하지 않는다.
- 안전장치: 실제 데이터가 이미 있으면 덮어쓰거나 삭제하지 않는다. 이번 실행이 만든 데이터만 종료 시 정리한다. 외부 크롤링이나 테스트 생략으로 통과시키지 않는다.
- 검증: 데이터가 없는 환경에서 전체 AI 테스트, 기존 데이터 보존, 테스트 실패 시 정리를 확인한다. MR 직전 lint/typecheck를 각각 한 번 실행하고 FE 오류 해소 여부를 기록한다.
- 문서: `infra/CI-CD.md`와 310 결과 문서에 fixture의 테스트 전용 성격과 실행 결과를 기록한다.
- 한계: CI fixture는 운영 데이터 공급이나 운영 서버의 파일 누락 대응을 해결하지 않는다. 실제 Jenkins 검증은 별도로 필요하다.
