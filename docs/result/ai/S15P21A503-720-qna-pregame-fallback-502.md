# S15P21A503-720 — kbo-scraper 장애 시 /qna가 3단 폴백 없이 502로 떨어지는 문제 수정 (결과)

- **티켓**: [S15P21A503-720](https://ssafy.atlassian.net/browse/S15P21A503-720)
- **브랜치**: `bugfix/S15P21A503-720-qna-pregame-fallback-502`
- **계획 문서**: [plan/ai/S15P21A503-720-qna-pregame-fallback-502.md](../../plan/ai/S15P21A503-720-qna-pregame-fallback-502.md)
- **결과**: `_fetch_pregame_evidence()`의 `_build_pregame_brief()` 호출을
  `try/except HTTPException`으로 감싸 실패 시 빈 리스트를 반환하게 했다.
  로컬에서 kbo-scraper를 내린 채 재현·수정·재검증까지 완료.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/services/qna_service.py
  └─ _fetch_pregame_evidence()
       _build_pregame_brief() 호출을 try/except HTTPException으로 감쌈
       실패하면 [] 반환 -> 기존 RAG->웹검색->고정 보류 문구 3단 폴백으로 자연 진입
```

## 그다음 코드 — 왜 이렇게 했는가

`_build_pregame_brief()`가 부르는 `_fetch_teamrank_data()`는 kbo-scraper 연결
실패 시 `HTTPException(502)`를 던진다 - `/api/pregame`에서는 의도된 동작이다
(팀 순위는 응답의 핵심 데이터라 조용히 폴백하지 않고 명확히 실패를 알림).
근데 `qna_service.py`가 이 함수를 캐시 미스 폴백 경로에서 그대로 재사용하면서,
`/qna`에 이미 있던 자체 3단 폴백(RAG→웹검색→고정 보류 문구) 로직에 도달하기도
전에 예외가 응답까지 뚫고 올라가는 새 출구가 생겼다.

바로 옆 줄의 `get_pregame_chunk()`(캐시 조회)와 `write_through_pregame_cache()`
(캐시 저장)는 각각 `rag_client.py`/`routers/pregame.py` 안에서 이미 실패를
삼키도록 만들어뒀는데, `_build_pregame_brief()` 호출 이 한 줄만 그 처리가 없어서
빠뜨린 것으로 확인됐다.

## 검증 결과

로컬에서 kbo-scraper를 내린 채 실제로 재현하고 수정 전/후를 비교했다:

- **수정 전**: `game_id`+`team_a`/`team_b`로 질문 시 3/3 502
  (`{"detail":"팀 순위 조회 실패: ConnectError"}`) 확인.
- **수정 후**: 같은 조건으로 3/3 200 정상 응답
  (`{"answer":"2026시즌 삼성은 현재 1위입니다.", ...}`, RAG 폴백으로 자연스럽게
  전환됨) 확인.
- **회귀 확인**: kbo-scraper를 다시 올린 상태에서 같은 질문 - 정상적으로 실시간
  조회되고 pgvector에 write-through 캐싱까지 되는 것 확인(기존 동작 그대로 유지).
- `uv run pytest -q` - 90 passed, 1 known-flaky(`test_summary_router.py`, 이번
  변경과 무관).
- `uv run ruff check .` - All checks passed!

## 아직 안 끝난 것 / 남은 위험

없음 - 완료 기준을 충족했고 회귀도 확인됨.
