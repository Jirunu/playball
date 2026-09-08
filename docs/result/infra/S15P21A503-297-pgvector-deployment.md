# S15P21A503-297 — 운영 pgvector 배포 구성 (결과)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-297](https://ssafy.atlassian.net/browse/S15P21A503-297) |
| 브랜치 | `chore/S15P21A503-297-pgvector-deployment` |
| 계획서 | [S15P21A503-297-pgvector-deployment.md](../../plan/infra/S15P21A503-297-pgvector-deployment.md) |
| 결과 | EC2에서 기동할 AI 전용 pgvector Compose와 최초 RAG 스키마를 추가했다. |

## 0. 개념 정리

- **pgvector**: PostgreSQL에 벡터 타입과 유사도 검색 연산자를 추가하는 확장이다.
- **host port**: EC2 운영체제에서 접근하는 포트다. 이번 구성은 loopback에만 바인딩한다.
- **container port**: pgvector 컨테이너 내부 포트이며 항상 `5432`다.
- **named volume**: 컨테이너를 재생성해도 PostgreSQL 데이터를 유지하는 Docker 볼륨이다.
- **초기화 SQL**: PostgreSQL 데이터 디렉터리가 비어 있는 첫 기동에만 실행되는 SQL이다.

## 구조

```text
infra/
├── compose/
│   ├── compose.ai-data.yml       AI 전용 pgvector 컨테이너
│   ├── init-ai-pgvector.sql      vector 확장·테이블·인덱스 최초 생성
│   └── ai-data.env.example       비밀값 없는 환경변수 예시
└── README.md                     EC2 최초 기동·확인 절차
```

```text
EC2 127.0.0.1:<AI_PGVECTOR_HOST_PORT>
                    │
                    ▼
pred-block-ai-data / pgvector:5432
                    │
                    ▼
pred-block-ai-data_ai-pgvector-data
```

기존 `pred-block-dev`·`pred-block-prod`의 BE PostgreSQL과 볼륨은 변경하지 않는다.

## 파일별 변경

### `infra/compose/compose.ai-data.yml`

- `pgvector/pgvector:0.8.6-pg16-bookworm`으로 PostgreSQL 16과 pgvector 버전을 고정했다.
- DB명·계정·비밀번호는 `AI_POSTGRES_*` 환경변수로만 받는다.
- host 포트는 `127.0.0.1`에만 바인딩해 공인 인터페이스에 직접 노출하지 않는다.
- `ai-pgvector-data` named volume으로 데이터를 보존한다.
- `pg_isready` healthcheck와 `restart: unless-stopped`를 적용했다.
- 초기화 SQL은 읽기 전용으로 `/docker-entrypoint-initdb.d/`에 마운트한다.

### `infra/compose/init-ai-pgvector.sql`

현재 `ai/kbo-chatbot/vector_store.py`와 동일하게 다음을 생성한다.

- `vector` 확장
- `id TEXT PRIMARY KEY`
- `text TEXT NOT NULL`
- `embedding vector(1024) NOT NULL`
- `category`, `year`, `team`, `"teamCode"`, `player` 메타데이터 컬럼
- `vector_cosine_ops` 기반 `kbo_stats_embedding_hnsw` HNSW 인덱스

모든 생성문에 `IF NOT EXISTS`를 사용했지만 Docker 초기화 디렉터리의 SQL 자체는 빈 데이터
볼륨의 최초 기동에만 자동 실행된다.

### `infra/compose/ai-data.env.example`

환경변수 이름과 기본 DB·계정·host 포트 예시만 제공한다. 비밀번호는 반드시 EC2의
`/etc/pred-block/ai-data.env`에서 교체해야 한다.

### `infra/README.md`

- Docker socket 그룹 기준 환경 파일 생성과 `0640` 권한 설정
- Compose 정적 검증·기동·상태 확인
- `vector` 확장과 `kbo_stats` 확인
- host 포트 충돌 시 변경 방법
- named volume 삭제 금지 사항을 추가했다.

## 검증 결과

| 검증 | 결과 |
|---|---|
| 계획서 범위를 컨테이너·최초 스키마로 축소 | 완료 |
| `vector_store.py`와 SQL 컬럼·차원·인덱스 대조 | 일치 |
| host 포트의 `127.0.0.1` 바인딩 확인 | 설정 파일에서 확인 |
| 실제 비밀번호·완성된 접속 문자열 diff 포함 여부 | 없음 |
| `git diff --check` | 통과 |
| `docker compose config --quiet` | 미실행 — 현재 Windows 환경에 Docker CLI 없음 |
| 실제 컨테이너 기동·healthcheck | 미실행 — EC2 Docker 환경 필요 |
| 확장·테이블·인덱스 DB 조회 | 미실행 — EC2 최초 기동 후 수행 |

`pnpm lint`와 `pnpm typecheck`는 아직 실행하지 않았다. 저장소 규칙에 따라 MR 작성 직전에
각각 한 번만 실행하며, 이번 변경의 직접 검증은 Compose와 PostgreSQL 기동 확인이다.

## 아직 안 끝난 것 / 남은 위험

- 실제 EC2의 `127.0.0.1:5432`가 비어 있는지 확인하지 못했다. 충돌하면 환경 파일의
  `AI_PGVECTOR_HOST_PORT`를 변경해야 한다.
- 실제 환경 파일을 만들고 강한 비밀번호로 교체해야 한다.
- EC2에서 Compose 기동 후 `healthy`, `vector` 확장, `kbo_stats`와 HNSW 인덱스를 확인해야 한다.
- GPU 서버에서 EC2 pgvector로 연결하는 SSH 터널과 `PGVECTOR_URL` 설정은 이번 범위 밖이다.
- 백업 정책과 챗봇 컨테이너 연결은 후속 단계다.
- 초기화 SQL을 변경해도 기존 named volume에는 자동 재적용되지 않는다. 기존 DB 변경이 필요하면
  명시적인 migration 절차가 필요하다.
