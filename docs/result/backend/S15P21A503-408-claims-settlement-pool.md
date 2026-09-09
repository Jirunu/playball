# S15P21A503-408 — 참가 내역에 정산 근거 금액 제공 결과

- 티켓: [S15P21A503-408](https://ssafy.atlassian.net/browse/S15P21A503-408) — **[BE] 참가 내역에 정산 근거 금액 제공**
- 브랜치: `feature/S15P21A503-408-claims-settlement-pool` (기준 `08deadf`)
- 계획서: [`docs/plan/backend/S15P21A503-408-claims-settlement-pool.md`](../../plan/backend/S15P21A503-408-claims-settlement-pool.md)
- 상위 에픽: [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) — [DEV] 1.6 정산액이 결정된다.

**한 줄 결과** — `EventSettled` 로그가 싣고 오던 `totalPool` · `winnerPool` · `rake` 를 `betting_events` 에 보존하고, `GET /api/v1/me/claims` 목록·단건에 정수 문자열로 낸다. 배당 계산·지급 로직은 건드리지 않았다.

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **정산(Settle)** | 경기 결과가 확정되어 누가 얼마를 받을지 정해지는 것. 온체인 컨트랙트가 `EventSettled` 로그를 쏘고 백엔드 인덱서가 그것을 받아 DB 에 옮긴다 |
| **프로젝션(Projection)** | 온체인 로그를 읽어 만든 DB 표. 정본은 체인이고 DB 는 사본이다. 그래서 언제든 로그로부터 다시 만들 수 있다 |
| **원장(`chain_events`)** | 받은 온체인 로그를 가공 없이 쌓아 둔 표. 프로젝션을 다시 만드는 재료다 |
| **replay** | 원장을 처음부터 다시 훑으며 **폴러와 같은 핸들러**로 프로젝션을 재구축하는 것 (`pnpm replay`) |
| **`totalPool`** | 그 경기에 걸린 전체 금액 |
| **`winnerPool`** | 그중 승리 선택지에 걸린 금액. 배당 산식의 분모 |
| **`rake`** | 수수료 **금액**. 비율이 아니다 |

배당 산식은 컨트랙트와 인덱서가 같다.

```
netPool      = totalPool − rake
payoutAmount = floor(내가_건_금액 × netPool / winnerPool)
```

---

## 1. 왜 했나

`GET /api/v1/me/claims` 는 `payoutAmount`(내가 받을 금액)만 줬다. 프론트는 그 옆에 **산정 근거 표**를 그려 두었는데 채울 값이 없었다.

```
수령 가능        2,375 P
├ 전체 풀       10,000 P   ← totalPool
├ 승자 측 풀     4,000 P   ← winnerPool
└ 수수료           500 P   ← rake
```

세 값은 **이미 체인에서 오고 있었다.** 인덱서가 배당 계산에 쓰고 그냥 버렸을 뿐이고, `betting_events` 에 담을 컬럼이 없었다.

프론트 파서가 세 필드를 "없어도 되는 값" 으로 읽고 있어서 **오류가 나지 않는 것이 더 위험했다.** 실서버에 붙이면 표는 멀쩡히 그려지고 세 칸만 `확인할 수 없음` 이 되어, 붙이는 사람이 원래 그런 화면인 줄 알고 지나칠 수 있었다.

프론트에서 계산하는 선택지는 배제됐다. 파리뮤추얼 나눗셈을 화면이 다시 구현하면 내림 처리 한 자리 차이로 *받지 못할 금액*을 사용자에게 보여주게 된다.

---

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 값이 흐르는 길

```
    체인
      │  EventSettled(eventId, winningOptionIndex, totalPool, winnerPool, rake)
      ▼
  chain_events            ← 원장. 로그를 가공 없이 쌓는다 (원래도 있었다)
      │
      ▼
  settle.ts               ← ✏️ 상태 전이 update 에 세 값을 함께 실었다
      │
      ▼
  betting_events          ← ✏️ totalPool · winnerPool · rake 세 컬럼 추가
      │
      │  (claims.service.ts 가 이미 하던 event 조인)
      ▼
  GET /me/claims          ← ✏️ 응답에 세 필드 추가 (목록 · 단건 공통)
```

**새 테이블도, 새 쿼리도, 새 엔드포인트도 없다.** 이미 나가던 `update` 에 컬럼 셋이 더 실리고, 이미 있던 조인에 컬럼 셋이 더 붙었다.

### 2-2. 손댄 파일

| 파일 | 무엇을 |
|---|---|
| `be/prisma/schema.prisma` | `BettingEvent` 에 `BigInt?` 세 컬럼 + 판단 근거 주석 |
| `be/prisma/migrations/20260909022234_settlement_pool_amounts/` | nullable 컬럼 3개 추가 (생성물) |
| `be/src/indexer/handlers/settle.ts` | `handleEventSettled` 의 상태 전이 `update` 에 세 값 추가 |
| `be/src/modules/claims/claims.service.ts` | `CLAIM_SELECT` 의 `event` 조인에 세 컬럼, `toClaimItem` 에 세 필드 매핑 |
| `be/src/modules/claims/dto/my-claims.response.dto.ts` | `totalPool` · `winnerPool` · `rake` 필드와 계약 설명 |
| `be/src/indexer/handlers/settle.spec.ts` | 저장 시점 단위 테스트 4건 |
| `be/src/modules/claims/claims.service.spec.ts` | 응답 매핑 단위 테스트 6건 |
| `be/test/settle.integration-spec.ts` | 실제 DB + replay 일치·보충 단언 |
| `be/test/claim.e2e-spec.ts` | 목록·단건 e2e 5건 + 픽스처 헬퍼 확장 |
| `docs/api_convention.md` | 세 필드 계약을 금액 규칙 절에 기록 |
| `fe/docs/api/my-bets-settlement-pool.md` | FE 요청 문서를 **반영됨으로 닫고** 질문에 회신 |

### 2-3. 응답 의미표

| 상황 | `totalPool` · `winnerPool` · `rake` |
|---|---|
| 정산 완료, 값이 저장돼 있음 | 각각 정수 문자열 |
| 정산 완료, 실제 값이 0 (참여 0건 등) | `"0"` — `null` 과 다르다 |
| 정산 완료, 적중자 0명 | `winnerPool` 이 `"0"` 이고 **`rake` 가 `totalPool` 과 같을 수 있다** |
| 정산 전 (`OPEN` · `CLOSED`) | `null` |
| 취소 (`CANCELLED`) | `null` — 원금은 돌아와도 정산 근거는 없다 |
| 마이그레이션 이전에 정산된 과거 행 | `null` (§5 참고 — 아직 안 끝난 것) |

세 값은 **경기 단위**다. 같은 경기 참여자 모두가 같은 값을 본다. 사용자마다 다른 것은 `payoutAmount` 뿐이다.

### 2-4. 변경 전 데이터와 변경 후 데이터 — 시간 축으로 보면

위 표는 *"이 상황이면 이 값"* 만 말한다. 실제로 헷갈리는 것은 **컬럼이 생기기 전에 만들어진 데이터가 어떻게 되느냐**다. 기준선을 하나 세우면 정리된다.

```
              ┌────────── T ──────────┐
   ...정산됨  │ 컬럼 추가 · 코드 배포 │  정산됨...
   (값 못 남김)                        (값 남음)
```

**T 이전에 `EventSettled` 가 처리된 경기만** 값이 없다. 담을 칸이 없던 때라 인덱서가 계산에 쓰고 버렸다.

| | 어떤 경기 | 값 | 어떻게 되나 |
|---|---|---|---|
| **A** | T **이전에 정산이 끝남** | `null` | 보충 대상. `pnpm replay` 로 채운다 |
| **B** | T **이후에 정산됨** | 있음 | 자동. 할 일 없다 |
| **C** | T 시점에 아직 **정산 전** (`OPEN`·`CLOSED`) | `null` | **정답인 `null`.** 정산되면 B 가 되어 값이 들어간다 |
| **D** | **취소**됨 (`CANCELLED`) | `null` | **영원히 정답인 `null`.** 정산이 없었으니 근거도 없다 |
| **E** | 정산됐지만 풀이 `BIGINT` 초과 (§3-2) | `null` + `error` 로그 | 영영 `null`. replay 로도 같다 |

> ⚠️ **"변경 전 데이터" 라고 다 문제인 것이 아니다.** C 는 T 이전에 만들어진 경기지만 손댈 것이 없다 — 아직 정산이 안 됐으니 `null` 이 맞고, 정산되는 순간 새 코드가 채운다. **보충이 필요한 것은 A 하나뿐이다.**

A 는 다시 둘로 갈린다.

| | 원장(`chain_events`)에 그 경기의 `EventSettled` 로그가 | 결과 |
|---|---|---|
| A-1 | **있다** | `pnpm replay` 로 채워진다 |
| A-2 | **없다** (체인 재기동으로 원장이 끊긴 구간) | **영영 `null`.** 추정값으로 메우지 않는다 |

### 2-5. `null` 이 세 뜻을 겸하는데, 응답이 갈라 준다

A(보충 전)·C·D·E 가 전부 `null` 이라 **이 필드만 보면 구분되지 않는다.** 같은 응답의 다른 필드가 갈라 준다.

```
eventStatus === 'SETTLED'  &&  totalPool === null   →  A 또는 E. 값이 없어야 할 이유가 없다
eventStatus !== 'SETTLED'  &&  totalPool === null   →  C·D. 원래 없는 값이다
```

정산이 끝났으면 `eventStatus` 가 `SETTLED` 이고 `settledAt` 도 차 있다. 그 상태에서 세 칸만 비어 있으면 A(또는 E)다. **화면이 "아직 안 채워졌다" 와 "원래 없다" 를 구분할 수 있다는 뜻이다.**

A 는 **과도기 상태**다. replay 를 돌리면 사라지고, 돌리지 않아도 새로 정산되는 경기는 전부 B 라 시간이 지나면 줄어든다.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 저장 타입은 `BigInt?` — 관례를 따랐다

```prisma
totalPool  BigInt?
winnerPool BigInt?
rake       BigInt?
```

계획 단계에서는 `String? @db.VarChar(78)` 을 제안했었다. 온체인 타입이 `uint256` 이라 PostgreSQL `BIGINT`(최대 약 9.2 × 10^18)를 넘을 수 있고, 넘으면 인덱서가 쓰다가 던져 **커서가 조용히 멈추기** 때문이다.

**검토 끝에 `BigInt?` 로 뒤집었다.** 근거 셋:

1. **저장소 관례.** `schema.prisma` 의 금액 컬럼 15개(`hardBalance` · `amount` · `payoutAmount` · `entryPrice` …)가 전부 `BigInt` 이고 예외가 없다. 셋만 문자열로 두면 눈에 걸리고, 나중에 누적 수수료 같은 집계를 뽑을 때 캐스팅이 필요해진다.
2. **그 전제가 이미 깔려 있다.** `payoutAmount` 도 `BIGINT` 이고 승자가 하나면 배당이 거의 `totalPool` 만큼 나온다 — *"totalPool 은 `BIGINT` 에 담긴다"* 는 이 컬럼들이 없어도 이미 참이어야 했다.
3. **일어나지 않은 일에 타입을 맞추지 않는다** (CLAUDE.md §2-2). 넘기려면 `maxBet` 가 4.6 × 10^18 규모여야 한다.

그 대가로 **터지는 범위가 넓어질 뻔했다.** 컬럼이 없을 때는 승자가 여럿이면 각 배당이 작아 지나갔고 적중자 0명이면 배당 쓰기 자체가 없어 안 터졌는데, 컬럼이 생기면 그 두 경우에도 `update` 가 던진다. 그래서 §3-2 의 분기를 넣어 되돌렸다.

응답 계약은 저장 타입과 별개다. `docs/api_convention.md` 의 *"금액은 항상 문자열"* 은 **응답** 규칙이고, 어느 저장 타입을 골라도 응답은 `.toString()` 한 문자열이다.

### 3-2. `settle.ts` — 새 쿼리를 만들지 않았다

정산 핸들러는 이미 1번 단계에서 이벤트 상태를 전이시키고 있었다. 거기에 얹었다.

```ts
// 1. 이벤트 상태 전이 + 정산 근거 3종 보존 (S15P21A503-408)
await tx.bettingEvent.update({
  where: { id: eventRow.id },
  data: {
    status: SETTLED,
    winningOptionIndex,
    settledAt: new Date(),
    totalPool,
    winnerPool,
    rake,
  },
});
```

**위치가 중요하다.** 이 `update` 는 적중자 0명(`winnerPool === 0n`) 분기의 조기 `return` **앞**에 있다. 뒤로 옮기면 적중자가 없는 경기만 세 칸이 통째로 비게 된다. 단위 테스트가 그 자리를 못박고 있다.

**범위를 넘으면 저장을 포기하고 정산은 계속한다.**

```ts
const poolsFitColumn =
  totalPool <= MAX_BIGINT && winnerPool <= MAX_BIGINT && rake <= MAX_BIGINT;

if (!poolsFitColumn) logger.error(`… BIGINT 범위를 넘어 저장하지 않는다 (정산은 계속): …`);

data: {
  status: SETTLED,
  winningOptionIndex,
  settledAt: new Date(),
  ...(poolsFitColumn ? { totalPool, winnerPool, rake } : {}),
},
```

온체인 타입은 `uint256` 이고 컬럼은 `BIGINT` 다. 그대로 쓰면 이 `update` 가 던지고, 인덱서는 적재·핸들러·커서 갱신이 한 트랜잭션이라 **커서가 전진하지 못하고 조용히 멈춘다.**

**표시용 값 때문에 원장 처리를 세우지 않는다.** 비웠을 때의 상태(`null`)는 이미 정의돼 있다 — *"정산 근거를 알 수 없다"*. 던지면 정산 자체가 안 된다. 둘을 견주면 비우는 쪽이다.

**셋을 함께 비운다.** 담을 수 있는 값만 골라 넣으면 *"전부 `null` 이거나 전부 값"* 계약이 깨진다.

> 계획서에는 *"핸들러에서는 초과 시 할 일이 없다"* 고 썼다가 구현 중에 뒤집었다. 근거는 계획서 §5 의 `⟲ 구현 중 추가` 에 남겼다. 이 분기의 효과는 **이 티켓 이전의 실패 범위로 정확히 되돌리는 것**이고, 그 이상(승자 독식 시 `payoutAmount` 오버플로)은 원래 있던 위험으로 남는다 — §5-3.

`parseEventSettled` 는 손대지 않았다 — 이미 세 값을 `bigint` 로 정규화해 주고 있었다. `handleEventCancelled` 도 손대지 않았다. 취소는 정산이 아니라 세 칸이 `null` 로 남는 것이 맞다.

### 3-3. `claims.service.ts` — 조인이 이미 있었다

`CLAIM_SELECT` 는 목록(`listMyClaims`)과 단건(`getMyClaim`)이 **함께 쓰는 조회 모양**이다. 한 곳만 고치면 두 응답이 같이 바뀐다.

```ts
event: {
  select: {
    title: true,
    status: true,
    winningOptionIndex: true,
    settledAt: true,
    // 정산 근거 3종 (S15P21A503-408). 경기 단위 값이라 이미 있는 조인에 실린다 —
    // 행마다 질의를 더 내지 않는다.
    totalPool: true,
    winnerPool: true,
    rake: true,
    options: { select: { optionIndex: true, label: true } },
  },
},
```

매핑은 옮기기만 한다.

```ts
totalPool: row.event.totalPool?.toString() ?? null,
winnerPool: row.event.winnerPool?.toString() ?? null,
rake: row.event.rake?.toString() ?? null,
```

`?.` + `?? null` 조합이 **`null` 과 `"0"` 을 갈라 준다.** `0n?.toString()` 은 `'0'` 이지 `null` 이 아니다 — 저장된 0은 `"0"` 으로 나가고, 값이 없을 때만 `null` 이 된다. `payoutAmount` 가 이미 쓰던 방식과 같다.

**세 값의 관계를 검산하지 않는다.** `totalPool == winnerPool + 패배풀` 같은 식으로 보정하면 온체인 정본과 화면이 갈린다. 단위 테스트에 산식과 맞지 않는 조합(`12345 / 6 / 7`)을 일부러 넣어 서버가 손대지 않는 것을 고정했다.

### 3-4. DTO — 헷갈릴 자리를 문서에 박았다

`rake` 설명에 두 가지를 명시했다.

- **비율이 아니라 금액이다.** FE 요청 문서 §6 이 물어본 것이고, `netPool = totalPool - rake` 가 근거다
- **적중자 0명이면 `totalPool` 과 같을 수 있다.** 나눠 줄 상대가 없어 전액이 수수료로 남는다. 두 값이 같다고 버그가 아니다

`null` 은 *"정산되지 않았다"* 하나의 뜻이라는 것과, 세 필드가 함께 채워져 **셋 다 `null` 이거나 셋 다 값이 있다**는 것도 적었다.

---

## 4. 검증 결과

전부 실제로 실행했다. Node 22.23.2 (fnm), DB 는 개발 5442 · 테스트 5443.

| 무엇 | 명령 | 결과 |
|---|---|---|
| 마이그레이션 | `pnpm migrate --name settlement_pool_amounts` → `pnpm generate` | ✅ nullable 컬럼 3개 추가만. 데이터 변형·백필 SQL 없음 |
| 단위 (핸들러 + 매핑) | `pnpm --filter be test --runInBand settle.spec.ts claims.service.spec.ts` | ✅ **57 passed** |
| 통합 + e2e | `pnpm --filter be test:e2e --runInBand claim.e2e-spec.ts settle.integration-spec.ts` | ✅ **46 passed** |
| 모듈 경계 | `pnpm depcruise` | ✅ 위반 없음 (260 modules) — 인덱서가 `common/bigint-range` 를 새로 참조해서 확인했다 |
| 빌드 | `pnpm --filter be build` | ✅ Done |
| 린트 | `pnpm lint` | ✅ Done |
| 타입체크 | `pnpm typecheck` | ✅ Done (be · fe · shared · contracts) |
| **수동 (FE 화면)** | 개발 서버 + `user01` 로그인 → `/me/bets` | ✅ 네 상태 전부 확인 — 아래 |

### 수동 검증 — FE 까지 붙여서 봤다

자동 테스트가 덮지 못하는 곳은 **FE↔BE 배선** 하나였다. FE 는 그동안 목업 어댑터로만 이 필드를 봤다. `VITE_BETS_ADAPTER=http` 로 실제 백엔드에 붙여 `/me/bets` 화면을 확인했다.

개발 DB 의 `user01` 이 마침 네 상태를 다 갖고 있어서, 정산된 두 경기에 값을 심고 나머지는 그대로 뒀다.

| 경기 | 상태 | 심은 값 | 화면 |
|---|---|---|---|
| `seed-3` | 적중 (수령 2,375 P) | `10000 / 4000 / 500` | 총 풀 `10,000 P` · 승자 측 풀 `4,000 P` · 수수료 (5%) `500 P` ✅ |
| `seed-407` | 미적중 (수령 0 P) | `8000 / 3000 / 400` | 같은 형식으로 값 표시 ✅ **미적중도 근거가 뜬다** |
| `seed-2` | 정산 전 (`CLOSED`) | — (`null`) | 정산 결과 카드 자체가 안 뜨고 *"정산 전입니다"* ✅ |
| `seed-4` | 취소 (환불 1,000 P) | — (`null`) | **`원금 1,000 P 전액 환불`** 인데 세 칸은 전부 `확인할 수 없음` ✅ |

**마지막 줄이 이 검증의 핵심이다.** 취소는 `payoutAmount` 가 양수인데 근거 금액은 없는 유일한 조합이라, `null` 과 `"0"` 을 뭉개면 여기서 *"수수료 0원인 정산"* 으로 보인다. 화면이 둘을 갈라서 그렸다.

곁들여 확인된 것 둘:

- FE 의 수수료 라벨이 `settlementType` 으로 갈린다 — 일반 배당만 `수수료 (5%)`, 취소는 `수수료`, 적중자 0명은 `수수료 (적중자 0명)`. **적중자 0명일 때 `rake = totalPool` 이 되어 "5%" 가 거짓이 되는 문제는 FE 가 이미 막아 두었다**
- 취소 경기에는 적립 마일리지 칸이 그려지지 않는다 (S15P21A503-291 · -407 계약과 일치)

> 인덱서 경로까지 실체인으로 태우지는 않았다. `EventSettled` → 컬럼 저장은 `settle.integration-spec.ts` 가 실제 DB 에서 실제 핸들러로 검증하고, `parseEventSettled` 는 이 티켓이 건드리지 않은 기존 코드다(원래도 세 값을 꺼내 배당 계산에 쓰고 있었다).

생성된 마이그레이션 SQL 전문:

```sql
-- AlterTable
ALTER TABLE "betting_events" ADD COLUMN     "rake" BIGINT,
ADD COLUMN     "totalPool" BIGINT,
ADD COLUMN     "winnerPool" BIGINT;
```

### 완료 기준 대조

| 완료 기준 | 어디서 확인했나 |
|---|---|
| 정산 전·취소는 `null` | 단위 2건 + e2e 2건 (`OPEN` · `CANCELLED`), 통합 1건 |
| 정산된 실제 0은 `"0"` | 단위 `저장된 0 은 "0" 이다`, e2e 적중자 0명 케이스 |
| **기존 데이터 보충** | 통합 — 세 컬럼을 일부러 `null` 로 만든 뒤 `replay.run()` 으로 복구되는지 단언 |
| **재처리·replay 후 값 일치** | 통합 — 폴러 처리 → replay → 같은 값 |
| **금액 정밀도** | 단위·e2e — `9223372036854775807`(BIGINT 상한) · `9007199254740993`(2^53 초과) 문자열 보존 |
| 목록/단건 응답 | 단위·e2e — 두 경로를 실제로 호출해 세 필드 동등성 비교 |
| rake 는 전체 수수료 금액, 적중자 0명이면 전체 풀과 같을 수 있음 | DTO 설명 + 단위·통합·e2e 각 1건 |
| 배당 계산·지급 로직 미변경 | `settle.ts` 의 산식·`bet.update` 구간과 `claimFor` 경로 diff 없음. 기존 배당 벡터 테스트 전부 통과 |
| (추가) 오버플로 시 정산이 멈추지 않음 | 단위 2건 — 상한 초과는 세 칸을 비우고 상태 전이 계속, 상한 그 자체는 저장 |

### 보충(backfill) 을 어떻게 검증했나

별도 백필 스크립트를 만들지 않고 **`pnpm replay` 를 보충 경로로 쓰기로** 했다(계획서 §6). 그것이 실제로 되는지를 통합 테스트가 시험한다.

```ts
// 마이그레이션 직후의 과거 정산 행이 이 모양이다 — 정산은 끝났는데 세 칸만 비어 있다.
await prisma.bettingEvent.update({
  where: { id: eventRowId },
  data: { totalPool: null, winnerPool: null, rake: null },
});

await replay.run();

expect(evBackfilled.totalPool).toBe(10000n);   // 원장에서 다시 채워진다
```

`replay` 가 **폴러와 같은 핸들러**를 돌기 때문에 라이브 처리와 보충이 갈릴 수 없다. 규칙이 두 벌이 되지 않는 것이 스크립트를 만들지 않은 이유다.

---

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 보충(§2-4 의 A)을 실행하지 않았다 — 다만 **채울 대상이 확인되지 않는다**

마이그레이션은 nullable 컬럼 추가라 기존 행을 채우지 않는다. 그래서 이 변경 이전에 정산된 경기(A)는 세 칸이 비어 있다.

**그런데 A 에 해당하는 데이터를 찾지 못했다.** 개발 DB 실측 결과 정산 경기 2건이 전부 시드 행(A-2, 원장에 로그 없음)이고, `contracts/deployments/` 에 로컬 하드햇(`31337.json`)뿐이라 체인 유래 정산 데이터가 쌓인 곳을 확인할 수 없었다. 티켓도 배포 대상·목표 릴리스가 미정이다.

**그래서 이것은 지금 막힌 일이 아니라 조건부 절차다.** 체인 유래 정산 경기가 쌓인 DB 가 나타나면 그때 아래를 돌린다.

```
pnpm migrate → pnpm generate → 배포 → pnpm replay → (로컬은) pnpm seed
```

돌릴 때 확인할 것 셋:

- **replay 는 프로젝션 전체를 재구축한다.** 컬럼 셋을 채우자고 도는 범위치고 넓다
- **`pnpm seed` 로 만든 이벤트는 replay 가 지울 수 있다.** 시드는 `chain_events` 를 만들지 않으므로, 베팅이 붙지 않은 시드 행은 참여 없는 행으로 분류되어 삭제되고 원장에 로그가 없어 복구되지 않는다. 베팅이 붙어 있으면 살아남는다 — **데이터 상태에 따라 갈린다.** 로컬은 replay 후 `pnpm seed` 를 다시 돌리는 편이 안전하다
- **원장에 `EventSettled` 로그가 없는 구간은 replay 로도 못 채운다.** 로컬 체인을 재기동해 원장이 끊긴 경우다. 그런 경기는 `null` 로 남는다 — 추정값으로 메우지 않는다

> 🔎 **개발 DB(5442) 실측 — 여기서는 replay 로 채워지는 것이 없다.**
>
> ```
> seed-1 CLOSED   seed-2 CLOSED   seed-3 SETTLED   seed-4 CANCELLED   seed-407 SETTLED
> ```
>
> `betting_events` 5행이 **전부 시드 행**이고 각각 베팅이 1건씩 붙어 있어 replay 가 지우지는 않는다. 다만 `chain_events` 의 `EventSettled` 3건은 **이 경기들의 로그가 아니다**(체인 유래 행은 이미 사라지고 로그만 남아 있다). 그래서 `SETTLED` 두 건은 replay 를 돌려도 계속 `null` 이다.
>
> **보충이 의미를 갖는 것은 체인 유래 정산 경기가 있는 DB 뿐이다.** 로컬에서 근거 표에 값이 뜨는 것을 보려면 replay 가 아니라 **모의 체인으로 정산을 태우는 편이 빠르다.**

**팀원 로컬에서는 replay 가 의무가 아니다.** 마이그레이션은 `pnpm dev` 앞의 `db-sync.mts` 가 자동으로 적용하고(S15P21A503-272), 새로 정산되는 건은 자동으로 채워진다. 과거 데이터까지 보고 싶은 사람만 돌리면 된다.

> 📌 **정리 — 지금 이것이 사용자에게 미치는 영향은 없다.** 서비스가 미출시이고 A 에 해당하는 실데이터가 확인되지 않는다. 최악이 *"팀 데모에서 과거 경기 세 칸이 비어 보인다"* 이고, 그때는 replay 를 돌리거나 새 경기를 하나 정산시키면 된다. **보충 경로가 실제로 동작한다는 것만 테스트로 고정해 두었다**(§4) — 필요해지는 날 확인 없이 쓸 수 있게.

### 5-2. 저장소만으로 확인되지 않은 것

- **배포 환경(dev·prod)에 정산 실데이터가 있는지 확인하지 못했다.** `contracts/deployments/` 에 `31337.json`(로컬 하드햇) 하나뿐이라 배포 환경 인덱서가 어느 체인을 보는지 판단할 근거가 없었다. 없으면 5-1 은 배포 환경에서 논점이 아니다
- 마이그레이션 자체는 배포 파이프라인이 처리한다 — `be/Dockerfile` 의 `migration` 스테이지가 API 컨테이너 교체 전에 `prisma migrate deploy` 를 돌린다

### 5-3. `BigInt` 오버플로 — 넓힌 만큼은 되돌렸고, 원래 있던 것은 남는다

§3-1 의 대가였다. §3-2 의 분기로 **이 티켓이 넓힌 부분은 막았다.**

| 상황 | 이 티켓 전 | 막지 않았다면 | **지금** |
|---|---|---|---|
| 승자 여럿, 각 배당은 작음 | 통과 | 멈춤 | **통과** (세 칸 `null` + `error` 로그) |
| 적중자 0명 (배당 쓰기 없음) | 통과 | 멈춤 | **통과** (같음) |
| 승자 한 명이 풀을 독식 | **멈춤** | 멈춤 | **멈춤** — 그대로 남는다 |

🔴 **마지막 줄이 남은 위험이다.** 승자가 풀을 독식하면 `payoutAmount ≈ netPool` 이 되어 `bet.update` 가 `BIGINT` 를 넘긴다. **이 티켓 이전부터 있던 것이고 이번 변경과 무관하다** — 그래서 여기서 건드리지 않았다.

넘기려면 관리자가 `maxBet` 에 4.6 × 10^18 규모를 넣어야 한다. `bigint-range.ts` 의 가드가 `MAX_BIGINT` 까지만 막고 있어 **입력 자체는 가능하다.** 근본적으로 막는 자리는 **`maxBet` 입구**(이벤트 생성 검증)인데, 참여자 수에 상한이 없어 *"얼마 이하면 안전한가"* 에 원칙적인 답이 없다. 별도 판단이 필요한 사안이라 이 티켓에서 정하지 않았다.

### 5-4. 범위 밖으로 남긴 것

- **FE 화면 구현** — [S15P21A503-344](https://ssafy.atlassian.net/browse/S15P21A503-344) 의 산정 근거 표 표시는 FE 후속이다. FE 파서는 이미 세 필드를 읽고 있어 코드 변경 없이 값이 붙는다
- **`be/prisma/seed.ts` 에 세 값 채우기** — 시드는 베팅을 만들지 않아 시드 경기가 `GET /me/claims` 에 나오지 않는다. 넣어도 볼 화면이 없어 넣지 않았다. 테스트에서 필요할 때만 픽스처로 심는다
- **`be/test/replay.integration-spec.ts`** — 전부 `it.todo` 인 인계 대기 상태다(S15P21A503-307 에서 검증 대상이 사라짐). 이번 작업이 되살리지 않았다. replay 의 실질적 검증은 `settle.integration-spec.ts` 가 하고 있다
- 이번 변경과 무관한 `contracts/deployments/31337.json` 수정은 커밋에 포함하지 않는다
