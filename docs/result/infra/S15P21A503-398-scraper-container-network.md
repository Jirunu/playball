# S15P21A503-398 — kbo-scraper 컨테이너 통신 통로 구성 (결과)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-398](https://ssafy.atlassian.net/browse/S15P21A503-398) |
| 브랜치 | `chore/S15P21A503-398-scraper-container-network` |
| 계획서 | [S15P21A503-398-scraper-container-network.md](../../plan/infra/S15P21A503-398-scraper-container-network.md) |
| 결과 요약 | kbo-scraper 운영 이미지와 Compose 서비스를 추가하고, backend–AI와 backend–scraper 네트워크를 분리했다. |

## 0. 개념 정리

- **external network**: 특정 Compose project가 자동 생성하지 않고 서버에 미리
  만들어 여러 Compose project가 공유하는 Docker 네트워크다.
- **서비스 DNS**: 같은 Docker 네트워크의 컨테이너가 `ai`, `kbo-scraper`같은
  Compose 서비스 이름으로 상대 컨테이너에 접속하는 방식이다.
- **host port 미공개**: scraper의 8020 포트를 EC2 호스트에 바인딩하지 않고
  전용 Docker 네트워크 안에서만 사용한다.

## 1. 구조

```text
infra/compose/
├── compose.yml                  backend가 두 연동망에 참여
├── compose.ai.yml               AI가 backend–AI 망에 참여
├── compose.scraper.yml          kbo-scraper 독립 배포 서비스
└── scraper.env.example          scraper 배포·런타임 환경 예시

ai/kbo-scraper/
├── Dockerfile                   Chromium + Python 런타임
└── .dockerignore                빌드 컨텍스트 제외 규칙
```

네트워크 참여 관계는 다음과 같다.

```text
backend ── pred-block-backend-ai-network ── ai:8000
   │                                              │
   │                                              └── pred-block-ai-network
   │                                                   └── chatbot / pgvector
   │
   └── pred-block-backend-scraper-network ── kbo-scraper:8020
```

backend만 두 연동망에 모두 참여한다. AI와 scraper는 서로의 네트워크에
참여하지 않으므로 이번 구성으로 새 AI→scraper 직접 경로가 열리지 않는다.

## 2. 파일별 변경

### `ai/kbo-scraper/Dockerfile`, `.dockerignore`

- Python 3.12 Bookworm 기반 이미지에 Chromium, ChromeDriver, Playwright Chromium을
  설치했다. 기존 일정 Selenium과 박스스코어 Playwright 경로를 둘 다 실행할
  수 있다.
- 비루트 `app` 계정으로 `schedule_server.py`를 실행한다.
- 헬스체크는 크롤링을 실행하지 않고 `http://127.0.0.1:8020/docs`만 확인한다.
- `.env`, Python 캐시, 문서, 기존 생성물을 빌드 컨텍스트에서 제외했다.

### `infra/compose/compose.scraper.yml`, `scraper.env.example`

- `pred-block-scraper` 독립 Compose project와 `kbo-scraper` 서비스를 정의했다.
- scraper는 `pred-block-backend-scraper-network`에만 참여한다.
- host `ports` 매핑을 두지 않아 8020을 공인망에 직접 노출하지 않는다.
- 이미지, 환경 파일 경로, 네트워크 이름을 배포 시 주입할 수 있게 했다.

### `infra/compose/compose.yml`, `compose.ai.yml`

- backend를 기존 `app` 망에 두면서 연동망 두 개에 추가했다.
- AI는 기존 `pred-block-ai-network`와 `pred-block-backend-ai-network`에만
  참여한다.
- PostgreSQL, frontend, chatbot의 네트워크 범위는 바꾸지 않았다.

### `ai/kbo-scraper/boxscore_service.py`

- 로컬에서는 기존 `ai/.env`를 그대로 사용한다.
- 컨테이너에서는 Docker `env_file` 값이 로컬 파일 값보다 우선하도록
  프로세스 환경변수를 병합했다. 수집·복기 로직은 변경하지 않았다.

### `be/.env.example`, `infra/README.md`, `infra/CI-CD.md`

- BE 후속 구현이 사용할 `AI_BASE_URL=http://ai:8000` 계약과
  `KBO_SCRAPER_BASE_URL=http://kbo-scraper:8020` 계약을 기록했다.
- EC2 external network 최초 생성, scraper 환경 파일 설치, 이미지 빌드,
  Compose 검증·기동 명령을 문서화했다.
- scraper는 자동 CD가 없는 수동 배포 대상임을 CI/CD 구조에 명시했다.

## 3. 검증 결과

| 검증 | 결과 |
|---|---|
| `boxscore_service.py` Python AST 파싱 | 통과 |
| backend·AI·scraper 네트워크 참여 관계 정적 검사 | 통과 |
| scraper Compose에 host `ports` 매핑이 없는지 검사 | 통과 |
| `git diff --check` | 통과 |
| `pnpm lint` | 1회 실행·프로세스 종료, 도구가 최종 종료 코드를 보존하지 않아 성공 여부 미확인 |
| `pnpm typecheck` | 1회 실행·프로세스 종료, 도구가 최종 종료 코드를 보존하지 않아 성공 여부 미확인 |
| `docker compose ... config --quiet` | 미실행 — 현재 작업 환경에 Docker CLI 없음 |
| scraper Docker 이미지 빌드·기동 | 미실행 — 현재 작업 환경에 Docker CLI 없음 |
| EC2 서비스 DNS·네트워크 격리·listening port | 미실행 — EC2 반영 전 |

`pnpm lint`와 `pnpm typecheck`는 작업 규칙에 따라 반복 실행하지 않았다.
최종 확정이 필요하면 MR CI 결과를 기준으로 한다.

## 4. 아직 안 끝난 것 / 남은 위험

- **scraper 자동 CD 없음**: 이미지 빌드·레지스트리 push·Compose 갱신은
  후속 자동화 작업 전까지 수동이다.
- **최초 서버 작업 필요**: external network 두 개와 `/etc/pred-block/scraper.env`를
  EC2에 최초 한 번 준비해야 한다.
- **기존 컨테이너 재생성 필요**: backend와 AI를 새 네트워크에 참여시키려면
  해당 Compose 서비스를 한 번 재생성해야 한다.
- **BE 호출 로직 미구현**: 내부 주소와 네트워크만 준비됐으며, BE HTTP
  클라이언트·API 조합·타임아웃·폴백은 별도 티켓이 필요하다.
- **기존 AI→scraper 코드 존재**: `ai/server` 로컬 개발 경로에 기존 직접 호출
  코드가 남아 있다. 이번 배포 네트워크에서는 scraper DNS가 보이지 않지만,
  BE 대체 API 계약이 확정되면 별도 AI/BE 티켓으로 코드를 정리해야 한다.
- **Docker 실행 검증 필요**: 현재 환경에 Docker CLI가 없어 Chromium 이미지
  빌드와 Compose 렌더링을 실제로 확인하지 못했다. 커밋 전 또는 MR CI에
  Docker 검증을 수행할 수 있는 환경이 있다면 추가 확인이 필요하다.
