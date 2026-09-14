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
| 2 | Host Nginx (외부 8000 → FE/BE 전달) | S15P21A503-535 | **비어 있다** |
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
CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com
CHAIN_MARKET_ADDRESS=0x86B21106779D0A24317bb338A0e8fbfd0e3c8438
CHAIN_POINT_TOKEN_ADDRESS=0x06413d17171006eE42cA2948a62983c111f4bc5B
CHAIN_CONFIRMATIONS=5
INDEXER_START_BLOCK=47108374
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
| `CHAIN_RPC_URL` | `polygon-amoy-bor-rpc.publicnode.com` | 같은 절 — 공식 공개 RPC 는 이 개발망에서 DNS 가 안 된다 (1-7) |
| `CHAIN_MARKET_ADDRESS` | `contracts.PredictionMarket.address` | [`contracts/deployments/80002.json`](../contracts/deployments/80002.json) |
| `CHAIN_POINT_TOKEN_ADDRESS` | `contracts.PointToken.address` | 같은 파일. **마켓 주소와 달라야 한다** (`env.schema.ts:363-374`) |
| `CHAIN_ADMIN_PRIVATE_KEY` | **`dev.env` 에서 복사** (1-4) | 컨트랙트 생성자가 고정했고 setter 가 없다 |
| `CHAIN_RELAYER_PRIVATE_KEY` | **`dev.env` 에서 복사** (1-4) | 같은 근거. 관리자 키와 **달라야 한다** (`env.schema.ts:384-395`) |
| `CHAIN_CONFIRMATIONS` | `5` (폴백 노드면 `64` — 1-7) | [`../be/.env.example`](../be/.env.example) Amoy 절 |
| `INDEXER_START_BLOCK` | `47108374` = 두 `deploymentBlock` 중 앞선 값 | [`contracts/deployments/80002.json`](../contracts/deployments/80002.json) (`PointToken` 47108374 · `PredictionMarket` 47108377) · `env.schema.ts:434-445` 가 1 을 거부한다 |
| `CLOSE_MARGIN_SECONDS` | `45` | Amoy 절 — S15P21A503-370 실측 |
| `RELAYER_EXPIRY_MARGIN_SECONDS` | `20` | 같은 근거. `CLOSE_MARGIN_SECONDS` 보다 **작아야 한다** (`env.schema.ts:418`) |
| `CHARGE_REMINT_AFTER_MINUTES` | `30` | `env.schema.ts:171-177` — **필수 · 기본값 없음.** Amoy 도 30 |
| `WALLET_CHALLENGE_SECRET` · `JWT_SECRET` | **1-5 에서 생성** | `env.schema.ts:299` · `304` · refine `396` |
| `AI_ADAPTER` · `AI_BASE_URL` | `http` + `http://ai:8000` | `env.schema.ts:305-306` · refine `380` · [`README.md`](./README.md) "Backend–AI–kbo-scraper 내부 통신" |

> 🔴 **티켓 완료 기준에는 없지만 빠뜨리면 백엔드가 아예 뜨지 않는 키가 둘 있다** —
> `CHARGE_REMINT_AFTER_MINUTES` 와 `AI_ADAPTER`. 둘 다 zod 기본값이 없다.
> 완료 기준만 체크리스트로 쓰면 이 둘이 빠진다.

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

> **비어 있다.** S15P21A503-535 가 이 절을 쓴다.
> 외부 8000 → FE `127.0.0.1:14000` · `/api/v1/` → BE `127.0.0.1:13000`
> ([`CI-CD.md`](./CI-CD.md) §2 의 포트 표).

## 3. prod 관리자 계정

> **비어 있다.** S15P21A503-536 이 이 절을 쓴다.
