# [S15P21A503-403] /qna 세션 맥락의 무관한 후속 질문 오염 수정 — 결과 문서

- **티켓**: [S15P21A503-403](https://ssafy.atlassian.net/browse/S15P21A503-403) — `[AI] /qna 세션 맥락이 무관한 후속 질문의 RAG 검색을 오염시키는 문제 수정`
- **브랜치**: `fix/S15P21A503-403-qna-session-context-pollution`
- **계획 문서**: [plan/ai/S15P21A503-403-qna-session-context-pollution.md](../../plan/ai/S15P21A503-403-qna-session-context-pollution.md)
- **결과**: `qna_service.py`의 `_retrieval_query()`를 지우고 `_context_query()` + `_retrieve_with_context()`로 교체 — 이번 질문 단독 검색과 맥락 포함 검색을 둘 다 해서 거리 기준으로 병합한다. 코드 변경 1개 파일, 테스트 변경 1개 파일(기존 1개 수정, 신규 2개 추가).

## §0 개념 정리

- **RAG(Retrieval-Augmented Generation)**: 질문과 관련된 데이터 조각(청크)을 벡터 검색으로 먼저 찾고, 그걸 근거로 LLM이 답을 생성하는 방식. 이 프로젝트에서는 `kbo-chatbot`이 검색(`/api/retrieve`)을, `ai/server`가 그 결과로 답변 생성을 담당한다.
- **`session_id`별 맥락 기억**: `/qna`는 같은 대화창(`session_id`)에서 최근 6턴을 서버 메모리에 보관해 후속 질문에 이어 답할 수 있게 한다(`session_store.py`). 이번 문제는 그 맥락을 **검색 쿼리에 반영하는 방식**에서 생겼다.

## 구조 — 무엇이 어디에 생겼는지

```
ai/server/src/kbo_ai_server/services/qna_service.py
  ├─ _retrieval_query()          ... 삭제
  ├─ _context_query()            ... 신규 — 직전 질문(들) + 이번 질문을 이어붙인 문자열만 만듦
  └─ _retrieve_with_context()    ... 신규 — 단독 검색 + 맥락 포함 검색을 합쳐 거리순 상위 k개 반환

ai/server/tests/test_qna_service.py
  ├─ test_answer_question_folds_prior_question_into_retrieval_query
  │     → test_answer_question_searches_standalone_and_context_queries_on_followup 로 수정
  ├─ test_answer_question_ignores_context_when_standalone_query_is_closer   ... 신규
  └─ test_answer_question_uses_context_when_question_omits_subject         ... 신규
```

## 왜 이렇게 했는가

기존 코드는 히스토리가 있으면 **무조건** 직전 질문을 검색 쿼리에 붙였다. 이건 "그 선수 소속팀이
어디야?" 같은 지시어 위주 후속 질문엔 맞지만, 세션 안에서 완전히 다른 주제(다른 선수)를 물으면
그 무관한 이전 질문이 검색을 오염시켰다 — 운영 배포(S15P21A503-297) 검증 중 실제로 재현됨
(같은 `session_id`로 "김도영" 질문 뒤 "구자욱 홈런 몇개야?"를 물으니 검색 품질이 떨어짐).

"지시어가 있을 때만 맥락을 섞는다"는 방법도 검토했지만 기각했다 — 한국어 후속 질문은 지시어
없이 **주어를 생략**하는 경우가 더 흔하다(예: "김도영 홈런 몇개야?" → "**안타는?**"). 키워드
목록으로는 이 생략형을 감지할 수 없다.

그래서 **어느 쪽이 후속 질문인지 미리 판별하지 않고, 검색을 두 번 해서 결과 자체가 판가름하게**
했다 — 자세한 원리는 계획 문서의 표 참고.

## 코드

### `_context_query` / `_retrieve_with_context`

```python
def _context_query(question: str, history: list[tuple[str, str]]) -> str:
    """직전 질문(들)까지 포함한 검색 쿼리."""
    prior_questions = " ".join(prev_question for prev_question, _ in history[-2:])
    return f"{prior_questions} {question}"


def _retrieve_with_context(
    question: str, history: list[tuple[str, str]], k: int
) -> list[RagChunk]:
    seen: dict[str, RagChunk] = {chunk.text: chunk for chunk in retrieve_chunks(question, k=k)}
    if history:
        for chunk in retrieve_chunks(_context_query(question, history), k=k):
            seen.setdefault(chunk.text, chunk)
    return sorted(seen.values(), key=lambda c: c.distance)[:k]
```

`RagChunk`에 고유 id가 없어서(`text`, `distance`, `metadata`만 있음) 중복 제거는 `text`를
키로 한다 — 같은 청크 텍스트가 두 검색 모두에서 나오면 먼저 본 것(단독 검색 결과)을 유지한다.

`answer_question()`의 RAG 호출부와, 웹 검색 폴백 쿼리(`_web_search_evidence` 인자)도
`_context_query`를 재사용하도록 같이 바꿨다 — 웹 검색도 같은 이유(생략형 후속 질문)로
맥락이 필요했기 때문이다.

## 검증 결과

1. 계획서의 3개 검증 항목을 테스트로 작성:
   - 히스토리 없을 때 검색 1번만 호출 — 기존 테스트(`test_answer_question_uses_rag_evidence_when_available` 등)가 `retrieve_chunks` 호출 횟수를 간접 검증.
   - 무관한 새 주제 질문 → 단독 검색 결과가 살아남음: `test_answer_question_ignores_context_when_standalone_query_is_closer`.
   - 주어 생략 후속 질문 → 맥락 포함 검색 결과가 채택됨: `test_answer_question_uses_context_when_question_omits_subject`.
   - 위 두 테스트는 처음에 `_TOP_K=3`(실제 운영값) 그대로 뒀다가, 후보가 2개뿐이라 정렬만 되고 잘리지 않아 검증이 무의미해지는 걸 실행 중 발견 → `monkeypatch`로 `_TOP_K=1`로 좁혀서 "순위가 진짜 반영되는지" 검증하도록 수정.
2. `uv run pytest tests/test_qna_service.py tests/test_qna_router.py -q` → **15 passed**.
3. `uv run pytest -q`(전체) → **41 passed, 1 failed**. 실패한 1건(`test_summary_router.py::test_summary_endpoint_returns_expected_schema`)은 이번 변경과 무관한 기존 결함(실제 GMS API를 모킹 없이 호출해서 비결정적으로 실패하는 플레이키 테스트, 별도로 이미 파악돼 있던 것) — 회귀 아님.
4. `pnpm lint`/`pnpm typecheck`는 이 저장소 루트 스크립트(TS 대상)라 Python인 이번 변경 대상이 아니다.

## 아직 안 끝난 것 / 남은 위험

- **실제 EC2 배포 환경에서의 재검증은 못 했다** — 이 코드가 EC2에 다시 배포된 뒤, 문제를 처음 발견했던 시나리오(무관한 두 질문 연속 호출)로 실측 재현은 후속 작업으로 남는다.
- **`rag_client.py`의 오래된 "LanceDB" docstring**을 발견했지만 이번 티켓과 무관해 손대지 않았다 — 별도로 고쳐야 함.
- **`test_qna_service.py`의 기존 테스트들이 `session_id="test-session"`을 공유**하고 있어(모듈 전역 `_sessions` 딕셔너리, 테스트 간 리셋 안 됨) 실행 순서에 따라 세션 상태가 누적될 수 있는 잠재적 결함을 발견했다 — 지금은 mock이 질문 내용과 무관하게 고정 응답을 줘서 드러나지 않지만, 이번 티켓 범위 밖이라 손대지 않고 보고만 한다.
