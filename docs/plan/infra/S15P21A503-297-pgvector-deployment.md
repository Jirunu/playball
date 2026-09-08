# S15P21A503-297 — 운영 pgvector 배포 구성 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-297](https://ssafy.atlassian.net/browse/S15P21A503-297) |
| 제목 | [INFRA] 운영 pgvector 배포 구성 |
| 브랜치 | `chore/S15P21A503-297-pgvector-deployment` |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2 — [DEV] 개발 관련 기본 세팅 준비](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| 완료 기준 | EC2에서 AI 전용 pgvector 컨테이너를 기동하고 현재 RAG 코드와 일치하는 최초 스키마를 준비한다. |

## 왜 이 작업이 필요한가

GPU 서버의 `indexer.py`가 만든 KURE-v1 임베딩을 EC2에 영속 저장하고, EC2의 챗봇이 같은
데이터를 검색해야 한다. 기존 BE PostgreSQL과 분리된 AI 전용 pgvector 컨테이너가 필요하다.

이번 단계에서는 컨테이너와 최초 스키마만 준비한다. GPU 접속용 SSH 터널과 챗봇 배포는
컨테이너 기동이 확인된 다음 단계에서 진행한다.

## 현재 상태

- `ai/kbo-chatbot/vector_store.py`는 `PGVECTOR_URL`로 pgvector에 연결한다.
- 저장 스키마는 `kbo_stats`와 1,024차원 cosine HNSW 인덱스다.
- `ai/docker-compose.yml`에는 로컬 개발용 pgvector가 있지만 EC2 배포 설정은 없다.
- EC2의 BE PostgreSQL은 이 작업에서 변경하지 않는다.

## 무엇을 할 것인가

### 1. `infra/compose/compose.ai-data.yml`

- AI 전용 pgvector 서비스를 정의한다.
- PostgreSQL 16 호환 pgvector 이미지 버전을 고정한다.
- EC2 loopback에만 포트를 바인딩한다.
- AI 전용 named volume, healthcheck, `restart: unless-stopped`를 설정한다.
- DB명·계정·비밀번호는 외부 환경 파일에서 주입한다.

### 2. `infra/compose/init-ai-pgvector.sql`

- `vector` 확장을 활성화한다.
- 현재 `vector_store.py`와 동일한 `kbo_stats` 테이블을 생성한다.
- `vector_cosine_ops` HNSW 인덱스를 생성한다.
- 빈 named volume의 최초 초기화에서만 자동 실행한다.

### 3. `infra/compose/ai-data.env.example`, `infra/README.md`

- 비밀값이 없는 환경 파일 예시를 제공한다.
- EC2 환경 파일 위치·권한, Compose 검증·기동·상태 확인 명령을 문서화한다.
- 초기화 SQL은 기존 데이터 볼륨에는 다시 실행되지 않는다는 점과 볼륨 삭제 금지를 명시한다.

## 검증

1. 환경값 주입 후 `docker compose config --quiet` 성공을 확인한다.
2. `docker compose up -d` 후 컨테이너가 `healthy`인지 확인한다.
3. `pg_extension`에서 `vector` 확장을 확인한다.
4. `kbo_stats` 컬럼과 HNSW 인덱스가 현재 RAG 코드와 일치하는지 확인한다.
5. 컨테이너를 재생성해도 named volume과 데이터가 유지되는지 확인한다.
6. DB 포트가 `127.0.0.1`에만 바인딩됐는지 확인한다.

로컬에서는 Compose 정적 검증까지만 수행한다. 실제 컨테이너 기동과 DB 검증은 EC2 Docker
환경에서 수행하고, 실행하지 못한 항목은 결과 문서에 남긴다.

## 하지 않을 것

- 기존 BE PostgreSQL과 그 볼륨을 변경하지 않는다.
- GPU→EC2 SSH 터널을 이번 단계에서 구성하지 않는다.
- 챗봇 컨테이너 또는 AI CD를 구성하지 않는다.
- Jenkins Job, 자동 백업, 다중 DB 계정을 추가하지 않는다.
- `vector_store.py`의 스키마나 검색 로직을 변경하지 않는다.
- 실제 비밀번호나 완성된 접속 문자열을 저장소에 넣지 않는다.
- `docker compose down -v` 또는 볼륨 삭제 명령을 실행하지 않는다.

## 열린 질문

- EC2의 loopback `5432`가 이미 사용 중이면 환경 파일에서 다른 host 포트를 선택한다.
- GPU 접속 경로와 자동 갱신은 컨테이너 기동 확인 후 별도 단계에서 다룬다.

