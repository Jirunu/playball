# S15P21A503-398 — kbo-scraper 컨테이너 통신 통로 구성 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-398](https://ssafy.atlassian.net/browse/S15P21A503-398) |
| 제목 | kbo-scraper 컨테이너 통신 통로 구성 |
| 브랜치 | `chore/S15P21A503-398-scraper-container-network` |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2 — [DEV] 개발 관련 기본 세팅 준비](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| 완료 기준 | scraper 전용 이미지와 배포 서비스를 정의하고, `backend → scraper`·`backend → AI` 내부 통신 경로를 마련한다. scraper와 AI는 공인망에 직접 노출하지 않고 AI는 scraper 네트워크에 참여하지 않는다. |

## 왜 이 작업이 필요한가

운영 구조에서 KBO 데이터 수집은 `kbo-scraper`, 외부 API의 단일 진입점과
업무 조합은 `backend`, AI 기능은 `ai/server`가 담당한다. 호출 관계는
`backend → kbo-scraper`와 `backend → AI`로만 제한하고, 브라우저나 AI가 scraper를
직접 호출하지 않도록 배포 경계를 먼저 만들어야 한다.

이번 단계에서는 실제 BE 호출 로직이 확정되기 전에 컨테이너, 내부 DNS, 네트워크,
환경변수 계약만 준비한다. 크롤링 로직·캐시·장애 폴백은 각 담당자가 후속 티켓에서
구현한다.

## 현재 상태

- `infra/compose/compose.yml`의 backend는 dev/prod별 `app` 네트워크에만 참여한다.
- `infra/compose/compose.ai.yml`의 AI와 chatbot은 외부 `pred-block-ai-network`를 공유한다.
- `pred-block-ai-network`는 AI–chatbot–pgvector 통신용이므로 backend를 이 네트워크에
  추가하면 backend에 pgvector 접근 경로까지 불필요하게 열린다.
- `ai/kbo-scraper/schedule_server.py`는 `0.0.0.0:8020`에서 실행되지만 전용 Dockerfile과
  운영 Compose 서비스가 없다.
- `be` 설정에는 `AI_BASE_URL`만 선택 항목으로 존재하고 scraper 접속 설정과
  호출 로직은 없다.
- `ai/server`에는 로컬 scraper를 직접 호출하는 `/api/pregame` 경로와 개발용
  HTML의 `localhost:8020` 호출이 남아 있다. 운영 AI 컨테이너에 scraper가 없어
  현재도 해당 실시간 데이터는 폴백된다.

## 목표 구조

```text
                         공인망 직접 노출 없음

backend ── backend-ai-network ── ai (:8000)
   │                                  │
   │                                  └── pred-block-ai-network ── chatbot / pgvector
   │
   └── backend-scraper-network ── kbo-scraper (:8020)
```

- backend만 두 연동 네트워크에 모두 참여한다.
- AI는 `backend-ai-network`에만, scraper는 `backend-scraper-network`에만 참여한다.
- AI–chatbot–pgvector 전용 `pred-block-ai-network`는 그대로 유지한다.
- 두 연동망은 Compose project 밖에서 생성하는 external bridge network로 두어
  별도 Compose project 간에도 서비스 DNS를 해석할 수 있게 한다.

## 무엇을 할 것인가

### 1. `ai/kbo-scraper/Dockerfile`, `ai/kbo-scraper/.dockerignore`

- `schedule_server.py`를 `0.0.0.0:8020`으로 실행하는 scraper 전용 이미지를 추가한다.
- Selenium과 Playwright가 사용할 Chromium 실행 환경을 이미지 안에 고정한다.
- 비실행 파일·캐시·로컬 환경 파일은 빌드 컨텍스트에서 제외한다.
- `/docs` 또는 가벼운 HTTP 응답을 사용해 헬스체크를 설정한다. 실제 크롤링은
  헬스체크에서 실행하지 않는다.

### 1-1. `ai/kbo-scraper/boxscore_service.py`

- 로컬에서는 기존 `ai/.env`를 계속 읽고, 컨테이너에서는 Docker가 주입한 프로세스
  환경변수를 우선 사용하도록 설정 로딩만 보완한다.
- 박스스코어 수집과 복기 생성 로직은 변경하지 않는다.

### 2. `infra/compose/compose.scraper.yml`

- `SCRAPER_IMAGE`를 주입받아 `kbo-scraper` 서비스를 기동하는 독립 Compose project를
  정의한다.
- `restart: unless-stopped`, `init`, healthcheck를 설정한다.
- `backend-scraper-network`에만 참여시킨다.
- 8020 포트는 호스트의 공인 인터페이스에 바인딩하지 않는다.
- scraper의 실제 환경변수는 `/etc/pred-block/scraper.env`에서 주입하고 비밀값은
  Compose 파일에 넣지 않는다.

### 3. `infra/compose/compose.yml`, `infra/compose/compose.ai.yml`

- backend를 `backend-ai-network`와 `backend-scraper-network`에 추가한다.
- AI를 `backend-ai-network`에 추가하되 scraper 네트워크에는 추가하지 않는다.
- 기존 dev/prod `app` 네트워크와 AI 데이터 네트워크는 유지한다.
- backend에서 사용할 내부 주소는 `http://ai:8000`, `http://kbo-scraper:8020`으로
  고정한다. 이번 작업에서는 이 값을 읽어 HTTP를 호출하는 BE 코드는 추가하지 않는다.

### 4. 배포 환경 예시와 `infra/README.md`, `infra/CI-CD.md`

- `AI_BASE_URL=http://ai:8000`, `KBO_SCRAPER_BASE_URL=http://kbo-scraper:8020`
  내부 주소 계약을 문서화한다.
- external network 최초 생성, scraper 환경 파일 배치, Compose 정적 검증과 기동
  순서를 적는다.
- AI와 scraper 포트를 공인망에 직접 노출하지 않고 backend가 내부 DNS로만
  접근한다는 운영 규칙을 명시한다.
- scraper 이미지의 자동 빌드·레지스트리 push·CD Job은 아직 만들지 않고,
  후속 배포 자동화 범위로 분리한다.

### 5. AI→scraper 기존 경로 처리

- 배포 네트워크에서 AI를 `backend-scraper-network`에 참여시키지 않아 신규 직접
  통신을 차단한다.
- `ai/server`의 기존 `/api/pregame` scraper 호출과 개발용 HTML 호출은 즉시 삭제하면
  API 응답 계약이 바뀌므로 이번 인프라 티켓에서 수정하지 않는다.
- BE가 해당 데이터를 조합하도록 API 계약이 확정되면 별도 AI/BE 티켓으로 직접
  호출 코드와 `KBO_SCRAPER_BASE_URL` 설정을 제거한다.

## 검증

1. scraper 이미지를 빌드한다 → Chromium과 Python 의존성을 포함한 빌드가
   성공하는지 확인한다.
2. scraper 컨테이너를 기동한다 → healthcheck가 `healthy`로 전환되는지
   확인한다.
3. 배포용 환경변수를 주입해 각 Compose 파일을 렌더링한다 → `docker compose config
   --quiet`가 모두 성공하는지 확인한다.
4. 컨테이너 네트워크 참여 목록을 확인한다 → backend만 두 연동망에 참여하고,
   AI와 scraper가 서로의 전용망에 없는지 확인한다.
5. backend 컨테이너에서 내부 DNS를 조회한다 → `ai`와 `kbo-scraper` 서비스명이
   각각 해석되는지 확인한다.
6. AI 컨테이너에서 `kbo-scraper` 서비스명을 조회한다 → 네트워크가 분리되어
   해석·접속되지 않는지 확인한다.
7. 호스트의 listening port와 Compose port 바인딩을 확인한다 → scraper 8020이
   공인 인터페이스에 노출되지 않는지 확인한다.

로컬에서 실제 운영 컨테이너 세트를 기동할 수 없으면 이미지 빌드와 Compose
정적 검증까지 수행한다. EC2에서만 확인 가능한 DNS·네트워크 격리·포트 검증은
결과 문서에 미실행 항목으로 남긴다. 문서 작업이 아니므로 MR 직전에 루트
`pnpm lint`와 `pnpm typecheck`를 각각 한 번만 실행한다.

## 하지 않을 것

- BE의 scraper/AI HTTP 클라이언트, 도메인 서비스, API 엔드포인트를 구현하지 않는다.
- scraper의 크롤링, 캐시, 재시도, 동시성 제어 로직을 변경하지 않는다.
- AI의 요약·Q&A·pregame 응답 스키마나 비즈니스 로직을 변경하지 않는다.
- AI–chatbot–pgvector 전용 네트워크와 DB 구성을 변경하지 않는다.
- scraper 8020 포트를 공인망에 공개하지 않는다.
- 실제 비밀값이 든 `.env` 파일을 생성하거나 커밋하지 않는다.
- scraper 자동 CD Job, 레지스트리 push, 운영 스케줄러를 구성하지 않는다.
- 호출 API 계약이 확정되기 전에 `ai/server`의 기존 scraper 호출 코드를 삭제하지
  않는다.

## 열린 질문

- scraper 이미지를 어떤 Jenkins Job이 빌드·배포할지는 후속 CD 자동화 티켓에서
  결정한다. 이번에는 이미지와 Compose 입력 계약만 만든다.
- BE가 scraper 응답을 AI에 요청 본문으로 전달할지, BE가 각 서비스 응답을
  조합할지는 BE API 설계 후 별도 티켓에서 결정한다.
- `ai/server` 내 기존 scraper 직접 호출 제거 시점은 BE 대체 경로가 확정된 뒤로
  한다. 이 작업 완료 시점에서는 배포 네트워크로 신규 AI→scraper 통신을
  허용하지 않는다.
