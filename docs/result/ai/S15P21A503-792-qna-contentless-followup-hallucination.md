# S15P21A503-792 — /qna의 내용 없는 생략형 후속질문이 무관한 뉴스 기사로 환각 답변하는 문제 수정 (결과)

- **티켓**: [S15P21A503-792](https://ssafy.atlassian.net/browse/S15P21A503-792)
- **브랜치**: `bugfix/S15P21A503-792-qna-contentless-followup-hallucination`
- **계획 문서**: [plan/ai/S15P21A503-792-qna-contentless-followup-hallucination.md](../../plan/ai/S15P21A503-792-qna-contentless-followup-hallucination.md)
- **결과**: "다른 선수는?"/"그건?" 같이 구체적 대상 없는 후속 질문은 웹검색 폴백을
  아예 시도하지 않도록 막았다. 무관한 뉴스 기사를 인용해 답하던 환각이 없어졌다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/services/qna_service.py
  ├─ _CONTENTLESS_FOLLOWUP_RE   (신규) "다른 선수는?"/"그건?" 등 좁게 매칭
  ├─ _is_contentless_followup() (신규) 위 패턴 + history 존재 여부 판단
  └─ answer_question()
       └─ 2순위(웹검색 폴백) 진입 조건에 `not _is_contentless_followup(...)` 추가
```

## 그다음 코드 — 왜 이렇게 했는가

"안타가 없어?"(직전, 역시 주어 없는 생략형) 다음에 "다른 선수는?"이 오면, RAG가
못 찾아서 웹검색(Naver 뉴스)으로 폴백한다. 이때 검색어("안타가 없어? 다른
선수는?")에 실질 내용(선수·팀 이름)이 없어서 완전히 무관한 경기 기사가 걸리고,
LLM이 그 기사를 그대로 요약해버린다(실측: 올러 vs 안현민 맞대결 얘기 중 전혀
다른 경기의 구자욱 얘기로 답변됨).

RAG 검색이나 LLM 프롬프트는 건드리지 않았다 - RAG가 못 찾는 것 자체는 정상
동작이고(근거가 진짜 없으니까), 문제는 그다음 웹검색 폴백 단계에서만 생긴다.
그래서 "이 질문이 애초에 구체적 대상이 있는가"를 판별해서, 없으면 웹검색
자체를 건너뛰고 바로 3순위(고정 보류 응답)로 넘어가게 했다.

`_CONTENTLESS_FOLLOWUP_RE`는 오늘 다른 정규식들(`_BARE_TERM_QUESTION_RE`,
`_SHORT_FOLLOWUP_RE`)과 같은 원칙으로 **일부러 좁게** 만들었다 - "다른 선수는?",
"다른 팀은?", "그건?", "그거는?", "그럼?", "저건?", "저거는?"만 잡고,
"김도영은?"처럼 실제 이름이 있으면 매칭되지 않는다.

## 검증 결과

- `uv run pytest -q` - **90 passed, 1 known-flaky**(`test_summary_router.py`,
  무관).
- `uv run ruff check .` - **All checks passed!**
- 로컬 서버로 실제 확인:

| 시나리오 | 결과 |
|---|---|
| 재현: "올러 vs 안현민 상대전적 어때" → "안타가 없어?" → "다른 선수는?" | 보류 응답("확인이 어렵습니다") - 무관한 기사 인용 없음 |
| 회귀: "김도영 홈런 몇개야?"(정상 질문) | 정상 |
| 회귀: 경기 상세페이지 "다른 팀은?"(pregame_evidence로 이미 정상 응답되던 케이스) | 정상 - `_is_contentless_followup`은 웹검색 단계에만 영향을 주므로, RAG/pregame_evidence로 이미 충분한 경우엔 이 가드에 도달하지도 않음 |
| S15P21A503-662 재현("나성범→김호령→작년엔?") | 정상 |
| S15P21A503-784 오프토픽 거절("RAG가 뭐야?") | 정상 |

## 아직 안 끝난 것 / 남은 위험

- `_CONTENTLESS_FOLLOWUP_RE`가 잡는 패턴이 넓지 않다 - "그 사람은?", "걔는?"
  같은 변형이나 다른 생략형 표현까지 전부 커버하지는 않는다. 실사용 중 비슷한
  환각 사례가 새로 나오면 패턴을 추가하는 식으로 대응 필요.
- 완료 기준(실제 재현 사례로 확인)은 충족했고, 그 외 남은 위험 없음.
