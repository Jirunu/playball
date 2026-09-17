# [S15P21A503-583] 베팅 이벤트 목록에 키워드·경기일 필터 추가 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-583](https://ssafy.atlassian.net/browse/S15P21A503-583) `[BE] 베팅 이벤트 목록에 키워드·경기일 필터 추가` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-583-event-list-filters` (develop `07e2ec9` 기준) |
| 담당 | 조은진 (BE) · 우선순위 High |
| 관련 | [S15P21A503-574](https://ssafy.atlassian.net/browse/S15P21A503-574) `[FE] 베팅 이벤트 목록 검색 조건 바` (**이 티켓이 blocks**) · [S15P21A503-584](https://ssafy.atlassian.net/browse/S15P21A503-584) `[BE] 목록을 마감 임박순 기본 정렬로 전환` (relates, **별건**) |

**완료 기준** (티켓 원문)

- `q`: `title` 부분 일치(대소문자 무시). 미전달이면 필터를 걸지 않는다
- `from`·`to`: `YYYY-MM-DD`, 각각 단독 사용 가능. **KST 양끝 포함**(`from` 00:00:00 ~ `to` 23:59:59.999 KST)으로 `startsAt` 범위를 조회한다
- `from > to` 는 400
- `BettingEvent.startsAt` 인덱스 추가 (마이그레이션 포함)
- Swagger 갱신 + 서비스 스펙 추가

---

## 1. 왜 이 작업이 필요한가

FE 가 목록 위에 검색 조건 바(-574)를 붙이려는데, 서버가 받는 파라미터가 `page`·`size`·`status` 뿐이다. 지금 상태로 검색을 만들면 **FE 가 한 페이지(최대 100건)를 받아서 브라우저에서 거르는 수밖에 없다** — 그러면 "9월 14일 경기"를 검색해도 1페이지 안에 그 경기가 없으면 0건으로 보인다. 페이지네이션과 클라이언트 필터는 같이 쓸 수 없다. 거르는 일은 DB 가 해야 한다.

**날짜 기준이 `startsAt` 인 이유**는 티켓에 적힌 그대로다. 카드에 날짜로 찍히는 값이 `startsAt` 이라, `closesAt` 으로 거르면 마감과 경기가 날짜 경계를 넘는 이벤트에서 "9월 14일로 검색했는데 09.15 카드가 나온다" 가 된다. 필터 기준과 눈에 보이는 값은 같아야 한다.

**KST 로 읽는 이유**는 `startsAt` 이 `Timestamptz` 라 DB 에는 UTC 로 들어 있기 때문이다. KBO 경기는 대부분 18:30 KST = 09:30 UTC 라 날짜가 안 밀리지만, **14:00 KST 이전에 시작하는 낮 경기는 UTC 로 읽으면 전날**이다 (예: 09-14 13:00 KST = 09-14 04:00 UTC 는 같은 날이지만, 09-14 08:00 KST 는 09-13 23:00 UTC). 사용자가 달력에서 고르는 날짜는 KST 달력이므로 경계를 KST 로 잡아야 주말 낮 경기가 하루 밀려 보이지 않는다.

## 2. 현재 상태

### 2-1. 지금 목록이 받는 것

[`dto/list-betting-events.query.dto.ts`](../../../be/src/modules/betting-events/dto/list-betting-events.query.dto.ts) — `page`·`size`·`status` 셋뿐이다. 전역 `ValidationPipe` 에 `forbidNonWhitelisted` 가 걸려 있어 **여기 없는 쿼리 파라미터를 보내면 지금은 400** 이다. 즉 `?q=한화` 는 현재 조용히 무시되는 게 아니라 에러다.

### 2-2. where 를 만드는 자리

[`betting-events.service.ts:1590`](../../../be/src/modules/betting-events/betting-events.service.ts) `buildStatusFilter(status, closingThreshold)` 가 `Prisma.BettingEventWhereInput` 을 통째로 만들어 돌려주고, [`queryEventPage`](../../../be/src/modules/betting-events/betting-events.service.ts) 가 그것을 `count` 와 `findMany` 에 **같은 객체로** 넘긴다.

```ts
const where = buildStatusFilter(query.status, closingThreshold);
const [totalElements, rows] = await Promise.all([
  this.prisma.bettingEvent.count({ where }),
  this.prisma.bettingEvent.findMany({ where, orderBy: { createdAt: 'desc' }, ... }),
]);
```

여기에 조건을 더 얹어야 하는데, **`CLOSED` 분기가 최상위 `OR` 을 쓴다**는 점 때문에 한 번 짚고 갈 것이 있다.

```ts
if (status === CLOSED) {
  return {
    OR: [
      { status: CLOSED },                                   // 이미 닫힌 행
      { status: OPEN, closesAt: { lte: closingThreshold } },// 잡이 아직 안 닫은 행
    ],
  };
}
```

`CLOSED` 는 저장값 하나로 안 잡힌다 — DB 에 `CLOSED` 로 박힌 행과 아직 `OPEN` 인데 화면 마감이 지난 행, **둘 중 하나**면 된다. 그래서 최상위에 `OR` 이 있다.

그 옆에 제목·날짜를 그냥 얹으면 이런 객체가 된다.

```ts
{
  OR: [ { status: 'CLOSED' }, { status: 'OPEN', closesAt: { lte: … } } ],
  title:    { contains: 'KIA', mode: 'insensitive' },
  startsAt: { gte: …, lt: … },
}
```

**이게 어느 쪽으로 읽히느냐가 문제였다.**

| 읽히는 방식 | 결과 |
|---|---|
| `(닫힘 OR 마감지남) AND 제목 AND 날짜` | ✅ 의도한 것 |
| `닫힘 OR 마감지남 OR 제목 OR 날짜` | ❌ 제목만 맞으면 **열린 이벤트도 섞여 나온다** |

두 번째로 읽히면 `?status=CLOSED&q=KIA` 가 열린 KIA 경기까지 돌려주는 **조용한 버그**다. 에러 없이 몇 건 더 섞일 뿐이라 눈치채기 어렵다.

**결론은 첫 번째다.** Prisma 는 한 `where` 객체 안의 형제 필드를 전부 AND 로 묶고, `OR` 은 그 형제 중 하나일 뿐이다. 위 객체는 이렇게 나간다.

```sql
WHERE (status = 'CLOSED' OR (status = 'OPEN' AND closes_at <= $1))
  AND title ILIKE '%KIA%'
  AND starts_at >= $2 AND starts_at < $3
```

그래서 `AND: [ … ]` 배열로 한 번 더 감쌀 필요가 없다. 스프레드로 얹기만 하면 된다.

#### ⚠️ 다만 진짜 깨지는 자리가 하나 있다 — 키 충돌

AND/OR 해석이 아니라 **JS 객체 스프레드** 쪽이다. 나중에 `OR` 을 쓰는 조각이 하나 더 생기면 이렇게 된다.

```ts
{ ...buildStatusFilter(…),   // { OR: [닫힘, 마감지남] }
  ...buildKeywordFilter(…) } // { OR: [제목, 홈팀, 원정팀] }
// 실제 결과 → { OR: [제목, 홈팀, 원정팀] }   상태 조건이 통째로 증발
```

같은 키를 뒤엣것이 덮어쓴다. **타입 에러도 런타임 에러도 없다.** `?status=CLOSED&q=한화` 가 열린 한화 경기까지 돌려준다.

가상의 이야기가 아니다. **가장 가까운 후보는 이 계획서 5번에 "하지 않을 것"으로 적어 둔 `q` 확장이다** — 제목만 보던 검색을 팀명까지 넓히면 제목·홈팀·원정팀 중 하나만 맞으면 되므로 `OR` 말고 쓸 방법이 없다. -574 검색 바가 상태 다중 선택을 지원하게 되는 경우도 같다 (파생 상태라 `status: { in: [...] }` 로 안 되고 분기를 `OR` 로 묶어야 한다).

**이번 티켓은 스프레드로 간다.** 새로 붙는 조건이 `title` 단일 · `startsAt` 범위라 겹칠 키가 없다. 처음부터 `AND: [ … ]` 로 감싸면 충돌 자체가 사라지지만, **기존 서비스 스펙들이 `where` 모양을 직접 검사하고 있어**(`status=OPEN 은 화면 마감 전인 것만 고른다` 등) 이 티켓과 무관한 테스트를 줄줄이 고쳐야 한다 — 범위를 넘는다. 대신 함정을 코드 주석으로 남긴다 (3-2 참고).

### 2-3. 관리자 목록이 같은 함수를 공유한다

`listEvents`(공개)와 `listEventsForAdmin` 이 둘 다 `queryEventPage` 를 부르고, 컨트롤러 양쪽 모두 같은 `ListBettingEventsQueryDto` 를 쓴다. **그래서 새 파라미터 셋은 관리자 목록에도 자동으로 붙는다.** 티켓이 "의도한 동작"이라고 적어 둔 부분이고, 별도 코드는 필요 없다. Swagger 설명만 양쪽에 넣는다.

### 2-4. 인덱스

```prisma
@@unique([chainId, txHash, logIndex])
@@index([status, closesAt])
@@index([createdAt])
```

`startsAt` 인덱스가 없다. 현재 정렬은 `createdAt desc` 라 그 인덱스가 쓰이고, 날짜 범위는 필터라 **`startsAt` 인덱스가 붙으면 범위 선택도에 따라 옵티마이저가 고를 수 있다.**

### 2-5. KST 오프셋 상수 — 이미 네 곳에 복제돼 있다

**먼저 이 상수가 무엇인지.** JS `Date` 는 타임존을 들고 다니지 않는다 — 안에 든 것은 "1970년부터 몇 밀리초" 하나뿐이다. 그래서 *"이 시각을 한국 달력으로 읽으면 며칠인가"* 를 알려면 요령이 필요하다.

```ts
const at = new Date('2026-09-14T23:30:00Z');  // UTC 로는 9월 14일 밤
at.toISOString().slice(0, 10);                // '2026-09-14'  ← UTC 달력
                                              //   한국은 이미 9월 15일 08:30 인데도

const shifted = new Date(at.getTime() + 9 * 60 * 60 * 1000);
shifted.toISOString().slice(0, 10);           // '2026-09-15'  ← KST 달력 ✅
```

**9시간을 더한 뒤 UTC 로 읽으면 KST 로 읽은 것과 같아진다.** 그 `9 * 60 * 60 * 1000` 이 `KST_OFFSET_MS` 고, 이번 티켓도 `from=2026-09-14` 라는 KST 달력 날짜를 DB 의 UTC 시각으로 바꿔야 하니 같은 요령이 필요하다.

**문제는 그게 이미 네 파일에 복붙돼 있다는 것이다.** 상수만이 아니라 그것을 쓰는 헬퍼까지.

| | 있는 곳 |
|---|---|
| `KST_OFFSET_MS` | `wallet-challenge.ts:19` · `pregame-collect.worker.ts:25` · `result-summary-collect.worker.ts:31` · `schedule-collect.worker.ts:24` |
| `kstHour` | `pregame-collect.worker.ts:151` · `schedule-collect.worker.ts:198` |
| `kstDateString` | `schedule-collect.worker.ts:208` · `result-summary-collect.worker.ts:278` |
| `kstCalendarDate` | `pregame-collect.worker.ts:156` · `result-summary-collect.worker.ts:266` |

(티켓 본문은 세 곳이라고 적었는데 `schedule-collect.worker.ts` 에도 있어 **실제로는 네 곳**이다.)

게다가 [`schedule-collect.worker.ts:205`](../../../be/src/modules/kbo-games/schedule-collect.worker.ts) 에 이런 주석이 이미 달려 있다.

> ⚠️ 위 `kstHour` 는 `pregame-collect.worker.ts` 에도 같은 모양으로 있다. 공용 모듈로 빼지 않은 것은 남의 티켓 파일을 건드리게 되기 때문이다 — **세 번째 잡이 생기면 그때 뺀다.**

그 세 번째 잡(`result-summary-collect.worker.ts`)은 **이미 생겼고, 아무도 빼지 않았다.** 즉 저 주석이 스스로 정한 조건은 충족된 상태다.

**그래도 이번에 빼지 않는다.** 티켓이 명시적으로 *"이번에는 기존 패턴대로 모듈 안에 지역 헬퍼를 두고, 공용화는 별건으로 남긴다"* 고 지시했고, 이유도 위 주석과 같다 — 공용화하면 워커 파일 4개와 그 스펙들을 건드리게 되는데 "목록에 검색 필터 붙이기" MR 에 들어갈 변경이 아니다 (저장소 규칙 2-3 최소 변경).

**따라서 이 작업은 다섯 번째 복사본을 만든다.** 실수가 아니라 **의도한 빚**이고, 결과 문서에 다섯 자리를 모두 적어 나중에 공용화 티켓이 한 번에 찾을 수 있게 남긴다.

## 3. 무엇을 할 것인가

### 3-1. `dto/list-betting-events.query.dto.ts` — 파라미터 3개 추가

```ts
/** 키워드 길이 상한. title 컬럼이 VarChar(200) 이라 그보다 긴 검색어는 어차피 0건이다. */
export const MAX_QUERY_LENGTH = 200;

@ApiPropertyOptional({ description: '제목 부분 일치(대소문자 무시).', maxLength: MAX_QUERY_LENGTH })
@IsOptional() @IsString() @MaxLength(MAX_QUERY_LENGTH)
q?: string;

@ApiPropertyOptional({ description: 'KST 달력 날짜. 이 날 00:00:00 KST 부터.', example: '2026-09-14' })
@IsOptional() @Matches(CALENDAR_DATE)
from?: string;

@ApiPropertyOptional({ description: 'KST 달력 날짜. 이 날 23:59:59.999 KST 까지.', example: '2026-09-14' })
@IsOptional() @Matches(CALENDAR_DATE)
to?: string;
```

- `CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/` — **모양만** 본다. `2026-02-31` 같은 없는 날짜는 정규식으로 못 거른다 (3-2 에서 잡는다).
- `q` 에 상한을 두는 이유: 상한 없는 문자열이 `LIKE '%…%'` 로 그대로 내려간다. [S15P21A503-469](https://ssafy.atlassian.net/browse/S15P21A503-469)(미검증 입력에 상한 추가)와 같은 방향이다.

### 3-2. `betting-events.service.ts` — where 조립 + 400 판정

`buildStatusFilter` 는 **이름과 역할이 어긋나게 되므로 `buildEventListFilter` 로 바꾸고**, 상태 판정 부분은 그 안의 지역 함수로 남긴다. (`buildStatusFilter` 는 이 파일 밖에서 쓰이지 않는 모듈 지역 함수다 — 외부 영향 없음.)

```ts
/** KST 오프셋. 이 모듈 지역 상수다 — 저장소에서 다섯 번째 복사본이고, 공용화는 별건(2-5). */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * ⚠️ 조각을 **스프레드로** 합친다. 조각끼리 같은 키를 쓰면 뒤엣것이 앞엣것을 덮어쓰고,
 * 타입 에러도 런타임 에러도 나지 않는다. 지금은 status 만 최상위 `OR` 을 쓰고
 * title·startsAt 은 쓰지 않아 안전하다. **`OR` 을 쓰는 조각이 하나라도 더 생기면
 * 그때 `AND: [ ... ]` 로 바꿔야 한다** — 예를 들어 q 를 팀명까지 넓히는 순간
 * 상태 조건이 조용히 사라진다 (S15P21A503-583 계획서 2-2).
 */
function buildEventListFilter(
  query: ListBettingEventsQueryDto,
  closingThreshold: Date,
): Prisma.BettingEventWhereInput {
  const startsAt = buildStartsAtRange(query.from, query.to);   // 400 을 던질 수 있다
  return {
    ...buildStatusFilter(query.status, closingThreshold),
    ...(query.q === undefined
      ? {}
      : { title: { contains: query.q, mode: 'insensitive' } }),
    ...(startsAt === undefined ? {} : { startsAt }),
  };
}
```

**KST 경계 계산** — `from` 은 그 날 00:00:00 KST = `Date.UTC(y, m-1, d) − 9h`, `to` 는 `to` 다음 날 00:00:00 KST **미만**(`lt`)으로 잡는다. `23:59:59.999` 를 `lte` 로 쓰면 밀리초 미만 정밀도에서 한 칸이 새는데, `lt` 로 다음 날 자정을 잡으면 그 구멍이 없다. **결과 집합은 티켓이 적은 "양끝 포함"과 동일하다** (`startsAt` 은 `Timestamptz(3)` = 밀리초 정밀도).

`from > to` 와 **달력에 없는 날짜** 둘 다 여기서 400 이다:

```ts
throw new AppException(
  ERROR_CODES.VALIDATION_FAILED,
  HttpStatus.BAD_REQUEST,
  '조회 조건이 올바르지 않습니다.',
  [{ field: 'from', reasons: ['from must be earlier than or equal to to'] }],
);
```

> **왜 DTO 가 아니라 서비스인가.** 두 필드를 함께 봐야 하는 검증이라 class-validator 로 하려면 `registerDecorator` 커스텀 데코레이터를 새로 만들어야 하는데, **이 저장소에 커스텀 validator 가 하나도 없다.** 같은 파일의 `assertConsistent`(생성 시각·금액 정합성)가 이미 서비스에서 `AppException` 400 + `details` 로 같은 일을 한다. 있는 패턴을 쓴다. 응답 봉투는 `AllExceptionsFilter` 가 `ValidationPipe` 와 같은 모양으로 만든다.

달력 유효성은 왕복 비교로 본다 — `new Date(Date.UTC(y, m-1, d)).toISOString().slice(0, 10) === input`. `2026-02-31` 은 3월 3일로 굴러가서 걸린다.

`queryEventPage` 는 한 줄만 바뀐다: `buildStatusFilter(query.status, …)` → `buildEventListFilter(query, …)`.

### 3-3. `be/prisma/schema.prisma` + 마이그레이션

```prisma
@@index([startsAt])
```

`pnpm migrate` 로 `20260914xxxxxx_betting_event_starts_at_index` 를 만든다.

### 3-4. Swagger

`betting-events.controller.ts`(공개)·`admin-betting-events.controller.ts`(관리자) 두 곳의 목록 `@ApiOperation` 설명과 `@ApiErrorEnvelope(400, …)` 문구에 새 파라미터를 넣는다. **적어야 할 것: 날짜 기준이 `startsAt` 이고 KST 달력 날짜라는 것, `q`·`from`·`to`·`status` 가 AND 라는 것, `from > to` 가 400 이라는 것.**

### 3-5. 문서

`docs/api_convention.md` 는 필터 파라미터 목록을 들고 있지 않아 갱신 대상이 아니다 (작업 중 확인해서 다르면 알린다). 결과 문서는 `docs/result/backend/S15P21A503-583-event-list-filters.md`.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. DTO 가 새 파라미터를 받는다 | 서비스 스펙 — `q`·`from`·`to` 없이 부르면 where 에 세 조건이 **아예 없다** (`{}`) |
| 2. `q` 가 대소문자 무시 부분 일치로 내려간다 | `prisma.bettingEvent.findMany` 목의 인자에 `title: { contains: 'kia', mode: 'insensitive' }` |
| 3. `from` 단독 → `gte` 만 | where 의 `startsAt` 이 `{ gte: <from 00:00 KST> }` 이고 `lt` 가 없다 |
| 4. `to` 단독 → `lt` 만 | 같은 방식, `{ lt: <to+1일 00:00 KST> }` |
| 5. KST 경계가 맞다 | `from=2026-09-14` → `gte` 가 `2026-09-13T15:00:00.000Z`. `to=2026-09-14` → `lt` 가 `2026-09-14T15:00:00.000Z` |
| 6. `status` 와 AND 로 묶인다 | `status=CLOSED&q=…&from=…` 에서 where 에 `OR` 과 `title`·`startsAt` 이 **형제로** 들어간다 |
| 7. `count` 와 `findMany` 가 같은 where 를 본다 | 두 목에 전달된 `where` 가 같은 값이다 (지금도 그렇지만 필터가 늘어 깨질 여지가 생긴다) |
| 8. `from > to` 가 400 | `AppException` 의 `code` 가 `VALIDATION_FAILED`, status 400 |
| 9. 없는 날짜가 400 | `from=2026-02-31` |
| 10. 관리자 목록에도 같은 필터가 걸린다 | `listEventsForAdmin` 으로 같은 where 를 확인 |
| 11. 인덱스가 실제로 생긴다 | `pnpm migrate` 후 마이그레이션 SQL 에 `CREATE INDEX` 확인 |
| 12. 회귀 | `pnpm lint` · `pnpm typecheck` **MR 직전 각 1회** · `pnpm test` |

## 5. 하지 않을 것

- **정렬은 건드리지 않는다.** `createdAt desc` 그대로다. 마감 임박순 전환은 [S15P21A503-584](https://ssafy.atlassian.net/browse/S15P21A503-584) 별건이고, 여기서 같이 바꾸면 두 변경이 한 MR 에 섞인다.
- **응답 형태를 바꾸지 않는다.** 필터가 걸렸는지 알리는 칸(`appliedFilters` 같은 것)을 만들지 않는다. 티켓이 명시했고 FE 는 자기가 보낸 쿼리를 이미 안다.
- **KST 오프셋을 공용 패키지로 빼지 않는다.** 이미 네 곳에 복제돼 있고 이번에 다섯 번째가 된다(2-5). 티켓 지시대로 별건으로 남기고, 결과 문서에 다섯 자리를 모두 적어 둔다.
- **`q` 를 `description`·팀명까지 넓히지 않는다.** 완료 기준은 `title` 부분 일치다. 자동 생성 이벤트 제목에 팀명이 들어 있어 대부분의 검색은 이것으로 닿는다. ⚠️ 넓히는 티켓이 나중에 생기면 **키워드 조각이 최상위 `OR` 을 쓰게 되므로 2-2 의 스프레드 충돌에 걸린다** — 그때는 `AND: [ ... ]` 로 바꿔야 한다.
- **`q` 를 위한 인덱스(GIN/pg_trgm)를 만들지 않는다.** `ILIKE '%…%'` 는 B-tree 를 못 쓰지만, 지금 테이블 규모(KBO 일정 기준 연 700여 건)에서 seq scan 비용이 문제가 되지 않는다. 필요해지면 그때가 별건이다.
- **`q` 를 trim 하지 않는다.** 앞뒤 공백 제거는 입력 쪽(FE)의 일이고, 서버가 말없이 값을 바꾸면 "보낸 것과 거른 것이 다른" 상태가 된다.
- **e2e 스펙을 새로 만들지 않는다.** 완료 기준이 "서비스 스펙 추가"다. where 조립이 이 티켓의 전부라 목으로 전부 보인다.

## 6. 알아 둘 것 / 열린 질문

### 6-1. `pnpm migrate` 는 DB 가 떠 있어야 한다

`pnpm infra:up` 으로 로컬 Postgres 를 올린 상태라야 마이그레이션 파일이 생성된다. 안 떠 있으면 그 단계에서 멈추고 알린다.

### 6-2. `mode: 'insensitive'` 는 Postgres 전용이다

`ILIKE` 로 내려간다. 이 저장소는 `provider = "postgresql"` 고정이라 문제되지 않지만, DB 를 바꾸면 이 줄이 깨지는 자리다.

### 6-3. `q` 가 빈 문자열이면 (`?q=`)

`contains: ''` 는 모든 행에 맞아 **필터를 안 건 것과 결과가 같다.** 별도 처리를 넣지 않는다 — 결과가 옳고, 빈 문자열을 400 으로 막으면 FE 가 "검색어를 지웠을 때 파라미터를 빼는" 처리를 따로 해야 한다.

### 6-4. 확인이 필요한 자리 — FE 의 `size` 상한

검색 결과가 100건을 넘으면 여전히 페이지네이션이 필요하다. -574 가 검색 결과를 어떻게 페이지네이션할지는 그쪽 티켓의 몫이고, **서버는 `page`·`size` 를 그대로 받으니 계약상 추가 작업이 없다.** 이 계획으로 진행한다.
