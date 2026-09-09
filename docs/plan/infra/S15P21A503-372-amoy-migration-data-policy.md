# [S15P21A503-372] Amoy 전환 데이터 처리 방침 수립 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-372](https://ssafy.atlassian.net/browse/S15P21A503-372) — `[INFRA] Amoy 전환 데이터 처리 방침 수립` |
| **브랜치** | `docs/S15P21A503-372-amoy-migration-data-policy` (기준 `6cc8b51`) |
| **담당** | 이예준 · SP 3 · 우선순위 Medium · 레이블 `INFRA` |
| **에픽** | [S15P21A503-1](https://ssafy.atlassian.net/browse/S15P21A503-1) `[PLAN] 기획 구체화` |
| **관련** | [366](https://ssafy.atlassian.net/browse/S15P21A503-366) 배포 완료 · [368](https://ssafy.atlassian.net/browse/S15P21A503-368) **이 방침이 나와야 착수 가능** · [367](https://ssafy.atlassian.net/browse/S15P21A503-367) FE 연동 · [370](https://ssafy.atlassian.net/browse/S15P21A503-370) Amoy 파라미터 · [363](https://ssafy.atlassian.net/browse/S15P21A503-363) |

### 완료 기준 (티켓 원문)

여섯 가지를 문서화한다. **실제 데이터 변경은 방침 확정 후 별도 실행 범위로 정한다.**

1. 신규 접수 중단
2. 결과 불명 격리
3. 체인 / 배포 주소 / 커서 분리
4. 데이터 보존
5. 전환 후 대사
6. 되돌리기 기준

---

## 1. 왜 이 작업이 필요한가

366 이 Amoy 에 컨트랙트를 올렸다. 그런데 **주소가 나왔다고 `be/.env` 를 바꾸면 안 된다.**

체인을 31337 → 80002 로 넘기는 순간, DB 에 있는 `hardBalance` 는 **새 체인의 `balanceOf` 와 아무 관계 없는 숫자**가 된다. 새 체인에서 그 사용자의 `balanceOf` 는 0 이다. 불변식 I7(`hardBalance = balanceOf(wallet)`)이 그 자리에서 깨지고, **아무 에러도 나지 않는다.**

증상은 사용자가 인출을 시도할 때 처음 나타난다 — DB 는 잔액이 있다고 하는데 컨트랙트의 `burnFrom` 이 revert 한다.

이 티켓은 그 전환을 **어떤 순서로, 무엇을 남기고, 어떻게 되돌릴지**를 정한다.

---

## 2. 현재 상태 — 스키마 실측

### 2-1. 체인 종속 데이터의 범위

`be/prisma/schema.prisma` 를 전수 확인했다.

| 테이블 | `chainId` | 전환 시 |
|---|---|---|
| `chain_events` | **NOT NULL** + `@@unique([chainId, txHash, logIndex])` | 새 체인 행이 별도로 쌓인다. 구 행과 충돌 없음 |
| `betting_events` | **NOT NULL** + 같은 unique | 구 이벤트는 Amoy 에 **존재하지 않는다**. 정산·취소가 불가능해진다 |
| `betting_options` | **NOT NULL** (이벤트 종속) | 구 이벤트와 함께 Amoy 컨트랙트와 무관한 데이터가 된다 |
| `bets` | nullable (접수 시 NULL, 제출/인덱싱 시 기록) | `QUEUED` 는 로컬 체인 서명이다. Amoy 컨트랙트가 거부한다 |
| `point_transactions` | nullable (신청 시 NULL, 민팅/소각 확인 시 기록) | `PAID`·`REQUESTED` 가 남으면 새 체인에서 확정 판정을 받을 수 없다 |
| `tx_batches` | **NOT NULL** | 구 배치는 새 체인에서 의미가 없다 |
| `event_finalization_requests` | **NOT NULL** | 같음 |
| `pending_event_metadata` | nullable | 같음 |
| `indexer_cursors` | **컬럼 없음** — `id` 에 내장 (`${chainId}:${address}`) | `80002:<주소>` 키로 자동 격리됨 (§3-1) |
| **`users` 잔액 4칸** | **없다** (`soft/hardBalance`, `soft/hardReserved`) | 🔴 **여기가 문제의 핵심** (§3-2) |
| `users.walletAddress` | **없다** (체인 무관 UNIQUE) | 로컬 hardhat 주소가 묶여 있으면 실제 Amoy 메타마스크 지갑으로 서명/인출 불가 |
| `raffle_*` · `mileage_grants` | **없다** (순수 DB 오프체인) | 체인과 무관하나 `users` 와 FK 로 연결됨 |
| `ai_contents` | **없다** (DB 원본) | `betting_events` 와 FK 연결. 구 이벤트 종속분은 새 체인에서 고립 |

### 2-2. 진행 중(in-flight) 의 정의

`packages/shared/src/statuses.ts` 가 정본이다.

| 축 | 진행 중인 값 | 결과 불명인 값 |
|---|---|---|
| 충전 | `REQUESTED` · `PAID` | **`PAID` + `txHash` NULL** — 민팅이 나갔는지 알 수 없다 |
| 인출 | `REQUESTED` · `BURNED` | **`REQUESTED` + `txHash` NULL** — 소각이 나갔는지 알 수 없다 |
| 베팅 | `QUEUED` | — |
| 배치 | `BUILDING` · `SUBMITTED` · `MINED` | **`SUBMITTED` · `MINED`** — 확정 전 |
| 베팅 이벤트 | `OPEN` · `CLOSED` | — |

---

## 3. 🔴 함정과 대응 — 코드 근거

### 3-1. 커서는 이미 격리돼 있다 — 내가 앞서 보고한 위험은 과장이었다

`indexer_cursors` 에 `chainId` 컬럼이 없어서 "구 체인 블록 번호를 들고 있다" 를 위험으로 보고했는데, **코드를 확인하니 키에 체인이 들어 있다.**

```ts
// indexer.service.ts:74-76
private cursorKey(address: string): string {
  return `${this.chainId}:${address.toLowerCase()}`;
}
```

구 행은 `31337:0x...`, 새 행은 `80002:0x...` 다. `planAddresses` 가 `where: { id: { in: keys } }` 로만 조회하므로 **구 행은 조회 대상에서 아예 빠진다.** 값이 남아 있어도 무해하다.

**→ 커서 삭제는 방침에 넣지 않는다.** 남겨 두면 로컬로 되돌릴 때 그대로 이어진다(되돌리기에 오히려 유리하다).

### 3-2. 🔴 잔액 4칸에 `chainId` 가 없다 — 그래서 "체인별 잔액" 이 불가능하다

`users.softBalance` · `hardBalance` · `softReserved` · `hardReserved` 는 체인을 구분하지 않는다. 즉 **한 DB 는 한 체인만 표현할 수 있다.** 컬럼을 추가하는 것은 이 티켓의 범위를 한참 넘는 스키마 변경이다.

게다가 **스스로 교정되지 않는다.** `be/src/balance/ledger.ts` 의 함수 10개(`grantSoft`·`confirmToHard`·`clawbackSoft`·`reserveForBet`·`reserveForWithdraw`·`consumeReservation`·`releaseReservation`·`rebalanceReservations`·`availableForBet`·`availableForWithdraw`)는 전부 **DB 이벤트로만** 네 칸을 움직인다. `balanceOf` 를 읽어 맞추는 대사 루틴이 **존재하지 않는다.**

그래서 stale `hardBalance` 는 영구히 남는다. 이것이 §5 에서 방식을 고르는 결정적 제약이다.

### 3-3. 🔴 인덱서에 시작 블록 설정이 없다 — 전환하면 블록 1부터 훑는다

이게 이번 조사에서 가장 큰 발견이다.

```ts
// indexer.service.ts:156-161
const cursor = byKey.get(cursorKey) ?? 0n;   // ← 커서가 없으면 0
return { watched, cursorKey, from: cursor + 1n, … };
```

Amoy 커서는 전환 직후 **없다.** 그래서 블록 1 부터 시작한다. 배포 블록은 47,108,374 다.

| 항목 | 값 |
|---|---|
| 배포 블록 | 47,108,374 |
| `INDEXER_BATCH_BLOCKS` 기본값 | 500 |
| `INDEXER_POLL_MS` 기본값 | 3,000 ms |
| 필요한 틱 | **94,217** |
| 소요 시간 | **약 78.5 시간 ≈ 3.3 일** |
| `eth_getLogs` 호출 | **188,434 회** (주소 2개) |

공개 RPC(`rpc-amoy.polygon.technology`)가 그 전에 차단한다. **인덱서가 아무 이벤트도 잡지 못하고, 에러도 안 난다** — `.env.example` 이 경고하는 것과 똑같은 종류의 무증상 실패다.

그런데 `be/.env.example` 은 이렇게 안내한다.

```
# 주소는 … contracts/deployments/<chainId>.json 의 contracts.<이름>.address 에서 읽어온다.
# 같은 파일의 deploymentBlock 이 인덱서 스캔 시작 블록이다.
```

**파일이 약속하는 경로가 코드에 없다.** `deploymentBlock` 을 읽는 백엔드 코드는 한 줄도 없다(전수 검색 확인).

**→ 방침에 "커서 시드" 를 필수 단계로 넣는다.** 전환 절차에서 `indexer_cursors` 에 `80002:<주소>` 행을 `lastProcessedBlock = deploymentBlock − 1` 로 미리 넣는다. 코드로 해결하는 것(`CHAIN_START_BLOCK` 환경변수)은 [Q3](#8-열린-질문) 에서 묻는다.

```sql
-- contracts/deployments/80002.json 기준 커서 사전 시딩 (deploymentBlock - 1)
-- ⚠️ 주소는 반드시 소문자(toLowerCase)여야 indexer.service.ts 의 cursorKey 와 일치한다.
INSERT INTO indexer_cursors (id, "lastProcessedBlock", "updatedAt")
VALUES
  ('80002:0x06413d17171006ee42ca2948a62983c111f4bc5b', 47108373, NOW()), -- PointToken (배포 47108374)
  ('80002:0x86b21106779d0a24317bb338a0e8fbfd0e3c8438', 47108376, NOW())  -- PredictionMarket (배포 47108377)
ON CONFLICT (id) DO NOTHING;
```

### 3-4. 되돌리기를 막는 것 — 컨트랙트 쪽은 이미 굳었다

`PointToken.setMarket` 은 **1회만** 호출 가능하고 366 에서 이미 썼다. 즉 배포된 Amoy 컨트랙트 쌍은 서로 고정돼 있다. 되돌리기는 **컨트랙트를 되돌리는 것이 아니라 백엔드가 어느 체인을 보는지를 되돌리는 것**이다. 방침의 되돌리기 기준은 그 전제로 쓴다.

### 3-5. 🔴 `pnpm seed` 는 로컬 전용이다 — Amoy DB 에 실행하면 즉시 I7 위반

`be/prisma/seed.ts` 코드를 전수 검증했다.
1. `LOCAL_CHAIN_ID = 31337` 이 하드코딩되어 있다.
2. 하드햇 기본 20개 테스트 계정(`0xf39f...`, `0x7099...`)을 관리자 및 유저 주소로 등록한다.
3. 임의의 `hardBalance`(user01 50,000, user02 12,000 등)를 직접 DB 에 꽂는다.
4. 가짜 트랜잭션 해시(`0x5eed...`)로 가짜 `betting_events` 4개를 만든다.

**이 스크립트를 Amoy DB(`app_amoy`)에 돌리는 순간:**
- 온체인 `PointToken.balanceOf` 는 0 인데 DB `hardBalance` 는 50,000 이 되어 **불변식 I7 이 깨지고**, 인출 시 revert 한다.
- DB 에 존재하는 베팅 이벤트는 Amoy `PredictionMarket` 에 존재하지 않으므로 **베팅 릴레이어 대납이 revert** 한다.
- 관리자 지갑 주소가 hardhat 0번(`0xf39f...`)으로 등록되어, 실제 배포 관리자(`0xcA27...`)와 일치하지 않아 관리자 기능이 마비된다.

**→ Amoy DB 초기화에는 절대 `pnpm seed` 를 쓰지 않는다.** `pnpm prisma migrate deploy` 로 빈 스키마를 올린 뒤, 인덱서 커서 시드 SQL 과 Amoy 관리자 계정 생성 절차만 밟는다.

---

## 4. 무엇을 할 것인가

**코드는 건드리지 않는다.** 산출물은 문서 하나다.

```
docs/result/infra/S15P21A503-372-amoy-migration-data-policy.md   ← 방침 정본
  §0 용어 및 핵심 불변식 (I7: hardBalance = balanceOf)
  §1 왜 자동 이전이 아닌가 (체인 변경 ≠ 잔액 자동 이전 명시)
  §2 체인 종속 데이터 지도 (스키마 실측 및 격리 분석)
  §3 Amoy 전환 6대 처리 방침
      3-1 신규 접수 중단 방침 (백엔드 프로세스 및 스케줄러 중단)
      3-2 진행 중·결과 불명 격리 방침 (로컬 트랜잭션 drain 및 구 DB 봉인)
      3-3 체인·배포 주소·커서 분리 방침 (80002 주소 바인딩 및 커서 시드 SQL)
      3-4 데이터 보존 방침 (체인별 DB 분리를 통한 로컬 원본 무손실 보존)
      3-5 전환 후 대사 방침 (잔액 0 대사, 온체인 권한 대조, 인덱서 틱 검증)
      3-6 되돌리기 기준 및 절차 (트리거 조건 및 DATABASE_URL 1줄 원복)
  §4 Amoy DB 초기화 및 운영 가이드 (pnpm seed 금지, migrate deploy, 최소 관리자 등록)
  §5 별도 실행 범위로 남기는 것 (368 환경변수 갱신, 370 파라미터 실측)
```

### 4-1. 티켓 6대 완료 기준별 방침 요약

방침 문서가 정본으로 규정할 핵심 내용은 다음과 같다:

1. **신규 접수 중단**: 전환 작업 시작 시 백엔드 프로세스(`pnpm dev`)와 스케줄러(릴레이어, 인덱서, 복구 워커)를 즉시 정지하여 신규 HTTP API 인그레스 및 트랜잭션 유입을 원천 차단한다.
2. **진행 중·결과 불명 격리**: 로컬 노드에서 이미 전송된 트랜잭션(`tx_batches.SUBMITTED`, 충전 `PAID`, 인출 `REQUESTED`)이 채굴 완료되거나 만료될 때까지 drain 대기한다. 미결 건은 로컬 DB(`app`)에 그대로 봉인하여 Amoy DB로 유입되지 않도록 물리적으로 격리한다.
3. **체인 / 배포 주소 / 커서 분리**: Amoy 배포 산출물(`contracts/deployments/80002.json`)의 주소와 배포 블록을 사용한다. 인덱서가 블록 1부터 스캔하는 참사(§3-3)를 막기 위해 `indexer_cursors` 에 `80002:<주소>` 커서를 배포 블록 − 1 로 사전 시딩한다.
4. **데이터 보존**: 체인별 DB 분리(방식 A)를 적용하여 기존 로컬 `app` DB는 1바이트도 수정하지 않고 온전히 보존한다. 필요 시 로컬 검증 및 기능 테스트로 즉시 복귀할 수 있다.
5. **전환 후 대사**: 새 DB(`app_amoy`)는 모든 사용자의 `hardBalance` 가 0 이고 Amoy 컨트랙트의 `PointToken.balanceOf` 도 0 이므로 불변식 I7(`hardBalance = balanceOf`)이 즉시 성립함을 온체인 조회를 통해 검증한다. 또한 `PointToken.market()` 과 `PredictionMarket.token()` 이 366 배포 주소와 상호 일치하는지 대사한다.
6. **되돌리기 기준**:
   - 트리거: Amoy 공개 RPC 의 지속적인 장애/차단, 릴레이어/관리자 POL 가스 고갈, 로컬 기능 통합 테스트 재수행 필요 시.
   - 절차: 백엔드 정지 후 `be/.env` 의 `DATABASE_URL` 을 다시 `.../app` 으로, `CHAIN_ID=31337` 로 1줄 원복하고 재기동.

354 가 정책 정본을 `docs/result/backend/` 에 둔 선례를 따른다([Q2](#8-열린-질문) 에서 ADR 여부를 묻는다).

---

## 5. 방식 후보 — 이것이 이 티켓의 핵심 결정

§3-2 때문에 **"한 DB = 한 체인"** 이 강제된다. 그 위에서 세 가지가 가능하다.

### A. 체인별 DB 분리 (권고)

Amoy 용 빈 DB 를 쓰고 로컬 DB 는 손대지 않는다. `DATABASE_URL` 만 바꾼다.

```
DATABASE_URL=postgresql://dev:dev@localhost:5442/app        ← 로컬(31337)
DATABASE_URL=postgresql://dev:dev@localhost:5442/app_amoy   ← Amoy(80002)
```

| | |
|---|---|
| 데이터 보존 | **자동이다.** 로컬 DB 를 아예 건드리지 않는다 |
| 되돌리기 | `DATABASE_URL` 한 줄. 로컬 상태가 전환 시점 그대로 남아 있다 |
| 전환 후 대사 | 빈 DB 라 자명하다 — 모든 잔액이 0 이고 `balanceOf` 도 0 이니 I7 이 성립한다 |
| 비용 | `CREATE DATABASE app_amoy;` 한 문장. **컨테이너 추가 불필요** — CI 가 이미 같은 방식으로 `prisma_shadow` 를 만든다(`Jenkinsfile.be.ci:119`) |
| 단점 | 시연용 계정·이벤트를 새로 만들어야 한다 |

#### 방식 A 의 구체적 실행 단계 (368 에서 실행할 절차)
1. **DB 생성**: `CREATE DATABASE app_amoy;` (로컬 postgresql 컨테이너 내)
2. **스키마 배포**: `DATABASE_URL="postgresql://dev:dev@localhost:5442/app_amoy" pnpm prisma migrate deploy`
3. **커서 사전 시딩**: §3-3 의 SQL 문으로 `80002` 커서 2개 삽입 (PointToken 47108373, PredictionMarket 47108376)
4. **관리자 계정 등록**: Amoy 배포 관리자(`0xcA275A44DA0E129632Aa0C8916575503C4661606`)의 User 행 생성 (`role: ADMIN`, `hardBalance: 0`)
5. **일반 유저 및 시연**: `pnpm seed` 를 절대 돌리지 않고, 메타마스크 지갑 서명 로그인(`/auth/wallet-login`)으로 실제 지갑 주소를 바인딩하여 0 잔액에서 충전부터 시연.

### B. 같은 DB 에서 전면 초기화

잔액 4칸을 0 으로, 체인 종속 행을 삭제(또는 보관 테이블로 이동)한다.

| | |
|---|---|
| 단점 | **되돌릴 수 없다.** 삭제한 로컬 검증 데이터가 사라진다. 백업이 필수가 되고, 그 백업 복원이 곧 되돌리기 절차가 된다 |
| 단점 | 어떤 행을 남기고 지울지 판단이 테이블마다 갈린다 — 실수 여지가 A 보다 훨씬 크다 |

### C. 잔액 이관 (관리자 민팅으로 재현)

기존 `hardBalance` 만큼 Amoy 에서 관리자 민팅을 해 맞춘다.

| | |
|---|---|
| 판정 | **티켓이 배제한 방향이다** — *"체인 변경이 잔액 자동 이전을 의미하지 않음을 명시한다"* |
| 게다가 | `softBalance`(미확정분)는 이관 대상 자체가 아니고, 진행 중 예약(`*Reserved`)을 어떻게 옮길지 정의가 없다. 실수하면 **없던 포인트를 만든다** |

**권고: A.** 되돌리기가 한 줄이고 데이터 보존이 공짜다. 용도가 통합 검증·시연([ADR-0003](../../adr/0003-public-testnet.md) §30)이라 로컬 데이터를 유지할 이유가 크다.

---

## 6. 검증

방침 문서라 실행할 명령이 적다. **문서만 바뀌는 티켓이므로 `pnpm lint` · `pnpm typecheck` 는 실행 대상이 아니다** — 이 사실을 결과 문서에 적는다.

| # | 확인할 것 | 방법 |
|---|---|---|
| 1 | 완료 기준 6개가 문서에 각각 절을 갖는가 | 문서 목차 대조 |
| 2 | 체인 종속 테이블 목록이 실제 스키마와 일치하는가 | `grep chainId schema.prisma` 및 전체 테이블 실측 대조 |
| 3 | 커서 시드 수치와 SQL 문법이 맞는가 | `deployments/80002.json` 의 `deploymentBlock` 과 대조 |
| 4 | 방식 A 가 실제로 가능한가 | `CREATE DATABASE app_amoy;` 로 생성 가능 여부 확인 (읽기 전용 확인이 아니라 실제 생성 → 즉시 DROP) |
| 5 | 되돌리기가 한 줄인가 | `DATABASE_URL` 만 바꿔 로컬 DB 로 돌아오는지 확인 |
| 6 | `pnpm seed` 배제 방침이 명시되었는가 | 문서 내 로컬 seed 배제 및 위험성 서술 확인 |

⚠️ 4·5 는 로컬 DB 를 건드린다. **기존 `app` DB 는 읽기만 하고, 새로 만든 `app_amoy` 만 지운다.**

---

## 7. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| **실제 데이터 변경·초기화 실행** | 티켓이 *"실제 데이터 변경은 방침 확정 후 별도 실행 범위"* 로 못박았다 |
| `be/.env` 를 Amoy 로 바꾸기 | 368 의 일이고, 이 방침이 확정된 뒤다 |
| 잔액 4칸에 `chainId` 컬럼 추가 | 스키마 변경 + 마이그레이션 + `ledger.ts` 전면 수정. 범위를 한참 넘는다 |
| `CHAIN_START_BLOCK` 구현 | 코드 변경이다. [Q3](#8-열린-질문) |
| `balanceOf` 대사 루틴 구현 | 같은 이유. 방침에는 **수동 대사 절차**로만 적는다 |
| 컨트랙트 재배포 | `setMarket` 이 이미 굳었고 되돌릴 이유가 없다 |
| 370 의 Amoy 운영값 결정 | 별 티켓 |

---

## 8. 열린 질문

### Q1. 전환 방식 — A / B / C 중 무엇인가

§5 참고. **권고 A**(체인별 DB 분리). 되돌리기 한 줄 · 데이터 보존 공짜 · 대사 자명.

### Q2. 방침 문서를 어디에 두나

| 안 | 내용 | 평가 |
|---|---|---|
| **A (권고)** | `docs/result/infra/` 결과 문서를 정본으로 | 354 선례와 같다. 절차 문서에 맞다 |
| B | `docs/adr/0010-*.md` 로 ADR 추가 | ADR 은 *되돌리기 어려운 결정*용이다. 전환 절차는 되돌릴 수 있어야 하는 것이므로 성격이 안 맞다 |

### Q3. 커서 시드를 수동 SQL 로 두나, 코드로 해결하나

§3-3 의 78.5시간 문제를 어떻게 막는가.

| 안 | 내용 | 평가 |
|---|---|---|
| **A (권고)** | 이 티켓은 **방침에 수동 시드 절차만** 적는다. `CHAIN_START_BLOCK` 또는 `deploymentBlock` fallback 구현은 368([BE] Polygon Amoy 네트워크 환경변수 갱신 및 연동 테스트) 또는 별도 티켓에서 다룬다 | 이 티켓은 "방침 수립" 이고 코드 변경은 범위 밖이다. 방침에 정확한 시드 SQL 을 제공하면 368 수행 시 즉시 안전하게 적용할 수 있다 |
| B | 이 티켓에서 `CHAIN_START_BLOCK` 까지 구현 | 범위 확대. 제목이 "방침 수립" 인데 백엔드 코드가 들어간다 |

---

---

## 9. 결정 기록 (2026-09-09)

전부 권고안으로 확인받았다.

| Q | 결정 |
|---|---|
| Q1 | **A** — 체인별 DB 분리 (`app` / `app_amoy`) |
| Q2 | **A** — `docs/result/infra/` 결과 문서를 방침 정본으로 (354 선례) |
| Q3 | **A** — 방침에 수동 커서 시드 절차만. 코드 구현은 368 또는 별도 티켓 |

산출물: [`docs/result/infra/S15P21A503-372-amoy-migration-data-policy.md`](../../result/infra/S15P21A503-372-amoy-migration-data-policy.md)

### 9-1. 계획서 서술 중 실측과 달랐던 것

계획서 본문은 그대로 두고 여기에 정정만 덧붙인다.

| 위치 | 계획서 서술 | 실측 |
|---|---|---|
| §3-5 3번째 결과 | *"관리자 지갑 주소가 hardhat 0번으로 등록되어 … 관리자 기능이 마비된다"* | **틀렸다.** DB 의 `role: 'ADMIN'` 은 [`admin.guard.ts:33`](../../../be/src/common/auth/admin.guard.ts) 이 HTTP 권한을 판정할 때만 쓰고, 체인 쓰기는 `AdminTxPort` 가 `CHAIN_ADMIN_PRIVATE_KEY` 로 보낸다. **둘은 무관하다.** `pnpm seed` 를 배제하는 근거는 이것이 아니라 `hardBalance` 를 임의 값으로 꽂는 것이다 |
| §5 A 의 5단계 | `POST /auth/wallet-login` | **존재하지 않는 라우트다.** 실제는 `wallet-nonce` · `sign-up` · `log-in` · `log-out` · `session` · `availability` (`be/src/modules/auth/auth.controller.ts`). 가입(`sign-up`)이 곧 지갑 바인딩이다 |
| §5 A 의 4단계 | 관리자 User 행 생성 | `users` 필수 필드가 `loginId`·`passwordHash`·`nickname`·`walletAddress` 넷이라 원시 SQL 로 만들려면 비밀번호 해시를 손으로 맞춰야 한다. **`sign-up` 후 `role` 만 승격**하는 절차로 바꿨다 |

계획서 §3-5 의 나머지 주장(1·2·4번, `hardBalance` 임의 값, 가짜 `0x5eed…` 해시)은 **`seed.ts` 에서 그대로 확인했다.**

### 9-2. 계획서에 없던 발견

- **`psql -c "…"` 로는 커서 시드 SQL 이 실패한다.** 셸이 `"lastProcessedBlock"` 의 큰따옴표를 벗겨 `column "lastprocessedblock" does not exist` 가 난다. 실제로 밟았고, stdin/`-f` 로 넘겨야 한다. 방침 §3-3 에 명시했다.
- **현재 로컬 `app` DB 는 전부 비어 있다**(7개 테이블 0건). 오늘 전환한다면 보존할 데이터가 없다. 방침이 필요해지는 시점은 363·369·371 이 로컬 DB 를 채운 뒤다.