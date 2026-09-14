# S15P21A503-314 — BE CI 테스트 DB 포트 충돌 방지

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-314
- 브랜치: `bugfix/S15P21A503-314-be-ci-db-isolation`
- 계획: [작업 계획](../../plan/infra/S15P21A503-314-be-ci-db-isolation.md)
- 결과: 빌드별 DB 네트워크와 접속 주소, 소유 label 기반 정리를 구현했다. Docker 운영 검증은 남아 있다.

## 구조

`infra/jenkins/Jenkinsfile.be.ci`에서 UUID별 internal bridge 네트워크와 PostgreSQL을 생성한다.
Jenkins는 기존 연결을 유지하며 해당 네트워크에 추가 연결된다. DB 포트는 publish하지 않는다.
`infra/CI-CD.md`에 운영 검증과 잔존 자원 복구 절차를 기록했다.

## 코드

DB 이름을 DATABASE_URL·SHADOW_DATABASE_URL 호스트로 사용한다. 기존 Jenkins 네트워크의
localhost:5432와 공유하지 않으므로 이전 DB가 남아도 같은 포트를 경쟁하지 않는다.
준비 확인은 DB 내부 TCP 인증 쿼리로 수행하며 초기화용 Unix socket 서버를 준비 완료로
오인하지 않는다. 기존 run-ci.sh 실행 후 Prisma db execute로 Jenkins에서 SELECT 1 접속을
확인하고 migration·drift·e2e로 이어진다.

DB와 네트워크에 CI 종류·UUID 소유자·BUILD_TAG label을 붙인다. post always는 해당 소유자의
DB/익명 볼륨을 제거하고 Jenkins 연결을 해제한 후 네트워크를 제거한다. DB 기동 전 실패나
이미 정리된 경우에도 존재하는 소유 리소스만 처리한다. Docker 조회 자체가 실패하면
자원 없음으로 오인하지 않고 실패한다. 정리 실패는 Job 오류로 기록한다.

## 검증

- Jenkinsfile 내 3개 셸 블록: Git Bash `bash -n` 통과.
- `git diff --check`: 통과.
- `pnpm lint` 1회: Shared 통과, 기존 BE 소스/테스트에서 12 errors·2 warnings로 실패.
- `pnpm typecheck` 1회: Shared·Contracts 통과. FE publicBettingEventsApi.ts:83의 aiSummary 필수 필드 누락으로 실패. BE 완료 결과는 확인되지 않아 통과로 기록하지 않는다.
- 원본 테스트·서비스 코드·dev/prod Compose·다른 파트 Jenkinsfile은 변경하지 않았다.

### 2026-09-06 BE 오류 원인 재검증

사용자 요청으로 `pnpm generate`와 `pnpm --filter @app/shared build`를 실행해 생성물을
현재 소스에 맞춘 후 BE 검사를 다시 실행했다.

- Prisma Client 재생성 및 shared CJS/ESM 빌드: 통과.
- `pnpm --filter be lint`: 종료 코드 0, 통과.
- `pnpm --filter be typecheck`: 종료 코드 0, 통과.
- 제한 네트워크에서의 최초 시도는 pnpm 버전 확인에 실패했다. 네트워크 승인 후 실제 검사가 통과했다.

앞서 보고한 BE 오류는 소스 수정 없이 생성물 갱신으로 해소됐다. 이번에 확인한 원인은
로컬 Prisma Client/shared 빌드 산출물과 소스의 불일치이며, BE 팀원에게 코드 수정을
요청할 근거가 없다. DB migration은 실행하지 않았다. FE aiSummary 오류와 Docker 운영
검증은 이번 BE 재검증에 포함되지 않는다.

## 남은 검증과 위험

로컬 Docker CLI가 없어 두 DB 동시 접속, 기존 DB 잔존, 실패/취소 정리, 실제 Prisma 접속과
단위/e2e 실행, Jenkins 기본 네트워크 유지, Declarative Pipeline 실행을 확인하지 못했다.
운영 문서의 검증 순서에 따라 Jenkins에서 확인해야 한다. 셸 구문 통과는 이 검증을 대체하지 않는다.
강제 재시작으로 post가 실행되지 않으면 label을 대조한 수동 정리가 필요하다.

최초 구현은 310 병합 전 develop에서 진행했으며, 재개 시 아래와 같이 병합 상태를 반영했다.
Jira 상태는 진행 중이며 수정 버전은 추후 확정한다. 커밋·푸시·배포는 수행하지 않았다.

## 2026-09-06 — 310 병합 후 재개

- 310 최종 커밋 `98a8383`이 develop에 포함된 것을 확인했다.
- 314 브랜치를 develop `dd6e91e`로 fast-forward하고 stash의 네 파일을 충돌 없이 복원했다. 복구용 stash는 삭제하지 않았다.
- 310의 순차 실행, 이벤트 SHA checkout, 상태 보고 SHA, CD 전달 조건 및 AI CI 변경을 유지했다. 이번 diff는 BE Jenkinsfile과 운영 문서, 314 계획/결과 문서로 한정된다.
- 셸 블록 3개를 Git Bash `bash -n`으로 다시 검사해 통과했다. `git diff --check`도 통과했다.
- 재개한 최신 코드에서 `pnpm lint`와 `pnpm typecheck`를 각각 한 번 실행해 모두 통과했다. 앞선 기록의 BE 생성물 불일치와 FE aiSummary 오류는 이번 검사에서 발생하지 않았다.
- Docker CLI가 없어 실제 DB 접속/격리/정리와 Jenkins 실행 검증은 여전히 미실행이다. 운영 성공으로 간주하지 않는다.
- Jira에서 314의 완료 기준과 진행 중 상태를 재확인했다. 병합 완료된 310은 완료로 전환했다.

## 2026-09-07 공통 CI 이벤트 해석 복구

운영 Cause JSON에는 _class와 shortDescription만 있으며 data가 없었다.
FE 진단의 env[name]도 sandbox에서 거부됐다. 두 문제는 기존 공통 CI/진단 코드의 결함이다.

- 네 Jenkinsfile에서 실행 원인만 Cause로 확인하고 gitlabAfter(Push), gitlabMergeRequestLastCommit(MR)을 명시적으로 읽도록 변경했다.
- 출처 URL을 고정 저장소 허용 목록으로 검증한다. 누락/외부 저장소는 거부하며 브랜치 HEAD fallback은 없다.
- FE 진단은 명시적으로 읽은 값의 존재/형식만 출력한다. 원본 테스트, BE DB 격리와 CD 조건은 유지했다.
- 정책 테스트를 data 없는 실제 Cause 형태와 별도 환경변수로 변경했다. 필수 변수 누락, 외부 저장소, URL 대체 경로, SHA 선택/검증, checkout/CD 정책을 검사했다.
- Groovy 4.0.26으로 네 Jenkinsfile 구문 파싱과 정책 테스트가 모두 통과했다. 프로젝트 의존성을 추가하지 않고 임시 jar를 사용했다.
- FE 진단을 변수 누락/정상 사례로 실행하고 실제 SHA·URL이 출력되지 않는지 확인했다. 이는 운영 sandbox 검증을 대체하지 않는다.
- 이번 복구 작업의 pnpm lint/typecheck 각각 1회 및 git diff --check가 통과했다.
- 운영 Jenkins sandbox/플러그인과 실제 MR·Push 재실행은 미검증이다. 제공된 로그에서 SHA·URL 변수는 출력 전에 중단됐으므로 환경변수 공급까지 운영에서 확인해야 한다.

### 상태 보고 호출 시점 수정

후속 Push 로그에서 진단 및 SHA 해석은 성공했다. 다만 gitlabCommitStatus 진입 시
PathParam null로 실패했다. null 인자 자체는 로그에 표시되지 않아 단정하지 않으며,
동적 SHA를 options에서 평가하는 경로를 제거했다.

- 네 Run CI를 steps/script 내부의 gitlabCommitStatus 호출로 변경했다. 로컬 statusCommit을 재검증하고 전달한다.
- 내부 단계를 scripted stage/if로 바꾸고 변경 감지·CD 조건을 유지했다. UNSTABLE은 wrapper 내부에서 실패로 바꾸며 CD 호출 전에 중단한다.
- BE 셸 블록 3개는 HEAD와 문자열 비교로 동일함을 확인했다. 최상위 post DB 정리는 유지했다.
- Groovy 정책 검사와 네 파일 구문 파싱 통과. 실제 Run CI 코드를 모의 실행해 SHA 전달·호출 순서·누락/영 SHA 거부·checkout 실패 전파·변경 없음 처리를 검사했다.
- git diff --check 통과. 애플리케이션 소스는 변경하지 않았으며 lint/typecheck는 직전 CI 복구 때의 통과 결과를 재사용했다.
- 실제 Jenkins CPS/sandbox 및 GitLab API 호출 검증은 남아 있다. 운영 성공으로 보고하지 않는다.
