# [S15P21A503-584] 베팅 이벤트 목록을 마감 임박순 기본 정렬로 전환 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-584](https://ssafy.atlassian.net/browse/S15P21A503-584) `[BE] 베팅 이벤트 목록을 마감 임박순 기본 정렬로 전환` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-584-event-list-default-sort` (develop `aa14a6d` 기준 — -583 머지 커밋) |
| 담당 | 조은진 (BE) · 우선순위 High |
| 관련 | [S15P21A503-574](https://ssafy.atlassian.net/browse/S15P21A503-574) `[FE] 목록 검색 조건 바` (**이 티켓이 blocks**) · [S15P21A503-583](https://ssafy.atlassian.net/browse/S15P21A503-583) `[BE] 키워드·경기일 필터` (relates, **선행**) |

**완료 기준** (티켓 원문)

- `sort=closesAt`(기본) / `sort=createdAt`. 그 외 값은 400
- 파라미터 없이 들어왔을 때 **참여 가능한 이벤트가 먼저** 오고, 그 안에서 마감 임박순이다
- **관리자 목록은** `createdAt desc` 기본을 유지한다 — `queryEventPage` 를 공유하므로 기본값을 **호출자 쪽에서** 정한다
- 쪽을 넘길 때 순서가 어긋나지 않는지 확인한다 (마감 임계가 요청 시각 기준이라 1쪽·2쪽 사이에 그룹이 바뀔 수 있다)
- `docs/api_convention.md` §7 의 *"정렬은 최신순 고정이므로 `sort` 파라미터 없음"* 서술을 정정한다

---

## 1. 왜 이 작업이 필요한가

목록은 지금 `orderBy: { createdAt: 'desc' }` 하나로 고정돼 있다 ([`betting-events.service.ts:685`](../../../be/src/modules/betting-events/betting-events.service.ts)). **"최신 등록순"은 사용자가 목록 앞에서 하는 판단과 아무 관계가 없다.** 사용자가 목록에서 정하는 것은 *"지금 들어갈 수 있는 게 뭐고, 그중 뭐가 곧 닫히나"* 인데 등록 시각은 그 둘 중 어느 것도 알려주지 않는다. 게다가 이벤트는 워커가 경기 6시간 전에 일괄 생성하므로(-491) **등록 순서는 사실상 경기 편성표 순서의 잔상**이고, 이미 끝난 경기와 아직 안 열린 경기가 등록 시각만으로 뒤섞인다.

FE 는 이 결핍을 이미 임시로 메우고 있다. [`PublicEventList.tsx:39`](../../../fe/src/features/betting-events/components/PublicEventList.tsx) 의 `hotEventId` 가 **받은 한 쪽 안에서** 마감이 가장 가까운 `OPEN` 을 찾아 `HOT` 을 붙인다. 주석이 "임시 기준"이라고 스스로 적어 뒀다. 한 쪽(공개 목록은 8건)만 보고 고르므로 **정말 마감이 임박한 이벤트가 2쪽에 있으면 그 태그는 틀린 곳에 붙는다.** 서버가 마감 임박순으로 내려주면 그 판정이 저절로 맞아떨어진다(1번째 카드).

## 2. 현재 상태

### 2-1. 정렬이 박혀 있는 자리는 한 줄이다

[`queryEventPage`](../../../be/src/modules/betting-events/betting-events.service.ts) (`betting-events.service.ts:669`)

```ts
const where = buildEventListFilter(query, closingThreshold);

const [totalElements, rows] = await Promise.all([
  this.prisma.bettingEvent.count({ where }),
  this.prisma.bettingEvent.findMany({
    where,
    orderBy: { createdAt: 'desc' },   // ← 여기 한 줄
    skip: (page - 1) * size,
    take: size,
    select: { /* 카드 필드 */ },
  }),
]);
```

`listEvents`(공개)와 `listEventsForAdmin`(관리자)이 **이 함수를 공유한다.** 그래서 기본값을 이 함수 안에서 정하면 두 목록이 같이 바뀐다 — 완료 기준이 금지한 것이다. **기본값은 호출자가 넘긴다.**

### 2-2. "참여 가능"은 컬럼이 아니다 — 이 티켓의 핵심 난점

`status` 컬럼에 `OPEN` 이 박혀 있어도 **화면 마감**(`closesAt − CLOSE_MARGIN_SECONDS`)이 지났으면 API 는 그것을 `CLOSED` 로 내려준다. 마감 잡이 폴링 주기만큼 늦게 도는 구간을 가리기 위한 설계다 (`deriveStatus`·`buildStatusFilter`).

```ts
// buildStatusFilter(OPEN, threshold) — 참여 가능의 정의
{ status: 'OPEN', closesAt: { gt: closingThreshold } }
```

즉 **참여 가능 = 두 컬럼의 조합이고, 저장된 값 하나로는 표현되지 않는다.** 여기서 두 가지가 따라온다.

| 시도 | 왜 안 되나 |
|---|---|
| `orderBy: { closesAt: 'asc' }` 하나로 끝낸다 | **가장 오래전에 끝난 경기가 1번째로 온다.** 지난주 경기가 목록 맨 앞이다 |
| `orderBy: [{ status: 'asc' }, { closesAt: 'asc' }]` | 저장값 기준이라 **화면 마감이 지난 `OPEN` 행이 OPEN 그룹 맨 앞에 온다.** 응답에는 `CLOSED` 라고 적힌 카드가 참여 가능 그룹 1번째에 앉는다 |

그래서 **A안**(티켓 확정)은 복합 정렬이다.

```
1그룹  참여 가능 (status=OPEN AND closesAt > 임계)  →  closesAt 오름차순 (곧 닫히는 것 먼저)
2그룹  나머지 (그 외 전부)                          →  closesAt 내림차순 (최근에 끝난 것 먼저)

동률(= closesAt 이 같음)이면  →  참여자 많은 것 먼저  →  그것도 같으면 id
```

> **⟲ 구현 중 변경** — 동률 키를 **DB 가 아니라 조회 뒤에** 적용한다. Prisma 의 관계 `_count`
> 정렬에 조건을 걸 수 없어 DB 에게 맡기면 접수·거절 행까지 세어지고, 그 결과 *"2명 카드가
> 3명 카드 위"* 가 된다 — **보이는 값과 순서가 어긋나는 것이 가장 나쁘다.** 그래서 DB 는
> `closesAt` 과 `id` 로만 세우고(정확·결정적), 정확한 수를 손에 쥔 뒤 **마감이 같은 구간
> 안에서만** 다시 세운다(`reorderTiesByParticipants`). 남는 한계는 3-2 의 ⚠️ 로 옮겼다.

**동률은 예외가 아니라 일상이다.** `closesAt = startsAt − 30분`(`EVENT_CLOSE_LEAD_MS`)으로 일정하게 계산되므로 **같은 시각에 시작하는 그날 경기 5개는 `closesAt` 이 정확히 같다.** 동률 키가 없으면 그 5건의 순서를 DB 가 매번 다르게 줄 수 있고, 쪽 경계에서 카드가 중복되거나 누락된다.

Prisma `orderBy` 는 파생 조건을 정렬 키로 못 쓴다. **DB 가 정렬하게 하려면 그룹을 쿼리로 갈라야 한다.**

### 2-3. 필터는 이미 객체 하나로 조립돼 있다 (-583)

`buildEventListFilter(query, closingThreshold)` 가 `status`·`q`·`from`·`to` 를 한 `Prisma.BettingEventWhereInput` 으로 만들고 `count` 와 `findMany` 가 **같은 객체**를 본다. 이 티켓이 무엇을 하든 **그 객체를 그대로 재사용해야 한다** — 조건을 다시 적는 순간 두 벌이 갈라진다.

⚠️ -583 이 남긴 경고가 여기에 바로 걸린다. 그 객체는 `status=CLOSED` 일 때 **최상위 `OR` 키를 쓴다.** 그 위에 참여 가능 조건(`status`·`closesAt` 키)을 **스프레드로** 얹으면 키가 겹쳐 조용히 덮어쓴다. 이 티켓은 스프레드를 쓰지 않는다 — 3-2 참고.

### 2-4. 인덱스

```prisma
@@index([status, closesAt])   // 1그룹 쿼리가 그대로 쓴다
@@index([createdAt])          // createdAt 정렬
@@index([startsAt])           // -583 이 추가
```

DB 가 쓰는 정렬 키는 `closesAt` 과 `id` 뿐이다 — 관계 집계를 쓰지 않으므로 조인도 없다. **새 인덱스가 필요한 자리가 아니다.**

1그룹(`status='OPEN' AND closes_at > $1` → `closes_at ASC`)은 `[status, closesAt]` 인덱스로 필터와 정렬이 한 번에 해결된다. 2그룹은 `NOT(...)` 부정이라 인덱스가 안 먹고 정렬이 필요하지만 **테이블 규모가 KBO 일정 기준 연 700여 건**이라 정렬 비용이 문제가 되는 크기가 아니다. **인덱스를 새로 추가하지 않는다** (= 마이그레이션 없음).

## 3. 무엇을 할 것인가

### 3-1. `dto/list-betting-events.query.dto.ts` — `sort` 추가

```ts
/** 목록 정렬 키. `closesAt` 은 복합 정렬이다 — 참여 가능 먼저(마감 임박순), 나머지는 마감 내림차순. */
export const EVENT_SORTS = ['closesAt', 'createdAt'] as const;
export type EventSort = (typeof EVENT_SORTS)[number];

@ApiPropertyOptional({ enum: EVENT_SORTS, description: '…기본값은 경로마다 다르다…' })
@IsOptional()
@IsIn(EVENT_SORTS)
sort?: EventSort;
```

- **DTO 에 `default` 를 적지 않는다.** 공개는 `closesAt`, 관리자는 `createdAt` 이라 기본값이 하나가 아니다. DTO 가 채우면 호출자가 정할 방법이 사라진다.
- 그 외 값은 `IsIn` 이 전역 `ValidationPipe` 로 400 을 만든다 — 완료 기준 1번이 이것으로 끝난다.

### 3-2. `betting-events.service.ts` — 그룹 2회 쿼리

`queryEventPage(query, user)` → `queryEventPage(query, user, defaultSort)`. `listEvents` 는 `'closesAt'`, `listEventsForAdmin` 은 `'createdAt'` 을 넘긴다. **기본값이 호출자에 있다는 사실이 두 줄로 드러난다.**

`sort === 'createdAt'` 이면 **지금 경로 그대로** 돈다 (count 1회 + findMany 1회). 아래는 `closesAt` 경로다.

```ts
const where = buildEventListFilter(query, closingThreshold);
// 참여 가능의 정의를 다시 적지 않는다 — status=OPEN 필터가 쓰는 바로 그 조각이다.
const participable = buildStatusFilter(OPEN, closingThreshold);

// ⚠️ 스프레드가 아니라 AND 배열이다. where 는 status=CLOSED 일 때 최상위 OR 을 쓰고
//    participable 은 status·closesAt 키를 쓴다 — 스프레드로 합치면 서로를 덮어쓴다.
const openWhere = { AND: [where, participable] };
const restWhere = { AND: [where, { NOT: participable }] };

const [totalElements, openCount] = await Promise.all([
  this.prisma.bettingEvent.count({ where }),
  this.prisma.bettingEvent.count({ where: openWhere }),
]);

// 요청한 쪽(skip .. skip+size)이 두 그룹에 걸친 만큼씩 잘라 가져온다.
const skip = (page - 1) * size;
const openTake = Math.min(Math.max(openCount - skip, 0), size);
const restTake = size - openTake;
const restSkip = Math.max(skip - openCount, 0);

// DB 쪽 동률 키는 id 뿐이다. 참여자 수는 조회 뒤에 다시 세운다.
const TIE = [{ id: 'asc' }] as const;

const [openRows, restRows] = await Promise.all([
  openTake > 0
    ? findMany({ where: openWhere, orderBy: [{ closesAt: 'asc' }, ...TIE], skip, take: openTake })
    : [],
  restTake > 0 && restSkip < totalElements - openCount
    ? findMany({ where: restWhere, orderBy: [{ closesAt: 'desc' }, ...TIE], skip: restSkip, take: restTake })
    : [],
]);

const rows = [...openRows, ...restRows];
```

#### 네 쿼리를 한 스냅샷으로 묶는다 — `RepeatableRead`

위 네 쿼리(카운트 2 · 조회 2)는 **하나의 읽기 전용 트랜잭션 안에서 돈다.**

```ts
return this.prisma.$transaction(async (tx) => { /* 위 네 쿼리 */ },
  { isolationLevel: 'RepeatableRead' });
```

**묶지 않으면 한 페이지 안에서 카드가 중복되거나 빠질 수 있다.** 마감 임계는 요청 시작 때 한 번 계산해 두 조회에 같은 값으로 넘기므로 시간이 흘러서 생기는 문제는 아니다. 생기는 경로는 하나다 — **두 조회 사이에 인덱서가 `status` 를 커밋할 때**다.

```
T1  1그룹 조회: 9번이 아직 OPEN → 참여 가능 그룹에 실린다
T2  인덱서 커밋: 9번 → SETTLED
T3  2그룹 조회: 9번이 이제 "나머지"이고 방금 끝났으니 맨 앞 → 또 실린다
```

`RepeatableRead` 는 트랜잭션 시작 시점의 스냅샷을 끝까지 유지하므로 네 쿼리가 **같은 시점의 DB** 를 본다. 읽기 전용이라 직렬화 실패는 나지 않는다(쓰기 충돌에서만 발생).

**덤으로 지금 코드에 이미 있는 어긋남도 없어진다** — 현재도 `count` 와 `findMany` 는 별개 문장이라 서로 다른 스냅샷을 볼 수 있어 `totalElements` 와 항목이 미세하게 어긋날 수 있다. ⚠️ **이 저장소에서 `isolationLevel` 을 쓰는 첫 자리다** (기존 `$transaction` 8곳은 모두 기본값). 연결 풀 설정과 충돌하지 않는지 구현 때 확인한다.

**두 그룹은 서로의 여집합이다.** `NOT(status='OPEN' AND closesAt > 임계)` 이고 두 컬럼 모두 NOT NULL 이라 빠지거나 겹치는 행이 없다 — `totalElements` 와 쪽 계산이 지금 그대로 맞는다.

#### 동률 처리 — DB 는 `id`, 참여자 수는 조회 뒤에 (FE 합의)

같은 시각에 마감되는 경기가 여러 개면 **사람이 많이 붙은 판을 위에 올린다** — FE 와 합의한 기준이다. 문제는 **그 수로 DB 에게 정렬시킬 수 없다**는 것이다.

카드의 참여자 수는 `POOLED_BET_STATUSES = [CONFIRMED]` 로 **확정만** 센다(`betting-events.service.ts:129`). 그런데 Prisma 의 관계 `_count` 정렬에는 조건을 걸 수 없다 — 생성 타입이 그렇게 생겼다.

```ts
// be/src/generated/prisma/models/Bet.ts
export type BetOrderByRelationAggregateInput = { _count?: Prisma.SortOrder }
//                                             where 를 받는 칸이 없다
```

그대로 쓰면 `QUEUED`(릴레이어 대기, 3~6초)·`REJECTED`(전송 실패 후 재시도 전, **기한 없음**) 행까지 세어져 이런 화면이 나온다.

| | 카드에 찍히는 수 | DB 가 정렬에 쓰는 수 |
|---|---|---|
| A 경기 | **3명** | 3 |
| B 경기 | **2명** | 4 (확정 2 + 대기 1 + 거절 1) |

**보이는 값과 순서가 어긋나는 것이 가장 나쁘다.** 그래서 순서를 둘로 나눈다.

```
DB   : 그룹 → closesAt → id            ← 정확하고 결정적. 관계 집계 정렬을 안 쓴다
조회 뒤: 마감이 같은 구간 안에서만 정확한 참여자 수로 재배열
```

정확한 수는 이미 손에 있다 — `fetchPools` 가 카드에 찍을 값을 그때 센다. **`countParticipants` 하나를 재배열과 `toItem` 이 함께 써서** 순서와 표시가 갈릴 자리를 없앤다.

**`id` 는 DB 쪽 최종 키로 남는다.** 1그룹 이벤트는 경기 6시간 전에 생성되므로 **대부분 참여자가 0명**이고, 그때 순서를 정해 두지 않으면 쪽 경계에서 카드가 중복되거나 빠진다.

⚠️ **남는 한계 — 쪽 경계.** 마감이 같은 묶음이 쪽을 가로지르면 그 너머는 손이 닿지 않는다. DB 가 쪽을 `id` 로 잘랐으므로 1쪽에 올 자격이 있는 카드가 2쪽 머리에 남을 수 있다. 한 묶음은 보통 같은 시각 시작 경기 수(≈5)이고 한 쪽은 8건이라 자주 걸리지 않는다. 쪽과 무관하게 정확하려면 참여자 수를 컬럼으로 들고 인덱서가 유지해야 하고 **별건 규모**다(5번).

지금 `createdAt` 정렬에는 동률 키가 없지만 **이번에 만드는 경로에만 넣는다** (기존 경로 변경은 범위 밖 — 5번).

#### 왜 티켓이 적은 raw 쿼리 방식이 아닌가

티켓 본문은 *"raw 쿼리로 정렬된 id 를 뽑고 그 순서대로 재배열"* 을 제안했다. **그러면 `status`·`q`·`from`·`to` 필터를 손으로 쓴 SQL 에 한 벌 더 적어야 한다** — `buildEventListFilter` 와 영영 갈라지는 두 번째 진실이 생기고, -583 이 방금 만든 `ILIKE`·KST 경계 계산이 복사된다. **필터 조건을 다시 적지 않는 것**이 위 방식을 고른 이유다. Prisma 객체를 그대로 `AND` 안에 넣으면 필터는 한 곳에만 있다.

대가는 **왕복 한 번 증가**다 (카운트 2개 → 페이지 2개, 순차 2단계). 지금은 count·findMany 를 한 번에 보낸다. 그룹 경계를 알기 전에는 어느 그룹에서 몇 건을 가져올지 정할 수 없어 피할 수 없고, 한 쪽이 8건인 공개 목록에서 체감될 크기는 아니다. **이 판단이 틀렸다고 보면 6-2 에 표시했다.**

### 3-3. Swagger — 두 컨트롤러

- [`betting-events.controller.ts:50`](../../../be/src/modules/betting-events/betting-events.controller.ts): `'전 상태 이벤트를 최신순으로 돌려준다'` → 마감 임박순 기본. `@ApiEnvelope` 의 `description: '조회 성공. 최신순, …'` 도 같이 고친다.
- [`admin-betting-events.controller.ts:107`](../../../be/src/modules/betting-events/admin-betting-events.controller.ts): 관리자는 `createdAt desc` 유지라는 것과, **`sort=closesAt` 을 명시하면 공개와 같은 순서를 볼 수 있다**는 것을 적는다.
- 양쪽 모두 적을 것: **동률(같은 마감 시각)이면 참여자가 많은 쪽이 먼저**라는 것과, 그 수가 **카드의 참여자 수와 미세하게 다를 수 있다**는 것 (3-2 의 ⚠️).
- 양쪽 모두 적을 것: **정렬 기준이 `closesAt`(마감)이지 `startsAt`(경기 시작)이 아니라는 것.** -583 의 `from`·`to` 는 `startsAt` 을 거르므로 **거르는 값과 정렬하는 값이 다르다.** 이것을 안 적으면 다음 사람이 반드시 헷갈린다.

### 3-4. `docs/api_convention.md` §7

404행 `- 정렬은 최신순 고정이므로 sort 파라미터 없음` 을 정정한다. 그 문서가 이미 쓰는 `> **✅ 구현됐다**` 주석 형식을 따르고 **두 경로의 기본값이 다르다는 것**과 근거 티켓(-584)을 적는다.

### 3-5. 스펙

[`betting-events.service.spec.ts`](../../../be/src/modules/betting-events/betting-events.service.spec.ts) 의 `describe('BettingEventsService.listEvents')`(774행~)가 기본 경로를 쓴다. 기본값이 바뀌므로 **`findMany` 인자를 리터럴로 보는 스펙들이 영향을 받는다.**

| | 스펙 | 처리 |
|---|---|---|
| 정렬 | `최신순으로 정렬하고 page 를 skip 으로 바꾼다`(904행) | 기대값 교체 — 이 티켓이 바꾸는 동작 그 자체 |
| 상태 필터 | `status 를 안 주면…` · `status=OPEN…` · `status=CLOSED…` · `status=%s 는 저장값 그대로`(2건) | **`sort: 'createdAt'` 을 주어 단일 경로에서 본다** |
| -583 필터 | `q…` · `from 단독` · `to 단독` · `from 과 to 가 같으면` · `status 와 AND 로 묶인다`(5건) | 같음 |
| 400 판정 | `from > to` · 없는 날짜 2건 | 영향 없음 (쿼리 전에 던진다) |
| 관리자 | `관리자 목록에도 같은 필터가 걸린다` | 영향 없음 (기본이 `createdAt`) |

> **왜 `sort: 'createdAt'` 으로 옮기나.** 저 스펙들이 보는 것은 **where 조립**이고 그것은 정렬과 무관하다. 그룹 경로에서 확인하면 기대값이 `{ AND: [ { status: 'OPEN', … }, { NOT: { status: 'OPEN', … } } ] }` 처럼 **읽는 사람이 모순으로 오해할 모양**이 된다. 필터 검증은 단일 경로에 그대로 두고, **그룹 경로에서도 같은 base 필터가 양쪽 그룹에 들어가는지는 새 스펙 한 건으로 따로 본다.**

새로 쓸 것 (`describe('마감 임박순 기본 정렬')`):

1. 기본 호출이 1그룹을 `closesAt asc`, 2그룹을 `closesAt desc` 로 요청하고 **두 그룹 모두 동률 키가 `id asc`** 다 (참여자 수는 DB 로 정렬하지 않는다)
2. 두 그룹 쿼리가 **같은 마감 임계 시각**을 쓴다 (한 요청 안에서 경계가 흔들리지 않는다)
3. 쪽이 두 그룹에 걸칠 때 `skip`·`take` 가 옳게 갈린다 (`openCount=5`, `page=1 size=8` → 1그룹 take 5 · 2그룹 skip 0 take 3)
4. 쪽이 2그룹 안에만 있을 때 1그룹 쿼리를 **보내지 않는다** (`openCount=5`, `page=2 size=8` → 2그룹 skip 11)
5. 필터가 두 그룹 모두에 걸린다 (`q` 를 준 채 기본 정렬)
6. `sort=createdAt` 은 지금 경로 그대로 한 번만 쿼리한다
7. 관리자 목록은 파라미터 없이 `createdAt desc` 다
8. 관리자도 `sort=closesAt` 을 주면 그룹 경로를 탄다

### 3-6. e2e — 한 건은 **반드시** 깨진다

[`be/test/betting-events-list.e2e-spec.ts:570`](../../../be/test/betting-events-list.e2e-spec.ts) 의 `그 칸을 빼면 두 경로의 본문이 같다` 는 이벤트 2건(`OPEN` 1시간 뒤 마감 · `SETTLED` 1시간 전 마감)을 심고 **공개 응답 본문 전체와 관리자 응답을 `toEqual` 로 비교**한다. 이 티켓 뒤로는 **두 목록의 항목 순서가 달라지므로**(공개 = 참여 가능 먼저, 관리자 = 등록 최신순) 그대로 두면 실패한다.

**공개 호출에 `?sort=createdAt` 을 붙여 고친다.** 그 스펙이 보려는 것은 *"같은 조회자에게 같은 본문이 나가는가"* 이지 정렬이 아니다. 왜 붙였는지 주석으로 남긴다. (나머지 e2e 는 1건만 심고 `items[0]` 을 보므로 영향 없다 — 확인함.)

**e2e 를 한 건 새로 쓴다** (6-6): 같은 `closesAt` 이벤트 3건에 `CONFIRMED` 베팅을 2·0·1건 심고, 공개 목록이 그 순서로 내려주는지 본다. 목 스펙은 `orderBy` 인자만 확인할 수 있어 **DB 가 실제로 그렇게 정렬하는지는 이것으로만 증명된다.**

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. `sort` 가 없는 값이면 400 | `?sort=title` → `VALIDATION_FAILED` (DTO `IsIn`) |
| 2. 공개 기본이 그룹 정렬이다 | 서비스 스펙 — `findMany` 1번째 호출의 `orderBy` 가 `[{closesAt:'asc'},{id:'asc'}]` |
| 2-1. 동률이 참여자 순으로 갈린다 | 서비스 스펙 — 같은 `closesAt` 행 셋에 집계를 다르게 물리고 **응답 순서**를 본다. 마감·그룹이 다르면 섞지 않는 것도 함께 본다. e2e 로 실 DB 에서 한 번 더 확인한다 |
| 3. 참여 가능이 먼저 온다 | 화면 마감이 지난 `OPEN` 을 섞어 심고 **그 카드가 2그룹으로 가는지** 확인 (저장값 정렬이면 1그룹 맨 앞에 온다 — 2-2 의 함정) |
| 4. 관리자 기본이 그대로다 | `listEventsForAdmin` 에 파라미터 없이 → `orderBy: { createdAt: 'desc' }`, findMany 1회 |
| 5. 쪽 경계 계산 | 3-5 의 신규 스펙 3·4 |
| 6. 두 그룹이 같은 임계를 본다 | 두 쿼리 인자의 임계 시각이 동일 |
| 6-1. 네 쿼리가 한 트랜잭션이다 | `$transaction` 목이 `{ isolationLevel: 'RepeatableRead' }` 로 불린다. 한 페이지 안의 중복·누락을 막는 장치다 |
| 7. 필터가 살아 있다 | `?status=CLOSED&q=한화` 가 1그룹을 비우고 2그룹만 돌려준다 |
| 8. 회귀 | `pnpm lint` · `pnpm typecheck` **MR 직전 각 1회** · `pnpm test` |
| 9. 눈으로 | `pnpm fe:dev` — 공개 목록 1번째 카드에 `HOT` 이 붙고 그것이 마감이 가장 가까운 이벤트다 |

## 5. 하지 않을 것

- **필터를 건드리지 않는다.** `q`·`from`·`to`·`status` 는 -583 그대로다. `from`·`to` 는 여전히 `startsAt` 을 거르고 정렬만 `closesAt` 이다 (3-3 에 적는다).
- **인덱스·마이그레이션을 만들지 않는다.** 1그룹은 `[status, closesAt]` 이 그대로 받고, 2그룹은 부정 조건이라 어떤 인덱스도 못 쓴다 — 연 700여 건 규모에서 문제가 아니다 (2-4).
- **`betting_events` 에 참여자 수 비정규화 칸을 만들지 않는다.** 정렬이 세는 수와 카드의 수를 정확히 일치시키는 유일한 방법이지만 인덱서가 유지해야 하는 상태가 하나 더 느는 일이고, 이 MR 의 범위가 아니다 (3-2 의 ⚠️). 필요해지면 별건이다.
- **`createdAt` 경로에 `id` 2차 키를 넣지 않는다.** 동률(같은 밀리초 생성) 시 순서가 흔들릴 여지는 **지금도 있지만** 이 티켓이 만든 문제가 아니다. 고칠 만하면 별건이다 (6-3).
- **커서 페이지네이션으로 바꾸지 않는다.** 쪽 사이 표류(6-4)의 진짜 해법이지만 응답 계약이 통째로 바뀐다. 선례가 [S15P21A503-471](https://ssafy.atlassian.net/browse/S15P21A503-471)(replay 커서 전환)로 이미 별건이다.
- **응답에 정렬 기준을 싣지 않는다.** FE 는 자기가 보낸 쿼리를 안다.
- **FE 를 건드리지 않는다.** `BettingEventListQuery`(`fe/src/features/betting-events/model/types.ts:207`)에 `sort` 가 없지만 **안 보내면 새 기본값을 받으므로 고칠 것이 없다.** `HOT` 태그 기준을 서버 값으로 바꾸는 것은 -574/-500 계열 FE 티켓의 몫이다.
- **`ORDER BY` 를 raw SQL 로 쓰지 않는다** (3-2 후반).

## 6. 알아 둘 것 / 열린 질문

### 6-1. -583 이 develop 에 들어간 뒤에 시작한다

이 티켓은 `buildEventListFilter`·`buildStatusFilter`(-583 이 다듬은 것)와 -583 이 쓴 필터 스펙을 **직접 고친다.** -583 MR 이 머지되기 전에 develop 에서 브랜치를 따면 같은 함수·같은 스펙 블록에서 충돌한다. **머지된 develop 에서 딴다.**

### 6-2. ✅ 확정 — 티켓이 적은 raw 방식 대신 그룹 2회 쿼리로 간다

티켓 본문은 raw 쿼리로 id 를 뽑는 방식을 적었고 이 계획은 **Prisma 2회 쿼리**로 간다. 바꾼 이유는 하나다 — **필터 조건을 SQL 에 다시 적지 않기 위해서**(3-2). 비용은 왕복 1회 증가다. 두 방식 모두 완료 기준을 만족하고 응답 계약은 같다. **담당자 확인을 받아 이 방식으로 확정했다 (2026-09-15).**

**저장소가 raw 를 금지하지는 않는다.** 컨벤션 문서에는 raw SQL 규칙이 없고(확인함), [`be/src/balance/ledger.ts:38`](../../../be/src/balance/ledger.ts) 이 선례다 — Prisma 의 `where` 로는 컬럼끼리 비교할 수 없어 원장 갱신을 `$executeRaw` 로 쓰면서 **① 왜 Prisma 로 안 되는지 적고 ② raw 를 그 파일 하나에 가두고 ③ 통합 스펙으로 덮었다.** 584 가 raw 로 간다면 같은 세 조건을 지켜야 한다.

**그럼에도 여기서는 사정이 다르다.** 원장은 Prisma 로 **불가능한** 일이었고, 이 정렬은 **가능한데 쿼리가 두 번**인 일이다. 잃는 것은 타입 검사(`$queryRaw<T>` 의 `T` 는 검증이 아니라 선언이다)와 필터 단일 정본이며, 후자가 깨지면 **`totalElements` 와 `items` 가 서로 다른 조건으로 계산되어 조용히 어긋난다.**

### 6-3. `sort` 는 공개·관리자 어느 쪽에서든 쓸 수 있다

DTO 를 공유하므로 관리자도 `?sort=closesAt` 을, 공개도 `?sort=createdAt` 을 쓸 수 있다. **기본값만 다르다.** 의도한 것이고 e2e 동일성 스펙(3-6)이 바로 그 성질을 쓴다.

### 6-4. 쪽 사이 표류 — 완료 기준 4번에 대한 답

마감 임계는 **요청 시각 기준**이라 1쪽을 받고 2쪽을 요청하는 사이에 이벤트 하나가 마감될 수 있다. 그 이벤트는 1그룹 맨 앞(가장 곧 닫히는 것)에 있다가 2그룹 맨 앞(가장 최근에 닫힌 것)으로 **그룹을 건너 이동**하고 뒤 항목이 전부 한 칸씩 앞으로 당겨진다. 결과적으로 쪽 경계에 있던 카드 하나를 **못 보고 지나칠 수 있다.**

- **한 요청 안에서는 어긋나지 않는다** — 임계를 한 번 계산해 두 쿼리에 같이 넘기고(검증 6번), 네 쿼리를 `RepeatableRead` 트랜잭션으로 묶어 같은 스냅샷을 보게 한다(3-2). **아래 표류는 요청과 요청 사이의 문제이고, 쿼리를 한 번으로 줄여도(raw) 그대로 남는다.**
- **쪽 사이는 offset 페이지네이션의 구조적 한계**이고 지금도 있다 — 워커가 새 이벤트를 만들면 `createdAt desc` 목록 맨 앞에 끼어들어 같은 일이 벌어진다. 오히려 마감 임박순 쪽이 **사건 발생 빈도가 낮다** (생성은 하루 5건, 마감 통과는 각 이벤트당 1회).
- 해법은 커서 페이지네이션이고 별건이다 (5번). **결과 문서에 남은 위험으로 적는다.**

### 6-5. `NOT` 도 Prisma 가 만든다

`NOT: { status, closesAt }` 은 `NOT (status = $1 AND closes_at > $2)` 로 나간다. 두 컬럼 모두 NOT NULL 이라 3값 논리 함정이 없다 — 스키마가 바뀌어 NULL 이 허용되면 이 줄이 조용히 깨지는 자리다.

### 6-6. 참여자 수 동률 키는 e2e 로만 증명된다

서비스 스펙은 Prisma 를 목으로 막으므로 **`orderBy` 에 그 키를 넘겼다는 것까지만** 확인된다. `bets: { _count: 'desc' }` 가 Prisma 7.9.1 에서 실제로 기대한 SQL 로 나가는지는 **DB 를 띄운 e2e 에서만 보인다**(3-6). 관계 집계 정렬은 이 저장소에서 처음 쓰는 기능이라 **구현 첫 단계에서 이것부터 확인하고, 안 되면 계획을 고쳐 알린다.**
