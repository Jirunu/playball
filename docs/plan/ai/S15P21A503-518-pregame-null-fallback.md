# S15P21A503-518 — /api/pregame의 recent_form·head_to_head 미확인 값을 null로 반환 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-518](https://ssafy.atlassian.net/browse/S15P21A503-518) |
| 제목 | [AI] /api/pregame의 recent_form·head_to_head 미확인 값을 문자열 대신 null로 반환 |
| 브랜치 | `feature/S15P21A503-518-pregame-null-fallback` |
| 담당 | 박진우 (BE 조은진 요청) |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준 | kbo-scraper 조회 실패/기록 없음 시 `recent_form_a/b`, `head_to_head_a/b`가 `null`로 온다. |

## 왜 이 작업이 필요한가

BE가 값 유무를 `"정보 없음"` 문자열 매칭이 아니라 `null` 체크로 판단하고 싶다고
요청함(값이 없을 때 API를 재시도하는 로직을 짜야 해서). 문자열 매칭은 문구가
바뀌면 조용히 깨지는 방식이라 `null`이 더 견고하다.

**범위**: `recent_form_a/b`, `head_to_head_a/b` 두 필드만 — `news_summary`는
자유 서술 문장이라 "관련 뉴스 없음"이 자연스럽게 읽히는 필드고 성격이 달라서
이번 범위에서 제외(사용자 확인 완료).

## 현재 상태

`ai/server/src/kbo_ai_server/routers/pregame.py`:
- `_recent_form()`: kbo-scraper 연결 실패 시, 또는 최근 경기가 없을 때 문자열
  `"정보 없음"` 반환 (154, 158행).
- `_head_to_head_line()`: 상대전적 기록이 없을 때 문자열 `"정보 없음"` 반환 (187행).
- `PregameBriefResponse.recent_form_a/b`, `head_to_head_a/b`: 현재 `str` 타입.
- `recent_form_a/b`는 `extract_team_info()`(뉴스 요약 LLM 프롬프트)에도 그대로
  넘어간다 — 이 부분의 동작은 이번 티켓에서 바꾸지 않는다(아래 "무엇을 할 것인가"
  4번 참고).

## 무엇을 할 것인가

1. `_recent_form()` 반환 타입을 `str | None`으로 바꾸고, `"정보 없음"` 대신
   `None`을 반환하도록 두 곳(154, 158행) 수정.
2. `_head_to_head_line()` 반환 타입을 `str | None`으로 바꾸고, `"정보 없음"` 대신
   `None`을 반환하도록 수정(187행).
3. `PregameBriefResponse`의 `recent_form_a/b`, `head_to_head_a/b` 필드 타입을
   `str | None`으로 변경.
4. **`news_summary` 생성 프롬프트 동작은 그대로 유지한다** — `get_pregame_brief()`에서
   `extract_team_info()`를 호출할 때는 `recent_form_a or "정보 없음"`처럼 LLM
   프롬프트용 폴백 문자열을 별도로 넘긴다. API 응답 필드(`recent_form_a`)는 원래
   값(`None`)을 그대로 쓴다. 이렇게 분리하는 이유: 이 티켓은 BE가 보는 JSON 응답
   스키마만 바꾸는 것이 목적이고, `news_summary`를 만드는 LLM 프롬프트 동작까지
   바뀌면 이미 검증된 -474 작업의 회귀 위험이 생긴다(최소 변경 원칙).
   `head_to_head_a/b`는 애초에 LLM 프롬프트에 넘기지 않으므로 이 처리가 필요 없다.

## 검증

1. 단위 테스트: `_recent_form`이 kbo-scraper 실패/빈 게임 목록일 때 `None`을
   반환하는지. `_head_to_head_line`이 기록 없을 때 `None`을 반환하는지.
2. `/api/pregame` 조립 테스트: kbo-scraper 실패를 mock했을 때 응답 JSON의
   `recent_form_a`/`head_to_head_a`가 `null`로 나오는지, 동시에 `news_summary_a`는
   여전히 정상적으로(마치 "정보 없음"을 받은 것처럼) 생성되는지(`extract_team_info`
   mock 호출 인자로 확인).
3. 로컬 실측: 실제 존재하지 않는 상대전적 조합 등으로 호출해 `null` 확인.

## 하지 않을 것

- `news_summary`(자유 서술 필드)의 `"관련 뉴스 없음"` 폴백은 건드리지 않는다 —
  범위 밖(사용자 확인 완료).
- `_rank_line()`의 `"순위 정보 없음"`은 건드리지 않는다 — 이건 API 응답 필드가
  아니라 LLM 프롬프트 내부용 문자열이라 이번 요청과 무관.
- `TeamRankInfo`의 필드들(이미 `str | None`으로 nullable함)은 건드릴 필요 없음.

## 열린 질문

없음.
