# kbo-scraper (Python)

KBO 공식 웹사이트에서 경기 일정/결과/박스스코어와 각종 통산 기록을 가져오는 Python 스크립트
모음. 원래 Kotlin/Spring Boot 앱이었으나, 개발용 통합 대시보드 구성 과정에서 Python으로
대체하고 Kotlin 앱은 삭제했다 (2026-08-31).

## ⚠️ 주의사항

1. **저작권/데이터 소유권**: 수집한 데이터의 모든 권리는 KBO(한국야구위원회)에 있다.
2. **상업적 이용 불가**.
3. **서버 부하 방지**: 과도한 요청으로 KBO 서버에 부하를 주지 않도록 주의. 로컬/제한된
   환경에서만 실행.

## 구성

### 실시간 서버 (개발용 대시보드가 사용)

- `schedule_server.py` — 경기 일정/결과를 실시간 조회 (`http://localhost:8020`).
  (연,월) 단위 캐싱. `/schedule-today`, `/schedule-latest-result`, `/schedule/{date}`,
  `/boxscore`, `/recap` 제공. `static/schedule.html`이 UI.
- `boxscore_service.py` — 박스스코어(결승타/홈런/3루타/2루타/실책/병살타, 팀·이닝 구분)를
  Playwright로 스크래핑하고, GMS로 AI 복기 요약을 생성한다. 원리는
  [`docs/box-score-data-source.md`](./docs/box-score-data-source.md) 참고 — KBO의 내부
  (비공식) API를 실제 브라우저 렌더링을 통해 네트워크 레벨에서 가로채는 방식이라 Selenium이
  아니라 Playwright를 쓴다.

### 배치 수집 스크립트 (통산 기록, `ai/dataset/`에 저장)

`ai/kbo-chatbot`의 RAG 데이터셋용. 실행 방법은 각 파일 상단 docstring 참고.

- `kbo-hitter-2026.py`, `kbo-pitcher.py`, `kbo-defense-2026.py`, `kbo-runner-2026.py` —
  선수 개인 기록(타자/투수/수비/주루)
- `kbo-team.py` — 팀 단위 집계 기록 (`historical` 인자로 2000-2025 전체, 인자 없으면 2026만)
- `kbo_teamrank.py` — 팀 순위(승/패/게임차/최근10경기 등). `schedule_server.py`의
  `GET /teamrank`가 이 모듈의 `collect_current_season()`을 호출해 실시간으로 서빙한다
  (S15P21A503-429).
- `kbo-hitvspit.py` — 투수 vs 타자 맞대결 전적. 조합이 매우 많아(투수 350명 x 타자 329명)
  구단 코드를 인자로 받아 병렬 실행하도록 만들어졌다 (`python kbo-hitvspit.py HT` 식으로
  10개 구단 동시 실행).

이 스크립트들의 출력을 2000-2025(고정) + 2026(매번 갱신)으로 합치는 병합 스크립트는
`ai/dataset/merge_*.py`에 있다.

## 실행

```bash
pip install -r requirements.txt  # 아직 없으면 selenium, beautifulsoup4, playwright, fastapi, uvicorn, openai, python-dotenv
python -m playwright install chromium  # boxscore_service.py용, 최초 1회만

python schedule_server.py  # http://localhost:8020
```

환경변수(`GMS_API_KEY` 등)는 `ai/.env` 공유 파일을 읽는다 (`ai/CLAUDE.md` 참고).
