# kbo-chatbot (프로토타입)

`ai/dataset`의 KBO 선수 기록(타자/투수/수비/주루)을 근거로 질문에 답하는 RAG 챗봇 프로토타입.

## 파이프라인

```
크롤링 (ai/kbo-scraper, 나중에 자동화)
  -> 병합 (ai/dataset/merge_hitter.py, merge_pitcher.py)
  -> 색인 (indexer.py) - 변경/신규 청크만 로컬 임베딩해서 pgvector에 upsert
  -> 서빙 (chat.py 또는 server.py) - 질문 -> 검색 -> GMS로 답변 생성
```

RAG는 모델을 재학습시키는 게 아니라, 매번 최신 데이터로 **검색 대상(벡터 인덱스)만 갱신**하는 구조.

## 설치

```bash
pip install -r requirements.txt
```

환경변수는 `ai/.env` 하나를 공유한다 (kbo-scraper, ai/server와 동일한 GMS 키, 답변 생성
LLM 호출에만 씀). 이미 채워져 있음 — 필요하면 `ai/.env.example` 참고.

임베딩은 로컬 모델(KURE-v1)이라 최초 실행 시 HuggingFace에서 모델 가중치(~2.3GB)를
자동 다운로드함. GPU 있으면 자동으로 씀 (CUDA 빌드 torch 필요, 아래 참고).

```bash
pip install torch --index-url https://download.pytorch.org/whl/cu124  # GPU 가속용
```

벡터 스토어(pgvector)는 로컬 컨테이너로 띄운다 (저장소 루트의 `infra/docker-compose.yml`과
별개, AI 파트 전용). 최초 1회:

```bash
docker compose -f ../docker-compose.yml up -d
```

`ai/.env`에 `PGVECTOR_URL`을 채우지 않으면 이 컨테이너(`postgresql://ai:ai@localhost:5444/kbo_chatbot`)에
자동으로 붙는다. 테이블·인덱스는 `vector_store.py`가 기동 시 알아서 만든다(`CREATE TABLE IF NOT EXISTS`).

## 실행 순서

```bash
python indexer.py   # 색인 (최초 1회 + 데이터 갱신될 때마다)
python chat.py       # 터미널에서 질문-답변 테스트
python server.py     # 웹 UI (http://localhost:8010)
```

## 구성

- `team_mapping.py` — 원본 스크래핑 파일의 깨진 팀명 키 복구용 매핑
- `data_loader.py` — `ai/dataset`의 4개 JSON 로드
- `chunking.py` — 레코드 1개(선수 1명 x 1시즌 x 카테고리) -> 문장 청크 1개 변환
- `embeddings.py` — 로컬 임베딩 (KURE-v1, `sentence-transformers`). ADR-0002 참고
- `vector_store.py` — pgvector 접속·스키마·검색 (`../docker-compose.yml`의 로컬 컨테이너 또는
  `PGVECTOR_URL`이 가리키는 인스턴스, 서버 프로세스 필요 — LanceDB 시절과 달리 파일이 아님)
- `indexer.py` — 청크 생성 -> 변경분만 재임베딩 -> upsert
- `retriever.py` — 질문 임베딩 -> 유사 청크 top-k 검색
- `guardrails.py` — 승패 예측/추천 표현 차단 (ai/server 가드레일과 동일 로직)
- `answer.py` — 검색된 청크를 근거로 GMS 답변 생성 (환각 방지 시스템 프롬프트)
- `chat.py` — 터미널 REPL
- `server.py` + `static/index.html` — 웹 UI로 확인용 (FastAPI)

## 알려진 제약

- 벡터 DB는 Chroma → LanceDB → **pgvector** 순으로 두 번 교체됐다. Chroma는 이 환경(Windows)에
  Visual C++ Build Tools가 없어 `chroma-hnswlib` 빌드가 실패해 포기했고, LanceDB(로컬 파일
  기반)는 GPU 서버가 임베딩하고 EC2가 서빙하는 배포 구조에서 파일을 공유할 방법이 없어
  네트워크로 붙는 pgvector로 다시 교체했다.
- `runner` 청크의 `OOB` 필드는 정확한 한글 명칭을 확인하지 못해 원문 약어 그대로 표기함
- defense/runner는 2026 시즌 데이터만 있음 (2000-2025 과거분은 HF 데이터셋에 없음)
- 임베딩 모델을 GMS API -> 로컬 KURE-v1로 바꿈 (ADR-0002). 벡터 차원이 달라져서 전량
  재색인이 필요했음
