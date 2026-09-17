# S15P21A503-720 — kbo-scraper 장애 시 /qna가 3단 폴백 없이 502로 떨어지는 문제 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-720](https://ssafy.atlassian.net/browse/S15P21A503-720) |
| 제목 | [AI] kbo-scraper 장애 시 /qna가 3단 폴백 없이 502로 떨어지는 문제 수정 |
| 브랜치 | `bugfix/S15P21A503-720-qna-pregame-fallback-502` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 |
| 완료 기준 | kbo-scraper가 죽어있어도 `/qna`가 502 대신 기존 3단 폴백대로 200 응답한다 |

## 왜 이 작업이 필요한가

로컬 재현 리포트(직접 재현·원인·수정안까지 제시됨): `game_id`+`team_a`/`team_b`가
있고 캐시 미스인 상태에서 kbo-scraper가 안 떠 있으면, `_fetch_pregame_evidence()`가
부르는 `_build_pregame_brief()` 안의 `_fetch_teamrank_data()`가 던지는
`HTTPException(502)`를 아무도 안 잡아서 그대로 응답까지 올라간다. `/api/pregame`
쪽은 의도된 동작(순위는 핵심 데이터라 조용히 폴백 안 함)이지만, `/qna`는 이미
RAG→웹검색→고정 보류 문구라는 자체 3단 폴백이 있는데 이 예외가 그걸 전부
건너뛰어 버린다.

## 현재 상태

로컬 재현 확인(kbo-scraper 중지 상태):
- `game_id` 없이 질문 → 200 (정상)
- `game_id`+`team_a`/`team_b` 있고 캐시 미스 → 502 `{"detail":"팀 순위 조회 실패: ConnectError"}`

바로 옆 줄의 `get_pregame_chunk()`/`write_through_pregame_cache()`는 이미 실패를
삼키게 돼 있는데, `_build_pregame_brief()` 호출 한 줄만 그 처리가 빠져 있었다.

## 무엇을 할 것인가

`qna_service.py`의 `_fetch_pregame_evidence()`에서 `_build_pregame_brief()` 호출을
`try/except HTTPException`으로 감싸고, 실패하면 빈 리스트를 반환해 기존 3단
폴백으로 자연스럽게 넘어가게 한다.

## 검증

1. kbo-scraper를 내린 상태에서 `game_id`+`team_a`/`team_b`로 3회 반복 질문 - 전부
   200 응답하는지 확인.
2. kbo-scraper를 다시 올린 상태에서 같은 질문 - 여전히 정상적으로 실시간 조회 +
   write-through 캐싱되는지 확인(회귀 없음).
3. `uv run pytest -q`, `uv run ruff check .`.

## 하지 않을 것

- `_fetch_teamrank_data()`(`/api/pregame`) 자체의 502 동작은 바꾸지 않는다 -
  그쪽은 의도된 동작이라는 판단 그대로 유지.

## 열린 질문

없음.
