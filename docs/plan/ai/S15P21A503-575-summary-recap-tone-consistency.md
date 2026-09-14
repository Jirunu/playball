# S15P21A503-575/576 — 사전 요약/사후 복기 LLM 생성 말투를 "~했다"체로 통일 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-575](https://ssafy.atlassian.net/browse/S15P21A503-575) (`/summary`), [S15P21A503-576](https://ssafy.atlassian.net/browse/S15P21A503-576) (`/recap`) — `relates to` 링크 |
| 브랜치 | `bugfix/S15P21A503-575-summary-recap-tone-consistency` (두 티켓을 같이 진행, 커밋은 분리) |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task 2개) |
| 완료 기준 | `/summary`의 `notable_facts`, `/recap`의 복기 문단 모두 모든 문장이 "~했다"/"~였다"/"~이다" 종결어미로 통일된다. "~습니다"체가 섞이면 감지해서 재생성한다. |

## 왜 이 작업이 필요한가

`/summary`(사전 요약)와 `/recap`(사후 복기)이 생성하는 문장들의 종결어미가
"~했다"체와 "~했습니다"체로 섞여서 나온다. 두 시스템 프롬프트
(`ai/server/.../summary_service.py`, `ai/kbo-scraper/boxscore_service.py`) 모두
문장 종결어미를 통일하라는 규칙이 없어서, LLM이 매 호출마다 임의로 하나를 고른다.

두 엔드포인트는 서로 다른 코드베이스(`ai/server` vs `ai/kbo-scraper`)에 있어
티켓을 분리했지만(같은 종류의 문제라 `relates to`로 연결), 같은 원인·같은 해법이라
한 브랜치에서 같이 진행한다(S15P21A503-550/-560과 같은 방식).

**`/qna`는 범위에서 제외한다**: 사용자 요청이 "사전 요약, 경기 후 복기" 두 곳으로
명시됐고, `/qna`는 대화형 챗봇이라 "~했다"체로 통일하면 오히려 딱딱하게 느껴질 수
있어 성격이 다르다.

## 현재 상태

- `ai/server/src/kbo_ai_server/services/summary_service.py`의 `_SYSTEM_PROMPT`:
  규칙 5까지만 있고 종결어미 규칙이 없다. `_call_gms()`가 금지 표현
  (`assert_no_banned_prediction_language`)만 검증하고 실패 시 `_generate_notable_facts()`가
  한 번 재시도 후 빈 리스트로 폴백한다(기존 패턴).
- `ai/kbo-scraper/boxscore_service.py`의 `_SYSTEM_PROMPT`: 규칙 4("문어체로
  자연스러운 3~5문장")까지만 있고 종결어미 규칙이 없다. `generate_recap()`은
  API를 한 번만 호출하고 재시도 로직이 없다. 실패 시 하드코딩된 폴백 문구
  ("GMS_API_KEY가 설정되지 않아 요약을 생성할 수 없습니다." 등)도 "~습니다"체다.

## 무엇을 할 것인가

### 1. `ai/server` (S15P21A503-575)

1. `ai/server/src/kbo_ai_server/guardrails/tone_filter.py` 신규 — 기존
   `prediction_filter.py`와 같은 패턴:
   ```python
   _POLITE_ENDING_PATTERN = re.compile(r"(습니다|ㅂ니다)")

   class PoliteToneDetected(ValueError): ...
   def contains_polite_tone(text: str) -> bool: ...
   def assert_consistent_tone(text: str) -> None: ...
   ```
2. `summary_service.py`의 `_SYSTEM_PROMPT`에 규칙 추가: 모든 문장은 "~했다"/
   "~였다"/"~이다" 종결어미로 통일하고 "~했습니다"/"~입니다" 등 격식체를 쓰지
   않는다(구체 예시 포함).
3. `_call_gms()`에서 기존 금지 표현 검증 다음에 `assert_consistent_tone()` 검증을
   추가한다. 위반 시 기존과 동일하게 `None`을 반환해 `_generate_notable_facts()`의
   기존 재시도(1회) → 실패 시 빈 리스트 폴백 흐름을 그대로 탄다(새 재시도 로직을
   추가하지 않는다 - 이미 있는 것을 재사용).
4. 단위 테스트(`test_summary_service.py`)에 "습니다체 생성 → 재시도 → 폴백"
   케이스를 기존 "금지 표현 감지" 테스트와 같은 형태로 추가한다.

### 2. `ai/kbo-scraper` (S15P21A503-576)

1. `boxscore_service.py`에 로컬 정규식 추가(다른 패키지라 `ai/server`의
   가드레일을 import하지 않는다 - 두 프로젝트는 별도 배포 단위):
   ```python
   _POLITE_ENDING_PATTERN = re.compile(r"(습니다|ㅂ니다)")
   ```
2. `_SYSTEM_PROMPT` 규칙 4에 종결어미 통일 규칙과 예시를 추가한다.
3. `generate_recap()`을 한 번 재시도하도록 바꾼다(현재는 단발 호출) — 응답에
   `_POLITE_ENDING_PATTERN`이 매칭되면 한 번 더 호출하고, 그래도 위반이면
   생성된 텍스트를 그대로 반환한다(치명적 오류가 아니라 문체 문제이므로,
   `/qna`처럼 완전히 보류하지 않고 최선의 결과를 낸다 - 이 부분은 아래
   "열린 질문" 참고).
4. 하드코딩된 폴백 문구 2개를 "~했다"체로 바꾼다:
   - "GMS_API_KEY가 설정되지 않아 요약을 생성할 수 없습니다." →
     "GMS_API_KEY가 설정되지 않아 요약을 생성할 수 없다."
   - "요약 생성에 실패했습니다 (빈 응답)." → "요약 생성에 실패했다 (빈 응답
     또는 말투 불일치)."
5. `ai/kbo-scraper`는 테스트 하니스가 없는 프로토타입이라(S15P21A503-573에서
   확인) 새 테스트를 추가하지 않는다. 실제 GMS 호출로 수동 검증한다.

## 검증

1. `ai/server`: `uv run pytest -q tests/test_summary_service.py` — 신규 케이스
   포함 통과. 전체 스위트 회귀 없는지 `uv run pytest -q`로 확인.
2. `ai/server`: `uv run ruff check .` — MR 직전 1회.
3. `ai/kbo-scraper`: 실제 박스스코어 데이터로 `generate_recap()`을 호출해
   생성된 문단의 모든 문장이 "~했다"체인지 육안 확인(여러 번 호출해 재현성 확인).
4. `ai/server`: 실제 `SummaryRequest` 샘플로 `generate_summary()`를 호출해
   `notable_facts`가 "~했다"체로 나오는지 육안 확인.

## 하지 않을 것

- `/qna`의 답변 말투는 건드리지 않는다(대화형이라 성격이 다름, 위 "왜 이
  작업이 필요한가" 참고).
- "~습니다"→"~다" 기계적 텍스트 치환(정규식 재작성)은 하지 않는다 — 한국어
  어미 변환은 예외가 많아 신뢰할 수 없다. LLM 재생성으로 해결한다.
- `ai/kbo-scraper`에 새 테스트 프레임워크를 도입하지 않는다.
- 격식체 감지 정규식을 "해요체"(-요, -네요 등)까지 확장하지 않는다 - 실제
  관찰된 문제는 "~습니다"체 혼입이므로 그 범위로 한정한다.

## 열린 질문

- `/recap`은 재시도 후에도 "습니다"체가 남으면 그대로 반환할지, 아니면
  `/qna`처럼 고정 문구로 폴백할지 — 계획서 초안은 "그대로 반환"(치명적이지
  않은 문체 문제이므로)으로 잡았다. 이견 있으면 알려달라.
