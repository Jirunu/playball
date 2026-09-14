# S15P21A503-485 — scraper 접근 주체를 backend에서 AI로 전환 (결과)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-485](https://ssafy.atlassian.net/browse/S15P21A503-485) |
| 브랜치 | `chore/S15P21A503-485-ai-scraper-network` |
| 계획서 | [S15P21A503-485-ai-scraper-network.md](../../plan/infra/S15P21A503-485-ai-scraper-network.md) |
| 결과 요약 | AI가 kbo-scraper에 접근하고 backend는 차단되도록 연동망을 바꿨다. 코드 변경은 없고 Compose·배포 스크립트·문서만 수정했다. |

## 0. 개념 정리

- **연동망**: 서로 다른 Compose project의 컨테이너가 서비스 이름으로 통신하기 위해 공유하는
  external Docker 네트워크. `pred-block-dev`(backend)와 `pred-block-ai`(AI)처럼 project가
  갈라져 있어도 같은 망에 있으면 `http://ai:8000`으로 부를 수 있다.
- **접근 주체**: 어느 서비스가 kbo-scraper를 호출하는가. 이번 작업으로 backend에서 AI로 옮겼다.
- **폴백(fallback)**: 외부 호출이 실패했을 때 대체 응답으로 넘어가는 것. AI의 pregame
  라우터는 항목마다 폴백 여부가 다르다(§4 참고).

## 1. 왜 바꿨나

S15P21A503-398은 "외부 데이터 접근의 단일 진입점은 backend"라는 설계로 `backend → scraper`를
열고 `AI → scraper`를 막았다. AI에 남아 있던 직접 호출은 "BE가 대체 경로를 만들면 제거한다"며
유예했다.

**그 BE 대체 경로가 구현되지 않았다.** 그리고 그 사이 S15P21A503-429(AI 파트)가 `/api/pregame`의
팀 순위를 정적 파일에서 **kbo-scraper `/teamrank` 실시간 호출로 전환**했다. 배포 이미지에 정적
파일이 없어 EC2에서 동작하지 않았기 때문이다.

두 파트가 상반된 전제로 작업한 결과가 이것이다.

| 경로 | 네트워크 | 호출 코드 |
|---|---|---|
| backend → scraper | 열림 | **없음** |
| AI → scraper | **차단** | 있음 (`pregame.py:57,106`) |

`/api/pregame`은 `_fetch_teamrank_data()`를 가장 먼저 호출하고 이 함수는 실패 시 폴백하지 않고
**502를 던진다.** 따라서 전환 전 배포 환경에서 이 엔드포인트는 사실상 동작하지 않았을 것이다.

이 작업은 새 기능을 넣는 것이 아니라 **네트워크를 코드에 맞추는 정합 작업**이다.

## 2. 구조

```text
전  backend ── backend-ai-network ── ai ── ai-network ── chatbot / pgvector
       └───── backend-scraper-network ── kbo-scraper        (AI는 접근 불가)

후  backend ── backend-ai-network ── ai ── ai-network ── chatbot / pgvector
                                      └── ai-scraper-network ── kbo-scraper
```

| 경로 | 전 | 후 |
|---|---|---|
| backend → ai:8000 | 허용 | 허용 |
| **ai → kbo-scraper:8020** | **차단** | **허용** |
| **backend → kbo-scraper** | **허용** | **차단** |
| backend → pgvector | 차단 | 차단 |
| 공인망 → ai / scraper | 차단 | 차단 |

연동망 이름도 실제 관계에 맞게 바꿨다.

```
pred-block-backend-scraper-network  →  pred-block-ai-scraper-network
```

`deploy-compose.sh`가 생성하는 external 네트워크는 계속 셋이다 —
`pred-block-ai-network`, `pred-block-backend-ai-network`, `pred-block-ai-scraper-network`.

## 3. 파일별 변경

**코드 변경은 없다.** AI는 이미 scraper를 호출하고 있어 설정만 맞추면 된다.

| 파일 | 변경 |
|---|---|
| `infra/compose/compose.ai.yml` | `ai` 서비스가 `ai-scraper` 망에 참여 + external 선언 추가. **chatbot 미변경** |
| `infra/compose/compose.scraper.yml` | 망 키 `backend-scraper` → `ai-scraper`, 변수 `AI_SCRAPER_NETWORK_NAME`. `ports` 미노출 유지 |
| `infra/compose/compose.yml` | `backend`에서 scraper 망 제거 + 해당 external 선언 삭제 |
| `infra/deploy/deploy-compose.sh` | `BACKEND_SCRAPER_NETWORK_NAME` → `AI_SCRAPER_NETWORK_NAME` (선언·`ensure_network`) |
| `infra/compose/scraper.env.example` | 변수명 변경 |
| `be/.env.example` | `KBO_SCRAPER_BASE_URL` 주석 줄과 설명 블록 제거 — backend는 더 이상 접근하지 않는다 |
| `infra/README.md` · `infra/CI-CD.md` | 구조도·네트워크 목록·수동 생성 명령·접근 관계 서술 갱신 |

`infra/jenkins/verify-compose.sh`는 수정하지 않았다. 네트워크 이름을 주입하지 않고 Compose
기본값을 쓰기 때문에 변경이 자동으로 반영된다.

`Jenkinsfile.be.ci`의 `pred-block-be-ci-db-*`는 테스트 DB 컨테이너 이름이라 대상이 아니다.

## 4. 트레이드오프 — 무엇을 포기했나

**scraper 데이터가 반드시 AI를 경유한다.** AI가 죽으면 우회로가 없다.

전환 전에도 backend는 scraper 클라이언트가 없어 실질적 우회는 불가능했으므로 **오늘 기준
실질 차이는 없다.** 다만 구조적으로 AI가 단일 실패 지점이 된 것은 사실이다.

폴백 동작이 항목마다 다르다는 점도 기록해 둔다.

| AI 내부 호출 | scraper 실패 시 |
|---|---|
| `_fetch_teamrank_data()` (`/teamrank`) | **폴백 없음 — 502.** "순위는 응답의 핵심 데이터"라는 판단 |
| `_recent_form()` (`/recent-games`) | `"정보 없음"`으로 폴백 |

`/api/pregame`은 teamrank를 먼저 호출하므로, scraper 장애 시 `_recent_form`의 폴백에 닿기 전에
엔드포인트 전체가 502가 된다.

**후속으로 검토할 만한 것 — 이 티켓 범위 밖**

- `/teamrank` 실패를 502 대신 부분 성공으로 낮출지 (AI 파트 판단)
- scraper `/recent-games`는 캐시가 비면 Selenium으로 실시간 크롤링해 20초 이상 걸린다.
  나중에 backend가 AI를 동기 호출하면 이 지연이 그대로 전파된다. 타임아웃·비동기 설계 필요
- AI 쪽 teamrank 캐싱

## 5. 검증 결과

| 검증 | 결과 |
|---|---|
| `bash infra/jenkins/run-ci.sh infra` | 통과 exit 0 |
| Compose 6개 조합 렌더링 | 전부 통과 |
| scraper `ports` 불변식 | 통과 (`invariant OK`) |
| shellcheck 6개 스크립트 | 경고 없음 |
| **backend 네트워크 참여** | `app`, `backend-ai` — **scraper 망 없음** |
| **ai 네트워크 참여** | `ai`, `backend-ai`, `ai-scraper` |
| **kbo-scraper 네트워크 참여** | `ai-scraper` |
| chatbot / frontend / postgres | `ai` / `app` / `app` — 미변경 |
| 렌더링된 external 망 이름 | `pred-block-ai-network`, `pred-block-ai-scraper-network`, `pred-block-backend-ai-network` |
| `backend-scraper` 참조 잔존 | `infra/`·`be/`에 없음 (과거 티켓 문서 제외) |
| `pnpm lint` | 통과 exit 0 |
| `pnpm typecheck` | 통과 exit 0 |

## 6. EC2 반영 절차

**서버 설정을 머지보다 먼저 바꾸는 것이 한 단계 적다.** 머지하면 `has-changes.sh`의
`infra/compose/` 패턴에 걸려 **FE·BE·AI CD가 자동으로 실행**되는데, 그 시점에 `ai.env`가
이미 갱신돼 있으면 AI 재생성이 한 번에 끝난다.

두 값을 머지 전에 넣어도 무해하다. `ai.env`의 새 줄은 지금 AI가 읽어도 `localhost:8020`
대신 `kbo-scraper:8020`을 시도할 뿐이고 어차피 실패하는 경로다. `scraper.env`의 새 변수는
현재 Compose가 읽지 않아 무시된다.

### 1단계 — 서버 설정 두 개 (머지 전)

```bash
sudoedit /etc/pred-block/ai.env
#   KBO_SCRAPER_BASE_URL=http://kbo-scraper:8020   추가

sudoedit /etc/pred-block/scraper.env
#   BACKEND_SCRAPER_NETWORK_NAME=...  ->  AI_SCRAPER_NETWORK_NAME=pred-block-ai-scraper-network
```

> `env_file`은 **컨테이너 생성 시점에 주입**된다. 파일만 고쳐도 실행 중 컨테이너에는
> 반영되지 않는다. 그래서 이 단계가 재배포보다 앞서야 한다.
>
> **놓치기 쉬움**: `scraper.env`에 구 변수명이 남아 있어도 Compose 기본값이 적용돼
> **오류 없이 동작한다.** 발견이 늦어지므로 지금 함께 바꾼다.

### 2단계 — 머지

FE·BE·AI CD가 자동 실행된다. `deploy-compose.sh`의 `ensure_network`가
`pred-block-ai-scraper-network`를 만들고, AI는 갱신된 `ai.env`로 재생성된다.

이 시점에도 **AI는 아직 scraper에 닿지 못한다** — scraper는 CD가 없어 구 망에 남아 있다.
회귀는 없고 아직 안 고쳐진 상태다.

### 3단계 — scraper 수동 재배포 (CD 없음)

```bash
cd /srv/pred-block/develop
git fetch origin && git switch develop && git pull --ff-only origin develop

docker compose --env-file /etc/pred-block/scraper.env -f infra/compose/compose.scraper.yml up -d
```

### 4단계 — 통신 확인

```bash
docker exec <ai 컨테이너> sh -c 'getent hosts kbo-scraper'       # 해석돼야 정상
docker exec <backend 컨테이너> sh -c 'getent hosts kbo-scraper'  # 결과 없음이 정상
docker exec <ai 컨테이너> sh -c 'wget -qO- http://kbo-scraper:8020/docs | head -c 80'
curl -fsS "http://127.0.0.1:8000/api/pregame?team_a=LG&team_b=KIA" | head -c 200
```

마지막 줄이 502가 아니라 실제 데이터를 반환하면 이 티켓의 목적이 달성된 것이다.

### 5단계 — 구 네트워크 삭제

```bash
docker network inspect pred-block-backend-scraper-network --format '{{range .Containers}}{{.Name}} {{end}}'
# 출력이 비어야 한다

docker network rm pred-block-backend-scraper-network
```

컨테이너가 붙어 있으면 Docker가 거부하므로 안전장치가 있다.

### 설정을 머지 뒤에 바꾼 경우

1단계를 건너뛰고 머지했다면, 설정을 고친 뒤 AI를 한 번 더 재생성해야 한다.

```
A503-infra-cd  DEPLOY_BRANCH=develop  CONFIG_TARGET=ai  GIT_COMMIT=<develop SHA>
```

## 7. 아직 안 끝난 것 / 남은 위험

- **EC2 반영과 통신 확인은 미실행이다.** 저장소 변경까지만 했다. §6이 절차다.
- **`/etc/pred-block/ai.env`의 `KBO_SCRAPER_BASE_URL`은 담당자가 직접 설정한다.** 이 값이
  없으면 AI가 `localhost:8020`으로 붙으려 해 전환 효과가 없다. 네트워크만 열어도 동작하지
  않는다.
- **`/etc/pred-block/scraper.env`의 변수명 변경이 조용히 누락될 수 있다.** 구 이름이 남아도
  Compose 기본값 때문에 오류가 나지 않는다.
- **AI가 단일 실패 지점이 됐다.** §4 참고.
- **`/api/pregame`이 실제로 200을 반환하는지 아직 모른다.** 전환 전 502였을 것으로 추정하지만
  EC2에서 확인한 적이 없다. §6 4단계가 그 확인이다.
- **backend에 scraper 클라이언트를 만들지 않기로 했다.** 나중에 필요해지면 `compose.yml`에
  망 참여 한 줄과 `config app` 한 번으로 되돌릴 수 있다.
