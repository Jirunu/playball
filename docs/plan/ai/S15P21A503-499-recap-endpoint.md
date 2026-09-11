# S15P21A503-499 — 경기 결과 요약 엔드포인트 신설 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-499](https://ssafy.atlassian.net/browse/S15P21A503-499) |
| 제목 | [AI] 경기 결과 요약 엔드포인트 신설 |
| 브랜치 | `feature/S15P21A503-498-schedule-endpoint` (이어서 작업, -498과 파일이 완전히 분리돼 있어 커밋은 따로 한다) |
| 담당 | 박진우 (BE 조은진이 만들어 배정) |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준(티켓 원문) | 요약 문장이 온다. 요약을 만들 수 없으면 실패로 응답한다 — 안내 문구를 성공 응답으로 내려보내지 않는다(그대로 저장되어 영구히 남는다). |

## 왜 이 작업이 필요한가

`kbo-scraper`에 박스스코어 조회(`GET /boxscore`)와 복기 생성(`POST /recap`) 2단계
흐름이 이미 있지만, [S15P21A503-485](https://ssafy.atlassian.net/browse/S15P21A503-485)로
BE가 `kbo-scraper`에 직접 접근할 수 없게 됐다. 또한 BE 티켓 원문이 지적하듯
지금 구조는 BE가 박스스코어를 받아서 다시 그대로 돌려보내야 하는 불편한 2단계라,
한 번의 호출로 묶어야 한다.

**더 중요한 문제**: `kbo-scraper`의 `generate_recap()`(`boxscore_service.py`)은
실패해도 예외를 던지지 않고 **에러 안내 문구를 200 정상 응답으로 반환**한다:

```python
if not api_key:
    return "GMS_API_KEY가 설정되지 않아 요약을 생성할 수 없습니다."
...
except Exception as e:
    return f"요약 생성 실패: {e}"
```

`kbo-scraper` 자체는 "서비스가 안 죽는 게 우선"이라는 원칙(`ai/CLAUDE.md`) 때문에
의도적으로 이렇게 설계됐다. 문제는 BE가 이 응답을 `ai_contents.content`에
**그대로 영구 저장**한다는 것 — 저 안내 문구가 사용자에게 진짜 복기인 것처럼
영원히 남는다. 그래서 이 티켓의 완료 기준이 "실패 시 실패 응답(비-200)"을
명시적으로 요구한다.

## 현재 상태

- `kbo-scraper`: `GET /boxscore?game_date&away_team&home_team&away_score&home_score`
  → 박스스코어 dict. `POST /recap`(body: 그 dict) → `{"summary": "..."}`.
- `ai/server`에는 이 둘을 감싸는 엔드포인트가 없다.

## 무엇을 할 것인가

### 1. `ai/server`에 `POST /api/recap` 신설

```
POST /api/recap
Body: {
  "game_date": "2026-09-10",
  "away_team": "SSG",
  "home_team": "두산",
  "away_score": 1,
  "home_score": 0
}
```

응답 (200):
```json
{ "summary": "SSG가 두산 원정에서 1-0으로 승리했다. ..." }
```

- 새 라우터 `ai/server/src/kbo_ai_server/routers/recap.py`, 새 모델
  `ai/server/src/kbo_ai_server/models/recap.py` (기존 패턴 그대로).
- 내부에서 `kbo-scraper`의 `GET /boxscore` → `POST /recap`을 순서대로 호출한다
  (`settings.kbo_scraper_base_url` 재사용).
- `/boxscore`·`/recap` 호출 자체가 실패(`httpx.HTTPError`, kbo-scraper가 502를
  주는 경우 포함)하면 그대로 `502`.
- **핵심**: `/recap` 응답의 `summary`가 `kbo-scraper`의 알려진 실패 안내 문구
  (`"GMS_API_KEY가 설정되지 않아..."`, `"요약 생성에 실패했습니다 (빈 응답)."`,
  `"요약 생성 실패:"`로 시작하는 문자열) 중 하나와 일치하면, 이것도 **200이
  아니라 `502`로 변환해서** BE에 내려준다. `kbo-scraper` 쪽 코드(`generate_recap`)는
  건드리지 않는다 — 그쪽은 "서비스가 안 죽는다" 원칙에 맞게 의도적으로 설계된
  것이고, 이번 티켓 범위는 `ai/server`에 새 엔드포인트를 추가하는 것뿐이다.

### 2. 테스트

- `test_recap_router.py` 신설: 정상 케이스, 박스스코어 조회 실패(502), 복기 생성
  실패 안내 문구 3종 각각이 502로 변환되는지, 실제 정상 요약은 그대로 200으로
  통과하는지.

## 검증

1. 단위 테스트로 정상/각 실패 케이스 확인.
2. 로컬에서 실제 `GET /api/pregame`처럼 `POST /api/recap`을 실제 경기로 호출해
   정상 요약이 나오는지 확인(가능하면 - GMS_API_KEY 필요).

## 하지 않을 것

- `kbo-scraper`의 `generate_recap()`/`post_recap()` 코드는 수정하지 않는다 —
  실패 문자열 감지는 `ai/server` 쪽에서만 한다(범위를 좁게 유지).
- 뉴스 결합(`ai/CLAUDE.md`의 5단계 파이프라인 2~5번)은 이번 범위 밖 — 여전히
  박스스코어 사실만 근거로 한다.
- 호출 트리거 시점(경기 종료 감지) 설계는 BE 몫, 이번 티켓 범위 밖.
- 캐싱을 추가하지 않는다.

## 열린 질문

없음 — 실패 문자열 매칭이 다소 결합도 높은 방식이라는 점은 알고 있으나, 이번
범위(새 엔드포인트 추가)에서 kbo-scraper 쪽 코드까지 바꾸는 것은 과하다고 판단.
결과 문서에 트레이드오프로 남긴다.
