# 인프라 인계 — Amoy 컨트랙트 재배포 반영 (S15P21A503-704)

> 받는 사람: **인프라 담당자**
> 보내는 사람: 블록체인 파트 · 2026-09-18
> 관련 티켓 [S15P21A503-704](https://ssafy.atlassian.net/browse/S15P21A503-704) · 방침 [ADR-0018](../../adr/0018-redeploy-full-reset.md)

## 한 줄 요약

Polygon Amoy 에 **dev용·prod용 컨트랙트를 따로 배포했습니다.** 두 환경의 `.env` 를 갈아
끼우고 **DB 를 전면 초기화**한 뒤 재기동해 주세요. 포인트 잔액은 체인에서 이미 0 이 됐습니다.

🔴 **dev 가 `CHAIN_ADAPTER=mock` 에서 `rpc` 로 올라갑니다.** 지금까지 dev 를 `mock` 으로
묶어 둔 이유(`CI-CD.md` §11-1 — dev·prod 가 같은 키를 써서 생기는 논스 충돌)가
**이번에 계정을 나누면서 사라졌습니다.**

---

## 1. 무엇이 왜 바뀌었나

`PointToken.setMarket` 은 **1회성**이라 마켓만 새로 올릴 수 없습니다. 마켓을 바꾸려면
토큰까지 새로 깔아야 하고, 새 토큰의 잔액 표는 비어 있습니다. 그래서 *"체인과 DB 를
같은 출발선에 놓는다"* 가 [ADR-0018](../../adr/0018-redeploy-full-reset.md) 의 결정입니다.

| | 전 | 후 |
|---|---|---|
| 컨트랙트 | dev·prod 가 **같은 배포를 공유** | **환경마다 따로** |
| 관리자·릴레이어 키 | dev·prod가 **같은 키** | **환경마다 따로** |
| `CHAIN_ADAPTER` | prod `rpc` · dev `mock` | **둘 다 `rpc`** |
| 포인트 잔액 | 기존 값 | **전부 0** (체인·DB 모두) |

체인 ID 는 양쪽 다 **80002 그대로**입니다. 같은 체인 위의 다른 컨트랙트입니다.

---

## 2. 새 컨트랙트 주소

기록 원본은 저장소의 `contracts/deployments/80002.dev.json` · `80002.prod.json` 입니다.

### dev

| | 주소 | 배포 블록 |
|---|---|---|
| `PointToken` | `0xa8ca522f4e4D17adA77084F5a007d2E9d01Affc9` | 47882847 |
| `PredictionMarket` | `0x320a9be1EDCe06db54c62655FF7d73a8C40265f4` | 47882850 |
| `PlayerCard` | `0xE5270b15217e0d5E6D9e41060644945cD53C8989` | 47882856 |

### prod

| | 주소 | 배포 블록 |
|---|---|---|
| `PointToken` | `0x1F97EeB0710fCAc2BFC8bB9b11e4dD2B85BD5a43` | 47882880 |
| `PredictionMarket` | `0x5738B08408DE16eA491A5810F470b7bDfA87bE24` | 47882883 |
| `PlayerCard` | `0x1035AA5e45fC6A85BFaA9aCF1a02E1044Fabe399` | 47882890 |

🔴 **여섯 주소가 전부 다릅니다. 환경을 섞지 마세요.** 반대쪽 주소를 넣어도 형식이 멀쩡해
**부팅은 성공합니다.** 드러나는 것은 *"내가 만든 이벤트가 화면에 안 보인다"* 로 한참 뒤입니다.

---

## 3. 요청 ① — `/etc/pred-block/{dev,prod}.env` 반영

별도로 보내 드리는 **`.env.dev` · `.env.prod`** 파일을 보고 **줄 단위로** 반영해 주세요.

> 🔴 **파일을 통째로 덮어쓰지 마세요.** 그 파일에는 제가 모르는 값(`DATABASE_URL`,
> `JWT_SECRET`, `WALLET_CHALLENGE_SECRET`, `AI_ADAPTER`, `NOTI_ADAPTER`)이 **비어** 있습니다.
> "지우라" 가 아니라 "모르니 건드리지 말라" 는 뜻입니다. 서버 기존 값을 그대로 두세요.

바꿀 줄은 이것들입니다.

| 키 | dev | prod |
|---|---|---|
| `CHAIN_ADAPTER` | `mock` → **`rpc`** | `rpc` (그대로) |
| `CHAIN_ID` | `31337`? → **`80002`** | `80002` (그대로) |
| `CHAIN_POINT_TOKEN_ADDRESS` | **새 주소** (§2) | **새 주소** (§2) |
| `CHAIN_MARKET_ADDRESS` | **새 주소** (§2) | **새 주소** (§2) |
| `CHAIN_PLAYER_CARD_ADDRESS` | **신규 키** | **신규 키** |
| `INDEXER_START_BLOCK` | **`47882847`** | **`47882880`** |
| `CHAIN_CONFIRMATIONS` | `5` | `5` |
| `INDEXER_BATCH_BLOCKS` | **`10`** | **`10`** |
| `INDEXER_POLL_MS` | `3000` | `3000` |
| `CHAIN_ADMIN_PRIVATE_KEY` | **환경별로 다른 키** | **환경별로 다른 키** |
| `CHAIN_RELAYER_PRIVATE_KEY` | **환경별로 다른 키** | **환경별로 다른 키** |
| `CHAIN_TREASURY_ADDRESS` | **환경별로 다른 주소** | **환경별로 다른 주소** |

**참고 사항 셋**

- `CHAIN_PLAYER_CARD_ADDRESS` 는 **지금은 무동작**입니다. `env.schema.ts` 에 키가 없어
  조용히 무시됩니다. 값을 미리 넣어 두는 것뿐이고, 읽는 코드는
  [S15P21A503-756](https://ssafy.atlassian.net/browse/S15P21A503-756) 이 붙입니다.
- `INDEXER_BATCH_BLOCKS=10` 은 **선택이 아닙니다**
  ([S15P21A503-578](https://ssafy.atlassian.net/browse/S15P21A503-578)). Alchemy 무료 티어의
  `eth_getLogs` 범위 상한이 10 블록입니다. 생략하면 기본 500 으로 매 틱 거절당하는데
  **에러가 겉으로 드러나지 않습니다.**
- `CHAIN_RPC_URL` 은 dev·prod 가 **같은 Alchemy 엔드포인트**입니다. 인덱서가 양쪽에서
  돌기 시작하므로 요청량이 대략 두 배가 됩니다. 한도에 걸리면 알려 주세요.

---

## 4. 요청 ② — DB 전면 초기화

[ADR-0018 §결정 2](../../adr/0018-redeploy-full-reset.md) 가 정한 **"가: 전면 초기화"** 입니다.
체인의 포인트 잔액이 이미 0 이므로 DB 원장도 같이 밀어 같은 출발선에 놓습니다.
**재민팅하지 않습니다** — 도구가 없고, 만들면 인덱서 이중 반영 검증이 따라붙습니다.

**dev·prod 각 DB 모두** 대상입니다. 초기화 방법(테이블 truncate / 새 DB / `migrate reset`)은
인프라 판단에 맡깁니다 — 결과만 맞으면 됩니다.

> 🔴 이 초기화로 **다른 파트원의 시연 데이터가 사라집니다.** 팀 공지가 선행되어야 합니다.

### 초기화 후 — 인덱서 커서 시드

DB 를 완전히 비우셨다면 `indexer_cursors` 행도 없어지므로 `INDEXER_START_BLOCK` 만으로
정상 동작합니다. 그래도 **아래 SQL 을 넣기를 권합니다** — `INDEXER_START_BLOCK` 은 세 주소가
공유하는 값 하나인 데 반해, 이 SQL 은 **주소마다 자기 배포 블록**을 정확히 박습니다.

**함정 셋이 있습니다.**

1. 주소는 **소문자**로 넣습니다. 커서 키가 `chainId:주소소문자` 입니다
   (`be/src/indexer/indexer.service.ts:89`)
2. 큰따옴표로 감싼 컬럼명(`"lastProcessedBlock"` · `"updatedAt"`)의 **따옴표를 보존**해야
   합니다. Prisma 가 만든 컬럼명이 camelCase 라, 따옴표가 없으면 Postgres 가 소문자로
   접어 `column ... does not exist` 가 납니다
3. 키 컬럼 이름은 `key` 가 아니라 **`id`** 이고, `"updatedAt"` 은 **기본값이 없어
   NOT NULL 입니다** — 빼면 실패합니다
   (`be/prisma/migrations/20260826080647_init_ledger/migration.sql:18-23`)

> 🔴 **`psql -c` 가 아니라 `psql -f` 를 쓰세요.** 셸이 큰따옴표를 먹습니다.

**dev DB** — `indexer-cursors-dev.sql`

```sql
-- S15P21A503-704 · dev · chainId 80002
INSERT INTO indexer_cursors ("id", "lastProcessedBlock", "updatedAt")
VALUES
  ('80002:0xa8ca522f4e4d17ada77084f5a007d2e9d01affc9', 47882846, now()),  -- PointToken
  ('80002:0x320a9be1edce06db54c62655ff7d73a8c40265f4', 47882849, now()),  -- PredictionMarket
  ('80002:0xe5270b15217e0d5e6d9e41060644945cd53c8989', 47882855, now())   -- PlayerCard
ON CONFLICT ("id") DO UPDATE
  SET "lastProcessedBlock" = EXCLUDED."lastProcessedBlock",
      "updatedAt"          = now();
```

**prod DB** — `indexer-cursors-prod.sql`

```sql
-- S15P21A503-704 · prod · chainId 80002
INSERT INTO indexer_cursors ("id", "lastProcessedBlock", "updatedAt")
VALUES
  ('80002:0x1f97eeb0710fcac2bfc8bb9b11e4dd2b85bd5a43', 47882879, now()),  -- PointToken
  ('80002:0x5738b08408de16ea491a5810f470b7bdfa87be24', 47882882, now()),  -- PredictionMarket
  ('80002:0x1035aa5e45fc6a85bfaa9acf1a02e1044fabe399', 47882889, now())   -- PlayerCard
ON CONFLICT ("id") DO UPDATE
  SET "lastProcessedBlock" = EXCLUDED."lastProcessedBlock",
      "updatedAt"          = now();
```

값은 **배포 블록 − 1** 입니다. `lastProcessedBlock` 의 뜻이 *"여기까지 처리했다"* 이고
인덱서가 `from = 커서 + 1` 로 읽기 때문에, 배포 블록부터 읽으려면 1 을 빼야 합니다.

> ⚠️ 옛 주소의 커서 행은 남겨 두어도 무해합니다 — 감시 대상에서 빠집니다.

---

## 5. 요청 ③ — 재기동과 확인

**순서를 지켜 주세요.** `.env` 반영 → DB 초기화 → 커서 SQL → **재기동**.
`.env` 가 옛 주소인 채로 뜨면 죽은 컨트랙트를 바라봅니다.

확인할 것 둘입니다.

```sql
-- ① 커서가 올라가는가 (2회 이상, 30초 간격)
SELECT key, "lastProcessedBlock" FROM indexer_cursors ORDER BY key;
```

```bash
# ② 양쪽이 뜨는가
curl -sS https://j15a503.p.ssafy.io/api/v1/health      # prod
curl -sS http://j15a503.p.ssafy.io:8001/api/v1/health  # dev
```

**부팅이 실패하면** `env.schema.ts` 가 이유를 말해 줍니다. 흔한 둘:

- `CHAIN_ADMIN_PRIVATE_KEY` 와 `CHAIN_RELAYER_PRIVATE_KEY` 가 같다
- `CHAIN_MARKET_ADDRESS` 와 `CHAIN_POINT_TOKEN_ADDRESS` 가 같다

🔴 **dev 와 prod 의 키가 서로 다른지는 부팅이 검사하지 못합니다.** `env.schema.ts` 는 한
프로세스 안의 두 키만 비교합니다. 섞이면 논스 충돌로 **간헐적으로** 트랜잭션이 실패하는데,
원인을 찾기 아주 어렵습니다. 반영할 때 주소로 대조해 주세요 (§2 와 보내 드린 파일).

---

## 6. 낡아진 문서 — 갱신 부탁드립니다

이번 변경으로 아래가 사실과 어긋납니다. 인프라 파트 영역이라 저희가 고치지 않았습니다.

| 위치 | 무엇이 틀리게 되는가 |
|---|---|
| `infra/CI-CD.md` §11-2 | *"dev = `mock`"* 운영 규칙 표 (2026-09-16 결정) — **dev 가 `rpc` 가 됩니다** |
| `infra/CI-CD.md` §11-1 | *"dev·prod 가 같은 키를 공유한다"* 전제와 그로 인한 논스 충돌 위험 — **사라졌습니다** |
| `infra/CI-CD.md` §11-6 | *"dev 를 `rpc` 로 올리면 prod 관리자 작업을 멈춰야 한다"* — 같은 이유로 무효 |
| `infra/PROD-SETUP.md` §2 표 | 개인키 두 개가 *"dev 와 같다 🔴 **예외**"* — **이번 티켓이 그 예외를 없앴습니다** |
| `infra/CI-CD.md:603` · `infra/PROD-SETUP.md:149·160·247` | `contracts/deployments/80002.json` 링크 — **`80002.dev.json` · `80002.prod.json` 으로 나뉘었습니다** |

---

## 7. 저희가 이어서 할 일

인프라 작업이 끝나면 알려 주세요. 아래는 블록체인 파트가 합니다.

- 각 환경 릴레이어로 **카드 테스트 발행 1건** + `tokenURI` 확인 (완료 기준 6)
- 배포 산출물 커밋 · ABI 드리프트 테스트 복구 (완료 기준 7)
- [S15P21A503-756](https://ssafy.atlassian.net/browse/S15P21A503-756) — `PlayerCard` 를 인덱서 감시 주소에 추가
- [S15P21A503-565](https://ssafy.atlassian.net/browse/S15P21A503-565) — 탐색기 소스 검증(verify)
