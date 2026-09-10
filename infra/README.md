# infra

로컬 개발용 DB와 체인은 `docker-compose.yml` 하나로 관리합니다.

배포용 Docker Compose 및 파트별 Jenkins 운영 절차는 [`CI-CD.md`](./CI-CD.md)를 참고합니다.
`compose/` 아래 파일은 EC2/GPU 배포용이며 기존 로컬 `docker-compose.yml`을 대체하지 않습니다.
EC2 Jenkins는 `compose/compose.infra.yml`의 별도 `pred-block-infra` project로 실행합니다.

## Backend–AI–kbo-scraper 내부 통신

운영 컨테이너의 호출 방향은 `backend → ai → kbo-scraper` 한 갈래로 제한합니다.
kbo-scraper를 실제로 호출하는 코드는 AI(`pregame` 라우터)에 있으므로 AI가 scraper 접근
주체입니다. backend는 scraper에 직접 접근하지 않습니다. 기존 AI–chatbot–pgvector 전용
`pred-block-ai-network`는 그대로 유지합니다.

```text
backend ── pred-block-backend-ai-network ── ai:8000
                                             │
                                             └── pred-block-ai-scraper-network ── kbo-scraper:8020
```

`infra/deploy/deploy-compose.sh`가 실행 시 없는 network를 멱등하게 생성하므로 CD를 거치는
경우에는 별도 준비가 필요하지 않습니다. 배포 스크립트를 거치지 않고 직접 `docker compose up`을
실행할 때만 아래로 먼저 만듭니다. 공인 포트나 방화벽을 여는 작업이 아니라 같은 Docker 호스트
안에 전용 bridge network를 만드는 작업입니다.

```bash
docker network inspect pred-block-backend-ai-network >/dev/null 2>&1 || \
  docker network create --driver bridge pred-block-backend-ai-network
docker network inspect pred-block-ai-scraper-network >/dev/null 2>&1 || \
  docker network create --driver bridge pred-block-ai-scraper-network
```

`/etc/pred-block/dev.env`와 `/etc/pred-block/prod.env`의 BE 설정에는 다음 내부 주소를 넣습니다.
BE의 실제 HTTP 클라이언트와 API 조합 로직은 별도 작업에서 구현합니다.

```dotenv
AI_BASE_URL=http://ai:8000
KBO_SCRAPER_BASE_URL=http://kbo-scraper:8020
```

### kbo-scraper 최초 기동

현재 scraper 자동 CD는 없으므로 이미지를 수동으로 빌드하고 Compose로 기동합니다. 실제
환경 파일은 저장소에 커밋하지 않습니다.

```bash
DOCKER_SOCKET_GROUP="$(stat -c '%G' /var/run/docker.sock)"
sudo install -d -o root -g "$DOCKER_SOCKET_GROUP" -m 0750 /etc/pred-block
sudo install -o root -g "$DOCKER_SOCKET_GROUP" -m 0640 \
  infra/compose/scraper.env.example /etc/pred-block/scraper.env
sudoedit /etc/pred-block/scraper.env

docker build -t pred-block-kbo-scraper:local ai/kbo-scraper
docker compose --env-file /etc/pred-block/scraper.env \
  -f infra/compose/compose.scraper.yml config --quiet
docker compose --env-file /etc/pred-block/scraper.env \
  -f infra/compose/compose.scraper.yml up -d
docker compose --env-file /etc/pred-block/scraper.env \
  -f infra/compose/compose.scraper.yml ps
```

`compose.scraper.yml`에는 host `ports` 매핑이 없습니다. 8020은
`pred-block-ai-scraper-network`에 참여한 AI에서만 `http://kbo-scraper:8020`으로 접근합니다.
backend는 이 네트워크에 참여하지 않습니다. AI 컨테이너에는
`KBO_SCRAPER_BASE_URL=http://kbo-scraper:8020`을 `/etc/pred-block/ai.env`로 주입해야 합니다 —
AI 코드의 기본값은 `http://localhost:8020`이라 컨테이너에서는 동작하지 않습니다.
새 네트워크를 기존 컨테이너에 반영하려면 scraper 기동 후 AI와 backend Compose 서비스를
한 번 재생성합니다.

## EC2 AI 전용 pgvector

GPU 서버에서 생성한 임베딩을 저장할 pgvector는 BE PostgreSQL과 분리된
`pred-block-ai-data` Compose project로 실행합니다. DB 포트는 EC2 loopback에만 바인딩되며
공인망에 직접 노출하지 않습니다.

EC2에 환경 파일을 만들고 저장소의 예시 값을 실제 값으로 교체합니다. 실제 환경 파일과
비밀번호는 저장소에 커밋하지 않습니다. AI 애플리케이션과 pgvector가 통신할 공유 네트워크를
먼저 한 번 생성합니다.

```bash
DOCKER_SOCKET_GROUP="$(stat -c '%G' /var/run/docker.sock)"
sudo install -d -o root -g "$DOCKER_SOCKET_GROUP" -m 0750 /etc/pred-block
sudo install -o root -g "$DOCKER_SOCKET_GROUP" -m 0640 \
  infra/compose/ai-data.env.example /etc/pred-block/ai-data.env
sudoedit /etc/pred-block/ai-data.env
docker network inspect pred-block-ai-network >/dev/null 2>&1 || \
  docker network create --driver bridge pred-block-ai-network
```

호스트의 `127.0.0.1:5432`가 이미 사용 중이면 `AI_PGVECTOR_HOST_PORT`만 빈 포트로 바꿉니다.
컨테이너 내부 포트는 항상 `5432`입니다.

설정 검증과 최초 기동:

```bash
docker compose --env-file /etc/pred-block/ai-data.env \
  -f infra/compose/compose.ai-data.yml config --quiet
docker compose --env-file /etc/pred-block/ai-data.env \
  -f infra/compose/compose.ai-data.yml up -d
docker compose --env-file /etc/pred-block/ai-data.env \
  -f infra/compose/compose.ai-data.yml ps
```

확장·테이블·인덱스 확인:

```bash
docker compose --env-file /etc/pred-block/ai-data.env \
  -f infra/compose/compose.ai-data.yml exec pgvector \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "SELECT extversion FROM pg_extension WHERE extname = '\''vector'\'';"'

docker compose --env-file /etc/pred-block/ai-data.env \
  -f infra/compose/compose.ai-data.yml exec pgvector \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\\d+ kbo_stats"'
```

`init-ai-pgvector.sql`은 named volume이 비어 있는 최초 초기화에서만 자동 실행됩니다. 컨테이너를
재생성해도 `ai-pgvector-data` volume은 유지해야 하며, 운영 중 `docker compose down -v` 또는
volume 삭제 명령을 실행하지 않습니다.

`pred-block-ai`의 `chatbot` 서비스가 pgvector에 연결하려면 `/etc/pred-block/ai.env`에
`PGVECTOR_URL=postgresql://<user>:<password>@pgvector:5432/<db>`를 설정합니다. 같은 파일의
`KBO_CHATBOT_BASE_URL`은 기본값 `http://chatbot:8010`을 사용하므로 별도 지정하지 않아도 됩니다.

아래 기동 및 서비스 설명은 **로컬 `docker-compose.yml` 전용**입니다.

## 기동

```powershell
pnpm infra:up          # = docker compose -f infra/docker-compose.yml up -d
pnpm infra:down
```

## 서비스

| 서비스 | 컨테이너 | 호스트 포트 | 계정 | 용도 |
|---|---|---|---|---|
| `db` | `infra-db-1` | **5442** | `dev` / `dev` | 개발용 |
| `db-test` | `infra-db-test-1` | **5443** | `test` / `test` | 통합·e2e 테스트용 |
| `chain` | `infra-chain-1` | **8545** | — | Hardhat 노드 (chainId 31337) |

포트가 5432 가 아닌 이유는, 로컬에 이미 PostgreSQL 이 깔려 있는 사람과 충돌하지 않기 위해서입니다.

## 알아둘 것

### chain 은 그냥 뜨지 않습니다

`profile` 로 묶여 있어서 `--profile chain` 을 붙여야 합니다. DB만 필요한 사람이 체인 이미지까지 받지 않게 하려는 의도입니다.

```powershell
docker compose -f infra/docker-compose.yml --profile chain up -d
```

`Up (healthy)` 가 되면 RPC 가 실제로 응답하고 있다는 뜻입니다. 이미지의 `HEALTHCHECK` 가 10초마다 `eth_chainId` 를 확인합니다.

첫 빌드는 이미지를 만들어야 해서 1~2분 걸립니다. 빌드 컨텍스트가 `infra/` 가 아니라 **저장소 루트**인데, pnpm 락파일이 루트에만 있어 버전을 고정하려면 그래야 합니다.

### 데이터가 남는 것과 안 남는 것

| | 재시작하면 |
|---|---|
| `db` | **남습니다** — `dbdata` 볼륨에 저장 |
| `db-test` | 날아갑니다 — 테스트가 매번 비우므로 볼륨을 두지 않았습니다 |
| `chain` | **날아갑니다** — Hardhat 은 메모리 기반입니다 |

**체인을 재시작하면 배포한 컨트랙트가 사라집니다.** `pnpm chain:deploy:local` 을 다시 실행하세요.

> ⚠️ 체인을 갈아끼웠는데 백엔드 DB를 그대로 두면, 인덱서 커서가 새 체인보다 앞서 있어
> **앞부분 이벤트를 조용히 건너뜁니다.** 체인을 초기화했으면 `indexer_cursors` 도 비우세요.
> ([S15P21A503-65](https://ssafy.atlassian.net/browse/S15P21A503-65) 에서 자동 감지를 다룹니다.)

### 8545 는 하나만

`pnpm chain:node`(터미널 방식)와 `chain` 컨테이너는 같은 포트를 잡습니다. 둘 중 하나만 띄우세요.

## 관련 문서

- 세팅 절차 — [docs/SETUP.md](../docs/SETUP.md)
- 컨트랙트·배포 — [contracts/README.md](../contracts/README.md)
