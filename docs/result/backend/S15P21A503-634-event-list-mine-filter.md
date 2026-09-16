# [S15P21A503-634] 베팅 이벤트 목록에 내 참여 여부 필터 추가 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-634](https://ssafy.atlassian.net/browse/S15P21A503-634) `[BE] 베팅 이벤트 목록에 내 참여 여부 필터 추가` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-634-event-list-mine-filter` (develop `e4de1bbd` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-634-event-list-mine-filter.md`](../../plan/backend/S15P21A503-634-event-list-mine-filter.md) |
| 담당 | 조은진 (BE) |

**한 줄 결과** — 이벤트 목록 API 가 `mine=placed|unplaced` 를 받아 **조회자가 건 것 / 안 건 것만** 돌려준다. 기존 `status`·`q`·`from`·`to` 와 AND 로 묶이고 **응답 형태는 바뀌지 않았다.** 완료 기준 6개를 모두 채웠다.

---

## 0. 먼저 알아야 할 것

이 문서에 계속 나오는 말 넷을 먼저 잡는다.

| 말 | 뜻 |
|---|---|
| **`myBetPlaced`** | 목록 카드에 이미 실려 있는 칸(S15P21A503-554). *"조회자가 이 이벤트에 걸었나"* 를 `true`/`false` 로 답하고, **비로그인이면 `null`** 이다. 카드의 `참여 완료` 도장과 참여 버튼 잠금이 이 값으로 돈다. **이번 티켓은 이 값으로 거르는 수단을 만든 것**이지 값을 새로 만든 것이 아니다 |
| **`PLACED_BET_STATUSES`** | *"걸었다"* 로 보는 베팅 상태 = `QUEUED`(접수) + `CONFIRMED`(확정). **`REJECTED`(거절)는 뺀다** — 그 행은 재접수가 제자리에서 재활용하므로(S15P21A503-315) 아직 걸 수 있는 상태다 |
| **`where`** | Prisma(ORM)에 넘기는 조회 조건 객체. `{ status: 'OPEN' }` 이면 `WHERE status = 'OPEN'` 이 된다 |
| **관계 필터 `some`/`none`** | 부모(이벤트) 행을 자식(베팅) 행의 존재로 거르는 Prisma 문법. 조인이 아니라 `EXISTS` / `NOT EXISTS` 서브쿼리가 된다 |

## 1. 구조 — 무엇이 어디에 생겼는가

### 1-1. 값이 지나가는 길

```
GET /api/v1/betting-events?mine=unplaced&status=OPEN
        │
        ├─ @MaybeCurrentUser()  →  user: AuthenticatedUser | null   ← 비로그인이면 null
        │
        ▼
  ListBettingEventsQueryDto            ← ① 값 집합만 본다 (placed | unplaced)
        │
        ▼
  BettingEventsService
    .listEvents / .listEventsForAdmin     ← 공개·관리자 두 경로가 아래를 공유한다
        │
        ▼
    queryEventPage(query, user, …)
        │
        ▼
    buildEventListFilter(query, closingThreshold, user)   ← ② user 인자가 새로 생겼다
        ├─ buildStatusFilter        (기존)
        ├─ title contains           (기존)
        ├─ buildStartsAtRange       (기존)
        └─ buildMineFilter          ← ③ 신규. 400 도 여기서 난다
        ▼
    prisma.bettingEvent.count / findMany   ← 같은 where 를 둘 다 본다
```

**①에서 보는 것과 ③에서 보는 것이 다르다.** ①(DTO)은 *"값이 `placed`/`unplaced` 중 하나인가"* 만 본다. *"이 사람이 이 조건을 쓸 수 있나"* 는 조회자를 함께 봐야 하는 판정이라 ③이 한다 — `from`·`to` 두 필드를 함께 봐야 해서 `buildStartsAtRange` 가 서비스로 내려간 것과 같은 자리다.

**`count` 와 `findMany` 가 같은 `where` 를 본다.** 이것이 이 티켓의 핵심 약속이다 — 필터를 얹기만 하면 `totalElements`·`totalPages` 가 따라온다.

### 1-2. 바뀐 파일

| 파일 | 무엇이 | 줄 |
|---|---|---|
| [`dto/list-betting-events.query.dto.ts`](../../../be/src/modules/betting-events/dto/list-betting-events.query.dto.ts) | `MINE_FILTERS`·`MineFilter` 상수, `mine` 칸 | +34 |
| [`betting-events.service.ts`](../../../be/src/modules/betting-events/betting-events.service.ts) | `buildMineFilter` 신설, `buildEventListFilter` 에 `user` 인자, 호출부 1곳 | +95 |
| [`betting-events.controller.ts`](../../../be/src/modules/betting-events/betting-events.controller.ts) | Swagger 설명·400 문구 + `@ApiBearerAuth()` (§3-7) (**로직 변경 없음**) | +27 |
| [`admin-betting-events.controller.ts`](../../../be/src/modules/betting-events/admin-betting-events.controller.ts) | 같음 | +12 |
| [`betting-events.service.spec.ts`](../../../be/src/modules/betting-events/betting-events.service.spec.ts) | 유닛 스펙 9개 | +178 |
| [`test/betting-events-list.e2e-spec.ts`](../../../be/test/betting-events-list.e2e-spec.ts) | e2e 스펙 6개 | +140 |

**컨트롤러는 코드가 안 바뀌었다.** 핸들러가 이미 `@Query() query: ListBettingEventsQueryDto` 로 DTO 를 통째로 받으므로, DTO 에 필드를 더하면 자동으로 들어온다. 바뀐 것은 Swagger 문서 문자열뿐이다.

**마이그레이션도 응답 DTO 변경도 없다.** 인덱스를 추가하지 않았고(§3-5), 나가는 모양은 한 글자도 안 바뀌었다.

### 1-3. 관리자 목록에도 함께 붙었다 — 의도한 것

`listEvents`(공개)와 `listEventsForAdmin` 이 **같은 `queryEventPage` 를 부르고 같은 DTO 를 쓴다.** 그래서 `mine` 은 `GET /api/v1/admin/betting-events` 에도 자동으로 붙고, 거기서 *"이 관리자 본인이 건 이벤트"* 를 뜻한다. 티켓이 명시한 동작이고 **그쪽에 따로 쓴 코드는 없다.**

관리자 경로는 `@CurrentUser()` 라 `user === null` 이 될 수 없어 **비로그인 400 갈래를 타지 않는다.**

## 2. API 가 어떻게 달라졌는가

**응답은 한 글자도 안 바뀌었다.** 바뀐 것은 받는 쪽이다.

```
이전:  GET /api/v1/betting-events?mine=unplaced   →  400 VALIDATION_FAILED
이후:  GET /api/v1/betting-events?mine=unplaced   →  200 (로그인 시)
```

전역 `ValidationPipe` 에 `forbidNonWhitelisted: true` 가 걸려 있어서 **DTO 에 없는 파라미터는 조용히 무시되는 게 아니라 에러**였다. 그래서 DTO 에 필드를 더한 것 자체가 공개 API 입력 계약의 확장이다.

| 값 | 무엇이 나오나 |
|---|---|
| `placed` | 조회자가 **건** 이벤트만 |
| `unplaced` | 조회자가 **안 건** 이벤트만 |
| 생략 | 거르지 않는다 (기존 동작) |

다섯(`status`·`q`·`from`·`to`·`mine`)은 **전부 AND** 다. `?status=OPEN&mine=unplaced` 는 *"열려 있고, 내가 아직 안 건 경기"* 다.

**`totalElements`·`totalPages` 도 이 기준으로 나온다.** FE 가 이 필터를 요청한 이유가 *"한 쪽만 걸러내면 `42건의 이벤트가 있어요` 와 `1 / 6 쪽` 이 전부 거짓말이 된다"* 였다.

**400 이 나는 경우**: 비로그인인데 `mine` 을 실었다 / 값이 `placed`·`unplaced` 밖이다.

## 3. 코드 — 무엇을 왜 그렇게 썼는가

### 3-1. `mine` 이 뜻하는 것은 서비스의 상수가 정한다

DTO 는 **값 집합만** 정한다.

```ts
export const MINE_FILTERS = ['placed', 'unplaced'] as const;
export type MineFilter = (typeof MINE_FILTERS)[number];
```

`placed` 가 *무엇을* 뜻하는지는 서비스의 `PLACED_BET_STATUSES` 가 정한다. **`myBetPlaced` 를 읽는 `fetchMyBets` 와 같은 상수다.** 여기서 따로 정하면 *"참여 완료 도장이 찍힌 카드가 '안 건 것' 목록에 나오는"* 화면이 된다.

**`betPlaced=true|false` (boolean) 로 하지 않았다.** 쿼리스트링에는 boolean 이 없어 `true`/`1`/`yes` 중 무엇을 참으로 볼지 변환 규칙을 따로 얹어야 하고, 값이 셋으로 늘 때 타입을 바꿔야 한다. 문자열 열거는 `status`·`sort` 와 같은 모양이라 이 DTO 안에서 일관된다. FE 는 *"파라미터 이름·값은 BE 편한 대로"* 라고 명시했다.

### 3-2. `buildMineFilter`

```ts
function buildMineFilter(
  mine: MineFilter | undefined,
  user: AuthenticatedUser | null,
): Prisma.BettingEventWhereInput {
  if (mine === undefined) return {};

  if (user === null) throw new AppException(/* 400 VALIDATION_FAILED */);

  const myPlacedBet = {
    userId: BigInt(user.userId),
    status: { in: PLACED_BET_STATUSES },
  };

  return mine === 'placed'
    ? { bets: { some: myPlacedBet } }
    : { bets: { none: myPlacedBet } };
}
```

**`mine === undefined` 검사가 먼저인 것이 동작을 정한다.** 순서를 뒤집으면 비로그인 사용자가 목록을 아예 못 본다 — 지금 공개 목록은 비로그인이 **정상 경로**다.

**빈 객체(`{}`)를 돌려주는 것이 "조건 없음"** 이다. 합치는 쪽이 스프레드로 펼치므로 빈 객체는 열쇠를 하나도 안 더하고 사라진다. `buildStatusFilter` 가 쓰는 방식과 같다.

**`BigInt(user.userId)`** — JWT 에서 오는 `userId` 는 문자열인데 `bets.userId` 컬럼은 BigInt 다. `fetchMyBets` 도 같은 변환을 한다.

### 3-3. ⚠️ `none` 은 "내 베팅이 없다" 가 아니다

여기가 이 티켓에서 제일 헷갈리는 지점이다.

`none` 은 **조건 전체를 만족하는 자식 행이 없다**는 뜻이다. 조건 안에 `status` 가 들어 있으므로, 정확히는 *"내 **접수·확정** 베팅이 없다"* 다. 그래서 **거절만 있는 이벤트는 `unplaced` 에 나온다.**

| 그 이벤트의 내 `bets` 행 | 카드의 `myBetPlaced` | `mine=placed` | `mine=unplaced` |
|---|---|---|---|
| 없음 | `false` | ✗ | ✓ |
| `QUEUED` 한 건 | `true` | ✓ | ✗ |
| `CONFIRMED` 한 건 | `true` | ✓ | ✗ |
| `REJECTED` 한 건만 | `false` | ✗ | ✓ |

**네 줄 모두에서 필터 결과와 도장이 일치한다.** 같은 상수를 쓰니 자동으로 그렇게 된다. 그리고 `some` 과 `none` 이 서로의 정확한 부정이라 **두 값이 전체를 빈틈없이 반으로 가른다** — 겹치는 이벤트도, 어느 쪽에도 안 나오는 이벤트도 없다.

한 사람이 한 이벤트에 행을 여러 개 가질 수 없다는 것은 스키마가 보장한다(`bets` 의 `@@unique([eventId, walletAddress])` + `users.walletAddress` 의 unique). 그래서 *"A행은 내 것이고 B행은 접수라서 통과"* 같은 사고는 구조적으로 안 난다.

### 3-4. 비로그인은 400 — **401 이 아니다**

| 안 | 동작 | 왜 아닌가 |
|---|---|---|
| **A** | **400 `VALIDATION_FAILED`** | ✅ **채택** |
| B | 조건을 무시하고 전체 | 사용자가 걸었다고 생각한 조건이 **조용히 안 걸린다** |
| C | 빈 목록 | *"안 건 경기가 하나도 없다"* 는 **사실과 반대**다 (전부 안 걸었으므로) |
| D | 401 | 아래 |

**`UNAUTHORIZED` 401 은 이 저장소에서 *"세션이 끝났다"* 를 뜻하고, 프론트가 그것을 잡아 로그인 상태를 내린다.** 그 부작용이 실제로 문제가 되어 로그인 실패만 `INVALID_CREDENTIALS` 로 덜어낸 것이 S15P21A503-514 다(`common/errors/codes.ts:49~61`). 비로그인 사용자가 **보내면 안 되는 파라미터를 보낸 것은 인증 실패가 아니라 입력 오류**이므로 같은 이유로 401 이 아니다 — 401 로 내면 목록을 보던 멀쩡한 화면이 로그아웃된다.

던지는 모양은 `buildStartsAtRange` 와 같게 맞췄다. 전역 `ValidationPipe` 의 `exceptionFactory` 도 같은 클래스·같은 코드를 만들므로 FE 가 보는 봉투가 일관된다.

```json
{ "success": false,
  "error": { "code": "VALIDATION_FAILED",
             "details": [{ "field": "mine",
                           "reasons": ["mine requires an authenticated request"] }] } }
```

FE 는 비로그인일 때 이 컨트롤을 아예 그리지 않으므로 이 400 은 실제로는 버그일 때만 난다 — **그게 드러나는 편이 낫다**는 것이 FE 의견이자 이 선택의 근거다.

### 3-5. 스프레드 합성을 아직 `AND: []` 로 안 바꿨다

`buildEventListFilter` 주석에 경고가 달려 있었다. *"`OR` 을 쓰는 조각이 하나라도 더 생기면 그때 `AND: [ … ]` 로 바꿔야 한다."*

**이 조각은 그 방아쇠가 아니다.** 최상위 열쇠가 `bets` 하나이고 기존 조각들(`OR`·`status`·`closesAt`·`title`·`startsAt`)과 안 겹친다. Prisma 는 한 `where` 객체 안의 형제 필드를 전부 AND 로 잇는다.

```
(닫힘 OR 마감지남) AND 제목 AND 날짜 AND 내가_걺
```

그래서 **이 티켓에서 구조를 바꾸지 않았다.** 동작이 안 바뀌는 변경이 diff 에 섞이면 리뷰가 어려워진다. 다만 주석은 *"지금 쓰이는 최상위 열쇠가 무엇무엇이라 안 겹친다"* 로 **열쇠 목록을 세는 형태로 바꿨다** — 다음 사람이 `OR` 만 보고 판단하지 않도록.

진짜 방아쇠는 FE 요청 문서 §4 의 *"`q` 를 팀명까지 넓히기"* 이고, 그건 별건이다 (§6).

### 3-6. 인덱스를 추가하지 않았다

`bets` 의 `@@index([userId, createdAt])` 이 조회자 행을 먼저 좁힌다. 규모가 KBO 정규시즌 연 720경기라, `-583` 이 같은 이유로 `q` 에 인덱스를 두지 않은 판단과 같다. **마이그레이션이 없으므로 `pnpm migrate`·`pnpm generate` 는 실행 대상이 아니다.**

### 3-7. 🔴 구현 중 드러난 것 — Swagger 가 이 경로에 토큰을 안 싣고 있었다

**증상** — 로그인하고 Swagger 의 Authorize 를 채웠는데도 `?mine=unplaced` 가 400 을 냈다.

**원인은 `mine` 이 아니라 문서 배선이었다.** `main.ts` 의 `DocumentBuilder` 는 `.addBearerAuth()` 로 **인증 수단을 정의만** 하고 전역 요구사항(`addSecurityRequirements`)을 걸지 않는다. 그래서 Swagger UI 는 `@ApiBearerAuth()` 가 붙은 오퍼레이션에만 `Authorization` 헤더를 싣는다. 관리자 컨트롤러엔 그게 있었고 **공개 컨트롤러엔 없었다.**

생성된 OpenAPI 문서로 확인한 값이다.

```
고치기 전                              고친 뒤
/admin/betting-events → [{"bearer":[]}]   /admin/betting-events → [{"bearer":[]}]
/betting-events       → null              /betting-events       → [{"bearer":[]}]
```

**원래 있던 구멍이고 이번에 드러난 것이다.** S15P21A503-554 이후로 Swagger 에서 이 목록의 `myBetPlaced` 와 상세의 `myBet` 은 **늘 `null`** 이었다. 조용히 비어 있어 아무도 몰랐다. `mine` 이 그 구간을 400 으로 바꾸면서 보였다 — 티켓이 400 을 고른 근거(*"그래도 온 요청은 버그라 드러나는 편이 낫다"*)가 자기 자신에게 먼저 걸린 셈이다.

**고침** — `BettingEventsController` 에 `@ApiBearerAuth()` 를 붙였다.

⚠️ **`@OptionalAuth()` 와 나란히 있어 모순처럼 보이지만 아니다.** `@ApiBearerAuth()` 는 *"토큰이 필요하다"* 가 아니라 **문서에 대고 "이 요청은 토큰을 받을 수 있다"** 고 말하는 데코레이터다. 인증 강제는 가드가 하고 가드는 그대로라 **비로그인 200 은 바뀌지 않았다**(e2e 가 계속 통과한다). 지우지 않도록 컨트롤러 JSDoc 에 이유를 적어 뒀다.

**회귀 테스트는 안 만들었다.** OpenAPI 문서를 검사하는 스펙이 이 저장소에 하나도 없어 **새 테스트 층을 만드는 일**이 되는데, `mine` 이 생긴 지금은 데코레이터가 빠지면 증상이 조용하지 않다 — Swagger 에서 바로 400 이 난다. 자기 드러냄이 생겼으므로 층을 새로 여는 값이 낮다고 봤다. 다르게 보면 추가할 수 있는 자리다.

## 4. 검증 결과

### 4-1. 유닛 스펙 9개 — `where` 가 옳게 조립되는가

`betting-events.service.spec.ts` 의 `내 참여 여부 필터` 블록. Prisma 가 목이라 **조건이 만들어지는 모양**을 본다.

| 스펙 | 무엇을 막는가 |
|---|---|
| `placed` 가 `bets: { some }` 을 걸고 **`count` 도 같은 조건으로** 부른다 | 목록만 걸러지고 건수·쪽수가 그대로 남는 것 |
| `unplaced` 가 `bets: { none }` 을 걸고 `count` 도 같다 | 같음 |
| **거르는 기준이 `myBetPlaced` 를 읽는 기준과 같다** | 상수를 두 벌 적어 두고 한쪽만 고치는 사고. `findMany` 의 `status.in` 과 `betFindMany` 의 `status.in` 을 **값으로 대조**하고 `REJECTED` 가 없음을 확인한다 |
| `status=CLOSED` + `q` + `from` + `mine` 네 조각이 다 살아 있다 | 스프레드 열쇠 충돌 (`status=CLOSED` 는 최상위 `OR` 을 쓰는 유일한 갈래라 함께 건다) |
| 마감 임박순 경로의 **두 그룹 모두**에 걸린다 | 참여 가능한 것만 걸러지고 끝난 경기는 그대로 나오는 것 |
| 비로그인 + `mine=placed`·`unplaced` → 400 (`it.each`, 2건) | — |
| **비로그인이라도 `mine` 이 없으면 안 거른다** | `undefined` 검사와 `null` 검사의 순서가 뒤집히는 것 |
| 관리자 목록에도 관리자 기준으로 걸린다 | — |

### 4-2. e2e 스펙 6개 — 실 DB 가 무엇을 돌려주는가

**계획서에 없던 것을 더했다** (계획서 §3-8 에 변경 사유를 적었다). 유닛은 Prisma 가 목이라 `some`/`none` 이 **실제로** 무엇을 돌려주는지, `totalElements` 가 정말 같이 맞는지를 증명하지 못한다. `-584` 가 관계 집계 정렬을 두고 같은 한계를 적고 e2e 로 넘긴 전례가 있다.

확정·접수·거절·안 건 것 **넷을 심고** 확인한다.

| 스펙 | 결과 |
|---|---|
| `placed` 는 확정·접수만 (2건) | `totalElements === 2` |
| `unplaced` 는 안 건 것 + **거절만 남은 것** (2건) | `totalElements === 2`, 그 행들의 `myBetPlaced` 가 전부 `false` — **필터와 도장이 한 응답 안에서 함께 증명된다** |
| 남의 베팅은 내 필터에 안 걸린다 | `placed` 0건 / `unplaced` 1건 |
| `status`·`q` 와 AND | 넷 다 `OPEN` 이고 제목에 `두산` 이 있는데 2건으로 좁혀진다 |
| 비로그인 + `mine` → 400 | 문 밖에서 확인 |
| 값 집합 밖(`mine=all`) → 400 | 전역 `ValidationPipe` 가 오타를 조용히 삼키지 않는다 |

### 4-3. 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `jest src/modules/betting-events` | **200 passed** (3 suites) |
| `jest` (BE 유닛 전체) | **1398 passed** (68 suites) |
| `jest --config test/jest-e2e.json` (e2e 전체) | **893 passed**, 44 skipped, 1 todo (46/51 suites) |
| `pnpm lint` | 통과 (be · @app/shared · fe) |
| `pnpm typecheck` | 통과 (be · fe · contracts · @app/shared) |

`pnpm lint` 가 처음에 새 테스트 코드에서 7건(prettier 5 · `no-unsafe-member-access` 2)을 잡았다. 포맷은 `prettier --write` 를 **새로 만진 두 파일에만** 돌렸고(diff 확인함, 기존 코드 변화 없음), `any` 접근 2건은 억제 주석이 아니라 **이 파일이 이미 쓰던 방식**(`const [args] = mock.calls[0] as [ … ]`)으로 고쳤다.

**e2e 의 44 skipped 는 `CHAIN_E2E` 미설정** 구간이다(실 RPC 어댑터 검증). 이 티켓과 무관하고 원래부터 스킵된다.

## 5. 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| `mine=placed`·`unplaced` 가 각각 건 것·안 건 것만, `totalElements`·`totalPages` 도 그 기준 | ✅ 유닛(`count` 호출 인자) + e2e(실제 건수) |
| 비로그인 `mine` → 400 `VALIDATION_FAILED` | ✅ 유닛 + e2e |
| 기존 `status`·`q`·`from`·`to` 와 AND | ✅ 유닛 + e2e |
| 공개·관리자 양쪽에 동일하게 | ✅ 유닛. 두 경로가 같은 `queryEventPage` 를 공유 |
| 서비스 스펙 추가 | ✅ 유닛 9 + e2e 6 |
| Swagger 설명 반영 | ✅ 두 컨트롤러의 `description` 과 400 문구 |
| 인덱스 추가하지 않음 | ✅ 마이그레이션 없음 |

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. 이 티켓이 담지 않은 FE 요청 셋

FE 요청 문서(`betting-events-list-filters.md`)는 넷을 냈고 **이 티켓은 1번만** 담았다. 나머지는 티켓이 따로 필요하다.

| FE 요청 | 상태 |
|---|---|
| **구장으로 거르기** (§3-1) | 미착수. `kbo_games.stadium` 조인만 하면 되지만 **구멍이 둘** — `stadium` 이 nullable 이라 과거 경기가 새고, 수동 생성 이벤트는 `kboGame` 이 `NULL` 이라 통째로 빠진다. 안내 문구를 확정해야 한다 |
| `q` 를 **팀명까지** 넓히기 (§4) | 미착수. **§3-5 의 `AND: []` 전환이 이때 필요하다.** 팀명 형식이 `betting_events.title`(정식명)과 `kbo_games.homeTeam`(축약명)에서 달라 [ADR-0013](../../adr/0013-team-name-notation.md) 을 함께 봐야 한다 |
| **지역으로 거르기** (§3-2) | 🔴 **데이터가 없다.** `stadium` 은 AI 가 정규화한 정식명(`한화생명 볼파크`)이라 지역 접두어가 없고, 지역명은 어느 컬럼에도 저장돼 있지 않다. 구현 전에 **결정이 먼저**다 (FE 는 "지역을 포기하고 구장 드롭다운만" 을 권했다) |

### 6-2. 남은 위험

- **성능은 규모 가정에 기대고 있다.** 인덱스를 추가하지 않은 근거가 *"정규시즌 연 720경기"* 다. 이벤트가 수만 건으로 늘면 `unplaced` 의 `NOT EXISTS` 가 먼저 느려질 자리다. **측정한 적은 없다** — `-583` 의 `q` 와 같은 상태다.
- **`AND: []` 전환이 미뤄져 있다.** 지금은 안전하지만 다음에 `OR` 을 쓰는 조각을 더하는 사람이 주석을 안 읽으면 **타입 에러도 런타임 에러도 없이** 상태 조건이 사라진다. 유닛 스펙 *"네 조각이 다 살아 있다"* 가 그때 깨지도록 걸어 뒀다.
- **관리자 목록 e2e 는 안 더했다.** `admin-betting-events-list.e2e-spec.ts` 가 따로 있지만 `mine` 케이스를 넣지 않았다. 유닛이 관리자 경로의 `where` 를 보고, 두 경로가 같은 코드를 공유하므로 위험이 낮다고 판단했다.
- **같은 Swagger 구멍이 응모 이벤트에 남아 있다.** `RaffleEventsController` 도 `@OptionalAuth()` 인데 `@ApiBearerAuth()` 가 없다(생성 문서에서 `/raffle-events` → `security: null` 확인). 거기는 `mine` 같은 조건이 없어 **개인 필드가 조용히 `null` 로 보일 뿐 400 이 나지 않는다.** 이 티켓 범위 밖이라 **보고만 하고 고치지 않았다** — 별 티켓이 필요하다.
- **`mine` 은 조회자 기준이라 캐시 대상이 아니다.** 지금 목록에 캐시가 없어 문제가 없지만, 나중에 목록 응답을 캐시하면 **사용자별로 갈라야 한다.** 캐시 키에 `mine` 만 넣고 `userId` 를 빠뜨리면 남의 목록이 섞인다.
