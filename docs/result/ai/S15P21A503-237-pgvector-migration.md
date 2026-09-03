# [S15P21A503-237] kbo-chatbot 벡터 스토어를 LanceDB에서 pgvector로 전환 — 결과 문서

- **티켓**: [S15P21A503-237](https://ssafy.atlassian.net/browse/S15P21A503-237)
- **브랜치**: `feature/S15P21A503-237-pgvector-migration`
- **계획 문서**: [plan/ai/S15P21A503-237-pgvector-migration.md](../../plan/ai/S15P21A503-237-pgvector-migration.md)
- **결과**: `kbo-chatbot`의 색인·검색이 LanceDB(로컬 파일)에서 pgvector(네트워크로 붙는 Postgres 확장)로 전환됨. 로컬 개발용 pgvector 컨테이너(`ai/docker-compose.yml`) 신규.

> ⚠️ 이 브랜치는 실제로는 훨씬 전에 작업이 끝났는데(개발 당시 로컬 pgvector 컨테이너로 색인·검색까지 실측 검증했음), 계획서·결과 문서를 그때 안 남겨서 이번에 develop 최신 커밋들과 병합하는 김에 소급 작성한다. 아래 "검증 결과"의 1~3번은 개발 당시 확인한 내용이고, 4번이 이번에 새로 한 것이다.

## 구조

```
ai/
  ├─ docker-compose.yml                    ... 신규 - 로컬 pgvector 컨테이너(포트 5444)
  ├─ decisions/0004-pgvector-migration.md  ... 신규 - 이 전환 결정의 ADR
  └─ kbo-chatbot/
      ├─ config.py                         ... PGVECTOR_URL 추가, VECTOR_DB_DIR 제거
      ├─ vector_store.py                   ... psycopg 기반으로 전면 재작성
      ├─ indexer.py                        ... vector_store 새 함수로 호출부 교체
      ├─ retriever.py                      ... 〃
      ├─ requirements.txt                  ... lancedb 제거, psycopg[binary]/pgvector 추가
      └─ .gitignore                        ... .lancedb/ 관련 정리
```

## 코드

### `vector_store.py`

LanceDB의 "테이블 객체를 열고 그 위에서 조작"하는 방식에서, psycopg로 Postgres에 직접 연결해 SQL을 실행하는 방식으로 바뀌었다.

- 모듈 로드 시 `CREATE EXTENSION IF NOT EXISTS vector` → `register_vector(conn)` → `CREATE TABLE IF NOT EXISTS` → HNSW 인덱스 생성까지 자동으로 끝낸다. `indexer.py`가 "테이블이 있는지 없는지"를 신경 쓸 필요가 없어졌다.
- HNSW 인덱스는 `vector_cosine_ops`(코사인 거리) — `embeddings.py`가 `normalize_embeddings=True`로 정규화된 벡터를 만들기 때문에 이 연산자가 맞다.
- `upsert()`는 `INSERT ... ON CONFLICT (id) DO UPDATE`로 LanceDB의 `merge_insert()`를 대체.

### `indexer.py` / `retriever.py`

LanceDB 전용 메서드 체인(`table.merge_insert(...).when_matched_update_all()...`, `table.search(...).where(...).to_list()`)을 `vector_store.upsert()`/`vector_store.search()` 함수 호출로 교체했다. 반환 필드명이 LanceDB는 `_distance`였는데 pgvector 쪽은 `distance`로 바뀌어서 `retriever.py`의 결과 조립부도 같이 바뀌었다.

### `config.py` / `requirements.txt`

`PGVECTOR_URL` 환경변수 추가(기본값이 로컬 컨테이너를 가리켜서, 값을 안 채워도 바로 붙는다). `lancedb` 의존성을 빼고 `psycopg[binary]`/`pgvector`를 추가.

## 검증 결과

1. (개발 당시) 로컬 pgvector 컨테이너를 띄우고 `indexer.py` 실행 → 청크가 실제로 upsert됨을 확인.
2. (개발 당시) `retriever.py`로 실제 질문 검색 → `text`/`distance`/`metadata` 형태로 결과가 정상적으로 나옴을 확인. 개발 중 겪은 버그 두 가지(모두 이 브랜치에 이미 반영됨):
   - `register_vector()`를 `CREATE EXTENSION` 전에 호출해서 나던 `vector type not found` 에러 → 순서를 바꿔서 해결.
   - `search()`의 `where` 절에 리터럴 `%`가 들어간 조건(`"category NOT LIKE 'history%'"`)이 psycopg의 플레이스홀더 파싱과 충돌 → `%%`로 이스케이프해서 해결.
3. (개발 당시) 색인을 두 번 실행해서 변경분만 재임베딩되는지(diff 로직) 확인.
4. **(이번 세션) develop 최신 커밋들과 머지 후 재확인** — `git merge origin/develop`이 conflict 없이 끝남(pgvector 관련 파일과 최근 `/pregame`·Chrome sandbox 작업이 겹치는 파일이 없어서). `python -m py_compile`로 `vector_store.py`/`indexer.py`/`retriever.py`/`config.py` 문법 확인. **이번 라운드엔 로컬 Docker Desktop이 꺼져 있어서 실제 컨테이너를 다시 띄워보는 라이브 재검증은 못 했다** — 코드 자체는 머지 전과 동일하고 문법도 정상이라 회귀 위험은 낮다고 판단했지만, 머지 전에 한 번 더 로컬에서 띄워 확인하는 걸 권장한다.

## 아직 안 끝난 것 / 남은 위험

- **운영 환경 pgvector 위치 미정** — ADR-0004에 명시된 대로, BE 기존 Postgres에 확장만 추가할지 AI 전용 인스턴스로 갈지 인프라팀과 아직 확정 전이다. GPU 서버에 임베딩 데몬을 이미 돌리고 있다면, 지금 그 데몬이 이 pgvector가 아니라 여전히 LanceDB(로컬 파일)에 쓰고 있을 가능성이 있다 — 이 MR이 머지되고 GPU 서버 쪽 코드도 최신화된 뒤에, `PGVECTOR_URL`이 실제로 GPU와 EC2 양쪽이 붙을 수 있는 주소를 가리키는지 별도 확인이 필요하다.
- **Docker Desktop 재기동 후 라이브 재검증 권장** — 위 검증 4번 참고.
