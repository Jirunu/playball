# [S15P21A503-584] 베팅 이벤트 목록을 마감 임박순 기본 정렬로 전환 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-584](https://ssafy.atlassian.net/browse/S15P21A503-584) `[BE] 베팅 이벤트 목록을 마감 임박순 기본 정렬로 전환` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-584-event-list-default-sort` (develop `aa14a6d` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-584-event-list-default-sort.md`](../../plan/backend/S15P21A503-584-event-list-default-sort.md) |

**한 줄 결과** — 공개 목록이 **참여 가능한 이벤트를 먼저, 그 안에서 마감이 임박한 순으로** 내려준다. 관리자 목록은 등록 최신순 그대로이고, `sort` 파라미터로 양쪽 모두 바꿔 부를 수 있다.

---

## 0. 먼저 알아야 할 것 세 가지

이 문서에 계속 나오는 말이다.

### 0-1. 화면 마감은 온체인 마감보다 이르다

`betting_events.closesAt` 은 **온체인 마감**이다. 그런데 사용자에게 보여 주는 마감은 거기서 `CLOSE_MARGIN_SECONDS`(로컬 15초 · Amoy 45초)만큼 앞선다.

```
화면 마감 = closesAt − CLOSE_MARGIN_SECONDS
```

마감 잡이 폴링 주기만큼 늦게 도는 구간에서 **참가할 수 없는 이벤트가 열려 보이는 것**을 막는 장치다. 코드에서는 요청 시각에 이 여유를 더한 값을 **마감 임계**(`closingThreshold`)라 부르고, 그것으로 상태를 판정한다.

### 0-2. "참여 가능"은 컬럼이 아니다

그래서 `status` 컬럼에 `OPEN` 이 박혀 있어도 화면 마감이 지났으면 API 는 `CLOSED` 로 내려준다. **참여 가능의 정의는 두 컬럼의 조합**이다.

```ts
{ status: 'OPEN', closesAt: { gt: closingThreshold } }
```

이 티켓의 난점 전부가 여기서 나온다 — **저장된 값 하나로 표현되지 않으니 `ORDER BY` 의 키로 쓸 수 없다.**

### 0-3. 마감 시각은 경기 시작 30분 전이다

이벤트 생성 워커가 `closesAt = startsAt − EVENT_CLOSE_LEAD_MS(30분)` 으로 만든다. 18:30 경기면 마감은 18:00 이다. **일정하게 빼므로 같은 시각에 시작하는 경기들은 마감이 정확히 같다** — 동률 처리가 필요한 이유다(2-2).

## 1. 무엇이 어디에 생겼나

```
be/src/modules/betting-events/
  dto/list-betting-events.query.dto.ts   sort 파라미터 + EVENT_SORTS
  betting-events.service.ts              EVENT_CARD_SELECT · EVENT_TIE_BREAKER 상수
                                         queryEventPage  → 정렬 분기 + 조회 뒤 재배열
                                         readNewestPage           (신설) 등록 최신순 1쿼리
                                         readClosingSoonPage      (신설) 마감 임박순 그룹 2쿼리
                                         reorderTiesByParticipants(신설) 마감 동률 구간 재배열
                                         countParticipants        (신설) 재배열·카드가 함께 쓴다
  betting-events.controller.ts           Swagger — 기본값이 closesAt
  admin-betting-events.controller.ts     Swagger — 기본값이 createdAt 이고 다르다는 것
  betting-events.service.spec.ts         필터 스펙 이관 + 정렬 describe 신설
be/test/
  betting-events-list.e2e-spec.ts        정렬 describe 신설 + 동일성 스펙 보정
docs/
  api_convention.md                      §7 "sort 파라미터 없음" 정정
```

**스키마·마이그레이션 변경은 없다.**

## 2. 정렬 규칙

### 2-1. 두 그룹

```
1그룹  참여 가능 (status=OPEN AND closesAt > 마감임계)  →  closesAt 오름차순
2그룹  나머지 (그 외 전부)                              →  closesAt 내림차순

두 그룹 모두, 마감이 같으면  →  참여자 많은 순  →  그래도 같으면 id
```

**앞의 두 줄은 DB 가, 셋째 줄의 참여자 수는 조회 뒤 서버가 세운다.** 나눈 이유는 4-5에 있다 — 한 줄로 요약하면 *"DB 에게 참여자 수로 정렬시키면 카드에 찍히는 수와 다른 수로 정렬된다."*

지금이 `09-15 14:00` 일 때 한 쪽은 이렇게 나온다.

| # | 그룹 | 이벤트 | `closesAt` |
|---|---|---|---|
| 1 | 1그룹 | 오늘 18:30 경기 (참여자 12명) | 18:00 |
| 2 | 1그룹 | 오늘 18:30 경기 (참여자 3명) | 18:00 |
| 3 | 1그룹 | 내일 경기 | 09-16 18:00 |
| 4 | 2그룹 | 오늘 낮경기 (방금 끝남) | 13:30 |
| 5 | 2그룹 | 어제 경기 | 09-14 18:00 |

**두 그룹 다 "지금에서 가까운 것 먼저"** 다. 1그룹을 통째로 위에 올리는 것만이 추가 규칙이고, 그 근거는 *"사용자가 목록에서 정하는 것은 지금 들어갈 수 있는 것 중 무엇이냐"* 다.

### 2-2. 왜 동률 처리가 필요한가

0-3 때문에 **같은 시각 시작 경기들은 마감이 정확히 같다.** 순서를 정해 두지 않으면 DB 가 같은 쿼리에도 매번 다른 순서를 줄 수 있고, 그러면 1쪽과 2쪽 사이에서 **같은 카드가 두 번 나오거나 건너뛰어진다.** 화면 순서는 FE 와 합의한 대로 참여자가 많은 쪽이 위이고(4-5), DB 쪽 최종 키는 `id` 다.

> `id` 를 남긴 이유: 이벤트는 경기 6시간 전에 생성되므로 **1그룹 대부분은 참여자가 0명**이다. 참여자 수까지 동률인 상태가 기본값에 가깝다.

## 3. 왜 쿼리를 둘로 갈랐나

0-2 때문에 `orderBy` 로 표현할 방법이 없다. 두 가지 시도가 모두 틀린다.

| 시도 | 결과 |
|---|---|
| `orderBy: { closesAt: 'asc' }` | **가장 오래전에 끝난 경기가 1번째**로 온다 |
| `orderBy: [{ status: 'asc' }, …]` | 저장값 기준이라 **화면 마감이 지난 `OPEN` 이 참여 가능 그룹 맨 앞**에 앉는다 (응답에는 `CLOSED` 라고 적힌 카드가) |

SQL 이라면 `ORDER BY (status='OPEN' AND closes_at > $1) DESC, …` 로 한 문장에 끝난다. 그러나 **raw 로 나가면 `WHERE` 도 함께 손으로 써야 한다.** 그 `WHERE` 는 [S15P21A503-583](https://ssafy.atlassian.net/browse/S15P21A503-583)이 만든 `buildEventListFilter` 객체이고, Prisma 에는 그 객체를 SQL 로 바꿔 주는 API 가 없다. 필터가 두 벌이 되면 나중에 한쪽만 고쳤을 때 **`totalElements` 는 필터 A 로 세고 `items` 는 필터 B 로 고르는** 상태가 되고, 타입 에러도 테스트 실패도 나지 않는다.

**그래서 Prisma 안에 머물고 그룹을 쿼리로 나눴다.** 티켓 본문이 제안한 raw 방식과 다른 선택이며, 담당자 확인을 받았다(계획서 6-2).

## 4. 코드

### 4-1. `sort` 파라미터 — 기본값을 DTO 에 적지 않는다

```ts
// dto/list-betting-events.query.dto.ts
export const EVENT_SORTS = ['closesAt', 'createdAt'] as const;
export type EventSort = (typeof EVENT_SORTS)[number];

@IsOptional()
@IsIn(EVENT_SORTS)
sort?: EventSort;
```

`@ApiPropertyOptional` 에 `default` 를 **일부러 넣지 않았다.** 공개는 `closesAt`, 관리자는 `createdAt` 이라 기본값이 하나가 아니다. DTO 가 값을 채우면 호출자가 자기 기본값을 정할 수 없다. 정의되지 않은 값은 `IsIn` 이 전역 `ValidationPipe` 로 400 을 만든다.

### 4-2. 기본값은 호출자가 넘긴다

```ts
// betting-events.service.ts
await this.queryEventPage(query, user, 'closesAt');   // listEvents        (공개)
await this.queryEventPage(query, user, 'createdAt');  // listEventsForAdmin (관리자)
```

두 목록이 같은 `queryEventPage` 를 공유하므로, 기본값을 그 안에 두면 관리자 목록까지 같이 바뀐다. **한 줄로 드러나는 자리에 뒀다.**

`queryEventPage` 는 이제 분기만 한다.

```ts
const closingSoon = (query.sort ?? defaultSort) === 'closesAt';
const { totalElements, rows } = closingSoon
  ? await this.readClosingSoonPage(where, closingThreshold, skip, size)
  : await this.readNewestPage(where, skip, size);
```

### 4-3. `readClosingSoonPage` — 그룹 2쿼리

```ts
// 참여 가능의 정의를 다시 적지 않는다 — `?status=OPEN` 이 쓰는 바로 그 조각이다.
const participable = buildStatusFilter(OPEN, closingThreshold);
const openWhere = { AND: [where, participable] };
const restWhere = { AND: [where, { NOT: participable }] };
```

**`AND` 배열이지 스프레드가 아니다.** `where` 는 `status=CLOSED` 일 때 최상위 `OR` 키를 쓰고 `participable` 은 `status`·`closesAt` 키를 쓴다. 스프레드로 합치면 같은 키를 뒤엣것이 덮어써 **상태 조건이 조용히 사라진다** — 583 계획서가 경고한 함정이 그대로 걸리는 자리다.

두 그룹은 서로의 여집합(`NOT`)이라 빠지거나 겹치는 행이 없고, 그래서 기존 `totalElements`·`totalPages` 계산이 그대로 맞는다.

쪽 자르기는 산수 세 줄이다.

```ts
const openTake = Math.min(Math.max(openCount - skip, 0), size);
const restTake = size - openTake;
const restSkip = Math.max(skip - openCount, 0);
```

| 예: 참여 가능 5건 · 전체 12건 · 한 쪽 8건 | 1그룹 | 2그룹 |
|---|---|---|
| 1쪽 (`skip 0`) | `skip 0, take 5` | `skip 0, take 3` |
| 2쪽 (`skip 8`) | `take 0` → **쿼리를 보내지 않는다** | `skip 3, take 8` |

### 4-4. 왜 한 트랜잭션인가

```ts
return this.prisma.$transaction(async (tx) => { /* 카운트 2 · 조회 2 */ },
  { isolationLevel: 'RepeatableRead' });
```

네 쿼리가 **같은 스냅샷**을 봐야 한다. 마감 임계는 요청 시각으로 고정돼 두 조회에 같은 값이 가므로 시간이 흘러서 생기는 문제는 없지만, **두 조회 사이에 인덱서가 `status` 를 커밋하면** 1그룹에서 읽힌 행이 2그룹에서도 읽혀 한 쪽에 같은 카드가 두 번 실린다.

```
T1  1그룹 조회: 9번이 아직 OPEN → 참여 가능 그룹에 실린다
T2  인덱서 커밋: 9번 → SETTLED
T3  2그룹 조회: 9번이 이제 "나머지" 이고 방금 끝났으니 맨 앞 → 또 실린다
```

읽기 전용이라 직렬화 실패는 나지 않는다. **덤으로 기존에 있던 어긋남도 사라진다** — 지금까지 `count` 와 `findMany` 는 별개 문장이라 서로 다른 스냅샷을 볼 수 있었다.

### 4-5. 동률 처리 — DB 와 서버가 나눠 맡는다

**DB 가 쓰는 동률 키는 `id` 뿐이다.**

```ts
const EVENT_TIE_BREAKER = [{ id: 'asc' }] satisfies Prisma.BettingEventOrderByWithRelationInput[];
```

참여자 수를 DB 에게 맡기지 않은 이유가 이 티켓에서 가장 미묘한 자리다. **Prisma 의 관계 `_count` 정렬에는 조건을 걸 수 없다.**

```ts
// be/src/generated/prisma/models/Bet.ts
export type BetOrderByRelationAggregateInput = {
  _count?: Prisma.SortOrder      // where 를 받는 칸이 없다
}
```

그런데 카드에 찍히는 참여자 수는 `POOLED_BET_STATUSES = [CONFIRMED]` 로 **확정된 것만** 센다. 그대로 `orderBy: { bets: { _count } }` 를 쓰면 `QUEUED`·`REJECTED` 행까지 세어져 이렇게 된다.

| | 카드에 찍히는 수 | DB 가 정렬에 쓰는 수 |
|---|---|---|
| A 경기 | **3명** | 3 |
| B 경기 | **2명** | 4 (확정 2 + 대기 1 + 거절 1) |

같은 마감 시각이면 **"2명" 카드가 "3명" 카드 위에 온다.** 보이는 값과 순서가 어긋나는 것이라 그대로 둘 수 없다.

**그래서 정확한 수를 손에 쥔 뒤에 다시 세운다.** 목록을 읽고 나면 `fetchPools` 가 카드에 찍을 값을 이미 센 상태다.

```ts
rows: closingSoon
  ? reorderTiesByParticipants(rows, pools, closingThreshold)
  : rows,
```

`reorderTiesByParticipants` 는 **마감이 같고 그룹이 같은 연속 구간만** 다시 세운다. 구간 밖은 손대지 않으므로 그룹 순서와 마감 순서는 DB 가 정한 그대로다.

```ts
const sameTie =
  head !== undefined &&
  head.closesAt.getTime() === row.closesAt.getTime() &&
  participable(head) === participable(row);
```

세는 함수는 **하나뿐이다.** `countParticipants` 를 재배열과 `toItem` 이 함께 쓴다 — 두 곳에서 따로 세면 순서와 표시가 갈린다. `Bet` 의 `@@unique([eventId, walletAddress])` 덕에 **한 경기에 한 지갑은 한 행**이라 행 수가 곧 참여자 수다.

⚠️ **남는 한계는 쪽 경계다.** 마감이 같은 묶음이 쪽을 가로지르면 그 너머는 손이 닿지 않는다 — DB 가 쪽을 `id` 로 잘랐기 때문이다(6-1).

### 4-6. `EVENT_CARD_SELECT` 를 상수로 뺀 이유

조회 지점이 하나에서 셋(최신순 · 1그룹 · 2그룹)으로 늘었다. **세 쿼리가 같은 칸을 읽어야** 한 쪽 안에서 카드 모양이 갈리지 않는다. `satisfies Prisma.BettingEventSelect` 를 붙여 리터럴 타입을 유지했으므로 행 타입 추론은 이전과 같다.

### 4-7. 스펙을 어떻게 갈랐나

기본 정렬이 바뀌면서 `findMany` 인자를 리터럴로 보던 스펙들이 영향을 받았다.

| 스펙 | 처리 |
|---|---|
| 상태 필터 5건 · 키워드/경기일 필터 5건 · 선택지·경기 칸 2건 · 페이지 기본값 2건 | **`sort: 'createdAt'` 을 명시**해 단일 쿼리 경로에서 본다 |
| 400 판정 3건 · 관리자 필터 1건 | 그대로 (쿼리 전에 던지거나 기본이 `createdAt`) |
| `마감 임박순 기본 정렬` describe | **신설 12건** (그룹 조회 8 + 동률 재배열 4) |

필터 스펙을 옮긴 이유는 **보려는 것이 where 조립이고 그것은 정렬과 무관**하기 때문이다. 그룹 경로에서 확인하면 기대값이 `{ AND: [{ status: 'OPEN', … }, { NOT: { status: 'OPEN', … } }] }` 처럼 읽는 사람에게 모순으로 보인다. 대신 **그룹 경로에도 같은 필터가 걸린다는 것**을 신설 스펙 하나로 따로 본다.

스펙 하네스에는 `$transaction` 목을 더했다 — 같은 클라이언트로 콜백을 실행하고 **격리 수준이 실려 나갔는지만** 인자로 확인한다.

### 4-8. e2e — 여기가 유일한 증명 자리

서비스 스펙은 Prisma 를 목으로 막아 **그룹을 어떻게 요청했는지까지만** 볼 수 있다. 두 그룹을 이어 붙인 결과가 실제로 그 순서인지, `RepeatableRead` 가 실제로 먹는지는 DB 가 있어야 보인다. e2e 5건을 새로 썼다.

- 참여 가능한 것이 먼저 오고 그 안에서 마감 임박순이다
- 화면 마감이 지난 `OPEN` 은 참여 가능 그룹에 끼지 않는다
- **마감이 같으면 참여자가 많은 쪽이 위다** (2명 → 1명 → 0명)
- `sort=createdAt` 은 등록 최신순이다
- 정의되지 않은 `sort` 값은 400 이다

기존 스펙 하나를 고쳤다. `그 칸을 빼면 두 경로의 본문이 같다` 는 공개·관리자 응답을 통째로 `toEqual` 로 비교하는데, **기본 정렬이 갈리면서 항목 순서가 달라져** 그대로 두면 실패한다. 그 스펙이 보려는 것은 정렬이 아니라 *"같은 조회자에게 같은 본문이 나가는가"* 이므로 공개 호출에 `?sort=createdAt` 을 붙여 정렬을 맞췄다.

`seedBet` 헬퍼의 논스 생성도 고쳤다. `@@unique([walletAddress, nonce])` 가 있어 지갑마다 논스가 유일해야 하는데, 기존 헬퍼는 지갑 주소만으로 만들어 **한 지갑이 두 이벤트에 거는 순간 충돌**했다. 이벤트 id 를 섞어 지갑 안에서 유일하게 만들었다.

## 5. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ `be` · `packages/shared` · `fe` 통과 (prettier 지적 2건은 고친 뒤 재실행) |
| `pnpm typecheck` | ✅ 4개 워크스페이스 전부 통과 |
| `pnpm test` | ✅ shared 80 · contracts 196 · be 단위 **1277** · be e2e **844** (29 skipped · 3 todo) 전부 통과 |
| `betting-events.service.spec.ts` 단독 | ✅ 151/151 |
| `betting-events-list.e2e-spec.ts` 단독 | ✅ 46/46 |

착수 전 확인한 것 (계획서 6-6):

- `BetOrderByRelationAggregateInput` 에 `where` 칸이 없다 → **관계 집계로는 확정 베팅만 세도록 정렬할 수 없다** (4-5 의 근거)
- `TransactionIsolationLevel.RepeatableRead` 가 생성 타입에 있다 → 격리 수준 지정이 가능
- `RepeatableRead` 는 **e2e 에서 실제 Postgres 로 동작을 확인**했다

**실행하지 못한 검증**: 계획서 검증표 9번(`pnpm fe:dev` 로 브라우저에서 `HOT` 태그 위치 눈으로 확인)은 하지 않았다. 서버 응답 순서는 e2e 로 증명했으나, FE 의 `hotEventId` 가 1번째 카드를 고르는 것까지는 화면으로 보지 않았다.

## 6. 남은 위험

### 6-1. 마감 동률 묶음이 쪽을 가로지르면 그 너머는 못 고친다

4-5 의 ⚠️ 그대로다. **화면에 함께 보이는 카드들의 순서는 정확하다** — 재배열이 그 쪽 안에서 정확한 수로 세우기 때문이다. 다만 **어떤 카드가 그 쪽에 오는지**는 DB 가 `id` 로 갈라 정하므로, 마감이 같은 묶음이 쪽 경계에 걸치면 1쪽에 올 자격이 있는 카드가 2쪽 머리에 남을 수 있다.

한 묶음은 보통 같은 시각에 시작하는 경기 수(≈5)이고 공개 목록 한 쪽은 8건이라 자주 걸리지는 않는다. **쪽과 무관하게 정확하려면 참여자 수가 컬럼이어야 한다** — `betting_events` 에 비정규화 칸을 두고 인덱서가 유지하는 방식이며 별건 티켓 규모다.

### 6-2. 쪽 사이 표류는 그대로 남는다

1쪽을 받고 2쪽을 요청하는 사이에 이벤트 하나가 마감되면 그룹을 건너 이동하고, 뒤 항목이 한 칸씩 당겨져 **쪽 경계의 카드 하나를 못 보고 지나칠 수 있다.** offset 페이지네이션의 구조적 한계이고 **지금까지도 있었다**(워커가 새 이벤트를 만들면 `createdAt desc` 목록 맨 앞에 끼어든다). 해법은 커서 페이지네이션이며 [S15P21A503-471](https://ssafy.atlassian.net/browse/S15P21A503-471)(replay 커서 전환)과 같은 성격의 별건이다.

### 6-3. `createdAt` 경로에는 동률 키가 없다

워커가 이벤트를 한 배치로 만들면 `createdAt` 이 같은 행이 생길 수 있고, 그때 관리자 목록의 쪽 경계에서 같은 일이 생길 수 있다. **이 티켓이 만든 문제가 아니라 원래 있던 것**이라 건드리지 않았다(계획서 5번).

### 6-4. `isolationLevel` 은 이 저장소에서 처음이다

기존 `$transaction` 8곳은 모두 기본값을 쓴다. 로컬·CI 의 e2e 로 동작을 확인했다.

**연결 풀러 걱정은 해당되지 않는다** — 저장소 어디에도 PgBouncer·pgpool 설정이 없고 `DATABASE_URL` 이 Postgres 를 직접 가리킨다(확인함). 트랜잭션 모드 풀러 뒤에서 생기는 문제는 지금 구성에 없다.

대신 **연결을 잡고 있는 시간이 늘어난다.** 대화형 트랜잭션은 콜백이 끝날 때까지 연결 하나를 점유하는데, 이 경로는 쿼리 네 개(2단계)를 돈다. 드라이버 어댑터의 풀 크기는 `pg` 기본값 10 이고 `DATABASE_URL` 의 `connection_limit` 은 무시된다(`docs/result/backend/raw/CMN-common-users.md` C-3 의 기존 지적). **목록이 최다 트래픽 엔드포인트**라 풀 크기를 손볼 때 이 경로를 함께 봐야 한다.

### 6-5. 왕복이 한 번 늘었다

공개 목록은 `카운트 2개 → 조회 1~2개` 로 2단계다(이전에는 count·findMany 를 한 번에 보냈다). 그룹 경계를 알기 전에는 어느 그룹에서 몇 건을 가져올지 정할 수 없어 피할 수 없다. 한 쪽이 8건인 화면에서 체감될 크기는 아니지만, **목록은 비로그인도 부르는 최다 트래픽 엔드포인트**라 기록해 둔다.
