# S15P21A503-485 — scraper 접근 주체를 backend에서 AI로 전환 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-485](https://ssafy.atlassian.net/browse/S15P21A503-485) |
| 제목 | scraper 접근 주체를 backend에서 AI로 전환 |
| 브랜치 | `chore/S15P21A503-485-ai-scraper-network` |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2 — [DEV] 개발 관련 기본 세팅 준비](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| 완료 기준 | AI가 kbo-scraper에 접근하고 backend는 접근하지 못하며, 연동망 이름이 `ai-scraper`로 바뀌고 infra CI가 통과한다. |
| 관련 | [S15P21A503-398](https://ssafy.atlassian.net/browse/S15P21A503-398)이 만든 경계를 반대 방향으로 바꾼다 |

## 왜 이 작업이 필요한가

**지금 네트워크가 코드와 어긋나 있다.**

S15P21A503-398은 "외부 API의 단일 진입점은 backend"라는 설계를 따라 `backend → kbo-scraper`
경로를 열고 `AI → kbo-scraper`를 차단했다. 그리고 AI에 남아 있던 직접 호출 코드는 "BE가 대체
경로를 확정하면 제거한다"며 그대로 두었다.

**그 BE 대체 경로가 구현되지 않았다.**

| 경로 | 네트워크 | 호출 코드 |
|---|---|---|
| backend → scraper | 열림 | **없음** — `be/.env.example`에 주석 한 줄뿐 |
| AI → scraper | **차단** | 있음 — `pregame.py`가 `/teamrank`·`/recent-games` 호출 |

그 결과 배포 환경에서 AI의 실시간 데이터가 **계속 폴백되고 있다.** 열려 있는 경로는 아무도
쓰지 않고, 필요한 경로는 막혀 있다.

호출 주체를 코드가 있는 쪽으로 맞추는 것이 이 작업이다. 새 코드를 쓰지 않고 설정만 바꿔
동작하게 만든다.

## 현재 상태

### 코드가 전제하는 것

```python
# ai/server/src/kbo_ai_server/config.py:16
kbo_scraper_base_url: str = "http://localhost:8020"

# ai/server/src/kbo_ai_server/routers/pregame.py:57,106
httpx.get(f"{settings.kbo_scraper_base_url}/teamrank", timeout=30.0)
httpx.get(f"{settings.kbo_scraper_base_url}/recent-games", ...)
```

`GET /api/pregame`는 살아 있는 AI 엔드포인트다(`main.py:20`). `ai/CLAUDE.md`도 kbo-scraper를
AI 파트의 데이터 소스로 규정한다(§데이터 소스, recap 파이프라인).

backend 쪽에는 `env.schema.ts`에 `KBO_SCRAPER_BASE_URL`이 없고 클라이언트도 없다.
반면 `AI_ADAPTER`·`AI_BASE_URL`은 스키마에 있다(`env.schema.ts:254-255`) — **backend → AI는
이미 정식 경로다.**

### 네트워크 참여

| 서비스 | 현재 |
|---|---|
| backend | `app`, `backend-ai`, `backend-scraper` |
| ai | `ai`, `backend-ai` |
| chatbot | `ai` |
| kbo-scraper | `backend-scraper` |

`BACKEND_SCRAPER_NETWORK_NAME`은 8곳에 등장한다 — `compose.yml`(2), `compose.scraper.yml`(2),
`scraper.env.example`(1), `deploy-compose.sh`(2), 문서 여러 곳.

`verify-compose.sh`는 네트워크 이름을 주입하지 않고 Compose 기본값을 쓰므로 수정 대상이 아니다.

## 목표 구조

```text
backend ── pred-block-backend-ai-network ── ai ── pred-block-ai-scraper-network ── kbo-scraper:8020
                                             │
                                             └── pred-block-ai-network ── chatbot / pgvector
```

| 경로 | 상태 |
|---|---|
| backend → ai:8000 | 허용 (변경 없음) |
| **ai → kbo-scraper:8020** | **허용 (신규)** |
| **backend → kbo-scraper** | **차단 (제거)** |
| backend → pgvector | 차단 (변경 없음) |
| 공인망 → ai / scraper | 차단 (변경 없음) |

## 무엇을 할 것인가

### 1. `infra/compose/compose.scraper.yml`

네트워크 키와 환경변수 이름을 `ai-scraper`로 바꾼다.

```yaml
networks: [ai-scraper]
...
networks:
  ai-scraper:
    name: ${AI_SCRAPER_NETWORK_NAME:-pred-block-ai-scraper-network}
    external: true
```

`ports` 미노출은 그대로 둔다. 이 파일의 핵심 불변식이고 412 CI가 검사한다.

### 2. `infra/compose/compose.ai.yml`

`ai` 서비스를 새 망에 참여시킨다. `chatbot`은 건드리지 않는다.

```yaml
  ai:
    networks: [ai, backend-ai, ai-scraper]
```

하단에 `ai-scraper` external 네트워크 선언을 추가한다.

### 3. `infra/compose/compose.yml`

`backend`에서 `backend-scraper`를 뺀다. 하단의 해당 네트워크 선언도 제거한다.

```yaml
  backend:
    networks: [app, backend-ai]
```

### 4. `infra/deploy/deploy-compose.sh`

`BACKEND_SCRAPER_NETWORK_NAME` → `AI_SCRAPER_NETWORK_NAME`으로 바꾸고 `ensure_network`
대상을 갱신한다. 생성하는 망은 계속 셋이다 — `ai`, `backend-ai`, `ai-scraper`.

**구 네트워크를 자동으로 삭제하지 않는다.** 컨테이너가 붙어 있을 수 있고, 배포 스크립트가
네트워크를 지우는 것은 위험하다. 서버에서 수동으로 정리한다(§검증 뒤 안내).

### 5. `infra/compose/scraper.env.example`

`BACKEND_SCRAPER_NETWORK_NAME` 줄을 `AI_SCRAPER_NETWORK_NAME`으로 바꾼다.

### 6. `be/.env.example`

`# KBO_SCRAPER_BASE_URL=http://kbo-scraper:8020` 주석 줄을 제거한다. backend는 더 이상
scraper에 접근하지 않는다. `AI_BASE_URL` 줄은 그대로 둔다.

### 7. `infra/README.md` · `infra/CI-CD.md`

구조도, 네트워크 목록, 수동 생성 명령, 접근 관계 서술을 갱신한다. AI가 scraper를 호출하는
주체가 됐다는 점과 backend에서 차단됐다는 점을 명시한다.

## 검증

1. `bash infra/jenkins/run-ci.sh infra` → exit 0. Compose 6개 조합 렌더링과 scraper `ports`
   불변식, shellcheck가 통과해야 한다.
2. 렌더링 결과로 네트워크 참여를 대조한다 → backend는 `app`·`backend-ai` **둘**,
   ai는 `ai`·`backend-ai`·`ai-scraper` **셋**, kbo-scraper는 `ai-scraper` **하나**.
3. 저장소에 `backend-scraper`·`BACKEND_SCRAPER_NETWORK_NAME` 참조가 남았는지 grep한다
   → 과거 티켓 문서를 제외하고 없어야 한다.
4. `bash -n`과 shellcheck로 `deploy-compose.sh`를 확인한다.
5. MR 직전 루트 `pnpm lint`·`pnpm typecheck`를 각각 한 번 실행한다.

EC2 실제 반영과 통신 확인은 서버에서만 가능하므로 결과 문서에 미실행으로 남긴다.

## 하지 않을 것

- **AI 코드를 수정하지 않는다.** `pregame.py`·`config.py`는 이미 scraper를 호출한다.
  기본값 `http://localhost:8020`은 컨테이너에서 `ai.env`가 덮어쓴다.
- **`/etc/pred-block/ai.env`를 다루지 않는다.** 서버 파일이고 담당자가 직접 설정한다.
- backend에 scraper 클라이언트를 만들지 않는다. 이 방향을 포기하는 것이 이 티켓의 취지다.
- chatbot·pgvector·frontend·postgres의 네트워크를 바꾸지 않는다.
- 구 네트워크를 스크립트로 삭제하지 않는다.
- `ai/server`의 `/api/pregame` 응답 스키마나 폴백 동작을 바꾸지 않는다.
- 과거 티켓(398·412·413·414)의 계획·결과 문서를 고치지 않는다. 그 시점의 기록이다.

## 열린 질문

**Q1. AI 장애 시 pregame 데이터가 함께 죽는 것을 감수하는가?**

지금은 backend가 scraper를 직접 볼 수 있으므로(쓰지는 않지만) 이론상 우회가 가능했다.
전환 후에는 scraper 데이터가 **반드시 AI를 거친다.** AI가 죽으면 pregame 정보도 함께 죽는다.

`pregame.py`에 이미 폴백이 있어(`kbo-scraper가 응답하지 않아도 죽지 않고 안전한 문구로
폴백한다`) scraper 장애는 처리되지만, **AI 자체의 장애는 별개**다. 이 트레이드오프를 받아들이는
것으로 이해했다. 다르면 알려 달라.

**Q2. 구 네트워크 정리 시점**

`pred-block-backend-scraper-network`는 전환 후 아무도 쓰지 않는다. 배포 반영 후 서버에서
`docker network rm`으로 지우면 된다. 다만 backend와 scraper가 모두 새 구성으로 재생성된
뒤여야 한다. 순서를 결과 문서에 남길 계획이다.

**Q3. CI/CD 복구 전에 머지해도 되는가**

현재 Jenkins clone 자격증명이 폐기된 토큰이라 **infra CI가 이 변경을 검증하지 못하고 CD도
돌지 않는다.** 머지 자체는 가능하지만 자동 검증 없이 들어간다. 복구 후 머지하는 편이
안전하다고 본다.
