# [S15P21A503-534] prod 환경 파일 `/etc/pred-block/prod.env` 작성 런북 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-534](https://ssafy.atlassian.net/browse/S15P21A503-534) `prod 환경 파일 prod.env 작성` |
| **브랜치** | `docs/S15P21A503-534-prod-env-runbook` (`develop` `fdbb481` 기준) |
| **담당** | 이현우 · 보고자 임지영 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **우선순위** | High · 스토리포인트 2 · 레이블 `INFRA` · 릴리스 `0.1.0` |
| **차단 관계** | 이 티켓이 [S15P21A503-538](https://ssafy.atlassian.net/browse/S15P21A503-538) `prod 최초 배포 실행` 을 막고 있다 |

**완료 기준** (티켓 원문)

1. `POSTGRES_*` 가 dev 와 다르고 `DATABASE_URL` 의 호스트가 `postgres:5432` 다
2. `JWT_SECRET` 과 `WALLET_CHALLENGE_SECRET` 이 새로 생성한 서로 다른 값이다
3. `CORS_ORIGIN` 이 `http://j15a503.p.ssafy.io:8000` 이다
4. `CHAIN_ADAPTER=rpc` · `CHAIN_ID=80002` · `CHAIN_CONFIRMATIONS=5` · `INDEXER_START_BLOCK=47108374` ·
   `CLOSE_MARGIN_SECONDS=45` · `RELAYER_EXPIRY_MARGIN_SECONDS=20` 이 들어 있다
5. `SHADOW_DATABASE_URL` 이 없다
6. 파일 권한이 `0640` 이고 소유 그룹이 docker 소켓 그룹이다

> ⚠️ **완료 기준 여섯 개가 전부 EC2 위의 파일에 대한 것이고, 이 티켓에서 저장소가 할 수 있는
> 일은 그 파일을 만드는 절차를 런북으로 남기는 것까지다.** EC2 접속 수단이 없다.
> 실제 파일 생성은 사람이 EC2 에서 수행하고, 그 결과는 S15P21A503-538 이 확인한다.
> 이 구분은 [S15P21A503-533](https://ssafy.atlassian.net/browse/S15P21A503-533) 과 같다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 파일이 없으면 prod 배포가 한 줄에서 죽는다

[`infra/deploy/deploy-compose.sh`](../../../infra/deploy/deploy-compose.sh) 의
`setup_app_target` 이 `/etc/pred-block/<env>.env` 를 먼저 확인한다.

```bash
env_file="/etc/pred-block/$1.env"
require_env_file          # 없으면 "Env file not found: ..." 로 exit 1
export APP_ENV_FILE="$env_file"
```

주석이 이유까지 적어 두었다 — *env 파일이 없으면 compose 오류가 "서비스가 없다"로 오인된다.
먼저 명확히 실패시킨다.* 즉 prod CD 는 이 파일이 생기기 전에는 한 발도 나가지 못한다.

### 1-2. 이 파일은 세 경로로 읽힌다

한 파일인데 소비자가 셋이다. 런북이 이 사실을 알려 주지 않으면 "왜 따옴표를 쓰면 안 되는가"
같은 규칙이 근거 없는 미신이 된다.

| 경로 | 누가 | 무엇에 쓰나 |
|---|---|---|
| `docker compose --env-file` | `deploy-compose.sh` `setup_app_target` | compose 파일의 `${POSTGRES_DB:?required}` 등 **보간** |
| 서비스 `env_file:` | [`infra/compose/compose.yml`](../../../infra/compose/compose.yml) `backend` | 백엔드 컨테이너 **환경변수 주입** |
| `docker run --env-file` | `deploy-compose.sh` 의 migration 일회성 컨테이너 | Prisma `migrate deploy` 의 `DATABASE_URL` |

### 1-3. 값을 틀리면 조용히 오작동하는 것들이 있다

`be/src/common/config/env.schema.ts` 가 부팅 시점에 막아 주는 것도 있지만, **막지 못하고
"정상으로 보이는 정지"로 끝나는 조합**이 이 프로젝트에는 여러 번 있었다. 런북은 값만
나열하지 말고 그 함정을 함께 옮겨야 한다.

- `INDEXER_START_BLOCK` 을 1 로 두면 공개 RPC 에 차단될 때까지 공회전한다
  (지금은 refine 이 막는다 — `env.schema.ts:434-445`)
- `CHAIN_CONFIRMATIONS` 를 0 으로 두면 인덱서가 아무것도 처리하지 않는다 (`indexer.service.ts:144`)
- `CLOSE_MARGIN_SECONDS ≤ RELAYER_EXPIRY_MARGIN_SECONDS` 면 마감 직전 베팅이 사라진다
  (refine 이 막는다 — `env.schema.ts:418`)

### 1-4. prod 최초 구성 문서가 아직 없다

`infra/` 에는 [`README.md`](../../../infra/README.md)(로컬 + 수동 컨테이너)와
[`CI-CD.md`](../../../infra/CI-CD.md)(Jenkins 운영)만 있다. **"prod 를 처음 세울 때 사람이
EC2 에서 무엇을 하는가"** 를 담는 문서가 없다. 이 티켓과 뒤이은 535(Host Nginx) · 536(관리자
계정) 이 같은 성격이므로 공용 문서를 지금 만든다.

---

## 2. 현재 상태

### 2-1. 있는 것

| 것 | 위치 | 상태 |
|---|---|---|
| 환경 파일 디렉터리·권한 규칙 | `infra/CI-CD.md` §2 | `DOCKER_GROUP` 기준 `0750` 디렉터리 · `0640` 파일 |
| dev/prod 공통 원칙 | `infra/CI-CD.md` §2 | DB 계정 분리 · `postgres:5432` · `SHADOW_DATABASE_URL` 금지 · `VITE_` 금지 · `APP_ENV_FILE`/`FE_IMAGE`/`BE_IMAGE` 금지 |
| 포트 배치 | `infra/CI-CD.md` §2 | prod 외부 8000 · FE `127.0.0.1:14000` · BE `127.0.0.1:13000` |
| Amoy 전환 값과 함정 | `be/.env.example` 맨 아래 절 | RPC 주소 · 확정 수 · 시작 블록 · 두 마진 |
| 컨트랙트 주소·배포 블록 | `contracts/deployments/80002.json` | `PointToken` 47108374 · `PredictionMarket` 47108377 |
| dev 를 `mock` 으로 내리는 절차 | `infra/CI-CD.md` §11 (S15P21A503-533) | **아직 `develop` 에 없다 — 2-3 참고** |

### 2-2. 없는 것

- `infra/PROD-SETUP.md` — prod 최초 구성 문서 자체가 없다
- prod 에 넣을 **키 전부의 목록과 각 값의 출처**를 한 곳에 모은 문서
- 비밀값을 화면에 띄우지 않고 확인하는 검증 절차

### 2-3. ⚠️ `infra/CI-CD.md` §11 은 이 브랜치에 아직 없다

티켓 배경은 "533 이 `infra/CI-CD.md` §11 에 이미 썼다" 지만, 이 worktree 의 `infra/CI-CD.md`
는 §10 에서 끝난다. 533 의 커밋 `c024277` 은 `docs/S15P21A503-533-dev-chain-write-stop`
브랜치에만 있고 **`develop` 에 머지되지 않았다** (`develop` HEAD = `fdbb481`).

- 그래도 **링크는 §11 로 건다.** 533 이 머지되면 맞는 링크가 되고, 절차를 여기에 복제하면
  같은 내용이 두 곳에 생겨 한쪽이 반드시 낡는다.
- 대신 PROD-SETUP 본문에 "533 이 머지된 뒤 유효한 링크"라고 적어 둔다.

---

## 3. 무엇을 할 것인가

### 3-1. 파일 단위

| 파일 | 동작 | 내용 |
|---|---|---|
| `docs/plan/infra/S15P21A503-534-prod-env-runbook.md` | 신규 | 이 문서 |
| `infra/PROD-SETUP.md` | **신규** | 머리말(범위·읽는 순서·이어 쓰는 규칙) + `## 1. prod 환경 파일` |
| `docs/result/infra/S15P21A503-534-prod-env-runbook.md` | 신규 | 결과 문서 |

`infra/CI-CD.md` 는 **건드리지 않는다** (533 이 같은 파일을 바꿨다 — 충돌한다).
`be/` · `fe/` 아래는 조사만 한다.

### 3-2. `infra/PROD-SETUP.md` 의 구성

```text
머리말      이 문서가 무엇이고 무엇이 아닌가 · 실행 순서 · 절을 이어 쓰는 규칙(535 · 536)
## 1. prod 환경 파일
   1-1  이 파일을 누가 읽나            (세 경로 — 1-2 표)
   1-2  파일을 만든다                  (DOCKER_GROUP · 0750 디렉터리 · 0640 파일)
   1-3  넣을 키 전부와 값의 출처       (표 — 값이 아니라 "어디서 가져오나")
   1-4  dev 와 반드시 달라야 하는 값   (그리고 반드시 같아야 하는 예외 두 개)
   1-5  비밀값 생성                    (openssl rand -hex 32 · 화면에 띄우지 않는 방법)
   1-6  넣으면 안 되는 것              (APP_ENV_FILE · FE_IMAGE · BE_IMAGE · VITE_ · SHADOW_DATABASE_URL)
   1-7  체인 값                        (be/.env.example Amoy 절에서 prod 에 해당하는 주의사항)
   1-8  검증                           (비밀값을 출력하지 않는 확인 명령)
   1-9  아직 확인하지 못한 것
## 2. Host Nginx        ← S15P21A503-535 가 쓴다 (자리만 표시)
## 3. 관리자 계정       ← S15P21A503-536 가 쓴다 (자리만 표시)
```

### 3-3. 넣을 키와 근거 (§1-3 에 들어갈 표의 초안)

| 키 | prod 값의 출처 | 근거 (파일·줄) |
|---|---|---|
| `POSTGRES_DB` · `POSTGRES_USER` | 새로 정한다 (dev 와 다른 이름) | `infra/compose/compose.yml:6-8` `${...:?required}` · `CI-CD.md` §2 |
| `POSTGRES_PASSWORD` | 새로 생성 | 같은 위치 |
| `DATABASE_URL` | 위 세 값 조합 · 호스트 `postgres:5432` | `env.schema.ts:25` · `CI-CD.md` §2 |
| `CORS_ORIGIN` | `http://j15a503.p.ssafy.io:8000` (확정값) | `env.schema.ts:24` (기본값이 로컬이라 반드시 덮어야 한다) · `bootstrap.ts:53` |
| `CHAIN_ADAPTER` | `rpc` | `env.schema.ts:26` · `CI-CD.md` §11 (prod 만 rpc) |
| `CHAIN_ID` | `80002` | `be/.env.example` Amoy 절 |
| `CHAIN_RPC_URL` | `https://polygon-amoy-bor-rpc.publicnode.com` | `be/.env.example` Amoy 절 (공식 공개 RPC 는 DNS 실패) |
| `CHAIN_MARKET_ADDRESS` | `contracts/deployments/80002.json` `PredictionMarket.address` | 같은 파일 |
| `CHAIN_POINT_TOKEN_ADDRESS` | 같은 파일 `PointToken.address` | 같은 파일 |
| `CHAIN_ADMIN_PRIVATE_KEY` | **`/etc/pred-block/dev.env` 와 같은 값** | 생성자 고정 · setter 없음 (`80002.json` ABI) |
| `CHAIN_RELAYER_PRIVATE_KEY` | **`/etc/pred-block/dev.env` 와 같은 값** | 같은 근거 |
| `CHAIN_CONFIRMATIONS` | `5` (폴백 노드면 64) | `be/.env.example` Amoy 절 |
| `INDEXER_START_BLOCK` | `47108374` | `80002.json` `PointToken.deploymentBlock` · `env.schema.ts:434-445` refine |
| `CLOSE_MARGIN_SECONDS` | `45` | `be/.env.example` Amoy 절 (S15P21A503-370 실측) |
| `RELAYER_EXPIRY_MARGIN_SECONDS` | `20` | 같은 근거 · `env.schema.ts:418` refine |
| `CHARGE_REMINT_AFTER_MINUTES` | `30` | `env.schema.ts:171-177` **필수 · 기본값 없음** |
| `WALLET_CHALLENGE_SECRET` | 새로 생성 (32자 이상) | `env.schema.ts:299` · refine `396` |
| `JWT_SECRET` | 새로 생성 (위와 다른 값) | `env.schema.ts:304` · refine `396` |
| `AI_ADAPTER` · `AI_BASE_URL` | `http` + `http://ai:8000` (열린 질문 7-1) | `env.schema.ts:305-306` · refine `380` · `infra/README.md` |
| `NOTI_ADAPTER` | 생략 가능 (`console` 기본값) | `env.schema.ts:343` |

> 🔴 **티켓 완료 기준에 없지만 빠뜨리면 백엔드가 뜨지 않는 키가 둘 있다** —
> `CHARGE_REMINT_AFTER_MINUTES` 와 `AI_ADAPTER`. 둘 다 기본값이 없다.
> 완료 기준을 그대로 체크리스트로 쓰면 이 둘이 빠진다.

---

## 4. 검증

문서 작업이므로 `pnpm lint` · `pnpm typecheck` 는 실행 대상이 아니다 (코드 변경 0줄).

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 키 목록이 스키마와 일치하는가 | `env.schema.ts` 의 **기본값 없는 키**가 전부 §1-3 표에 있다 |
| 2 | 값의 출처가 실제로 그 파일에 있는가 | 표의 모든 행이 저장소 파일·줄을 가리킨다 |
| 3 | 금지 키 근거가 있는가 | `CI-CD.md` §2 · `infra/compose/fe.build.args` · `deploy-compose.sh` 를 인용한다 |
| 4 | 검증 명령이 비밀값을 출력하지 않는가 | 모든 명령을 훑어 값이 stdout 에 나오는 줄이 없음을 확인 |
| 5 | 링크가 깨지지 않는가 | 상대 경로가 실제 파일을 가리키는지 확인 (§11 앵커는 533 머지 대기 — 2-3) |

**이 티켓에서 할 수 없는 검증:** 실제 EC2 에서 파일을 만들어 배포가 통과하는지.
그것은 S15P21A503-538 의 일이다.

---

## 5. 하지 않을 것

- **EC2 에 접속하지 않는다.** 수단이 없다
- **실제 비밀값·개인키를 문서에 쓰지 않는다.** 자리 표시자만 쓴다
- `infra/CI-CD.md` 를 고치지 않는다 (533 과 충돌)
- dev 를 `mock` 으로 내리는 절차를 다시 쓰지 않는다 — §11 로 링크만 건다
- `be/` · `fe/` 코드를 고치지 않는다
- `infra/README.md` 의 낡은 서술(6-1)을 이 티켓에서 고치지 않는다 — 보고만 한다
- 커밋·push·MR 을 하지 않는다. `pnpm install` · lint · typecheck · build 를 실행하지 않는다

---

## 6. 조사 중 발견한 어긋남 (보고만 한다)

### 6-1. `infra/README.md` 가 prod.env 에 넣으라는 키 하나를 백엔드가 읽지 않는다

`infra/README.md` 는 이렇게 적고 있다.

> `/etc/pred-block/dev.env`와 `/etc/pred-block/prod.env`의 BE 설정에는 다음 내부 주소를 넣습니다.
>
> ```dotenv
> AI_BASE_URL=http://ai:8000
> KBO_SCRAPER_BASE_URL=http://kbo-scraper:8020
> ```

`KBO_SCRAPER_BASE_URL` 은 `be/src/common/config/env.schema.ts` 에 없고 `be/` 전체에서
읽는 코드가 없다 (`grep -rn KBO_SCRAPER_BASE_URL be/` → 0건).
S15P21A503-485 가 backend → scraper 직접 접근을 없애면서 `be/.env.example` 에서 지웠고
(`docs/result/infra/S15P21A503-485-ai-scraper-network.md:79`), 이 값은 이제
`/etc/pred-block/ai.env` 에만 필요하다 (같은 문서 `204`행).

→ **PROD-SETUP §1-3 표에 이 키를 넣지 않는다.** `infra/README.md` 수정은 이 티켓 범위 밖이다.

### 6-2. `infra/CI-CD.md` §11 이 `develop` 에 없다

2-3 참고.

### 6-3. `docs/ARCHITECTURE.md` 환경변수 표가 낡았다

`AI_TIMEOUT_MS` 기본값을 `3000` 으로 적었는데 `env.schema.ts:316` 은 `15000` 이고,
`CLOSE_MARGIN_SECONDS` 설명이 `로컬 15 / Sepolia 60` 인데 배포 대상은 Amoy 45 다.
CLAUDE.md 3번 규칙대로 **코드와 설정을 먼저 믿고** 이 티켓의 표는 스키마를 따른다.
문서 수정은 범위 밖이다.

---

## 7. 열린 질문

### 7-1. prod 의 `AI_ADAPTER` 를 `http` 로 두는가

`AI_ADAPTER` 는 기본값이 없어 **반드시 있어야 하고**, 티켓 완료 기준에는 없다. 해석이 둘이다.

| 선택 | 뜻 | 대가 |
|---|---|---|
| `http` + `AI_BASE_URL=http://ai:8000` | `infra/README.md` 가 prod.env 에 넣으라고 적은 값. `pred-block-ai` 가 같은 `pred-block-backend-ai-network` 에 있다 | AI 컨테이너가 안 떠 있으면 수집 잡이 매번 실패한다 (부팅은 된다) |
| `fallback` | AI 없이 뜬다 | 사전 정보가 전부 "정보 없음" 이고 `kbo_games` 가 비어 경기 목록이 생기지 않는다 (`be/.env.example`) |

→ **런북은 `http` 를 기본으로 적고 두 선택지를 나란히 남긴다.** prod 는 시연 대상이라
경기 목록이 비면 화면이 성립하지 않는다. `pred-block-ai` 가 아직 안 떠 있다면 순서만
바뀔 뿐 값은 `http` 가 맞다.

### 7-2. prod PostgreSQL 볼륨이 이미 존재하는가

`postgres` 이미지는 **데이터 디렉터리가 비어 있을 때만** `POSTGRES_USER`/`POSTGRES_PASSWORD`
로 초기화한다. 이전 시도로 `pred-block-prod_postgres-data` 볼륨이 이미 만들어져 있다면,
새 비밀번호를 파일에 적어도 반영되지 않고 백엔드가 인증 실패로 뜨지 않는다.

→ EC2 를 볼 수 없어 확인하지 못했다. **런북에 확인 명령과 대처를 적는다.**
