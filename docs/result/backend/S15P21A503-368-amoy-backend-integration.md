# [S15P21A503-368] Amoy 네트워크 환경변수 갱신 및 연동 테스트 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-368](https://ssafy.atlassian.net/browse/S15P21A503-368) — `[BE] Polygon Amoy 네트워크 환경변수 갱신 및 연동 테스트` |
| **계획서** | [`docs/plan/backend/S15P21A503-368-amoy-backend-integration.md`](../../plan/backend/S15P21A503-368-amoy-backend-integration.md) |
| **브랜치** | `feature/S15P21A503-368-amoy-backend-integration` (기준 `e765115`) |
| **담당** | 이예준 · SP 3 · 레이블 `BE` |
| **결과** | 78시간 스캔을 막는 `INDEXER_START_BLOCK` 을 구현하고, **실제 Amoy 에서 온체인 왕복을 완주했다** — 이벤트 생성 · 충전 민팅 · TxBatch 대납이 모두 인덱싱까지 반영됐다(§3-5). 완료 기준 충족. |

> ✅ **완료 기준을 충족했다.** 2026-09-09 실제 Amoy 에서 왕복을 완주했다 — 증거는 [§3-5](#3-5-실제-amoy-왕복-결과--완료-기준-충족). 다만 검증 중 **`tx_batches` 의 성공 경로 종착 상태가 `SUBMITTED` 라는 것**을 발견했다([§3-6](#3-6--tx_batches-는-mined·confirmed-에-도달하지-않는다)) — 내가 처음 적어 둔 완료 판정 3종 중 하나가 도달 불가능한 조건이었다.

---

## §0 이 티켓이 실제로 무엇이었나

제목은 *"환경변수 갱신"* 이지만, 착수해 보니 **환경변수를 갱신할 수 없는 상태**였다. 인덱서에 시작 블록을 알려줄 방법이 코드에 없어서, `be/.env` 를 Amoy 로 바꾸면 인덱서가 블록 1 부터 훑기 시작한다.

| 항목 | 값 |
|---|---|
| Amoy 배포 블록 | 47,108,374 |
| `INDEXER_BATCH_BLOCKS` 기본값 | 500 |
| `INDEXER_POLL_MS` 기본값 | 3,000 ms |
| 필요한 틱 | **94,217** |
| 소요 시간 | **약 78.5 시간 (3.3일)** |
| `eth_getLogs` 호출 | **188,434 회** |

공개 RPC 가 그 전에 차단한다. 그러면 **인덱서가 아무 이벤트도 잡지 못하는데 에러도 로그도 나지 않는다.**

372 방침은 이 문제를 수동 SQL 시드로 덮어 두었다. 이 티켓에서 **코드로** 해결했다.

---

## §1 구조 — 무엇이 어디에 생겼나

```
be/src/common/config/env.schema.ts        INDEXER_START_BLOCK 선언 (기본값 1)
be/src/indexer/indexer.service.ts         커서 부재 시 시작값 적용 + 오설정 경고
be/test/indexer.integration-spec.ts       신규 describe 4건 (기존 10건 유지)
be/.env.example                           로컬 항목 + Amoy 절 값(47108374) + 원복 경고
docs/result/infra/…-372-…-policy.md       되돌리기 절차에 원복 항목 추가, 커서 시드 두 갈래로 정리
docs/result/backend/…-368-…md             이 문서 — 담당자 실행 플레이북
```

---

## §2 코드 — 왜 그렇게 썼나

### 2-1. 기본값 1 은 이 설정이 없던 시절과 **정확히** 같다

```ts
INDEXER_START_BLOCK: z.coerce.number().int().min(1).default(1),
```

기존 동작은 `cursor = 0n` → `from = cursor + 1n = 1n` 이었다. 새 코드는 커서가 없을 때 `cursor = BigInt(startBlock) - 1n` 을 쓰므로, 기본값 1 이면 `cursor = 0n` 이다. **바이트 단위로 같다.**

그래서 로컬·CI 에 회귀 위험이 없다. 기존 인덱서 통합 테스트 10건이 이 설정을 주지 않으므로 **그 10건이 곧 하위 호환 회귀 테스트**다.

`min(1)` 로 둔 이유: 0 을 허용하면 `cursor = -1n` 이 되어 의미가 모호해진다. 블록 0(제네시스)에는 컨트랙트 로그가 없으므로 1 이 하한으로 맞다.

### 2-2. 커서 행이 생기면 환경변수는 스스로 무력화된다

```ts
const stored = byKey.get(cursorKey);
const cursor = stored ?? BigInt(this.startBlock) - 1n;
```

`stored` 가 있으면 환경변수를 보지 않는다. 즉 **첫 틱 이후로는 이 값이 아무 영향도 주지 않는다.** 재시작할 때마다 배포 블록으로 되돌아가는 사고가 구조적으로 불가능하다.

### 2-3. 🔴 오설정을 침묵시키지 않는다 — 계획서의 조건은 그대로 쓸 수 없었다

큰 값을 넣어 둔 채 로컬로 되돌리면 시작점이 체인 머리보다 앞서서 아무것도 인덱싱하지 않는다. 420 에서 고친 `CHAIN_CONFIRMATIONS` 와 **똑같은 성질의 무증상 실패**다. 그래서 경고를 넣었다.

계획서가 제시한 조건은 이랬다.

```ts
if (cursor >= safeHead && cursor > 0n) { … }   // 계획서 초안
```

**이 조건은 정상 운영 중에도 매 틱 경고를 뿜는다.** 인덱서가 체인 머리를 따라잡으면 `cursor === safeHead` 가 되고 `cursor > 0n` 도 참이기 때문이다 — 즉 **가장 건강한 상태에서 가장 시끄러워진다.**

그래서 "커서 행이 없다" 를 조건에 넣었다.

```ts
if (stored === undefined && this.startBlock > 1 && cursor >= safeHead) {
  this.logger.warn(
    `인덱서 시작 블록(INDEXER_START_BLOCK=${this.startBlock})이 ` +
      `체인 머리(safeHead ${safeHead})보다 앞서 있어 ${watched.label} 을 읽지 않습니다. ` +
      `체인을 바꿨다면 이 값을 함께 되돌리세요.`,
  );
}
```

세 조건이 함께여야 정확히 오설정만 잡는다.

| 조건 | 없으면 |
|---|---|
| `stored === undefined` | 정상 운영 중(따라잡은 상태) 매 틱 경고 |
| `this.startBlock > 1` | 기본값 로컬 환경에서 체인이 아직 안 자랐을 때 경고 |
| `cursor >= safeHead` | 정상적인 첫 스캔에도 경고 |

**이 판단은 테스트로 고정했다** — "정상 운영 중 커서가 머리를 따라잡아도 경고하지 않는다".

---

## §3 검증 결과

### 3-1. 자동 검증

| # | 확인한 것 | 방법 | 결과 |
|---|---|---|---|
| 1 | 예시 파일이 스키마를 통과한다 | `.env.example` 을 `envSchema` 에 투입 | ✅ `INDEXER_START_BLOCK = 1` |
| 2 | Amoy 값도 통과한다 | 같은 방법, `47108374` | ✅ |
| 3 | 하한이 걸린다 | 같은 방법, `0` | ✅ 거부 |
| 4 | **하위 호환** | 기존 인덱서 통합 10건 (설정 미지정) | ✅ 전부 통과 |
| 5 | 커서 없을 때 시작값 적용 | 신규 테스트 | ✅ |
| 6 | 커서 있을 때 시작값 무시 | 신규 테스트 | ✅ |
| 7 | 오설정 경고 | 신규 테스트 | ✅ |
| 8 | 정상 상태에서 경고 없음 | 신규 테스트 | ✅ |
| 9 | 전체 회귀 | `pnpm test` | ✅ shared 50 · be 단위 **784** · 통합·e2e **682** (29 skipped · 6 todo) |
| 10 | 정적 검사 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` | ✅ 전부 통과 (depcruise 263 모듈 / 1,087 의존, 위반 0) |

### 3-2. 변이 실측 — 예측대로

시작값 적용을 착수 전 코드(`?? 0n`)로 되돌렸다.

```
Tests: 2 failed, 12 passed, 14 total
  ● 커서가 없으면 시작 블록부터 읽고, 그 이전 이벤트는 건너뛴다
  ● 시작 블록이 체인 머리보다 앞서면 경고를 남기고 아무것도 읽지 않는다
원복 후 → 14 passed
```

**"커서가 있으면 무시한다" 와 "정상 상태에서 경고 없음" 은 변이에 영향받지 않았다** — 그 둘은 다른 성질을 보는 테스트이므로 맞는 결과다.

첫 번째 테스트를 *"시작 블록부터 읽는다"* 만 단정하지 않고 **그 이전 이벤트가 읽히지 않는 것**까지 본 이유가 여기서 드러난다. 전자만 보면 블록 1부터 읽는 구현도 통과한다(1부터 읽으면 시작 블록 이후 이벤트도 당연히 포함된다).

### 3-3. 온체인 가스 실측 — 담당자 예산 산정용

로컬 hardhat 에서 실제 트랜잭션을 보내 측정했다.

| 트랜잭션 | 가스 | @30 gwei |
|---|---|---|
| `createEvent` (관리자) | 139,095 | 0.00417 POL |
| `mint` 1건 (관리자) | 68,393 | 0.00205 POL |
| `placeBetBatch` **1건** (릴레이어) | 172,197 | 0.00517 POL |
| `placeBetBatch` **5건** (릴레이어) | 408,505 | 0.01226 POL |
| `settle` (관리자) | 36,706 | 0.00110 POL |

베팅 1건당 한계비용 ≈ **59,077 가스**.

| 계정 | 왕복 1회 | 시행착오 10배 |
|---|---|---|
| 관리자 (`createEvent`+`mint`+`settle`) | 244,194 가스 ≈ 0.0073 POL | **0.073 POL** |
| 릴레이어 (`placeBetBatch` 1건) | 172,197 가스 ≈ 0.0052 POL | **0.052 POL** |

**가스는 제약이 아니다.** 366 배포가 0.075 POL 이었으므로 faucet 한 번 받은 잔액으로 충분하다.

### 3-4. 측정 중 발견한 도메인 규칙 — 한 사용자는 이벤트당 한 번만 베팅한다

같은 지갑으로 같은 이벤트에 5건을 넣었더니 **5건 전부 거절**됐다.

```
placeBetBatch 5건  →  BetPlaced 0  BetRejected 5  reason=5
```

사유 5 는 `ALREADY_PARTICIPATED` 다(`packages/shared/src/reject-reasons.ts`). 컨트랙트가 강제한다. 그래서 위 5건 측정은 **서로 다른 지갑 5개**로 다시 했다.

**시연·검증에 미치는 영향**: 지갑 하나로는 배치 크기 1 만 검증된다. 완료 기준은 *"TxBatch 를 성공적으로 전송"* 이므로 1건으로 충족되고, 여러 건 집계는 371 인수 검증으로 넘긴다.

### 3-5. 실제 Amoy 왕복 결과 — 완료 기준 충족

2026-09-09, Amoy(80002)에서 전 과정을 완주했다. 검증용 지갑은 스크립트가 즉석 생성했다(`0x8a6f13c9…13cdd`).

#### 첫 관문 — `INDEXER_START_BLOCK` 이 실물에서 동작했다

```
커서 전진 [market 47108373→47108873, token 47108373→47108873] (이벤트 0건, safeHead 47114581)
```

**블록 1 이 아니라 배포 블록 직전(47,108,373)부터 시작했다.** 이 티켓의 코드 변경이 실제 체인에서 검증된 지점이다. 배포가 약 3시간 전이라 safeHead 와 5,700 블록 격차가 있었고, 틱당 순증 약 166 블록으로 30여 초 만에 따라잡았다.

#### 온체인 왕복

| 단계 | 블록 | 트랜잭션 | DB 반영 |
|---|---|---|---|
| `createEvent` (관리자) | 47,114,924 | `0xd16c6397…0d08b3fb8` | `EventCreated` 인덱싱 → `betting_events` id=1 `OPEN` |
| 충전 민팅 (관리자) | 47,114,934 | `0x81136b25…02f9a18c` | `Transfer` → `point_transactions` **`COMPLETED`** · `hardBalance` 10,000 |
| **`placeBetBatch` (릴레이어)** | **47,114,951** | `0xb62d3916…3198f476` | `BetPlaced` → **`bets.status = 'CONFIRMED'`** + `blockNumber` 기록 |

PolygonScan 확인: 배치 트랜잭션은 **Success** 이고 `Transfer`·`BetPlaced` 로그가 함께 나왔다.

#### I7 이 성립한다

온체인 `Transfer` 두 건으로 산술 검증된다.

```
민팅  +10,000   (블록 47,114,934)
베팅   −1,000   (블록 47,114,951, 사용자 → 마켓)
────────────────
       9,000  =  DB users.hardBalance 9,000   ✅
```

`softBalance` 는 0 이다 — 선지급된 Soft 가 확정 판정을 거쳐 Hard 로 전부 넘어갔다는 뜻이다. `softReserved`·`hardReserved` 도 0 으로, 베팅 확정 시 예약이 소비됐다.

#### 인덱서 최종 상태

```
커서       80002:0x06413d…4bc5b → 47,115,127
           80002:0x86b211…c8438 → 47,115,127     (배치 블록보다 176 블록 앞서 있다 = 따라잡음)
chain_events  EventCreated 1 · Transfer 2 · BetPlaced 1
```

### 3-6. 🔴 `tx_batches` 는 `MINED`·`CONFIRMED` 에 도달하지 않는다

검증 중 발견했다. 배치가 온체인에서 성공했고 `bets` 는 `CONFIRMED` 인데 **`tx_batches.status` 는 `SUBMITTED` 에 머물렀고 `blockNumber` 는 NULL 이었다.**

`be/src` 전수 검색 결과 `tx_batches.status` 를 쓰는 곳은 셋뿐이다.

| 위치 | 전이 |
|---|---|
| `relayer.service.ts:144` | `BUILDING` → `FAILED` (부팅 시 미완료 배치 해체) |
| `relayer.service.ts:258` | → `FAILED` (`failBatchAndRestoreBets`) |
| `relayer.service.ts:586` | → **`SUBMITTED`** (전송 성공) |

`MINED`·`CONFIRMED` 를 쓰는 코드가 **없다.** `recoverStaleSubmittedBatches`(180행)도 영수증이 `null`(멤풀 유실)이거나 `status === 0`(revert)일 때만 개입하고 **성공 영수증에는 아무것도 하지 않는다.**

그런데 `packages/shared/src/statuses.ts` 는 전이를 이렇게 선언한다.

> `BUILDING → SUBMITTED → MINED → CONFIRMED`, 어느 단계에서든 → `FAILED`

**선언과 구현이 어긋나 있다.** 그래서 `MINED`·`CONFIRMED` 는 죽은 값이고 `blockNumber`·`minedAt`·`confirmedAt` 세 컬럼은 영구히 NULL 이다.

**기능 결함은 아니다.** 실제 확정 신호는 인덱서가 `BetPlaced` 를 보고 올리는 `bets.CONFIRMED` 이고 그것은 정상 작동한다. 배치 행은 운송 기록이다. 다만 배치 상태로 성공을 판정하려던 내 완료 판정이 그래서 성립하지 않았다.

**이 티켓에서 고치지 않는다** — 릴레이어 소유 영역이고 동작 변경이다. [S15P21A503-423](https://ssafy.atlassian.net/browse/S15P21A503-423) `[BE] tx_batches 의 도달 불가 상태값 정리` 로 분리했다.

---
### 3-7. 🔴 `be/.env` 를 Amoy 로 바꾸면 로컬 통합 테스트가 깨진다

왕복을 끝낸 뒤 새 베이스에서 검증을 다시 돌렸더니 인덱서 통합 스펙이 **14건 중 12건 실패**했다. 리베이스 전에는 14건 모두 통과했고, develop 이 마이그레이션을 추가하지도 않았다.

원인은 **`be/.env` 가 Amoy 를 가리키는 상태**였다.

```ts
// be/test/indexer.integration-spec.ts
ConfigModule.forRoot({
  isGlobal: true,
  validate: (c) => envSchema.parse(c),
})          // ← envFilePath 도 ignoreEnvFile 도 없다
```

`@nestjs/config` 는 그 경우 **프로세스 cwd 의 `.env` 를 읽는다.** `test/setup-env.ts` 가 `.env.test` 를 dotenv 로 넣어 주지만, `ConfigModule` 은 그것과 별개로 `.env` 를 또 읽는다. 그래서 스펙이 이렇게 돌았다.

| 값 | 스펙이 기대한 것 | `.env`(Amoy) 가 준 것 | 결과 |
|---|---|---|---|
| `CHAIN_ID` | 31337 | **80002** | 커서 키가 `80002:…` 로 생겨 `31337:…` 조회가 빈다 |
| `INDEXER_START_BLOCK` | 1 (기본값) | **47108374** | 시작점이 목 체인 머리보다 앞서 아무것도 인덱싱하지 않는다 |

프로세스 환경변수가 `.env` 를 이기므로, 로컬 값을 명시해 다시 돌리니 **14건 전부 통과**했다.

```
CHAIN_ID=31337 CHAIN_ADAPTER=mock INDEXER_START_BLOCK=1 → Tests: 14 passed, 14 total
```

**CI 는 영향을 받지 않는다.** `be/.env` 는 커밋되지 않고 Jenkins 가 환경변수를 프로세스에 직접 주입한다(`Jenkinsfile.be.ci`).

**영향**: 372 방침의 되돌리기 절차(§3-6)가 "로컬로 되돌린다" 를 **선택**처럼 읽히는데, 실제로는 **테스트를 돌리려면 반드시 되돌려야 한다.** 372 문서에 그 문장을 추가했다.

**근본 원인은 이 티켓에서 고치지 않는다** — 통합 스펙 다수가 같은 모양이고, `ignoreEnvFile: true` 또는 `envFilePath: '.env.test'` 를 넣는 것은 테스트 인프라 전반의 변경이다. [S15P21A503-424](https://ssafy.atlassian.net/browse/S15P21A503-424) 로 분리했다.

---
---

## §4 배치가 1건이어도 전송된다 — 확인한 근거

지갑 하나로 검증할 수 있는 이유다.

```ts
// be/src/relayer/relayer.service.ts:495-506
const isFull = queuedBets.length >= this.batchSize;
const oldestWaitMs = now.getTime() - queuedBets[0].createdAt.getTime();
const isTimeElapsed = oldestWaitMs >= this.maxWaitMs;
if (!isFull && !isTimeElapsed) { /* 다음 틱으로 */ }
```

`RELAYER_BATCH_SIZE`(기본 20)에 미달해도 `RELAYER_MAX_WAIT_MS`(기본 5,000ms)가 지나면 보낸다. 다만 릴레이어 폴링이 `RELAYER_POLL_MS`(기본 3,000ms)이므로 **실제 전송은 5초 경과 후 다음 틱** — 최악 약 8초다. 5초 정각이 아니다.

---

## §5 담당자 실행 플레이북

> **여기부터는 개인키와 POL 이 필요하다.** 내가 실행할 수 없는 구간이다 — 키가 곧 컨트랙트 권한이다(366 과 같은 이유).

### [1] 사전 준비

```powershell
# 두 계정 POL 잔액 확인 (각 0.1 POL 이상 권장 — §3-3)
#   관리자  0xcA275A44DA0E129632Aa0C8916575503C4661606
#   릴레이어 0x3f75668c8bce20C21C0a43B393b08010C1D6D915
# 부족하면 https://faucet.quicknode.com/polygon/amoy

# Amoy 전용 DB (372 방침 §3-4)
docker exec infra-db-1 psql -U dev -d postgres -c "CREATE DATABASE app_amoy;"
$env:DATABASE_URL="postgresql://dev:dev@localhost:5442/app_amoy"
pnpm --filter be exec prisma migrate deploy
```

🔴 **`pnpm seed` 를 돌리지 않는다** (372 방침 §4-1). `hardBalance` 를 임의 값으로 꽂아 I7 을 즉시 깨뜨린다.

### [2] `be/.env` 를 Amoy 로

`be/.env.example` 맨 아래 Amoy 절을 그대로 옮긴다. 값은 `contracts/deployments/80002.json` 에서 가져온다.

```env
DATABASE_URL="postgresql://dev:dev@localhost:5442/app_amoy"
CHAIN_ADAPTER=rpc
CHAIN_ID=80002
CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com
CHAIN_CONFIRMATIONS=5
INDEXER_START_BLOCK=47108374
CHAIN_POINT_TOKEN_ADDRESS=0x06413d17171006eE42cA2948a62983c111f4bc5B
CHAIN_MARKET_ADDRESS=0x86B21106779D0A24317bb338A0e8fbfd0e3c8438
CHAIN_ADMIN_PRIVATE_KEY=<관리자 키>
CHAIN_RELAYER_PRIVATE_KEY=<릴레이어 키>
```

### [3] 기동 후 첫 관문 — 인덱서가 어디서 시작하는가

```powershell
pnpm dev
```

**기대 로그** (`IndexerService`):

```
커서 전진 [market 47108373→47108873, token 47108373→47108873] (이벤트 N건, safeHead …)
```

| 무엇이 보이나 | 판정 |
|---|---|
| `47108373→…` 부근에서 시작 | ✅ 정상 |
| `0→500` 처럼 낮은 블록 | ❌ `INDEXER_START_BLOCK` 이 안 먹었다. `.env` 를 확인한다 |
| `INDEXER_START_BLOCK=… 이 체인 머리보다 앞서 있어` 경고 | ❌ 값이 너무 크다(오타 등) |
| 아무 로그도 없음 | 스케줄러가 안 돌거나 `CHAIN_ADAPTER` 가 `rpc` 가 아니다 |

### [4] 계정 준비

```
POST /api/v1/auth/wallet-nonce   → 챌린지 수신, 메타마스크로 서명
POST /api/v1/auth/sign-up        → 가입 = 지갑 바인딩 (walletAddress 소문자 저장)
```

관리자 권한이 필요하면 그 계정만 승격한다 (DB `role` 은 HTTP 권한 판정용이고 체인 관리자 키와 무관하다 — 372 방침 §4-2).

```sql
UPDATE users SET role = 'ADMIN' WHERE "loginId" = '<가입아이디>';
```

### [5] 이벤트 생성 → 인덱싱 확인

```
POST /api/v1/admin/betting-events    (closesAt = 지금 + 1시간)
```

관리자 키로 온체인 `createEvent` 가 나간다. 확인 지점:

- PolygonScan 에서 트랜잭션 성공
- 인덱서가 `EventCreated` 수집 → `betting_events` 에 행 생성
- 블록 타임 2초 + `CHAIN_CONFIRMATIONS=5` 이므로 **10~15초 지연은 정상이다**

### [6] 충전 → Hard 전환 확인 (베팅의 선행 조건)

```
POST /api/v1/point-transactions/charges    (예: 10,000)
```

- 관리자 키로 `PointToken.mint` 전송
- 인덱서가 `Transfer` 수집 → 확정 판정(`MINT_FINALITY_POLL_MS`) → `hardBalance` 증가
- `GET /api/v1/users/:userId/balance` 로 확인

🔴 **이 단계를 건너뛰면 [7]이 실패한다.** 온체인 `balanceOf` 가 0 이면 `placeBetBatch` 안의 토큰 이동이 revert 한다.

### [7] ★ 완료 기준 — 베팅 → TxBatch 온체인 전송 → DB 반영

```
POST /api/v1/bets/intents    → EIP-712 도메인·메시지 수신
                             → 메타마스크 eth_signTypedData_v4 서명
POST /api/v1/bets            → 서명 제출 (bets.status = QUEUED)
```

5초 대기 후 다음 릴레이어 틱(≤3초)에 `placeBetBatch` 가 나간다(§4).

**완료 판정 3종 — 셋 다 확인한다.**

| # | 확인 | 어디서 |
|---|---|---|
| 1 | `placeBetBatch` 트랜잭션 성공 + `BetPlaced` 이벤트 | PolygonScan |
| 2 | **`bets.status = 'CONFIRMED'`** + `txHash`·`blockNumber` 기록 | DB — **이것이 확정 신호다** |
| 3 | `tx_batches` 에 `txHash` 가 있고 `status = 'SUBMITTED'` | DB |

🔴 **3번을 `CONFIRMED` 로 기대하지 않는다.** 소스에 `MINED`·`CONFIRMED` 로 가는 전이가 없어 성공 경로의 종착 상태가 `SUBMITTED` 다([§3-6](#3-6--tx_batches-는-mined·confirmed-에-도달하지-않는다)).

### [8] 전달할 것

위 [3]의 첫 커서 로그, [7]의 트랜잭션 해시, `bets`·`tx_batches` 상태를 전달해 주세요. 결과 문서를 채우고 완료 판정하겠습니다.

### [9] 되돌릴 때 (372 방침 §3-6)

백엔드 정지 → `DATABASE_URL` 을 `.../app` 으로 · `CHAIN_ID=31337` · `CHAIN_ADAPTER`·`CHAIN_CONFIRMATIONS=0` 원복 → 🔴 **`INDEXER_START_BLOCK` 을 지우거나 1 로 원복** → 재기동.

---

## §6 아직 안 끝난 것 · 남은 위험

| # | 항목 | 상태 |
|---|---|---|
| 1 | ~~실제 온체인 왕복 (완료 기준)~~ | ✅ **완주** (§3-5) |
| 2 | 여러 건 배치 집계 검증 | 지갑 하나로는 불가(§3-4). [371](https://ssafy.atlassian.net/browse/S15P21A503-371) 인수 검증으로 넘김 |
| 3 | Amoy 용 `CLOSE_MARGIN_SECONDS` · `RELAYER_EXPIRY_MARGIN_SECONDS` | [370](https://ssafy.atlassian.net/browse/S15P21A503-370). 420 이 자리를 비워 뒀고 이 티켓도 채우지 않았다 |
| 4 | `INDEXER_START_BLOCK` 이 체인별로 하나뿐이다 | 감시 주소가 둘인데 배포 블록이 3 다르다(47,108,374 / 47,108,377). 더 앞선 값을 쓰면 `PredictionMarket` 은 3블록을 헛읽지만 로그가 0건이라 무해하다. 주소별로 나누는 것은 과설계로 판단했다 |
| 5 | 되돌릴 때 원복해야 할 값이 4개로 늘었다 | 이 티켓이 하나를 추가했다. 372 방침 §3-6 에 반영했지만, **환경변수 짝맞춤을 사람이 기억해야 하는 구조 자체**는 남아 있다 |
| 6 | **`tx_batches` 가 `MINED`·`CONFIRMED` 에 도달하지 않는다** | §3-6. [423](https://ssafy.atlassian.net/browse/S15P21A503-423) 으로 분리 — 죽은 상태값 2개 + NULL 로 남는 컬럼 3개 + 선언·구현 불일치 |
| 8 | **`be/.env` 가 Amoy 면 로컬 통합 테스트가 깨진다** | §3-7. [424](https://ssafy.atlassian.net/browse/S15P21A503-424) 로 분리 — 통합 스펙의 `ConfigModule` 이 `.env` 를 읽는다 |
| 7 | 여러 건 배치를 실물에서 확인하지 못했다 | 이번 왕복은 지갑 하나였으므로 `itemCount = 1` 이다. 한 사용자는 이벤트당 1회만 베팅할 수 있어(§3-4) 지갑을 늘려야 한다 — [371](https://ssafy.atlassian.net/browse/S15P21A503-371) |

### 6-1. 실행하지 못한 검증

- **온체인 `balanceOf` 를 직접 조회하지 못했다.** PolygonScan 토큰 페이지가 403 을 반환했다. 대신 온체인 `Transfer` 두 건(+10,000 / −1,000)으로 산술 검증했다(§3-5) — 같은 사실을 다른 경로로 확인한 것이다.
- **여러 건 배치를 실물에서 확인하지 못했다.** §6 의 7번.
- **되돌리기 절차를 실제로 밟아보지 않았다.** `INDEXER_START_BLOCK` 을 남긴 채 로컬로 되돌렸을 때 경고가 나오는지는 통합 테스트로만 확인했다(실 Amoy → 로컬 전환은 하지 않았다).