# ADR-0004. kbo-chatbot 벡터 스토어를 LanceDB에서 pgvector로 전환

- **상태** 승인
- **날짜** 2026-09-01
- **관련** `ai/kbo-chatbot/`(RAG 챗봇), [ADR-0002](./0002-kbo-chatbot-local-embedding.md)(임베딩 모델 선택, 이 결정과 무관하게 유지됨)

## 맥락

kbo-chatbot의 벡터 스토어는 원래 Chroma로 시작했다가 Windows 환경의 빌드 의존성 문제로
LanceDB(로컬 파일 `.lancedb/`, 서버 프로세스 불필요)로 교체해 지금까지 써왔다. 이건 정식
ADR을 거친 결정이 아니라 개발 편의상 고른 선택이었다.

배포 아키텍처를 확정하는 과정에서(2026-09-01) 다음 구조가 정해졌다: EC2가 `ai/server` +
kbo-chatbot을 서빙하고, GPU 서버가 KURE-v1로 임베딩만 수행한다(`ai/CLAUDE.md` "진행 상황"
참고). LanceDB는 로컬 디스크 파일이라 이 cross-machine 구조에서 GPU 서버가 만든 인덱스를
EC2가 읽을 방법이 없다 — 파일을 rsync 등으로 동기화하는 파이프라인을 따로 만들어야 하는데,
이건 파일 동기화 지연·정합성 문제를 새로 만드는 것이다.

## 결정

우리는 kbo-chatbot의 벡터 스토어를 LanceDB에서 **pgvector**(PostgreSQL 확장)로 전환하기로
한다. 로컬 개발은 `ai/docker-compose.yml`의 전용 pgvector 컨테이너(포트 5444)를 쓰고,
운영 환경 접속 정보는 `ai/.env`의 `PGVECTOR_URL`로 주입한다.

임베딩 모델(KURE-v1, 로컬 GPU/CPU 서빙)은 이 결정과 무관하게 그대로 유지한다 — 바뀌는 건
"임베딩 벡터를 어디에 저장하고 검색하느냐"뿐이다.

## 근거

- **네트워크로 붙는 DB라야 GPU 서버(쓰기)와 EC2(읽기)가 같은 인덱스를 공유할 수 있다.**
  파일 동기화 파이프라인을 새로 설계할 필요가 없어진다.
- **`retriever.py`의 `where_for_question()`이 만드는 필터 문자열이 이미 진짜 SQL 문법이라
  전환 비용이 낮다** — LanceDB가 SQL-like DSL을 흉내낸 덕분에 `"category NOT LIKE
  'history%'"` 같은 문자열이 pgvector의 `WHERE`절에 그대로 재사용된다.
- **로컬 개발 환경도 격리된다.** `infra/docker-compose.yml`(BE/컨트랙트 공용)을 건드리지
  않고 `ai/docker-compose.yml`을 새로 둬서, AI 파트가 다른 팀원의 인프라 설정에 영향을
  주지 않는다.
- 34,467개 청크 규모에서 HNSW 인덱스(`vector_cosine_ops`)로 근사 최근접 검색 성능은
  충분하다 — LanceDB 대비 체감 속도 저하는 없을 것으로 예상(실측은 운영 데이터 규모에서
  재확인 필요).

## 기각한 대안

| 대안 | 기각 이유 |
|---|---|
| LanceDB 유지 + 파일 동기화(rsync 등)로 GPU→EC2 전달 | 동기화 주기·정합성·부분 실패 처리를 직접 설계해야 한다. pgvector는 이 문제 자체가 없다 |
| Chroma로 복귀 | Windows 빌드 의존성 문제(`chroma-hnswlib`)가 여전히 남아있어 재검토 의미가 없다 |
| Pinecone/Weaviate 등 관리형 벡터 DB | 별도 SaaS 계정·비용이 새로 생긴다. 이미 BE가 Postgres를 쓰고 있어 pgvector로 확장하는 쪽이 인프라 구성 요소를 늘리지 않는다 |

## 결과

- `vector_store.py`/`indexer.py`/`retriever.py` 3개 파일이 psycopg+pgvector 기반으로
  바뀌었다. `lancedb` 의존성 제거, `psycopg[binary]`/`pgvector` 추가.
- **로컬 개발은 `ai/docker-compose.yml`을 이번 결정에서 새로 만들었다** — 실제 운영에서
  이 pgvector 인스턴스가 BE의 기존 Postgres에 확장만 추가하는 형태로 갈지, AI 전용
  인스턴스로 갈지는 아직 인프라팀과 확정 전이다(`ai/README.md` "필요한 정보" 참고). 지금은
  로컬 전용 컨테이너로만 검증했고, 운영 접속 문자열은 `PGVECTOR_URL` 값만 바꾸면 되도록
  설계했다.
- 서버 프로세스가 필요해졌다(LanceDB는 파일이라 불필요했음) — 로컬 개발 시 컨테이너를
  먼저 띄워야 kbo-chatbot이 기동한다는 절차가 하나 늘었다.
