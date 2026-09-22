# prod 최초 구성

EC2 에서 **prod 환경(`pred-block-prod`)을 처음 세울 때 사람이 손으로 하는 일**을 모은 문서다.
Jenkins 가 자동으로 하는 일은 여기 없다 — 그쪽은 [`CI-CD.md`](./CI-CD.md) 다.

| 이 문서가 다루는 것 | 이 문서가 다루지 않는 것 |
|---|---|
| 사람이 EC2 에 **한 번** 만들어 두는 것 (환경 파일 · Host Nginx · 관리자 계정) | Jenkins 기동과 CI/CD 절차 → [`CI-CD.md`](./CI-CD.md) §3 · §7 |
| prod 에만 해당하는 값과 그 근거 | 로컬 개발 환경과 수동 컨테이너 → [`README.md`](./README.md) |
| 비밀값을 **화면에 띄우지 않고** 다루는 방법 | dev 환경 구성 (이미 서 있다) |

## 전제

- 대상은 FE/BE 가 도는 EC2 한 대다. dev 와 **같은 호스트**이고 Compose project 로만 갈린다
  ([`CI-CD.md`](./CI-CD.md) §1).
- prod 공개 주소는 **`https://j15a503.p.ssafy.io/`** 다 (S15P21A503-552 · 2026-09-15 적용 · §4).
  **옛 주소 `http://j15a503.p.ssafy.io:8000/` 도 살아 있지만 서비스가 아니라 `301` 리다이렉트**다
  ([`nginx/pred-block-prod.conf`](./nginx/pred-block-prod.conf) 의 세 번째 server 블록).
  문서·Jira 에 흩어진 옛 링크를 살려 두기 위한 것이다.
  > ⚠️ **§2 는 TLS 가 없던 시점(8000 평문)에 쓰인 절이고 §4 가 그 위에 얹혔다.** §2 안의
  > `:8000` 서술은 그 단계의 것이다. 지금 상태는 §4 가 정한다 — §2 머리말을 먼저 읽는다.
- 외부 443 → FE `127.0.0.1:14000` · BE `127.0.0.1:13000` 이다 ([`CI-CD.md`](./CI-CD.md) §2).

## 순서

| 절 | 내용 | 티켓 | 상태 |
|---|---|---|---|
| [1](#1-prod-환경-파일-etcpred-blockprodenv) | prod 환경 파일 `/etc/pred-block/prod.env` | S15P21A503-534 | 이 문서에 있다 |
| [2](#2-host-nginx) | Host Nginx (외부 8000 → FE/BE 전달) | S15P21A503-535 | 이 문서에 있다 |
| 3 | prod 관리자 계정 | S15P21A503-536 | **비어 있다** |
| [4](#4-tls--lets-encrypt-인증서와-443-https) | TLS — 인증서와 443 https (8000 은 리다이렉트로) | S15P21A503-552 | 이 문서에 있다 · **적용 완료** |

1 → 2 → 3 순서로 수행한다. 셋이 끝나면 **S15P21A503-538 이 prod 최초 배포를 실행한다.**
1 이 없으면 배포 스크립트가 `Env file not found` 로 즉시 실패하므로 1 이 맨 앞이다.
**4 는 2 위에 얹는 절이고 2 를 되돌리지 않는다.** 처음부터 다시 세운다면 2 → 4 로 간다.

## 절을 이어 쓰는 사람에게

535 · 536 은 아래 규칙대로 `## 2.` · `## 3.` 을 이 파일에 덧붙인다.

1. 절 구성을 맞춘다 — **무엇을 만드나 → 절차 → 검증 → 아직 확인하지 못한 것.**
2. **실제 비밀값·개인키·비밀번호를 적지 않는다.** 자리 표시자(`<...>`)만 쓴다.
   검증 명령도 값이 stdout 에 나오지 않게 쓴다 (1-8 이 그 예다).
3. **다른 문서에 이미 있는 절차를 복제하지 않는다.** 링크를 건다. 복제하면 한쪽이 반드시 낡는다.
4. 값에 근거를 붙인다 — 저장소의 어느 파일·어느 줄에서 나왔는지.
5. EC2 에서 실행해 보지 않은 명령은 **그렇다고 적는다.** (이 문서의 §1 전체가 그렇다 — 1-9)

---

## 1. prod 환경 파일 `/etc/pred-block/prod.env`

> 🔴 **이 절의 명령은 EC2 에서 사람이 실행한다.** 작성자는 EC2 에 접속할 수단이 없어
> 실제로 돌려 보지 못했다. 근거는 전부 저장소의 파일이다 — 1-9 를 먼저 읽는다.

### 1-0. 선행 조건

- Docker Engine + Compose plugin, `sudo` 권한 ([`CI-CD.md`](./CI-CD.md) §2)
- 저장소 체크아웃 `/srv/pred-block/develop` ([`CI-CD.md`](./CI-CD.md) §3)
- **`contracts/.env` 의 `AMOY_PROD_PRIVATE_KEY` · `AMOY_PROD_RELAYER_PRIVATE_KEY` 를 확보했다**
  — prod 체인 개인키 두 개다 (1-4). 🔴 **dev 것과 다른 값이다**
- `/etc/pred-block/dev.env` 는 **대조용으로만** 쓴다 (1-4 의 `DIFF` 확인)

### 1-1. 이 파일을 누가 읽나

한 파일인데 소비자가 셋이다. 형식 규칙(아래)의 이유가 전부 여기에 있다.

| 경로 | 누가 | 무엇에 쓰나 |
|---|---|---|
| `docker compose --env-file` | [`deploy/deploy-compose.sh`](./deploy/deploy-compose.sh) `setup_app_target` | compose 파일의 `${POSTGRES_DB:?required}` 등 **보간** |
| 서비스 `env_file:` | [`compose/compose.yml`](./compose/compose.yml) `backend` | 백엔드 컨테이너 **환경변수 주입** |
| `docker run --env-file` | 같은 스크립트의 migration 일회성 컨테이너 | Prisma `migrate deploy` 의 `DATABASE_URL` |

**형식 규칙** — 셋이 모두 같은 파일을 읽으므로 가장 보수적인 쪽에 맞춘다.

- `KEY=VALUE` 한 줄. **`=` 좌우에 공백을 넣지 않는다.**
- **값을 따옴표로 감싸지 않는다.** 세 경로의 따옴표 처리가 같다고 보장할 수 없다
  (확인하지 못했다 — 1-9). 따옴표를 안 쓰면 그 차이 자체가 사라진다.
- **줄 끝 공백을 남기지 않는다.** 값의 일부로 들어갈 수 있다.
- **CRLF 줄바꿈을 쓰지 않는다.** Windows 에서 만든 파일을 올리면 값 끝에 `\r` 이 붙어
  주소·키가 조용히 틀어진다. 1-8 ④ 가 검사한다.
- 값에 `#` 을 쓰지 않는다. 이 파일의 값 중 `#` 이 필요한 것은 없다.

### 1-2. 파일을 만든다

디렉터리·권한은 [`CI-CD.md`](./CI-CD.md) §2 와 **같은 방식**이다 — Docker 소켓 그룹 기준
디렉터리 `0750` · 파일 `0640`.

```bash
# 🔴 먼저 확인한다. 이미 있으면 아래 install 이 내용을 날린다.
ls -l /etc/pred-block/prod.env 2>/dev/null && echo "이미 있다 — 만들지 말고 1-8 로 간다"
```

없을 때만 만든다.

```bash
DOCKER_GROUP="$(stat -c '%G' /var/run/docker.sock)"
sudo install -d -o root -g "$DOCKER_GROUP" -m 0750 /etc/pred-block
sudo install -o root -g "$DOCKER_GROUP" -m 0640 /dev/null /etc/pred-block/prod.env
sudo stat -c '%U %G %a %n' /etc/pred-block /etc/pred-block/prod.env
```

마지막 줄이 `root <docker그룹> 750 /etc/pred-block` 과
`root <docker그룹> 640 /etc/pred-block/prod.env` 를 출력해야 한다.

> `DOCKER_GROUP` 을 직접 `docker` 라고 적지 않는다. 호스트마다 소켓 그룹 이름이 다를 수 있어
> [`CI-CD.md`](./CI-CD.md) §2 도 `stat` 으로 읽는다. Jenkins 컨테이너가 이 소켓으로 배포하므로
> 그 그룹이 읽지 못하면 배포가 막힌다.

### 1-3. 비밀이 아닌 값을 먼저 채운다

편집기로 연다. 비밀값 네 줄(`POSTGRES_PASSWORD` · `DATABASE_URL` · 시크릿 2개)과 체인
개인키 두 줄은 **여기서 넣지 않는다** — 1-4 · 1-5 가 화면에 띄우지 않고 덧붙인다.

> ⚠️ 예외가 하나 있다. **`CHAIN_RPC_URL` 은 URL 안에 API 키가 들어 있다.** 편집기 안에서만
> 다루므로 이 절에서 채우되, 셸 히스토리에 남기거나 `echo`·`cat` 으로 꺼내지 않는다.
> 저장소에는 실제 값을 적지 않는다 — 아래 dotenv 예시가 자리 표시자인 이유다.

```bash
sudoedit /etc/pred-block/prod.env
```

```dotenv
# ── 공개 주소 ──
CORS_ORIGIN=http://j15a503.p.ssafy.io:8000

# ── PostgreSQL (dev 와 다른 이름 — 1-4) ──
POSTGRES_DB=<prod 전용 DB 이름>
POSTGRES_USER=<prod 전용 계정 이름>

# ── 체인 : Polygon Amoy (1-7) ──
CHAIN_ADAPTER=rpc
CHAIN_ID=80002
# 🔴 아카이브 RPC 여야 한다. 공개 RPC 를 그대로 쓰면 인덱서가 죽는다 — 아래 "RPC" 소절
CHAIN_RPC_URL=<Alchemy Amoy HTTPS 엔드포인트 — 키가 포함된 서버 전용 값>
# 🔴 prod 산출물에서 그대로 옮긴다 — contracts/deployments/80002.prod.json
#    dev 와 **다른 배포**다 (S15P21A503-704). dev 주소를 넣으면 두 환경이 같은 컨트랙트를
#    보게 되어 CI-CD.md 11-1 의 금지 상태가 된다.
# ⚠️ 세 값 중 둘이라도 같으면 부팅이 거부된다 — env.schema.ts 의 refine 이 막는다.
CHAIN_MARKET_ADDRESS=<80002.prod.json 의 PredictionMarket.address>
CHAIN_POINT_TOKEN_ADDRESS=<80002.prod.json 의 PointToken.address>
# 🔴 CHAIN_ADAPTER=rpc 면 **필수**다. 빠뜨리면 서버가 뜨지 않는다 (env.schema.ts:728-729)
CHAIN_PLAYER_CARD_ADDRESS=<80002.prod.json 의 PlayerCard.address>
CHAIN_CONFIRMATIONS=5
INDEXER_BATCH_BLOCKS=10
INDEXER_POLL_MS=3000
INDEXER_START_BLOCK=<이 파일을 쓰는 시점의 Amoy 현재 블록 — 배포 직전 블록>
CLOSE_MARGIN_SECONDS=45
RELAYER_EXPIRY_MARGIN_SECONDS=20
CHARGE_REMINT_AFTER_MINUTES=30

# ── AI ──
AI_ADAPTER=http
AI_BASE_URL=http://ai:8000
```

**각 값이 어디서 왔나.** 값을 옮겨 적을 때 원본을 확인한다 — 특히 주소 두 개는 눈으로
베끼지 말고 [`contracts/deployments/80002.prod.json`](../contracts/deployments/80002.prod.json) 에서 복사한다.

| 키 | 값의 출처 | 근거 |
|---|---|---|
| `CORS_ORIGIN` | prod 공개 주소 (확정값). 🔴 **지금 prod 에 들어 있는 값은 `https://j15a503.p.ssafy.io` 다** — 위 dotenv 예시의 `http://…:8000` 은 §4(TLS) 이전 값이고, 4-7 이 바꾼다 | `env.schema.ts:24` — 기본값이 `http://localhost:5173` 이라 **반드시 덮어야 한다**. `bootstrap.ts:53` 이 그대로 CORS origin 으로 쓴다 · 값의 근거는 **4-7** |
| `POSTGRES_DB` · `POSTGRES_USER` | 새로 정한다 | [`compose/compose.yml`](./compose/compose.yml) `${POSTGRES_DB:?required}` 등 3개 · [`CI-CD.md`](./CI-CD.md) §2 "서로 다른 값을 사용한다" |
| `POSTGRES_PASSWORD` | **1-5 에서 생성** | 같은 위치 |
| `DATABASE_URL` | **1-5 에서 조합** · 호스트는 `postgres:5432` 고정 | `env.schema.ts:25` · [`CI-CD.md`](./CI-CD.md) §2 |
| `CHAIN_ADAPTER` | `rpc` — prod 가 체인에 쓰는 유일한 환경 | `env.schema.ts:26` (기본값 없음) · [`CI-CD.md`](./CI-CD.md) §11 |
| `CHAIN_ID` | `80002` | [`../be/.env.example`](../be/.env.example) 맨 아래 Amoy 절 |
| `CHAIN_RPC_URL` | **Alchemy Amoy 엔드포인트.** 대시보드에서 복사한다 — 🔴 **URL 에 API 키가 들어 있어 저장소에 실제 값이 없다.** publicnode 를 쓰지 않는다 | 아래 "RPC 는 아카이브 노드여야 한다" (S15P21A503-578 실환경 확인) |
| `CHAIN_MARKET_ADDRESS` | `contracts.PredictionMarket.address` | [`contracts/deployments/80002.prod.json`](../contracts/deployments/80002.prod.json) |
| `CHAIN_POINT_TOKEN_ADDRESS` | `contracts.PointToken.address` | 같은 파일. **마켓 주소와 달라야 한다** (`env.schema.ts:363-374`) |
| `CHAIN_PLAYER_CARD_ADDRESS` | `contracts.PlayerCard.address` | 같은 파일. 🔴 **`rpc` 면 필수** (`env.schema.ts:145` · refine `:728-729`). 마켓·토큰 주소와도 **달라야 한다** (`:737-744`) |
| `CHAIN_ADMIN_PRIVATE_KEY` | 🔴 **prod 전용 키** — `contracts/.env` 의 `AMOY_PROD_PRIVATE_KEY` (1-4) | prod 컨트랙트의 `admin` 은 **prod 키로 고정**됐고 setter 가 없다. dev 키를 넣으면 `NotAdmin` 이다 |
| `CHAIN_RELAYER_PRIVATE_KEY` | 🔴 **prod 전용 키** — `contracts/.env` 의 `AMOY_PROD_RELAYER_PRIVATE_KEY` (1-4) | 같은 근거(`NotRelayer`). 관리자 키와도 **달라야 한다** (`env.schema.ts:384-395`) |
| `CHAIN_CONFIRMATIONS` | `5` 유지 — Alchemy 는 `finalized` 태그를 지원한다 (폴백 노드면 `64` — 1-7) | [`../be/.env.example`](../be/.env.example) Amoy 절 · 578 실환경 확인 |
| `INDEXER_BATCH_BLOCKS` | `10` | 🆕 Alchemy 무료 티어의 `eth_getLogs` 상한이 **10 블록**이다. 생략하면 기본 500 이라 매 틱 거절된다 — 아래 "RPC" 소절 |
| `INDEXER_POLL_MS` | `3000` (기본값과 같지만 명시한다) | 위 배치 값과 짝이다 — 아래 "RPC" 소절 |
| `INDEXER_START_BLOCK` | 🔴 **배포 직전 블록.** `80002.prod.json` 의 `deploymentBlock` 중 앞선 값 | 아래 "RPC" 소절. `env.schema.ts` 가 1 을 거부한다 |
| `CLOSE_MARGIN_SECONDS` | `45` | Amoy 절 — S15P21A503-370 실측 |
| `RELAYER_EXPIRY_MARGIN_SECONDS` | `20` | 같은 근거. `CLOSE_MARGIN_SECONDS` 보다 **작아야 한다** (`env.schema.ts:418`) |
| `CHARGE_REMINT_AFTER_MINUTES` | `30` | `env.schema.ts:171-177` — **필수 · 기본값 없음.** Amoy 도 30 |
| `WALLET_CHALLENGE_SECRET` · `JWT_SECRET` | **1-5 에서 생성** | `env.schema.ts:299` · `304` · refine `396` |
| `AI_ADAPTER` · `AI_BASE_URL` | `http` + `http://ai:8000` | `env.schema.ts:305-306` · refine `380` · [`README.md`](./README.md) "Backend–AI–kbo-scraper 내부 통신" |

> 🔴 **티켓 완료 기준에는 없지만 빠뜨리면 백엔드가 아예 뜨지 않는 키가 둘 있다** —
> `CHARGE_REMINT_AFTER_MINUTES` 와 `AI_ADAPTER`. 둘 다 zod 기본값이 없다.
> 완료 기준만 체크리스트로 쓰면 이 둘이 빠진다.

**RPC 는 아카이브 노드여야 한다** — 이 네 줄(`CHAIN_RPC_URL` · `INDEXER_BATCH_BLOCKS` ·
`INDEXER_POLL_MS` · `INDEXER_START_BLOCK`)은 서로 묶여 있다. 하나만 옮겨 적으면 깨진다.
근거는 전부 S15P21A503-578 이 prod EC2 에서 실제로 겪은 것이다 —
[결과 문서](../docs/result/infra/S15P21A503-578-archive-rpc.md)에 사고 순서가 있다.

**① 공개 RPC(`polygon-amoy-bor-rpc.publicnode.com`)로는 인덱서가 동작하지 않는다.**
그 노드는 과거 로그를 pruning 한다. 증상은 `/health` 의
`indexer.consecutiveFailures` 가 계속 오르고(실측 482) `safeHead` · `lastProcessedBlock`
이 **둘 다 `null`**, 로그에 `-32701 History has been pruned` 와 `403 Forbidden` 이다.

> 🔴 **이 고장은 겉보기에 정상으로 보인다.** 관리자 트랜잭션(이벤트 생성 · 민팅 · 정산)은
> *현재 블록* 작업이라 그대로 **성공한다.** 과거를 요구하는 인덱서만 막힌다. 그래서
> "이벤트가 만들어지니 체인은 정상" 이라고 읽으면 원인을 놓친다. 인덱싱이 멈춘 것이므로
> 베팅 확정 표시 · 상금 수령 반영 · 정산이 화면에 영영 올라오지 않는다.

> 🔴 **검증은 `eth_getLogs` 로 한다.** `eth_chainId` 는 물론이고
> `eth_getBlockByNumber` 로도 통과해 버리는 노드가 있다 — publicnode · drpc · zan 이
> 그랬다. **인덱서가 쓰는 메서드는 `eth_getLogs` 다.** 노드를 바꿀 때마다 그 메서드로,
> 충분히 과거인 블록 범위를 물어봐서 확인한다.

**② 공개 게이트웨이는 처리량이 모자란다.** 아카이브를 만족하는 공개 게이트웨이로 옮겨도
`-32005 rate limit exceeded` 가 나온다. 실제로 충전 2건과 이벤트 생성 1건이
`CHAIN_UNREACHABLE` 로 실패했다 — ethers 가 HTTP 429 를 `SERVER_ERROR` 로 감싸므로
어댑터가 그렇게 분류한다. **인덱서 폴링과 트랜잭션 전송이 같은 RPC 할당량을 두고 경쟁하는
구조**라 전송이 밀린다. 그래서 전용 키가 있는 엔드포인트를 쓴다.

**③ `INDEXER_BATCH_BLOCKS=10` 은 Alchemy 무료 티어가 강제하는 값이다.** 그 티어의
`eth_getLogs` 범위 상한이 10 블록이다. 인덱서 범위는 `be/src/indexer/indexer.service.ts`
에서 `from = cursor + 1` · `to = min(cursor + BATCH, safeHead)` 라 **정확히 10 블록**이
된다. 이 줄이 없으면 기본값 500 으로 매 틱 거절당한다. 짝인 `INDEXER_POLL_MS=3000` 은
Amoy 가 1초에 1블록이므로 **3초마다 10블록 = 생산 속도의 3배**라 머리를 따라잡는다.

**④ `INDEXER_START_BLOCK` 은 배포 직전 블록으로 넣는다.** 배치 10 은 초당 3.3 블록이라
**10만 블록만 뒤처져도 약 8시간**이고, 재배포 전 블록을 그대로 두면 사실상 멈춘 것과 같다.
prod DB 는 비어 있고 과거 `EventCreated` 는 대응하는 대기 줄이 없어 어차피 건너뛰므로
**잃는 것이 없다.**

🔴 **dev·prod 가 서로 다른 배포를 쓴다** (S15P21A503-704, 2026-09-18). prod 는
[`../contracts/deployments/80002.prod.json`](../contracts/deployments/80002.prod.json) 의
`deploymentBlock` 중 앞선 값(`PointToken`)을 넣는다. dev 는 `80002.dev.json` 을 본다.

> ⚠️ **FE 의 `VITE_CHAIN_RPC_URL` 은 바꾸지 않는다.** 지갑 네트워크 등록에만 쓰이고
> `eth_getLogs` 를 하지 않는다. `VITE_` 값은 **브라우저 번들에 그대로 박히므로** 키가 든
> URL 을 넣으면 그 키가 공개된다.

**`AI_ADAPTER` 선택** — `pred-block-ai` 가 아직 안 떠 있어도 `http` 로 둔다.

| 값 | 뜻 | 대가 |
|---|---|---|
| `http` (**권장**) | 백엔드가 `pred-block-backend-ai-network` 로 AI 를 부른다 | AI 가 안 떠 있으면 수집 잡이 실패한다. **부팅은 된다** |
| `fallback` | AI 없이 뜬다 | 사전 정보가 전부 "정보 없음" 이고 경기 일정이 빈 목록이라 `kbo_games` 가 채워지지 않는다 ([`../be/.env.example`](../be/.env.example)) — prod 화면이 성립하지 않는다 |

`NOTI_ADAPTER` 는 기본값이 `console` 이라 적지 않아도 된다 (`env.schema.ts:343`).

### 1-4. dev 와 반드시 달라야 하는 값 — **예외는 없다**

| 키 | dev 와 | 왜 |
|---|---|---|
| `POSTGRES_DB` · `POSTGRES_USER` · `POSTGRES_PASSWORD` | **다르다** | [`CI-CD.md`](./CI-CD.md) §2 의 원칙. 같은 Docker daemon 위의 다른 project 라 계정을 공유하면 분리가 이름뿐이 된다 |
| `JWT_SECRET` | **다르다** | 같으면 dev 에서 발급한 토큰이 prod 에서 그대로 통한다 |
| `WALLET_CHALLENGE_SECRET` | **다르다** | 같으면 dev 챌린지 서명으로 prod 지갑 소유권을 증명할 수 있다 |
| `CORS_ORIGIN` | **다르다** | prod 는 8000, dev 는 8001 ([`CI-CD.md`](./CI-CD.md) §2) |
| `CHAIN_ADAPTER` | **같다** (둘 다 `rpc`) | 분리 배포 이후의 정상 구성이다 — [`CI-CD.md`](./CI-CD.md) **§11-2** |
| `CHAIN_MARKET_ADDRESS` · `CHAIN_POINT_TOKEN_ADDRESS` · `CHAIN_PLAYER_CARD_ADDRESS` | **다르다** | 서로 다른 배포다 — `80002.dev.json` vs `80002.prod.json` |
| **`CHAIN_ADMIN_PRIVATE_KEY`** | 🔴 **다르다** | 아래 |
| **`CHAIN_RELAYER_PRIVATE_KEY`** | 🔴 **다르다** | 아래 |

같은 파일 안에서도 `JWT_SECRET ≠ WALLET_CHALLENGE_SECRET` 이어야 한다. 같으면 부팅이
실패한다 (`env.schema.ts:396-398`) — 하나가 새는 순간 둘 다 무력화되는 구조를 막는 것이다.

#### 🔴 개인키 두 개는 dev 와 **달라야** 한다

> ⚠️ **이 절은 2026-09-21 에 뒤집혔다**([-840](https://ssafy.atlassian.net/browse/S15P21A503-840)).
> 전에는 *"prod 는 dev 와 같은 Amoy 배포를 공유하므로 두 키를 복사하라"* 고 적혀 있었다.
> **그 전제가 2026-09-18 에 깨졌다** — [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가
> dev·prod 를 **서로 다른 컨트랙트**로 갈라 배포했다.

`PredictionMarket` 은 생성자에서 `admin` 과 `relayer` 를 고정하고 **그 둘을 바꾸는 setter 가
없다** — 이건 그대로다. 달라진 것은 **고정된 값이 배포마다 다르다**는 점이다.

| | `PredictionMarket` | `admin()` | `relayer()` |
|---|---|---|---|
| dev (`80002.dev.json`) | `0x320a…65f4` | `0xca27…1606` | `0x3f75…d915` |
| prod (`80002.prod.json`) | `0x5738…bE24` | `0x4e39…47f5` | `0xf9f6…9c75` |

**네 주소가 전부 다르다.** 그래서 **dev 키를 prod 에 넣으면 컨트랙트가 `NotAdmin` ·
`NotRelayer` 로 되돌려 이벤트 생성도 정산도 되지 않는다.** 전 판본의 결론과 정확히 반대다.

prod 에 넣을 값은 `contracts/.env` 의 **`AMOY_PROD_PRIVATE_KEY` ·
`AMOY_PROD_RELAYER_PRIVATE_KEY`** 다. 키가 넷으로 갈려 있는 이유가 이것이다
(`contracts/scripts/lib/deploy-env.ts:38-39` · [`contracts/README.md`](../contracts/README.md) 의 Amoy 절).

**나머지 비밀값과 마찬가지로 전부 달라야 한다. 예외는 없다.**

```bash
# 값을 출력하지 않고, 두 키가 dev 와 다른지만 본다
for k in CHAIN_ADMIN_PRIVATE_KEY CHAIN_RELAYER_PRIVATE_KEY; do
  d="$(sudo sed -n "s/^$k=//p" /etc/pred-block/dev.env  | sha256sum | cut -c1-8)"
  p="$(sudo sed -n "s/^$k=//p" /etc/pred-block/prod.env | sha256sum | cut -c1-8)"
  if [ "$d" = "$p" ]; then echo "$k SAME  🔴 고쳐야 한다"; else echo "$k DIFF  ok"; fi
done
```

🔴 **`SAME` 이 나오면 prod 가 체인에 아무것도 쓰지 못하는 상태다.** 위 `AMOY_PROD_*` 값으로
`/etc/pred-block/prod.env` 를 고치고 prod 백엔드를 재생성한다.

#### dev 와 prod 가 동시에 `rpc` 인 것은 정상이다

배포가 갈려 있으면 **관리자·릴레이어 계정도 갈라지므로 논스를 다투지 않는다.**
근거와 *"다시 금지가 되는 조건"* 은 [`CI-CD.md`](./CI-CD.md) **§11-1 · §11-2** 에 있다
(S15P21A503-533 · -704). **여기서 다시 쓰지 않는다.**

> ⚠️ §11 은 S15P21A503-533 이 머지된 뒤에 존재한다. 이 문서를 쓴 시점의 `develop`
> (`fdbb481`) 에서는 `CI-CD.md` 가 §10 에서 끝난다. §11 이 안 보이면 533 이 아직 머지되지
> 않은 것이다 — **prod 를 `rpc` 로 올리기 전에 dev 가 `mock` 인지 반드시 확인한다.**

### 1-5. 비밀값을 만든다 — 화면에 띄우지 않고

생성 방식은 [`../be/.env.example`](../be/.env.example) 이 정한 것을 따른다.

```text
openssl rand -hex 32
  또는 node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**값을 출력하지 않고 파일에 바로 덧붙인다.** 아래는 셸 변수를 거칠 뿐 어느 줄도 값을
stdout 에 내지 않는다.

```bash
# ① 애플리케이션 시크릿 2개 — 서로 달라야 한다
wallet_secret="$(openssl rand -hex 32)"
jwt_secret="$(openssl rand -hex 32)"
[ "$wallet_secret" != "$jwt_secret" ] || echo "같은 값이 나왔다 — 다시 실행한다"

printf 'WALLET_CHALLENGE_SECRET=%s\n' "$wallet_secret" \
  | sudo tee -a /etc/pred-block/prod.env >/dev/null
printf 'JWT_SECRET=%s\n' "$jwt_secret" \
  | sudo tee -a /etc/pred-block/prod.env >/dev/null
unset wallet_secret jwt_secret
```

```bash
# ② DB 비밀번호와 접속 URL — 같은 값을 두 줄에 쓰므로 한 번만 생성해 변수에 담는다
#    hex 를 쓰는 이유: URL 에 그대로 넣어도 퍼센트 인코딩이 필요 없다
pg_user="$(sudo sed -n 's/^POSTGRES_USER=//p' /etc/pred-block/prod.env)"
pg_db="$(sudo sed -n 's/^POSTGRES_DB=//p' /etc/pred-block/prod.env)"
pg_pass="$(openssl rand -hex 24)"

printf 'POSTGRES_PASSWORD=%s\n' "$pg_pass" \
  | sudo tee -a /etc/pred-block/prod.env >/dev/null
printf 'DATABASE_URL=postgresql://%s:%s@postgres:5432/%s\n' "$pg_user" "$pg_pass" "$pg_db" \
  | sudo tee -a /etc/pred-block/prod.env >/dev/null
unset pg_pass pg_user pg_db
```

- `POSTGRES_USER` · `POSTGRES_DB` 를 파일에서 되읽으므로 `DATABASE_URL` 과 어긋날 수 없다.
  1-3 을 먼저 저장해 두어야 한다.
- 셸 히스토리에는 **명령만** 남고 값은 남지 않는다. `unset` 으로 변수도 지운다.
- 이 절차를 두 번 실행하면 같은 키가 두 줄이 된다. 1-8 ② 로 확인한다.

편집·추가가 끝났으면 **권한을 다시 못박는다.** 편집기나 리다이렉션이 보존해 주기를 기대하지
않는다.

```bash
DOCKER_GROUP="$(stat -c '%G' /var/run/docker.sock)"
sudo chown root:"$DOCKER_GROUP" /etc/pred-block/prod.env
sudo chmod 0640 /etc/pred-block/prod.env
sudo stat -c '%U %G %a %n' /etc/pred-block/prod.env
```

### 1-6. 넣으면 안 되는 것

| 넣지 않는다 | 왜 |
|---|---|
| `APP_ENV_FILE` | [`deploy/deploy-compose.sh`](./deploy/deploy-compose.sh) `setup_app_target` 이 **이 파일의 경로 자체**를 export 한다. 파일 안에 적으면 값의 출처가 둘이 되고, [`compose/compose.yml`](./compose/compose.yml) 의 `env_file:` 때문에 그 값이 백엔드 컨테이너 환경변수로도 들어간다 |
| `BE_IMAGE` · `FE_IMAGE` | 같은 스크립트가 배포 인자로 정하고, `config` 모드에서는 **실행 중인 컨테이너에서 읽어** 다시 넣는다(`require_running_image`). 파일에 박아 두면 "지금 뜬 이미지"가 두 곳에서 서로 다르게 읽혀 rollback 이 엉킨다. [`CI-CD.md`](./CI-CD.md) §2 도 같은 규칙이다 |
| `VITE_` 로 시작하는 값 전부 | **아무 효과가 없다.** FE 는 정적 번들을 nginx 가 서빙할 뿐이라 컨테이너 환경변수를 읽지 않는다. `VITE_` 값은 Vite 가 **빌드 시점**에 번들로 인라인하므로 들어갈 수 있는 자리는 [`compose/fe.build.args`](./compose/fe.build.args) 뿐이다 ([`CI-CD.md`](./CI-CD.md) §2) |
| `SHADOW_DATABASE_URL` | 배포는 `prisma migrate deploy` 만 실행한다([`../be/Dockerfile`](../be/Dockerfile) `migration` 타깃). 셰도우 DB 는 `migrate dev` · `migrate diff` 전용이고 그쪽은 DB 를 만들었다 지운다. [`CI-CD.md`](./CI-CD.md) §2 가 "배포 환경에는 설정하지 않는다" 로 못박았고, 완료 기준에도 들어 있다 |
| `KBO_SCRAPER_BASE_URL` | 백엔드가 읽지 않는다 — `env.schema.ts` 에 없고 `be/` 어디에도 참조가 없다. backend → scraper 직접 접근은 S15P21A503-485 가 없앴다. 이 값은 `/etc/pred-block/ai.env` 에만 필요하다. ⚠️ [`README.md`](./README.md) 에 prod.env 에 넣으라는 **낡은 서술이 남아 있다** |
| `PORT` | [`compose/compose.yml`](./compose/compose.yml) 이 `environment: PORT: 3000` 으로 주므로 이 파일 값보다 우선한다. 적어도 무시되고 혼란만 준다 |
| `NODE_ENV` | 런타임 이미지가 `NODE_ENV=production` 으로 구워져 있다([`../be/Dockerfile`](../be/Dockerfile)). 이 파일에 잘못 적으면 **이미지 값을 덮어쓴다** |

### 1-7. 체인 값 — prod 에 해당하는 주의사항

[`../be/.env.example`](../be/.env.example) 맨 아래 Amoy 절이 원본이다. 그중 **prod 에 해당하는
것만** 옮긴다.

**① 🔴 아카이브 노드를 쓴다. 공개 RPC 로는 인덱서가 돌지 않는다.**

두 가지가 각각 다른 이유로 막는다.

- `rpc-amoy.polygon.technology`(공식 공개 RPC)는 이 개발망에서 **DNS 해석 자체가 안 된다**
  (`getaddrinfo ENOTFOUND`). 인덱서가 매 틱 실패한다
- `polygon-amoy-bor-rpc.publicnode.com` 은 닿기는 하지만 **과거 로그를 pruning 한다.**
  인덱서가 한 건도 처리하지 못한다 (`-32701 History has been pruned`)

그래서 prod 는 **키가 든 Alchemy Amoy 엔드포인트**를 쓴다. 근거·실측·`INDEXER_*` 세 줄과의
짝은 **1-3 의 "RPC 는 아카이브 노드여야 한다" 소절**에 있다 — **여기서 다시 쓰지 않는다**
(S15P21A503-578).

다른 RPC 로 바꿔야 하면(<https://chainlist.org/chain/80002>) **쓰기 전에 `eth_getLogs` 로
확인한다.**

> 🔴 **`eth_chainId` 만으로는 부족하다.** `0x13882`(=80002)는 pruning 하는 노드도 그대로
> 돌려주고, `eth_getBlockByNumber` 로도 통과하는 노드가 있다. **인덱서가 실제로 쓰는
> 메서드는 `eth_getLogs` 다** (1-3 소절).

```bash
# ⓐ 체인이 맞는가 — 0x13882 (=80002). 이것만으로는 부족하다
curl -s -X POST <RPC 주소> -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'

# ⓑ 🔴 과거 로그를 주는가 — 충분히 과거인 10 블록 범위를 물어본다 (<from>/<to> 는 16진수)
curl -s -X POST <RPC 주소> -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"<from>","toBlock":"<to>"}]}'
```

ⓑ 가 `result` 배열(비어 있어도 된다)을 주면 통과다. `-32701` 이나 `403` 이 오면 **그 노드로는
인덱서가 돌지 않는다.**

**② 공개 RPC 는 노드 여러 대로 로드밸런싱된다.** 방금 보낸 트랜잭션을
`eth_getTransactionByHash` 로 바로 조회하면 그 트랜잭션을 못 본 노드에 걸려 `null` 이 올 수
있다. **그걸 "안 나갔다"로 판정하면 이중 지급이 난다**(S15P21A503-336). 장애를 손으로 볼 때도
같다 — 한 번의 `null` 을 증거로 쓰지 않는다.

**③ `CHAIN_CONFIRMATIONS=5` 는 전제가 있는 값이다.** 확정 판정과 인덱싱이 Polygon 의
`finalized` 블록 태그를 쓰도록 바뀌어(S15P21A503-430 · -509) **태그를 주는 노드에서는 이
값이 쓰이지 않는다.** 그래서 5 로 둔다.

> 🔴 기동 로그에 `finalized 블록 태그를 지원하지 않는 노드입니다` **warn 이 뜨면 그 노드는
> 폴백 경로**이고, 그때는 이 값이 확정 경계이자 인덱싱 마진 그 자체가 된다. **`64` 로
> 올린다.** prod 최초 기동 로그에서 이 줄을 반드시 확인한다.

**④ `INDEXER_START_BLOCK` 을 빠뜨리지 않는다.** 기본값 1 로 두면 500 블록씩 9만 틱을 돌다
공개 RPC 에 차단되고 **그동안 아무 이벤트도 잡지 못한다.** 지금은 `env.schema.ts:434-445`
가 부팅을 막아 주므로 조용한 실패가 아니라 부팅 실패로 드러난다.

**⑤ 두 마진은 함께 움직인다.** `CLOSE_MARGIN_SECONDS(45) > RELAYER_EXPIRY_MARGIN_SECONDS(20)`
이어야 한다. 어기면 화면 마감 시점의 강제 플러시 대상이 그 직전 틱에 만료 거절되어
**마감 직전 베팅이 통째로 사라진다.** `env.schema.ts:418` 이 부팅 시점에 막는다.
값 자체는 S15P21A503-370 이 Amoy 에서 실측해 정했다 — 전송 실측치는 약 2초지만 공개 RPC 의
레이트리밋·일시 장애라는 **꼬리**를 흡수하려고 10배를 잡은 것이다.

**⑥ 두 계정 모두 가스(POL)가 있어야 한다.** 관리자·릴레이어 계정이 각각 트랜잭션을 보낸다
(S15P21A503-366). 잔액이 0 이면 기동은 되고 전송에서만 실패한다.

**⑦ prod 와 dev 를 동시에 `rpc` 로 두지 않는다.** → [`CI-CD.md`](./CI-CD.md) §11 (1-4 참고).

### 1-8. 다 썼으면 확인한다 — 값을 화면에 띄우지 않고

> 🔴 **`cat` · `less` · `sudoedit` 로 파일 전체를 훑어 확인하지 않는다.** 개인키 두 개와
> 시크릿 두 개, DB 비밀번호가 한 파일에 있다. 아래 명령은 모두 **값을 stdout 에 내지 않는다.**

**① 권한과 소유 그룹**

```bash
sudo stat -c '%U %G %a %n' /etc/pred-block/prod.env
```

`root <docker그룹> 640 /etc/pred-block/prod.env` — 완료 기준 6.

**② 키가 전부 있고 중복이 없다** (키 이름만 출력한다)

```bash
sudo cut -d= -f1 /etc/pred-block/prod.env | grep -vE '^(#|$)' | sort | uniq -c
```

다음 22개가 **각각 정확히 1번씩** 나와야 한다 (1-3 에서 16개 · 1-4 에서 2개 · 1-5 에서 4개).

```text
AI_ADAPTER  AI_BASE_URL  CHAIN_ADAPTER  CHAIN_ADMIN_PRIVATE_KEY  CHAIN_CONFIRMATIONS
CHAIN_ID  CHAIN_MARKET_ADDRESS  CHAIN_PLAYER_CARD_ADDRESS  CHAIN_POINT_TOKEN_ADDRESS
CHAIN_RELAYER_PRIVATE_KEY  CHAIN_RPC_URL  CHARGE_REMINT_AFTER_MINUTES
CLOSE_MARGIN_SECONDS  CORS_ORIGIN  DATABASE_URL  INDEXER_START_BLOCK  JWT_SECRET
POSTGRES_DB  POSTGRES_PASSWORD  POSTGRES_USER  RELAYER_EXPIRY_MARGIN_SECONDS
WALLET_CHALLENGE_SECRET
```

**③ 넣으면 안 되는 키가 없다** (1-6)

```bash
sudo cut -d= -f1 /etc/pred-block/prod.env \
  | grep -nE '^(APP_ENV_FILE|BE_IMAGE|FE_IMAGE|SHADOW_DATABASE_URL|VITE_|PORT|NODE_ENV|KBO_SCRAPER_BASE_URL)'
```

**아무것도 출력되지 않아야 한다**(종료코드 1). `SHADOW_DATABASE_URL` 이 없다는 것이 완료 기준 5 다.

**④ 형식이 깨지지 않았다** (1-1)

```bash
# CRLF 가 섞였는가 — 0 이어야 한다
sudo grep -c $'\r' /etc/pred-block/prod.env

# 값이 따옴표로 시작하는 줄 수 — 0 이어야 한다 (값 자체는 출력하지 않는다)
sudo sed -n 's/^[A-Za-z_][A-Za-z0-9_]*=//p' /etc/pred-block/prod.env | grep -c '^["'"'"']'

# KEY=VALUE 도 주석도 빈 줄도 아닌 줄이 있는가 — 아무것도 출력되지 않아야 한다
sudo cut -d= -f1 /etc/pred-block/prod.env | grep -nvE '^([A-Za-z_][A-Za-z0-9_]*|#.*|)$'
```

**⑤ 비밀값이 조건을 만족한다** (값 대신 길이와 해시만 본다)

```bash
# 길이 — openssl rand -hex 32 면 65 (개행 1자 포함). 최소 요건은 32자다
sudo sed -n 's/^JWT_SECRET=//p'              /etc/pred-block/prod.env | wc -c
sudo sed -n 's/^WALLET_CHALLENGE_SECRET=//p' /etc/pred-block/prod.env | wc -c
```

```bash
# dev 와 같은가 / 다른가 — 해시 앞 8자만 비교한다
for k in POSTGRES_USER POSTGRES_DB POSTGRES_PASSWORD JWT_SECRET WALLET_CHALLENGE_SECRET \
         CHAIN_ADMIN_PRIVATE_KEY CHAIN_RELAYER_PRIVATE_KEY; do
  d="$(sudo sed -n "s/^$k=//p" /etc/pred-block/dev.env  | sha256sum | cut -c1-8)"
  p="$(sudo sed -n "s/^$k=//p" /etc/pred-block/prod.env | sha256sum | cut -c1-8)"
  printf '%-30s dev=%s prod=%s %s\n' "$k" "$d" "$p" \
    "$([ "$d" = "$p" ] && echo SAME || echo DIFF)"
done
```

기대하는 결과다.

| 키 | 기대 |
|---|---|
| `POSTGRES_USER` · `POSTGRES_DB` · `POSTGRES_PASSWORD` | `DIFF` — 완료 기준 1 |
| `JWT_SECRET` · `WALLET_CHALLENGE_SECRET` | `DIFF` — 완료 기준 2 |
| `CHAIN_ADMIN_PRIVATE_KEY` · `CHAIN_RELAYER_PRIVATE_KEY` | 🔴 **`DIFF`** — 1-4. `SAME` 이면 **prod 가 체인에 쓰지 못한다** |

> ⚠️ 해시가 `e3b0c442` 로 나오면 **그 키가 그 파일에 없다는 뜻이다**(빈 입력의 SHA-256).
> `DIFF` 로 보이지만 통과가 아니다.

시크릿 둘이 서로 다른지도 본다 (같으면 부팅이 실패한다).

```bash
a="$(sudo sed -n 's/^JWT_SECRET=//p'              /etc/pred-block/prod.env | sha256sum)"
b="$(sudo sed -n 's/^WALLET_CHALLENGE_SECRET=//p' /etc/pred-block/prod.env | sha256sum)"
[ "$a" = "$b" ] && echo "같다 — 고쳐야 한다" || echo "다르다 — OK"
unset a b
```

**⑥ `DATABASE_URL` 의 호스트가 `postgres:5432` 다** (비밀번호 부분을 잘라 낸다 — 완료 기준 1)

```bash
sudo sed -n 's/^DATABASE_URL=//p' /etc/pred-block/prod.env | sed 's|^.*@||'
```

`postgres:5432/<DB 이름>` 이 나와야 한다. `localhost` 나 `127.0.0.1` 이면 틀렸다 —
백엔드는 Compose 내부 네트워크에서 서비스 이름으로 DB 를 찾는다.

**⑦ Compose 가 이 파일로 렌더링된다**

```bash
cd /srv/pred-block/develop
APP_ENV_FILE=/etc/pred-block/prod.env \
BE_IMAGE=registry.invalid/be:unset FE_IMAGE=registry.invalid/fe:unset \
BE_HOST_PORT=13000 FE_HOST_PORT=14000 \
docker compose --env-file /etc/pred-block/prod.env \
  -f infra/compose/compose.yml -f infra/compose/compose.prod.yml config --quiet
```

아무것도 출력되지 않고 종료코드가 0 이면 `POSTGRES_DB` · `POSTGRES_USER` ·
`POSTGRES_PASSWORD` 세 개가 다 있다는 뜻이다(`${...:?required}`).

> 🔴 **`--quiet` 를 빼지 않는다.** 렌더링 결과에 이 파일의 값이 펼쳐져 나올 수 있다
> (확인하지 못했다 — 1-9). `BE_IMAGE`/`FE_IMAGE` 의 `registry.invalid` 는 렌더링용
> 자리 표시자일 뿐 배포와 무관하다.
>
> ⚠️ 이 검사는 **백엔드 env 스키마를 검증하지 않는다.** zod 검증은 실제 기동 때 일어난다.

**⑧ 마무리**

- 이 절차에서 만든 **백업 파일이 있으면 지운다.** 같은 비밀값을 담고 있다.
- 값을 확인한다고 파일을 편집기로 열어 두지 않는다.

**실제 통과 여부는 S15P21A503-538(prod 최초 배포)에서 드러난다.** 위 ①~⑦ 은 배포 전에
걸러 낼 수 있는 것만 본다.

### 1-9. 아직 확인하지 못한 것

- **이 절의 명령을 EC2 에서 실행해 보지 않았다.** 작성자에게 접속 수단이 없다. 근거는 전부
  저장소 파일이며, 명령 자체는 [`CI-CD.md`](./CI-CD.md) §2 · §11 과 [`README.md`](./README.md)
  에 이미 쓰인 방식을 따랐다.
- 🔴 **`/etc/pred-block/prod.env` 의 현재 내용을 보지 못했다.** 이 문서는 2026-09-21 까지
  *"두 개인키를 dev 에서 복사하라"* 고 잘못 안내했다([-840](https://ssafy.atlassian.net/browse/S15P21A503-840)).
  **그 안내대로 세팅된 적이 있다면 prod 는 지금도 체인에 쓰지 못하는 상태다.**
  1-4 의 `DIFF` 확인을 **가장 먼저** 돌려서 실제 값을 판정한다 — 문서를 고쳤다고
  운영 설정이 따라 고쳐지지는 않는다.
- **prod PostgreSQL 볼륨이 이미 있는지 모른다.** `postgres` 이미지는 데이터 디렉터리가
  비어 있을 때만 `POSTGRES_USER`/`POSTGRES_PASSWORD` 로 초기화한다. 이전 시도로 볼륨이
  남아 있으면 여기서 정한 비밀번호가 반영되지 않고 백엔드가 인증 실패로 뜨지 않는다.

  ```bash
  docker volume ls --filter name=pred-block-prod
  ```

  비어 있으면 그대로 진행한다. 볼륨이 있는데 안에 데이터가 없다고 **확신할 때만** 지운다 —
  운영 데이터가 들어 있으면 되돌릴 수 없다.
- **세 소비자(1-1)의 따옴표 처리가 같은지 확인하지 않았다.** 그래서 따옴표를 쓰지 않는
  규칙으로 우회했다.
- **노드가 `finalized` 태그를 지원하는지 확인하지 못했다.** prod 백엔드 첫 기동 로그에서
  확인한다 (1-7 ③).

---

## 2. Host Nginx

> ✅ **이 절은 EC2 에 적용돼 있다.** 호스트 파일은
> `/etc/nginx/sites-available/pred-block-prod` 이고 `sites-enabled` 에서 심링크로 걸려 있다
> (S15P21A503-569 · -552). 아래는 다시 세우거나 다른 호스트로 옮길 때 쓰는 런북이다.
> 2-2 가 현재 상태를 먼저 읽고 경우를 가르는 구조는 그대로 둔다.
>
> 🔴 **이 절은 TLS 가 없던 시점(8000 평문)의 절이고 그 위에 §4 가 얹혔다.** 지금 호스트에
> 있는 것은 **443 · 80 · 8000 세 블록**이다 ([`nginx/pred-block-prod.conf`](./nginx/pred-block-prod.conf)).
> 그래서 처음부터 다시 세운다면 **순서가 있다.**
>
> 1. 2-2 로 현재 상태를 읽는다
> 2. **§4-5 로 인증서를 먼저 받는다.** 정본 `.conf` 에 `ssl_certificate` 가 들어 있어
>    `/etc/letsencrypt/live/…` 가 없으면 2-5 의 `nginx -t` 가 실패한다
> 3. 2-4 로 정본 파일을 복사하고 2-5 로 반영한다
> 4. §4-7 로 `CORS_ORIGIN` 을 맞추고 §4-11 로 검증한다

### 2-0. 선행 조건

- **호스트에 nginx 가 설치·기동돼 있다.** 2-2 ① 이 확인한다. 설치 자체는 이 절이 다루지 않는다.
- **EC2 보안 그룹 인바운드에 8000/tcp 가 열려 있다.** [`CI-CD.md`](./CI-CD.md) §2 는 8080(Jenkins)
  만 언급한다 — 8000 이 열려 있는지는 확인하지 못했다 (2-10).
- §1 이 끝나 있지 않아도 이 절은 진행할 수 있다. 설정 파일만 얹는 일이다.
  다만 **2-6 의 검증은 prod 컨테이너가 떠 있어야 통과한다.** 컨테이너를 올리는 것은
  S15P21A503-538 이고, 그 전까지는 2-6 ① 이 실패하는 것이 정상이다.

### 2-1. 무엇을 만드나

호스트 nginx 의 **server 블록 하나**다. 외부 8000 을 받아 경로로 갈라 loopback 의 두 컨테이너로
넘긴다.

```text
브라우저 ──▶ j15a503.p.ssafy.io:8000  (호스트 nginx, 이 절이 만드는 것)
                     │
                     ├─ /api/v1/ ──▶ 127.0.0.1:13000   backend 컨테이너 (NestJS)
                     └─ /        ──▶ 127.0.0.1:14000   frontend 컨테이너 (nginx + 정적 번들)
                                              └ SPA 폴백은 이 컨테이너 안에서 끝난다
```

| 경로 | 넘길 곳 | 근거 |
|---|---|---|
| `/api/v1/...` | `127.0.0.1:13000` | [`compose/compose.prod.yml`](./compose/compose.prod.yml) `backend.ports` · 백엔드 전역 프리픽스가 `api/v1` ([`../be/src/bootstrap.ts`](../be/src/bootstrap.ts) `setGlobalPrefix('api/v1')`) |
| 그 밖의 전부 | `127.0.0.1:14000` | 같은 파일 `frontend.ports` · [`CI-CD.md`](./CI-CD.md) §2 포트 표 |

**🔴 두 경로가 같은 오리진(`:8000`)이어야 한다.** FE 번들이 API 를 상대 경로로 부르기
때문이다 — [`../fe/src/app/api/client.ts`](../fe/src/app/api/client.ts) 가
`VITE_API_BASE_URL` 을 `''` 로 받아 `fetch(BASE_URL + path)` 를 하고, 그 값은
[`compose/fe.build.args`](./compose/fe.build.args) 에서 **의도적으로 비어 있다.**
그래서 브라우저는 `/api/v1/...` 요청을 **지금 열려 있는 오리진으로** 보낸다.

- 8000 이 `/api/v1/` 을 백엔드로 넘기지 않으면 그 요청은 FE 컨테이너로 가고, 컨테이너의 SPA
  폴백이 **`index.html` 을 200 으로** 돌려준다. 404 조차 아니라서 "API 가 HTML 을 뱉는다" 는
  모양으로 드러난다.
- API 를 다른 포트·호스트로 빼는 우회는 CORS 에서 다시 막힌다. 백엔드는 `CORS_ORIGIN` 하나만
  허용한다(`bootstrap.ts` `enableCors`). 이 절 시점의 값은 `http://j15a503.p.ssafy.io:8000`
  이었고, **§4 적용 뒤 지금 값은 `https://j15a503.p.ssafy.io` 다** (§4-7).

**🔴 SPA 라우팅을 호스트에서 다시 하지 않는다.** [`../fe/nginx.conf`](../fe/nginx.conf) 의
`location / { try_files $uri $uri/ /index.html; }` 가 컨테이너 안에서 이미 처리한다.
**호스트에 `root` 나 `try_files` 를 쓰면 전부 404 가 된다** — 번들은 컨테이너 이미지 안에 있고
호스트 파일시스템에는 없다. 호스트가 할 일은 프록시뿐이다.

### 2-2. 먼저 EC2 의 현재 상태를 읽는다

**여기를 건너뛰지 않는다.** 아래 네 가지를 확인해야 2-4 에서 파일을 어디에 둘지가 정해진다.

**① nginx 가 있는가**

```bash
command -v nginx && nginx -v
systemctl is-active nginx 2>/dev/null || echo "systemd 서비스가 아니거나 떠 있지 않다"
```

nginx 가 없으면 이 절을 진행할 수 없다. 설치는 이 런북의 범위가 아니다 (2-10).

**② 8000 · 8001 을 지금 누가 듣고 있는가**

```bash
sudo ss -lntp | grep -E ':(8000|8001)[[:space:]]'
```

| 결과 | 뜻 | 할 일 |
|---|---|---|
| 아무것도 없다 | dev 가 nginx 를 거치지 않거나 떠 있지 않다 | ③ 으로 간다. ④ 에서 dev 설정을 한 번 더 찾는다 |
| `8001` 만 `nginx` 로 나온다 | **기대 상태.** dev 설정이 이미 있다 | ④ 에서 그 파일을 찾아 **나란히** 둔다 |
| `8000` 이 이미 나온다 | 🔴 **멈춘다** | 아래 |

8000 을 이미 누가 듣고 있으면 새 파일을 더하지 않는다. nginx 가 듣고 있다면 prod 블록이 이미
있는 것이고, 같은 `listen` + 같은 `server_name` 블록을 하나 더 넣으면 nginx 는 오류로 멈추는
대신 **`conflicting server name` 경고만 내고 먼저 읽은 블록만 쓴다.** 파일은 늘었는데 동작은
안 바뀌는, 가장 알아채기 어려운 상태가 된다. 기존 블록을 찾아(③·④) 고치거나 치우는 쪽으로
간다 — 치우는 방법은 2-7 이다. nginx 가 아닌 다른 프로세스면 그쪽 담당자와 포트를 정리한 뒤에
돌아온다.

**③ 설정 레이아웃이 어느 쪽인가** — 배포판마다 다르다. 단정하지 않는다.

```bash
grep -nE '^[[:space:]]*include' /etc/nginx/nginx.conf
ls -l /etc/nginx/conf.d/ 2>/dev/null
ls -l /etc/nginx/sites-available/ /etc/nginx/sites-enabled/ 2>/dev/null
```

| `nginx.conf` 의 include | 레이아웃 | 이 절에서 쓸 경로 |
|---|---|---|
| `include /etc/nginx/conf.d/*.conf;` 만 있다 | **경우 A** (RHEL·Amazon Linux 관행) | `/etc/nginx/conf.d/pred-block-prod.conf` |
| `include /etc/nginx/sites-enabled/*;` 가 있다 | **경우 B** (Debian·Ubuntu 관행) | `/etc/nginx/sites-available/pred-block-prod` + `sites-enabled` 심링크 |
| 둘 다 있다 | A·B 공존 | **④ 에서 찾은 dev 설정이 있는 쪽**에 맞춘다. dev 도 못 찾으면 A |

**④ dev 설정이 어디 있는가** — 있으면 그 관행에 맞춘다

```bash
# 실제로 로드된 설정 전체를 펼쳐 보여 준다. 파일이 어디 있든 여기서 잡힌다.
sudo nginx -T 2>/dev/null | grep -nE 'listen[[:space:]]+8001|14001|13001'

# 어느 파일인지
sudo grep -rlnE '8001|14001|13001' /etc/nginx/ 2>/dev/null
```

찾았으면 그 파일을 읽고 **두 가지를 맞춘다** — 놓인 디렉터리와 파일명 규칙. 이 절이 쓰는
`pred-block-prod` 라는 이름은 **제안일 뿐이다.** dev 가 `pred-block-dev.conf` 면 그 짝으로
짓고, 다른 규칙이면 그 규칙을 따른다.

dev 설정이 안 보이면 dev 가 nginx 를 거치지 않고 있는 것이다. **그때 dev 를 흉내 내려 하지
말고** ③ 이 정한 쪽으로 간다.

### 2-3. server 블록 — 정본은 저장소 파일이다

🔴 **이 절은 블록을 옮겨 적지 않는다.** 정본은
[`nginx/pred-block-prod.conf`](./nginx/pred-block-prod.conf) **하나뿐**이고 2-4 가 그 파일을
그대로 복사한다.

**사본을 두지 않는 이유는 이미 두 번 갈라졌기 때문이다.** 이 자리에는 `-535` 시점의 블록이
복제돼 있었는데, 정본 파일이 두 번 늘어나는 동안 **사본만 옛 모양으로 남았다.**

| 시점 | 정본에 생긴 것 | 그때 이 절의 사본을 그대로 썼다면 |
|---|---|---|
| `-483` · `-569` | 프록시 헤더 넷 + `proxy_http_version 1.1` | 모든 요청의 IP 가 프록시 주소 하나로 수렴해 **전원이 429** |
| `-552` | 443 블록 · 인증서 지시어 · 80 ACME 통로 · 8000 리다이렉트 | **TLS 가 통째로 날아간다.** 4-10 이 경고한 바로 그 사고다 |

정본 파일은 [`nginx/check-drift.sh`](./nginx/check-drift.sh) 가 호스트와 비교해 준다.
**문서 안의 사본은 아무도 비교해 주지 않는다.** 그것이 차이의 전부다.

이 절이 남기는 것은 그 파일이 **왜 그렇게 생겼는지**다. 값의 근거는 설정 파일에 없고 런북에만
있다.

**각 줄의 근거**

| 지시어 | 근거 |
|---|---|
| `listen 8000` | `-535` 시점의 공개 포트. **지금은 서비스가 아니라 `301` 리다이렉트다** — 서비스 본체는 `listen 443 ssl` 이다 (§4-1 · §4-6) |
| `server_name j15a503.p.ssafy.io` | 공개 주소의 호스트. 한 포트에 server 블록이 이것 하나뿐이면 그 포트의 기본 서버도 겸하므로 IP 로 들어와도 이 블록이 받는다 |
| `location /api/v1/` | 백엔드 전역 프리픽스가 `api/v1` 이다 ([`../be/src/bootstrap.ts`](../be/src/bootstrap.ts) `setGlobalPrefix`). Swagger 문서 `/api/v1/docs` 도 이 안에 들어온다 ([`../be/src/main.ts`](../be/src/main.ts) `DOCS_PATH`) |
| `proxy_pass http://127.0.0.1:13000` | [`compose/compose.prod.yml`](./compose/compose.prod.yml) `backend.ports` |
| `location /` → `127.0.0.1:14000` | 같은 파일 `frontend.ports`. 나머지 전부가 FE 다 |
| `access_log` · `error_log` 분리 | dev 와 같은 nginx 라 기본 로그에서는 두 환경이 섞인다. 기본 combined 포맷에 **수신 포트가 없어** 사후에 갈라낼 수 없다. 동작에는 영향이 없다 |
| 프록시 헤더 넷 · `proxy_http_version 1.1` | 아래 ③ |
| `ssl_*` · 443 · 80 · 8000 세 블록 | **§4** (S15P21A503-552). 이 절의 범위 밖이다 |

**🔴 세 가지를 틀리기 쉽다** — 2-4 가 시키는 대로 **정본 파일을 그대로 복사하면 셋 다 자동으로
지켜진다.** 손으로 옮겨 적을 때만 문제가 된다. 아래는 그 파일이 지금 모양인 이유다.

**① `proxy_pass` 끝에 `/` 를 붙이지 않는다.**
`proxy_pass http://127.0.0.1:13000/;` 라고 쓰면 nginx 는 매칭된 `/api/v1/` 을 **잘라내고**
나머지만 넘긴다. `/api/v1/health` 가 백엔드에 `/health` 로 도착하고, 전역 프리픽스 때문에
전부 404 가 된다. 이 한 글자가 이 블록에서 가장 위험한 문자다.

**② 호스트에 `root` · `try_files` 를 쓰지 않는다.** 2-1 의 이유다.

**③ 🔴 프록시 헤더 넷은 필수다. 빼면 전원이 429 를 맞는다.**

> ⚠️ **이 항목은 한 번 뒤집혔다.** `-535` 시점에는 *"이 프로젝트에서는 헤더가 하나도 필요하지
> 않다 — `be/src` 전체에 `req.ip` · `trust proxy` · IP 기반 rate limit 이 없다"* 가 맞는
> 서술이었다. **S15P21A503-483 이 그 전제를 없앴다.**

`be/src/bootstrap.ts:39` 에 `app.set('trust proxy', 1)` 이 있고, `be/src/app.module.ts` 의
`ThrottlerModule` + `AppThrottlerGuard` 가 로그인·회원가입에 **IP 기준 상한**을 건다.

- `trust proxy` 가 켜져 있으므로 Express 는 `req.ip` 를 **`X-Forwarded-For` 의 값**으로 읽는다
- nginx 가 그 헤더를 보내지 않으면 값이 없어 **연결 상대(= 프록시 자신)** 로 떨어진다
- 그러면 **모든 사용자의 IP 가 하나로 수렴**해 한 버킷을 나눠 쓴다. 합계가 상한을 넘는 순간
  **그 뒤 요청이 전원 429** 다. 막으려던 것보다 나쁜 장애이고, 혼자 테스트하면 재현되지 않아
  **여러 명이 동시에 들어오는 시연 당일에 드러난다**

그래서 정본 파일은 두 `location` 에 각각 다섯 줄을 갖는다 — `Host` · `X-Real-IP` ·
`X-Forwarded-For` · `X-Forwarded-Proto` · `proxy_http_version 1.1`.
**`X-Forwarded-For` 와 `trust proxy` 는 언제나 짝이다. 한쪽만 있으면 조용히 틀린 주소가 기록된다.**

반대로 **아래는 여전히 넣지 않는다.** 관습으로 붙이는 것들이다.
**한 줄은 뒤집혔다.** 지우지 않고 남겨 둔다 — 지우면 다음 사람이 같은 근거로 같은 판단을
처음부터 다시 하게 된다.

| 흔히 붙이는 것 | 왜 안 넣나 |
|---|---|
| `Upgrade` · `Connection` | 웹소켓·SSE 가 없다 |
| ~~`client_max_body_size`~~ | ~~파일 업로드가 없다. 기본 1m 으로 충분하다~~ → 🔴 **뒤집혔다. 지금은 `6m` 을 넣는다** (바로 아래 ⚠️) |
| `proxy_read_timeout` | 요청을 처리하는 중에 체인 확정을 기다리는 경로가 없다 — 인덱싱과 확정 판정은 백그라운드다. 기본 60초로 충분하다 |

> ⚠️ **`client_max_body_size` 항목은 한 번 뒤집혔다 (2026-09-21 ·
> [S15P21A503-826](https://ssafy.atlassian.net/browse/S15P21A503-826)).**
>
> **`-535` 시점에는 맞는 말이었다.** 그때 저장소 전체에 `FileInterceptor` · `multer` ·
> `multipart` · `FormData` 가 0건이었고, 업로드가 없으니 기본 1m 으로 충분했다.
>
> **그 뒤 NFT 사진 발행(S15P21A503-758)이 들어오면서 전제가 사라졌는데 이 줄이 갱신되지
> 않았다.** FE(`fe/src/features/nft-cards/model/types.ts:138`)와
> BE(`be/src/modules/nft/nft-image-upload.ts:31`)는 사진을 5MB 까지 받는다고 말하는데
> nginx 만 1MB 에서 끊었다. **1~5MB 구간이 화면에서는 정상으로 보이고 서버에서 죽었고**,
> nginx 가 먼저 끊으니 BE 의 `NFT_IMAGE_TOO_LARGE` 도 오지 않아 폴백 문구로 떨어졌다.
> dev 도 같았다 — 8001 은 컨테이너 직결이 아니라 `pred-block-develop.conf` 의 server 블록이다.
>
> 지금은 **두 정본 conf 의 `location /api/v1/` 에 `client_max_body_size 6m;` 이 있다.**
> `5m` 이 아닌 이유(멀티파트 오버헤드로 딱 5MB 파일이 걸린다)와 `10m` 이 아닌 이유
> (nginx 의 413 에는 오류 코드가 없어서, 조금 넘긴 파일은 BE 까지 가서
> `NFT_IMAGE_TOO_LARGE` 를 받아야 한다)는
> [`nginx/pred-block-prod.conf`](./nginx/pred-block-prod.conf) 의 같은 자리에 적혀 있다.
>
> **다음에 업로드 경로가 하나 더 생기면 이 표가 아니라 그 conf 를 본다.** 값의 정본은 conf 다.

> ℹ️ `Host` 는 백엔드가 **쓰지는 않는다** — 리다이렉트를 내는 곳이 없고, Swagger 도
> `addServer()` 없이 문서를 만들어 브라우저의 현재 오리진을 쓴다. CORS 는 Host 가 아니라
> 브라우저가 붙이는 `Origin` 헤더를 보고 그 헤더는 프록시가 그대로 넘긴다. 정본이 넣어 둔 것은
> 프록시 넷을 한 묶음으로 유지하기 위해서다. 넣어서 깨지는 것은 없다.

### 2-4. 파일을 놓고 활성화한다

🔴 **손으로 옮겨 적지 않는다. 정본 파일을 통째로 복사한다.**
[`nginx/pred-block-prod.conf`](./nginx/pred-block-prod.conf) 를 그대로 놓아야
[`nginx/check-drift.sh`](./nginx/check-drift.sh) 가 이후에 호스트와 저장소를 비교할 수 있다.
그 비교는 **주석까지 포함한 바이트 단위**라 한국어 주석 헤더도 함께 간다.

**저장소 체크아웃을 어디서 얻는가는 [`nginx/README.md`](./nginx/README.md) 가 정한다.**
EC2 의 `/srv/pred-block/develop` 은 **배포용 체크아웃 하나뿐**이라 브랜치를 바꾸거나 인덱스를
더럽히면 수동 배포가 엉뚱한 코드를 본다. 아래 `<repo>` 는 그 README 가 정한 디렉터리다.

2-2 ③ 이 정한 쪽 하나만 한다.

**경우 A — `conf.d`**

```bash
sudo install -o root -g root -m 0644 \
  <repo>/infra/nginx/pred-block-prod.conf /etc/nginx/conf.d/pred-block-prod.conf
ls -l /etc/nginx/conf.d/pred-block-prod.conf
```

`conf.d` 는 보통 `*.conf` 만 읽는다. 확장자가 `.conf` 여야 로드된다.

**경우 B — `sites-available` + `sites-enabled`**

```bash
sudo install -o root -g root -m 0644 \
  <repo>/infra/nginx/pred-block-prod.conf /etc/nginx/sites-available/pred-block-prod

sudo ln -s ../sites-available/pred-block-prod /etc/nginx/sites-enabled/pred-block-prod
ls -l /etc/nginx/sites-enabled/pred-block-prod
```

심링크가 `-> ../sites-available/pred-block-prod` 로 보여야 한다.

> ⚠️ **호스트 파일명에는 `.conf` 를 붙이지 않는다** (경우 B). 저장소에서 `.conf` 를 붙인 것은
> 편집기가 nginx 문법으로 인식하게 하려는 것뿐이고, `check-drift.sh` 가 그 짝을 알고 있다
> (`pred-block-prod.conf` ↔ `pred-block-prod`).
>
> ⚠️ **`check-drift.sh` 는 `/etc/nginx/sites-enabled/` 만 본다.** 경우 A 로 놓으면 스크립트는
> `NOT APPLIED` 를 낸다 — 드리프트가 아니라 "그 경로에 없다" 는 뜻이다.
>
> 🔴 **정본 파일에는 §4 의 TLS 설정이 들어 있다.** `/etc/letsencrypt/live/j15a503.p.ssafy.io/`
> 가 없는 상태에서 이 파일을 놓으면 2-5 의 `nginx -t` 가 실패한다. 처음부터 세우는 중이면
> **§4-5 로 인증서를 먼저 받는다** (§2 머리말).

> 🔴 **`sites-enabled` 에 백업본을 두지 않는다.** Debian 계열의 include 는 보통
> `include /etc/nginx/sites-enabled/*;` 로 **확장자를 가리지 않는다.** `*.bak` 도 그대로
> 읽혀 server 블록이 두 번 정의되고, 2-2 ② 의 `conflicting server name` 상황이 된다.
> 백업은 `/etc/nginx` **바깥**에 둔다 (예: `/root/nginx-backup/`).

### 2-5. 문법 검사와 무중단 반영

**① 문법 검사 — 반영 전에 반드시 한다**

```bash
sudo nginx -t
```

`syntax is ok` 와 `test is successful` 두 줄이 나와야 한다. 실패하면 **reload 하지 않는다.**
지금 떠 있는 dev(8001)는 그대로 멀쩡하므로, 고칠 시간이 있다.

**② 무중단 반영**

```bash
sudo systemctl reload nginx
# systemd 가 아니면
sudo nginx -s reload
```

`reload` 는 마스터 프로세스를 유지한 채 설정을 다시 읽고 워커를 새로 띄운다. 기존 연결은 끝날
때까지 유지된다. **`restart` 를 쓰지 않는다** — dev(8001)까지 함께 끊긴다.

**③ 반영됐는지**

```bash
systemctl is-active nginx
sudo nginx -T | grep -nE 'listen[[:space:]]+8000|pred-block-prod'
```

`nginx -T` 는 **지금 로드된** 설정을 펼친다. 여기에 이 블록이 보이지 않으면 파일이 include
경로 밖에 있는 것이다 — 2-2 ③ 으로 돌아간다.

### 2-6. 적용됐는지 확인한다

위에서 아래로 순서대로 한다. 먼저 실패하는 지점이 원인이 있는 곳이다.

**① 업스트림 두 개가 살아 있는가** (nginx 를 거치지 않고 직접)

```bash
curl -sS -o /dev/null -w 'FE  %{http_code}\n' http://127.0.0.1:14000/
curl -sS -o /dev/null -w 'BE  %{http_code}\n' http://127.0.0.1:13000/api/v1/health
```

둘 다 `200` 이어야 한다. 여기서 실패하면 **nginx 문제가 아니라 컨테이너 문제다** —
`docker compose -p pred-block-prod ps` 와 [`CI-CD.md`](./CI-CD.md) 로 간다.
컨테이너를 아직 올리지 않았다면(S15P21A503-538 전) 여기서 실패하는 것이 정상이고, 2-5 ③ 까지로
이 절은 끝난 것이다.

**② 호스트 안에서 8000 을 거쳐**

```bash
curl -sS -o /dev/null -w 'FE  %{http_code} %{content_type}\n' http://127.0.0.1:8000/
curl -sS http://127.0.0.1:8000/api/v1/health | head -c 200; echo
```

- 첫 줄: `200 text/html` — FE 컨테이너의 `index.html` 이다.
- 둘째 줄: `{"success":true,...}` 로 시작하는 JSON. 전역 응답 봉투다
  ([`../be/src/common/interceptors/response.interceptor.ts`](../be/src/common/interceptors/response.interceptor.ts)).
  **여기서 `<!doctype html` 이 나오면 `/api/v1/` 이 FE 로 새고 있는 것이다** — `location` 블록을
  확인한다.

**③ SPA 딥링크** — 없는 파일 경로가 `index.html` 로 떨어지는지

```bash
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' http://127.0.0.1:8000/events
```

`200 text/html` 이어야 한다 (`/events` 는 실제 라우트다 — `fe/src/app/routePaths.ts`).
호스트에는 그런 파일이 없고 컨테이너 nginx 의 `try_files` 가 받아 낸 결과다. `404` 가 나오면
호스트 블록에 `root` 나 `try_files` 가 섞여 들어간 것이다 (2-3 ②).

**④ 외부 도메인** — 🔴 **EC2 바깥(노트북)에서 실행한다.** EC2 안에서 자기 공인 주소로 거는
것은 네트워크 장비에 따라 되기도 하고 안 되기도 해서 증거가 되지 못한다.

```bash
getent hosts j15a503.p.ssafy.io
curl -sS -o /dev/null -w 'FE  %{http_code}\n' http://j15a503.p.ssafy.io:8000/
curl -sS -o /dev/null -w 'BE  %{http_code}\n' http://j15a503.p.ssafy.io:8000/api/v1/health
```

> 🔴 **§4 적용 뒤에는 이 두 줄이 `200` 이 아니라 `301` 이다.** 8000 은 더 이상 서비스가
> 아니라 https 리다이렉트이기 때문이다 ([`nginx/pred-block-prod.conf`](./nginx/pred-block-prod.conf)
> 세 번째 블록). `301` 이 나오면 정상이고, **지금 상태의 검증은 §4-11 이 한다.**
> 리다이렉트를 따라가 본체까지 보려면 `curl -L` 을 쓴다.

마지막으로 **브라우저로 공개 주소를 연다** — §4 이전이면 `http://j15a503.p.ssafy.io:8000/`,
지금은 `https://j15a503.p.ssafy.io/` 다. 개발자도구 Network 에서 `/api/v1/...` 요청이
**같은 오리진으로 나가고 200** 인지 본다. 여기까지 통과하면 이 절의 목적이 달성된 것이다.

**⑤ dev 가 그대로인가** (dev 가 8001 로 서 있었다면)

```bash
curl -sS -o /dev/null -w 'dev %{http_code}\n' http://127.0.0.1:8001/
```

**증상별로 먼저 볼 곳**

| 증상 | 먼저 볼 것 |
|---|---|
| `502 Bad Gateway` | ① 이 통과하는지. 통과하는데 502 면 `error_log` 를 본다. `Permission denied` 면 SELinux 다 (2-10) |
| `/api/v1/...` 가 HTML 을 준다 | `location /api/v1/` 블록이 로드됐는지 (`nginx -T`) |
| `/api/v1/...` 가 전부 404 (JSON) | `proxy_pass` 끝에 `/` 를 붙였는지 (2-3 ①) |
| 딥링크만 404 | 호스트에 `root`/`try_files` 가 있는지 (2-3 ②) |
| 호스트 안에서는 되는데 ④ 만 실패 | nginx 가 아니라 **보안 그룹 8000 인바운드**와 DNS 를 본다 |
| 브라우저 콘솔에 CORS 오류 | API 가 `:8000` 이 아닌 다른 오리진으로 나가고 있다. FE 빌드 인자(`fe.build.args`)와 §1-3 의 `CORS_ORIGIN` 을 함께 본다 |

### 2-7. 되돌린다

설정을 얹기 전 상태로 돌린다. dev 는 건드리지 않았으므로 영향받지 않는다.

```bash
# 경우 A
sudo rm /etc/nginx/conf.d/pred-block-prod.conf

# 경우 B — 심링크만 지운다. sites-available 의 원본은 남겨 두면 다시 켜기 쉽다
sudo rm /etc/nginx/sites-enabled/pred-block-prod
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

되돌린 뒤 확인한다.

```bash
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8000/   # 연결 거부(exit 7)여야 한다
curl -sS -o /dev/null -w 'dev %{http_code}\n' http://127.0.0.1:8001/  # dev 는 그대로 200
```

기존 8000 블록을 고쳐 쓴 경우라면(2-2 ②) `/etc/nginx` **바깥**에 둔 백업에서 되돌린다.

### 2-8. PostgreSQL 이 호스트에 노출되지 않는지 확인한다

[`compose/compose.yml`](./compose/compose.yml) 의 `postgres` 서비스에는 `ports:` 가 **없다.**
DB 는 Compose 내부 네트워크에서 서비스 이름으로만 닿는다 ([`CI-CD.md`](./CI-CD.md) §2 —
*"PostgreSQL은 호스트에 공개하지 않는다"*). 8000 을 여는 김에 그 전제가 깨지지 않았는지 본다.

🔴 **판정 기준은 "리스너가 있느냐" 가 아니라 "무엇에 묶였느냐" 다.** `127.0.0.1` 바인딩은
정상이고 `0.0.0.0` · `[::]` 바인딩이 문제다. 이 EC2 에는 **AI 전용 pgvector 가 loopback
5432 를 쓰고 있어 리스너가 나오는 것이 정상 상태다**
([`README.md`](./README.md) "EC2 AI 전용 pgvector" ·
[`compose/compose.ai-data.yml`](./compose/compose.ai-data.yml) 의
`"127.0.0.1:${AI_PGVECTOR_HOST_PORT:-5432}:5432"`).
**"5432 가 보이면 사고" 로 읽으면 멀쩡한 컨테이너를 붙잡고 시간을 버린다.**

```bash
# ① 5432 를 누가 듣고 있는가 — 주소를 본다
sudo ss -lntp | grep -E ':5432[[:space:]]'

# ② 어느 컨테이너가 호스트에 포트를 게시했는가
#    grep -i postgres 로는 pgvector 가 안 잡힌다 — 이름에 postgres 가 없다
docker ps --format '{{.Names}}\t{{.Ports}}' | grep 5432
```

**① 의 판정**

| 출력 | 뜻 |
|---|---|
| 아무것도 없다 | 문제 없다 |
| `127.0.0.1:5432` | **정상.** AI 전용 pgvector 다 |
| `0.0.0.0:5432` · `[::]:5432` | 🔴 **공인망 쪽에 열렸다.** 어느 compose 가 열었는지 찾아 닫는다 |

**② 의 판정** — `docker ps` 의 `Ports` 에는 뜻이 다른 표기가 섞여 나온다.

| 표기 | 뜻 |
|---|---|
| `5432/tcp` | 컨테이너가 그 포트를 쓴다는 선언일 뿐 **호스트에 게시되지 않았다.** BE 의 `pred-block-prod-postgres-1` 이 이 형태여야 한다 |
| `127.0.0.1:5432->5432/tcp` | loopback 에만 게시. pgvector 가 이 형태다 |
| `0.0.0.0:5432->5432/tcp` | 🔴 모든 인터페이스에 게시. 이것이 문제다 |

`0.0.0.0:…->` 가 BE 쪽에 보이면 어딘가에서 포트를 열어 준 것이다 — compose 파일을 확인한다
(`compose.yml` · `compose.prod.yml` 의 `postgres` 에는 `ports:` 가 없다).

### 2-9. TLS 를 얹으면서 바뀐 것 — **§4 가 이미 적용했다**

인증서 발급·갱신과 TLS 적용은 **§4 (S15P21A503-552)** 가 다룬다. 2026-09-15 에 적용됐고
여기서는 이 절과 맞물려 **무엇이 바뀌었는지**만 적는다. 절차는 §4 를 본다.

- `listen 8000` 하나이던 것이 **443(서비스 본체) · 80(ACME + 리다이렉트) · 8000(리다이렉트)
  세 블록**이 됐다. `location` 두 개와 `proxy_pass` 는 그대로다 (§4-1 · §4-6).
- 공개 주소가 `https://j15a503.p.ssafy.io` 가 되면서 §1-3 의 **`CORS_ORIGIN` 도 같은 값으로
  바뀌었다** (§4-7). FE 는 상대 경로를 쓰므로 재빌드는 필요 없었다 (§4-8).
- 2-6 ④ 의 외부 확인은 8000 에 대해 이제 `301` 을 본다. https 검증은 §4-11 이다.

### 2-10. 아직 확인하지 못한 것

실행으로 해소된 것은 취소선으로 남긴다 — 무엇이 추측이었고 무엇이 실측이 되었는지 구분되어야
다음 사람이 같은 곳을 다시 의심한다. §4-13 과 같은 방식이다.

**해소된 것**

- ~~이 절의 명령을 EC2 에서 실행해 보지 않았다~~ → **적용됐다.** 호스트 파일은
  `/etc/nginx/sites-available/pred-block-prod` 이고 `sites-enabled` 에서 심링크로 걸려 있다
  ([`-569` 결과](../docs/result/infra/S15P21A503-569-host-nginx-to-repo.md) ·
  [`-552` 결과](../docs/result/infra/S15P21A503-552-prod-tls.md) §1).
- ~~EC2 에 nginx 가 설치돼 있는지, 배포판과 설정 레이아웃이 무엇인지 모른다~~ →
  **Ubuntu 의 nginx 1.24.0 이고 `sites-available` + `sites-enabled` (경우 B) 다** (§4-13).
- ~~dev(8001) 설정이 실제로 nginx 에 있는지, 어떤 파일명인지 모른다~~ → **있다.**
  `/etc/nginx/sites-enabled/pred-block-develop` 이고 정본은
  [`nginx/pred-block-develop.conf`](./nginx/pred-block-develop.conf) 다 (`-569`).
- ~~보안 그룹 인바운드 8000/tcp 가 열려 있는지 모른다~~ → **열려 있다.** 막고 있던 것은
  보안 그룹이 아니라 호스트 `ufw` 였고 8000 은 처음부터 허용돼 있었다 (§4 머리말 · 4-2).

**남은 것**

- **SELinux 가 enforcing 인지 모른다.** enforcing 이면 nginx 가 로컬 포트로 프록시하는 것이
  기본 정책에 막혀 **502** 가 나고 `error_log` 에 `Permission denied` 가 찍힌다.

  ```bash
  getenforce 2>/dev/null || echo "SELinux 아님"
  # Enforcing 이면
  sudo setsebool -P httpd_can_network_connect 1
  ```

- **IPv6 는 다루지 않았다.** `listen 8000` 은 IPv4 만 받는다. 도메인이 AAAA 레코드를 주는
  환경이면 `listen [::]:8000;` 이 더 필요하다 — 확인하지 못했다.
- **로그 로테이션 설정을 확인하지 못했다.** 2-3 에서 나눈 로그 파일이 배포판 기본 logrotate
  (`/var/log/nginx/*.log`)에 잡히는지 보지 못했다. 잡히지 않으면 두 줄을 빼도 된다.

**실제 통과 여부는 S15P21A503-538(prod 최초 배포)에서 드러난다.** 2-6 은 그 전에 걸러 낼 수
있는 것만 본다.

---

## 3. prod 관리자 계정

> **비어 있다.** S15P21A503-536 이 이 절을 쓴다.

## 4. TLS — Let's Encrypt 인증서와 443 https

> ✅ **이 절은 2026-09-15 에 EC2 에서 전부 실행됐고 prod 는 https 로 서비스 중이다.**
> 4-2 ~ 4-11 을 모두 돌렸다 — 무엇이 실측이고 무엇이 아직 미확인인지는 **4-13 에 있다.**
> 아래 절차는 다시 세우거나 다른 호스트로 옮길 때 쓰는 런북이다.
>
> 🔴 **이 절은 §2 를 되돌리지 않고 그 위에 얹는다.** §2 가 만든 `location` 두 개와
> `proxy_pass` 는 **그대로 쓴다.** 바뀌는 것은 `listen` 과 인증서 지시어, 그리고 §1-3 의
> `CORS_ORIGIN` 한 줄이다.

---

### 현재 상태 — **재개 조건이 충족됐다 (2026-09-15)**

**막고 있던 것은 EC2 보안 그룹이 아니라 호스트의 `ufw` 였다.**

`0.1.0` 을 낼 때는 80·443 이 바깥에서 `timeout` 이라 Let's Encrypt HTTP-01 검증이 불가능했고,
그래서 평문 `http://j15a503.p.ssafy.io:8000/` 로 나갔다. 그때
[S15P21A503-552](https://ssafy.atlassian.net/browse/S15P21A503-552) 는 *"적용할 수 없음을
확인하고 런북만 남긴다"* 로 결론이 났다.

**그 판정의 근거가 틀렸다.** 어느 층이 막고 있는지 확인하지 않고 보안 그룹을 의심했다.
2026-09-15 에 호스트에서 확인한 결과는 이랬다.

```text
$ sudo ufw status verbose
Status: active
Default: deny (incoming)          ← deny 는 DROP 이다. 그래서 refused 가 아니라 timeout 이었다
To          Action
22          ALLOW IN
8001/tcp    ALLOW IN
8000/tcp    ALLOW IN
                                   ← 80 도 443 도 없다
```

`ufw allow 80/tcp` · `ufw allow 443/tcp` 두 줄을 넣자 **바깥에서 즉시 닿았다.**

```text
http://j15a503.p.ssafy.io/                          → 200  (0.19s)   ← 15초 timeout 이었다
http://j15a503.p.ssafy.io/.well-known/acme-challenge/probe → 404     ← nginx 가 응답한다
```

**EC2 보안 그룹은 처음부터 열려 있었다.** `/.well-known/…` 의 404 가 중요하다 — 차단이면
timeout 인데 nginx 가 *"그 파일 없다"* 고 답했다는 것은 **CA 의 검증 요청이 실제로 도달한다**는
뜻이다.

**그래서 이 절은 이제 실행할 수 있다.** 4-2 는 *"연다"* 가 아니라 *"열려 있음을 확인하고
기록한다"* 로 바뀌었다.

**평문이라서 지금 일어나고 있는 일.** 브라우저는 평문 http 페이지를 **보안 컨텍스트로 보지
않는다.** 그래서 `crypto.randomUUID()` 가 아예 존재하지 않고, 부르면 `TypeError` 다.
[`../fe/src/app/uuid.ts`](../fe/src/app/uuid.ts) 의 `crypto.getRandomValues` 폴백
(S15P21A503-551)이 그 자리를 메워 **포인트 충전과 래플 응모의 멱등키 발급을 살리고 있다.**
이 절이 적용되면 보안 컨텍스트가 되어 `randomUUID` 쪽 분기를 타게 된다 —
**폴백은 그대로 두면 되고, 자연히 쓰이지 않게 될 뿐이다.** 지울 것도 고칠 것도 없다.

---

### 4-0. 선행 조건

- **§2 가 끝나 있다.** `/etc/nginx/sites-available/pred-block-prod` 가 있고
  `sites-enabled` 에서 심링크로 걸려 있다.
- **prod 컨테이너가 떠 있다** (S15P21A503-538). 4-7 이 backend 를 재생성하므로 떠 있지 않으면
  그 단계가 실패한다. 4-2 ~ 4-6 은 컨테이너 없이도 진행할 수 있다.
- **🔴 EC2 보안 그룹을 편집할 권한이 있다.** 4-2 가 이 절 전체의 전제다. 권한이 없으면
  이 절을 시작하지 않는다 — 4-2 ③ 이 그 경우를 다룬다.
- 도메인 `j15a503.p.ssafy.io` 가 EC2 의 공인 IP `13.124.232.198` 로 해석된다.

### 4-1. 무엇을 만드나

```text
                    ┌─ 443 (신규) ─────────▶ TLS 종단 → /api/v1/ → 127.0.0.1:13000
브라우저 ──▶ nginx ─┤                                  └ /        → 127.0.0.1:14000
                    ├─  80 (신규) ─────────▶ 301 https  + ACME 검증 경로
                    └─ 8000 (기존, 변경) ──▶ 301 https
```

| 포트 | 이 절 **이전** | 이 절이 끝난 뒤 = **지금** |
|---|---|---|
| 443 | 리스너 없음 (외부 개방은 완료) | **서비스 본체.** TLS 종단 후 §2 와 같은 프록시 |
| 80 | **배포판 기본 사이트가 듣고 있다** (`sites-enabled/default`). 외부 개방 완료 | **https 리다이렉트 + ACME 갱신 검증 통로** |
| 8000 | 서비스 본체 (평문) | **https 리다이렉트만** |
| 8001 (dev) | 서비스 중 | 🔴 **건드리지 않는다. 그대로 서비스 중** |

공개 주소가 `http://j15a503.p.ssafy.io:8000/` 에서 **`https://j15a503.p.ssafy.io/`** 로 바뀌었다.

### 4-2. 80·443 이 바깥에서 닿는지 확인한다

**이미 열려 있다.** 2026-09-15 에 `ufw` 로 열었고 바깥에서 확인했다 (§4 머리말). 이 절은
**되돌아왔을 때를 대비한 확인 절차**다.

| 포트 | 외부에서 | 비고 |
|---|---|---|
| 80 | **OPEN** (200, 0.19s) | ACME 검증 통로 |
| 443 | 개방됨 (리스너는 아직 없음) | 4-6 이 만든다 |
| 8000 (prod) | OPEN | 4-6 뒤 https 리다이렉트로 바뀐다 |
| 8001 (dev) | OPEN | 🔴 건드리지 않는다 |

**왜 80 이 반드시 필요한가.** Let's Encrypt 의 HTTP-01 검증은 CA 가
`http://j15a503.p.ssafy.io/.well-known/acme-challenge/<token>` 으로 접속해 응답을 확인한다.
**이 주소에 포트를 지정할 방법이 없다 — 80 고정이다.** 8000 이 열려 있는 것은 도움이 되지
않는다.

**🔴 발급 후에도 80 을 닫으면 안 된다.** 인증서 수명은 **90일**이고 갱신할 때마다 같은 검증을
다시 한다. 발급만 하고 80 을 닫으면 **갱신이 조용히 실패하고**, 90일 뒤 브라우저가 만료
경고를 띄운다. 그때는 이미 늦다.

**① 호스트 방화벽을 확인한다**

```bash
sudo ufw status verbose
```

`Status: active` 이고 `Default: deny (incoming)` 이면 **허용 목록에 80·443 이 있어야 한다.**
없으면 넣는다.

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
```

> 🔴 **`deny` 는 DROP 이다.** 거부 응답을 보내지 않고 패킷을 버리므로, 막혀 있을 때 증상이
> `connection refused` 가 아니라 **timeout** 이다. 이 차이를 모르면 "포트가 닫혔다" 가 아니라
> "서버가 죽었다" 로 오진하기 쉽다. 실제로 `0.1.0` 때 그렇게 오진해 **EC2 보안 그룹을
> 의심했고, 보안 그룹은 처음부터 열려 있었다.**

**② EC2 바깥에서 확인한다** — 노트북에서 실행한다

**EC2 안에서 자기 공인 주소로 거는 것은 증거가 되지 못한다.** 보안 그룹을 통과하지 않는
경로로 돌아올 수 있다. §2-6 ④ 와 같은 이유다.

```bash
curl -s -o /dev/null -w '%{http_code} %{time_total}s
' --max-time 20 http://j15a503.p.ssafy.io/
curl -s -o /dev/null -w '%{http_code}
' --max-time 20 http://j15a503.p.ssafy.io/.well-known/acme-challenge/probe
```

기대값은 **`200`** 과 **`404`** 다. 404 가 나와야 정상이다 — 그 경로에 파일이 없는 것이 맞고,
**nginx 가 응답했다는 사실 자체가 CA 의 요청이 도달한다는 증거**다. 둘 다 timeout 이면 ① 로
돌아간다.

**③ 그래도 막혀 있으면** — 호스트 방화벽이 아니라 그 위다

`ufw` 에 80 이 있는데도 바깥에서 timeout 이면 **EC2 보안 그룹**이나 **SSAFY 망**이다.
보안 그룹은 AWS 콘솔(또는 SSAFY 관리 화면)의 인바운드 규칙에서 `HTTP 80` · `HTTPS 443` 을
소스 `0.0.0.0/0` 으로 연다.

소스를 전체로 두는 이유는 **Let's Encrypt 검증 서버의 출발지 IP 가 고정되어 있지 않기
때문**이다. CA 는 여러 지역에서 다중 검증을 하고 그 주소 목록을 공개하지 않는다. 공개 서비스
포트이므로 전체 개방이 맞다 — Jenkins 8080 을 관리자 IP `/32` 로 제한하는 것과는 성격이
다르다 ([`CI-CD.md`](./CI-CD.md) §2).

**둘 다 열 수 없으면** 이 절을 진행할 수 없다. 그때의 대안과 기각 사유는 4-13 에 있다.

### 4-3. certbot 을 설치한다

**설치 방식을 단정하지 않는다.** Ubuntu 에서 certbot 을 넣는 길은 snap 과 apt 두 갈래이고,
이 호스트가 어느 쪽인지 확인하지 못했다 (4-13).

**① 현재 상태를 읽는다**

```bash
# 배포판
. /etc/os-release && echo "$PRETTY_NAME"

# 이미 있는가
command -v certbot && certbot --version

# snap 을 쓸 수 있는가
command -v snap && snap version | head -2

# apt 저장소에 있는가
apt-cache policy certbot python3-certbot-nginx 2>/dev/null | grep -E '^(certbot|python3-certbot-nginx|  Candidate)'
```

`certbot --version` 이 나오면 **설치되어 있는 것이다.** ③ 으로 건너뛴다.

**② 없으면 설치한다 — 한 쪽만 고른다**

| 상황 | 고를 것 |
|---|---|
| `snap` 이 있다 | **경우 A** (Let's Encrypt 공식 권장. 최신 버전이 따라온다) |
| `snap` 이 없다 | **경우 B** (apt) |

**경우 A — snap**

```bash
sudo snap install core && sudo snap refresh core
sudo snap install --classic certbot
sudo ln -sf /snap/bin/certbot /usr/bin/certbot
certbot --version
```

**경우 B — apt**

```bash
sudo apt-get update
sudo apt-get install -y certbot python3-certbot-nginx
certbot --version
```

> 🔴 **두 방식을 섞지 않는다.** 둘 다 설치하면 `certbot` 이 어느 쪽을 가리키는지에 따라
> 갱신 타이머와 실제 실행 바이너리가 어긋난다 — 발급은 되는데 갱신만 조용히 실패하는
> 모양이 된다. **어느 쪽으로 설치했는지 적어 둔다.** 4-9 의 타이머 이름이 갈린다.

**③ nginx 플러그인은 필요 없다**

4-5 가 `certonly --webroot` 로 **발급만** 받고 nginx 설정은 우리가 직접 쓰기 때문이다.
`python3-certbot-nginx` 가 이미 깔려 있어도 해가 없고, 없어도 상관없다.

> 🔴 **`--nginx` 플러그인을 쓰지 않는 이유.** 그 플러그인은 `server_name` 이 맞는 블록을 찾아
> **우리 설정 파일을 기계적으로 다시 쓴다.** S15P21A503-569 가 `infra/nginx/` 를 정본으로
> 만들어 두었는데, certbot 이 호스트 파일을 고치면 저장소 사본이 즉시 낡고 드리프트 검사가
> 빨간 불이 된다. **발급과 설정을 분리한다** — certbot 은 인증서만 만들고, 설정은 저장소에서
> 고쳐 4-10 의 절차로 내린다.

### 4-4. ACME 검증이 쓸 webroot 를 확인한다

`--webroot` 방식은 certbot 이 **파일 하나를 디렉터리에 놓고** CA 가 그것을 http 로 읽어 가는
것이다. 그러니 **80 을 듣는 블록이 그 디렉터리를 서빙하고 있으면 새로 만들 것이 없다.**

**이미 있다.** `sites-enabled/default`(배포판 기본 사이트)가 `listen 80 default_server` 로
듣고 있고, 4-2 ② 의 `/.well-known/acme-challenge/probe` 가 **404** 를 돌려준 것이 그 증거다 —
요청이 그 블록에 도달해 *"파일 없음"* 을 답한 것이다.

**① 그 블록의 root 를 확인한다**

```bash
sudo nginx -T 2>/dev/null | awk '/listen 80 default_server/,/^}/' | grep -E '^\s*root'
```

보통 `/var/www/html` 이다. 다른 값이면 아래 명령의 `-w` 를 그 값으로 바꾼다.

**② 실제로 서빙되는지 시험한다** — 발급 전에 확인한다

```bash
sudo mkdir -p /var/www/html/.well-known/acme-challenge
echo ok | sudo tee /var/www/html/.well-known/acme-challenge/probe >/dev/null
```

노트북에서:

```bash
curl -s --max-time 20 http://j15a503.p.ssafy.io/.well-known/acme-challenge/probe
```

**`ok` 가 나와야 한다.** 404 면 root 가 다른 것이므로 ① 로 돌아간다. 확인했으면 지운다.

```bash
sudo rm -f /var/www/html/.well-known/acme-challenge/probe
```

> 이 시험을 건너뛰면 실패 원인이 **발급 실패**로 뭉쳐 보인다. CA 가 못 읽은 것인지, 방화벽인지,
> root 가 다른 것인지 구분할 수 없다. **발급 전에 한 번 확인하는 값이 그만큼 크다.**

🔴 **`sites-enabled/default` 를 지우지 않는다.** 이 절이 그것을 ACME 통로로 쓴다. §2 가 만든
`pred-block-prod` 와 역할이 다르다.

### 4-5. `certbot certonly --webroot` 로 **발급만** 받는다

**설정을 건드리지 않는 방식이다.** certbot 은 인증서를 `/etc/letsencrypt/` 에 만들고 끝낸다.
nginx 설정은 4-6 에서 우리가 쓴다.

```bash
sudo certbot certonly --webroot   -w /var/www/html   -d j15a503.p.ssafy.io   --agree-tos -m <운영자 메일> --no-eff-email
```

`-w` 는 4-4 ① 에서 확인한 root 다. 다르면 그 값으로 바꾼다.

**성공하면 이렇게 나온다.**

```text
Successfully received certificate.
Certificate is saved at: /etc/letsencrypt/live/j15a503.p.ssafy.io/fullchain.pem
Key is saved at:         /etc/letsencrypt/live/j15a503.p.ssafy.io/privkey.pem
This certificate expires on <90일 뒤>.
```

🔴 **키 파일 이름은 `privkey.pem` 이다.** `key.pem` 이 아니다.

**① 발급됐는지 확인한다**

```bash
sudo certbot certificates
sudo ls -l /etc/letsencrypt/live/j15a503.p.ssafy.io/
```

**② 🔴 TLS 공통 설정 파일이 있는지 확인한다 — 없을 수 있다**

`--nginx` 플러그인을 쓰지 않으므로 아래 두 파일이 **만들어지지 않았을 수 있다.**

```bash
ls -l /etc/letsencrypt/options-ssl-nginx.conf /etc/letsencrypt/ssl-dhparams.pem
```

| 결과 | 4-6 에서 |
|---|---|
| 둘 다 있다 | `include` 와 `ssl_dhparam` 을 그대로 쓴다 |
| **없다** | 그 두 줄을 빼고 **TLS 설정을 직접 적는다** (4-6 ②) |

**없는 채로 `include` 를 적으면 `nginx -t` 가 실패한다.** 발급은 됐는데 적용에서 막히는
모양이라 원인이 인증서에 있다고 오해하기 쉽다.

> 없을 때 굳이 만들려고 `python3-certbot-nginx` 를 깔지 않아도 된다. 4-6 ② 가 같은 내용을
> 직접 적는다.

**③ 실패하면**

| 메시지 | 원인 | 어디로 |
|---|---|---|
| `Timeout during connect` | CA 가 80 에 못 닿았다 | 4-2 |
| `404` · `Invalid response` | webroot 가 다르다 | 4-4 ① |
| `too many failed authorizations` | 시도 한도 — **1시간 기다린다** | — |

🔴 **실패를 반복하지 않는다.** Let's Encrypt 는 실패에도 한도가 있다. 한 번 실패하면 원인을
고치고 나서 다시 부른다. `--dry-run` 을 붙이면 한도를 쓰지 않고 시험할 수 있다.

```bash
sudo certbot certonly --webroot -w /var/www/html -d j15a503.p.ssafy.io --dry-run
```

**처음이라면 `--dry-run` 을 먼저 돌리는 것을 권한다.**

### 4-6. nginx 설정을 쓴다 — 저장소가 정본이다

**certbot 은 설정을 건드리지 않았다.** 아래 세 블록을 **저장소의
[`infra/nginx/pred-block-prod.conf`](./nginx/pred-block-prod.conf) 에 쓰고** 호스트에 내린다.
호스트 파일을 직접 고치지 않는다 — S15P21A503-569 가 세운 규칙이다.

**① 4-5 ② 의 결과에 따라 두 줄을 정한다**

`options-ssl-nginx.conf` 와 `ssl-dhparams.pem` 이 **있으면** 아래 블록의 `include` ·
`ssl_dhparam` 두 줄을 그대로 둔다. **없으면** 그 둘을 지우고 대신 이렇게 적는다.

```nginx
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers off;
    ssl_session_cache   shared:SSL:10m;
    ssl_session_timeout 1d;
    ssl_session_tickets off;
```

`ssl_dhparam` 은 **필수가 아니다** — TLS 1.3 과 ECDHE 를 쓰면 쓰이지 않는다.

**② 최종 형태**

# ── 1) 443 : 서비스 본체 ──────────────────────────────────────────────
server {
    listen 443 ssl;

    server_name j15a503.p.ssafy.io;

    ssl_certificate     /etc/letsencrypt/live/j15a503.p.ssafy.io/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/j15a503.p.ssafy.io/privkey.pem;

    # 🔴 `# managed by Certbot` 주석을 붙이지 않는다. certonly 는 이 파일을 건드리지 않으므로
    #    거짓말이 된다. 이 호스트에는 options-ssl-nginx.conf 도 ssl-dhparams.pem 도 없어서
    #    (4-5 ② 실측) 아래 다섯 줄을 직접 적었다.
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers off;
    ssl_session_cache   shared:SSL:10m;
    ssl_session_timeout 1d;
    ssl_session_tickets off;

    access_log /var/log/nginx/pred-block-prod.access.log;
    error_log  /var/log/nginx/pred-block-prod.error.log;

    location /api/v1/ {
        proxy_pass http://127.0.0.1:13000;

        # 업로드 본문 상한 (S15P21A503-826). 기본값 1m 이 NFT 사진 발행을 413 으로 끊었다.
        # 5m 이 아닌 이유·10m 이 아닌 이유는 정본 conf 의 같은 자리에 적혀 있다. §2-3 도 본다.
        client_max_body_size 6m;

        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        proxy_pass http://127.0.0.1:14000;

        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

# ── 2) 80 : https 리다이렉트 + ACME 갱신 검증 통로 ────────────────────
server {
    listen 80;

    server_name j15a503.p.ssafy.io;

    access_log /var/log/nginx/pred-block-prod.access.log;
    error_log  /var/log/nginx/pred-block-prod.error.log;

    # 🔴 **이 블록이 없으면 90일 뒤 갱신이 조용히 실패한다.**
    #
    # 방법 B(--webroot)로 받았으므로 certbot 은 갱신할 때도 같은 방식을 쓴다
    # (/etc/letsencrypt/renewal/j15a503.p.ssafy.io.conf 의 webroot_path). 즉 certbot 은
    # /var/www/html 아래에 파일만 놓고, **그것을 서빙하는 것은 nginx 의 몫이다.**
    # --nginx 플러그인과 달리 challenge location 을 끼워 주지 않는다.
    #
    # 이 설정을 올리기 전에는 server_name 이 없는 sites-enabled/default 가 받아 줬지만,
    # 이 블록이 생기는 순간 이름이 일치해 여기로 온다. 아래 location / 만 있으면 갱신
    # 요청이 https 로 301 되고, 443 은 / 를 FE 컨테이너로 넘겨 404 가 된다.
    location /.well-known/acme-challenge/ {
        root /var/www/html;
    }

    # 🔴 server 레벨이 아니라 location 안에서 리다이렉트한다. server 레벨 return 은
    #    location 을 고르기 전 단계(server rewrite)에서 끝나 버려, 위 challenge
    #    location 이 영영 선택되지 않는다.
    location / {
        return 301 https://$host$request_uri;
    }
}

# ── 3) 8000 : 옛 공개 주소 → https 리다이렉트 ─────────────────────────
#    문서·Jira 에 흩어진 http://j15a503.p.ssafy.io:8000/ 을 살려 두기 위한 것이다.
#    평문으로 계속 서비스하지 않는 이유는 4-7 의 CORS 판단에 있다.
server {
    listen 8000;

    server_name j15a503.p.ssafy.io;

    access_log /var/log/nginx/pred-block-prod.access.log;
    error_log  /var/log/nginx/pred-block-prod.error.log;

    return 301 https://$host$request_uri;
}
```

**🔴 여섯 가지를 틀리기 쉽다**

**① `$host` 를 쓴다. `$http_host` 를 쓰지 않는다.**
`$http_host` 는 `Host` 헤더를 **포트까지 포함해** 그대로 준다. 8000 블록에서 그것을 쓰면
`https://j15a503.p.ssafy.io:8000/` 으로 보내고, 브라우저는 평문 리스너인 8000 에 TLS
핸드셰이크를 시도해 `ERR_SSL_PROTOCOL_ERROR` 로 끝난다. `$host` 는 포트를 뗀 값이라 `:443`
기본 포트로 정확히 간다.

**② 🔴 challenge location 을 직접 적는다 — certbot 이 넣어 주지 않는다.**
**방법 B(`--webroot`)를 골랐기 때문이다.** `--nginx` 플러그인은 갱신할 때 설정에 challenge
location 을 끼워 넣지만, `certonly --webroot` 는 `/var/www/html` 에 **파일만 놓는다.**
서빙은 nginx 몫이다.

이 설정을 올리기 전에는 `server_name` 이 없는 `sites-enabled/default` 가 받아 줘서 4-4 의
probe 시험이 통과한다. **그래서 빠뜨려도 발급까지는 멀쩡하다.** 이 블록이 생기는 순간
이름이 일치해 요청이 이쪽으로 오고, `location /` 만 있으면 갱신 요청이 https 로 301 되어
443 의 `location /` → FE 컨테이너 → **404** 로 끝난다.

**발급은 성공했는데 갱신만 실패하는 모양이라 90일 뒤에야 드러난다.** 4-9 의
`certbot renew --dry-run` 이 그것을 지금 잡는 유일한 장치다 — 건너뛰지 않는다.

**③ 80 블록의 리다이렉트를 `location` 안에 둔다.**
nginx 는 server 레벨 `return` 을 **location 을 고르기 전 단계(server rewrite)** 에서 실행한다.
server 레벨에 두면 위 ② 의 challenge location 이 영영 선택되지 않는다.
`location /` 안에 두면 더 구체적인 challenge location 이 우선 선택된다.
8000 블록은 ACME 와 무관하므로 server 레벨 `return` 으로 충분하다.

**④ `proxy_pass` 끝에 `/` 를 붙이지 않는다.** §2-3 ① 과 같다. 붙이면 매칭된 `/api/v1/` 이
잘려 나가 **전부 404** 가 된다. 443 블록으로 옮겨 적을 때 다시 확인한다.

**⑤ 프록시 헤더 넷과 `proxy_http_version 1.1` 을 빠뜨리지 않는다.**
`X-Forwarded-For` 없이 두면 `be/src/bootstrap.ts` 의 `trust proxy` 설정과 IP 기준 로그인
상한이 만나 **모든 요청의 IP 가 프록시 주소 하나로 수렴해 전원이 429** 를 맞는다
(`infra/nginx/pred-block-prod.conf` 헤더 주석 · S15P21A503-483).
`X-Forwarded-Proto $scheme` 는 이제 443 에서 `https` 라는 **실제 정보**를 싣는다 — §2-3 ③ 이
"0.1.0 은 평문뿐이라 값이 늘 http 다" 라며 뺐던 근거가 이 절에서 사라진다.

**⑥ 없는 파일을 `include` 하지 않는다.** `certonly` 는 설정을 만들지 않으므로
`options-ssl-nginx.conf` 와 `ssl-dhparams.pem` 이 **없을 수 있다**(이 호스트가 그랬다).
없는데 `include` 를 적으면 `nginx -t` 가 실패하고, **발급은 됐는데 적용에서 막히는 모양이라
원인이 인증서에 있다고 오해하기 쉽다.** 4-5 ② 의 `ls` 결과대로 ① 의 분기를 고른다.

`# managed by Certbot` 주석도 붙이지 않는다 — certbot 이 관리하지 않는 파일이라 거짓말이
되고, 다음 사람이 "certbot 이 알아서 갱신 때 고쳐 주겠지" 라고 믿게 만든다.

```bash
ls -l /etc/letsencrypt/options-ssl-nginx.conf /etc/letsencrypt/ssl-dhparams.pem
```

**③ 문법 검사 후 무중단 반영**

```bash
sudo nginx -t
sudo systemctl reload nginx
sudo ss -lntp | grep -E ':(80|443|8000|8001)[[:space:]]'
```

마지막 줄에 네 포트가 모두 nginx 로 나와야 한다. **8001 이 사라졌으면 dev 설정을 건드린
것이다** — 즉시 4-12 로 되돌린다.

> 🔴 **여기서 멈추지 말고 바로 4-7 로 간다.** 지금 공개 오리진은 https 로 바뀌었는데
> 백엔드의 `CORS_ORIGIN` 은 아직 `http://...:8000` 이다. 그 사이 **브라우저의 모든 API
> 호출이 CORS 로 막힌다.** 화면은 뜨는데 데이터가 비는 상태다.

### 4-7. 🔴 `CORS_ORIGIN` 을 바꾸고 backend 를 재생성한다

**왜 반드시 바꿔야 하나.** 백엔드는 **오리진 하나만** 허용한다.

```ts
// be/src/bootstrap.ts:52-55
app.enableCors({
  origin: config.get('CORS_ORIGIN', { infer: true }),
  credentials: true,
});
```

```ts
// be/src/common/config/env.schema.ts:24
CORS_ORIGIN: z.string().url().default('http://localhost:5173'),
```

`z.string().url()` — **단일 문자열이다. 목록이 아니다.** 공개 주소가
`https://j15a503.p.ssafy.io` 로 바뀌었는데 이 값이 `http://j15a503.p.ssafy.io:8000` 으로
남아 있으면, 브라우저가 붙이는 `Origin: https://j15a503.p.ssafy.io` 와 문자열이 달라
**프리플라이트부터 거절된다.**

**① 값을 정한다**

```dotenv
CORS_ORIGIN=https://j15a503.p.ssafy.io
```

| 규칙 | 왜 |
|---|---|
| **포트를 붙이지 않는다** | https 기본 포트가 443 이라 브라우저가 보내는 `Origin` 헤더에 포트가 없다. `:443` 을 적으면 문자열이 어긋난다 |
| **끝에 `/` 를 붙이지 않는다** | `Origin` 헤더에는 경로가 없다. `https://host/` 는 `https://host` 와 다른 문자열이다 |
| **스킴은 `https`** | 4-6 이후 공개 오리진이다 |

**② 바꾼다**

```bash
# 지금 값 (공개 주소라 화면에 띄워도 비밀이 아니다)
sudo grep -n '^CORS_ORIGIN=' /etc/pred-block/prod.env

sudo sed -i 's|^CORS_ORIGIN=.*|CORS_ORIGIN=https://j15a503.p.ssafy.io|' /etc/pred-block/prod.env

# 정확히 한 줄이고 값이 맞는지
sudo grep -c '^CORS_ORIGIN=' /etc/pred-block/prod.env   # 1
sudo grep -n  '^CORS_ORIGIN=' /etc/pred-block/prod.env
```

**🔴 권한을 다시 못박는다.** `sed -i` 는 파일을 새로 만들어 바꿔치기하므로 소유·권한이
바뀔 수 있다. 보존해 주기를 기대하지 않는다 (§1-5 와 같은 이유).

```bash
DOCKER_GROUP="$(stat -c '%G' /var/run/docker.sock)"
sudo chown root:"$DOCKER_GROUP" /etc/pred-block/prod.env
sudo chmod 0640 /etc/pred-block/prod.env
sudo stat -c '%U %G %a %n' /etc/pred-block/prod.env
```

`root <docker그룹> 640 /etc/pred-block/prod.env` 여야 한다. 이 권한이 깨지면 다음 배포에서
Jenkins 가 파일을 읽지 못한다.

**③ 🔴 backend 컨테이너를 재생성한다 — 파일만 고치면 반영되지 않는다**

```yaml
# infra/compose/compose.yml:22
env_file: ["${APP_ENV_FILE:?required}"]
```

Compose 의 `env_file` 은 **컨테이너를 만드는 순간** 그 내용을 환경변수로 굳힌다. 실행 중인
컨테이너는 파일을 다시 읽지 않는다. **`systemctl reload` 같은 것이 없다.**

이미지를 바꾸지 않고 설정만 반영하는 경로가 이미 있다 — `config` 모드다
([`CI-CD.md`](./CI-CD.md) §7 · S15P21A503-413).

```bash
# 권장 — Jenkins 의 infra CD job (DEPLOY_ENV=prod · CONFIG_TARGET=app)
#         같은 환경의 배포와 lock 으로 직렬화된다 (infra/jenkins/run-config-cd.sh)
```

Jenkins 를 쓸 수 없으면 호스트에서 직접 같은 스크립트를 부른다.

```bash
cd /srv/pred-block/develop
DEPLOY_ROOT=/srv/pred-block/develop/infra \
  bash infra/deploy/deploy-compose.sh config prod
```

`config` 모드는 **실행 중인 컨테이너에서 현재 이미지를 읽어**(`require_running_image`) 그대로
다시 쓰므로 이미지가 바뀌지 않는다. 마이그레이션도 돌리지 않는다.

> ⚠️ **backend 가 떠 있지 않으면 이 명령은 실패한다** —
> `Cannot apply config: service 'backend' is not running`. 그건 정상이고, 컨테이너를 먼저
> 올려야 한다 (S15P21A503-538).

**④ 🔴 실제로 반영됐는지 확인한다 — 여기를 건너뛰지 않는다**

`docker compose up -d` 가 `env_file` 변경만으로 컨테이너를 재생성하는지 **확인하지 못했다**
(4-13). 그래서 결과를 직접 본다.

```bash
docker ps --format '{{.Names}}' | grep backend
docker exec pred-block-prod-backend-1 printenv CORS_ORIGIN
```

`https://j15a503.p.ssafy.io` 가 나와야 한다. **옛 값이 그대로면 재생성되지 않은 것이다.**
그때는 강제로 다시 만든다.

```bash
cd /srv/pred-block/develop
BE_IMAGE="$(docker inspect --format '{{.Config.Image}}' pred-block-prod-backend-1)"
FE_IMAGE="$(docker inspect --format '{{.Config.Image}}' pred-block-prod-frontend-1)"
APP_ENV_FILE=/etc/pred-block/prod.env \
BE_HOST_PORT=13000 FE_HOST_PORT=14000 \
BE_IMAGE="$BE_IMAGE" FE_IMAGE="$FE_IMAGE" \
docker compose --env-file /etc/pred-block/prod.env \
  -f infra/compose/compose.yml -f infra/compose/compose.prod.yml \
  up -d --force-recreate --no-deps backend

docker exec pred-block-prod-backend-1 printenv CORS_ORIGIN
```

> `--no-deps` 를 붙여 postgres 를 함께 재생성하지 않는다. `BE_IMAGE`/`FE_IMAGE` 를 실행 중인
> 컨테이너에서 읽는 것은 `config` 모드가 하는 일과 같다 — 이 파일들에 이미지 태그를 적어
> 두지 않기 때문이다 (§1-6).

**⑤ 백엔드가 정상 기동했는지**

```bash
curl -sS http://127.0.0.1:13000/api/v1/health | head -c 200; echo
```

### 4-8. FE 는 재빌드하지 않아도 된다

**결론: 재빌드가 필요 없다.** §2-9 가 예고한 것과 같고, 근거는 세 가지다.

**① API 주소가 번들에 박혀 있지 않다**

```dotenv
# infra/compose/fe.build.args
# 호스트 nginx 가 /api/v1/ 을 백엔드로 넘긴다. 프론트는 상대 경로로 부르므로 비워 둔다.
VITE_API_BASE_URL=
```

```ts
// fe/src/app/api/client.ts:7
const BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? ''
```

`fetch(BASE_URL + path)` 에서 `BASE_URL` 이 빈 문자열이므로 **상대 경로**가 된다. 브라우저는
`/api/v1/...` 을 **지금 열려 있는 오리진으로** 보낸다. 그 오리진이 `http://...:8000` 에서
`https://...` 로 바뀌어도 번들은 아무것도 몰라도 된다.

**② `fe/src` 에 `http://` 절대 주소가 없다** — mixed content 가 생길 자리가 없다.
https 페이지가 평문 하위 자원을 부르면 브라우저가 차단하는데, 부를 것이 없다.

**③ 체인 RPC 가 이미 https 다**

```dotenv
# infra/compose/fe.build.args
VITE_CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com
```

지갑 연동이 브라우저에서 이 주소를 직접 부른다. 평문이었다면 https 페이지에서 차단됐을
것이다. 이미 https 라 문제가 없다.

**확인만 한다** (선택). 배포된 번들에 옛 주소가 굳어 있지 않은지 본다.

```bash
docker exec pred-block-prod-frontend-1 \
  grep -rlo 'j15a503\.p\.ssafy\.io' /usr/share/nginx/html 2>/dev/null || echo "없음 — 기대한 상태"
```

> **부수 효과 하나** — `fe/src/app/uuid.ts` 는 `crypto.randomUUID()` 가 **보안 컨텍스트
> 전용**이라 평문 http 에서 `TypeError` 가 난다는 이유로 `getRandomValues` 폴백을 두었다
> (S15P21A503-551). https 로 바뀌면 보안 컨텍스트가 되어 `randomUUID` 쪽 분기를 탄다.
> **코드가 두 경로를 모두 가지고 있어 어느 쪽이든 정상 동작한다.** 되돌릴 것이 없다.

### 4-9. 자동 갱신을 확인한다

인증서 수명은 **90일**이다. 갱신이 자동으로 돌지 않으면 90일 뒤 조용히 만료된다.

**① 🔴 갱신 경로를 실제로 연습한다**

```bash
sudo certbot renew --dry-run
```

**이 명령이 이 절에서 가장 중요한 검증이다.** 스테이징 서버로 진짜 갱신 절차를 그대로
밟는다 — 4-6 ② 의 80 블록이 ACME 검증을 통과시키는지가 여기서 판정된다.

`Congratulations, all simulated renewals succeeded` 가 나와야 한다.

실패하면 4-6 ② 의 80 블록을 본다. 리다이렉트가 `location` 안이 아니라 server 레벨에 있으면
검증 요청이 리다이렉트에 먹힌다. 그때는 challenge 경로를 리다이렉트보다 앞세운다.

```nginx
# 4-6 ② 의 80 블록에서, location / 보다 위에 둔다
location ^~ /.well-known/acme-challenge/ {
    root /var/www/html;
}
```

**② 타이머가 도는지 — 설치 방식에 따라 이름이 다르다** (4-3 ②)

```bash
systemctl list-timers --all | grep -i certbot
```

| 설치 | 타이머 |
|---|---|
| 경우 A (snap) | `snap.certbot.renew.timer` |
| 경우 B (apt) | `certbot.timer` |

```bash
# 위에서 본 이름으로
systemctl status snap.certbot.renew.timer   # 또는 certbot.timer
```

`Active: active (waiting)` 이고 `Trigger:` 에 다음 실행 시각이 있어야 한다.
**아무 타이머도 없으면 자동 갱신이 없는 것이다** — 그 상태로 두지 않는다.

**③ 🔴 갱신 뒤 nginx 가 새 인증서를 읽게 한다**

nginx 는 인증서 파일을 **기동/reload 시점에 메모리로 읽는다.** 갱신으로 파일만 바뀌면
**옛 인증서를 계속 내보낸다.** certbot 이 갱신 후 nginx 를 다시 읽게 하는지, 그리고 그것이
`reload` 인지 `restart` 인지 **확인하지 못했다** (4-13). 확실한 쪽을 직접 둔다.

```bash
sudo install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload nginx\n' \
  | sudo tee /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh >/dev/null
sudo chmod 0755 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
cat /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
```

🔴 **`reload` 다. `restart` 가 아니다.** `restart` 는 같은 nginx 를 쓰는 **dev(8001)까지
끊는다.** 갱신은 90일마다 사람이 안 보는 새벽에 돈다 — 그때 dev 가 끊기면 원인을 찾기
어렵다.

`renewal-hooks/deploy/` 에 둔 스크립트는 **갱신이 실제로 일어난 인증서에 대해서만** 실행된다.

**④ 갱신 설정이 어떻게 기록됐는지**

```bash
sudo grep -nE '^(authenticator|installer|renew_hook)' \
  /etc/letsencrypt/renewal/j15a503.p.ssafy.io.conf
```

`authenticator = nginx` 가 보여야 한다 — 갱신 때도 같은 방식으로 검증한다는 뜻이고, 그래서
**80 이 계속 열려 있어야 한다** (4-2).

**⑤ 만료일**

```bash
sudo certbot certificates | grep -E 'Certificate Name|Expiry'
```

### 4-10. 저장소 사본을 갱신하고 드리프트를 해소한다

4-5 ③ 에서 certbot 이 호스트 파일을 고쳤고 4-6 에서 사람이 더 고쳤다. 지금
[`infra/nginx/pred-block-prod.conf`](./nginx/pred-block-prod.conf) 는 **호스트보다 뒤처져
있다.** 이 상태를 방치하면 다음에 저장소 사본을 호스트에 복사하는 사람이 **TLS 설정을 통째로
날린다.**

**① 드리프트를 확인한다** — `DRIFT` 가 나오는 것이 지금은 정상이다

```bash
cd /srv/pred-block/develop
bash infra/nginx/check-drift.sh
```

> 호스트 파일은 심링크지만 `diff` 가 링크를 따라가므로 `sites-available` 의 내용이 비교된다.

**② 🔴 EC2 의 저장소 체크아웃에서 파일을 고치지 않는다**

`/srv/pred-block/develop` 은 **배포용 체크아웃 하나뿐**이다. 거기서 파일을 고치거나 브랜치를
바꾸면 그 디렉터리를 읽는 배포가 엉뚱한 코드를 본다 (`infra/nginx/README.md`).

호스트 파일을 **읽어서 내보내기만** 한다.

```bash
sudo cat /etc/nginx/sites-available/pred-block-prod
```

이 파일에는 비밀값이 없다 — 인증서 **경로**만 있고 개인키는 `/etc/letsencrypt/` 에 있다.
출력을 그대로 복사해 노트북으로 가져간다.

**③ 노트북에서 저장소 사본을 갱신한다**

`infra/nginx/pred-block-prod.conf` 를 ② 의 내용으로 맞춘다. 이때 두 가지를 함께 한다.

- **파일 상단 한국어 주석 헤더를 유지한다.** 호스트 파일에도 그 헤더가 그대로 있어야 한다
  (`infra/nginx/README.md` — "파일 전체를 그대로 복사한다"). 드리프트 검사가 **바이트 단위**라
  한쪽에만 있으면 매번 차이로 잡힌다.
- **헤더 주석에서 낡은 내용을 고친다.** 지금 헤더는 "🔴 호스트 파일이 이 파일보다 뒤처져
  있다 (프록시 헤더가 없다)" 라고 적고 있는데, 그 상태는 이미 해소됐다.
  `infra/nginx/README.md` 의 상태 표와 "TLS 가 없는 이유" 절도 같이 갱신 대상이다 —
  **TLS 가 생겼으므로 그 절은 더 이상 사실이 아니다.**

그리고 MR 을 만들어 `develop` 에 머지한다.

**④ 머지된 뒤 다시 확인한다**

```bash
cd /srv/pred-block/develop
git fetch -q origin develop && git pull --ff-only
bash infra/nginx/check-drift.sh
```

```text
OK: .../infra/nginx/pred-block-prod.conf == /etc/nginx/sites-enabled/pred-block-prod
모든 사이트가 저장소 사본과 일치한다.
```

**`OK` 와 종료 코드 0 을 볼 때까지 이 절은 끝나지 않는다.**

### 4-11. 적용됐는지 확인한다

위에서 아래로 순서대로 한다. 먼저 실패하는 지점이 원인이 있는 곳이다.

**① 호스트 안에서 https** — `--resolve` 로 SNI 와 인증서 검증을 맞춘다

```bash
curl -sS -o /dev/null -w 'FE  %{http_code}\n' \
  --resolve j15a503.p.ssafy.io:443:127.0.0.1 https://j15a503.p.ssafy.io/

curl -sS --resolve j15a503.p.ssafy.io:443:127.0.0.1 \
  https://j15a503.p.ssafy.io/api/v1/health | head -c 200; echo
```

- 첫 줄 `200`
- 둘째 줄 `{"success":true,...}` — **`<!doctype html` 이 나오면 `/api/v1/` 이 FE 로 새고
  있다.** 443 블록의 `location` 을 확인한다 (§2-6 ② 와 같은 증상)

**② 80 이 리다이렉트하는가**

```bash
curl -sSI --resolve j15a503.p.ssafy.io:80:127.0.0.1 http://j15a503.p.ssafy.io/ | head -3
```

`301` 과 `Location: https://j15a503.p.ssafy.io/` 여야 한다.

**③ 8000 이 리다이렉트하는가**

```bash
curl -sSI -H 'Host: j15a503.p.ssafy.io' http://127.0.0.1:8000/ | head -3
```

`Location: https://j15a503.p.ssafy.io/` 여야 한다.
🔴 **`:8000` 이 붙어 있으면 `$http_host` 를 쓴 것이다** — 4-6 ① 로 돌아간다.

**④ 🔴 EC2 바깥에서** — 노트북에서 실행한다

```bash
curl -sS -o /dev/null -w 'FE   %{http_code}\n' https://j15a503.p.ssafy.io/
curl -sS https://j15a503.p.ssafy.io/api/v1/health | head -c 200; echo
curl -sSI http://j15a503.p.ssafy.io/        | head -3   # 301 → https
curl -sSI http://j15a503.p.ssafy.io:8000/   | head -3   # 301 → https
```

`curl` 이 인증서 오류 없이 통과하면 **체인이 올바르다**는 뜻이다 (`fullchain.pem` 을 썼기
때문이다. `cert.pem` 을 쓰면 중간 인증서가 빠져 일부 클라이언트에서만 실패한다).

인증서 자체를 본다.

```bash
echo | openssl s_client -connect j15a503.p.ssafy.io:443 -servername j15a503.p.ssafy.io 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
```

`issuer` 에 Let's Encrypt 가, `notAfter` 에 약 90일 뒤가 나와야 한다.

**⑤ 브라우저** — `https://j15a503.p.ssafy.io/` 를 연다

- 주소창에 **자물쇠**가 뜨고 경고가 없다
- 개발자도구 **Console** 에 CORS 오류가 없다 (있으면 4-7 이 반영되지 않았다)
- **Network** 에서 `/api/v1/...` 요청이 **같은 오리진 https 로 나가고 200**
- Console 에 **mixed content** 경고가 없다
- 로그인 → 예측 참여까지 한 번 돌려 본다. `Set-Cookie`/`Authorization` 이 오가는 경로가
  전부 https 인지 본다

**⑥ 🔴 dev(8001)가 그대로인가** — 이 절에서 가장 중요한 회귀 확인

```bash
curl -sS -o /dev/null -w 'dev %{http_code}\n' http://127.0.0.1:8001/
sudo nginx -T | grep -c 'listen 8001'
```

노트북에서도 본다.

```bash
curl -sS -o /dev/null -w 'dev %{http_code}\n' http://j15a503.p.ssafy.io:8001/
```

**dev 가 끊겼으면 즉시 4-12 로 되돌린다.**

**증상별로 먼저 볼 곳**

| 증상 | 먼저 볼 것 |
|---|---|
| 바깥에서 https 가 timeout | 보안 그룹 **443** (4-2). nginx 는 멀쩡할 수 있다 |
| `ERR_SSL_PROTOCOL_ERROR` | 443 블록에 `ssl` 이 빠졌거나, 8000 리다이렉트가 `$http_host` 를 쓴다 |
| 인증서 경고 (이름 불일치) | `server_name` 과 발급 도메인이 다르다. `certbot certificates` 로 대조 |
| 브라우저 콘솔에 CORS | 4-7 ④ 로 간다. `printenv CORS_ORIGIN` 이 실제 값을 말해 준다 |
| `/api/v1/` 이 HTML | 443 블록에 `location /api/v1/` 이 빠졌다 |
| `/api/v1/` 이 전부 404 | `proxy_pass` 끝에 `/` 를 붙였다 (§2-3 ①) |
| 로그인만 429 | 프록시 헤더 넷이 빠졌다 (4-6 ④) |
| 90일 뒤 만료 | 4-9 가 실제로는 안 돌고 있었다. `--dry-run` 을 다시 한다 |

### 4-12. 되돌린다

**① nginx 를 TLS 이전으로**

```bash
ls -l /root/nginx-backup/
sudo cp /root/nginx-backup/pred-block-prod.<가장 최근 것> \
        /etc/nginx/sites-available/pred-block-prod
sudo nginx -t && sudo systemctl reload nginx
```

**② `CORS_ORIGIN` 도 함께 되돌린다** — 하나만 되돌리면 더 나쁘다

```bash
sudo sed -i 's|^CORS_ORIGIN=.*|CORS_ORIGIN=http://j15a503.p.ssafy.io:8000|' /etc/pred-block/prod.env
DOCKER_GROUP="$(stat -c '%G' /var/run/docker.sock)"
sudo chown root:"$DOCKER_GROUP" /etc/pred-block/prod.env
sudo chmod 0640 /etc/pred-block/prod.env

cd /srv/pred-block/develop
DEPLOY_ROOT=/srv/pred-block/develop/infra bash infra/deploy/deploy-compose.sh config prod
docker exec pred-block-prod-backend-1 printenv CORS_ORIGIN
```

**③ 확인**

```bash
curl -sS -o /dev/null -w 'prod %{http_code}\n' http://127.0.0.1:8000/
curl -sS -o /dev/null -w 'dev  %{http_code}\n' http://127.0.0.1:8001/
```

**④ 인증서는 지우지 않아도 된다.** 파일로 남아 있을 뿐 아무 영향이 없고, 다시 시도할 때
재발급 없이 쓸 수 있다. 정말 지우려면:

```bash
sudo certbot delete --cert-name j15a503.p.ssafy.io
```

**⑤ 🔴 브라우저가 https 를 기억할 수 있다.** `options-ssl-nginx.conf` 에 HSTS
(`Strict-Transport-Security`)가 들어 있으면 브라우저가 그 기간 동안 **평문 접속을 스스로
거부한다.** 되돌려도 안 열리는 것처럼 보인다. 그 헤더가 있는지 확인하지 못했다 (4-13).

```bash
grep -i 'Strict-Transport-Security' /etc/letsencrypt/options-ssl-nginx.conf || echo "HSTS 없음"
```

나오면 그 줄을 끄고 reload 한다. 이미 접속했던 브라우저는 캐시가 만료될 때까지
`chrome://net-internals/#hsts` 에서 도메인을 지워야 한다.

**⑥ 보안 그룹의 80·443 은 닫지 않아도 된다.** 리스너가 없으면 연결이 거부될 뿐이다.
다시 시도할 때 또 열어야 하므로 열어 둔다.

### 4-13. 아직 확인하지 못한 것

**2026-09-15 에 이 절 전체를 EC2 에서 실제로 실행했다.** 아래는 그 뒤에 남은 것만이다.
실행으로 해소된 항목은 취소선으로 남긴다 — 무엇이 추측이었고 무엇이 실측이 되었는지
구분되어야 다음 사람이 같은 곳을 다시 의심한다.

**해소된 것**

- ~~이 절의 명령을 EC2 에서 실행해 보지 않았다~~ → **4-2 ~ 4-11 을 전부 실행했다.**
- ~~🔴 보안 그룹 80·443 을 실제로 열 수 있는지 모른다~~ → **막고 있던 것은 보안 그룹이
  아니라 호스트 `ufw` 였다.** 열자 바깥에서 즉시 닿았다 (§4 머리말 · 4-2).
- ~~certbot 이 snap 인지 apt 인지 모른다~~ → **snap 이다** (certbot 5.8.0). 그래서 4-9 ② 의
  타이머는 `snap.certbot.renew.timer` 다.
- ~~certbot 이 만드는 정확한 블록 형태를 모른다~~ → **해당 없음.** `certonly --webroot` 는
  설정을 건드리지 않는다. 4-6 은 우리가 쓴다.
- ~~certbot 이 80 리스너를 스스로 만들어 주는지 모른다~~ → **해당 없음.** webroot 는 리스너를
  만들지 않고 이미 80 을 듣는 `sites-enabled/default` 를 통로로 쓴다 (4-4).
- ~~`options-ssl-nginx.conf` 가 아예 없을 수 있다~~ → **없었다.** `ssl-dhparams.pem` 도 없다.
  4-6 ① 의 "직접 적는다" 분기로 갔다.
- ~~`docker compose up -d` 가 `env_file` 변경만으로 컨테이너를 재생성하는지 모른다~~ →
  **`deploy-compose.sh config prod` 가 backend 를 재생성했고** `printenv` 로 새 값을
  확인했다 (4-7 ④). `--force-recreate` 경로는 쓰지 않았다.
- ~~호스트 nginx 버전을 모른다~~ → **1.24.0 (Ubuntu)** 다. HTTP/2 를 넣는다면 `http2 on` 이
  아니라 `listen 443 ssl http2` 문법이다 — 1.25.1 미만이기 때문이다.

**남은 것**

- 🔴 **HTTP/2 를 넣지 않았다.** 동작에 필요하지 않고 이 티켓의 범위도 아니다. 넣으려면 위
  문법으로 넣고 `nginx -t` 로 확인한다.
- 🔴 **갱신 뒤 certbot 이 nginx 를 `reload` 하는지 `restart` 하는지 여전히 모른다.**
  `restart` 라면 dev(8001)가 90일마다 새벽에 한 번씩 끊긴다. 그래서 4-9 ③ 이 `reload` 훅을
  직접 뒀다 — **확인하지 못한 것을 방어로 덮은 것이지 확인한 것이 아니다.**
- **실제 갱신이 90일 뒤에 도는 것은 확인할 수 없다.** `renew --dry-run` 은 스테이징 서버로
  절차를 연습할 뿐이고, 타이머가 그날 실제로 깨어나는지는 그때 봐야 한다.
- **인증서 만료 알림 메일(`-m`)이 실제로 도착하는지 확인할 수 없다.** 90일 주기다.
- **IPv6 를 다루지 않았다.** `listen 443 ssl` 은 IPv4 만 받는다. 도메인이 AAAA 레코드를 주면
  `listen [::]:443 ssl;` 이 더 필요하다 — §2-10 에서 이어지는 같은 미확인 항목이다.
- **로그 파일이 늘어난 뒤의 로테이션을 확인하지 못했다.** 이제 블록이 셋이라 같은 두 파일에
  쓰는 서버가 늘었다. §2-10 과 같다.
- **HSTS 를 넣지 않았다.** 넣으면 브라우저가 그 도메인을 https 로 고정 기억하므로 **되돌리기가
  사실상 불가능해진다** (4-12). 시연 기간에 넣을 이유가 없다고 판단했다.
