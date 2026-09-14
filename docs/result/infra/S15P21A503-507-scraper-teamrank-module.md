# S15P21A503-507 — scraper 이미지에 kbo_teamrank 모듈 누락 수정 (결과)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-507](https://ssafy.atlassian.net/browse/S15P21A503-507) |
| 브랜치 | `fix/S15P21A503-507-scraper-teamrank-module` (`develop` `c6cdf9f` 기준) |
| 계획서 | [`S15P21A503-507-scraper-teamrank-module.md`](../../plan/infra/S15P21A503-507-scraper-teamrank-module.md) |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |

**한 줄 결과**: 배포 이미지에서 `/teamrank` 가 동작한다. **계획했던 COPY 한 줄로는 끝나지
않았고**, 검증 중 발견한 두 번째 원인(`/dataset` 권한)까지 고쳐서 로컬 컨테이너로 실제 순위
데이터 응답까지 확인했다.

---

## §0. 개념 — 이 문서에 계속 나오는 것

| 말 | 뜻 |
|---|---|
| **kbo-scraper** | KBO 공식 사이트를 크롤링해 일정·박스스코어·순위를 주는 FastAPI 서버 (`ai/kbo-scraper`, 8020) |
| **`/teamrank`** | 팀 순위·팀간 승패표 엔드포인트. `ai/server` 의 `GET /api/pregame` 이 실시간으로 호출한다 |
| **모듈 최상단 실행** | 파이썬 파일에서 함수 밖에 놓인 코드. `import` 하는 순간 실행된다 |
| **지연 import** | 함수 안에 쓴 `import`. 그 함수를 부를 때 비로소 실행된다 |

---

## §1. 무엇이 잘못돼 있었나

### 1-1. 티켓 세 개가 이어져 만든 문제

```text
-398  scraper Dockerfile 작성
        COPY schedule_server.py boxscore_service.py ./      ← 파일을 이름으로 나열
          ↓
-429  /teamrank 엔드포인트와 kbo_teamrank.py 추가
        COPY 목록은 갱신하지 않음                            ← 어긋남 발생
          ↓
-485  AI → scraper 통신망 개통
        비로소 이 경로가 호출되기 시작                        ← 문제가 드러남
```

`-485` 로 통신이 열리기 전에는 **아무도 `/teamrank` 를 부르지 않아** 드러나지 않았다.

### 1-2. EC2 증상

```text
scraper 로그:  "GET /teamrank HTTP/1.1" 404 Not Found
AI 응답:       HTTP 502  {"detail":"팀 순위 조회 실패: HTTPStatusError"}
```

404 인 이유는 **배포된 이미지가 `-429` 이전 빌드라 라우트 자체가 없어서**다.

---

## §2. 구조 — 무엇을 건드렸나

`ai/kbo-scraper/Dockerfile` **한 파일**이다. 파이썬 코드는 손대지 않았다.

```text
ai/kbo-scraper/Dockerfile
  ├─ COPY 목록에 kbo_teamrank.py 추가        ← 계획했던 것
  └─ /dataset 생성 + app 소유권 부여          ← 검증 중 발견해 추가
```

### 2-1. 의존 그래프 — 왜 파일 하나면 닫히는가

| 파일 | import 하는 로컬 모듈 | 수정 전 이미지 |
|---|---|---|
| `schedule_server.py` | `boxscore_service`, **`kbo_teamrank`** | 포함 / **누락** |
| `boxscore_service.py` | 없음 | 포함 |
| `kbo_teamrank.py` | 없음 | **누락** |

같은 폴더의 `kbo-*.py` 일회성 수집 스크립트 9개는 서버가 import 하지 않으므로 넣지 않았다.

---

## §3. 코드 — 무엇을 왜 그렇게

### 3-1. COPY 목록에 모듈 추가

```diff
- COPY schedule_server.py boxscore_service.py ./
+ COPY schedule_server.py boxscore_service.py kbo_teamrank.py ./
```

### 3-2. 🔴 `/dataset` 생성 — 계획에 없던 두 번째 원인

모듈을 넣고 import 해 보니 **다른 이유로 죽었다.**

```text
PermissionError: [Errno 13] Permission denied: '/dataset'
  File "/app/kbo_teamrank.py", line 44, in <module>
    DATASET_DIR.mkdir(parents=True, exist_ok=True)
```

`kbo_teamrank.py:43-44` 가 **모듈 최상단에서** 디렉터리를 만든다.

```python
DATASET_DIR = Path(__file__).resolve().parent.parent / "dataset"
DATASET_DIR.mkdir(parents=True, exist_ok=True)
```

**경로가 저장소와 이미지에서 다르다.**

| | 파일 위치 | `parent.parent` | `DATASET_DIR` |
|---|---|---|---|
| 저장소 | `ai/kbo-scraper/kbo_teamrank.py` | `ai/` | `ai/dataset` ✅ |
| 이미지 | `/app/kbo_teamrank.py` | `/` | **`/dataset`** ❌ |

컨테이너는 비루트 `app` 으로 돌고(`USER app`), Dockerfile 이 `chown` 하는 것은 `/app` 과
`/ms-playwright` 뿐이라 루트에 디렉터리를 만들 수 없다.

```dockerfile
RUN addgroup --system app \
    && adduser --system --ingroup app --home /app app \
    && mkdir -p /dataset \
    && chown -R app:app /app /ms-playwright /dataset
```

**볼륨을 붙이지 않았다.** `/teamrank` 가 부르는 `collect_current_season()` 은 이 디렉터리를
전혀 쓰지 않는다 — `DATASET_DIR` 을 실제로 읽고 쓰는 곳은 일괄 수집 함수 둘(`:277`·`:297`)
뿐이고 서버 경로가 아니다. 최상단 `mkdir` 을 통과시키는 것이 목적이므로 컨테이너 안 디렉터리로
충분하다.

### 3-3. 계획서의 증상 서술을 정정했다

계획서는 *"재빌드하면 `kbo_teamrank` 가 없어 **500**(`ModuleNotFoundError`)"* 이라고 적었으나
**실제로는 502** 다.

```python
def _get_teamrank():
    from kbo_teamrank import collect_current_season   # :208 — 함수 안의 지연 import

@app.get("/teamrank")
def get_teamrank():
    try:
        return _get_teamrank()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"팀 순위 조회 실패: {e}")
```

import 가 모듈 최상단이 아니라 함수 안이라 **서버는 정상 기동하고 라우트도 등록된다.**
실패는 요청이 들어올 때 나고, 핸들러가 `Exception` 을 잡아 502 로 바꾼다.

⚠️ **지금 AI 가 보는 것도 502 라서 상태 코드로는 고쳤는지 구분할 수 없다.** `detail` 문구를
봐야 한다 (`HTTPStatusError` → 정상 응답).

---

## §4. 검증 결과

계획서 §검증의 6단계를 그대로 밟았다.

| # | 단계 | 결과 |
|---|---|---|
| 1 | `docker build -t kbo-scraper:507-test ai/kbo-scraper` | ✅ 성공 |
| 2 | 이미지 안 파일 확인 | ✅ `/app/kbo_teamrank.py` 존재 |
| 3 | `python -c "import kbo_teamrank"` | ✅ **1차 실패(PermissionError) → §3-2 수정 후 통과** |
| 4 | `/teamrank` 라우트 등록 | ✅ 13개 라우트에 포함 |
| 5 | 컨테이너 `/docs` | ✅ 200 |
| 6 | `bash infra/jenkins/run-ci.sh infra` | ✅ exit 0 (compose config 6종 + shellcheck 6종) |

### 4-1. 계획 범위를 넘어 실제 데이터까지 확인됐다

계획서는 *"`/teamrank` 의 실제 응답은 Selenium 크롤링이 필요해 로컬에서 확인하지 않는다"*
고 적었으나, 컨테이너에서 **실제로 응답했다.**

```json
{"season":2026,"category":"team_rank","count":10,
 "teams":[{"rank":"1","team":"KT","g":"121","w":"72","l":"46","d":"3","wpct":"0.610",
           "gb":"0","last10":"6승0무4패","streak":"3승","home":"37-1-21","away":"35-2-25"},
          {"rank":"2","team":"삼성", ...}]}
```

10개 구단이 모두 왔고 팀간 승패표(`head_to_head`)도 함께 왔다. **완료 기준을 충족한다.**

### 4-2. 실행하지 않은 것

- 루트 `pnpm lint`·`pnpm typecheck` — **변경이 Dockerfile 한 개뿐이라 대상이 아니다.**
  TypeScript·Node 코드를 건드리지 않았다. 계획서는 실행하라고 적었으나 범위에 맞지 않는다
- EC2 재배포 — §5 참고

---

## §5. 아직 안 끝난 것 / 남은 위험

* 🔴 **EC2 재배포가 남았다.** 저장소 수정만으로는 배포된 이미지가 바뀌지 않는다.
  `Jenkinsfile.ai.cd` 로 scraper 이미지를 재빌드·재배포해야 `/teamrank` 404 가 풀린다.
  배포 후 확인할 것은 **상태 코드가 아니라 응답 본문**이다 — 실패해도 502 라서 코드만으로는
  구분되지 않는다 (§3-3)
* **근본 원인은 그대로다.** Dockerfile 이 필요한 파일을 **이름으로 나열**하는 구조라,
  서버가 import 하는 모듈이 늘면 같은 누락이 반복된다. 계획서 §열린 질문의 Q1 이며
  별도 티켓이 필요하다
* **`-508`(FE 배포 번들 백지)과 같은 부류다.** 손으로 유지하는 목록이 어긋나도
  빌드·CI·헬스체크가 전부 통과한다. FE 는 `.env.example` ↔ `Dockerfile` ARG,
  이쪽은 소스 파일 ↔ `COPY` 목록이다. **두 곳 다 자동 대조 장치가 없다**
* **`ai/dataset` 경로 가정이 이미지에서 깨진다는 것 자체는 남아 있다.** 이번엔
  `/dataset` 을 만들어 우회했지만, 일괄 수집 함수(`:277`·`:297`)를 컨테이너에서 돌리면
  결과물이 컨테이너와 함께 사라진다. 서버 경로가 아니라 지금은 문제가 되지 않는다
* **CI 가 이 결함을 잡지 못한다.** `run-ci.sh infra` 는 compose 문법과 shellcheck 만 본다.
  이미지를 빌드해 모듈 import 를 확인하는 단계가 없다
