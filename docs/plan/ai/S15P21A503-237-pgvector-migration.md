# S15P21A503-237 — kbo-chatbot 벡터 스토어를 LanceDB에서 pgvector로 전환

- **티켓**: [S15P21A503-237](https://ssafy.atlassian.net/browse/S15P21A503-237)
- **브랜치**: `feature/S15P21A503-237-pgvector-migration`
- **담당**: 박진우 (AI 파트)
- **완료 기준**: `kbo-chatbot`의 색인(`indexer.py`)·검색(`retriever.py`)이 LanceDB 대신 pgvector(Postgres 확장)를 통해 동작하고, 로컬 개발 환경(`ai/docker-compose.yml`)에서 색인·검색이 실제로 동작한다.

## 왜 이 작업이 필요한가

목표 배포 구조는 GPU 서버가 임베딩하고 EC2가 챗봇을 서빙하는 cross-machine 구성이다(`ai/CLAUDE.md` "진행 상황" 참고). LanceDB는 로컬 디스크 파일이라 GPU 서버가 만든 인덱스를 EC2가 읽을 방법이 없다 — 파일을 rsync 등으로 동기화하는 파이프라인을 새로 만들어야 하는데, 이건 지연·정합성 문제를 새로 만드는 것이다. 네트워크로 붙는 pgvector로 바꾸면 이 문제 자체가 없어진다. 자세한 배경·대안 비교는 [`ai/decisions/0004-pgvector-migration.md`](../../../ai/decisions/0004-pgvector-migration.md)(ADR) 참고.

## 현재 상태

- `vector_store.py`가 `lancedb.connect()`로 로컬 `.lancedb/` 파일을 여는 구조.
- `indexer.py`/`retriever.py`가 LanceDB의 `table.merge_insert()`/`table.search()` API에 직접 의존.
- 로컬 개발용 인프라(`ai/docker-compose.yml`, BE가 쓰는 `infra/docker-compose.yml`과 별개)가 없음.

## 무엇을 할 것인가

### 1. `ai/docker-compose.yml` (신규)

`pgvector/pgvector:pg16` 이미지로 로컬 전용 컨테이너(포트 5444)를 띄운다. `infra/docker-compose.yml`(BE/컨트랙트 공용)과 분리 — AI 파트는 독립 FastAPI 서버라 인프라도 분리한다는 기존 원칙(`ai/CLAUDE.md`)을 따른다.

### 2. `ai/kbo-chatbot/vector_store.py` — psycopg 기반으로 재작성

- `psycopg` 연결 + `CREATE EXTENSION IF NOT EXISTS vector` + `register_vector()`로 벡터 타입 어댑터 등록.
- 테이블/HNSW 인덱스(`vector_cosine_ops` — `embeddings.py`가 정규화된 벡터를 쓰므로 코사인 거리가 맞는 연산자)를 최초 연결 시 자동 생성.
- `count_rows()`/`existing_docs()`(색인 diff용)/`upsert()`(`ON CONFLICT ... DO UPDATE`)/`search()` 함수로 LanceDB 시절 API를 대체.

### 3. `ai/kbo-chatbot/indexer.py`, `retriever.py` — 호출부 교체

LanceDB 전용 API(`table.merge_insert()`, `table.search().where().to_list()`)를 `vector_store`의 새 함수 호출로 바꾼다. "테이블 없으면 생성" 분기는 없앤다 — `vector_store.py`가 연결 시점에 `CREATE TABLE IF NOT EXISTS`로 알아서 처리하므로 `indexer.py` 쪽에서 신규/기존을 나눠 처리할 필요가 없어진다.

### 4. `ai/kbo-chatbot/config.py`, `requirements.txt`, `.gitignore`

- `PGVECTOR_URL`(기본값: 로컬 컨테이너 접속 문자열) 설정 추가, `VECTOR_DB_DIR` 제거.
- `lancedb` 의존성 제거, `psycopg[binary]`/`pgvector` 추가.
- `.lancedb/` 관련 `.gitignore` 항목 정리.

## 검증

1. `ai/docker-compose.yml`로 로컬 pgvector 컨테이너를 띄우고 `indexer.py` 실행 → 청크가 실제로 테이블에 upsert되는지 확인.
2. `retriever.py`로 실제 질문을 검색해 LanceDB 시절과 동일한 형태(`text`/`distance`/`metadata`)의 결과가 나오는지 확인.
3. 색인을 두 번 실행해 diff(변경분만 재임베딩) 로직이 정상 동작하는지 확인.
4. `kbo-chatbot/server.py`를 띄우고 `/api/retrieve`를 통해 end-to-end로 확인.

## 하지 않을 것

- 운영 환경에서 pgvector를 어디에(EC2/GPU/BE 기존 Postgres 확장 등) 둘지는 이 티켓 범위 밖이다 — 로컬 개발 환경 전환까지만. ADR-0004에 "아직 인프라팀과 미확정"으로 명시.
- 임베딩 모델(KURE-v1) 자체는 건드리지 않는다 — 저장소만 바뀐다.
