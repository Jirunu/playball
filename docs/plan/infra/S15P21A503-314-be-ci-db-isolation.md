# S15P21A503-314 — BE CI 테스트 DB 포트 충돌 방지

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-314
- 담당: 이현우 / High / 3 SP
- 에픽: S15P21A503-2 [DEV] 개발 관련 기본 세팅 준비
- 브랜치: `bugfix/S15P21A503-314-be-ci-db-isolation`
- 사용자 승인: 대화에서 제시한 네트워크 격리 계획에 대해 작업 진행 승인.

## 목표와 현재 상태

Jenkins 네트워크 공간을 공유하는 PostgreSQL들이 5432를 두고 충돌한다.
빌드별 bridge 네트워크와 고유 DB 이름을 사용해 기존 DB가 남아도 새 CI가 접속 가능하게 한다.
정상·실패·취소 시 해당 빌드 자원만 정리하고 강제 종료 후 복구 절차를 제공한다.
최초 구현은 310 병합 전 develop에서 진행했다. 2026-09-06 재개 시 310이 병합된
develop `dd6e91e`로 fast-forward하고 보관한 314 변경을 복원했다.
310의 순차 실행/SHA 정책과 AI CI 수정은 유지한다.

## 변경과 검증 순서

1. BE Jenkinsfile: 빌드별 고유 이름과 label, bridge 네트워크 생성, Jenkins 추가 연결, DB 시작.
2. DB URL을 고유 컨테이너 DNS 이름으로 설정. TCP 인증 쿼리와 Jenkins의 Prisma 경로에서 SELECT 1로 준비 확인.
3. 기존 migration·drift·단위·e2e 명령 유지.
4. post always에서 DB/익명 볼륨 제거, Jenkins 연결 해제, 네트워크 제거. 소유 label을 확인하며 일부 생성 실패/중복 정리를 처리.
5. 운영 문서에 강제 종료 잔존 자원의 식별 및 수동 복구 절차 기록.
6. 구문·diff 검사, MR 전 lint/typecheck 각 한 번. Docker 환경에서 두 DB 동시 접속, 잔존 DB 상태, 실패/취소 정리와 기존 Jenkins 연결 유지 검증.

## 범위와 위험

원본 테스트·서비스·dev/prod DB를 수정하지 않는다. 호스트 DB 포트를 publish하지 않는다.
Docker가 없는 로컬에서는 실제 네트워크/DB/e2e 검증을 미실행으로 보고한다.
강제 종료 시 post가 실행되지 않을 수 있어 잔존 자원은 자동 일괄 삭제하지 않는다.
추가 네트워크 연결 시 Jenkins 기본 경로가 바뀌지 않는지 운영 확인이 필요하다.
릴리스 버전은 미확정으로 추후 지정한다.

## 2026-09-07 공통 CI 복구 추가 범위

사용자가 운영 진단 결과 확인 후 CI 복구 구현을 승인했다. 네 Jenkinsfile의 Cause.data
의존을 제거하고 명시적 플러그인 환경변수로 SHA를 선택한다. 출처 URL 허용 목록과
SHA 형식/checkout/CD 일치 검증은 유지한다. FE 진단의 동적 env 접근도 제거한다.
실제 Cause 형태 기반 정책 회귀 검사와 운영 문서를 갱신하며, 실제 Jenkins 성공은 별도 확인한다.

추가 운영 로그에서 SHA 해석 성공 후 상태 보고 PathParam null 오류가 확인됐다.
사용자 승인에 따라 상태 wrapper를 stage options에서 Run CI의 steps/script로 이동한다.
SHA를 호출 직전에 검증하고 내부 단계를 scripted stage/if로 옮기되 기존 조건과 셸 명령은 유지한다.
