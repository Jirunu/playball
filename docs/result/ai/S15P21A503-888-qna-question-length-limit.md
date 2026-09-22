# S15P21A503-888 — 챗봇 질문 길이 제한 30자 → 50자로 조정 (결과)

- **티켓**: [S15P21A503-888](https://ssafy.atlassian.net/browse/S15P21A503-888)
- **브랜치**: `bugfix/S15P21A503-888-qna-question-length-limit`
- **계획 문서**: [plan/ai/S15P21A503-888-qna-question-length-limit.md](../../plan/ai/S15P21A503-888-qna-question-length-limit.md)
- **결과**: `MAX_QUESTION_LENGTH`를 30 → 50으로 변경했다. 값 하나만 바꾼 변경이라
  계획대로 그 외 코드는 손대지 않았다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/guardrails/input_filter.py
  └─ MAX_QUESTION_LENGTH = 30  →  50
```

## 검증 결과

- `uv run pytest -q` - **118 passed, 1 known-failing**
  (`test_summary_router.py::test_summary_endpoint_returns_expected_schema`,
  이번 변경과 무관 - S15P21A503-886에서도 동일하게 확인된 기존 실패).
- `uv run ruff check .` - **All checks passed!**
- `test_input_filter.py`가 `MAX_QUESTION_LENGTH + 1`로 동적으로 질문 길이를
  만들어 검증하므로 테스트 코드 수정 없이 그대로 통과함을 확인.

## 아직 안 끝난 것 / 남은 위험

없음. 값 하나만 바꾼 변경이라 남은 위험 없음.
