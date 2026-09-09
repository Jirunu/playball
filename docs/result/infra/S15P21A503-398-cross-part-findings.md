# S15P21A503-398 — 네트워크 구성 중 발견한 타 파트 확인 요청 사항

| 항목 | 내용 |
|---|---|
| 출처 티켓 | [S15P21A503-398](https://ssafy.atlassian.net/browse/S15P21A503-398) — kbo-scraper 컨테이너 통신 통로 구성 |
| 작성 배경 | 인프라 파트에서 컨테이너·네트워크를 구성하며 기존 코드와 대조하다 발견한 사항 |
| 성격 | **인프라 파트가 코드를 고치지 않는다.** 각 항목의 담당 파트가 판단해야 하는 내용이라 공유용으로 기록만 한다 |
| 검증 환경 | 로컬 Docker 29.6.2 (linux/x86_64), 이미지 `kbo-scraper:local-test` (3.59GB) |

> 이 티켓에서 인프라가 담당한 범위는 Dockerfile, Compose 서비스, external 네트워크 분리,
> 배포 문서다. `schedule_server.py`·`boxscore_service.py`의 크롤링 로직과 BE 설정 스키마는
> 다른 담당자의 영역이라 손대지 않았다.

---

## ① Selenium은 컨테이너 안 Chromium을 정상적으로 찾는다 — 단, 초기화마다 외부 요청을 시도한다

**담당**: AI 파트 (`ai/kbo-scraper/schedule_server.py`) + 인프라 (`Dockerfile`)

코드는 브라우저 경로를 지정하지 않는다.

```python
# ai/kbo-scraper/schedule_server.py:50,56
options = webdriver.ChromeOptions()          # binary_location 미지정
_driver = webdriver.Chrome(options=options)  # Service(executable_path=...) 미지정
```

이미지에도 `CHROME_BIN`이 없다. Playwright만 `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`로
경로가 고정되어 있다.

### 실제로 띄워 본 결과 — 실패하지 않는다

`_get_driver()`와 동일한 인자로 컨테이너 안에서 드라이버를 생성해 확인했다.

| 조건 | 결과 | 소요 |
|---|---|---|
| 네트워크 연결 | 성공 | 2.0초 |
| `--network none` | 성공 | 6.0초 |

이미지 안 버전은 apt로 설치된 한 쌍이 정확히 일치하고, Selenium Manager 캐시는 비어 있었다.
즉 **아무것도 내려받지 않고 `/usr/bin`의 쌍을 그대로 사용했다.**

```
/usr/bin/chromium       Chromium 152.0.7977.82 (Debian bookworm)
/usr/bin/chromedriver   ChromeDriver 152.0.7977.82
google-chrome           없음
~/.cache/selenium       없음 (다운로드 흔적 없음)
```

다만 `--network none`에서는 아래 오류를 낸 뒤 폴백으로 성공했다.

```
Exception managing chrome: error sending request for url
  (https://googlechromelabs.github.io/chrome-for-testing/known-good-versions-with-downloads.json)
Error sending stats to Plausible: error sending request for url (https://plausible.io/api/event)
```

### 남은 실제 문제 — 동작 불가가 아니라 위생 문제다

1. 드라이버 초기화마다 `googlechromelabs.github.io`와 텔레메트리 수집처인 `plausible.io`로
   외부 요청이 나간다. scraper 컨테이너가 외부로 나가는 것이 맞는지 네트워크 정책
   관점에서 판단이 필요하다.
2. 폴백에 기대는 구조라, apt 업그레이드로 chromium과 chromedriver 버전이 어긋나거나
   Selenium Manager의 해석 동작이 바뀌면 조용히 깨질 수 있다.
3. 오프라인에서는 요청 실패를 기다리는 만큼 느려진다(2.0초 → 6.0초). `_get_driver()`가
   드라이버를 전역에 캐시해 재사용하므로 컨테이너 생애당 1회만 발생한다.

### 제안

기능 장애가 아니므로 급하지 않다. 고칠 경우 둘 중 하나로 충분하다.

- AI 파트: `options.binary_location = "/usr/bin/chromium"` + `Service("/usr/bin/chromedriver")` 지정
- 인프라: Dockerfile에 `ENV CHROME_BIN=/usr/bin/chromium` 추가

Playwright 경로는 `--network none`에서 0.5초에 통과했다(chromium 151.0.7922.34).
두 브라우저 스택이 모두 이미지 안에서 완결된다는 점은 실측으로 확인됐다.

---

## ② `os.environ` 병합이 로컬 동작에도 영향을 준다

**담당**: AI 파트 (`ai/kbo-scraper/boxscore_service.py`)

```python
_ENV = {**dotenv_values(... / ".env"), **os.environ}
```

컨테이너에서 Docker가 주입한 값이 우선하도록 인프라 요구로 추가한 변경이다. 다만
`**os.environ`이 항상 뒤에 오므로 **로컬에서도** 셸에 `GMS_API_KEY` 등이 export돼 있으면
`ai/.env` 값보다 셸 값이 이긴다.

대부분 무해하지만 "로컬 동작은 그대로"라고 단정할 수는 없다. 로컬에서 `.env`를 항상
우선하고 싶다면 병합 순서를 조건부로 바꿔야 한다.

*코드 구조상 도출한 항목으로, 실행 검증은 하지 않았다.*

---

## ③ `GMS_MODEL` 기본값이 코드와 배포 예시에서 다르다

**담당**: AI 파트(코드 기본값) / 인프라(예시 파일) — **확인 완료, 조치 불필요**

| 위치 | 값 |
|---|---|
| `ai/kbo-scraper/boxscore_service.py:206` | `gpt-4.1-mini` |
| `infra/compose/scraper.env.example:9` | `gpt-4o-mini` |

예시 파일을 그대로 복사해 배포하면 로컬과 컨테이너의 복기 생성 모델이 달라진다.

**담당자 확인 결과 지장 없다.** 추후 다른 모델로 교체할 계획이어서 지금 값을 맞출 필요가
없다는 판단이다. 모델을 교체하는 시점에 코드 기본값과 예시 파일을 함께 바꾸면 된다.
그때까지는 두 값이 다르다는 점만 알고 있으면 된다.

---

## ④ `scraper.env.example`이 두 역할을 겸한다

**담당**: 인프라 (참고용 기록)

같은 파일이 Compose 변수 치환용 `--env-file`이면서 서비스의 `env_file`이기도 하다. 그 결과
`SCRAPER_IMAGE`, `SCRAPER_ENV_FILE`, `BACKEND_SCRAPER_NETWORK_NAME`이 컨테이너 프로세스
환경에도 그대로 들어간다.

동작에는 문제가 없다. 다만 `SCRAPER_ENV_FILE`이 자기 자신을 가리키는 구조라 처음 보는
사람이 헷갈릴 수 있다. 배포 변수와 런타임 변수를 두 파일로 나누는 방안을 후속으로 검토할
수 있다.

**Windows 로컬 검증 시 주의** — `SCRAPER_ENV_FILE=/etc/pred-block/scraper.env`는 Linux에서는
절대 경로지만 Windows Docker Desktop에서는 프로젝트 디렉터리 기준 상대 경로로 풀려
`docker compose config`가 실패한다. 배포 버그가 아니라 로컬 검증 제약이므로, 로컬에서는
`SCRAPER_ENV_FILE`을 임시 파일로 오버라이드해야 한다.

---

## ⑤ `KBO_SCRAPER_BASE_URL`이 BE 환경변수 스키마에 없다

**담당**: BE 파트

```
be/src/common/config/env.schema.ts:103   AI_BASE_URL: z.string().url().optional()
                                          KBO_SCRAPER_BASE_URL 없음

be/.env.example:120  # AI_BASE_URL=http://ai:8000
be/.env.example:121  # KBO_SCRAPER_BASE_URL=http://kbo-scraper:8020
```

이번 티켓은 주소 계약만 주석으로 예약했으므로 현재 상태가 모순은 아니다. 다만 **BE가 실제로
scraper를 호출하는 후속 티켓에서 주석을 풀 때 `env.schema.ts`에 항목 추가가 함께 필요하다.**

---

## ⑥ 검증 결과 — 로컬 Docker로 실제 기동까지 확인했다

결과 문서(`S15P21A503-398-scraper-container-network.md`)의 검증표는 "Docker CLI 없음"을
이유로 대부분 미실행으로 남아 있다. 그 뒤 로컬에 Docker가 확보되어 아래까지 확인했다.

| 검증 | 결과 |
|---|---|
| 이미지 빌드 | 통과 (3.59GB) |
| Selenium 드라이버 생성 (네트워크 연결) | 통과 2.0초 |
| Selenium 드라이버 생성 (`--network none`) | 통과 6.0초 — 폴백 경유 |
| Playwright chromium 기동 (`--network none`) | 통과 0.5초 |
| 컨테이너 healthcheck | `healthy` 전환 |
| `/docs` HTTP 응답 | 200 |
| `compose.scraper.yml config` | 통과 (`SCRAPER_ENV_FILE` 오버라이드 후) |
| scraper에 host `ports` 매핑 없음 | 통과 — 렌더링 결과 `ports:` 0건 |
| `compose.yml` + `compose.dev.yml config` | 통과 (필수 변수 더미 주입) |
| `compose.ai.yml config` | 통과 (동일) |
| backend 네트워크 참여 | `app`, `backend-ai`, `backend-scraper` |
| ai 네트워크 참여 | `ai`, `backend-ai` — **scraper 망 미참여 확인** |
| chatbot 네트워크 참여 | `ai` 단독 |
| frontend / postgres 네트워크 참여 | `app` 단독 |
| EC2 실제 서비스 DNS·격리·listening port | 미실행 — EC2 반영 전 |
| 실제 KBO 사이트 크롤링 | 미실행 — 외부 사이트에 요청을 보내므로 의도적으로 제외 |

즉 **컨테이너 기동과 네트워크 분리 설계는 로컬에서 실증됐고**, 남은 미확인은 EC2 실환경
검증과 실제 크롤링 동작뿐이다.

---

## 정리 — 파트별 확인 요청

| 파트 | 항목 | 시급도 |
|---|---|---|
| AI | ① 브라우저 경로 고정 (외부 요청·텔레메트리 차단 목적) | 낮음 — 동작은 정상 |
| AI | ② `os.environ` 병합 순서 | 낮음 |
| AI + 인프라 | ③ `GMS_MODEL` 기본값 일치 | 조치 불필요 — 모델 교체 시 함께 반영 |
| BE | ⑤ 후속 티켓에서 `KBO_SCRAPER_BASE_URL` 스키마 추가 | 후속 티켓 시점 |
| 인프라 | ④ env 파일 두 역할 분리 검토 | 낮음 |
| 인프라 | ⑥ EC2 반영 후 DNS·격리·포트 최종 검증 | 배포 시점 |
