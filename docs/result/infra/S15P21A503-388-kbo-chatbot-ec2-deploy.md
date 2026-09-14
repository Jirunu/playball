# S15P21A503-388 — kbo-chatbot RAG 서버 EC2 배포 구성 추가 결과

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-388
- 브랜치: `chore/S15P21A503-388-chatbot-ec2-deploy`
- 계획서: [S15P21A503-388-kbo-chatbot-ec2-deploy.md](../../plan/infra/S15P21A503-388-kbo-chatbot-ec2-deploy.md)
- 결과: AI CD가 `ai/server`와 `kbo-chatbot`을 같은 EC2에서 함께 기동할 수 있도록 Compose·배포 스크립트·운영 문서를 확장했다.

## 구조

```text
pred-block-ai-network (외부 공유 네트워크)
├── pred-block-ai-data / pgvector:5432
├── pred-block-ai / chatbot:8010
└── pred-block-ai / ai:8000
                         └─ KBO_CHATBOT_BASE_URL=http://chatbot:8010
```

- pgvector의 기존 `ai-pgvector-data` named volume과 `pred-block-ai-data` 프로젝트는 유지한다.
- AI CD가 동일 SHA로 `pred-block-ai:<SHA>`와 `pred-block-ai-chatbot:<SHA>` 이미지를 빌드한다.
- 8010 포트는 호스트에 공개하지 않고 Compose 네트워크 안에서만 사용한다.

## 변경 내용

### Compose와 환경

- `infra/compose/compose.ai.yml`
  - `chatbot` 서비스와 healthcheck 추가
  - `ai` 서비스에 `KBO_CHATBOT_BASE_URL` 주입
  - `PGVECTOR_URL`을 필수 환경변수로 받아 `pgvector:5432` 연결을 강제
  - 두 서비스가 외부 네트워크 `pred-block-ai-network`를 사용
- `infra/compose/compose.ai-data.yml`
  - 기존 pgvector를 공유 네트워크에 연결
- `infra/compose/ai-data.env.example`
  - 공유 네트워크 이름을 명시

### Jenkins와 배포

- `infra/jenkins/Jenkinsfile.ai.cd`
  - 챗봇 Dockerfile과 빌드 컨텍스트를 AI CD에 선언
- `infra/jenkins/run-local-cd.sh`
  - AI CD에서 AI 서버와 챗봇 이미지를 같은 SHA로 각각 빌드
- `infra/deploy/deploy-compose.sh`
  - 공유 네트워크 자동 생성
  - 챗봇을 먼저 기동·healthcheck한 뒤 AI 서버 기동
  - 둘 중 하나라도 실패하면 기존 AI·챗봇 이미지를 함께 rollback
  - AI 배포는 기본적으로 Registry pull을 사용하지 않음

### 운영 문서

- `infra/README.md`, `infra/CI-CD.md`에 네트워크 최초 생성, pgvector 기동 순서,
  `PGVECTOR_URL`, `KBO_CHATBOT_BASE_URL`, 운영 배포·rollback 절차를 반영했다.

## 검증 결과

| 검증 | 결과 |
|---|---|
| `git diff --check` | 통과 |
| Git Bash `bash -n infra/deploy/deploy-compose.sh` | 통과 |
| Git Bash `bash -n infra/jenkins/run-local-cd.sh` | 통과 |
| `pnpm lint` | 통과 |
| `pnpm typecheck` | 실패 — 현재 로컬 의존성에서 `contracts/hardhat.config.ts`의 `dotenv` 모듈을 찾지 못함. 변경 파일과 무관한 환경 문제이며 `contracts/package.json`에는 의존성이 선언되어 있음 |
| Docker Compose 기동·이미지 빌드 | 로컬에 Docker CLI가 없어 실행하지 못함. EC2 Jenkins에서 수행 필요 |

## 남은 운영 확인

- EC2에 `pred-block-ai-network`를 만들고 기존 pgvector 컨테이너를 해당 네트워크에 한 번
  재생성해야 한다. named volume은 삭제하지 않는다.
- `/etc/pred-block/ai.env`에 실제 pgvector 계정정보를 사용한
  `PGVECTOR_URL=postgresql://...@pgvector:5432/...`를 추가해야 한다.
- 첫 챗봇 이미지 빌드는 KURE-v1 모델을 포함하므로 EC2 디스크와 빌드 시간을 확인해야 한다.
- 실제 `A503-ai-cd` 실행 후 두 컨테이너 healthcheck와 `/qna`의 RAG 검색 성공 여부를 확인해야 한다.
