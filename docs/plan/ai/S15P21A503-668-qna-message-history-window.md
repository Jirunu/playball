# S15P21A503-668 — /qna가 6턴 히스토리를 전부 LLM 대화에 주입해 무관한 이전 질문 때문에 잘못 거절하는 문제 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-668](https://ssafy.atlassian.net/browse/S15P21A503-668) |
| 제목 | [AI] /qna가 6턴 히스토리를 전부 LLM 대화에 주입해 무관한 이전 질문들 때문에 잘못 거절하는 문제 수정 |
| 브랜치 | `bugfix/S15P21A503-668-qna-message-history-window` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task, 배포 임박으로 신속 진행) |
| 완료 기준 | `_build_messages()`의 히스토리 주입을 직전 질문 1개로 좁힌다. 여러 무관한 질문을 연달아 물은 뒤에도 새 질문이 정상 답변된다. 기존 테스트 회귀 없음. |

## 왜 이 작업이 필요한가

EC2 실측: 세션 하나로 "양현종 삼진 몇 개야?"/"양현종 탈삼진 몇 개야?"를
포함해 여러 무관한 질문을 연달아 물은 뒤엔 잘못 거절되는데, **같은
질문을 "새 세션"으로 초기화하고 바로 물으면 정상 답변**된다 - 사용자가
직접 재현·확인함.

S15P21A503-662가 RAG 검색 쿼리(`_context_query()`)는 직전 질문 1개로
좁혔지만, `_build_messages()`는 여전히 세션의 최근 6턴 전부를 그대로
LLM 대화 메시지(`role: user`/`assistant`)로 주입하고 있다 - 무관한 여러
이전 질문·답변이 실제 LLM 판단에 노이즈로 작용하는 것으로 추정된다.
이건 -662/-616 결과 문서에 이미 "남은 위험"으로 기록해뒀던 항목이
실사용 패턴(여러 질문 연달아 묻기)에서 실제로 재현된 것이다.

## 현재 상태

```python
def _build_messages(question, evidence, evidence_label, history):
    messages = [{"role": "system", "content": _SYSTEM_PROMPT}]
    for prev_question, prev_answer in history:
        messages.append({"role": "user", "content": prev_question})
        messages.append({"role": "assistant", "content": prev_answer})
    ...
```

`history`는 `session_store.get_history()`가 반환하는 최근 6턴 전체다.

## 무엇을 할 것인가

`for prev_question, prev_answer in history:`를
`for prev_question, prev_answer in history[-1:]:`로 좁힌다 -
`_context_query()`(S15P21A503-662)와 동일한 윈도우 크기로 통일한다.
`session_store.py`의 6턴 저장 자체는 그대로 둔다(RAG 표시용/향후 확장
여지로 남겨둠) - 이번엔 LLM에 "보여주는" 범위만 줄인다.

## 검증

1. 재현 확인: 로컬에서 `_build_messages()`에 6턴짜리(서로 무관한 주제
   여러 개) history를 넣고, 변경 후 실제로 마지막 1턴만 메시지에
   포함되는지 확인.
2. 회귀 확인: `test_answer_question_remembers_session_context`(1턴짜리
   히스토리만 검증)가 여전히 통과하는지 - 사전 확인 결과 히스토리가
   1턴뿐이라 영향 없음.
3. `uv run pytest -q` 전체 스위트, `uv run ruff check .`.
4. EC2 배포 후 원래 재현 시퀀스(여러 무관한 질문 연달아 → 새 질문)로
   최종 확인은 사용자가 진행.

## 하지 않을 것

- `session_store.py`의 `_MAX_TURNS_PER_SESSION = 6`은 그대로 둔다 -
  저장은 6턴, LLM에 보여주는 건 1턴으로 분리한다.
- `_context_query()`는 이미 -662에서 고쳐서 건드리지 않는다.

## 열린 질문

없음(배포 임박, 신속 진행).