# S15P21A503-544 — RAG 검색이 HNSW 근사 인덱스+WHERE 필터 조합 때문에 실제 근거를 놓치는 문제 수정 (결과)

- **티켓**: [S15P21A503-544](https://ssafy.atlassian.net/browse/S15P21A503-544)
- **브랜치**: `fix/S15P21A503-544-rag-year-fallback`
- **계획 문서**: [plan/ai/S15P21A503-544-rag-hnsw-filter-recall.md](../../plan/ai/S15P21A503-544-rag-hnsw-filter-recall.md)
- **결과**: `ai/kbo-chatbot/vector_store.py`가 HNSW(근사) 인덱스로 검색하던 것을,
  인덱스 스캔을 꺼서 항상 순차 스캔(정확 계산)으로 검색하도록 바꿨다. HNSW
  인덱스 자체도 더 이상 안 쓰므로 제거했다.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-chatbot/vector_store.py
  └─ 모듈 초기화        SET enable_indexscan = off / SET enable_bitmapscan = off 추가
  └─ _ensure_table()    CREATE INDEX ... USING hnsw 제거, DROP INDEX IF EXISTS로 교체
```

## 왜 이렇게 했는가 — 진단 경위

**최초 진단은 틀렸었다.** EC2 실측 재현(`"올러 승리 몇 개야?"` → `"확인
어렵다"` 오답)을 보고 처음엔 `retriever.py`의 `year=2026` 하드 필터가 올러의
(없다고 추정한) 2026년 기록을 배제하는 문제로 진단하고, 연도 필터 제거 +
최신 연도 dedupe 로직을 구현했었다(계획서 초안 참고). 그런데 EC2 pgvector를
직접 조회해보니 `pitcher-2026-HT-55633`("올러 ... 11승 9패")이 **이미 존재**했다
— 데이터도 있고 `year=2026` 필터도 통과하는 행이었다. 그 코드는 되돌렸다.

**진짜 원인을 실측으로 확정했다.** `chatbot` 컨테이너에서 직접 같은 질문을
임베딩해 `vector_store.search(vec, k=15, where="category NOT LIKE 'history%'
AND year = 2026")`를 호출하니 **7개만** 반환됐고 `pitcher-2026-HT-55633`은
없었다. 그런데 순수 SQL로 같은 WHERE 조건을 만족하는 행은 **21,455개**나
있었다. HNSW 인덱스를 우회해서(`SET enable_indexscan = off; SET
enable_bitmapscan = off;`) 같은 검색을 다시 하니 `pitcher-2026-HT-55633`이
**1위(거리 0.40)**로, 요청한 15개가 **전부** 정상 반환됐다.

pgvector의 HNSW는 근사(ANN) 인덱스라, WHERE 필터와 결합하면 "필터를 만족하는
행 중 진짜 가장 가까운 것"을 못 찾고 "근사 탐색 과정에서 우연히 필터를 통과한
소수"만 반환하는 경우가 있다 — 잘 알려진 pgvector/HNSW 한계다. 이 테이블은
36,921행(실측)으로 작아 근사 인덱스가 애초에 불필요하다고 판단해, 정확
검색(순차 스캔)으로 전환했다.

## 검증 결과

- **실측(문제 재현)**: EC2 `chatbot` 컨테이너에서 HNSW 사용 시 7개만 반환,
  `enable_indexscan`/`enable_bitmapscan`을 꺼서 순차 스캔을 강제하면
  `pitcher-2026-HT-55633`이 1위로 15개 전부 정상 반환됨을 확인(위 "진단 경위"
  절 그대로).
- **아직 못 한 검증**: 이 코드 변경 자체(`vector_store.py`)를 반영한 이미지를
  아직 배포하지 않았다 — 로컬에 pgvector·임베딩 모델을 세팅한 실제 데이터가
  없어서(계획서와 동일한 제약), 코드 수정 후 재검증은 **EC2 배포 후 진행해야
  한다.**
  - 확인할 것 1: `POST /qna`에 `"올러 승리 몇 개야?"` → 2026시즌 정답(11승)으로
    답변되는지.
  - 확인할 것 2: 기존에 정상 동작하던 질문들(예: "두산 최근 상대전적", "김도영
    홈런 몇개야")이 인덱스 제거 후에도 여전히 정확·빠르게 응답되는지(회귀 확인).
  - 확인할 것 3: 재배포 시 `_ensure_table()`의 `DROP INDEX IF EXISTS`가 정상
    실행돼 기존 HNSW 인덱스가 실제로 제거되는지.

## 아직 안 끝난 것 / 남은 위험

- **위 세 가지 EC2 재검증이 전부 아직 안 됐다** — 배포 후 반드시 확인 필요.
- 테이블이 앞으로 크게 늘어나면(예: 수백만 행) 순차 스캔이 느려질 수 있다 —
  지금 규모(3.7만 행)에서는 문제없다고 판단했지만, 데이터가 크게 늘어나는
  시점이 오면 근사 인덱스 재도입을 다시 검토해야 한다(이번 범위 밖).
- 레이예스 OPS 사례(근거 없는 지표를 지어내는 문제, `qna_service.py`의 "충분한
  근거" 판단 로직)는 여전히 범위 밖 — 사용자 확인 완료, 별도 처리 필요.
- `kbo-chatbot`에 테스트 프레임워크가 없다는 근본적인 갭은 여전히 남아있다.
