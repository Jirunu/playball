# S15P21A503-499 — 경기 결과 요약 엔드포인트 신설 (결과)

- **티켓**: [S15P21A503-499](https://ssafy.atlassian.net/browse/S15P21A503-499) — `[AI] 경기 결과 요약 엔드포인트 신설`
- **브랜치**: `feature/S15P21A503-498-schedule-endpoint` (이어서 작업, 파일이 -498과 완전히 분리돼 있어 커밋은 따로 함)
- **계획 문서**: [plan/ai/S15P21A503-499-recap-endpoint.md](../../plan/ai/S15P21A503-499-recap-endpoint.md)
- **결과**: `ai/server`에 `POST /api/recap`을 신설해 `kbo-scraper`의 박스스코어 조회
  (`GET /boxscore`)와 복기 생성(`POST /recap`) 2단계를 한 번의 호출로 묶었다.
  `kbo-scraper`의 `generate_recap()`이 실패 시 안내 문구를 200으로 반환하는
  문제를, 알려진 실패 문구 3종을 감지해 `502`로 변환하는 방식으로 해결했다 —
  BE가 실패 안내 문구를 `ai_contents`에 영구 저장하는 사고를 막는다.

## 구조 — 무엇이 생겼는지

```
ai/server/src/kbo_ai_server/models/recap.py
  └─ RecapRequest, RecapResponse         신규 요청/응답 모델
ai/server/src/kbo_ai_server/routers/recap.py
  └─ create_recap()                      POST /api/recap 신규
  └─ _is_failure_summary()               알려진 실패 문구 3종 감지
ai/server/src/kbo_ai_server/main.py
  └─ recap.router 등록
ai/server/tests/test_recap_router.py
  └─ 정상 케이스, 실패 문구 3종 502 변환, boxscore/recap 호출 자체 실패 502  (6개)
```

## 왜 이렇게 했는가

`kbo-scraper`의 `generate_recap()`은 `ai/CLAUDE.md`의 "실패해도 서비스가 죽지
않도록" 원칙에 따라 예외를 던지지 않고 안내 문구(`"GMS_API_KEY가 설정되지
않아..."`, `"요약 생성에 실패했습니다 (빈 응답)."`, `"요약 생성 실패: {e}"`)를
200으로 반환하도록 설계돼 있다. 그런데 이 티켓의 완료 기준은 정반대를 요구한다 —
BE가 응답을 `ai_contents`에 그대로 영구 저장하기 때문에, 실패를 성공처럼
저장해버리면 안내 문구가 진짜 복기인 것처럼 영원히 남는다.

`kbo-scraper` 쪽 함수를 고쳐서 예외를 던지게 바꾸는 방법도 검토했지만(계획서
"열린 질문" 참고), 그 endpoint(`/recap`)는 이미 동작 중이고 이번 티켓 범위는
`ai/server`에 새 엔드포인트를 추가하는 것뿐이라 최소 변경 원칙에 따라 보류했다.
대신 `ai/server`의 새 래퍼가 응답 문자열이 알려진 실패 접두사로 시작하는지
검사해서 `502`로 바꿔주는 방식을 택했다 — 결합도가 다소 높다는 트레이드오프는
있지만(문구가 바뀌면 감지가 깨짐), 기존 코드를 건드리지 않고 이번 요구사항을
만족시키는 가장 좁은 범위의 변경이다.

## 검증 결과

- `uv run pytest -q tests/test_recap_router.py` — **6 passed**.
- `uv run pytest -q`(전체 스위트) — **74 passed, 1 known-flaky**
  (`test_summary_router.py::test_summary_endpoint_returns_expected_schema`, 실제 LLM
  호출 테스트, `/recap`과 무관, 이전부터 있던 플레이키).
- **실측 검증**: 로컬 `ai/server`+`kbo-scraper`(+실제 `GMS_API_KEY`) 기동 후
  `POST /api/recap`을 실제 완료된 경기(2026-09-09, SSG 1 : 0 두산)로 호출:
  ```json
  {"summary": "잠실에서 열린 두산과 SSG의 경기에서 SSG는 1점을 기록하며
  승리하였다. 3회초, 박성한이 2사 2루 상황에서 우전 안타를 쳐 결승타를
  올렸고, 이어 2회초에는 김재환이 2루타로 좋은 활약을 펼쳤다. 두산은
  3회말에 조수행이 더블 플레이를 성공시키며 수비에서의 모습을 보였으나,
  경기의 흐름은 SSG에게로 기울었다. 결국 SSG가 한 점을 지키며 경기를
  마무리했다."}
  ```
  실제 박스스코어 사실(결승타·2루타·병살타)이 정확히 반영됨을 확인.

## 아직 안 끝난 것 / 남은 위험

- **실패 문구 감지가 문자열 접두사 매칭에 의존한다.** `kbo-scraper`의
  `generate_recap()`이 반환하는 안내 문구가 나중에 바뀌면(문구 수정 등) 이
  감지가 조용히 깨져서 실패가 다시 200으로 새어나갈 수 있다. 더 견고한 방법은
  `kbo-scraper` 쪽이 예외를 던지도록 바꾸는 것인데, 이번 티켓 범위 밖으로
  남겨뒀다 — 두 서비스의 실패 신호 계약이 명시적이지 않다는 것 자체가 구조적
  위험으로 남는다.
- 뉴스 결합 미구현(`ai/CLAUDE.md` 5단계 파이프라인 2~5번) — 여전히 박스스코어
  사실만 근거로 한다. 이번 티켓 범위 밖.
- 호출 트리거 시점(경기 종료 감지)은 BE 몫, 설계 안 됨.
- 캐싱 없음 — 매 호출마다 `kbo-scraper`의 Playwright 렌더링(`/boxscore`, 몇 초
  소요)과 LLM 호출을 새로 한다.
