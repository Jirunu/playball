# S15P21A503-310 — 파트별 CI 이벤트 검증 신뢰성 보장

## 1. 작업 정보

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-310
- 브랜치: `bugfix/S15P21A503-310-fe-ci-queue`
- 계획: [계획서](../../plan/infra/S15P21A503-310-fe-ci-queue.md)
- 결과: FE·BE·AI·Contracts CI를 순차 대기로 전환하고 GitLab 이벤트 SHA를 checkout·상태 보고·CD에 일관되게 사용하도록 구현했다. 운영 검증은 남아 있다.

## 2. 구조

| 파일 | 역할 |
|---|---|
| `infra/jenkins/Jenkinsfile.fe.ci` | FE 순차 대기·SHA 검증·상태 보고·CD 전달 |
| `infra/jenkins/Jenkinsfile.be.ci` | BE 동일 정책, 기존 Test DB/검증/정리 유지 |
| `infra/jenkins/Jenkinsfile.ai.ci` | AI 순차 대기·SHA 검증·상태 보고 |
| `infra/jenkins/Jenkinsfile.contracts.ci` | Contracts 동일 정책 |
| `infra/jenkins/test-ci-policy.groovy` | 실제 Jenkinsfile 코드 조각을 실행하는 Groovy 회귀 검사 |
| `infra/CI-CD.md` | 운영 적용·수동 실행·SHA 대조 절차 |

## 3. 코드와 판단 근거

### 순차 대기

네 CI에서 `abortPrevious: true`를 제거했다. 같은 파트 Job의 실행을 취소하지 않고
대기시키며 파트 간 병렬 실행이나 CD Job의 기존 대기 설정은 바꾸지 않았다.

### 정확한 이벤트 커밋

`Resolve Commit`은 `currentBuild.getBuildCauses`가 제공하는 GitLab cause 데이터를 읽는다.
Push는 `data.after`, MR은 `data.lastCommit`을 사용한다. webhook이 있으면 수동 파라미터보다
우선한다. 수동 실행은 `CI_COMMIT_SHA`를 입력해야 한다.

형식이 잘못됐거나 누락된 SHA, 영 SHA, 지원하지 않는 이벤트는 명확하게 실패한다.
GitSCM은 SHA를 branch spec으로 사용하고 shallow clone을 하지 않는다. 실제 HEAD가
요청 SHA와 다르면 검증을 중단한다. 이벤트 커밋을 가져오지 못해도 branch HEAD로
대체하지 않는다. 따라서 대기 중 브랜치가 바뀌어도 다른 커밋을 대신 검증하지 않는다.

SCM과 상태 보고 대상은 기존 로그에서 확인된 프로젝트 `1444105`로 고정했다.
다른 프로젝트의 fork MR은 현재 지원하지 않으며 잘못된 프로젝트에 상태를 보고하는 대신 거부한다.

### 상태 보고와 CD

`updateGitlabCommitStatus`는 SHA 지정 옵션이 없으므로 `Run CI` 부모 stage의
`gitlabCommitStatus` wrapper로 바꿨다. `builds`에 projectId와 revisionHash를 명시하고,
checkout부터 검증·CD 예약까지 같은 SHA의 상태로 묶는다. unstable은 오류로 변환해
성공으로 보고되지 않게 한다. 잘못된 SHA로 Resolve 단계에서 중단되면 이전 workspace의
커밋을 사용한 상태 보고는 하지 않는다.

FE/BE CD는 실제 HEAD가 요청 SHA와 같은지 다시 확인한다. 수동/MR 실행 제외,
develop push, 변경 감지 성공, 검증 성공 조건과 비동기 CD 호출은 유지한다.

공식 근거:

- [Pipeline steps](https://www.jenkins.io/doc/pipeline/steps/gitlab-plugin/)
- [CauseData](https://github.com/jenkinsci/gitlab-plugin/blob/master/src/main/java/com/dabsquared/gitlabjenkins/cause/CauseData.java)
- [CommitStatusUpdater](https://github.com/jenkinsci/gitlab-plugin/blob/master/src/main/java/com/dabsquared/gitlabjenkins/util/CommitStatusUpdater.java)

## 4. 검증 결과

- Groovy 4.0.26 정책 테스트: 네 파트 모두 통과. 신규 프로젝트 의존성은 추가하지 않고 임시 경로의 실행 jar를 사용했다.
- 네 Jenkinsfile Groovy 구문 파싱 통과. 이는 Jenkins Declarative 모델/CPS/플러그인 검증을 대신하지 않는다.
- 실제 Resolve 코드로 push/MR/수동 SHA 선택, webhook 우선, 대소문자/공백 정규화, 누락·잘못된 형식·영 SHA·쉘 문자열 거부, 외부 프로젝트·중복 cause·tag 이벤트 거부를 검사했다.
- checkout 호출 모의 검사로 SHA branch spec, shallow 비활성, HEAD 불일치·커밋 미확보 시 실패를 확인했다. 실제 GitSCM 서버 fetch를 수행한 통합 테스트는 아니다.
- FE/BE CD 조건의 정상 develop push, 수동, MR, 다른 브랜치, 비-push, 변경 없음 분기를 검사했다.
- `git diff --check`: 통과.
- `pnpm lint`: 실패. Shared 통과, BE 12 errors/2 warnings. 변경하지 않은 BE 필드 타입과 shared export 해석에서 오류가 발생했다.
- `pnpm typecheck`: 실패. Shared/Contracts 통과, BE Prisma 필드(`metadataHash`, `category`, `paymentId` 등)·shared export 해석 오류와 FE `publicBettingEventsApi.ts:83`의 필수 `aiSummary` 누락이 보고됐다.
- 최초 pnpm 시도는 제한된 네트워크에서 지정 버전 확인에 실패해 검사를 시작하지 못했다. 권한 승인 후 lint/typecheck를 각각 한 번 실제 실행했다. 검사를 통과시키려고 다른 파트 코드를 수정하지 않았다.

## 5. 아직 안 끝난 것 / 남은 위험

- 운영 Jenkins의 플러그인 버전, stage wrapper 모델 검증, 실제 cause 직렬화, 연속 push 큐 동작과 GitLab external status는 확인하지 못했다.
- 상태 API의 HTTP 오류는 플러그인이 로그만 남길 수 있다. SHA 지정 변경이 기존 HTTP 400을 해결했다고 단정하지 않는다.
- 로컬 BE 오류에는 최신 스키마와 기존 생성 Prisma Client/shared 빌드 산출물 불일치 가능성이 있다. 생성물 동기화 후 별도 확인이 필요하다. FE 필수 필드 누락도 이번 변경 범위 밖이다.
- 원본 테스트 파일, 서비스 코드, DB 설정과 CD 파일은 변경하지 않았다. BE DB 5432 충돌은 해결 범위에 포함하지 않았다.
- 설정을 운영 Job에 로드하기 전에는 기존 취소 정책이 남는다. 대기열이 길어질 수 있으며 모든 push가 개별 실행으로 보존된다고 보장하지 않는다.
- 수정 버전은 아직 미지정이다. 적용 릴리스를 확인해 지정해야 한다.
- Jira는 진행 중으로 유지한다. 커밋·푸시·MR·배포는 아직 수행하지 않았다.

## 6. 추가 결과 — develop 반영 및 AI CI 데이터 준비 (2026-09-06)

위 4~5절은 최초 작업 당시 기록이다. 아래는 사용자 승인 후 추가 검증 결과다.

### 구조와 변경

- `origin/develop`의 `34f5d65`를 충돌 없이 통합했다. 현재 병합 커밋 생성 전 상태다. FE `97fece8`의 aiSummary 매핑을 포함하며, FE 코드를 별도로 재작성하지 않았다.
- `infra/jenkins/fixtures/teamrank.json`: 테스트 전용 합성 순위/상대전적 데이터.
- `infra/jenkins/run-ai-tests.py`: 파일이 없을 때만 배타적으로 생성하고 기존 pytest 전체를 실행한다. 이번 실행이 만든 파일은 finally에서 정리하고 기존 파일은 보존한다. SIGTERM은 종료 예외로 변환해 정리를 수행한다.
- `infra/jenkins/test-ai-dataset.py`: 성공·예외 종료 정리 및 기존 데이터 보존 검사 3개(하위 사례 포함).
- `infra/jenkins/run-ci.sh`: 기존 uv sync/Ruff 이후 데이터 관리 검사와 AI 테스트 실행기를 호출한다.
- `infra/CI-CD.md`: 테스트 데이터의 성격, 기존 파일 보호와 강제 종료 한계를 설명한다.
- 원본 AI 소스/테스트는 수정하지 않았다. develop 통합에 따른 BE/FE 파일 변경은 팀원의 기존 커밋이며 이번에 직접 수정한 내용이 아니다.
- 314 변경은 stash `c6f5cddd7159bd32af10269376a3eecd9558d556`에 별도 보존했다.

### 검증 결과

- `pnpm generate`, `pnpm --filter @app/shared build`: 성공. DB 마이그레이션은 수행하지 않았다.
- `pnpm lint`: 성공(Shared/BE). `pnpm typecheck`: 성공(Shared/Contracts/BE/FE). 이번 추가 작업에서 각각 한 번 실행했다.
- `bash -n infra/jenkins/run-ci.sh`: 성공.
- `bash infra/jenkins/run-ci.sh ai`: 성공. locked uv sync, AI Ruff, 데이터 관리 검사 3개, 원본 AI 테스트 40개 통과.
- 신규 인프라 Python 파일 Ruff 검사: 초기 import/with 형식 문제를 수정한 뒤 성공.
- 테스트 후 `ai/dataset/kbo_2026_teamrank.json`이 남지 않음을 확인했다.
- staged/unstaged `git diff --check`: 성공.
- 최초 uv 실행은 캐시 접근 권한 제한으로 시작하지 못했고 승인된 권한으로 재실행했다.

### 남은 위험과 미실행 검증

- 로컬은 Windows/Python 3.13.15다. 제공된 Jenkins 로그의 Linux/Python 3.12.11 환경에서 재실행해야 한다.
- Starlette/httpx 폐기 예정 경고 1건은 그대로이며 실패 원인은 아니다.
- SIGTERM 정리의 종료 예외 경로는 검사했지만 실제 Jenkins 중단 통합 검증은 하지 않았다. SIGKILL/호스트 종료 시 정리를 보장하지 않는다.
- 기존 데이터가 있으면 보존하여 사용하므로 해당 데이터 내용에 따른 테스트 차이는 가능하다. 테스트 중 다른 프로세스가 동일 파일을 변경하지 않아야 한다.
- 운영 데이터 공급/파일 누락 대응, AI CD, BE DB 격리는 이 추가 수정 범위 밖이다.
- 커밋·푸시는 수행하지 않았다. develop 병합 결과가 index에 있고 신규 인프라 변경은 별도로 커밋 승인 대기 중이다.
