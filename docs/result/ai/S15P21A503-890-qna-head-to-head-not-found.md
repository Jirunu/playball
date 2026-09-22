# S15P21A503-890 — QnA "A B 상대전적" 근거 없을 때 구체적인 안내 문구로 응답 (결과)

- **티켓**: [S15P21A503-890](https://ssafy.atlassian.net/browse/S15P21A503-890)
- **브랜치**: `bugfix/S15P21A503-889-qna-casual-performance-query` (S15P21A503-889와
  같은 커밋/MR로 묶음 - 계획 문서 참고)
- **계획 문서**: [plan/ai/S15P21A503-890-qna-head-to-head-not-found.md](../../plan/ai/S15P21A503-890-qna-head-to-head-not-found.md)
- **결과**: "A B 상대전적/맞대결" 질문이 근거를 못 찾으면, 일반 보류 문구 대신
  "{A}와 {B}의 상대전적 기록을 찾지 못했습니다. 아직 실제 경기에서 맞붙지
  않았거나 자료가 부족한 경우일 수 있습니다."로 응답하도록 고쳤다. "맞붙은
  적이 없다"는 확정 주장은 하지 않는다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/services/qna_service.py
  ├─ _PLAYER_HEAD_TO_HEAD_RE       (신규) "A B 상대전적/맞대결" 패턴
  ├─ _head_to_head_not_found_response()  (신규) 중립적 안내 문구 생성
  └─ answer_question()
       └─ 3순위 폴백에서 패턴 매칭 시 _INSUFFICIENT_RESPONSE 대신 위 문구 사용
```

## 그다음 코드 — 왜 이렇게 했는가

`kbo_2026_hitvspit.json`(타자 vs 투수 맞대결 데이터)을 직접 확인해 클레빈저가
올 시즌 1경기 3이닝만 던져 맞대결 표본이 사실상 없다는 걸 근거로 "이건 버그가
아니라 데이터 부재"라고 먼저 판단했다. 그럼에도 사용자가 "왜 안 되는지" 알 수
있게 응답을 구체화해 달라는 요청을 받아, **원인을 단정하지 않는 선에서**
안내를 구체화했다.

정규식을 팀간 상대전적("삼성 NC 상대전적")에도 매칭되게 일부러 넓게 잡았다 -
데이터 유무만 다를 뿐 둘 다 "A B 상대전적"이라는 같은 질문 형태이므로, 카테고리를
구분하려는 시도(`"타자 vs 투수"` 등 특정 문구를 넣는 것) 자체가 잘못될 위험이
있다고 판단해 중립적 문구 하나로 통일했다.

## 검증 결과

- `uv run pytest -q tests/test_qna_service.py` - **32 passed** (S15P21A503-889와
  같은 테스트 파일·같은 실행에 포함, 이 티켓 몫은
  `test_answer_question_returns_specific_message_for_unfound_head_to_head` 1개).
- `uv run pytest -q`(전체 스위트) - **138 passed, 1 known-failing**(무관, 기존).
- `uv run ruff check .` - **All checks passed!**
- 기존 `test_answer_question_returns_insufficient_when_rag_and_web_both_empty`
  ("존재하지 않는 선수 기록 알려줘" - 상대전적 패턴 아님)가 그대로 일반
  `_INSUFFICIENT_RESPONSE`를 유지하는 걸로 회귀 없음 확인.

## 아직 안 끝난 것 / 남은 위험

- **실제 배포 환경 라이브 재현 검증은 못 했다** - 로컬 유닛 테스트로만 검증.
- 팀간 상대전적 질문이 이 폴백 문구를 받는 경우는(정규식이 팀명에도 매칭되므로)
  실제로는 거의 발생하지 않을 것으로 예상된다 - 팀간 상대전적 RAG 데이터는
  전체 팀 쌍을 항상 커버하므로 "근거 없음"까지 갈 일이 거의 없다. 만에 하나
  발생해도 문구가 중립적이라 오도하지 않는다.
