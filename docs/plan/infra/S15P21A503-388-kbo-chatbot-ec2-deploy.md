# S15P21A503-388 — kbo-chatbot RAG 서버 EC2 배포 구성 추가 계획

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-388
- 담당: 이현우 / Medium / 5 SP
- 에픽: S15P21A503-2 [DEV] 개발 관련 기본 세팅 준비
- 브랜치: `chore/S15P21A503-388-chatbot-ec2-deploy`
- 선행 작업: S15P21A503-387 (AI CD EC2 로컬 배포 전환, develop 반영 완료)
- 사용자 승인: 대기

## 왜 필요한가

현재 AI CD는 `ai/server`만 동일 EC2의 `pred-block-ai` Compose 서비스로 배포한다.
`/qna`가 내부 근거를 검색하기 위해 호출하는 `ai/kbo-chatbot`(8010)과 pgvector는
별도 로컬 개발 구성에 남아 있어, 운영 환경에서는 RAG 경로가 연결되지 않는다.

## 현재 상태

- `infra/compose/compose.ai.yml`에는 `ai` 서비스만 있다.
- `ai/kbo-chatbot/Dockerfile`은 8010 포트의 독립 FastAPI 서버를 빌드할 수 있다.
- `infra/compose/compose.ai-data.yml`은 pgvector를 `pred-block-ai-data` 프로젝트로
  별도 기동하고 호스트 loopback 포트에만 바인딩한다.
- `ai/server`의 RAG 클라이언트 기본 주소는 `http://localhost:8010`이므로 컨테이너
  환경에서는 서비스명 기반 주소 주입이 필요하다.

## 변경 계획

1. `infra/compose/compose.ai.yml`에 `chatbot` 서비스를 추가한다.
   - `ai/kbo-chatbot/Dockerfile`을 사용해 동일 EC2 Docker daemon에서 빌드한다.
   - 8010 포트는 외부에 직접 공개하지 않고 Compose 내부 네트워크에서만 사용한다.
   - 컨테이너 healthcheck와 재시작 정책을 정의한다.
2. AI 애플리케이션과 기존 pgvector 데이터 컨테이너가 연결되는 네트워크 계약을 정한다.
   - 기존 `pred-block-ai-data` 프로젝트와 데이터 볼륨은 유지한다.
   - 두 Compose 프로젝트가 공유하는 명시적 네트워크를 사용하고, 배포 스크립트가
     네트워크 존재를 보장한다.
   - 운영 `PGVECTOR_URL`은 `/etc/pred-block/ai.env`에서 서비스명(`pgvector`)으로
     주입하며 비밀값은 저장소에 넣지 않는다.
3. `ai/server`의 `KBO_CHATBOT_BASE_URL`을 운영 환경에서 `http://chatbot:8010`으로
   주입하고, `kbo-chatbot`에는 동일한 `PGVECTOR_URL`을 전달한다.
4. `infra/deploy/deploy-compose.sh`와 `infra/jenkins/run-local-cd.sh`의 AI 경로를
   다중 서비스 기동에 맞게 갱신한다.
   - 데이터 컨테이너를 임의로 삭제하거나 볼륨을 초기화하지 않는다.
   - 새 AI 이미지 배포 실패 시 `ai`와 `chatbot`을 이전 이미지로 되돌린다.
5. `infra/compose/ai-data.env.example`, `infra/CI-CD.md`, `infra/README.md`에
   최초 네트워크 연결·환경변수·기동 순서를 실제 설정과 맞게 문서화한다.
6. AI CI/CD 정적 검증에 Compose config, 서비스 healthcheck, RAG 연결 확인을 추가한다.

## 검증

1. Compose 정적 검증 → `docker compose ... config --quiet`로 환경변수와 서비스 정의 확인.
2. 이미지 검증 → 두 Dockerfile을 runtime 대상으로 빌드하고 컨테이너 기동 확인.
3. 연결 검증 → `chatbot`의 8010 healthcheck와 `ai`에서 `/api/retrieve` 호출이 성공하는지 확인.
4. 롤백 검증 → AI 서비스 기동 실패 시 두 애플리케이션 서비스가 이전 이미지로 복귀하는지 확인.
5. MR 직전 저장소 규칙에 따라 `pnpm lint`, `pnpm typecheck`를 각각 한 번 실행한다.
6. EC2 운영 검증 → `/etc/pred-block/ai.env` 실제 값과 기존 pgvector 볼륨을 사용해 AI CD를 실행한다.

## 하지 않을 것

- `ai/kbo-chatbot`의 RAG·임베딩·답변 생성 로직을 수정하지 않는다.
- pgvector 데이터 볼륨을 삭제하거나 재색인하지 않는다.
- GPU 서버 배포, Registry 업로드, SSH 원격 배포 방식을 추가하지 않는다.
- `/qna` API 외 FE 챗봇 화면의 기능 변경은 포함하지 않는다.
- 운영 비밀값을 저장소·Jenkinsfile·로그에 기록하지 않는다.

## 열린 질문과 위험

- EC2의 `/etc/pred-block/ai.env`에 기존 pgvector 접속 정보와 `KBO_CHATBOT_BASE_URL`을
  추가할 수 있어야 한다.
- 기존 `pred-block-ai-data` 컨테이너를 공유 네트워크에 한 번 재생성해야 할 수 있다.
- kbo-chatbot 이미지는 KURE-v1 모델을 포함하므로 첫 빌드 시간과 디스크 사용량이 크다.
- 현재 저장소의 FE/BE에는 `/qna` 호출 경로가 확인되지 않아, 배포 후 사용자 화면 연동은
  별도 확인이 필요하다.
