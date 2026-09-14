# [S15P21A503-534] prod 환경 파일 `/etc/pred-block/prod.env` 작성 런북 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-534](https://ssafy.atlassian.net/browse/S15P21A503-534) `prod 환경 파일 prod.env 작성` |
| **브랜치** | `docs/S15P21A503-534-prod-env-runbook` (`develop` `fdbb481` 기준) |
| **계획서** | [`docs/plan/infra/S15P21A503-534-prod-env-runbook.md`](../../plan/infra/S15P21A503-534-prod-env-runbook.md) |
| **결과** | prod 최초 구성 문서 [`infra/PROD-SETUP.md`](../../../infra/PROD-SETUP.md) 를 새로 만들고 `## 1. prod 환경 파일` 절을 채웠다. **EC2 의 파일은 아직 만들어지지 않았다** — 이 티켓은 그 절차를 문서로 남기는 데까지다 |

---

## 0. 먼저 — 이 티켓이 만든 것은 파일이 아니라 런북이다

티켓 제목은 "prod 환경 파일 prod.env 작성"이고 완료 기준 여섯 개는 전부
**EC2 위에 있는 `/etc/pred-block/prod.env` 라는 파일**에 대한 것이다.

그런데 그 파일은 저장소에 없다. **있으면 안 된다** — 개인키와 시크릿이 들어가므로 커밋 대상이
아니다. 작성자(Claude)에게는 EC2 접속 수단도 없다.

그래서 이 티켓이 할 수 있는 일은 하나다. **사람이 EC2 에서 그대로 따라 하면 완료 기준 여섯
개를 만족하는 파일이 만들어지는 문서를 쓰는 것.** 실제 파일 생성과 그 검증은 사람이 하고,
결과는 [S15P21A503-538](https://ssafy.atlassian.net/browse/S15P21A503-538) `prod 최초 배포 실행`
에서 드러난다. 같은 구분이 [S15P21A503-533](https://ssafy.atlassian.net/browse/S15P21A503-533)
에도 있었다.

### 용어

| 말 | 뜻 |
|---|---|
| **prod** | EC2 의 `pred-block-prod` Compose project. 외부 8000 으로 나간다. dev(`pred-block-dev`, 8001)와 **같은 호스트**를 쓰고 project 로만 갈린다 |
| **환경 파일** | `/etc/pred-block/<env>.env`. 저장소 밖에 있고 배포 스크립트가 경로로 찾는다 |
| **Amoy** | Polygon 테스트넷(chainId 80002). dev 와 prod 가 **같은 배포를 공유한다** |
| **관리자 키 / 릴레이어 키** | 컨트랙트에 쓰는 두 계정의 개인키. 관리자는 이벤트 생성·정산·민팅, 릴레이어는 배치 베팅 대납 |

---

## 1. 구조 — 무엇이 어디에 생겼나

```text
infra/
├── README.md            (기존) 로컬 개발 · 수동 컨테이너
├── CI-CD.md             (기존) Jenkins CI/CD 운영 — 건드리지 않았다
└── PROD-SETUP.md        🆕  prod 최초 구성 — 사람이 EC2 에서 한 번 하는 일
docs/
├── plan/infra/S15P21A503-534-prod-env-runbook.md    🆕 계획서
└── result/infra/S15P21A503-534-prod-env-runbook.md  🆕 이 문서
```

`infra/` 문서 세 개의 경계는 이렇게 갈린다.

| 문서 | 다루는 것 | 독자가 언제 보나 |
|---|---|---|
| `README.md` | 로컬 DB·체인, 수동 기동(scraper · pgvector) | 개발 환경을 세울 때 |
| `CI-CD.md` | Jenkins, 파트별 CI, FE/BE/AI CD, dev 체인 쓰기 중지(§11) | 파이프라인을 만지거나 배포할 때 |
| **`PROD-SETUP.md`** | **prod 를 처음 세울 때 사람이 손으로 하는 일** | prod 최초 구성 · 재구축 |

### `PROD-SETUP.md` 의 뼈대

이 문서는 534 로 끝나지 않는다. **535(Host Nginx) · 536(관리자 계정)이 절을 덧붙일 자리**를
미리 만들어 두었다.

```text
머리말        이 문서가 다루는 것 / 다루지 않는 것 · 전제(공개 주소 · TLS 없음 · 포트)
             순서 표 (1 → 2 → 3, 그 뒤 538 이 최초 배포)
             "절을 이어 쓰는 사람에게" — 5가지 규칙

## 1. prod 환경 파일           ← 이 티켓 (534)
   1-0 선행 조건
   1-1 이 파일을 누가 읽나 + 형식 규칙
   1-2 파일을 만든다 (권한)
   1-3 비밀이 아닌 값 + 키 출처 표
   1-4 dev 와 달라야/같아야 하는 값
   1-5 비밀값 생성
   1-6 넣으면 안 되는 것
   1-7 체인 값 주의사항
   1-8 검증
   1-9 아직 확인하지 못한 것

## 2. Host Nginx               ← 535 가 쓴다 (자리만 있다)
## 3. prod 관리자 계정         ← 536 이 쓴다 (자리만 있다)
```

머리말의 **"절을 이어 쓰는 사람에게"** 가 이 문서의 형식을 강제한다.

1. 절 구성을 맞춘다 — 무엇을 만드나 → 절차 → 검증 → 확인하지 못한 것
2. 실제 비밀값을 적지 않는다. 검증 명령도 값이 출력되지 않게 쓴다
3. 다른 문서에 있는 절차를 복제하지 않고 링크한다
4. 값에 저장소 근거(파일·줄)를 붙인다
5. 실행해 보지 않은 명령은 그렇다고 적는다

---

## 2. `## 1. prod 환경 파일` 이 담은 것

### 2-1. 파일의 소비자가 셋이라는 사실부터 (1-1)

형식 규칙("따옴표를 쓰지 않는다", "CRLF 를 쓰지 않는다")은 근거 없이 외우면 지켜지지 않는다.
그래서 **누가 이 파일을 읽는지**를 먼저 놓았다.

| 경로 | 누가 | 무엇에 |
|---|---|---|
| `docker compose --env-file` | `deploy-compose.sh` `setup_app_target` | compose 의 `${POSTGRES_DB:?required}` **보간** |
| 서비스 `env_file:` | `compose/compose.yml` `backend` | 컨테이너 **환경변수 주입** |
| `docker run --env-file` | 같은 스크립트의 migration 컨테이너 | Prisma `migrate deploy` 의 `DATABASE_URL` |

세 경로의 따옴표 처리가 같은지 **확인하지 못했기 때문에** 따옴표를 아예 쓰지 않는 규칙으로
우회했다. 확인 못 한 것을 확인한 척하지 않고 규칙으로 피한 것이고, 1-9 에 그렇게 적었다.

### 2-2. 파일 생성과 권한 (1-2)

`CI-CD.md` §2 와 **같은 방식**이다 — `DOCKER_GROUP` 을 소켓에서 읽고, 디렉터리 `0750` ·
파일 `0640`.

```bash
DOCKER_GROUP="$(stat -c '%G' /var/run/docker.sock)"
sudo install -d -o root -g "$DOCKER_GROUP" -m 0750 /etc/pred-block
sudo install -o root -g "$DOCKER_GROUP" -m 0640 /dev/null /etc/pred-block/prod.env
```

- `install /dev/null` 은 **기존 파일을 날린다.** 그래서 그 앞에 `ls -l` 로 존재를 먼저
  확인하는 줄을 두었다.
- 편집·추가가 끝난 뒤 `chown`·`chmod`·`stat` 을 **다시** 실행하게 했다. 편집기가 권한을
  보존해 주기를 기대하지 않는다 — `CI-CD.md` §11-3 이 같은 이유로 같은 것을 한다.

### 2-3. 키 21개와 각 값의 출처 (1-3)

**값 자체가 아니라 "어디서 가져오는지"** 를 적었다. 표의 모든 행이 저장소 파일을 가리킨다.

| 키 | 출처 | 근거 |
|---|---|---|
| `CORS_ORIGIN` | 확정값 `http://j15a503.p.ssafy.io:8000` | `env.schema.ts:24` (기본값이 로컬이라 반드시 덮는다) · `bootstrap.ts:53` |
| `POSTGRES_DB` · `POSTGRES_USER` | 새로 정한다 (dev 와 다르게) | `compose/compose.yml` `${...:?required}` · `CI-CD.md` §2 |
| `POSTGRES_PASSWORD` | 1-5 에서 생성 | 같은 위치 |
| `DATABASE_URL` | 1-5 에서 조합 · 호스트 `postgres:5432` | `env.schema.ts:25` · `CI-CD.md` §2 |
| `CHAIN_ADAPTER` | `rpc` | `env.schema.ts:26` (기본값 없음) · `CI-CD.md` §11 |
| `CHAIN_ID` | `80002` | `be/.env.example` Amoy 절 |
| `CHAIN_RPC_URL` | ~~`https://polygon-amoy-bor-rpc.publicnode.com`~~ → **아카이브 RPC (Alchemy Amoy, 키 포함)** | S15P21A503-578 이 정정했다 — 그 노드는 과거 로그를 pruning 해 인덱서가 못 돈다 |
| `CHAIN_MARKET_ADDRESS` | `PredictionMarket.address` | `contracts/deployments/80002.json` |
| `CHAIN_POINT_TOKEN_ADDRESS` | `PointToken.address` | 같은 파일 · `env.schema.ts:363-374` (서로 달라야 한다) |
| `CHAIN_ADMIN_PRIVATE_KEY` | **dev.env 에서 복사** | `80002.json` ABI — 생성자 고정, setter 없음 |
| `CHAIN_RELAYER_PRIVATE_KEY` | **dev.env 에서 복사** | 같은 근거 · `env.schema.ts:384-395` (관리자 키와 달라야 한다) |
| `CHAIN_CONFIRMATIONS` | `5` (폴백 노드면 `64`) | `be/.env.example` Amoy 절 |
| `INDEXER_START_BLOCK` | ~~`47108374`~~ → **배포 직전 블록** | S15P21A503-578 이 정정했다 — 배포 블록부터면 45,000 틱(약 37시간)이라 사실상 안 돈다 |
| `INDEXER_BATCH_BLOCKS` · `INDEXER_POLL_MS` | 🆕 `10` · `3000` | S15P21A503-578 이 추가했다 — Alchemy 무료 티어 `eth_getLogs` 상한이 10 블록이다 |
| `CLOSE_MARGIN_SECONDS` | `45` | Amoy 절 (S15P21A503-370 실측) |
| `RELAYER_EXPIRY_MARGIN_SECONDS` | `20` | 같은 근거 · `env.schema.ts:418` |
| `CHARGE_REMINT_AFTER_MINUTES` | `30` | `env.schema.ts:171-177` — **필수 · 기본값 없음** |
| `WALLET_CHALLENGE_SECRET` | 1-5 에서 생성 | `env.schema.ts:299` · refine `396` |
| `JWT_SECRET` | 1-5 에서 생성 (위와 다른 값) | `env.schema.ts:304` · refine `396` |
| `AI_ADAPTER` · `AI_BASE_URL` | `http` + `http://ai:8000` | `env.schema.ts:305-306` · refine `380` · `infra/README.md` |

> 🔴 **티켓 완료 기준에 없는데 빠뜨리면 백엔드가 뜨지 않는 키가 둘 있다** —
> `CHARGE_REMINT_AFTER_MINUTES` 와 `AI_ADAPTER`. 둘 다 zod 기본값이 없다.
> 완료 기준만 체크리스트로 쓰면 이 둘이 빠진다. 런북에 경고로 박아 두었다.

`AI_ADAPTER` 는 완료 기준에 없어 해석이 갈렸다. 조용히 하나 고르지 않고 **두 선택지를 표로
나란히 놓고 `http` 를 권장**했다 — `fallback` 이면 경기 일정이 빈 목록이라 prod 화면이
성립하지 않는다(`be/.env.example`).

### 2-4. dev 와 달라야 하는 값, 그리고 같아야 하는 예외 둘 (1-4)

이 절이 이 런북에서 가장 틀리기 쉬운 부분이다. **"비밀값은 환경마다 다르게"** 라는 일반
규칙이 여기서는 두 키에 대해 **반대**이기 때문이다.

| 키 | dev 와 |
|---|---|
| `POSTGRES_*` 3개 · `JWT_SECRET` · `WALLET_CHALLENGE_SECRET` · `CORS_ORIGIN` · `CHAIN_ADAPTER` | **다르다** |
| `CHAIN_ADMIN_PRIVATE_KEY` · `CHAIN_RELAYER_PRIVATE_KEY` | 🔴 **같다** |

`PredictionMarket` 이 생성자에서 `admin` · `relayer` 를 고정하고 그 둘을 바꾸는 setter 가
없다(`80002.json` 의 ABI — `admin`·`relayer` 는 `view` 함수뿐이다). 같은 배포를 공유하는 한
다른 키를 쓰면 컨트랙트가 `NotAdmin`·`NotRelayer` 로 되돌린다.

복사도 **값을 보지 않고** 한다.

```bash
for k in CHAIN_ADMIN_PRIVATE_KEY CHAIN_RELAYER_PRIVATE_KEY; do
  sudo sed -n "s/^$k=//p" /etc/pred-block/dev.env \
    | sed "s|^|$k=|" | sudo tee -a /etc/pred-block/prod.env >/dev/null
done
```

그리고 **그 사실이 만드는 제약** — 두 환경을 동시에 `rpc` 로 둘 수 없고 dev 를 `mock` 으로
내려야 한다는 것 — 은 **여기에 다시 쓰지 않고 `CI-CD.md` §11 로 링크만 걸었다.**
S15P21A503-533 이 이미 쓴 절차다. 복제하면 한쪽이 반드시 낡는다.

### 2-5. 비밀값을 화면에 띄우지 않고 만든다 (1-5)

생성 명령은 `be/.env.example` 이 정한 `openssl rand -hex 32` 를 그대로 쓴다. 다만 **출력해서
복사·붙여넣기 하지 않는다.** 셸 변수를 거쳐 파일에 바로 덧붙인다.

```bash
wallet_secret="$(openssl rand -hex 32)"
jwt_secret="$(openssl rand -hex 32)"
[ "$wallet_secret" != "$jwt_secret" ] || echo "같은 값이 나왔다 — 다시 실행한다"
printf 'WALLET_CHALLENGE_SECRET=%s\n' "$wallet_secret" | sudo tee -a /etc/pred-block/prod.env >/dev/null
printf 'JWT_SECRET=%s\n'              "$jwt_secret"    | sudo tee -a /etc/pred-block/prod.env >/dev/null
unset wallet_secret jwt_secret
```

DB 쪽은 같은 비밀번호가 `POSTGRES_PASSWORD` 와 `DATABASE_URL` 두 줄에 들어가야 해서 한 번만
생성해 변수에 담고, `POSTGRES_USER`·`POSTGRES_DB` 는 **파일에서 되읽는다.** 그러면 URL 과
계정이 어긋날 수 없다. 비밀번호를 hex 로 만드는 것도 이유가 있다 — URL 에 그대로 넣어도
퍼센트 인코딩이 필요 없다.

### 2-6. 넣으면 안 되는 것 (1-6)

티켓이 지목한 다섯에 **둘을 더했다.**

| 넣지 않는다 | 왜 | 출처 |
|---|---|---|
| `APP_ENV_FILE` | 스크립트가 이 파일의 경로 자체를 export 한다. 파일에 적으면 출처가 둘이 되고 `env_file:` 때문에 컨테이너에도 들어간다 | `deploy-compose.sh` · `CI-CD.md` §2 |
| `BE_IMAGE` · `FE_IMAGE` | 스크립트가 배포 인자로 정하고 `config` 모드는 실행 중 컨테이너에서 읽는다(`require_running_image`). 박아 두면 rollback 이 엉킨다 | 같은 파일 |
| `VITE_*` | **아무 효과가 없다.** 정적 번들이라 컨테이너 환경변수를 읽지 않는다. 값이 들어갈 자리는 `compose/fe.build.args` 뿐 | `CI-CD.md` §2 · `fe.build.args` |
| `SHADOW_DATABASE_URL` | 배포는 `migrate deploy` 만 한다. 셰도우 DB 는 `migrate dev`·`diff` 전용이고 DB 를 만들었다 지운다 | `CI-CD.md` §2 · `be/Dockerfile` |
| **`KBO_SCRAPER_BASE_URL`** | 🆕 백엔드가 읽지 않는다. S15P21A503-485 가 backend → scraper 직접 접근을 없앴다 | 3-1 |
| **`PORT`** | 🆕 `compose.yml` 의 `environment: PORT: 3000` 이 우선한다 | `compose/compose.yml` |
| **`NODE_ENV`** | 🆕 이미지가 `production` 으로 구워져 있다. 잘못 적으면 **이미지 값을 덮는다** | `be/Dockerfile` |

### 2-7. 체인 값 (1-7)

`be/.env.example` 맨 아래 Amoy 절에서 **prod 에 해당하는 것만** 골라 옮겼다. 로컬 hardhat
얘기나 "한때 64 였다"는 이력은 옮기지 않았다 — 런북을 읽는 사람이 지금 판단해야 하는 것만 남겼다.

| # | 옮긴 것 |
|---|---|
| ① | 공식 공개 RPC 를 쓰지 않는다 (DNS `ENOTFOUND`). 바꿀 때는 `eth_chainId` 가 `0x13882` 인지 먼저 확인 <br>🔴 **578 정정: `eth_chainId` 확인만으로는 부족했다.** 노드는 **아카이브**여야 하고 검증은 `eth_getLogs` 로 해야 한다 — 아래 |
| ② | 공개 RPC 는 로드밸런싱된다 — 방금 보낸 트랜잭션 조회가 `null` 일 수 있고 **그걸 "안 나갔다"로 읽으면 이중 지급**(S15P21A503-336) |
| ③ | `CHAIN_CONFIRMATIONS=5` 는 **`finalized` 태그를 주는 노드**라는 전제 위의 값이다. 기동 로그에 미지원 warn 이 뜨면 **64 로 올린다** |
| ④ | `INDEXER_START_BLOCK` 을 빠뜨리면 9만 틱 공회전 → 공개 RPC 차단. 지금은 refine 이 부팅을 막는다 <br>🔴 **578 정정: 배포 블록(`47108374`)을 넣어도 마찬가지다.** 배치 10 에서 45,000 틱(약 37시간)이다. **배포 직전 블록**을 넣는다 |
| ⑤ | `CLOSE_MARGIN_SECONDS(45) > RELAYER_EXPIRY_MARGIN_SECONDS(20)` — 어기면 마감 직전 베팅이 사라진다 |
| ⑥ | 두 계정 모두 가스(POL)가 있어야 한다 |
| ⑦ | prod 와 dev 를 동시에 `rpc` 로 두지 않는다 → `CI-CD.md` §11 |

③ 을 그냥 "5" 로만 적지 않은 이유가 있다. 5 라는 값은 노드가 `finalized` 태그를 준다는
전제 위에서만 맞고, 폴백 노드에서는 그 값이 확정 경계 자체가 된다. **런북이 전제를 숨기면
읽는 사람은 5 를 무조건 맞는 값으로 오해한다.**
(Alchemy 는 `finalized` 를 지원하므로 578 이후에도 `5` 그대로다.)

> 🔴 **이 절의 RPC 서술은 S15P21A503-578 이 정정했다.** 여기 적은
> `polygon-amoy-bor-rpc.publicnode.com` 은 **과거 로그를 pruning 해서 인덱서를 못 돌린다** —
> prod 에서 `consecutiveFailures` 482 · `safeHead` null 로 확인됐다. 위 표의 ①·④ 와 2-3 의
> 세 행이 그래서 취소선으로 바뀌었다. 지금 유효한 값과 근거는
> [`infra/PROD-SETUP.md`](../../../infra/PROD-SETUP.md) §1-3 이고, 사고 순서와 진단 절차는
> [`S15P21A503-578-archive-rpc.md`](./S15P21A503-578-archive-rpc.md) 에 있다.

### 2-8. 검증 — 비밀값을 출력하지 않는 확인 (1-8)

여덟 개다. **어느 명령도 값을 stdout 에 내지 않는다.**

| # | 무엇을 | 어떻게 | 완료 기준 |
|---|---|---|---|
| ① | 권한·소유 그룹 | `stat -c '%U %G %a %n'` | 6 |
| ② | 키 21개가 정확히 1번씩 | `cut -d= -f1 \| sort \| uniq -c` — **키 이름만 출력** | — |
| ③ | 금지 키 부재 | 같은 `cut` 결과에 `grep -nE` — 출력이 없어야 한다 | 5 |
| ④ | 형식 (CRLF · 따옴표 · `KEY=VALUE`) | `grep -c` 로 **개수만** 센다 | — |
| ⑤ | 비밀값 조건 | 길이는 `wc -c`, 비교는 **SHA-256 앞 8자** | 1 · 2 |
| ⑥ | `DATABASE_URL` 호스트 | `sed 's\|^.*@\|\|'` 로 **비밀번호 부분을 잘라 낸다** | 1 |
| ⑦ | Compose 렌더링 | `config --quiet` — 출력 없고 종료코드 0 | — |
| ⑧ | 백업 파일 정리 | — | — |

⑤ 의 해시 비교가 이 절의 핵심이다. dev 와 prod 의 같은 키를 각각 해싱해 앞 8자만 비교하면
**값을 보지 않고 같은지 다른지만** 알 수 있다.

```text
POSTGRES_PASSWORD          dev=1a2b3c4d prod=9f8e7d6c DIFF   ← 기대: DIFF
JWT_SECRET                 dev=...      prod=...      DIFF   ← 기대: DIFF
CHAIN_ADMIN_PRIVATE_KEY    dev=...      prod=...      SAME   ← 기대: SAME (1-4 예외)
```

함정도 함께 적었다 — **해시가 `e3b0c442` 면 그 키가 그 파일에 없다는 뜻**(빈 입력의 SHA-256)
이라 `DIFF` 로 보이지만 통과가 아니다.

⑦ 에는 `--quiet` 를 빼지 말라는 경고를 붙였다. 렌더링 결과에 env 파일 값이 펼쳐져 나올 수
있는데 **그 동작을 확인하지 못했다.** 확인 못 한 것을 안전한 쪽으로 처리했다.

---

## 3. 조사 중 발견한, 티켓 설명·기존 문서와 어긋나는 것

### 3-1. `infra/README.md` 가 prod.env 에 넣으라는 키를 백엔드가 읽지 않는다

`infra/README.md` 는 이렇게 적고 있다.

> `/etc/pred-block/dev.env`와 `/etc/pred-block/prod.env`의 BE 설정에는 다음 내부 주소를 넣습니다.
>
> ```dotenv
> AI_BASE_URL=http://ai:8000
> KBO_SCRAPER_BASE_URL=http://kbo-scraper:8020
> ```

`KBO_SCRAPER_BASE_URL` 은 `be/src/common/config/env.schema.ts` 에 없고 `be/` 전체에 참조가
없다 (`grep -rn KBO_SCRAPER_BASE_URL be/` → 0건). S15P21A503-485 가 backend → scraper 직접
접근을 없애면서 `be/.env.example` 에서 지웠고
(`docs/result/infra/S15P21A503-485-ai-scraper-network.md:79`), 이 값은 이제
`/etc/pred-block/ai.env` 에만 필요하다 (같은 문서 `204`행).

→ **PROD-SETUP 의 키 표에서 뺐고, 1-6 "넣으면 안 되는 것"에 넣었다.**
`infra/README.md` 수정은 이 티켓 범위 밖이라 하지 않았다. **별도 티켓이 필요하다.**

### 3-2. `infra/CI-CD.md` §11 이 아직 `develop` 에 없다

티켓 배경은 "533 이 `infra/CI-CD.md` §11 에 이미 썼다"지만, 이 브랜치의 `infra/CI-CD.md` 는
§10 에서 끝난다. 533 의 커밋 `c024277` 은 `docs/S15P21A503-533-dev-chain-write-stop`
브랜치에만 있고 `develop`(`fdbb481`)에 머지되지 않았다.

→ 지시대로 **링크는 §11 로 걸었다.** 대신 PROD-SETUP 1-4 에 경고를 붙였다 —
*"§11 이 안 보이면 533 이 아직 머지되지 않은 것이다. prod 를 `rpc` 로 올리기 전에 dev 가
`mock` 인지 반드시 확인한다."*

**533 이 머지되기 전에 prod 를 `rpc` 로 올리면 두 환경이 같은 키로 동시에 체인에 쓰게 된다.**
순서상 533 이 먼저다.

### 3-3. `docs/ARCHITECTURE.md` 환경변수 표가 낡았다

- `AI_TIMEOUT_MS` 기본값을 `3000` 으로 적었는데 `env.schema.ts:316` 은 `15000` 이다
- `CLOSE_MARGIN_SECONDS` 설명이 `로컬 15 / Sepolia 60` 인데 배포 대상은 Amoy 이고 값은 45 다

CLAUDE.md 3번 규칙("문서와 실제 설정이 다르면 코드와 설정을 먼저 믿는다")대로 **스키마를
따랐다.** 문서 수정은 범위 밖이라 하지 않았다.

### 3-4. 완료 기준만으로는 부팅되는 파일이 안 나온다

티켓 완료 기준 6개를 전부 만족해도 `CHARGE_REMINT_AFTER_MINUTES` 와 `AI_ADAPTER` 가 없으면
백엔드가 뜨지 않는다(둘 다 zod 기본값 없음). **완료 기준은 체크리스트로 충분하지 않다.**
런북 1-3 에 경고로 박아 두었다.

---

## 4. 검증 결과

**문서만 바뀐 티켓이라 `pnpm lint` · `pnpm typecheck` 는 실행 대상이 아니다.** 코드 변경 0줄이고,
지시에도 실행 금지가 명시돼 있었다.

계획서 §4 의 다섯 항목을 실제로 확인했다.

| # | 단계 | 방법 | 결과 |
|---|---|---|---|
| 1 | 키 목록이 스키마와 일치하는가 | `env.schema.ts` 에서 **기본값 없는 키**를 뽑아 런북 표와 대조 | ✅ `DATABASE_URL` · `CHAIN_ADAPTER` · `CHARGE_REMINT_AFTER_MINUTES` · `CLOSE_MARGIN_SECONDS` · `WALLET_CHALLENGE_SECRET` · `JWT_SECRET` · `AI_ADAPTER` 7개 + `rpc`/`http` 조건부 필수 6개 전부 포함 |
| 2 | 값의 출처가 실제 파일에 있는가 | 표의 모든 행을 `grep`·`sed` 로 원본 확인 | ✅ 주소 2개와 `47108374` 는 `contracts/deployments/80002.json` 에서 직접 읽었다 |
| 3 | 금지 키 근거가 있는가 | `CI-CD.md` §2 · `fe.build.args` · `deploy-compose.sh` · `compose.yml` · `be/Dockerfile` 확인 | ✅ 7개 전부 근거 있음 |
| 4 | 검증 명령이 비밀값을 출력하지 않는가 | 1-8 의 모든 명령을 한 줄씩 검토 | ✅ 값이 stdout 에 나오는 줄 없음 (해시·길이·키 이름·`@` 이후만) |
| 5 | 링크가 깨지지 않는가 | 상대 경로 대상 파일 존재 확인 | ✅ 단 `CI-CD.md` **§11 앵커는 533 머지 대기** (3-2) |

### 실제로 실행한 것

```text
git log / git show          533 커밋과 develop HEAD 확인
grep · sed                  env.schema.ts · be/.env.example · compose · deploy 스크립트 판독
grep -rn KBO_SCRAPER_BASE_URL be/    → 0건 (3-1 의 근거)
jira transition             S15P21A503-534 → 진행 중
```

### 실행하지 못한 검증

- **EC2 에서 런북 명령을 실행해 보지 못했다.** 접속 수단이 없다 (지시에도 금지돼 있다).
  명령의 정확성은 "저장소에 이미 쓰인 방식과 같은가"로만 담보된다 — `CI-CD.md` §2 의
  권한 설정, §11-3 의 `sed -n` 단일 줄 확인, `README.md` 의 `install`·`sudoedit` 패턴.
- **`/etc/pred-block/dev.env` 의 실제 내용을 보지 못했다.** 1-4 의 키 복사는 dev.env 에
  그 이름의 줄이 있다는 가정 위에 있고, 런북은 `grep -c` 결과로 그 가정을 검사하게 했다.
- **prod PostgreSQL 볼륨 존재 여부를 확인하지 못했다.** 5-2 참고.
- **`docker compose config` 가 env 파일 값을 펼쳐 출력하는지 확인하지 못했다.**
  `--quiet` 필수로 우회했다.

---

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 완료 기준 6개는 아직 하나도 충족되지 않았다

| 완료 기준 | 상태 |
|---|---|
| 1~6 전부 | ⏳ **EC2 에 파일이 만들어져야 충족된다.** 이 티켓은 그 절차를 문서화했다 |

**다음에 필요한 것:** 사람이 EC2 에서 `infra/PROD-SETUP.md` §1 을 수행하고 1-8 로 확인한다.
그다음 535(Host Nginx) → 536(관리자 계정) → 538(최초 배포) 순서다.

### 5-2. prod PostgreSQL 볼륨이 이미 있으면 비밀번호가 반영되지 않는다

`postgres` 이미지는 데이터 디렉터리가 **비어 있을 때만** `POSTGRES_USER`/`POSTGRES_PASSWORD`
로 초기화한다. 이전 시도로 `pred-block-prod_postgres-data` 가 남아 있으면 새 비밀번호가
반영되지 않고 백엔드가 인증 실패로 뜨지 않는다. EC2 를 볼 수 없어 확인하지 못했다.

→ 런북 1-9 에 확인 명령(`docker volume ls --filter name=pred-block-prod`)과 함께
**"안에 데이터가 없다고 확신할 때만 지운다"** 는 경고를 적었다.

### 5-3. 533 이 머지되기 전에 prod 를 `rpc` 로 올리면 안 된다

3-2 참고. dev 가 `mock` 으로 내려가지 않은 상태에서 prod 를 `rpc` 로 올리면 두 백엔드가
같은 관리자 키로 동시에 트랜잭션을 보낸다. **관리자 민팅 쪽 충돌은 오류도 로그도 남기지
않는다.** 이 티켓에서 막을 방법이 없어 런북의 경고에 의존한다.

### 5-4. `CHAIN_CONFIRMATIONS` 는 첫 기동 로그를 보고 다시 판단해야 한다

`5` 는 노드가 `finalized` 태그를 준다는 전제 위의 값이다. prod 첫 기동 로그에
`finalized 블록 태그를 지원하지 않는 노드입니다` warn 이 뜨면 **64 로 올려야 한다.**
그 확인은 538 에서 일어난다.

### 5-5. 별도 티켓이 필요한 문서 수정

- `infra/README.md` — prod.env 에 `KBO_SCRAPER_BASE_URL` 을 넣으라는 낡은 서술 (3-1)
- `docs/ARCHITECTURE.md` — 환경변수 표의 `AI_TIMEOUT_MS` 기본값과 `CLOSE_MARGIN_SECONDS` 설명 (3-3)

둘 다 이 티켓 범위 밖이라 **고치지 않고 보고만 한다.**
