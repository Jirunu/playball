# S15P21A503-662 — /qna 후속질문 검색 쿼리의 2턴 윈도우가 이전 주제를 밀어넣는 문제 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-662](https://ssafy.atlassian.net/browse/S15P21A503-662) |
| 제목 | [AI] /qna 후속질문 검색 쿼리가 직전 2개 질문을 합쳐서 무관한 이전 주제가 새 주제를 밀어내는 문제 수정 |
| 브랜치 | `bugfix/S15P21A503-662-qna-context-query-window` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task, 배포 임박으로 신속 진행) |
| 완료 기준 | `_context_query()`가 직전 질문 1개만 사용하도록 좁혀서, 주제를 이미 한 번 바꾼 뒤의 생략형 후속 질문이 그 전전 주제가 아니라 바로 직전 주제를 정확히 가리킨다. 기존 테스트 회귀 없음. |

## 왜 이 작업이 필요한가

EC2 실측: "나성범 삼진 몇 개야?"(실패) → "김호령 홈런 몇 개야?"(성공) →
"작년엔 몇 개야?"(실패, 잘못 거절) 순서로 물으면 마지막 질문이 잘못
거절된다.

`docker exec`로 실제 RAG 검색을 직접 확인한 결과: `_context_query()`가
`history[-2:]`(직전 질문 2개)를 이어붙여서 "작년엔 몇 개야?"의 검색
쿼리가 "나성범 삼진 몇 개야? 김호령 홈런 몇 개야? 작년엔 몇 개야?"가
됐다. 그 결과 지금 막 물어본 주제(김호령)가 아니라 그 전 주제(나성범)의
청크가 거리 0.344로 1등, 김호령 청크가 0.371로 밀려났다 - 실제로 잘못된
근거가 최상위로 채택된 것이다.

이건 S15P21A503-403이 원래 방지하려던 것과 같은 종류의 "무관한 이전
맥락이 검색을 오염시키는" 문제지만, -403의 단독+맥락 이중검색 병합
장치로도 못 막는다 - 맥락 검색 자체가 이미 오염된 쿼리로 만들어지기
때문이다.

## 현재 상태

```python
def _context_query(question: str, history: list[tuple[str, str]]) -> str:
    """직전 질문(들)까지 포함한 검색 쿼리."""
    prior_questions = " ".join(prev_question for prev_question, _ in history[-2:])
    return f"{prior_questions} {question}"
```

## 무엇을 할 것인가

`history[-2:]`를 `history[-1:]`(직전 질문 1개만)로 좁힌다. 다른 로직
(`_retrieve_with_context()`의 단독+맥락 이중검색 병합, `_build_messages()`의
전체 히스토리 주입 등)은 건드리지 않는다.

```python
prior_questions = " ".join(prev_question for prev_question, _ in history[-1:])
```

## 검증

1. 재현 확인: 위 3턴 시퀀스를 로컬에서 `_context_query()` 직접 호출로
   재현 - 바뀐 뒤 "나성범"이 안 섞이는지 확인.
2. 기존 `uv run pytest -q tests/test_qna_service.py` 회귀 확인 - 특히
   `test_answer_question_uses_context_when_question_omits_subject`
   (-403이 추가한, 생략형 후속 질문이 맥락을 써야 하는 테스트)가 여전히
   통과하는지가 핵심 - 이 테스트가 `history[-1:]`로 좁혀도 여전히
   성립하는 시나리오인지 먼저 확인한다.
3. `uv run pytest -q` 전체 스위트, `uv run ruff check .`.
4. EC2 배포 후 원래 재현 시퀀스로 최종 확인은 사용자가 진행.

## 하지 않을 것

- `_build_messages()`가 히스토리 전체(최대 6턴)를 그대로 LLM에 주입하는
  부분은 건드리지 않는다 - 이번 버그는 RAG 검색 쿼리 오염이 원인이지,
  이 부분과는 별개다.
- "직전 질문 1개로 안 되는 2-hop 참조" 같은 엣지케이스를 새로 대응하지
  않는다 - 지금 관찰된 문제(주제 전환 후 오염)를 고치는 데 집중한다.

## 열린 질문

없음(배포 임박, 신속 진행).