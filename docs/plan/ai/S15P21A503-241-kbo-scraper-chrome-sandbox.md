# S15P21A503-241 — kbo-scraper Selenium Chrome 옵션에 --no-sandbox 추가

- **티켓**: [S15P21A503-241](https://ssafy.atlassian.net/browse/S15P21A503-241)
- **브랜치**: `bugfix/S15P21A503-241-kbo-scraper-chrome-sandbox`
- **담당**: 박진우 (AI 파트)
- **완료 기준**: GPU 서버(Docker 컨테이너)에서 kbo-scraper의 크롤링 스크립트가 headless Chrome 기동 직후 죽지 않는다.

## 왜 이 작업이 필요한가

GPU 서버(Docker 컨테이너 환경)에서 크롤링을 돌려보니 headless Chrome이 기동 직후 죽었다. 원인은 `ChromeOptions`에 `--no-sandbox`가 없어서 컨테이너의 seccomp 제약으로 Chrome sandbox(user namespace 생성)가 차단되고 Chrome이 실행을 거부하는 것 — 컨테이너 자체의 격리(Docker)는 남아있고, Chrome 내부 샌드박스만 끄는 옵션이라 안전하다.

## 현재 상태

`grep`으로 확인한 결과 `ChromeOptions()`를 쓰는 파일이 **11개**다 — 티켓 설명에 적힌 9개(`schedule_server.py` + 8개)에 `kbo-team.py`, `kbo-history.py` 2개가 더 있다(티켓 작성 이후 추가된 파일로 보임). 전부 동일한 패턴(`--headless=new` + `--disable-gpu` + `--window-size`)이라 전부 같은 문제를 겪는다.

## 무엇을 할 것인가

11개 파일 전부에 `--no-sandbox`(샌드박스 비활성화)와 `--disable-dev-shm-usage`(컨테이너의 작은 `/dev/shm` 대응)를 추가한다.

- `kbo-defense-2026.py`, `kbo-hitter-2026.py`, `kbo-pitcher.py`, `kbo-runner-2026.py`, `kbo-hitvspit.py`, `kbo-teamrank.py`, `kbo-team.py`
- `kbo-hitvspit-update.py`, `kbo-history.py`, `kbo-ranking.py`
- `schedule_server.py`(들여쓰기만 다름, 함수 내부)

## 검증

1. `python -m py_compile`로 11개 파일 문법 확인
2. 로컬(Windows, 컨테이너 아님)에서 `schedule_server.py`를 재기동해 `--no-sandbox` 추가가 로컬 환경에서도 문제없이 Chrome을 띄우는지 확인(회귀 확인)
3. 실제 컨테이너(GPU 서버) 크래시 재현·해소는 이 세션에서 직접 확인 불가 — 사용자가 GPU 서버에서 재확인 필요(아래 남은 위험 참고)

## 하지 않을 것

- 9개 파일 각각의 나머지 크롤링 로직은 건드리지 않는다 — ChromeOptions 블록만 수정
