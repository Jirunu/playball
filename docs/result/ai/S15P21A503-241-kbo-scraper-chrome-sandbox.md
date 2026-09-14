# [S15P21A503-241] kbo-scraper Selenium Chrome 옵션에 --no-sandbox 추가 — 결과 문서

- **티켓**: [S15P21A503-241](https://ssafy.atlassian.net/browse/S15P21A503-241)
- **브랜치**: `bugfix/S15P21A503-241-kbo-scraper-chrome-sandbox`
- **계획 문서**: [plan/ai/S15P21A503-241-kbo-scraper-chrome-sandbox.md](../../plan/ai/S15P21A503-241-kbo-scraper-chrome-sandbox.md)
- **결과**: `ai/kbo-scraper`의 `ChromeOptions`를 쓰는 11개 파일 전부에 `--no-sandbox`/`--disable-dev-shm-usage` 추가

## 구조

```
ai/kbo-scraper/
  ├─ schedule_server.py
  ├─ kbo-defense-2026.py, kbo-hitter-2026.py, kbo-pitcher.py, kbo-runner-2026.py
  ├─ kbo-hitvspit.py, kbo-hitvspit-update.py
  ├─ kbo-teamrank.py, kbo-team.py, kbo-ranking.py, kbo-history.py
```
11개 파일 모두 같은 두 줄(`options.add_argument("--no-sandbox")`, `options.add_argument("--disable-dev-shm-usage")`)을 `--window-size` 다음, driver 생성 전에 추가했다. 티켓 설명엔 9개 파일만 적혀 있었는데, `grep`으로 실제 코드를 확인하니 `kbo-team.py`/`kbo-history.py` 2개가 더 있어서 같이 고쳤다.

## 코드

변경 자체는 기계적이다 — 파일마다 아래 두 줄만 추가했다.

```python
options.add_argument("--no-sandbox")
options.add_argument("--disable-dev-shm-usage")
```

- `--no-sandbox`: Chrome **내부** 샌드박스(user namespace 기반)만 끈다. Docker 컨테이너 자체의 격리(cgroup, namespace)는 그대로 유지되므로, 컨테이너라는 외부 격리막 안에서 Chrome 내부 격리 한 겹을 더 요구하지 않게 되는 것 — 컨테이너 보안이 없어지는 게 아니다.
- `--disable-dev-shm-usage`: 컨테이너의 기본 `/dev/shm` 용량이 작아서 Chrome이 공유메모리 부족으로 죽는 걸 막는다(디스크를 대신 쓰게 함).

## 검증 결과

1. `python -m py_compile *.py`로 11개 파일 문법 확인 — 통과.
2. 로컬(Windows, 컨테이너 아님)에서 `schedule_server.py`를 재기동해 `GET /schedule-today` 호출 → 200 OK, Chrome 정상 기동 확인 — 옵션 추가가 비-컨테이너 환경(로컬 개발)에서 회귀를 만들지 않음을 확인.
3. **실제 GPU 서버(Docker 컨테이너) 크래시 재현·해소는 이 세션에서 직접 확인하지 못했다** — 로컬 Windows 환경은애초에 문제가 재현되지 않는 환경이라(컨테이너가 아니므로), 진짜 검증은 GPU 서버에서 다시 크롤링을 돌려봐야 한다.

## 아직 안 끝난 것 / 남은 위험

- **GPU 서버에서의 실제 재검증 필요** — 이 수정이 실제로 컨테이너 크래시를 해소하는지는 GPU 서버에서 크롤링 스크립트를 다시 돌려봐야 확정된다. (참고: 사용자가 이후 세션에서 "GPU 서버에 매일 크롤링+임베딩 데몬을 돌리고 있다"고 보고했는데, 이게 이 수정 이전인지 이후인지, 혹은 다른 방식으로 우회했는지는 확인되지 않았다.)
