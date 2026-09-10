# [S15P21A503-352] 인덱서 코어·replay — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `IDX-01~14` |
| **감사 대상** | `be/src/indexer/ (핸들러 제외)` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

감사를 마쳤습니다. 읽기만 했고 파일은 수정하지 않았습니다.

> **참고 (본 감사와 무관한 관측)** — 작업 중 `be/src/indexer/handlers/bet.ts` 의 `consumeReservation` 호출이 `// MUTATION` 으로 바뀌었다는 시스템 알림을 받았으나, 디스크 실제 내용과 `git diff --stat`(테스트 3파일만 변경) 모두 그 변경이 **없음**을 확인했습니다. 본 보고서는 `develop`(6b17096) 기준입니다.

---

# A. 발견 사항

---

### [IDX-01] 🔴 replay 는 잔액 4칸·예약 2칸을 **재구축하지 못한다** — ADR-0002 의 "원장만으로 재구축" 이 잔액 전면에서 성립하지 않는다

**위치** `be/src/indexer/handlers/index.ts:57-72` (`resetProjections`) · `be/src/indexer/replay/replay.service.ts:76-104` · `docs/adr/0002-indexer-single-writer.md` §결과 · `be/src/indexer/replay/README.md`

**문제**
`resetProjections` 가 비우는 것은 `betting_options`(전부)와 `betting_events`(참여·AI 없는 행)뿐이다. 잔액과 예약을 담은 칸은 **하나도 비우지 않는다.**

```ts
// handlers/index.ts:57-72
await tx.bettingOption.deleteMany({});
await tx.bettingEvent.deleteMany({
  where: { bets: { none: {} }, aiContents: { none: {} } },
});
```

그런데 -355 이후 **잔액이 실제로 움직이는 자리가 인덱서 핸들러 안으로 들어왔다**(`docs/result/backend/S15P21A503-354-…policy.md:227-228` 의 "(신규)" 두 줄). 즉 잔액은 이제 "인덱서가 쓰는 값" 인데 **원장에서 파생되지 않는다.**

**근거 — 잔액을 건드리는 각 핸들러와 그 게이트**

| 핸들러 | 잔액 변경 | 게이트 | 게이트가 담긴 테이블 | replay 가 비우나 |
|---|---|---|---|---|
| `bet.ts:118-133` | `consumeReservation` (hard↓·hardReserved↓) | `bet.status === CONFIRMED && sameLog → return` | `bets` | ❌ |
| `bet.ts:211-213` | `releaseReservation` | `bet.status === REJECTED → return` | `bets` | ❌ |
| `claim.ts:114-125,152-155` | `hardBalance += args.amount` | `bet.updateMany({ claimedAt: null })` → 0건이면 return | `bets` | ❌ |
| `withdraw.ts:104-131` | `consumeReservation` | `point_transactions.status = REQUESTED` | `point_transactions` | ❌ |
| `transfer.ts:105-109` | 없음 | 좌표 유니크 | `point_transactions` | ❌ |
| `mileage.ts:56` | `mileageBalance +=` | 기존 `mileage_grants` 행 | `mileage_grants` | ❌ |

**두 배가 되는가 — 아니다. 다만 그 안전성은 "우연" 에 가깝다.**
증분 핸들러가 두 번 돌아도 잔액이 두 배가 되지 않는 이유는, 잔액을 지키는 게이트가 **전부 replay 가 손대지 않는 테이블에 있기 때문**이다. 잔액도 안 지우고 게이트도 안 지우므로 균형이 맞는다. 하지만 이 성질은 `resetProjections` 어디에도 적혀 있지 않다 — 누군가 *"bets 도 제대로 재구축하자"* 며 목록을 넓히는 순간 **모든 `Claimed`·`Refunded` 의 `hardBalance` 증액이 두 번 반영된다.** 예외는 나지 않는다.

**접수 예약은 재현 불가능하다 (파일로 확인)**
`bets.reservedSoft`·`reservedHard` 와 `users.softReserved`·`hardReserved` 를 쓰는 곳은 `src/balance/ledger.ts` 의 `reserveForBet`(:340)·`reserveForWithdraw`(:392)뿐이고, 그 호출자는 **API(`bets.service.ts`·`withdrawals.service.ts`)다.** 체인 로그에 대응물이 없다. replay 는 이 값을 **지우지도, 만들지도 않는다** — 그래서 "replay 후 예약 집계가 어떻게 되는가" 의 답은 **"replay 전과 정확히 같다"** 이고, 이미 어긋나 있었다면 replay 는 그것을 고치지 못한다. 회계 불변식 I4·I5(`-354` 문서 :190-191)는 replay 의 검증 대상이 아니다.

**Soft 도 마찬가지다.** `users.softBalance` 를 올리는 곳은 `ledger.ts:142 grantSoft` 하나이고 호출자는 결제 검증 경로(-356)다. `HANDLERS` 에 대응 항목이 없다. **replay 후 Soft 가 사라지지는 않는다** (지우지 않으므로) — 하지만 `hardBalance` 도 마찬가지로 사라지지 않는다. 그 이유가 중요하다: 민팅 확정으로 Hard 를 올리는 `confirmToHard`(:209)의 호출자는 `MintFinalityService`(:229)이고 **이것은 `ProjectionHandler` 가 아니라 스케줄러다.** `HANDLERS` 에 없으므로 replay 경로에 아예 존재하지 않는다.

**영향 범위**
운영 사고 시 *"프로젝션 망가졌으니 `pnpm replay` 돌리자"* 라는 판단이 문서(ADR-0002 §결과, ARCHITECTURE.md:44-46, replay/README.md)에 근거해 내려질 수 있다. 실제로는 **잔액·예약이 하나도 복구되지 않고**, 그 사실이 로그에도 `ReplayResult` 에도 나타나지 않는다(`total/applied/skipped/kept` 넷 다 잔액과 무관). 조용히 "다 고쳤다" 로 보인다.

**수정 방향** (최소 변경 순)
1. `resetProjections` 의 JSDoc 과 `replay/README.md` 에 *"잔액 4칸·예약 2칸은 replay 의 범위 밖이다 — 지우지도 만들지도 않는다"* 를 명시하고, **`resetProjections` 의 목록을 넓히면 `Claimed` 증액이 이중 반영된다**는 경고를 함께 둔다. (ADR-0002 §제약이 -263 때 그랬듯 ADR-0009 후속 제약을 추가)
2. `ReplayResult` 에 잔액을 손대지 않았음을 드러내는 필드나, 최소한 `run()` 종료 로그에 한 줄을 넣는다.
3. (선택) 잔액 재구축이 실제로 필요하면 그것은 replay 가 아니라 **대사(reconciliation) 스크립트**의 일이다 — `I7: hardBalance = balanceOf(지갑)` 이 이미 체인 기준을 정의해 두었다.

**확인 수준** 파일로 확인 (`resetProjections` 본문, 6개 핸들러 전부, `ledger.ts` 호출자 전수 검색).

---

### [IDX-02] 🔴 커서가 항상 0 에서 시작한다 — Amoy 이관(-365)으로 "느림" 이 아니라 "동작 불가" 가 된다

**위치** `be/src/indexer/indexer.service.ts:156` · `be/.env.example:109-123` · `contracts/deployments/31337.json:8,?`

**재판정 근거 (다른 에이전트의 확정 사실 2에 대한 판정)**

```ts
// indexer.service.ts:156
const cursor = byKey.get(cursorKey) ?? 0n;
```

`contracts/deployments/<chainId>.json` 에 `deploymentBlock` 이 **이미 기록돼 있다**(31337.json: PointToken 1, PredictionMarket 2). 그런데 `be/src` 전체를 검색해도 그 파일을 읽는 코드는 **없다**(spec 주석에서 언급만 됨). 커서 초기값은 무조건 0 이다.

로컬 Hardhat(높이 ~수십)에서는 무해하다. **Amoy(80002)는 다르다.**

- `.env.example:109-111` 이 *"아래 값만 바꾸고 코드는 건드리지 않는다"* 라고 적어 두었는데, **시작 블록을 지정할 환경변수가 없다.**
- `INDEXER_BATCH_BLOCKS` 기본 500 (`env.schema.ts:43`), `INDEXER_POLL_MS` 기본 3000 (:41).
- Amoy 현재 높이를 3천만 블록으로 잡으면 30,000,000 / 500 = **6만 틱 × 3초 ≈ 50시간** 의 공회전. 그 동안 실제 이벤트는 하나도 반영되지 않는다.
- 게다가 매 틱이 공개 Amoy RPC 에 `eth_getLogs` 를 던진다(`rpc-chain.adapter.ts:231-235`). 6만 회의 빈 조회는 레이트리밋에 걸리고, 걸리면 [IDX-04] 의 경로로 조용히 멈춘다.

**영향 범위** Amoy 시연·통합 검증 전체. `.env` 만 바꾸면 된다는 문서의 약속이 깨진다.

**수정 방향** `INDEXER_START_BLOCK`(체인별) 환경변수를 `env.schema.ts` 에 추가하고 `planAddresses` 의 `?? 0n` 을 `?? BigInt(startBlock)` 으로 바꾸는 것이 가장 작다. `deployments/<chainId>.json` 을 런타임에 읽는 것은 `be` → `contracts` 경로 의존이 생기므로 권하지 않는다(주소도 이미 env 로 받고 있다). `.env.example` 의 Amoy 절에 그 값을 함께 적는다.

**확인 수준** 파일로 확인.

---

### [IDX-03] 🟠 replay 가 `chainId` 를 무시하고 원장 전체를 블록 번호로 전역 정렬한다 — 두 체인이 섞이면 순서가 무의미해진다

**위치** `be/src/indexer/replay/replay.service.ts:78-88`

```ts
const batch = await tx.chainEvent.findMany({
  orderBy: [{ blockNumber: 'asc' }, { logIndex: 'asc' }],
  skip: offset, take: batchSize,
});
```

`where` 가 없다. `total` 도 `this.prisma.chainEvent.count()` (:60) — 역시 필터 없음.

**문제** 폴러는 커서 키가 `${chainId}:${address}`(`indexer.service.ts:75`)라 **체인을 구분한다.** replay 는 구분하지 않는다. 같은 DB 로 로컬(31337) 검증을 하다가 Amoy(80002) 로 전환하면 원장에 두 체인의 이벤트가 공존하고, 31337 의 블록 12 와 80002 의 블록 30,000,000 이 **같은 축에서 정렬**된다. 순서가 의미를 잃고, `resetProjections` 는 두 체인의 프로젝션을 함께 지운 뒤 뒤섞인 순서로 재생한다.

`ChainEvent` 의 인덱스 `@@index([blockNumber, logIndex])`(`schema.prisma:46`)에도 `chainId` 가 없어 이 정렬은 애초에 체인 단위를 상정하지 않았다.

**영향 범위** -365 Amoy 이관. 개발 DB 를 재사용하는 순간 재현된다.

**수정 방향** `ReplayService.run()` 이 `CHAIN_ID` 를 받아 `where: { chainId }` 를 걸고, `orderBy` 앞에 `chainId` 를 두거나 최소한 `count` 와 `findMany` 의 필터를 일치시킨다. `ReplayModule` 은 이미 `ConfigModule` 을 임포트하므로(`replay.module.ts:19-22`) 주입 비용이 없다.

**확인 수준** 파일로 확인.

---

### [IDX-04] 🟠 독약 이벤트에 탈출 수단이 없고, 인덱서가 멈춘 것을 밖에서 알 방법이 없다

**위치** `be/src/indexer/indexer.service.ts:109-128` · `indexer.scheduler.ts:58-68` · `be/src/common/health/health.controller.ts:29-36`

**문제 (세 겹)**

1. **탈출 수단 없음.** `tick()` 은 이벤트 루프 전체를 하나의 `$transaction` 으로 감싼다(:109). 어떤 이벤트 하나에서 핸들러가 던지면 **원장 적재·프로젝션·커서 전진이 전부 롤백**되고, 다음 틱이 같은 구간을 다시 읽어 같은 지점에서 또 던진다. 건너뛰기·격리·데드레터가 하나도 없다. `indexer.integration-spec.ts` 의 `'핸들러가 던지면 …함께 롤백된다'` 가 이 경로를 **정상 동작으로 잠가 두었다** — 원자성 자체는 옳지만 무한 루프의 출구는 없다.
2. **스케줄러가 로그만 남긴다.** `safeTick`(:62-68)은 `logger.error` 한 줄 뒤 루프를 유지한다. 재시도 백오프도, 연속 실패 카운터도, 경보도 없다. 확정 사실 1(`deployedChecks` 의 거부 프로미스 영구 캐시)이 정확히 이 경로로 들어온다 — `eth_getCode` 한 번 실패 → 모든 틱이 같은 거부 → **커서 영구 정지 + 3초마다 같은 에러 로그.**
3. **밖에서 보이지 않는다.** `health.controller.ts` 는 `SELECT 1` 만 한다. `indexer_cursors.lastProcessedBlock`, `updatedAt`, 체인 머리와의 지연, 마지막 성공 틱 시각 — **아무것도 노출하지 않는다.** 로드밸런서·모니터링은 인덱서가 며칠 멈춰 있어도 `{ db: 'ok' }` 를 받는다.

`common/bigint-range.ts:34-37` 이 이 실패 모드를 이미 문장으로 적어 두었다: *"인덱서는 적재·핸들러·커서 갱신이 한 트랜잭션이라 거기서 실패하면 **커서가 전진하지 못하고 조용히 멈춘다.**"* — 그런데 그 "조용히" 를 깨는 장치가 아직 없다.

**수정 방향** (작은 것부터)
- `IndexerScheduler` 에 연속 실패 카운터를 두고 N회 초과 시 `logger.error` 를 `fatal` 수준으로 올리거나 프로세스 종료 코드로 알린다.
- `health.controller.ts` 에 `indexer_cursors` 의 `updatedAt` 최댓값(또는 주소별 지연)을 한 줄 추가한다. `PrismaService` 를 이미 주입받고 있어 추가 의존이 없다.
- `RpcChainAdapter.deployedChecks` 는 거부 시 캐시에서 제거해야 한다(확정 사실 1, 어댑터 담당 몫).
- 독약 격리(예: `chain_events` 에 처리 실패 표시 후 건너뛰기)는 범위가 크므로 **지금은 권하지 않는다** — 원자성을 깨뜨린다. 대신 위 두 가지로 "보이게" 만드는 것이 우선이다.

**확인 수준** 파일로 확인.

---

### [IDX-05] 🟠 replay 는 `EventCreated` 를 건너뛰는 순간 **파괴적**이 된다 — 폴러에서는 무해한 스킵이 replay 에서는 영구 소실

**위치** `be/src/indexer/handlers/index.ts:58` · `handlers/event-created.ts:56-100`

**문제**
`resetProjections` 의 첫 줄은 조건 없는 전삭제다.

```ts
await tx.bettingOption.deleteMany({});   // 조건 없음 — 참여가 붙은 이벤트의 선택지까지 전부
```

선택지가 되살아나는 유일한 경로는 `handleEventCreated` 의 `bettingOption.upsert`(`event-created.ts:141-148`)뿐인데, 그 함수는 **네 지점에서 조용히 `return`** 한다.

| 스킵 지점 | 조건 |
|---|---|
| :51-55 | args 파싱 실패 |
| :58-66 | `pending_event_metadata` 에 해당 `metadataHash` 없음 |
| :68-74 | `labels` 가 JSON 문자열 배열이 아님 |
| :81-92 | `computeMetadataHash` 재계산 불일치 |
| :96-103 | `optionCount` 불일치 |

폴러 시점의 스킵은 무해하다 — 주석이 *"영구 실패가 아니므로 원인이 해소된 뒤 replay 로 되살린다"*(:59-60)라고 적었다. **replay 시점의 스킵은 정반대다.** 이미 지운 뒤라 되살릴 것이 없다.

- 참여가 있는 이벤트: `betting_events` 행은 남지만 **선택지(팀명 라벨)가 통째로 사라진다.** 화면에서 "두산 베어스" 가 없어진다.
- 참여도 AI 콘텐츠도 없는 이벤트: `betting_events` 행까지 삭제된 뒤 재생성되지 않아 **영구 소실**. 이어지는 `EventSettled`·`EventCancelled`·`Claimed` 도 `bettingEvent` 를 못 찾아 연쇄로 건너뛴다(`settle.ts`·`claim.ts:98-104`).

**완화 요인 (파일로 확인)** `pending_event_metadata` 는 어디서도 삭제되지 않는다 — 쓰기는 `betting-events.service.ts:886` 의 `create` 하나뿐이다. 그래서 정상 경로에서는 라벨이 복구된다. 하지만 **이 안전성은 문서화되지 않은 암묵적 의존**이고, 대기 줄 정리 배치가 언젠가 생기면 조용히 무너진다.

**영향 범위** replay 를 실제로 돌리는 순간. `ReplayResult.kept` 는 "못 지운 행" 만 세고, **"지웠는데 되살리지 못한 행"** 은 세지 않는다.

**수정 방향**
1. `resetProjections` 가 삭제 전 `bettingEvent.count()` 를 세고, replay 종료 시 재생성 수와 비교해 **손실 건수를 `ReplayResult` 에 담는다.** `kept` 의 짝이 되는 값이다.
2. `pending_event_metadata` 모델 주석에 *"삭제하면 replay 가 라벨을 복구하지 못한다"* 를 한 줄 적는다.

**확인 수준** 파일로 확인 (`pendingEventMetadata` 전수 검색: 읽기 2·쓰기 1, 삭제 0).

---

### [IDX-06] 🟡 `onModuleDestroy` 가 진행 중인 틱을 기다리지 못하는 경우가 있다 — 재진입 가드와 `inFlight` 의 층이 어긋난다

**위치** `be/src/indexer/indexer.scheduler.ts:41-43,50-53` · `indexer.service.ts:84-86` · (같은 결함) `mint-finality.scheduler.ts:48-50`

```ts
// scheduler:41-43
this.timer = setInterval(() => { this.inFlight = this.safeTick(); }, ms);
// service:84-86
if (this.running) return;   // ← 즉시 resolve 되는 프로미스를 돌려준다
```

**문제** 재진입 가드가 **서비스 안**에 있어서, 겹친 호출의 `tick()` 은 **즉시 resolve 되는 프로미스**를 돌려준다. 스케줄러는 그것으로 `inFlight` 를 **덮어쓴다.**

시나리오: 틱 A 가 t=0 에 시작해 10초 걸린다 → t=3s 인터벌 발화 → `running===true` 로 즉시 반환 → `inFlight` = 이미 완료된 프로미스 → t=4s 종료 신호 → `onModuleDestroy` 가 그 완료된 프로미스를 await 하고 즉시 통과 → **A 의 `$transaction`(timeout 60초)이 열린 채로 `PrismaService` 가 연결을 끊는다.**

`indexer.scheduler.spec.ts` 의 `'종료할 때 진행 중인 틱이 끝나기를 기다린다'` 는 틱을 하나만 만들어 이 경우를 통과시킨다. `MintFinalityScheduler` 는 가드가 `safeTick` 안(:73)에 있지만 `inFlight` 를 덮어쓰는 구조는 동일해 같은 결함이 있다.

**영향 범위** 배포·재시작 때마다. 롤백되므로 데이터 손상은 아니지만, `Prisma` 연결 강제 종료 로그와 미완 트랜잭션이 남는다.

**수정 방향** 겹친 호출일 때 **직전 `inFlight` 를 유지**하면 된다.

```ts
this.timer = setInterval(() => {
  if (this.busy) return;              // 스케줄러 층에 가드를 둔다
  this.busy = true;
  this.inFlight = this.safeTick().finally(() => { this.busy = false; });
}, ms);
```
서비스 쪽 `running` 가드는 `indexer-invariants.integration-spec.ts` 가 잠근 계약이므로 **그대로 둔다.**

**확인 수준** 파일로 확인 + 코드 추적(런타임 재현은 하지 않음).

---

### [IDX-07] 🟡 `args.ts` 에 int64·Date 범위 가드가 없어 로그 값 하나가 인덱서를 영구 정지시킬 수 있다

**위치** `be/src/indexer/handlers/args.ts:27-35`(`decimal`), `:83-86`(`secondsToDate`) · 대비: `be/src/common/bigint-range.ts:34-37`

**문제** `decimal()` 은 `/^\d+$/` 만 보고 `BigInt` 로 넘긴다. 상한 검사가 없다.

```ts
function decimal(args, key): bigint {
  if (!/^\d+$/.test(value)) throw new ArgsError(...);
  return BigInt(value);          // ← int64 범위 검사 없음
}
```

이 값이 그대로 `BIGINT` 컬럼에 들어간다: `EventCreated.minBet/maxBet` → `betting_events`, `Claimed.amount` → `users.hardBalance` 증분(`claim.ts:154`), `EventSettled` 산출 `payoutAmount` → `bets`(`settle.ts:119-122`). uint256 이 int64 를 넘으면 **Postgres 가 던지고 → 핸들러가 던지고 → 틱 전체 롤백 → 다음 틱에 같은 이벤트로 또 던진다.** [IDX-04] 의 무한 루프다.

`secondsToDate`(:83-86)도 같다. `Number(seconds) * 1000` 이 `8.64e15` 를 넘으면 `Invalid Date` 가 되고 Prisma 가 거부한다.

`bigint-range.ts` 는 이 실패 모드를 정확히 알고 있고, 방어를 **API 입구**(`betting-events.service.ts:29`)에 두었다. 즉 **컨트랙트를 우리 API 로만 호출한다는 전제**에 안전성이 걸려 있다. ADR-0006 이 관리자 직접 전송을 인정하고, ADR-0009 §결과가 *"사용자가 컨트랙트를 직접 호출하면 DB 예약을 우회한다"* 를 이미 감수하고 있으므로 그 전제는 절대적이지 않다.

**영향 범위** 정상 운영에서는 발생하지 않는다(PointToken 은 폐쇄형, 민팅은 백엔드 전용). 다만 실현되면 **탈출 불가**이고, 방어가 파서 한 곳에 두 줄이면 끝난다.

**수정 방향** `decimal()` 에 `MAX_BIGINT` 상한, `secondsToDate` 에 유효 Date 검사를 추가하고 **`ArgsError` 로 던진다** — `attempt()` 가 `ParseResult` 로 바꿔 주므로 핸들러가 `warn` 후 건너뛴다. 파서의 기존 설계(`args.ts:9-11` 머리말: *"예외를 던지지 않고 실패 사유를 값으로 반환하여 인덱서 커서의 지속적 롤백을 방지"*)와 정확히 같은 의도다. `depcruise` 의 모듈 경계상 `common/bigint-range.ts` 는 `indexer` 에서 임포트 가능하다(`common` 은 공용 계층).

**확인 수준** 파일로 확인. 실제 초과값 로그를 만들어 재현하지는 않음(읽기 전용).

---

### [IDX-08] 🟡 `replay.integration-spec.ts` 가 전부 `it.todo` — replay 의 핵심 불변식 다섯 개가 잠기지 않았다

**위치** `be/test/replay.integration-spec.ts:20-27`

여섯 항목 전부 `it.todo` 다. `-263` 결과 문서(:208)가 *"이제 핸들러가 4개 있어 되살릴 수 있는데 이 티켓의 범위가 아니다"* 라고 미룬 그대로다.

**부분 완화 (파일로 확인)** `be/test/bet-confirm-reject.integration-spec.ts:485-546` 이 `ReplayService` 를 실제로 주입해 **멱등성 4건**(잔액 불변·상태 불변·두 번 실행·좌표 불변)을 잠갔다. 따라서 *"replay 를 두 번 돌려도 결과가 같다"* 는 사실상 검증돼 있다.

**여전히 비어 있는 것**

| 불변식 | 상태 |
|---|---|
| 커서를 건드리지 않는다 | ❌ 없음 — replay/README 의 핵심 주장인데 단정이 하나도 없다 |
| 원장이 블록 역순으로 쌓여 있어도 블록 순서대로 재생한다 | ❌ 없음 — `orderBy` 를 지워도 통과할 것이다 (폴러가 만든 원장은 이미 정렬돼 있어 잡히지 않는다) |
| 프로젝션을 지우고 replay 하면 폴러 결과와 같아진다 | ❌ 없음 |
| 핸들러가 없는 이벤트는 건너뛴다 (`skipped`) | ❌ 없음 (`indexer.integration-spec.ts` 는 원장 적재만 본다) |
| `ReplayResult.kept` | ❌ 없음 (주석 안에만 존재, 실행되지 않음) |
| **예약 2칸·Soft 를 replay 가 어떻게 두는가** | ❌ 없음 — `balanceOf()`(:236-242)가 `availableForBet` **파생값**만 보므로 네 칸이 짝으로 어긋나면 상쇄돼 통과한다 |

**수정 방향** 최소한 **커서 불변**과 **역순 원장 정렬** 두 건은 되살릴 가치가 크다. 후자는 `chain_events` 를 블록 역순으로 직접 INSERT 하는 트릭(파일 :15-16 이 기법을 이미 적어 두었다)으로 `orderBy` 삭제를 잡는다. 예약 칸 단정은 `balanceOf()` 대신 `BALANCE_SELECT` 네 칸과 `bets.reservedSoft/Hard` 를 각각 본다.

**확인 수준** 파일로 확인.

---

### [IDX-09] 🟡 replay 실행 중 운영 인스턴스의 폴러를 막는 장치가 없다

**위치** `be/src/indexer/replay/README.md:12-14` · `replay.module.ts` · `replay.service.ts:60,66`

**문제** README 는 *"`AppModule` 을 쓰면 스케줄러가 같이 살아나 재구축 도중 폴러가 같은 테이블에 쓴다"* 며 `ReplayModule` 을 분리한 이유를 적었다. **그 분리가 막는 것은 replay 프로세스 자신의 스케줄러뿐이다.** 별도로 떠 있는 운영 API 서버의 `IndexerScheduler` 는 그대로 돈다.

`ReplayModule`(:18-25)은 `PrismaModule` + `ConfigModule` 만 임포트하고 스케줄러를 등록하지 않는다 — **이 부분은 의도대로 맞다** (확인 완료).

부수 문제 둘:
- `total` 을 트랜잭션 **밖**에서 센다(:60). 그 뒤 트랜잭션 안에서 `skip/take` 로 `total` 개만 읽으므로, 사이에 폴러가 원장을 추가하면 **꼬리가 누락**된다.
- ADR-0002 §결과가 *"필요해지면 PostgreSQL advisory lock 을 쓴다"* 를 이미 예고했다. replay 가 바로 그 필요다.

**수정 방향** `run()` 시작에 `pg_try_advisory_xact_lock` 한 줄, 실패 시 명확한 에러로 종료. 또는 `total` 을 트랜잭션 안으로 옮기고(`tx.chainEvent.count()`) README 에 *"replay 전에 API 서버를 내려라"* 를 운영 절차로 못 박는다. 후자가 최소 변경이다.

**확인 수준** 파일로 확인.

---

### [IDX-10] 🟡 replay 의 5분 타임아웃 + OFFSET 페이지네이션이 원장 규모에 비례해 무너진다

**위치** `be/src/indexer/replay/replay.service.ts:76-88,101`

```ts
{ timeout: 5 * 60 * 1000, maxWait: 30 * 1000 }   // :101
skip: offset, take: batchSize                     // :81-82
```

주석(:100)이 *"기본 5 초로는 원장이 조금만 커져도 터진다"* 라며 5분으로 올렸다. 방향은 옳지만 **상한은 여전히 고정**이고, 그 안에서 도는 것은 `skip` 기반 OFFSET 페이지네이션이다 — 뒤 페이지일수록 Postgres 가 앞의 행을 다시 훑으므로 대략 O(n²)이다. 핸들러 하나당 DB 왕복이 2~5회(`claim.ts` 는 `findUnique`×3 + `updateMany` + `update` = 5회)이므로 원장 수만 건이면 5분을 넘긴다. 넘기면 **전체 롤백**이고 부분 진행이 없다(단일 트랜잭션 설계상 의도된 것).

**수정 방향** `skip/take` 를 `where: { id: { gt: lastId } }` 키셋 페이지네이션으로 바꾸면 O(n) 이 되고 코드 줄 수도 늘지 않는다. `ChainEvent.id` 가 `@id @default(autoincrement())` 이고 삽입 순서와 `(blockNumber, logIndex)` 순서가 폴러에서 일치하지만, [IDX-03] 처럼 정렬 기준이 다르면 어긋나므로 **`orderBy` 를 `[blockNumber, logIndex, id]` 로 고정한 뒤** 커서를 그 튜플로 잡아야 한다. 지금 규모(프로토타입)에서 급하지 않다면 **보고만 하고 두는 것**도 합리적이다.

**확인 수준** 파일로 확인 + 추정(실측 부하 테스트는 하지 않음).

---

### [IDX-11] 🔵 `args.spec.ts` 가 파서 9종 중 5종만 덮는다 — `Withdrawn` 포함 4종이 직접 검증되지 않는다

**위치** `be/src/indexer/handlers/args.spec.ts` (`describe` 6개: `parseEventCreated`×2 · `parseBetPlaced` · `parseBetRejected` · `parseEventSettled` · `parseEventCancelled`)

**빠진 것** `parseTransfer` · `parseClaimed` · `parseRefunded` · `parseWithdrawn`.

**완화** 셋 다 핸들러 스펙(`transfer.spec.ts`·`claim.spec.ts`·`withdraw.spec.ts`)에서 간접 실행되고, `be/test/fixtures/chain-events.integration-spec.ts:143,147` 이 **9종 전부**를 실제 ethers 인코딩→디코딩 왕복으로 대조한다(`'9종을 모두 덮는다 — 감시 목록과 개수가 같다'`). 그래서 "ethers `Result` 와 mock 픽스처 둘 다에서 동작하는가" 라는 질문의 답은 **예**다(파일로 확인).

**남는 구멍** 기존 5종에만 있는 **잘못된 입력 단정**(16진수 논스 거부·앞자리 0 정규화·상한 초과 거부)이 새 4종에는 없다. `parseWithdrawn` 의 `nonce` 정규화는 `point_transactions.nonce` 조회 열쇠(`withdraw.ts:109`)라 `parseBetPlaced` 와 **똑같이 중요한데** 그 단정이 없다.

**수정 방향** `parseWithdrawn` 에 대해 `parseBetPlaced` 의 논스 3건(문자열 반환·앞자리 0 제거·16진 거부)을 복제한다. 나머지는 우선순위가 낮다.

**확인 수준** 파일로 확인.

---

### [IDX-12] 🔵 두 주소의 커서가 어긋날 때의 순서 역전 — 문서가 알고 있지만 코드에 흔적이 없다

**위치** `be/src/indexer/indexer.service.ts:100-106,154-167` · `docs/ARCHITECTURE.md:66-69`

**사실 관계 (파일로 확인)**
- 틱 **안**의 정렬은 정확하다. `sortByBlockAndLogIndex`(:27-36)가 두 주소의 결과를 합쳐 `(blockNumber, logIndex)` 로 정렬하고, `logIndex` 는 EVM 에서 **블록 단위** 일련번호(`rpc-chain.adapter.ts:249 log.index`)이므로 전역 유일 순서가 된다.
- 두 커서는 같은 `safeHead`·같은 `batchBlocks` 로 계산되므로 둘 다 0 에서 출발하면 **항상 나란히 전진**한다. 어긋나는 유일한 경로는 **감시 주소를 나중에 추가**하는 것이고, `ARCHITECTURE.md:69` 가 그것을 명시적으로 적어 두었다(*"주소를 추가했다면 Replay 를 돌려야 합니다"*).
- `fromBlock > toBlock` 은 발생하지 않는다. `to` 는 `cursor < safeHead` 일 때만 값이 있고 그때 `to ≥ cursor + 1 = from` 이다.
- `safeHead <= 0n` 음수 처리도 정상(:92) — 다만 **조용히 return** 한다.

**남는 실질 위험 — 질문하신 "예치 `Transfer` 와 `BetPlaced` 의 순서"**
결론: **잔액이 달라지지 않는다.** `transfer.ts:63` 의 마켓↔사용자 전송 분기는 **아무 일도 하지 않는다** (주석: *"개별 도메인 핸들러에서 처리되므로 통과"*). 소각 분기도 비어 있고(:47-61), 민팅 분기만 좌표 유니크로 잠긴 연결 작업을 한다. 즉 `Transfer` 는 `BetPlaced` 와 순서 경합할 상태를 공유하지 않는다. 순서에 민감한 유일한 지점은 `findCharge` 의 **FIFO 폴백**(`transfer.ts:196-206`, `orderBy: createdAt asc`)인데 이것은 `point_transactions.createdAt` 기준이지 로그 순서 기준이 아니다.

**수정 방향** 코드 변경 불필요. 다만 `indexer.service.ts` 의 `planAddresses` 위에 *"주소 추가 시 커서가 어긋나 블록 간 순서가 폴러와 replay 에서 갈린다 — ARCHITECTURE.md 참조"* 한 줄이면 다음 사람이 문서까지 가지 않아도 된다. **보고만 하고 두는 것도 무방하다.**

**확인 수준** 파일로 확인.

---

### [IDX-13] 🔵 `kept` 경고가 트랜잭션 안에서 찍혀, 롤백돼도 로그에 남는다

**위치** `be/src/indexer/replay/replay.service.ts:70-75`

`logger.warn` 이 `$transaction` 콜백 안에 있다. 이후 어느 이벤트에서 던지면 전체가 롤백되지만 경고는 이미 출력됐다 — `replay.cli.ts:28-30` 의 *"트랜잭션이 롤백돼 프로젝션은 이전 상태 그대로다"* 와 나란히 놓이면 읽는 사람을 혼란시킨다. `kept` 카운트도 `run()` 의 반환값에는 도달하지 못한다(예외가 나가므로).

**수정 방향** `keptEventIds` 를 트랜잭션 밖 변수에 담고(이미 그렇게 돼 있다: `kept`) **경고 출력만 트랜잭션 뒤로** 옮긴다. 한 줄 이동.

**확인 수준** 파일로 확인.

---

### [IDX-14] 🔵 두 스케줄러의 기본 폴링 주기가 같아 `users` 행 잠금이 겹친다

**위치** `env.schema.ts:41,50` (`INDEXER_POLL_MS`·`MINT_FINALITY_POLL_MS` 둘 다 기본 3000) · `indexer.module.ts:22-27`

같은 모듈에서 함께 부팅되고 같은 주기로 발화한다. `IndexerService.tick` 의 `consumeReservation`(`ledger.ts:427`)과 `MintFinalityService` 의 `confirmToHard`(`ledger.ts:209`)가 **같은 `users` 행을 `UPDATE`** 한다. 다행히 `mint-finality.service.ts` 는 체인 조회(:178)를 트랜잭션 **밖**에서 하고 트랜잭션(:221)은 짧다 — 심각한 경합은 아니다. 다만 데드락이 나면 인덱서 틱이 던지고 [IDX-04] 경로로 들어간다.

**수정 방향** 없음. 관측 대상으로만 기록한다.

**확인 수준** 파일로 확인.

---

# B. 확인했으나 문제 없음

| 항목 | 확인 내용 |
|---|---|
| **한 트랜잭션 불변식** | `indexer.service.ts:109-128` 이 원장 적재·핸들러·커서 upsert 를 하나의 `$transaction` 으로 감싼다. `indexer.integration-spec.ts` 의 `'핸들러가 던지면 …함께 롤백된다'` 가 이를 잠갔다 |
| **Prisma 기본 5초 타임아웃** | 이미 명시적으로 덮여 있다 — 인덱서 `{ timeout: 60_000, maxWait: 10_000 }`(:127), replay `{ timeout: 300_000, maxWait: 30_000 }`(:101). 지적하신 기본값 문제는 **해당 없음** |
| **멱등성 — 원장** | `chain_events @@unique([chainId, txHash, logIndex])`(`schema.prisma:44`) + `createMany({ skipDuplicates: true })`(:183-197) + `count > 0` 로 핸들러 재호출 차단. 재시작 시 같은 구간을 다시 읽어도 **핸들러가 두 번 불리지 않는다**(`'원장은 append-only'` 테스트가 잠금) |
| **커서 — 주소별 키** | `${chainId}:${address.toLowerCase()}`(:75). 대소문자·체인 분리 정상. 통합 테스트 3건이 독립 전진을 잠금 |
| **배치 상한 · 확정 머리** | `bigintMin(cursor + batch, safeHead)`(:165). `indexer-invariants.integration-spec.ts` 가 `min`→`max` 변형까지 잡는 정확값 단정을 가지고 있다 |
| **`fromBlock > toBlock`** | 구조적으로 불가능 (IDX-12 참조) |
| **`safeHead` 음수** | `if (safeHead <= 0n) return`(:92)로 처리. 테스트 `'확정 블록 수만큼 뒤에서 따라간다'` 가 잠금 |
| **모르는 이벤트** | `const handler = HANDLERS[event.eventName]; if (handler) await handler(...)`(:115-116) — 원장에만 쌓고 넘어간다. `'던지는 핸들러를 걷어낸 뒤에는 정상으로 돌아온다'` 가 잠금. replay 도 같다(`replay.service.ts:90-94`, `skipped` 로 집계) |
| **`NODE_ENV` 게이트** | 두 스케줄러 모두 `if (NODE_ENV === 'test') return`. `'NODE_ENV=test 이면 아예 시작하지 않는다'` 가 잠금 |
| **`ReplayModule` 이 스케줄러를 안 띄우는가** | ✅ `PrismaModule` + `ConfigModule` 만 임포트, `providers: [ReplayService]`. `IndexerModule` 을 끌어오지 않는다 |
| **CLI 종료 코드** | `process.exitCode = 1` + `app.close()`(`replay.cli.ts:25-33`). 부분 실패는 단일 트랜잭션이라 구조적으로 없다 |
| **replay 가 커서를 건드리지 않는가** | ✅ `replay.service.ts` 전체에 `indexerCursor` 참조 없음. 다만 테스트가 없다(IDX-08) |
| **`resetProjections` ↔ FK 정합** | `betting_events` 를 참조하는 FK 는 정확히 셋 — `ai_contents`(SET NULL) · `betting_options`(RESTRICT) · `bets`(RESTRICT). 마이그레이션에서 확인. 자식 먼저 삭제 → 참여·AI 없는 행만 삭제 순서가 **정확하다.** `event_finalization_requests` 는 `chainEventId`(문자열)로 결합하고 FK 가 없어 삭제·재생성에 안전하다 |
| **args 파서 — ethers v6 Result 대응** | `toJsonSafeArgs`(`rpc-chain.adapter.ts:52-65`)가 `bigint → 10진 문자열` 로 정규화하고, `chain.port.ts:27-32` 가 그 규약을 문서화했다. `uint8` 도 ethers 가 bigint 로 주므로 폭 무관하게 동일 처리. 주소는 체크섬으로 오고 `address()`(`args.ts:52-63`)가 `getAddress().toLowerCase()` 한다 |
| **args 파서 — 실패 방식** | `ArgsError` → `attempt()` → `ParseResult` 로 값 반환. **던지지 않는다.** 9개 핸들러 전부 `if (!parsed.ok) { warn; return; }` 로 시작한다 — 파싱 실패가 인덱서를 멈추지 않는다 (IDX-07 의 두 예외 제외) |
| **replay 이중 지급** | 6개 잔액 핸들러 전부 게이트에 막힌다 (IDX-01 표). 실측 잠금은 `bet-confirm-reject.integration-spec.ts:485-546` |
| **마일리지 이중 지급** | `mileage.ts:56` 이 기존 `mileage_grants` 를 조회해 차집합만 지급. `mileage_grants` 는 replay 가 비우지 않으므로 안전 |

---

# C. 다른 영역에 넘길 의심점

| 대상 | 내용 |
|---|---|
| **어댑터 담당** | `RpcChainAdapter.deployedChecks`(`rpc-chain.adapter.ts:202,220-228)가 거부 프로미스를 캐시하는 문제 — 확정 사실 1. 수정은 어댑터 쪽이지만 **탈출 경로가 없다는 판정은 [IDX-04] 에 적었다** |
| **어댑터 담당** | `getEvents` 가 `eth_getLogs` 범위 분할을 하지 않는다(:231-235). Amoy 공개 RPC 의 범위·응답 크기 상한에 걸릴 수 있다 |
| **어댑터 담당** | `toJsonSafeArgs` 가 **최상위 bigint 만** 문자열화한다. 배열·튜플 인자를 가진 이벤트가 추가되면 중첩 bigint 가 그대로 남아 Prisma `Json` 직렬화에서 터진다. 현재 9종에는 해당 없음 |
| **도메인 핸들러 담당** | `settle.ts:119` 의 `payoutAmount = bet.amount * netPool / winnerPool` 이 int64 상한 검사 없이 BIGINT 컬럼에 쓰인다 (IDX-07 의 연장) |
| **finality 담당** | `MintFinalityService.confirmToHard` 가 `HANDLERS` 밖에 있어 **replay 경로에 존재하지 않는다.** Hard 잔액 복구가 필요할 때 replay 가 답이 아니라는 사실은 finality 문서에도 없다 |
| **인프라·운영** | `health.controller.ts` 에 인덱서 지연을 노출하는 결정 (IDX-04 3번) |
| **문서 담당** | ADR-0002 §제약이 -263 의 축소만 반영했다. **ADR-0009 이후의 축소(잔액·예약)가 빠져 있다** — IDX-01 의 수정 방향 1 |

---

# D. 부록 — replay 가 무엇을 지우고 무엇을 못 되살리는가

### D-1. replay 가 **비우는** 테이블

| 테이블 | 범위 | 되살리는 핸들러 | 실패 시 |
|---|---|---|---|
| `betting_options` | **전부** (조건 없음) | `handleEventCreated` 의 `upsert` (`event-created.ts:141-148`) | `pending_event_metadata` 가 없거나 해시가 어긋나면 **라벨 영구 소실** |
| `betting_events` | `bets` 0건 **AND** `ai_contents` 0건인 행만 | `handleEventCreated` 의 `upsert` (:117-140) | 위와 같은 조건에서 **행 자체 영구 소실** → 뒤따르는 `EventSettled`·`Claimed` 도 연쇄 스킵 |

### D-2. replay 가 **비우지 않는** 테이블 (= 손대지 않는다)

`users` · `bets` · `point_transactions` · `mileage_grants` · `raffle_*` · `tx_batches` · `pending_event_metadata` · `ai_contents` · `event_finalization_requests` · **`indexer_cursors`**(의도적, README:9-12) · **`chain_events`**(원장 불가침, ADR-0002)

### D-3. 🔴 **원장에서 재구축이 불가능한 데이터**

| 데이터 | 유일한 쓰기 지점 | 왜 원장에 없나 |
|---|---|---|
| `users.softBalance` | `ledger.ts:142 grantSoft` | **결제 검증(오프체인)이 준다.** 체인 로그가 없다 |
| `users.softReserved` | `ledger.ts:340 reserveForBet` | **접수 API 가 쓴다.** 체인 로그가 없다 |
| `users.hardReserved` | `ledger.ts:340 reserveForBet` · `:392 reserveForWithdraw` | 위와 같다 |
| `bets.reservedSoft` / `reservedHard` | 같은 두 함수 | 위와 같다 |
| `users.hardBalance` (충전분) | `ledger.ts:209 confirmToHard` ← **`MintFinalityService`** | 호출자가 스케줄러라 **`HANDLERS` 에 없다.** replay 경로에 존재하지 않는다 |
| `bets.signature` · `nonce` · `deadline` · `batchId` | 접수 API | 접수 원본. -263 이 명시적으로 재구축 대상에서 뺐다 |
| `betting_events.category` · `title` · `description` · `startsAt` · `createdBy` | `handleEventCreated` ← `pending_event_metadata` | 온체인 로그에는 `metadataHash` 만 있다. 대기 줄이 사라지면 끝 |
| `betting_options.label` | 같음 | 같음 |
| `ai_contents` · `raffle_*` · `mileage_grants` | 각 도메인 | DB 원본 |

### D-4. 결론 — **지금 replay 를 돌리면 무엇이 틀어지는가**

> **잔액과 예약은 하나도 틀어지지 않는다. 그리고 하나도 고쳐지지 않는다 — 그것이 문제다.**
> `resetProjections` 는 `betting_options`(전부)와 참여 없는 `betting_events` 만 비우고, `users` 의 네 칸도 `bets` 의 예약 두 칸도 `point_transactions` 도 손대지 않는다. 잔액을 올리고 내리는 여섯 핸들러는 전부 **replay 가 비우지 않는 테이블에 있는 게이트**(`bets.status`, `bets.claimedAt`, `point_transactions.status`, 좌표 유니크, `mileage_grants` 행)에 막혀 두 번째 실행에서 아무 일도 하지 않는다. 그래서 **두 배가 되지 않고, Soft 도 사라지지 않고, 예약 집계도 그대로 남는다.** 반대로 말하면 **잔액이 망가진 상태에서 replay 를 돌려도 원장이 그것을 되돌려 주지 못한다.** Soft 는 결제 검증이, 예약은 접수 API 가, 충전 Hard 는 `HANDLERS` 밖의 `MintFinalityService` 가 만든 값이라 원장에 짝이 아예 없기 때문이다. 즉 ADR-0002 의 *"프로젝션이 망가져도 원장만으로 재구축한다"* 는 -263 이 좁힌 범위(참여·AI 없는 행)에서 **다시 한 번 좁혀졌고**, 이번에는 **잔액·예약 전면**이 범위 밖으로 나갔는데 그 사실이 ADR 에도 README 에도 `ReplayResult` 에도 적혀 있지 않다. 실제로 틀어지는 것은 잔액이 아니라 **판단**이다 — 운영자가 문서를 믿고 replay 를 재구축 수단으로 쓰면, 아무것도 복구되지 않은 DB 를 "복구됐다" 고 판정하게 된다. 그리고 이 무해함은 구조적 보장이 아니라 `resetProjections` 의 두 줄이 좁게 유지되고 있다는 **우연**에 걸려 있다 — 누군가 *"bets 도 재구축하자"* 며 목록을 넓히는 순간 모든 `Claimed`·`Refunded` 의 `hardBalance` 증액이 두 번 반영되고, 그 위반은 예외를 던지지 않는다.

**당장 해야 할 최소 조치 두 가지**
1. `resetProjections` JSDoc + `replay/README.md` + ADR-0002 §제약에 **"잔액 4칸·예약 2칸은 replay 범위 밖" + "목록을 넓히면 Claimed 가 이중 반영된다"** 를 명시 ([IDX-01]).
2. `replay.integration-spec.ts` 의 `'커서를 건드리지 않는다'` 와 `'원장이 블록 역순으로 쌓여 있어도 블록 순서대로 재생한다'` 두 건 복원 ([IDX-08]).

---

## 실행하지 못한 검증
- 테스트·빌드·prisma 명령을 일절 실행하지 않았다(읽기 전용 지시). 따라서 **모든 판정은 코드·문서 읽기 기반**이며 런타임 재현은 없다.
- [IDX-02] 의 "50시간" 은 Amoy 실제 블록 높이를 3천만으로 가정한 **추정**이다. `contracts/deployments/80002.json` 이 아직 없어 실제 배포 블록을 확인할 수 없었다.
- [IDX-06] 의 종료 경합, [IDX-07] 의 int64 초과 독약, [IDX-10] 의 5분 타임아웃 초과는 모두 **코드 추적에 의한 판정**이고 실측하지 않았다.
- `it.todo` 외의 테스트가 실제로 통과하는지는 확인하지 않았다(현재 브랜치 `feature/…-360` 에 미커밋 테스트 변경 3파일이 있다).
