# S15P21A503-888 — 챗봇 질문 길이 제한 30자 → 50자로 조정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-888](https://ssafy.atlassian.net/browse/S15P21A503-888) |
| 제목 | [AI] QnA 질문 길이 제한 30자 → 50자로 변경 |
| 브랜치 | `bugfix/S15P21A503-888-qna-question-length-limit` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준 | `MAX_QUESTION_LENGTH`를 50으로 바꾸고, 50자 초과 질문에만 가드레일 응답이 나오는지 확인한다. |

## 왜 이 작업이 필요한가

S15P21A503-835에서 300자 → 30자로 낮췄는데, 사용자 확인 결과 30자는 너무 좁아서
자연스러운 복합 질문("오늘 KIA랑 NC 상대전적이랑 최근 5경기 전적 같이 알려줄
수 있어?" 등, 40자대)까지 막힌다. 50자로 완화한다.

## 현재 상태

- `ai/server/src/kbo_ai_server/guardrails/input_filter.py:12`:
  `MAX_QUESTION_LENGTH = 30`
- BE/FE의 1000자 상한은 S15P21A503-835에서 이미 "동기화 대상 아님"으로 확정됨 -
  이번에도 그대로 유지, 건드리지 않는다.

## 무엇을 할 것인가

`MAX_QUESTION_LENGTH = 30`을 `50`으로 바꾼다. 거부 응답 문구는 상수를 보간해서
쓰고 있어("{MAX_QUESTION_LENGTH}자 이내로") 자동으로 "50자 이내로"가 된다. 그
외 코드 변경 없음.

## 검증

1. `test_input_filter.py`가 `MAX_QUESTION_LENGTH + 1`로 동적으로 검증하므로
   테스트 코드 수정 없이 그대로 통과하는지 확인한다.
2. `uv run pytest -q` / `uv run ruff check .`로 회귀 확인.

## 하지 않을 것

- BE/FE의 1000자 상한은 건드리지 않는다(S15P21A503-835에서 이미 확정된 별도 값).

## 열린 질문

없음.
