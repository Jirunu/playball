# S15P21A503-403 — /qna 세션 맥락의 무관한 후속 질문 오염 수정

- **티켓**: [S15P21A503-403](https://ssafy.atlassian.net/browse/S15P21A503-403)
- **브랜치**: `fix/S15P21A503-403-qna-session-context-pollution`
- **담당**: 박진우 (AI 파트)
- **상위 에픽**: 없음 (기존 `/qna` 기능의 버그 수정, 특정 유스케이스 슬라이스에 종속되지 않음)
- **완료 기준**: 같은 `session_id`로 서로 무관한 주제(예: A선수 질문 → B선수 질문)를 연속으로 물어도 RAG 검색이 오염되지 않고, 주어가 생략된 진짜 후속 질문("안타는?" 등 지시어도 없이 주어를 생략하는 흔한 패턴 포함)은 기존대로 직전 맥락을 반영한다. 기존 `/qna` 테스트가 통과한다.

## 왜 이 작업이 필요한가

운영 배포(S15P21A503-297) 검증 중 실제로 재현됨: 같은 `session_id`로 "구자욱 홈런 몇 개야?"를 물었을 때, 그 세션에 앞서 성공한 무관한 질문("김도영 최근 성적 어때?")이 있으면 그 질문 텍스트가 검색 쿼리에 섞여 구자욱 검색 품질이 떨어졌다.

`qna_service.py`의 `_retrieval_query()`는 `session_id`에 히스토리가 있으면 **무조건** 직전 1~2개 질문을 검색 쿼리에 붙인다. 이 기능은 "그 선수 소속팀이 어디야?" 같은 후속 질문의 지시 대상을 보정하기 위해 만들어졌는데(코드 주석에 명시), 완전히 새로운 주제의 질문에도 똑같이 적용돼서 의도치 않게 검색을 오염시킨다.

한 세션 안에서 사용자가 서로 다른 선수·팀을 연달아 물어보는 건 자연스러운 사용 패턴이다(예: 두 팀 경기라 A팀 선수 물어본 뒤 B팀 선수도 물어봄) — 이 케이스에서 검색 품질이 떨어지면 안 된다.

**"지시어가 있을 때만 맥락을 섞는다"는 접근은 기각한다.** 한국어 후속 질문은 지시어("그 선수" 등)
없이 **주어 자체를 생략**하는 경우가 훨씬 흔하다 — 예: "김도영 홈런 몇개야?" → "**안타는?**"
(주어 생략, 지시어도 없음) → "구자욱은 홈런 몇개야?"(새 주제). 키워드 목록으로는 "안타는?"
같은 생략형을 감지할 수 없어서 이 방식으로는 완료 기준을 못 채운다.

## 현재 상태

`ai/server/src/kbo_ai_server/services/qna_service.py`:

```python
def _retrieval_query(question: str, history: list[tuple[str, str]]) -> str:
    if not history:
        return question
    prior_questions = " ".join(prev_question for prev_question, _ in history[-2:])
    return f"{prior_questions} {question}"
```

`history`가 있기만 하면 무조건 직전 질문을 붙인다 — 이번 질문이 지시어를 쓰는 후속 질문인지, 완전히 새 주제인지 구분하지 않는다.

## 무엇을 할 것인가

### 방법 — "이번 질문 단독 검색 + 맥락 포함 검색"을 둘 다 하고 합친다

지시어·생략 여부를 판별하려 하지 않는다. 대신 **매번 검색을 두 번 해서, 결과를 합친 뒤
거리(유사도)로 다시 정렬**한다 — 어느 쪽 질문 형태가 더 정확한 근거를 찾아내는지는 검색
자체가 판가름하게 둔다.

| 케이스 | 이번 질문만 검색 | 맥락 포함 검색 | 병합 결과 |
|---|---|---|---|
| "김도영 홈런 몇개야?" (히스토리 없음) | 정확 | (해당 없음) | 정확 |
| "안타는?" (주어 생략) | 막연함 → 거리 나쁨 | "김도영 홈런...안타는?" → 김도영 정확히 찾음 | 맥락 포함 쪽이 거리로 이겨서 정확 |
| "구자욱은 홈런 몇개야?" (새 주제) | 정확 → 거리 좋음(실측 0.21) | 이전 질문들이 섞여 거리가 더 나쁠 수 있음 | **단독 검색 쪽이 거리로 이겨서 오염 안 됨** |

### `ai/server/src/kbo_ai_server/services/qna_service.py`

`_retrieval_query()`를 지우고, 아래 두 함수로 교체한다.

```python
def _context_query(question: str, history: list[tuple[str, str]]) -> str:
    """직전 질문(들)까지 포함한 검색 쿼리."""
    prior_questions = " ".join(prev_question for prev_question, _ in history[-2:])
    return f"{prior_questions} {question}"


def _retrieve_with_context(
    question: str, history: list[tuple[str, str]], k: int
) -> list[RagChunk]:
    """이번 질문 단독 검색과 맥락 포함 검색을 합쳐 거리 기준 상위 k개를 반환한다.
    무관한 새 주제 질문은 단독 검색만으로 이미 정확해서 맥락이 섞여도 밀려나지 않고,
    주어가 생략된 후속 질문("안타는?" 등)은 단독 검색으론 막연하지만 맥락 포함 검색이
    올바른 근거를 채워준다 - 어느 쪽이 맞는지 판별하지 않고 거리 비교로 자연스럽게 정해짐."""
    seen: dict[str, RagChunk] = {chunk.text: chunk for chunk in retrieve_chunks(question, k=k)}
    if history:
        context_chunks = retrieve_chunks(_context_query(question, history), k=k)
        for chunk in context_chunks:
            seen.setdefault(chunk.text, chunk)
    return sorted(seen.values(), key=lambda c: c.distance)[:k]
```

`answer_question()`의 RAG 호출부를 교체한다.

```python
# 기존
retrieval_query = _retrieval_query(question, history)
rag_chunks: list[RagChunk] = retrieve_chunks(retrieval_query, k=_TOP_K)

# 변경 후
rag_chunks: list[RagChunk] = _retrieve_with_context(question, history, _TOP_K)
```

- `history`(대화 맥락) 자체는 계속 LLM 프롬프트(`_build_messages`)에 그대로 전달된다 — 이번 변경은 **검색 쿼리 구성**에만 영향을 준다.
- 히스토리가 없으면(`_retrieve_with_context`의 `if history:` 분기) 검색을 한 번만 하므로, 기존 대비 요청량이 늘어나는 건 **세션이 이미 진행 중일 때만**이다.

## 검증

1. `ai/server/tests/test_qna_service.py`, `test_qna_router.py` 기존 테스트가 그대로 통과하는지 확인 (`retrieve_chunks`를 모킹하는 기존 테스트가 있으면, 이제 최대 2번 호출될 수 있다는 점을 반영해야 할 수 있음).
2. 새 테스트 케이스 추가 (`_retrieve_with_context` 단위 테스트, `retrieve_chunks`를 모킹):
   - 히스토리 없음 → 검색 1번만 호출됨.
   - 무관한 새 주제 질문(단독 검색 결과의 거리가 더 좋게 모킹) → 병합 후에도 단독 검색 결과가 상위를 차지.
   - 주어 생략 후속 질문(맥락 포함 검색 결과의 거리가 더 좋게 모킹) → 병합 후 맥락 포함 결과가 상위를 차지.
3. (가능하면) EC2에 배포된 환경에서 실제로 재현했던 시나리오(김도영→안타는?→구자욱, 대화 예시 그대로)로 재검증.

## 하지 않을 것

- RAG 자체의 랭킹 로직(연도 미언급 시 최신 시즌 우선)은 건드리지 않는다 — 별도 티켓(S15P21A503-404)에서 다룬다.
- `kbo-chatbot`의 `/api/retrieve`나 `vector_store.py`는 변경하지 않는다 — 이번 수정은 `ai/server`가 그 API를 호출하는 방식(몇 번, 어떤 쿼리로)만 바꾼다.
- `session_store.py`(세션 저장 방식 자체)는 변경하지 않는다.
- `rag_client.py`의 오래된 "LanceDB" docstring은 이번 티켓과 무관해 손대지 않는다(발견 사항으로만 보고).

## 열린 질문

없음 — 문제 재현·원인·해결 방향이 대화 중 이미 확인·합의됨.
