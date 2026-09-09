# [S15P21A503-372] Amoy 전환 데이터 처리 방침 — 결과 (방침 정본)

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-372](https://ssafy.atlassian.net/browse/S15P21A503-372) — `[INFRA] Amoy 전환 데이터 처리 방침 수립` |
| **계획서** | [`docs/plan/infra/S15P21A503-372-amoy-migration-data-policy.md`](../../plan/infra/S15P21A503-372-amoy-migration-data-policy.md) |
| **브랜치** | `docs/S15P21A503-372-amoy-migration-data-policy` |
| **담당** | 이예준 · SP 3 · 레이블 `INFRA` |
| **결과** | 전환 방식으로 **체인별 DB 분리**를 확정했다. 절차 1~3단계를 실제 DB 에서 완주해 검증했다. 코드는 한 줄도 바꾸지 않았다. |

> **이 문서가 방침 정본이다.** [368](https://ssafy.atlassian.net/browse/S15P21A503-368)·[363](https://ssafy.atlassian.net/browse/S15P21A503-363)·[371](https://ssafy.atlassian.net/browse/S15P21A503-371) 이 이 문서를 따른다. 실제 데이터 변경은 368 의 실행 범위다.

---

## §0 용어와 핵심 불변식

| 용어 | 뜻 |
|---|---|
| **로컬 체인** | hardhat, `chainId 31337`. 일상 개발 환경 ([ADR-0003](../../adr/0003-public-testnet.md) §30) |
| **Amoy** | Polygon 테스트넷, `chainId 80002`. **용도는 통합 검증과 시연으로 한정** |
| **Soft** | 결제 검증은 끝났으나 체인 최종 확정 전. 베팅 **예약**에만 쓴다 |
| **Hard** | 체인 최종 확정을 확인함. 체인 `balanceOf` 의 DB 투영. **온체인 전송·인출**에 쓴다 |
| **I7** | `hardBalance = balanceOf(wallet)` — 정지 상태에서 성립해야 하는 불변식 |

**이 문서 전체가 I7 을 지키기 위한 절차다.**

---

## §1 왜 자동 이전이 아닌가

체인을 31337 → 80002 로 바꾸는 것은 **설정 변경이지 데이터 이전이 아니다.**

새 체인에서 그 사용자의 `PointToken.balanceOf` 는 **0** 이다. 그런데 DB 의 `hardBalance` 는 로컬에서 쌓인 값을 그대로 들고 있다. 그 순간 I7 이 깨진다. **에러는 나지 않는다.**

증상은 나중에 엉뚱한 곳에서 나타난다.

| 사용자가 하는 일 | 무슨 일이 생기나 |
|---|---|
| 인출 신청 | DB 는 잔액이 있다고 하는데 컨트랙트의 `burnFrom` 이 revert |
| 베팅 | 릴레이어가 대납을 시도하지만 Amoy 에 그 `eventId` 가 없어 revert |
| 잔액 확인 | 화면에는 포인트가 보인다 — **가장 위험한 상태다** |

그래서 방침의 제1원칙은 이것이다.

> **체인 변경은 잔액을 옮기지 않는다. 새 체인의 잔액은 0 에서 시작한다.**

기존 `hardBalance` 만큼 Amoy 에서 관리자 민팅으로 재현하는 방식(이관)은 **채택하지 않는다.** `softBalance`(미확정분)는 애초에 이관 대상이 아니고, 진행 중 예약(`softReserved`·`hardReserved`)을 어떻게 옮길지에 정의가 없다. 잘못 옮기면 **없던 포인트를 만든다.**

---

## §2 체인 종속 데이터 지도

`be/prisma/schema.prisma` 전수 확인 결과다.

| 테이블 | `chainId` | 전환 시 성질 |
|---|---|---|
| `chain_events` | NOT NULL + `@@unique([chainId, txHash, logIndex])` | **격리됨.** 새 체인 행이 따로 쌓이고 구 행과 충돌하지 않는다 |
| `indexer_cursors` | 컬럼 없음 — **`id` 에 내장** | **격리됨** (§2-1) |
| `betting_events` | NOT NULL + 같은 unique | 구 이벤트는 Amoy 에 **없다**. 정산·취소 불가 |
| `betting_options` | 이벤트 종속 | 위와 함께 고립 |
| `bets` | nullable | `QUEUED` 는 로컬 체인 서명이다. Amoy 컨트랙트가 거부 |
| `point_transactions` | nullable | `PAID`·`REQUESTED` 는 새 체인에서 확정 판정을 받을 수 없다 |
| `tx_batches` | NOT NULL | 구 배치는 새 체인에서 무의미 |
| `event_finalization_requests` | NOT NULL | 같음 |
| `pending_event_metadata` | nullable | 같음 |
| **`users` 잔액 4칸** | **없다** | 🔴 **한 DB 는 한 체인만 표현할 수 있다** (§2-2) |
| `users.walletAddress` | 없다 (체인 무관 UNIQUE) | 주소는 체인 무관이라 그 자체는 문제없다 |
| `raffle_*` · `mileage_grants` | 없다 (순수 오프체인) | 체인 무관. `users` 와 FK 로 연결 |
| `ai_contents` | 없다 | `betting_events` 와 FK. 구 이벤트 종속분은 고립 |

### §2-1 커서는 이미 격리돼 있다 — 삭제하지 않는다

```ts
// be/src/indexer/indexer.service.ts:74-76
private cursorKey(address: string): string {
  return `${this.chainId}:${address.toLowerCase()}`;
}
```

구 행은 `31337:0x…`, 새 행은 `80002:0x…` 다. `planAddresses` 가 `where: { id: { in: keys } }` 로만 조회하므로 **구 행은 조회 대상에서 아예 빠진다.**

> **방침: 구 커서를 삭제하지 않는다.** 남겨 두면 로컬로 되돌릴 때 그 지점부터 이어진다 — 되돌리기에 유리하다.

### §2-2 잔액 4칸에 `chainId` 가 없다 — 이것이 방식을 결정한다

`users.softBalance`·`hardBalance`·`softReserved`·`hardReserved` 는 체인을 구분하지 않는다.

게다가 **스스로 교정되지 않는다.** `be/src/balance/ledger.ts` 의 함수 10개는 전부 **DB 이벤트로만** 네 칸을 움직인다. `balanceOf` 를 읽어 맞추는 대사 루틴이 **존재하지 않는다**(전수 검색 확인). 그래서 한 번 어긋난 `hardBalance` 는 영구히 남는다.

**결론: 한 DB = 한 체인.** 같은 DB 를 두 체인이 나눠 쓸 방법이 없다.

---

## §3 Amoy 전환 6대 방침

### §3-1 신규 접수 중단 (완료기준 1)

전환 작업 시작 시점에 **백엔드 프로세스를 정지한다.** HTTP 인그레스와 스케줄러(인덱서·릴레이어·충전 복구·인출 복구·민팅 확정 판정)가 한 프로세스에 있으므로, 프로세스 정지가 곧 신규 유입 차단이다.

> 부분 중단(예: 컨트롤러만 막고 스케줄러는 유지)은 하지 않는다. 스케줄러가 살아 있으면 로컬 체인으로 트랜잭션이 계속 나간다.

### §3-2 진행 중·결과 불명 격리 (완료기준 2)

**정지 전에 진행 중인 건을 로컬 체인에서 끝낸다(drain).** 아래가 진행 중의 정의다 — `packages/shared/src/statuses.ts` 가 정본이다.

| 축 | 진행 중 | 결과 불명 |
|---|---|---|
| 충전 | `REQUESTED` · `PAID` | **`PAID` + `txHash` NULL** — 민팅이 나갔는지 알 수 없다 |
| 인출 | `REQUESTED` · `BURNED` | **`REQUESTED` + `txHash` NULL** — 소각이 나갔는지 알 수 없다 |
| 베팅 | `QUEUED` | — |
| 배치 | `BUILDING` · `SUBMITTED` · `MINED` | **`SUBMITTED` · `MINED`** — 확정 전 |
| 베팅 이벤트 | `OPEN` · `CLOSED` | — |

**방식 A 를 쓰면 격리가 물리적으로 보장된다.** 로컬 DB(`app`)를 그대로 두고 새 DB(`app_amoy`)로 옮겨가므로, 결과 불명 건이 Amoy 쪽으로 흘러들 경로 자체가 없다.

> **미결 건을 손으로 정리하지 않는다.** 결과 불명(`txHash` NULL)을 임의로 `FAILED` 로 바꾸면, 실제로는 체인에 나갔던 민팅이 나중에 확정되어 **이중 지급**이 된다. 로컬 DB 에 그대로 봉인하고, 판정은 로컬로 되돌아왔을 때 기존 복구 루틴에 맡긴다.

### §3-3 체인 · 배포 주소 · 커서 분리 (완료기준 3)

**주소는 손으로 적지 않는다.** [`contracts/deployments/80002.json`](../../../contracts/deployments/80002.json) 이 정본이다.

| 항목 | 값 | 배포 블록 |
|---|---|---|
| `PointToken` | `0x06413d17171006eE42cA2948a62983c111f4bc5B` | 47,108,374 |
| `PredictionMarket` | `0x86B21106779D0A24317bb338A0e8fbfd0e3c8438` | 47,108,377 |

#### 🔴 커서 시드는 선택이 아니라 필수다

인덱서에 **시작 블록 설정이 없다.**

```ts
// be/src/indexer/indexer.service.ts:156-161
const cursor = byKey.get(cursorKey) ?? 0n;   // ← 커서가 없으면 0
return { watched, cursorKey, from: cursor + 1n, … };
```

전환 직후 Amoy 커서는 없으므로 **블록 1부터** 훑는다.

| 항목 | 값 |
|---|---|
| 배포 블록 | 47,108,374 |
| `INDEXER_BATCH_BLOCKS` 기본값 | 500 |
| `INDEXER_POLL_MS` 기본값 | 3,000 ms |
| 필요한 틱 | **94,217** |
| 소요 시간 | **약 78.5 시간 ≈ 3.3 일** |
| `eth_getLogs` 호출 | **188,434 회** |

공개 RPC 가 그 전에 차단한다. 그러면 **인덱서가 아무 이벤트도 잡지 못하고 에러도 안 난다.**

`be/.env.example` 은 *"같은 파일의 `deploymentBlock` 이 인덱서 스캔 시작 블록이다"* 라고 안내하지만, **`deploymentBlock` 을 읽는 백엔드 코드는 한 줄도 없다**(전수 검색 확인). 파일이 약속하는 경로가 코드에 없다.

**해결은 두 갈래이고, 둘 중 하나만 하면 된다.**

> **① 권장 — `INDEXER_START_BLOCK` (S15P21A503-368 이 추가)**
>
> ```env
> INDEXER_START_BLOCK=47108374
> ```
>
> 커서 행이 없을 때만 쓰이고, 한 번 커서가 생기면 무시된다. 기본값 1 은 이 설정이
> 없던 시절과 정확히 같아 로컬·CI 에 영향이 없다.
> ⚠️ **로컬로 되돌릴 때 함께 원복해야 한다** — §3-6 의 3번.
>
> **② 대안 — 수동 SQL 시드.** DB 를 직접 만지는 경우(마이그레이션 재실행 등)에 쓴다.

```sql
-- contracts/deployments/80002.json 기준. lastProcessedBlock = deploymentBlock − 1
-- (인덱서가 from = cursor + 1 부터 읽으므로 배포 블록이 첫 조회 대상이 된다)
INSERT INTO indexer_cursors (id, "lastProcessedBlock", "updatedAt")
VALUES
  ('80002:0x06413d17171006ee42ca2948a62983c111f4bc5b', 47108373, NOW()),
  ('80002:0x86b21106779d0a24317bb338a0e8fbfd0e3c8438', 47108376, NOW())
ON CONFLICT (id) DO NOTHING;
```

**두 가지를 틀리기 쉽다.**

1. **주소는 반드시 소문자다.** `cursorKey` 가 `address.toLowerCase()` 를 쓴다. 대문자가 섞이면 키가 안 맞아 커서가 없는 것과 같아진다 — 그리고 그 실패는 조용하다.
2. **`"lastProcessedBlock"` 의 큰따옴표를 지우면 안 된다.** Prisma 가 camelCase 컬럼을 만들었으므로 PostgreSQL 에서 인용부호가 없으면 `lastprocessedblock` 으로 접히고 *column does not exist* 가 난다. **`psql -c "…"` 로 셸에서 직접 넘기면 셸이 큰따옴표를 벗긴다** — `psql -f 파일` 이나 stdin 으로 넘긴다 (§5-3 에서 실측).

### §3-4 데이터 보존 (완료기준 4)

**전환 방식: 체인별 DB 분리.** 로컬 DB 를 1바이트도 수정하지 않는다.

```
DATABASE_URL=postgresql://dev:dev@localhost:5442/app        ← 로컬(31337)
DATABASE_URL=postgresql://dev:dev@localhost:5442/app_amoy   ← Amoy(80002)
```

같은 Postgres 컨테이너 안의 별개 데이터베이스다. **컨테이너를 추가하지 않는다** — CI 가 이미 같은 방식으로 `prisma_shadow` 를 만든다(`infra/jenkins/Jenkinsfile.be.ci:119`).

> 보존이 **절차가 아니라 구조로** 보장된다. "지우지 않도록 주의한다" 가 아니라, 지울 대상이 절차에 아예 없다.

### §3-5 전환 후 대사 (완료기준 5)

새 DB 는 비어 있으므로 대사가 자명하다. **그래도 다음 세 가지는 눈으로 확인한다.**

| # | 확인 | 기대값 |
|---|---|---|
| 1 | 모든 사용자의 `hardBalance` | 0 — 그리고 온체인 `PointToken.balanceOf` 도 0. **I7 성립** |
| 2 | `PointToken.market()` · `PointToken.minter()` · `PredictionMarket.token()` · `.admin()` · `.relayer()` | 366 배포 산출물과 일치 (366 결과 문서에 값이 있다) |
| 3 | 인덱서 첫 틱 | 커서가 배포 블록 부근에서 전진한다. 블록 1 부근이면 **§3-3 시드가 안 먹은 것이다** |

3번이 실질적인 대사 항목이다. 1·2 는 빈 DB 와 배포 직후 상태라 거의 자동으로 맞는다.

### §3-6 되돌리기 기준 (완료기준 6)

**되돌리는 것은 컨트랙트가 아니라 "백엔드가 어느 체인을 보는지" 다.** `PointToken.setMarket` 은 1회만 호출 가능하고 366 에서 이미 썼으므로 Amoy 컨트랙트 쌍은 고정이다. 되돌린다고 컨트랙트가 바뀌지 않는다.

**트리거 — 하나라도 해당하면 되돌린다.**

| # | 조건 |
|---|---|
| 1 | Amoy 공개 RPC 가 지속적으로 실패하거나 차단됨 |
| 2 | 관리자·릴레이어 계정의 POL 가스 고갈 (faucet 재수령까지 대기해야 함) |
| 3 | 로컬 기능 검증을 다시 수행해야 함 (363 등) |
| 4 | 인덱서가 배포 블록 부근으로 전진하지 않음 (§3-5 의 3번 실패) |

**절차 — 네 줄이다.**

1. 백엔드 프로세스 정지
2. `be/.env` 에서 `DATABASE_URL` 을 `.../app` 으로, `CHAIN_ID=31337`, `CHAIN_ADAPTER`·`CHAIN_CONFIRMATIONS=0` 을 로컬 값으로 원복
3. 🔴 **`INDEXER_START_BLOCK` 을 지우거나 1 로 원복** — 368 이 추가한 값이다. 남겨 두면
   커서 시작점이 로컬 체인 머리보다 앞서서 **아무것도 인덱싱하지 않는다.**
   (368 이 이 경우 경고 로그를 남기도록 했으므로 침묵하지는 않는다)
4. 재기동

로컬 DB 와 로컬 커서(`31337:…`)가 전환 시점 그대로 남아 있으므로 **중단된 지점에서 이어진다.**

> 🔴 **되돌리기는 선택이 아니다.** `be/.env` 가 Amoy 를 가리키는 동안에는 **로컬 통합·e2e 테스트가 깨진다.**
> 통합 스펙의 `ConfigModule.forRoot()` 이 `envFilePath`·`ignoreEnvFile` 없이 선언돼 있어
> `@nestjs/config` 가 `be/.env` 를 읽고, 스펙이 기대하는 `CHAIN_ID=31337`·`INDEXER_START_BLOCK=1`
> 대신 Amoy 값이 주입된다. 증상은 "테스트가 깨졌다" 로만 보여 코드 회귀로 오진하기 쉽다
> (S15P21A503-368 에서 실제로 겪었다). CI 는 영향이 없다 — `.env` 가 커밋되지 않고 Jenkins 가
> 환경변수를 직접 주입한다. 근본 원인은 [S15P21A503-424](https://ssafy.atlassian.net/browse/S15P21A503-424) 로 분리했다.

---

## §4 Amoy DB 초기화 가이드

### §4-1 🔴 `pnpm seed` 를 절대 돌리지 않는다

`be/prisma/seed.ts` 를 확인했다.

| # | 사실 | 확인 위치 |
|---|---|---|
| 1 | `LOCAL_CHAIN_ID = 31337` 하드코딩 | `seed.ts:49`, 사용처 `:296`, `:309` |
| 2 | hardhat 니모닉에서 파생한 주소를 등록 | `:68-75`, `:227`, `:260` |
| 3 | **`hardBalance` 를 임의 값으로 직접 꽂는다** — 50,000 / 12,000 / 7,500 / 23,000 | `:241-245`, `:261` |
| 4 | 가짜 트랜잭션 해시(`0x5eed…`)로 가짜 `betting_events` 생성 | `:78-82`, `:273` |

**Amoy DB 에 돌리면 벌어지는 일 (심각도 순)**

| 결과 | 왜 |
|---|---|
| 🔴 **I7 이 즉시 깨진다** | 온체인 `balanceOf` = 0 인데 DB `hardBalance` = 50,000. 인출 시 `burnFrom` revert |
| 🔴 **릴레이어 대납이 revert 한다** | DB 의 `betting_events` 가 Amoy `PredictionMarket` 에 없다 |
| ⚠️ 지갑이 실물과 다르다 | hardhat 니모닉 주소는 메타마스크로 서명할 수 없다 |

> **방침: Amoy DB 초기화는 `pnpm prisma migrate deploy` 까지만 한다.** 그 뒤에 §3-3 커서 시드 SQL 을 넣고 끝낸다.

### §4-2 관리자·시연 계정을 만드는 방법

**정정**: DB 의 `role: 'ADMIN'` 과 체인 관리자 키는 **서로 무관하다.**

- DB `role` 은 [`admin.guard.ts:33`](../../../be/src/common/auth/admin.guard.ts) 이 HTTP 권한을 판정할 때만 쓴다
- 체인 쓰기(`createEvent`·`settle`·`cancel`·민팅)는 `AdminTxPort` 가 `CHAIN_ADMIN_PRIVATE_KEY` 로 보낸다

따라서 **ADMIN 유저의 `walletAddress` 가 배포 관리자 주소(`0xcA27…1606`)와 같아야 할 필요는 없다.**

**절차 — 원시 SQL 로 유저를 만들지 않는다.** `users` 의 필수 필드는 `loginId`·`passwordHash`·`nickname`·`walletAddress` 넷이고, `passwordHash` 를 손으로 만들려면 해시 알고리즘을 맞춰야 한다. 대신:

1. `POST /auth/wallet-nonce` 로 챌린지를 받고 실제 지갑으로 서명한다
2. `POST /auth/sign-up` 으로 가입한다 — **가입이 곧 지갑 바인딩**이다 (`walletAddress` 는 `.toLowerCase()` 로 저장된다, `auth.service.ts:161`)
3. 관리자로 쓸 계정만 `UPDATE users SET role = 'ADMIN' WHERE "loginId" = …` (컬럼이 camelCase 라 큰따옴표가 필요하다) 로 승격한다
4. 잔액은 **0 에서 시작해 충전 시연으로 만든다.** 직접 꽂지 않는다

> `/auth/wallet-login` 같은 엔드포인트는 **없다.** 실제 라우트는 `wallet-nonce` · `sign-up` · `log-in` · `log-out` · `session` · `availability` 다 (`be/src/modules/auth/auth.controller.ts`).

---

## §5 검증 결과 — 절차를 실제로 완주했다

문서만 만드는 티켓이지만, 방침이 실행 가능한지 실물 DB 에서 확인했다.

### §5-1 방식 A 가 가능한가

```
컨테이너: infra-db-1
전환 전 DB: app, postgres, prisma_shadow
CREATE DATABASE app_amoy;   → CREATE DATABASE
확인                        → app_amoy
DROP DATABASE app_amoy;     → DROP DATABASE
확인                        → (없음)
기존 app DB (읽기만)        → users 0건, 무손상
```

### §5-2 스키마 배포 (절차 2단계)

```
DATABASE_URL=…/app_amoy pnpm prisma migrate deploy
→ All migrations have been successfully applied.   (exit 0)
```

### §5-3 커서 시드 SQL (절차 3단계)

```
INSERT 0 2
                        id                        | lastProcessedBlock
--------------------------------------------------+--------------------
 80002:0x06413d17171006ee42ca2948a62983c111f4bc5b |           47108373
 80002:0x86b21106779d0a24317bb338a0e8fbfd0e3c8438 |           47108376
(2 rows)

재실행(멱등성 확인) → INSERT 0 0   ← ON CONFLICT DO NOTHING 이 동작한다
```

이 과정에서 §3-3 의 함정 2번을 **실제로 밟았다.** `psql -c "…"` 로 넘겼을 때 셸이 큰따옴표를 벗겨 `column "lastprocessedblock" does not exist` 가 났고, stdin 으로 바꾸자 통과했다. 그래서 방침에 명시했다.

정리: `DROP DATABASE app_amoy` 로 되돌렸고 기존 `app` DB 는 읽기만 했다.

### §5-4 정적 검사

**문서만 바뀌었으므로 `pnpm lint` · `pnpm typecheck` 는 실행 대상이 아니다.** `git diff` 로 `be/` · `contracts/` · `fe/` 에 변경이 없음을 확인했다.

---

## §6 아직 안 끝난 것 · 남은 위험

| # | 항목 | 어디서 |
|---|---|---|
| 1 | **실제 전환 실행** | [368](https://ssafy.atlassian.net/browse/S15P21A503-368). 이 문서는 방침까지다 (티켓이 명시) |
| 2 | **인덱서 시작 블록을 코드로 해결하는 것** | 지금은 수동 SQL 이다. `CHAIN_START_BLOCK` 또는 `deploymentBlock` 폴백을 넣지 않으면 **DB 를 다시 만들 때마다 사람이 기억해야 한다.** 368 또는 별도 티켓 |
| 3 | Amoy 용 `CLOSE_MARGIN_SECONDS` · `RELAYER_EXPIRY_MARGIN_SECONDS` | [370](https://ssafy.atlassian.net/browse/S15P21A503-370) 이 실측해 정한다. 420 이 자리를 비워 뒀다 |
| 4 | `balanceOf` 대사 루틴이 없다 | 이 방침은 **수동 대사**(§3-5)로 덮는다. 자동화는 별도 판단 |
| 5 | 잔액 4칸에 `chainId` 가 없다 | 스키마 변경 + `ledger.ts` 전면 수정. 이 방침은 "한 DB = 한 체인" 으로 우회한다 |
| 6 | 시연 데이터를 새로 만들어야 한다 | 방식 A 의 비용. `pnpm seed` 를 쓸 수 없으므로(§4-1) 충전 시연으로 잔액을 만든다 |

### §6-1 계획서에서 정정한 것

계획서 §3-5 가 *"관리자 지갑 주소가 hardhat 0번으로 등록되어 실제 배포 관리자와 일치하지 않아 관리자 기능이 마비된다"* 고 적었는데, **틀렸다.** DB `role` 은 HTTP 권한 판정에만 쓰이고 체인 쓰기는 env 의 관리자 키로 나간다 — 둘은 무관하다(§4-2). `pnpm seed` 를 배제하는 이유는 이것이 아니라 **`hardBalance` 를 임의로 꽂는 것**(§4-1 의 3번)이다.

계획서 §5 의 5단계가 언급한 `/auth/wallet-login` 도 **존재하지 않는 엔드포인트**여서 실제 라우트로 바로잡았다(§4-2).

### §6-2 지금 시점의 사실 하나

검증 중 확인한 것인데, **현재 로컬 `app` DB 는 전부 비어 있다**(`users`·`point_transactions`·`betting_events`·`bets`·`chain_events`·`indexer_cursors`·`tx_batches` 모두 0건). 즉 **오늘 전환한다면 보존할 데이터가 없다.**

그렇다고 이 방침이 불필요한 것은 아니다. 363(선반영 충전 정합성 통합 검증)·369·371 이 전환 전에 로컬 DB 를 채운다. 그때 이 문서가 필요해진다.