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
- prod 공개 주소는 **`http://j15a503.p.ssafy.io:8000/`** 다.
  릴리스 `0.1.0` 은 **TLS 없이 http 로 나간다.** 이 문서의 값들은 그 전제 위에 있다.
- 외부 8000 → FE `127.0.0.1:14000` · BE `127.0.0.1:13000` 이다 ([`CI-CD.md`](./CI-CD.md) §2).

## 순서

| 절 | 내용 | 티켓 | 상태 |
|---|---|---|---|
| [1](#1-prod-환경-파일-etcpred-blockprodenv) | prod 환경 파일 `/etc/pred-block/prod.env` | S15P21A503-534 | 이 문서에 있다 |
| [2](#2-host-nginx) | Host Nginx (외부 8000 → FE/BE 전달) | S15P21A503-535 | 이 문서에 있다 |
| 3 | prod 관리자 계정 | S15P21A503-536 | **비어 있다** |

1 → 2 → 3 순서로 수행한다. 셋이 끝나면 **S15P21A503-538 이 prod 최초 배포를 실행한다.**
1 이 없으면 배포 스크립트가 `Env file not found` 로 즉시 실패하므로 1 이 맨 앞이다.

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
- **`/etc/pred-block/dev.env` 가 이미 있다** — 체인 개인키 두 개를 여기서 복사한다 (1-4)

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
CHAIN_MARKET_ADDRESS=0x86B21106779D0A24317bb338A0e8fbfd0e3c8438
CHAIN_POINT_TOKEN_ADDRESS=0x06413d17171006eE42cA2948a62983c111f4bc5B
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
베끼지 말고 [`contracts/deployments/80002.json`](../contracts/deployments/80002.json) 에서 복사한다.

| 키 | 값의 출처 | 근거 |
|---|---|---|
| `CORS_ORIGIN` | prod 공개 주소 (확정값) | `env.schema.ts:24` — 기본값이 `http://localhost:5173` 이라 **반드시 덮어야 한다**. `bootstrap.ts:53` 이 그대로 CORS origin 으로 쓴다 |
| `POSTGRES_DB` · `POSTGRES_USER` | 새로 정한다 | [`compose/compose.yml`](./compose/compose.yml) `${POSTGRES_DB:?required}` 등 3개 · [`CI-CD.md`](./CI-CD.md) §2 "서로 다른 값을 사용한다" |
| `POSTGRES_PASSWORD` | **1-5 에서 생성** | 같은 위치 |
| `DATABASE_URL` | **1-5 에서 조합** · 호스트는 `postgres:5432` 고정 | `env.schema.ts:25` · [`CI-CD.md`](./CI-CD.md) §2 |
| `CHAIN_ADAPTER` | `rpc` — prod 가 체인에 쓰는 유일한 환경 | `env.schema.ts:26` (기본값 없음) · [`CI-CD.md`](./CI-CD.md) §11 |
| `CHAIN_ID` | `80002` | [`../be/.env.example`](../be/.env.example) 맨 아래 Amoy 절 |
| `CHAIN_RPC_URL` | **Alchemy Amoy 엔드포인트.** 대시보드에서 복사한다 — 🔴 **URL 에 API 키가 들어 있어 저장소에 실제 값이 없다.** publicnode 를 쓰지 않는다 | 아래 "RPC 는 아카이브 노드여야 한다" (S15P21A503-578 실환경 확인) |
| `CHAIN_MARKET_ADDRESS` | `contracts.PredictionMarket.address` | [`contracts/deployments/80002.json`](../contracts/deployments/80002.json) |
| `CHAIN_POINT_TOKEN_ADDRESS` | `contracts.PointToken.address` | 같은 파일. **마켓 주소와 달라야 한다** (`env.schema.ts:363-374`) |
| `CHAIN_ADMIN_PRIVATE_KEY` | **`dev.env` 에서 복사** (1-4) | 컨트랙트 생성자가 고정했고 setter 가 없다 |
| `CHAIN_RELAYER_PRIVATE_KEY` | **`dev.env` 에서 복사** (1-4) | 같은 근거. 관리자 키와 **달라야 한다** (`env.schema.ts:384-395`) |
| `CHAIN_CONFIRMATIONS` | `5` 유지 — Alchemy 는 `finalized` 태그를 지원한다 (폴백 노드면 `64` — 1-7) | [`../be/.env.example`](../be/.env.example) Amoy 절 · 578 실환경 확인 |
| `INDEXER_BATCH_BLOCKS` | `10` | 🆕 Alchemy 무료 티어의 `eth_getLogs` 상한이 **10 블록**이다. 생략하면 기본 500 이라 매 틱 거절된다 — 아래 "RPC" 소절 |
| `INDEXER_POLL_MS` | `3000` (기본값과 같지만 명시한다) | 위 배치 값과 짝이다 — 아래 "RPC" 소절 |
| `INDEXER_START_BLOCK` | 🔴 **배포 직전 블록.** `47108374`(배포 블록)로 두지 않는다 | 아래 "RPC" 소절. `env.schema.ts:434-445` 가 1 을 거부한다 |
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

**④ `INDEXER_START_BLOCK` 은 배포 직전 블록으로 넣는다.** 배포 블록(`47108374`)으로 두면
배치 10 에서 **45,000 틱 · 약 37시간**이 걸려 사실상 동작하지 않는다. prod DB 는 비어
있고 과거 `EventCreated` 는 대응하는 대기 줄이 없어 어차피 건너뛰므로 **잃는 것이 없다.**
`sudoedit` 로 이 파일을 쓰는 시점의 Amoy 현재 블록을 넣으면 된다.

> ⚠️ **FE 의 `VITE_CHAIN_RPC_URL` 은 바꾸지 않는다.** 지갑 네트워크 등록에만 쓰이고
> `eth_getLogs` 를 하지 않는다. `VITE_` 값은 **브라우저 번들에 그대로 박히므로** 키가 든
> URL 을 넣으면 그 키가 공개된다.

**`AI_ADAPTER` 선택** — `pred-block-ai` 가 아직 안 떠 있어도 `http` 로 둔다.

| 값 | 뜻 | 대가 |
|---|---|---|
| `http` (**권장**) | 백엔드가 `pred-block-backend-ai-network` 로 AI 를 부른다 | AI 가 안 떠 있으면 수집 잡이 실패한다. **부팅은 된다** |
| `fallback` | AI 없이 뜬다 | 사전 정보가 전부 "정보 없음" 이고 경기 일정이 빈 목록이라 `kbo_games` 가 채워지지 않는다 ([`../be/.env.example`](../be/.env.example)) — prod 화면이 성립하지 않는다 |

`NOTI_ADAPTER` 는 기본값이 `console` 이라 적지 않아도 된다 (`env.schema.ts:343`).

### 1-4. dev 와 반드시 달라야 하는 값 — 그리고 반드시 같아야 하는 예외 둘

| 키 | dev 와 | 왜 |
|---|---|---|
| `POSTGRES_DB` · `POSTGRES_USER` · `POSTGRES_PASSWORD` | **다르다** | [`CI-CD.md`](./CI-CD.md) §2 의 원칙. 같은 Docker daemon 위의 다른 project 라 계정을 공유하면 분리가 이름뿐이 된다 |
| `JWT_SECRET` | **다르다** | 같으면 dev 에서 발급한 토큰이 prod 에서 그대로 통한다 |
| `WALLET_CHALLENGE_SECRET` | **다르다** | 같으면 dev 챌린지 서명으로 prod 지갑 소유권을 증명할 수 있다 |
| `CORS_ORIGIN` | **다르다** | prod 는 8000, dev 는 8001 ([`CI-CD.md`](./CI-CD.md) §2) |
| `CHAIN_ADAPTER` | **다르다** | prod `rpc` · dev `mock` — 아래 |
| **`CHAIN_ADMIN_PRIVATE_KEY`** | 🔴 **같다** | 예외 |
| **`CHAIN_RELAYER_PRIVATE_KEY`** | 🔴 **같다** | 예외 |

같은 파일 안에서도 `JWT_SECRET ≠ WALLET_CHALLENGE_SECRET` 이어야 한다. 같으면 부팅이
실패한다 (`env.schema.ts:396-398`) — 하나가 새는 순간 둘 다 무력화되는 구조를 막는 것이다.

#### 개인키 두 개가 dev 와 같아야 하는 이유

prod 는 dev 와 **같은 Amoy 배포를 공유한다.** `PredictionMarket` 은 생성자에서 `admin` 과
`relayer` 를 고정하고 **그 둘을 바꾸는 setter 가 없다**
([`contracts/deployments/80002.json`](../contracts/deployments/80002.json) 의 ABI —
`admin` · `relayer` 는 `view` 함수뿐이다). 다른 키를 넣으면 컨트랙트가 `NotAdmin` ·
`NotRelayer` 로 되돌려 이벤트 생성도 정산도 되지 않는다.

**나머지 비밀값은 전부 달라야 한다. 이 둘만 예외다.**

```bash
# dev.env 에서 값을 보지 않고 그대로 옮긴다
for k in CHAIN_ADMIN_PRIVATE_KEY CHAIN_RELAYER_PRIVATE_KEY; do
  sudo sed -n "s/^$k=//p" /etc/pred-block/dev.env \
    | sed "s|^|$k=|" \
    | sudo tee -a /etc/pred-block/prod.env >/dev/null
done

# 각 키가 정확히 한 줄씩 들어갔는지 (값은 출력하지 않는다)
sudo grep -c '^CHAIN_ADMIN_PRIVATE_KEY=' /etc/pred-block/prod.env
sudo grep -c '^CHAIN_RELAYER_PRIVATE_KEY=' /etc/pred-block/prod.env
```

둘 다 `1` 이어야 한다. `0` 이면 dev.env 에 그 줄이 없거나 이름이 다른 것이고,
`2` 이상이면 이 명령을 두 번 돌린 것이다 — 그때는 파일을 열어 중복 줄을 지운다.

#### 🔴 그래서 dev 백엔드를 `mock` 으로 내려야 한다

같은 키를 두 프로세스가 동시에 쓰면 논스가 충돌하고, **관리자 민팅 쪽 충돌은 오류도 로그도
남기지 않는다.** 그 제약과 dev 를 내리는 절차는 [`CI-CD.md`](./CI-CD.md) **§11** 에 있다
(S15P21A503-533). **여기서 다시 쓰지 않는다.**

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

**① 공식 공개 RPC 를 쓰지 않는다.** `rpc-amoy.polygon.technology` 는 이 개발망에서 DNS 해석
자체가 안 된다(`getaddrinfo ENOTFOUND`). 인덱서가 매 틱 실패한다. 위 주소는
S15P21A503-366 배포와 -368 온체인 왕복이 실제로 통과한 호스트이고 키가 필요 없다.

다른 RPC 로 바꿔야 하면(<https://chainlist.org/chain/80002>) **쓰기 전에 응답을 확인한다.**
`0x13882`(=80002)가 나와야 한다.

```bash
curl -s -X POST <RPC 주소> -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```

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

다음 21개가 **각각 정확히 1번씩** 나와야 한다 (1-3 에서 15개 · 1-4 에서 2개 · 1-5 에서 4개).

```text
AI_ADAPTER  AI_BASE_URL  CHAIN_ADAPTER  CHAIN_ADMIN_PRIVATE_KEY  CHAIN_CONFIRMATIONS
CHAIN_ID  CHAIN_MARKET_ADDRESS  CHAIN_POINT_TOKEN_ADDRESS  CHAIN_RELAYER_PRIVATE_KEY
CHAIN_RPC_URL  CHARGE_REMINT_AFTER_MINUTES  CLOSE_MARGIN_SECONDS  CORS_ORIGIN
DATABASE_URL  INDEXER_START_BLOCK  JWT_SECRET  POSTGRES_DB  POSTGRES_PASSWORD
POSTGRES_USER  RELAYER_EXPIRY_MARGIN_SECONDS  WALLET_CHALLENGE_SECRET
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
| `CHAIN_ADMIN_PRIVATE_KEY` · `CHAIN_RELAYER_PRIVATE_KEY` | 🔴 **`SAME`** — 1-4 의 예외 |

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
- **`/etc/pred-block/dev.env` 의 현재 내용을 보지 못했다.** 1-4 의 복사는 dev.env 에
  `CHAIN_ADMIN_PRIVATE_KEY=` · `CHAIN_RELAYER_PRIVATE_KEY=` 줄이 그 이름 그대로 있다고
  가정한다. `grep -c` 결과가 `0` 이면 그 가정이 틀린 것이다.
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

> 🔴 **이 절의 명령은 EC2 에서 사람이 실행한다.** 작성자는 EC2 에 접속할 수단이 없어
> 실제로 돌려 보지 못했고, **EC2 에 nginx 가 어떻게 설치·설정돼 있는지도 모른다.**
> 그래서 2-2 가 현재 상태를 먼저 읽고 경우를 가른다. 근거는 전부 저장소의 파일이다 — 2-10.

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
  허용하고(`bootstrap.ts` `enableCors`), 그 값은 §1-3 에서 `http://j15a503.p.ssafy.io:8000` 으로
  고정했다.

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

### 2-3. server 블록

```nginx
# prod (S15P21A503-535). 외부 8000 을 FE/BE 로 나눠 보낸다.
# dev(8001)와 같은 nginx 를 쓰고 포트로만 갈린다 — 이 파일은 dev 설정을 건드리지 않는다.
server {
    listen 8000;
    server_name j15a503.p.ssafy.io;

    # dev 와 같은 nginx 라 기본 로그에서는 두 환경이 섞인다. 기본 combined 포맷에는
    # 수신 포트가 없어 사후에 갈라낼 수 없다. 이 두 줄은 빼도 동작한다.
    access_log /var/log/nginx/pred-block-prod.access.log;
    error_log  /var/log/nginx/pred-block-prod.error.log;

    # 백엔드. proxy_pass 뒤에 경로를 붙이지 않으므로 /api/v1/... 이 그대로 넘어간다.
    location /api/v1/ {
        proxy_pass http://127.0.0.1:13000;
    }

    # 나머지 전부 FE 컨테이너. SPA 폴백은 컨테이너 안 nginx 가 이미 한다 (2-1).
    location / {
        proxy_pass http://127.0.0.1:14000;
    }
}
```

**각 줄의 근거**

| 지시어 | 근거 |
|---|---|
| `listen 8000` | 공개 주소의 포트. [`CI-CD.md`](./CI-CD.md) §2 포트 표 · 이 문서 전제 |
| `server_name j15a503.p.ssafy.io` | 공개 주소의 호스트. 8000 에 server 블록이 이것 하나뿐이면 그 포트의 기본 서버도 겸하므로 IP 로 들어와도 이 블록이 받는다 |
| `location /api/v1/` | 백엔드 전역 프리픽스가 `api/v1` 이다 ([`../be/src/bootstrap.ts`](../be/src/bootstrap.ts) `setGlobalPrefix`). Swagger 문서 `/api/v1/docs` 도 이 안에 들어온다 ([`../be/src/main.ts`](../be/src/main.ts) `DOCS_PATH`) |
| `proxy_pass http://127.0.0.1:13000` | [`compose/compose.prod.yml`](./compose/compose.prod.yml) `backend.ports` |
| `location /` → `127.0.0.1:14000` | 같은 파일 `frontend.ports`. 나머지 전부가 FE 다 |

**🔴 세 가지를 틀리기 쉽다**

**① `proxy_pass` 끝에 `/` 를 붙이지 않는다.**
`proxy_pass http://127.0.0.1:13000/;` 라고 쓰면 nginx 는 매칭된 `/api/v1/` 을 **잘라내고**
나머지만 넘긴다. `/api/v1/health` 가 백엔드에 `/health` 로 도착하고, 전역 프리픽스 때문에
전부 404 가 된다. 이 한 글자가 이 블록에서 가장 위험한 문자다.

**② 호스트에 `root` · `try_files` 를 쓰지 않는다.** 2-1 의 이유다.

**③ 프록시 헤더를 관습으로 붙이지 않는다.** 이 프로젝트에서는 **하나도 필요하지 않다.**
아래는 흔히 복사되는 것들과 여기서 뺀 이유다.

| 흔히 붙이는 것 | 왜 안 넣나 |
|---|---|
| `X-Forwarded-For` · `X-Real-IP` | **백엔드가 클라이언트 주소를 어디서도 읽지 않는다.** `be/src` 전체에 `req.ip` · `x-forwarded-*` · `trust proxy` · IP 기반 rate limit 이 없다. 읽는 곳이 없으면 값이 맞는지 확인할 방법도 없다 |
| `X-Forwarded-Proto` | 같은 이유. 게다가 0.1.0 은 평문 http 하나뿐이라 값이 늘 `http` 다 |
| `Host` | 백엔드가 Host 를 쓰지 않는다 — 리다이렉트를 내는 곳이 없고, Swagger 도 `addServer()` 없이 문서를 만들어 브라우저의 현재 오리진을 쓴다. CORS 는 Host 가 아니라 브라우저가 붙이는 `Origin` 헤더를 보고, 그 헤더는 프록시가 그대로 넘긴다. FE 컨테이너도 `server_name _;` ([`../fe/nginx.conf`](../fe/nginx.conf)) 라 Host 로 가리지 않는다 |
| `Upgrade` · `Connection` | 웹소켓·SSE 가 없다 |
| `client_max_body_size` | 파일 업로드가 없다. 기본 1m 으로 충분하다 |
| `proxy_read_timeout` | 요청을 처리하는 중에 체인 확정을 기다리는 경로가 없다 — 인덱싱과 확정 판정은 백그라운드다. 기본 60초로 충분하다 |

> 나중에 백엔드가 클라이언트 IP 를 쓰게 되면(접속 로그·IP 제한 등) 그때 `X-Forwarded-For` 와
> Express 의 `trust proxy` 를 **함께** 넣는다. 한쪽만 넣으면 조용히 프록시의 주소가 기록된다.

### 2-4. 파일을 놓고 활성화한다

2-2 ③ 이 정한 쪽 하나만 한다.

**경우 A — `conf.d`**

```bash
sudo install -o root -g root -m 0644 /dev/null /etc/nginx/conf.d/pred-block-prod.conf
sudoedit /etc/nginx/conf.d/pred-block-prod.conf     # 2-3 의 블록을 붙여 넣는다
ls -l /etc/nginx/conf.d/pred-block-prod.conf
```

`conf.d` 는 보통 `*.conf` 만 읽는다. 확장자가 `.conf` 여야 로드된다.

**경우 B — `sites-available` + `sites-enabled`**

```bash
sudo install -o root -g root -m 0644 /dev/null /etc/nginx/sites-available/pred-block-prod
sudoedit /etc/nginx/sites-available/pred-block-prod  # 2-3 의 블록을 붙여 넣는다

sudo ln -s ../sites-available/pred-block-prod /etc/nginx/sites-enabled/pred-block-prod
ls -l /etc/nginx/sites-enabled/pred-block-prod
```

심링크가 `-> ../sites-available/pred-block-prod` 로 보여야 한다.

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

마지막으로 **브라우저로 `http://j15a503.p.ssafy.io:8000/` 을 연다.** 개발자도구 Network 에서
`/api/v1/...` 요청이 **같은 오리진(`:8000`)으로 나가고 200** 인지 본다. 여기까지 통과하면 이
절의 목적이 달성된 것이다.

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

```bash
# ① 호스트에 5432 리스너가 있는가 — 아무것도 나오지 않아야 한다
sudo ss -lntp | grep -E ':5432[[:space:]]' || echo "5432 리스너 없음 — 기대한 상태"

# ② 컨테이너 포트 매핑 — '->' 가 있는 줄이 있으면 안 된다
docker ps --format '{{.Names}}\t{{.Ports}}' | grep -i postgres
```

②는 `pred-block-prod-postgres-1   5432/tcp` 처럼 **`0.0.0.0:5432->5432/tcp` 가 아닌** 형태여야
한다. `->` 가 보이면 어딘가에서 포트를 열어 준 것이다 — compose 파일을 확인한다
(`compose.prod.yml` 에는 없다).

### 2-9. 나중에 TLS 를 얹을 때 바뀌는 것

인증서 발급·갱신과 TLS 적용은 **S15P21A503-552 가 다룬다. 여기서는 다루지 않는다.**
그때 이 절과 맞물려 바뀌는 것만 적어 둔다.

- 이 server 블록의 `listen 8000` 이 TLS 리스너로 바뀌고 인증서 지시어가 붙는다. `location`
  두 개와 `proxy_pass` 는 그대로다.
- 공개 주소가 `https://…` 로 바뀌면 §1-3 의 **`CORS_ORIGIN` 도 같은 값으로 맞춘다.**
  FE 는 상대 경로를 쓰므로 재빌드는 필요 없다.

### 2-10. 아직 확인하지 못한 것

- **이 절의 명령을 EC2 에서 실행해 보지 않았다.** 작성자에게 접속 수단이 없다. 근거는 전부
  저장소 파일이다.
- **EC2 에 nginx 가 설치돼 있는지, 배포판과 설정 레이아웃이 무엇인지 모른다.** 그래서 2-2 가
  경우 A/B 로 나눈다. 설치가 필요하면 이 런북 밖의 일이다.
- **dev(8001) 설정이 실제로 nginx 에 있는지, 어떤 파일명인지 모른다.** `pred-block-prod` 는
  제안이다 (2-2 ④).
- **보안 그룹 인바운드 8000/tcp 가 열려 있는지 모른다.** 설정이 맞아도 외부에서 안 열릴 수
  있다. 2-6 ④ 만 실패하면 여기부터 본다.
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
