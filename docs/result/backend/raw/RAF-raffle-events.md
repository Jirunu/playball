# [S15P21A503-352] 응모(래플) — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `RAF-01~14` |
| **감사 대상** | `be/src/modules/raffle-events/` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

Audit complete. Here is the full report.

---

# 응모(래플) 모듈 전수 감사 — S15P21A503

감사 대상: `be/src/modules/raffle-events/**` 전체(컨트롤러 4 · 서비스 3 · spec 3 · DTO 12), e2e 5종, 관련 문서·ADR·스키마. 체크아웃 `6b17096`. **읽기 전용으로 수행했고 어떤 명령도 실행하지 않았다** — 테스트·린트 결과는 결과 문서에 적힌 것을 인용했을 뿐 재현하지 않았다.

---

## A. 발견 사항

### [RAF-01] `{id}`·`entryPrice` 에 BIGINT 범위 가드가 없다 — 잘못된 입력이 500 으로 나간다 🟠

**위치**
- `be/src/modules/raffle-events/dto/raffle-event-id.param.dto.ts:30`
- `be/src/modules/raffle-events/raffle-events.controller.ts:91,126` / `raffle-entries.controller.ts:68` / `admin-raffle-events.controller.ts:111`
- `be/src/modules/raffle-events/dto/create-raffle-event.request.dto.ts:105`

**문제** — `RaffleEventIdParamDto` 는 형식만 본다.

```ts
@Matches(/^[1-9]\d*$/, { message: 'id 는 앞자리 0 이 없는 양의 정수여야 합니다.' })
id!: string;
```

`99999999999999999999` 는 이 정규식을 통과하고 `BigInt(params.id)` 도 성공한다. 그대로 `prisma.raffleEvent.findUnique({ where: { id } })` 에 들어가면 PostgreSQL `BIGINT` 범위를 벗어나 드라이버가 던지고 **404 가 아니라 500** 이 나간다. 같은 파라미터를 쓰는 4개 엔드포인트가 전부 열려 있다(`GET /{id}`, `GET /{id}/result`, `POST /{id}/entries`, `POST /admin/raffle-events/{id}/draw`).

`entryPrice` 도 같다 — `@Matches(/^[1-9][0-9]*$/)` 에 상한이 없어서 25자리 문자열이 `BigInt` 로 변환돼 `BIGINT` 컬럼 INSERT 까지 간다.

**근거** — 이 저장소는 정확히 이 구멍을 위해 공용 상수를 만들어 두었다. `be/src/common/bigint-range.ts:8-20`:

> `99999999999999999999` 는 형식이 멀쩡해서 통과하고 `BigInt` 변환도 성공하는데 (…) **PostgreSQL `BIGINT` 범위를 벗어나 드라이버가 던지고 500 이 나간다.**

그리고 같은 파일 §"쓰는 곳" 표가 `id`→404, `amount`·`minBet`/`maxBet`→400 으로 응답 코드까지 정해 두었다. 실제 선례가 넷 있다 — `betting-events.service.ts:377` (`if (id > MAX_BIGINT) throw eventNotFound();`), `bets.service.ts:680`, `claims.service.ts:365`, `withdrawals.service.ts`. **응모 모듈만 `MAX_BIGINT` 를 import 하지 않는다** (grep 결과 0건).

**영향 범위** — 응모 5개 입력 지점. 잘못된 입력에 5xx 를 주면 `fe/src/app/api/client.ts` 가 `INTERNAL_ERROR` 를 공용 문구로 바꿔 화면이 무엇을 고쳐야 할지 알 수 없다(bigint-range.ts 주석의 근거 그대로).

**수정 방향** — `id` 4곳은 `BigInt` 변환 직후 `> MAX_BIGINT` 면 기존 404 `NOT_FOUND` 로, `entryPrice` 는 `createEvent` 의 `assertConsistent` 옆에서 400 `VALIDATION_FAILED` 로. 선례가 있으니 새 추상화는 필요 없다.

**확인 수준** — 가드 부재·선례는 **파일로 확인**. 실제 Postgres 가 던지는 SQLSTATE 는 **추정**(런타임 미실행) — 다만 `bigint-range.ts` 주석과 `-277`·`-306` 이 겪은 사건으로 기록돼 있다.

---

### [RAF-02] `/me/entries` 의 `raffleStatus` 만 파생 판정을 하지 않는다 — 마감된 이벤트가 영원히 `OPEN` 🟠

**위치** `be/src/modules/raffle-events/raffle-entries.service.ts:121-122`

```ts
raffleStatus: row.raffleEvent
  .status as MyRaffleEntryItemDto['raffleStatus'],
```

**문제** — 저장되는 값은 `OPEN` 과 `DRAWN` 뿐이다(`CLOSED` 는 파생 전용). 그런데 이 줄은 저장값을 **그대로 캐스팅해서** 내보낸다. 따라서 `/me/entries` 의 `raffleStatus` 는 **`CLOSED` 를 절대 내지 못한다** — 마감이 3일 지나 추첨을 기다리는 이벤트도 `OPEN` 으로 나간다.

같은 이벤트를 `GET /raffle-events/{id}` 로 보면 `CLOSED` 다. `raffle-events.service.ts:406-409` 가 파생 판정을 한다:

```ts
function deriveStatus(stored: string, closesAt: Date, now: Date): string {
  if (stored === OPEN && closesAt.getTime() <= now.getTime()) return CLOSED;
  return stored;
}
```

**두 엔드포인트가 같은 행에 다른 상태를 준다.** 프론트가 어느 쪽을 믿어야 하는지 계약이 없다.

**근거** — 계약 문서는 `CLOSED` 가 나온다고 약속한다. `dto/my-entries.response.dto.ts:49` 는 `enum: RAFFLE_EVENT_STATUSES`(3값)로 선언하고, `my-raffle-entries.controller.ts:45-46` 은

> **`isWinner` 는 3값이다.** 추첨 전(`OPEN`·`CLOSED`)에는 `false` 가 아니라 `null` 이다

라고 `CLOSED` 를 명시적으로 거론한다. `list-my-entries.query.dto.ts:14-16` 도 *"필요해지면 `raffleStatus` 축을 여는 쪽"* 이라며 이 필드를 필터 축 후보로 둔다 — 값 하나가 영원히 안 나오면 그 축은 처음부터 반쪽이다.

**e2e 가 이 결함을 정답으로 고정하고 있다.** `be/test/my-page-history.e2e-spec.ts:419-430`:

```ts
it('추첨 전이면 isWinner 가 false 가 아니라 null 이다', async () => {
  …
  expect(openRow?.raffleStatus).toBe('OPEN');
```

이 픽스처의 이벤트는 `closesAt = at(59) = 2026-09-08T01:59:00Z`(`my-page-history.e2e-spec.ts:264`)로 **오늘(2026-09-09) 기준 이미 마감**이다. 즉 이 단언은 "마감된 이벤트가 `OPEN` 으로 나오는 것"을 통과 조건으로 못 박았고, 픽스처가 절대 시각이라 앞으로도 계속 그렇다.

**영향 범위** — 마이페이지 응모 이력의 상태 배지. `-205` 결과 문서 §554 가 *"3단계 두 경로에는 아직 소비 화면이 없다"* 고 적었으니 **아직 사용자에게 노출되지는 않았다** — 화면이 붙기 전에 고치는 것이 싸다.

**수정 방향** — `raffle-events.service.ts` 의 `deriveStatus` 와 같은 판정을 태운다. 다만 그 함수는 파일 지역 함수이고 `depcruise` 의 `no-cross-module-import` 는 **같은 모듈 안**이라 문제가 없으므로, 모듈 내 공용 위치로 올려 두 서비스가 나눠 쓰는 것이 맞다. `select` 에 `closesAt` 을 추가해야 한다. e2e 단언도 함께 뒤집어야 한다.

**확인 수준** — **파일로 확인** (코드·DTO·컨트롤러 설명·e2e 픽스처 시각 전부 대조).

---

### [RAF-03] 추첨 재현 검증에 필요한 후보 데이터가 어디에도 공개되지 않는다 — "제3자 재현 가능" 은 성립하지 않는다 🟡

**위치** `be/src/modules/raffle-events/raffle-draw.service.ts:21-22, 51-106` · `raffle-events.service.ts:285-302`

**문제** — 알고리즘 자체는 훌륭하게 결정론적이다(부록 E 참조). `seed`·`formula`·`drawnAt` 도 영구 저장된다. 그러나 **`(userId, weight)` 후보 목록을 내보내는 API 가 하나도 없다.**

`GET /raffle-events/{id}/result` 가 주는 것은 `totalEntries`(합계 하나), `totalWinners`, `winners[].nickname` 뿐이다. `formula` 는

> `가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)`

이라고 **어떻게** 계산했는지는 말하지만, **무엇을 입력했는지**(누가 몇 장을 넣었는지, `userId` 오름차순이 어떤 순서인지)는 서버 DB 안에만 있다. 외부인은 seed 를 알아도 아무것도 재계산할 수 없다.

**근거** — `docs/result/backend/S15P21A503-203-raffle-draw.md` §0-②-4 가 이렇게 주장한다:

> `randomValue`, `formula`, `drawnAt` 을 DB `raffle_events` 행에 기록하여 **누구나 동일한 엔트리 데이터와 시드로 결과를 100% 재현·검증할 수 있다.**

*"동일한 엔트리 데이터"* 를 얻을 경로가 없다는 것이 이 주장의 빈 자리다. 컨트롤러 Swagger(`admin-raffle-events.controller.ts:89-90`, `raffle-events.controller.ts:105-106`)도 *"사후 재현 검증"* 을 그대로 반복한다. 응모 도메인은 **전면 오프체인**이라(`raffle-events.module.ts:4`) 체인 로그라는 대안 증거도 없다.

**영향 범위** — 신뢰 주장 자체. 지금 코드는 "서버를 믿어라" 이고, 감사 로그는 *운영자가 사후에 자기 DB 로 재현해 보일 수 있다* 는 내부 감사 수준까지만 지지한다.

**수정 방향** — 선택지 둘을 그대로 올린다. ⓐ 결과 응답에 익명화된 후보 벡터(`[{ maskedId, weight }]` 를 `userId` 오름차순으로)를 싣는다 — 재현이 실제로 가능해지지만 참여자별 투입량이 공개된다. ⓑ 주장을 코드가 지지하는 범위로 낮춘다 — 문서·Swagger 의 *"누구나"* 를 *"운영자가 내부 감사에서"* 로 정정. **이 결정은 팀 몫이다**(개인정보 노출 범위가 걸린다). 코드 결함이 아니라 계약과 코드의 어긋남이므로 어느 쪽이든 한 쪽은 고쳐야 한다.

**확인 수준** — 응답 필드·문서 문장 **파일로 확인**. 어느 선택지가 맞는지는 판단 사항.

---

### [RAF-04] `quantity` 에 상한이 없다 — `Int` 컬럼(int32)을 넘기는 경로가 열려 있다 🟡

**위치** `be/src/modules/raffle-events/dto/create-raffle-entry.request.dto.ts:29-31`

```ts
@IsInt()
@Min(1)
quantity!: number;
```

**문제** — 하한만 있다. `quantity: 3_000_000_000` 은 DTO 를 통과한다. `raffle-entries.service.ts:191` 의 `cost = entryPrice * BigInt(quantity)` 는 BigInt 라 넘치지 않고, 대부분의 경우 `updateMany where mileageBalance >= cost` 가 0건을 돌려 **422 로 안전하게 끝난다.**

문제는 그 검사를 통과하는 경우다. `entryPrice = 1` 이고 잔액이 30억이면 차감이 성공하고, 그다음 `tx.raffleEntry.create({ data: { quantity } })` 가 `quantity Int`(int32, `schema.prisma:588`)에 30억을 넣으려다 던진다 → **500**. 트랜잭션이라 차감은 롤백되므로 잔액 사고는 아니지만 응답 코드가 틀렸고(400 이어야 한다), RAF-01 과 같은 부류다.

`prize.quantity`(`create-raffle-event.request.dto.ts:42-44`)도 같은 모양이고 역시 `Int` 컬럼이다 — 이쪽은 추첨 정원이라 값이 크면 `selectWinnersWithSeed` 의 라운드 수가 그대로 늘어난다(후보 수 이하로 조기 종료되긴 한다).

**영향 범위** — `POST /raffle-events/{id}/entries`, `POST /admin/raffle-events`. 잔액 조건 때문에 실제 재현 난도는 높지만, 시드·테스트 환경에서는 쉽게 닿는다.

**수정 방향** — 두 `quantity` 에 `@Max()` 를 건다. 값은 팀이 정할 문제지만 `Int` 컬럼이 담을 수 있는 범위 안이면 500 은 사라진다. 도메인 상한(1회 투입 최대 장수)이 따로 있다면 그쪽이 낫다.

**확인 수준** — DTO·스키마 **파일로 확인**. 500 이 실제로 나는지는 **추정**(P2000/22003 경로, 런타임 미실행).

---

### [RAF-05] 마감 직전 투입과 추첨 사이에 경쟁 구간이 있다 — 차감됐는데 추첨에서 빠지는 엔트리 🟡

**위치** `be/src/modules/raffle-events/raffle-entries.service.ts:179, 193` · `raffle-draw.service.ts:137, 150-154, 179`

**문제** — 투입 쪽은 마감 판정을 **트랜잭션 밖에서** 한다.

```ts
assertOpen(event, new Date());          // :179  ← 트랜잭션 밖
…
const created = await this.prisma.$transaction(async (tx) => {   // :193
```

추첨 쪽은 명단을 **트랜잭션 밖에서** 읽는다.

```ts
const grouped = await this.prisma.raffleEntry.groupBy({ … });  // :150  ← 트랜잭션 밖
…
const winners = selectWinnersWithSeed(candidates, prize.quantity, seed);
await this.prisma.$transaction(async (tx) => { … });           // :179
```

`closesAt` 직전(T < closesAt)에 접수돼 검증을 통과한 투입이, 커밋되기 전에 추첨의 `groupBy` 가 지나가면 — **마일리지는 빠져나갔는데 그 엔트리는 후보에 없다.** 추첨 트랜잭션의 CAS 는 `status` 만 보므로 이 누락을 감지하지 못하고, 나중에 커밋된 엔트리는 `DRAWN` 이벤트에 유령처럼 남는다.

환불 경로도 없다 — `docs/result/backend/S15P21A503-313-entry-refund-decision.md` 가 사용자 자가 취소도 운영자 환불도 만들지 않기로 확정했고, `schema.prisma:580` 이 *"회수 불가 = 취소 컬럼 부재"* 라고 못 박았다. 즉 이 구간에 빠진 사용자는 DB 를 손으로 고치는 것 외에 구제 수단이 없다.

**영향 범위** — 창이 좁다. 실제로 열리려면 `closesAt` 을 사이에 두고 밀리초~수백 밀리초 안에 투입 커밋과 추첨 실행이 겹쳐야 하는데, 추첨은 관리자가 수동으로 누르는 동작이라 보통 마감 한참 뒤다. 다만 손실이 되돌릴 수 없는 종류라 무시하기는 어렵다.

**수정 방향** — 가장 싼 것부터. ⓐ 추첨의 `groupBy` 를 `$transaction` 안으로 옮긴다(격리 수준에 따라 완전 차단은 아니다). ⓑ 추첨 CAS 에 `closesAt: { lte: now }` 를 추가로 걸고, `groupBy` 를 CAS **이후** 같은 트랜잭션 안에서 읽는다 — `status` 가 `DRAWN` 으로 바뀐 뒤에는 `assertOpen` 의 `event.status === DRAWN` 분기가 새 투입을 막으므로 창이 닫힌다. ⓒ 운영으로 흡수한다(마감 후 N분 지나야 추첨 버튼 활성). **ⓑ 가 코드 변경도 작고 근본적**이라고 본다.

**확인 수준** — 호출 순서 **파일로 확인**. 실제 발생 확률·격리 수준별 동작은 **추정**.

---

### [RAF-06] 목록·상세만 `prizes[0]` 을 무방어로 쓴다 + 정렬이 없어 비결정적이다 🟡

**위치** `be/src/modules/raffle-events/raffle-events.service.ts:391, 167-170, 120-126`

```ts
prize: toPrize(row.prizes[0]),      // :391
```

**문제 둘.**

**(1) 무방어.** `toPrize` 는 `undefined` 를 받지 못하는 시그니처인데(`:439-446`), `be/tsconfig.json` 에 `noUncheckedIndexedAccess` 가 없어서(strict 만 켜져 있다, `:21-22`) 타입 검사가 이것을 잡지 않는다. 상품 0줄 이벤트가 있으면 `TypeError: Cannot read properties of undefined` → 500.

같은 모듈의 다른 두 곳은 방어한다 — `raffle-draw.service.ts:141-147` 은 `prize === undefined` 를 500 `INTERNAL_ERROR` 로 명시 처리하고, `raffle-events.service.ts:259-270` 은 빈 상품 폴백을 둔다. **세 곳 중 목록·상세만 뚫려 있다.** `createEvent` 가 항상 상품을 함께 만들므로 API 경로로는 생길 수 없지만, 시드·수기 데이터·마이그레이션이 만들 수 있다.

**(2) 비결정적 선택.** `include: { prizes: true }` 에 `orderBy` 가 없다. 상품이 2줄 이상이면 어느 줄이 `prizes[0]` 인지 Postgres 행 순서에 달렸다 — 같은 요청이 다른 상품을 보여줄 수 있다. `schema.prisma:555-556` 이 *"복수 상품은 줄 추가로 확장"* 을 열어 두었고, `be/test/my-page-history.e2e-spec.ts:246-249` 는 **실제로 rank 1·2 두 줄짜리 이벤트를 만든다.**

**영향 범위** — 지금 API 로 만든 데이터는 1줄뿐이라 화면에 드러나지 않는다. 다단 상품을 여는 날 조용히 틀린다.

**수정 방향** — `include: { prizes: { orderBy: { rank: 'asc' } } }` 를 세 조회에 걸고(`listEvents`·`getEvent`·`getEventResult`), 목록·상세도 나머지 둘과 같은 방식으로 빈 상품을 처리한다. 정렬 추가만으로 (2)는 끝난다.

**확인 수준** — **파일로 확인**(tsconfig 플래그 부재·orderBy 부재·e2e 픽스처 2줄까지 대조).

---

### [RAF-07] 결과 조회의 `myResult.prize` 가 당첨 등수를 무시한다 — 같은 계산을 두 곳이 다르게 한다 🟡

**위치** `be/src/modules/raffle-events/raffle-events.service.ts:259-283` vs `raffle-entries.service.ts:125-130`

**문제** — 결과 조회는 당첨자의 `rank` 를 응답에 싣으면서 상품 이름은 `prizes[0]` 에서 가져온다.

```ts
const prizeRow = row.prizes[0];
const prize = prizeRow !== undefined ? toPrize(prizeRow) : { … };
…
prize: isWinner ? { rank: myWinner.rank, name: prize.name } : null,   // :282
```

`rank` 는 당첨 줄에서, `name` 은 0번 상품에서 온다. 두 값이 짝이 맞는다는 보장이 없다.

`/me/entries` 는 같은 계산을 **제대로** 한다:

```ts
prizeName: winner === undefined ? null
  : (row.raffleEvent.prizes.find((prize) => prize.rank === winner.rank)?.name ?? null),
```

**근거** — `-205` 결과 문서 §393 이 이 조인을 완료 기준으로 세웠다: *"`DRAWN` + 내 1등 → `prizeName: '두산 베어스 유니폼'`(**rank 2 를 집으면 걸린다**)"*. 그 함정을 `/me/entries` 는 피했고 `/result` 는 피하지 못했다.

**영향 범위** — 지금은 `PRIZE_RANK = 1` 한 줄뿐이라(`raffle-events.service.ts:37`) 증상이 없다. RAF-06 과 함께 다단 상품을 열 때 동시에 터진다.

**수정 방향** — `/me/entries` 와 같은 `find(p => p.rank === myWinner.rank)` 로 맞춘다. 두 줄이다.

**확인 수준** — **파일로 확인**.

---

### [RAF-08] `api_convention` §1 표와 실제 경로가 다른데 ⟲ 정정 블록이 없다 🔵

**위치** `docs/api_convention.md:50-51` vs `raffle-events.controller.ts:101` · `admin-raffle-events.controller.ts:32,80`

| 항목 | 문서 §1 | 코드 |
|---|---|---|
| 2.4 추첨 | `POST /raffle-events/{id}/draw` | `POST /admin/raffle-events/{id}/draw` |
| 2.5 결과 | `GET /raffle-events/{id}/draw-result` | `GET /raffle-events/{id}/result` |
| 3.1 내 것 | `GET /me/entries` | `GET /me/entries` ✅ |

**문제** — 추첨 쪽은 같은 §1 의 *"관리자 API: `/admin` 세그먼트로 분리"* 규칙이 설명해 주니 실질적 위반은 아니다. **결과 쪽은 이름 자체가 다르다**(`draw-result` vs `result`).

이 문서는 원문과 달라진 자리마다 `⟲ 원문 정정` 블록을 달아 *무엇이 무엇으로 대체됐고 근거가 어디인지* 남기는 규약을 스스로 세웠다(`:14-21`, 베팅·수령·`GET /me/bets` 에는 실제로 달려 있다). 응모 세 줄에는 없다.

`CLAUDE.md` §3 *"문서와 실제 설정이 다르면 코드와 설정을 먼저 믿고, 차이와 문서 갱신 필요성을 보고한다"* — 보고한다.

**영향 범위** — 문서만. 다만 §1 이 *"이 표는 이름 설계"* 라고 명시하므로, 정정 없이 두면 다음 사람이 `draw-result` 를 만들 근거로 읽는다.

**수정 방향** — §1 표 아래에 ⟲ 블록 추가. 코드를 바꿀 이유는 없다.

**확인 수준** — **파일로 확인**.

---

### [RAF-09] `my-entries.response.dto.ts` 의 개행이 이중 이스케이프됐다 — Swagger 에 `\n` 이 글자로 찍힌다 🔵

**위치** `be/src/modules/raffle-events/dto/my-entries.response.dto.ts:40, 56, 57, 58`

```ts
'이 응모로 나간 마일리지. 정수 문자열이다.\\n\\n' +
…
'- `true` / `false` — 추첨이 끝났고 결과가 났다\\n' +
```

**문제** — 작은따옴표 문자열 안의 `\\n` 은 개행이 아니라 **역슬래시 + n 두 글자**다. Swagger 설명이 한 줄로 붙고 그 자리에 `\n` 이 그대로 보인다. 같은 티켓의 `my-raffle-entries.controller.ts:44,47,49,51` 은 `'\n\n'` 으로 올바르게 썼다 — 같은 작업 안에서 한 파일만 어긋났다. 모듈 전체에서 `'\\n'` 을 쓰는 파일은 이 하나뿐이다.

**영향 범위** — Swagger 표시. 린트·타입체크가 잡지 못한다.

**수정 방향** — `\\n` → `\n`, 4곳.

**확인 수준** — **파일로 확인**(grep 으로 모듈 내 유일함까지 대조).

---

### [RAF-10] `-205` 가 새로 만든 DTO 2개에 `@file` 헤더가 없다 🔵

**위치** `be/src/modules/raffle-events/dto/list-my-entries.query.dto.ts:1` · `dto/my-entries.response.dto.ts:1`

**문제** — `docs/comment_convention.md` §2-1 이 *"파일 최상단에 해당 모듈의 단일 책임을 1~2줄로 요약한다"* 며 `@file` · `@description` 양식을 정했다. 응모 모듈 DTO **10개 중 8개**가 이 헤더를 갖고 있고(`create-raffle-entry.request.dto.ts:1-4` 등), `-205` 가 추가한 2개만 없다. 두 파일 다 클래스 TSDoc 은 충실하다 — 헤더만 빠졌다.

(같은 폴더의 spec 3개도 없지만 그쪽은 저장소 전반의 기존 관행이라 이번 변경과 무관하다. `CLAUDE.md` §2-3 에 따라 보고만 한다.)

**수정 방향** — 헤더 2개 추가.

**확인 수준** — **파일로 확인**.

---

### [RAF-11] 같은 파일에 상수가 있는데 `'DRAWN'` 리터럴을 쓴 곳이 한 군데 있다 🔵

**위치** `be/src/modules/raffle-events/raffle-events.service.ts:288`

```ts
const [OPEN, CLOSED, DRAWN] = RAFFLE_EVENT_STATUSES;   // :31
…
    status: 'DRAWN',                                    // :288
```

**문제** — 31행에서 구조분해한 `DRAWN` 을 두고 288행이 리터럴을 쓴다. 응답 DTO 타입이 `'DRAWN'` 리터럴이라 타입 오류는 안 나고, 217행의 가드가 이미 `row.status !== DRAWN` 을 통과시켰으니 값도 맞다 — **동작 결함은 없다.**

**근거** — `packages/shared/src/statuses.ts:1-3` 이 *"Prisma enum 도 CHECK 제약도 걸지 않는다. 즉 `'CONFIRMD'` 같은 오타를 막는 곳은 이 파일뿐이다"* 라고 이 상수의 존재 이유를 못 박았다. 다른 모듈에서 같은 규약 위반이 다수 발견됐다는 사전 정보가 있어 응모도 전수 grep 했다 — **프로덕션 코드에서 응모 모듈의 위반은 이 한 줄뿐**이다(나머지 히트는 전부 Swagger `example`, DTO 리터럴 타입, spec 픽스처, 주석).

**수정 방향** — `status: DRAWN`. 한 글자짜리 정리라 다른 변경에 묻어 가는 것이 낫다.

**확인 수준** — **파일로 확인**.

---

### [RAF-12] `-205` 가 추가한 `listMyEntries` 에 단위 테스트가 0건이다 🔵

**위치** `be/src/modules/raffle-events/raffle-entries.service.spec.ts` (전체 282줄) · `raffle-entries.service.ts:72-140`

**문제** — 서비스에 97줄이 들어왔는데 spec 은 `describe('RaffleEntriesService.createEntry')` 하나뿐이다. `listMyEntries` 를 부르는 테스트가 저장소 전체에 없다(grep 확인 — 히트는 컨트롤러·서비스 본문뿐).

e2e(`my-page-history.e2e-spec.ts:375-462`) 가 7건으로 소유권·역산·3값 `isWinner`·페이지 경계를 덮고 있어 **공백은 아니다.** 다만 그 spec 파일 스스로가 *"여기서 보려는 것은 무엇을 어떤 순서로 하는가 (…) 실 DB 로는 오히려 보기 어렵다"*(`:10-12`)며 역할을 나눠 두었는데, 새 메서드는 그 분담에서 빠졌다.

**영향 범위** — 회귀 감지력. RAF-02 가 단위 테스트가 있었다면 잡혔을 종류인지는 단정하기 어렵다(e2e 가 오히려 그것을 고정했다).

**수정 방향** — 판단 사항. e2e 가 실질을 덮고 있으므로 **지금 급히 추가할 이유는 약하다**고 본다. RAF-02 를 고칠 때 파생 판정 분기 하나만 단위로 잠그는 정도가 비용 대비 낫다.

**확인 수준** — **파일로 확인**.

---

### [RAF-13] 동시성 시나리오가 실제 DB 로 검증된 적이 없다 🔵

**위치** `be/test/raffle-entry.e2e-spec.ts` · `be/test/raffle-draw.e2e-spec.ts`

**문제** — 두 e2e 어디에도 `Promise.all` 로 동시 요청을 던지는 테스트가 없다(grep 확인). 잠기지 않은 것 셋:

1. **동시 투입으로 잔액이 음수가 되는가** — 코드는 `updateMany where mileageBalance >= cost` 로 올바르게 원자적이다(`raffle-entries.service.ts:196-199`). 검증은 목으로 `where` 절 모양을 단언하는 것뿐(`raffle-entries.service.spec.ts:126-129`). 구현이 맞으니 **위험은 낮다** — 다만 누군가 read-then-write 로 되돌려도 목 테스트는 그대로 통과할 수 있다.
2. **두 관리자가 동시에 draw** — CAS(`raffle-draw.service.ts:180-196`)가 있고, 목으로 `count: 0` 경로를 확인한다(`raffle-draw.service.spec.ts` 13번째 케이스). 실 DB 경합은 미검증.
3. **같은 `requestId` 동시 2회** — `P2002` 폴백 경로(`raffle-entries.service.ts:218-232`)가 있으나 e2e 는 순차 재시도만 본다.

**영향 범위** — 세 방어 모두 **코드상으로는 올바르다**(부록 E·B 참조). 이것은 결함이 아니라 커버리지 공백이다.

**수정 방향** — 판단 사항. 굳이 하나만 고른다면 (2) 동시 draw 가 값어치가 크다 — 이중 추첨은 되돌릴 수 없다. `CLAUDE.md` §2-2 를 생각하면 세 개를 다 만들 이유는 없다.

**확인 수준** — **파일로 확인**.

---

### [RAF-14] 도달할 수 없는 방어 코드 3곳 🔵

**위치** `raffle-draw.service.ts:92-94, 96-97` · `raffle-events.service.ts:259-270, 291-293`

```ts
if (selectedIndex === -1) { selectedIndex = pool.length - 1; }   // draw:92
```

`ticket = bigIntHash % totalWeight` 이므로 `0 ≤ ticket < totalWeight = Σ weight` 이고, 누적 루프는 반드시 어느 구간에 걸린다. `-1` 로 빠져나올 수 없다. 바로 아래 `wonCandidate === undefined` 도 같다(인덱스가 방금 범위 안으로 정해졌다).

`raffle-events.service.ts:291-293` 의 `row.drawnAt?.toISOString() ?? ''` · `row.randomValue ?? ''` 도 `status === DRAWN` 가드를 통과한 뒤라 셋 다 NULL 일 수 없다 — 빈 문자열이 나가면 그것은 계약 위반이지 폴백이 아니다.

`CLAUDE.md` §2-2 *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"*.

**영향 범위** — 없다. 읽는 사람이 "이 경우가 있나?" 를 되묻게 만드는 비용뿐이다.

**수정 방향** — **손대지 말 것을 권한다.** 지금 요청 범위 밖이고(§2-3 최소 변경), 지우면 리뷰어가 확인해야 할 줄만 는다. 다음에 이 함수를 실제로 고칠 때 함께 정리하는 것이 맞다.

**확인 수준** — **파일로 확인**(수학적 도달 불가는 직접 검토).

---

## B. 확인했으나 문제 없음

**`CLOSED` 파생 전제 — 프로덕션 코드에 죽은 분기가 없다.** 지시받은 대로 모듈 전체를 grep 했다. `'CLOSED'` 리터럴이 있는 프로덕션 코드는 0곳이다. 두 서비스 모두 `closesAt` 을 직접 비교한다 — `raffle-draw.service.ts:274` (`now.getTime() < event.closesAt.getTime()` → 409), `raffle-entries.service.ts:301` (`now >= closesAt` → 409). 두 파일 다 주석으로 이유를 남겼고(`:254-256`, `:277-278`), 목록 필터 `buildStatusFilter` 도 `CLOSED` 를 `{ status: OPEN, closesAt: { lte: now } }` 로 올바르게 번역한다(`raffle-events.service.ts:428`). **RAF-02 한 곳만 예외다.**

**목록 응답의 `now` 일관성.** `listEvents` 가 시각을 한 번만 읽어 필터와 매핑에 같은 값을 넘긴다(`raffle-events.service.ts:115`) — 경계에 걸친 이벤트가 필터와 응답에서 다른 상태로 나가는 것을 막는다. 주석도 그 이유를 적었다.

**마일리지 차감의 원자성.** `updateMany({ where: { id, mileageBalance: { gte: cost } }, data: { decrement: cost } })` — 판정과 차감이 한 문장이라 DB 가 직렬화한다. read-then-write 가 아니다. 0건이면 422. INSERT 와 같은 `$transaction` 안이고, `P2002` 는 409 로 잡아 롤백한다. **동시 요청으로 음수 잔액이 되는 경로를 찾지 못했다.**

**멱등키 순서.** 멱등 선조회가 차감보다 **앞**에 있다(`:183` vs `:196`). 뒤집혔다면 앞선 투입으로 잔액이 바닥난 사용자의 재시도가 422 로 죽는다. spec 이 이것을 *"이 파일에서 가장 중요하다"* 며 두 케이스로 잠갔다(`raffle-entries.service.spec.ts:174-204`).

**`requestId` UNIQUE 가 사용자 스코프가 아닌 문제.** `schema.prisma:584` 의 `@unique` 는 전역이다. 지적받은 대로 확인했고 — `assertSameRequest`(`:322-340`)가 `userId`·`raffleEventId`·`quantity` 셋을 모두 대조해 하나라도 다르면 409 를 던진다. 남의 엔트리를 재생해 정보를 얻는 경로는 없다. e2e 도 세 축을 다 덮는다(`raffle-entry.e2e-spec.ts:322,335`, spec `:206-221`). UUIDv4 추측으로 존재 여부를 탐지하는 이론적 경로는 남지만 실효성이 없다.

**가중 추첨의 정확성과 1인 1당첨.** 부록 E 참조. 티켓 수 비례가 수학적으로 성립하고, `pool.splice(selectedIndex, 1)`(`:102`)가 당첨자를 풀에서 제거해 `raffle_winners` 의 `@@unique([raffleEventId, userId])`(`schema.prisma:618`)와 충돌하지 않는다. 응모자 0명·응모자 < 정원·정원 0 모두 올바르게 처리되고 단위 테스트가 셋 다 덮는다.

**난수 출처.** `randomBytes(32)`(`node:crypto`, `raffle-draw.service.ts:8,172`). `Math.random` 은 모듈 어디에도 없다. 채번 시점이 마감 확인(`assertReadyToDraw`) **이후**라 `statuses.ts:110` 의 *"난수는 CLOSED 이후에만 — 결과를 보고 명단을 짜맞추지 못하게 하는 순서 강제"* 를 지킨다.

**추첨 트랜잭션과 이중 추첨 방어.** `updateMany({ where: { id, status: OPEN } })` 의 `count` 를 확인해 0이면 409 를 던져 롤백한다(`:180-196`). winners INSERT · `status` · `randomValue` · `formula` · `drawnAt` 이 모두 같은 트랜잭션이다. 조건부 UPDATE 라 두 요청이 같은 행에서 직렬화되고 나중 것의 `where` 가 재평가돼 0건이 된다.

**결과 조회의 개인정보 노출.** 공개 명단은 `rank` + `nickname` 뿐이다(`raffle-events.service.ts:297-300`, `select: { nickname: true }`). `userId`·`walletAddress`·`email`·`createdAt` 어느 것도 나가지 않는다. `myResult.prize` 는 당첨자에게만 실리고 낙첨·미참여는 `null`(`:282`). 비로그인은 `myResult` 자체가 `null`. `userId` 를 내보내는 것은 관리자 전용 draw 응답뿐이다. 닉네임 원본 노출은 `-204` 결과 문서 §195 가 요구사항으로 명시하고 향후 마스킹 여지를 남겨 둔 **의도된 결정**이다.

**선택적 인증의 처리.** `@OptionalAuth()` 는 클래스 단위이고, 위조 토큰은 익명이 아니라 401 이다 — Swagger 도 그 이유를 적었고(`raffle-events.controller.ts:46-48`) e2e 가 잠갔다(`raffle-event-list.e2e-spec.ts:244`). `RaffleEntriesController` 와 `MyRaffleEntriesController` 는 `@Public()` 도 `@OptionalAuth()` 도 붙이지 않아 전역 `JwtAuthGuard`(`app.module.ts:49`)의 기본 잠금이 적용된다 — **`/me/entries` 가 `@Public` 이 아닌 것을 확인했다.**

**`/me/entries` 의 소유권·페이지네이션·N+1.** `where = { userId }` 가 목록과 `count` 양쪽에 걸린다(`raffle-entries.service.ts:79`). 당첨 조인이 `winners: { where: { userId } }` 로 **내 줄만** 본다 — e2e 가 낙첨 케이스로 이것을 검증한다(`my-page-history.e2e-spec.ts:432-448`). §7 준수: `page`/`size`, 기본 20 · 최대 100, 페이지 정보가 `data` 안, 0건이면 `totalPages: 0`. 상수를 `list-raffle-events.query.dto.ts` 에서 재사용해 값이 갈라지지 않는다. **N+1 없음** — Prisma 가 중첩 관계를 관계 단위로 한 번씩 읽는다(행당이 아니다).

**시각 오프셋 강제.** `opensAt`·`closesAt` 둘 다 `@IsISO8601()` + `@Matches(/(?:Z|[+-]\d{2}:\d{2})$/)`(`create-raffle-event.request.dto.ts:25,84,95`). `-278` 이 베팅에 건 것과 같은 검증이고 e2e 도 있다(`admin-raffle-event-create.e2e-spec.ts:282`). **응모는 이 규약을 지킨다.**

**ADR-0008 3단계 방어.** 셋 다 있다 — ① DTO 계층: 수정 DTO 자체가 없다. ② 서비스 계층: `entryPrice` 를 쓰는 쿼리가 `createEvent` 의 `create` 하나뿐이고 `update`·`updateMany` 는 0건. ③ 스키마 주석: `schema.prisma:530` 에 *"**불변값(Immutable)**: 과거 투입액 역산 무결성 보장을 위해 생성 후 수정 금지 (ADR-0008)"*. **수정·삭제 API 부재도 확인했다** — 관리자 컨트롤러에 `@Patch`·`@Put`·`@Delete` 가 없다.

**취소·환불 부재가 결정과 일치한다.** `-313` 이 사용자 자가 취소도 운영자 환불도 만들지 않기로 확정했고, 코드에 환불 경로가 없다. `schema.prisma:579-580` 의 *"회수 불가 = 취소 컬럼 부재"* 와도 맞는다. **의도된 부재다.**

**마일리지가 `balance/ledger.ts` 를 경유하지 않는 것.** 확인했고 **위반이 아니다.** `ledger.ts` 는 `softBalance`/`hardBalance`/`softReserved`/`hardReserved` 4칸(ADR-0009, `schema.prisma:95-100`)에 대한 규칙이고, 마일리지는 `users.mileageBalance` 한 칸(`:76`)으로 남아 있다. `-313` 결과 문서 §0-1 이 두 화폐의 정본 위치가 다름을 표로 명시했다. 직접 갱신이 맞고, 동시성은 위에서 본 대로 원자적이다.

**금액·ID 문자열화, `~At` ISO, `forbidNonWhitelisted`.** `entryPrice`·`spentMileage`·`mileageSpent`·`myMileageBalance`·모든 `id` 가 문자열이다. `quantity`·`totalEntries` 는 개수라 number 인데 DTO 가 그 이유를 적었다(`my-entries.response.dto.ts:33`). 시각은 전부 `.toISOString()`. 정의되지 않은 필드 400 을 4개 e2e 가 각각 잠갔다.

**모듈 경계.** `raffle-events.module.ts` 가 `PrismaModule` 만 import 한다. 체인 포트를 끌어오지 않고 다른 도메인 모듈도 참조하지 않아 `no-cross-module-import` 에 걸릴 것이 없다.

**AI 불개입.** 모듈 전체에 AI·LLM·예측·확률 관련 코드가 없다. `CLAUDE.md` §7 의 *"AI 는 예측 참여·결과 확정·정산·**추첨**에 관여하지 않는다"* 를 지킨다.

---

## C. 다른 영역에 넘길 의심점

**`docs/ARCHITECTURE.md` 의 "현재 열려 있는 엔드포인트" 표가 낡았다.** `:173-190` 에 응모 6종(`-200`·`-201`·`-202`·`-203`·`-204`·`-205`)이 하나도 없다. 응모뿐 아니라 베팅 접수·수령·인출도 빠져 있다 — 마지막 갱신이 `-174` 무렵에 멈춘 것으로 보인다. `api_convention.md:78-80` 이 *"지금 열려 있는 엔드포인트 목록은 `docs/ARCHITECTURE.md` 에 있고"* 라며 이 표를 구현 현황의 정본으로 지목하므로, 낡은 채로 두면 그 인용이 거짓이 된다. **응모 단독 문제가 아니라 문서 담당 몫이다.**

**같은 값에 필드 이름이 둘이다.** 투입 응답은 `spentMileage`(`create-raffle-entry.response.dto.ts:29`), 이력 응답은 `mileageSpent`(`my-entries.response.dto.ts:45`). 계산식도 의미도 같다(`quantity × entryPrice`). 어느 쪽이 옳은지는 FE 계약을 보는 쪽이 정하는 게 맞다 — 이미 소비 중인 이름을 바꾸면 화면이 깨진다. `api_convention` §5 에 이 축의 규칙이 없다.

**`-204` 결과 문서와 정렬이 다르다.** 문서 §119 는 *"당첨자 목록 조회 (findMany with User include, **rank asc, nickname asc**)"* 라 적었는데 코드는 `orderBy: { id: 'asc' }`(`raffle-events.service.ts:235`)다. `id` 오름차순은 곧 당첨자 **선발 순서**라, 공개 명단이 뽑힌 차례를 드러낸다. 프로토타입은 전원 rank 1 이라 실질 차이는 이 정도이고, 노출을 문제로 볼지는 기획 판단이다.

**`findMileageBalance` 의 `findUniqueOrThrow`.** `raffle-events.service.ts:346` — 유효한 JWT 를 든 사용자의 행이 사라졌으면 P2025 로 500 이 난다. 탈퇴 정책이 아직 없어 지금은 도달하지 않는다. 계정 삭제를 다루는 쪽에서 함께 볼 문제다.

---

## D. 부록 1 — 엔드포인트별 계약

| # | 메서드 · 경로 | 인증 | 요청 | 주요 응답 필드 | 성공 | 에러 |
|---|---|---|---|---|---|---|
| 1 | `POST /admin/raffle-events` | **관리자**<br>`AdminGuard` | `CreateRaffleEventRequestDto`<br>`title`(1-200) · `opensAt`/`closesAt`(ISO+**오프셋 필수**) · `entryPrice`(`^[1-9][0-9]*$`, **상한 없음** 🟠RAF-01) · `prize{name,quantity≥1,description?,imageUrl?}` | `id` `title` `status`(항상 `OPEN`) `opensAt` `closesAt` `entryPrice` `prize` `createdAt` | **201** | 400 `VALIDATION_FAILED`(형식 · `closesAt≤now` · `opensAt≥closesAt` · 미정의 필드) · 401 · 403 `FORBIDDEN` |
| 2 | `GET /raffle-events` | 선택<br>`@OptionalAuth` | `page≥1`(기본1) · `size 1-100`(기본20) · `status∈{OPEN,CLOSED,DRAWN}` | `items[]`(`RaffleEventDetailDto`) `page` `size` `totalElements` `totalPages`(0건→0) `myMileageBalance`(비로그인 `null`) | 200 | 400 `VALIDATION_FAILED` · 401(**위조 토큰**) |
| 3 | `GET /raffle-events/{id}` | 선택 | `id` = `^[1-9]\d*$` (**int64 가드 없음** 🟠RAF-01) | 목록 항목과 **동일 형태**. `status` 파생, `totalEntries`(quantity 합), `myEntries`(비로그인 `null`) | 200 | 400 · 401 · 404 `NOT_FOUND` · *(500 — RAF-01)* |
| 4 | `GET /raffle-events/{id}/result` | 선택 | `id` (**가드 없음** 🟠) | `status:'DRAWN'` `drawnAt` `randomValue` `formula` `prize` `totalEntries` `totalWinners` `winners[]{rank,nickname}` `myResult{isEntered,myEntries,isWinner,prize\|null}\|null` | 200 | 400 · 401 · 404 · **409 `CONFLICT`(추첨 전)** · *(500 — RAF-01)* |
| 5 | `POST /raffle-events/{id}/entries` | **필요** | `requestId`(UUID, 멱등키) · `quantity`(`@IsInt @Min(1)`, **상한 없음** 🟡RAF-04) | `id` `raffleEventId` `quantity` `spentMileage` `myMileageBalance` `myEntries` `createdAt` | **201** | 400 · 401 · **404**(없는 이벤트) · **409**(시작 전 · 마감 후 · `DRAWN` · 멱등키 불일치 · 동시 P2002) · **422**(마일리지 부족) · *(500 — RAF-01/04)* |
| 6 | `POST /admin/raffle-events/{id}/draw` | **관리자** | `id` (**가드 없음** 🟠) | `status:'DRAWN'` `randomValue` `formula` `drawnAt` `prize` `totalParticipants` `totalEntries` `totalWinners` `winners[]{userId,nickname,rank}` | **200**<br>(`@HttpCode` 명시) | 400 · 401 · 403 · 404 · **409**(마감 전 · 이미 `DRAWN` · CAS 경합) · 500 `INTERNAL_ERROR`(상품 0줄) |
| 7 | `GET /me/entries` | **필요** | `page` · `size`(공용 상수 재사용) | `items[]{id,raffleEventId,raffleEventTitle,quantity,mileageSpent,raffleStatus`🟠RAF-02`,isWinner(3값),prizeName,createdAt}` + 페이지 4필드 | 200 | 400 · 401 |

**에러 코드는 전부 `ERROR_CODES` 카탈로그를 경유하고 `AppException` 이 싣는다** — §4 의 *"코드는 던지는 쪽이 싣는다"* 를 지킨다. 폴백에 의존하는 곳이 없다.

---

## E. 부록 2 — 추첨 알고리즘 의사코드 · 재현 가능성 · 편향 판정

### E-1. 코드에서 그대로 옮긴 의사코드

`raffle-draw.service.ts:51-106, 123-207`

```
draw(eventId):
  event ← findUnique(eventId) include prizes        # 트랜잭션 밖
  if event = ∅                     → 404 NOT_FOUND
  now ← new Date()
  if event.status = 'DRAWN'        → 409 CONFLICT   # ← status 로 보는 유일한 판정
  if now < event.closesAt          → 409 CONFLICT   # ← 마감은 closesAt 직접 비교
  prize ← event.prizes[0]
  if prize = ∅                     → 500 INTERNAL_ERROR

  grouped ← groupBy(raffle_entries, by=userId, where=eventId, sum=quantity)   # 트랜잭션 밖 🟡RAF-05
  candidates ← [{userId, weight=Σquantity} | weight > 0]
  sort candidates by userId ASC                     # 결정론성 확보

  seed ← '0x' + randomBytes(32).hex                 # 마감 확인 '이후' 채번 ✅
  winners ← selectWinnersWithSeed(candidates, prize.quantity, seed)

  TRANSACTION:                                       # 원자적 확정
    n ← UPDATE raffle_events
          SET status='DRAWN', randomValue=seed, formula=F, drawnAt=now
          WHERE id=eventId AND status='OPEN'         # ← CAS
    if n = 0                       → 409 CONFLICT (롤백)
    if winners ≠ ∅: INSERT INTO raffle_winners (eventId, w.userId, rank=1) …
  COMMIT


selectWinnersWithSeed(candidates, targetCount, seed):
  if candidates = ∅ or targetCount ≤ 0     → []
  if |candidates| ≤ targetCount            → 전원 당첨, rank=1   # seed 미사용
  pool ← copy(candidates);  winners ← []
  for round in 0 … targetCount-1:
      if pool = ∅: break
      W ← Σ BigInt(c.weight) for c in pool          # 잔여 엔트리 합, 매 라운드 재계산
      if W ≤ 0: break
      h ← BigInt('0x' + SHA256(seed + ':' + round).hex)   # 256비트
      ticket ← h mod W                              # 0 ≤ ticket < W
      acc ← 0
      for i in 0 … |pool|-1:                        # 누적 반열린 구간 [prev, curr)
          acc ← acc + pool[i].weight
          if ticket < acc: selected ← i; break
      winners.push({ userId: pool[selected].userId, rank: 1 })
      pool.splice(selected, 1)                      # 1인 1당첨: 즉시 제거
  return winners
```

### E-2. 재현 가능성 판정

| 조건 | 판정 | 근거 |
|---|---|---|
| 같은 seed + 같은 후보 → 같은 당첨자 | ✅ **성립** | 순수 함수. 외부 상태·시각·`Math.random` 의존 0. 라운드 해시가 pool 상태와 무관해 부동소수·순서 흔들림이 없다 |
| DB `groupBy` 반환 순서에 의존하지 않는가 | ✅ **성립** | `:164-166` 의 명시적 `userId` 오름차순 정렬이 비결정성을 제거한다 |
| BigInt ↔ number 정밀도 손실 | ✅ **없음** | 티켓 비교·누적이 전부 BigInt. `weight` 만 number 인데 `Int` 컬럼(≤2³¹)이라 `Number.MAX_SAFE_INTEGER` 근처에 닿지 않는다 |
| 감사값이 영구 저장되는가 | ✅ **성립** | `randomValue`·`formula`·`drawnAt` 이 상태 전이와 **같은 트랜잭션**에 쓰인다. 추첨 없이 감사 로그만 남거나 그 반대가 불가능 |
| **제3자가 독립적으로 재현할 수 있는가** | 🟡 **불가** | **후보 벡터 `(userId, weight)` 를 내보내는 API 가 없다.** → **RAF-03** |
| 운영자가 seed 를 골라 결과를 조작할 수 있는가 | ⚠️ 코드상 불가, 구조상 미방어 | 코드 경로는 `randomBytes` → 즉시 CAS 로 한 번만 확정한다. 다만 사전 커밋(commit-reveal)이 없어 *보증*은 운영 신뢰에 기댄다. 전면 오프체인 설계의 귀결이고 **-203 이 감수한 제약** |

### E-3. 편향 판정

**모듈로 편향 — 실질적으로 없다.** `ticket = h mod W` 에서 `h` 는 균등한 256비트 값이다. 편향 크기는 `≈ W / 2²⁵⁶`. `W` 는 총 엔트리 수라 현실적으로 10⁶ 미만이므로 편향은 10⁻⁷⁰ 수준 — 관측 불가능하다. 32비트 난수를 썼다면 문제였겠지만 SHA-256 전체를 BigInt 로 받아 그 함정을 피했다.

**가중치 비례성 — 수학적으로 정확하다.** 1라운드에서 후보 *i* 가 뽑힐 확률은 구간 `[acc_{i-1}, acc_i)` 의 길이 `w_i` 를 `W` 로 나눈 값, 즉 정확히 `w_i / W` 다. 반열린 구간이라 경계가 겹치지도 비지도 않는다. 이후 라운드는 당첨자를 제거한 나머지에 같은 규칙을 적용하는 **successive sampling proportional to size** 로, 1인 1당첨 제약 아래 표준적인 정의다.

**라운드 간 독립성.** `H(seed:round)` 가 pool 상태를 참조하지 않아, 앞 라운드 결과가 뒤 라운드 티켓 값을 편향시키지 않는다.

**테스트가 잠근 범위.** `raffle-draw.service.spec.ts:137-158` 이 900:100 후보로 seed 100개를 돌려 다수 후보의 당첨 횟수 > 75 를 단언한다. 기대값 90, 이항분포로 75 이하가 나올 확률은 무시할 만하다 — **약하지만 유효한 회귀 감지기**다(비례 관계를 뒤집으면 확실히 걸린다). 반대로 **모듈로 편향·경계 구간·라운드 독립성을 정면으로 겨냥한 테스트는 없다.** 위 분석대로 결함이 없으므로 추가를 권하지는 않는다.

**결론 — 알고리즘 자체는 이 감사에서 가장 잘 만들어진 부분이다.** 유일한 실질 문제는 계산이 아니라 **입력 공개 범위**(RAF-03)이고, 그것은 코드 버그가 아니라 팀이 정해야 할 계약이다.

---

## 우선순위 요약

| 순위 | ID | 심각도 | 한 줄 | 성격 |
|---|---|---|---|---|
| 1 | RAF-01 | 🟠 | int64 초과 입력이 4+1 지점에서 500 | 명확한 버그 · 선례 있음 |
| 2 | RAF-02 | 🟠 | `/me/entries` 만 `CLOSED` 를 못 내고, e2e 가 그것을 고정 | 명확한 버그 · **화면 붙기 전이 기회** |
| 3 | RAF-03 | 🟡 | 제3자 재현 불가인데 문서는 가능하다고 주장 | **팀 결정 필요** |
| 4 | RAF-05 | 🟡 | 마감 경계에서 차감됐는데 추첨에서 빠짐 · 환불 없음 | 좁은 창 · 되돌릴 수 없는 손실 |
| 5 | RAF-04 | 🟡 | `quantity` 상한 부재 → int32 초과 시 500 | RAF-01 과 함께 고치면 싸다 |
| 6 | RAF-06 · RAF-07 | 🟡 | `prizes[0]` 무방어·무정렬, 등수 무시 | **다단 상품 여는 날 동시에 터진다** |
| 7 | RAF-08 ~ RAF-14 | 🔵 | 문서 정정 · Swagger 이스케이프 · `@file` 헤더 · 리터럴 1곳 · 테스트 공백 · 죽은 코드 | 정리 · RAF-14 는 손대지 말 것 권장 |

**감사 범위에서 실행하지 못한 검증** — 읽기 전용 제약에 따라 `pnpm lint`·`typecheck`·`test`·`test:e2e` 를 돌리지 않았다. 따라서 ⓐ RAF-01·RAF-04 가 실제로 500 을 내는지, ⓑ 동시 요청 시 Postgres 격리 수준별 실제 거동(RAF-05 및 B절의 CAS·`gte` 방어), ⓒ 인용한 테스트가 지금도 통과하는지는 **코드 정독과 문서 기록에 근거한 판단이지 실행 확인이 아니다.** RAF-02 는 픽스처의 절대 시각과 코드를 대조한 것이라 실행 없이도 확정적이다.
