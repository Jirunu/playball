# S15P21A503-668 — /qna가 6턴 히스토리를 전부 LLM 대화에 주입해 무관한 이전 질문들 때문에 잘못 거절하는 문제 수정 (결과)

- **티켓**: [S15P21A503-668](https://ssafy.atlassian.net/browse/S15P21A503-668)
- **브랜치**: `bugfix/S15P21A503-668-qna-message-history-window`
- **계획 문서**: [plan/ai/S15P21A503-668-qna-message-history-window.md](../../plan/ai/S15P21A503-668-qna-message-history-window.md)
- **결과**: `qna_service.py`의 `_build_messages()`가 세션 히스토리 6턴 전부를
  LLM 대화에 주입하던 것을 직전 질문 1개로 좁혔다. 배포 임박으로 신속
  진행.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/services/qna_service.py
  └─ _build_messages()   history -> history[-1:]
```
코드 한 줄 변경.

## 그다음 코드 — 왜 이렇게 했는가

사용자가 EC2에서 재현: 같은 세션으로 여러 무관한 질문을 연달아 물은 뒤
"양현종 삼진/탈삼진 몇 개야?"를 물으면 잘못 거절되는데, **같은 질문을
"새 세션"으로 초기화하고 바로 물으면 정상 답변**됐다.

S15P21A503-662가 RAG 검색 쿼리(`_context_query()`)는 직전 질문 1개로
좁혔지만, `_build_messages()`는 여전히 세션의 최근 6턴 전부를 그대로
LLM 대화 메시지로 주입하고 있었다 - 이건 -662/-616 결과 문서에 이미
"남은 위험"으로 기록해뒀던 항목인데, 실사용 패턴(여러 질문 연달아
묻기)에서 실제로 재현된 것이다. `_context_query()`와 같은 이유로 직전
질문 1개만 보여주도록 통일했다.

`session_store.py`의 6턴 저장 자체는 그대로 뒀다 - 저장은 6턴이지만
LLM에 "보여주는" 범위만 1턴으로 좁힌 것이라, 다른 곳에서 6턴 히스토리가
필요해지면 여전히 `get_history()`로 접근 가능하다.

## 검증 결과

- **회귀 확인**: `test_answer_question_remembers_session_context`가
  히스토리 1턴짜리만 검증하고 있어 영향 없음을 사전 확인.
- `uv run pytest -q`(전체 스위트) - **90 passed, 1 known-flaky**
  (`test_summary_router.py`, 이번 변경과 무관).
- `uv run ruff check .` - **All checks passed!**

## 아직 안 끝난 것 / 남은 위험

- EC2 배포 후 원래 재현 시퀀스(여러 무관한 질문 연달아 → 새 질문)로
  최종 확인은 사용자가 직접 진행 예정.
- 같은 세션 안에서 검증하던 중 **별개의 새 버그**를 발견했다 - "KIA랑
  NC 상대전적 어때?"에 "KIA가 NC 상대로 11승 2패로 앞서고 있습니다"로
  답변됐는데, 실제 데이터는 KIA 2승 7패(NC가 앞섬)이고 "11승 2패"는
  같은 청크 안의 다른 팀(키움) 상대 기록이 잘못 섞여 들어간 것으로
  확인됨 - 이건 이 티켓과 무관한 별도 문제(청크 하나에 9개 팀 상대전적이
  다 몰려있어서 생기는 LLM 추출 오류)라 별도 티켓으로 다룬다.
