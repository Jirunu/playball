# S15P21A503-507 — scraper 이미지에 kbo_teamrank 모듈 누락 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-507](https://ssafy.atlassian.net/browse/S15P21A503-507) |
| 제목 | scraper 이미지에 kbo_teamrank 모듈 누락 수정 |
| 브랜치 | `fix/S15P21A503-507-scraper-teamrank-module` |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2 — [DEV] 개발 관련 기본 세팅 준비](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| 우선순위 | High — `/api/pregame`이 배포 환경에서 동작하지 못한다 |
| 완료 기준 | 재빌드한 이미지에서 `/teamrank`가 응답하고 `kbo_teamrank` import 오류가 발생하지 않으며 infra CI가 통과한다. |

## 왜 이 작업이 필요한가

`ai/kbo-scraper/Dockerfile`이 파이썬 파일을 **이름으로 나열해서** COPY한다.

```dockerfile
COPY schedule_server.py boxscore_service.py ./
```

이 Dockerfile은 S15P21A503-398에서 작성됐다. 그 뒤 S15P21A503-429가 `/teamrank` 엔드포인트와
`kbo_teamrank.py`를 추가했는데, **COPY 목록이 갱신되지 않았다.**

`schedule_server.py:208`이 이 모듈을 import한다.

```python
from kbo_teamrank import collect_current_season
```

모듈이 이미지에 없으므로 배포된 scraper에서 `/teamrank`가 동작하지 못한다.

### EC2에서 확인한 증상

S15P21A503-485로 AI→scraper 통신을 연 뒤 실제로 확인한 결과다.

```
# scraper 로그
172.25.0.3 - "GET /teamrank HTTP/1.1" 404 Not Found

# AI 응답
HTTP 502  {"detail":"팀 순위 조회 실패: HTTPStatusError"}
```

현재 배포된 이미지는 429 이전에 빌드된 것이라 `/teamrank` 라우트 자체가 없어 404다.
**최신 코드로 재빌드하면 라우트는 생기지만 `kbo_teamrank` 가 없어 다시 실패한다.**
그래서 재빌드 전에 이 누락을 먼저 고쳐야 한다.

⚠️ **정정(구현 중 확인)**: 이때 나오는 것은 500 이 아니라 **502** 다. import 가 모듈
최상단이 아니라 `_get_teamrank()` 함수 안의 지연 import(`:208`)이고, `@app.get("/teamrank")`
핸들러가 `except Exception` 으로 감싸 `HTTPException(502)` 로 바꾸기 때문이다. **지금 AI 가
보는 502 와 상태 코드가 같아서** 고쳤는지 여부를 코드로 구분할 수 없다 — `detail` 문구를
봐야 한다.

## 현재 상태

로컬 모듈 의존 그래프를 확인했다. `kbo_teamrank.py`만 추가하면 닫힌다.

| 파일 | import하는 로컬 모듈 | 이미지 포함 |
|---|---|---|
| `schedule_server.py` | `boxscore_service`, **`kbo_teamrank`** | 포함 / **누락** |
| `boxscore_service.py` | 없음 | 포함 |
| `kbo_teamrank.py` | 없음 | **누락** |

`ai/kbo-scraper/`에는 `kbo-*.py` 형태의 일회성 수집 스크립트가 9개 더 있다. 이들은 서버가
import하지 않으므로 이미지에 넣을 이유가 없다.

## 무엇을 할 것인가

### 1. `ai/kbo-scraper/Dockerfile` COPY 목록에 모듈 추가

```dockerfile
COPY schedule_server.py boxscore_service.py kbo_teamrank.py ./
```

### 2. 🔴 `/dataset` 디렉터리 생성 — 검증 중 발견해 추가했다

**COPY 한 줄로는 끝나지 않았다.** 모듈을 넣고 import 해 보니 다른 이유로 죽었다.

```
PermissionError: [Errno 13] Permission denied: '/dataset'
  File "/app/kbo_teamrank.py", line 44, in <module>
    DATASET_DIR.mkdir(parents=True, exist_ok=True)
```

`kbo_teamrank.py:43-44` 가 **모듈 최상단에서** 디렉터리를 만든다.

```python
DATASET_DIR = Path(__file__).resolve().parent.parent / "dataset"
DATASET_DIR.mkdir(parents=True, exist_ok=True)
```

저장소에서는 `ai/kbo-scraper/kbo_teamrank.py` → `parent.parent` 가 `ai/` 라 `ai/dataset` 이다.
**이미지에서는 파일이 `/app` 에 있어 `parent.parent` 가 `/` 이므로 `/dataset` 이 된다.**
컨테이너는 비루트 `app` 으로 돌고(`USER app`) 루트에 디렉터리를 만들 권한이 없다.

```dockerfile
RUN addgroup --system app     && adduser --system --ingroup app --home /app app     && mkdir -p /dataset     && chown -R app:app /app /ms-playwright /dataset
```

**볼륨을 붙이지 않는다.** `/teamrank` 가 부르는 `collect_current_season()` 은 이 디렉터리를
쓰지 않는다 — `DATASET_DIR` 을 실제로 쓰는 곳은 일괄 수집 함수 둘(`:277`·`:297`)뿐이고
서버 경로가 아니다. 최상단 `mkdir` 을 통과시키는 것이 목적이다.

그 외 변경은 없다. 파이썬 코드는 손대지 않았다.

## 검증

1. `docker build -t kbo-scraper:507-test ai/kbo-scraper` → 빌드 성공.
2. 이미지 안에서 모듈 import를 확인한다
   → `python -c "import kbo_teamrank; print(kbo_teamrank.collect_current_season)"`가 성공.
3. `schedule_server`를 import해 `/teamrank` 라우트가 등록되는지 확인한다
   → FastAPI 앱의 route 목록에 `/teamrank`가 있어야 한다.
4. 컨테이너를 띄워 `/docs`가 200인지 확인한다 (헬스체크 경로).
5. `bash infra/jenkins/run-ci.sh infra` → exit 0.
6. MR 직전 루트 `pnpm lint`·`pnpm typecheck`를 각각 한 번 실행한다.

`/teamrank`의 실제 응답은 Selenium 크롤링이 필요해 로컬에서 확인하지 않는다. 라우트 등록과
모듈 import까지가 이 티켓의 검증 범위이며, 실제 데이터 조회는 EC2 재배포 후 확인한다.

## 하지 않을 것

- **`COPY . .` 방식으로 바꾸지 않는다.** 파일 나열이 반복 누락을 부르는 구조라는 점은
  사실이지만, `.dockerignore` 규칙을 다시 설계해야 하고 실수 시 불필요한 파일이 들어간다.
  담당자와 방식을 논의한 뒤 별도 티켓으로 다룬다(아래 열린 질문).
- `kbo-*.py` 일회성 스크립트를 이미지에 추가하지 않는다.
- `schedule_server.py`·`kbo_teamrank.py`의 코드를 수정하지 않는다. AI 파트 영역이고 버그는
  Dockerfile에 있다.
- `/teamrank`의 캐시 TTL·타임아웃을 조정하지 않는다.
- EC2에서 이미지를 재빌드하지 않는다. 저장소 변경까지만 하고 절차를 결과 문서에 남긴다.

## 열린 질문

**Q1. 파일 나열 방식을 언제 손볼까?**

이번 사고의 근본 원인은 "필요한 파일을 이름으로 나열"하는 구조다. 앞으로 서버가 import하는
모듈이 늘어나면 같은 누락이 반복된다.

`COPY . .` + `.dockerignore`로 `kbo-*.py`를 배제하는 방식이 대안이지만, 이 티켓은 High
우선순위의 장애 수정이라 범위를 최소로 유지했다. 별도 티켓으로 다루는 것을 권한다.
