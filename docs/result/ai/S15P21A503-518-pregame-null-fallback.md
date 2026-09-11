# S15P21A503-518 — /api/pregame의 recent_form·head_to_head 미확인 값을 null로 반환 (결과)

- **티켓**: [S15P21A503-518](https://ssafy.atlassian.net/browse/S15P21A503-518) — `[AI] /api/pregame의 recent_form·head_to_head 미확인 값을 문자열 대신 null로 반환`
- **브랜치**: `feature/S15P21A503-518-pregame-null-fallback`
- **계획 문서**: [plan/ai/S15P21A503-518-pregame-null-fallback.md](../../plan/ai/S15P21A503-518-pregame-null-fallback.md)
- **결과**: BE(조은진) 요청대로 `/api/pregame` 응답의 `recent_form_a/b`,
  `head_to_head_a/b`가 값이 없을 때 `"정보 없음"` 문자열 대신 `null`을 반환하도록
  변경했다. `news_summary` 생성 LLM 프롬프트는 기존과 동일하게 `"정보 없음"`
  폴백을 받도록 유지해 -474의 검증된 동작에 회귀가 없다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/routers/pregame.py
  └─ _recent_form()          반환 타입 str -> str | None, "정보 없음" -> None (2곳)
  └─ _head_to_head_line()    반환 타입 str -> str | None, "정보 없음" -> None
  └─ get_pregame_brief()     extract_team_info() 호출부에 recent_form or "정보 없음" 폴백 추가
ai/server/src/kbo_ai_server/models/pregame.py
  └─ PregameBriefResponse    recent_form_a/b, head_to_head_a/b 타입을 str | None으로 변경
ai/server/tests/test_pregame_router.py
  └─ 기존 2개 테스트를 None 검증으로 수정, 신규 2개 추가
     (recent_form 빈 게임 목록 None 검증, 조립 테스트에서 null 응답 + LLM 폴백 유지 검증)
```

## 왜 이렇게 했는가

BE가 지금은 `"정보 없음"` 문자열을 매칭해서 값 유무를 판단해야 하는데, 이 방식은
문구가 바뀌면 조용히 깨진다. `null`이면 타입 레벨로 명확하게 판단할 수 있고,
그걸 근거로 "값이 없으니 나중에 API를 재시도한다" 같은 로직을 짤 수 있다는 게
요청 사유였다.

`news_summary`(자유 서술 필드, `"관련 뉴스 없음"` 폴백)는 이번 범위에서 제외했다 —
사용자 확인 완료, 자유 서술 문장에서는 "관련 뉴스 없음"이 자연스럽게 읽혀서
`recent_form`/`head_to_head` 같은 구조적 사실 필드와 성격이 다르기 때문.

**LLM 프롬프트 동작을 그대로 유지한 이유**: `recent_form_a/b`는 API 응답 필드일
뿐 아니라 `news_summary`를 만드는 LLM 프롬프트에도 들어간다. 이 값을 그대로
`None`으로 넘기면 프롬프트 payload에 `"recent_form": null`이 들어가는데, 이건
-474에서 검증된 적이 없는 입력이라 LLM이 어떻게 반응할지 예측할 수 없다.
그래서 `get_pregame_brief()`에서 `extract_team_info()`를 호출할 때만
`recent_form_a or "정보 없음"`으로 기존과 동일한 문자열을 넘기고, 실제 API
응답(`PregameBriefResponse.recent_form_a`)에는 원래의 `None`을 그대로 쓰도록
분리했다. `head_to_head_a/b`는 애초에 LLM 프롬프트에 넘기지 않으므로 이 처리가
필요 없었다.

## 검증 결과

- `uv run pytest -q tests/test_pregame_router.py` — **28 passed** (신규 2개 포함).
  - `test_pregame_endpoint_returns_null_for_missing_recent_form_and_head_to_head`가
    핵심 — 응답 JSON의 4개 필드가 `null`로 나오는 것과, 동시에
    `extract_team_info()`에 넘어간 `recent_form` 인자가 여전히 `"정보 없음"`
    문자열인 것을 함께 확인한다(응답 스키마 변경과 LLM 프롬프트 보존을 한
    테스트로 같이 검증).
- `uv run pytest -q`(전체 스위트) — **76 passed, 1 known-flaky**
  (`test_summary_router.py::test_summary_endpoint_returns_expected_schema`, 실제 LLM
  호출 테스트, `/pregame`과 무관, 이전부터 있던 플레이키).
- **실측 검증**: 로컬 `ai/server`+`kbo-scraper` 재기동 후 `GET /api/pregame?
  team_a=두산&team_b=키움` 실제 호출 — `recent_form_a/b`, `head_to_head_a/b`
  전부 정상 문자열로 채워진 케이스(실제 시즌 데이터라 값이 없는 조합을 실측하긴
  어려움)에서 응답 스키마가 그대로 동작함을 확인. `null` 경로 자체는 위 단위
  테스트로 결정론적으로 검증했다.

## 아직 안 끝난 것 / 남은 위험

- `news_summary`의 `"관련 뉴스 없음"` 폴백은 이번 범위에서 그대로 뒀다 — BE가
  이것도 `null`로 바꿔달라고 하면 별도 티켓으로 진행해야 한다(자유 서술 필드라
  스키마를 `str`에서 `str | None`으로 바꾸는 것 이상으로, LLM이 항상 문자열을
  반환하도록 강제하는 기존 폴백 로직과 얽혀 있어 검토가 더 필요함).
- 값 없음 경로(`null`)를 실제 운영 데이터로 재현해서 확인하진 못했다 — 현재
  시즌 데이터에서 상대전적이 전혀 없는 팀 조합이나 kbo-scraper가 실패하는
  상황을 인위적으로 만들기 어려워, 단위 테스트(mock)로만 검증했다.
