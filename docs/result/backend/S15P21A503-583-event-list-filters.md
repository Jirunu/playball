# [S15P21A503-583] 베팅 이벤트 목록에 키워드·경기일 필터 추가 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-583](https://ssafy.atlassian.net/browse/S15P21A503-583) `[BE] 베팅 이벤트 목록에 키워드·경기일 필터 추가` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-583-event-list-filters` (develop `07e2ec9` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-583-event-list-filters.md`](../../plan/backend/S15P21A503-583-event-list-filters.md) |
| 담당 | 조은진 (BE) |

**한 줄 결과** — 이벤트 목록 API 가 `q`(제목 검색) · `from`·`to`(경기일 범위) 세 파라미터를 받는다. 기존 `status` 와 AND 로 묶이고 **응답 형태는 바뀌지 않았다.** 완료 기준 5개를 모두 채웠다.

---

## 0. 먼저 알아야 할 것

이 문서에 계속 나오는 말 넷을 먼저 잡는다.

| 말 | 뜻 |
|---|---|
| **파생 상태** | 응답의 `status` 는 DB 에 저장된 값이 아니라 **조회 시점에 계산한 값**이다. 화면 마감(`closesAt − CLOSE_MARGIN_SECONDS`)이 지난 `OPEN` 행은 `CLOSED` 로 나간다. 그래서 `?status=CLOSED` 필터도 두 가지 행(저장값 `CLOSED` + 마감 지난 `OPEN`)을 함께 잡아야 한다 |
| **`startsAt` / `closesAt`** | `startsAt` 은 **경기 시작 시각**, `closesAt` 은 **베팅 마감 시각**이다. 둘은 다른 날일 수 있다 |
| **`where`** | Prisma(ORM)에 넘기는 조회 조건 객체. `{ status: 'OPEN' }` 이면 `WHERE status = 'OPEN'` 이 된다 |
| **KST 오프셋** | JS `Date` 는 타임존을 들고 다니지 않는다. **9시간 밀어 놓고 UTC 로 읽으면 한국 시간으로 읽은 것과 같아진다** — 이 문서의 날짜 계산은 전부 이 요령을 쓴다 |

## 1. 구조 — 무엇이 어디에 생겼는가

### 1-1. 값이 지나가는 길

```
GET /api/v1/betting-events?q=한화&from=2026-09-14&to=2026-09-14&status=OPEN
        │
        ▼
  ListBettingEventsQueryDto          ← ① 파라미터를 받고 "모양"을 본다
        │                               (q 길이, from·to 가 YYYY-MM-DD 인가)
        ▼
  BettingEventsService
    .listEvents / .listEventsForAdmin   ← 공개·관리자 두 경로가 아래를 공유한다
        │
        ▼
    queryEventPage
        │
        ├─ buildEventListFilter        ← ② 조각 셋을 where 하나로 합친다
        │     ├─ buildStatusFilter       (기존)
        │     ├─ title contains          (신규)
        │     └─ buildStartsAtRange      ← ③ KST 달력 날짜 → UTC 범위. 400 도 여기서 난다
        │           └─ kstMidnightUtc
        ▼
    prisma.bettingEvent.count / findMany   ← 같은 where 를 둘 다 본다
```

**①에서 보는 것과 ③에서 보는 것이 다르다.** ①(DTO)은 필드 하나씩만 보므로 `2026-02-31` 같은 **없는 날짜**나 `from > to` 를 못 잡는다. 두 필드를 함께 봐야 하는 판정은 전부 ③이 한다. 자세한 이유는 3-3.

### 1-2. 바뀐 파일

| 파일 | 무엇이 | 줄 |
|---|---|---|
| [`dto/list-betting-events.query.dto.ts`](../../../be/src/modules/betting-events/dto/list-betting-events.query.dto.ts) | `q`·`from`·`to` 3개 + 상한 상수·정규식 | +59 |
| [`betting-events.service.ts`](../../../be/src/modules/betting-events/betting-events.service.ts) | `buildEventListFilter`·`buildStartsAtRange`·`kstMidnightUtc` 신설, KST 상수 | +138 |
| [`betting-events.controller.ts`](../../../be/src/modules/betting-events/betting-events.controller.ts) | Swagger 설명·400 문구 (**로직 변경 없음**) | +13 |
| [`admin-betting-events.controller.ts`](../../../be/src/modules/betting-events/admin-betting-events.controller.ts) | 같음 | +11 |
| [`prisma/schema.prisma`](../../../be/prisma/schema.prisma) | `@@index([startsAt])` | +2 |
| `prisma/migrations/20260914231021_betting_event_starts_at_index/` | 인덱스 생성 SQL (신규) | +2 |
| [`betting-events.service.spec.ts`](../../../be/src/modules/betting-events/betting-events.service.spec.ts) | 필터 스펙 9개 | +141 |

**컨트롤러는 코드가 안 바뀌었다.** 핸들러가 이미 `@Query() query: ListBettingEventsQueryDto` 로 DTO 를 통째로 받으므로, DTO 에 필드를 더하면 자동으로 들어온다. 바뀐 것은 Swagger 문서 문자열뿐이다.

### 1-3. 관리자 목록에도 함께 붙었다 — 의도한 것

`listEvents`(공개)와 `listEventsForAdmin` 이 **같은 `queryEventPage` 를 부르고 같은 DTO 를 쓴다.** 그래서 이 티켓의 필터 셋은 `GET /api/v1/admin/betting-events` 에도 자동으로 붙는다. 티켓이 명시한 동작이고, 그쪽에 따로 쓴 코드는 없다.

## 2. API 가 어떻게 달라졌는가

**응답은 한 글자도 안 바뀌었다.** 바뀐 것은 받는 쪽이다.

```
이전:  GET /api/v1/betting-events?q=한화   →  400 VALIDATION_FAILED
이후:  GET /api/v1/betting-events?q=한화   →  200
```

전역 `ValidationPipe` 에 `forbidNonWhitelisted: true` 가 걸려 있어서 **DTO 에 없는 파라미터는 조용히 무시되는 게 아니라 에러**였다. 그래서 DTO 에 필드를 더한 것 자체가 공개 API 입력 계약의 확장이다.

| 파라미터 | 규칙 |
|---|---|
| `q` | 제목(`title`) 부분 일치, **대소문자 무시**. 최대 200자. 생략하면 안 건다 |
| `from` | `YYYY-MM-DD` (**KST 달력**). 그날 00:00:00 KST 부터. 단독 사용 가능 |
| `to` | `YYYY-MM-DD` (**KST 달력**). 그날 23:59:59.999 KST 까지. 단독 사용 가능 |

넷(`status` 포함)은 **전부 AND** 다. `?status=OPEN&q=한화&from=2026-09-14` 는 *"열려 있고, 제목에 한화가 있고, 9월 14일 경기"* 다.

**400 이 나는 경우**: `from`·`to` 모양이 틀림 / 달력에 없는 날짜(`2026-02-31`) / `from > to` / `q` 가 200자 초과.

## 3. 코드 — 무엇을 왜 그렇게 썼는가

### 3-1. 날짜 기준이 `closesAt` 이 아니라 `startsAt` 인 이유

카드에 **날짜로 찍히는 값이 `startsAt`** 이다. `closesAt` 으로 거르면 마감과 경기가 날짜 경계를 넘는 이벤트에서 *"9월 14일로 검색했는데 09.15 카드가 나온다"* 가 된다. 필터 기준과 눈에 보이는 값은 같아야 한다.

### 3-2. KST 경계를 어떻게 잡았는가

`startsAt` 은 `Timestamptz` 라 DB 에 UTC 로 들어 있다. 사용자가 고르는 날짜는 KST 달력이므로 변환이 필요하다.

```ts
function kstMidnightUtc(date: string): Date | null {
  const [year, month, day] = date.split('-').map(Number);
  const midnightKst = Date.UTC(year, month - 1, day);

  // 굴러간 날짜를 잡는다 — 2026-02-31 은 2026-03-03 이 되어 원문과 달라진다.
  if (new Date(midnightKst).toISOString().slice(0, 10) !== date) return null;

  return new Date(midnightKst - KST_OFFSET_MS);
}
```

`from=2026-09-14` → `2026-09-13T15:00:00.000Z` 이상. 한국 자정이 UTC 로는 **전날 15시**다.

**상한은 `lte 23:59:59.999` 가 아니라 `lt 다음 날 자정`으로 잡았다.**

```ts
{ gte: <from 00:00 KST>, lt: <to+1일 00:00 KST> }
```

결과 집합은 티켓이 적은 "양끝 포함"과 같다(`startsAt` 은 밀리초 정밀도). 밀리초 미만에서 새는 구멍만 없앤 형태다.

**왜 낮 경기에서 이게 중요한가.** KBO 대부분은 18:30 KST = 09:30 UTC 라 UTC 로 읽어도 날짜가 안 밀린다. 그런데 **09:00 KST 시작 경기는 UTC 로 전날 00:00** 이다. UTC 기준으로 걸렀다면 그 경기만 조용히 하루 어긋났을 것이다.

### 3-3. `from > to` 400 을 DTO 가 아니라 서비스에서 던지는 이유

class-validator 데코레이터(`@Min`, `@Matches` 등)는 **필드 하나씩** 본다. `from=2026-09-20` 은 그것만 보면 정상이고, `to=2026-09-14` 도 그것만 보면 정상이다 — 나란히 놓아야 틀렸다. 이런 교차 필드 판정을 데코레이터로 하려면 `registerDecorator` 기반 **커스텀 validator 를 새로 만들어야 하는데, 이 저장소에는 그런 것이 하나도 없다.**

반면 같은 파일의 `assertConsistent`(이벤트 생성 시 `closesAt < startsAt`, `minBet ≤ maxBet` 검사)가 이미 서비스에서 같은 일을 한다. **있는 패턴을 썼다.**

**FE 가 받는 응답은 구분되지 않는다.** [`bootstrap.ts`](../../../be/src/bootstrap.ts) 의 `ValidationPipe` 자신이 `exceptionFactory` 로 `AppException` 을 던지고, `AllExceptionsFilter` 가 그것을 봉투로 만들기 때문이다 — 파이프가 던지든 서비스가 던지든 같은 클래스, 같은 필터, 같은 JSON 이다.

```json
{ "success": false,
  "error": { "code": "VALIDATION_FAILED",
             "details": [{ "field": "from", "reasons": ["from must be earlier than or equal to to"] }] } }
```

### 3-4. 🔴 조각을 스프레드로 합친다 — 나중에 깨질 수 있는 자리

```ts
return {
  ...buildStatusFilter(query.status, closingThreshold),
  ...(query.q === undefined ? {} : { title: { contains: query.q, mode: 'insensitive' } }),
  ...(startsAt === undefined ? {} : { startsAt }),
};
```

Prisma 는 한 `where` 객체 안의 형제 필드를 **전부 AND 로** 묶는다. 상태 조각이 최상위 `OR` 을 써도(파생 상태 때문에 그렇다) 옆에 `title`·`startsAt` 을 얹으면 이렇게 나간다.

```sql
WHERE (status = 'CLOSED' OR (status = 'OPEN' AND closes_at <= $1))
  AND title ILIKE '%한화%'
  AND starts_at >= $2 AND starts_at < $3
```

**그래서 `AND: [ ... ]` 로 감싸지 않았다.** 다만 위험이 하나 남는다 — **조각끼리 같은 키를 쓰면 뒤엣것이 앞엣것을 조용히 덮어쓴다.** 타입 에러도 런타임 에러도 나지 않는다.

```ts
{ ...buildStatusFilter(…),   // { OR: [닫힘, 마감지남] }
  ...buildKeywordFilter(…) } // { OR: [제목, 홈팀, 원정팀] }
// 결과 → { OR: [제목, 홈팀, 원정팀] }   상태 조건 증발 → ?status=CLOSED 에 열린 이벤트가 섞인다
```

지금은 `OR` 을 쓰는 조각이 상태 하나뿐이라 안전하다. **가장 가까운 위험은 `q` 를 팀명까지 넓히는 후속 작업**이다(제목·홈팀·원정팀 중 하나만 맞으면 되므로 `OR` 을 쓸 수밖에 없다). 그때는 `AND: [ ... ]` 로 바꿔야 하고, 그 경고를 함수 JSDoc 에 적어 두었다.

처음부터 `AND: [ ... ]` 로 가지 않은 이유는 **기존 서비스 스펙들이 `where` 모양을 직접 검사하고 있어서**(`status=OPEN 은 화면 마감 전인 것만 고른다` 등) 이 티켓과 무관한 테스트를 줄줄이 고쳐야 했기 때문이다.

### 3-5. 인덱스

```prisma
@@index([startsAt])
```

```sql
CREATE INDEX "betting_events_startsAt_idx" ON "betting_events"("startsAt");
```

`q` 를 위한 인덱스(GIN/pg_trgm)는 만들지 않았다. `ILIKE '%…%'` 는 B-tree 를 못 쓰지만 지금 테이블 규모(KBO 정규시즌 연 720경기)에서 순차 스캔 비용이 문제되지 않는다.

### 3-6. 🟡 KST 오프셋 상수 — 다섯 번째 복사본을 만들었다

```ts
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
```

**이 줄은 저장소에서 다섯 번째다.** 티켓이 *"이번에는 기존 패턴대로 모듈 안에 지역 헬퍼를 두고, 공용화는 별건으로 남긴다"* 고 지시했다.

| 있는 곳 | 함께 있는 헬퍼 |
|---|---|
| [`auth/wallet-challenge.ts:19`](../../../be/src/modules/auth/wallet-challenge.ts) | `formatKstExpiry` |
| [`kbo-games/pregame-collect.worker.ts:25`](../../../be/src/modules/kbo-games/pregame-collect.worker.ts) | `kstHour` · `kstCalendarDate` |
| [`kbo-games/schedule-collect.worker.ts:24`](../../../be/src/modules/kbo-games/schedule-collect.worker.ts) | `kstHour` · `kstDateString` |
| [`kbo-games/result-summary-collect.worker.ts:31`](../../../be/src/modules/kbo-games/result-summary-collect.worker.ts) | `kstCalendarDate` · `kstDateString` |
| **`betting-events/betting-events.service.ts`** (이 작업) | `kstMidnightUtc` |

`schedule-collect.worker.ts:205` 에 *"세 번째 잡이 생기면 그때 뺀다"* 는 주석이 있고 **그 조건은 이미 충족됐다**(`result-summary-collect.worker.ts`). 그래도 이번에 빼지 않은 이유는 워커 4개와 그 스펙을 건드리는 변경이라 목록 필터 MR 에 섞을 수 없어서다.

**복사본 셋(`kstHour`·`kstDateString`·`kstCalendarDate`)의 본문은 파라미터 이름만 다르고 글자까지 동일하다** — 아직 갈라지지 않았다. 한국은 서머타임이 없어 UTC+9 가 변할 일도 없다. 즉 **지금 당장의 버그 위험은 없고, 여섯 번째가 생기는 것이 문제다.** 후속 티켓 [S15P21A503-593](https://ssafy.atlassian.net/browse/S15P21A503-593) 로 남겼다.

## 4. 검증 결과

| | 명령 | 결과 |
|---|---|---|
| 마이그레이션 | `pnpm --filter be exec prisma migrate dev --name betting_event_starts_at_index` | ✅ 적용. 생성 SQL 은 `CREATE INDEX` 한 줄뿐 |
| 인덱스 실재 | `docker exec infra-db-1 psql -U dev -d app -c "\d betting_events"` | ✅ `betting_events_startsAt_idx` btree 확인 |
| 타입체크 | `pnpm typecheck` | ✅ be · fe · shared · contracts 전부 통과 |
| 린트 | `pnpm lint` | ✅ 통과 |
| 전체 테스트 | `pnpm test` | ✅ shared 80 · contracts 196 · **be 단위 1265** · be e2e 835 통과 |

### 새로 추가한 서비스 스펙 9개

`betting-events.service.spec.ts` › `BettingEventsService.listEvents` › **키워드·경기일 필터**

| 스펙 | 무엇을 막는가 |
|---|---|
| `q` 를 제목 부분 일치로 걸고 대소문자를 가리지 않는다 | `mode: 'insensitive'` 누락 |
| `from` 단독이면 `startsAt` 하한만 건다 | 한쪽만 줬을 때 반대쪽에 엉뚱한 기본값이 끼는 것 |
| `to` 단독이면 `startsAt` 상한만 건다 | 〃 |
| `from` 과 `to` 가 같으면 그날 하루를 KST 로 덮는다 | **경계 계산 오류** — 기대값을 UTC 로 명시(`2026-09-13T15:00:00Z` ~ `2026-09-14T15:00:00Z`) |
| `status` 와 AND 로 묶인다 | 3-4 의 조각 충돌. 이게 깨지면 `?status=CLOSED` 에 열린 이벤트가 섞인다 |
| `from > to` 는 400 이다 | 뒤집힌 범위가 조용히 0건으로 나가는 것 |
| `from` 이 달력에 없는 날짜면 400 | `2026-02-31` → `Date.UTC` 가 3월로 굴림 |
| `to` 가 달력에 없는 날짜면 400 | 〃 |
| 관리자 목록에도 같은 필터가 걸린다 | 공유 경로가 나중에 갈라지는 것 |

기존 스펙 `status 를 안 주면 조건 없이 전 상태를 센다`(`where: {}` 를 검사)가 **"안 준 필터는 `where` 에 아예 없다"** 를 그대로 계속 증명한다.

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. 실행하지 못한 검증 — 실제 HTTP 호출

**서버를 띄워 `?q=`·`?from=` 을 직접 때려 보지는 않았다.** 완료 기준이 "서비스 스펙 추가"였고 이 티켓의 실질은 `where` 조립이라 목으로 전부 보이지만, **`mode: 'insensitive'` 가 실제 Prisma 런타임에서 도는 것까지는 타입체크로만 확인했다.** 기존 e2e(`be/test/betting-events-list.e2e-spec.ts`)는 새 파라미터를 보내지 않는다.

리뷰에서 실 호출 확인이 필요하다고 보면 그 e2e 에 케이스를 더하는 것이 가장 싸다.

### 5-2. 화면에는 아직 안 뜬다

이 API 를 부를 화면이 없다. FE 검색 조건 바([S15P21A503-574](https://ssafy.atlassian.net/browse/S15P21A503-574))가 이 티켓에 blocked 걸려 있어서, 머지되면 그쪽이 시작된다.

### 5-3. 정렬은 그대로다

`createdAt desc` 를 건드리지 않았다. 마감 임박순 전환은 [S15P21A503-584](https://ssafy.atlassian.net/browse/S15P21A503-584) 별건이다. **검색 결과도 최신 생성순으로 나온다** — 날짜로 걸러도 경기일 순서가 아니다.

### 5-4. 남은 빚

| | 티켓 |
|---|---|
| KST 헬퍼 5곳 복제 (3-6) | [S15P21A503-593](https://ssafy.atlassian.net/browse/S15P21A503-593) |
| `q` 를 팀명까지 넓힐 때 `AND: []` 전환 필요 (3-4) | 없음 — 함수 JSDoc 경고로만 남김 |
