# [S15P21A503-634] 베팅 이벤트 목록에 내 참여 여부 필터 추가 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-634](https://ssafy.atlassian.net/browse/S15P21A503-634) `[BE] 베팅 이벤트 목록에 내 참여 여부 필터 추가` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-634-event-list-mine-filter` (develop `e4de1bbd` 기준) |
| 담당 | 조은진 (BE) · 우선순위 High · 레이블 `BE` |
| 요청 출처 | [S15P21A503-574](https://ssafy.atlassian.net/browse/S15P21A503-574) `[FE] 베팅 이벤트 목록 검색 조건 바` — FE 요청 문서 `betting-events-list-filters.md` §2 |
| 앞 작업 | [S15P21A503-583](https://ssafy.atlassian.net/browse/S15P21A503-583) (`q`·`from`·`to`) · [S15P21A503-584](https://ssafy.atlassian.net/browse/S15P21A503-584) (기본 정렬) |

**완료 기준** (티켓 원문)

- `mine=placed` · `unplaced` 가 각각 건 것 · 안 건 것만 돌려주고, `totalElements` · `totalPages` 도 그 기준으로 나온다
- 비로그인 요청에 `mine=` 이 오면 400 `VALIDATION_FAILED`
- 기존 `status` · `q` · `from` · `to` 와 AND 로 묶인다
- 공개 목록과 관리자 목록이 같은 DTO 를 쓰므로 양쪽에 동일하게 걸린다
- 서비스 스펙 추가, Swagger 설명 반영
- 인덱스는 추가하지 않는다

---

## 1. 왜 이 작업이 필요한가

목록 응답에는 **`myBetPlaced` 가 이미 있다**(S15P21A503-554). 카드의 `참여 완료` 도장과 참여 버튼 잠금이 그 값으로 돈다. **그런데 그 값으로 거를 수단이 없다.**

FE 가 받은 한 쪽을 브라우저에서 거르는 방법은 쓸 수 없다. 한 쪽이 20건인데 그중 7건만 남기면 응답의 `totalElements`(42건) 와 `totalPages`(1 / 3 쪽) 가 **전부 거짓말이 된다.** `-571`·`-572`·`-574` 가 전부 서버 필터를 택한 것과 같은 이유이고, `-583` 계획서 §1 이 적은 *"페이지네이션과 클라이언트 필터는 같이 쓸 수 없다"* 와 같은 문제다.

**두 방향 중 `unplaced` 가 진짜 빈자리다.**

| 의도 | 지금 되나 |
|---|---|
| *"내가 아직 안 건 경기 찾기"* | ❌ **대체 수단이 아예 없다** |
| *"내가 건 경기 결과 보기"* | ⭕ `GET /api/v1/users/{userId}/claims` (`/me/bets` 화면)이 한다 |

뒤엣것도 *목록에서 나가지 않고 걸러 보는 편이 낫다*는 FE 의견이 있어 **둘 다 넣는다.** 값 하나를 더 받는 비용이 같은 코드 경로에서 사실상 0 이라, 반쪽만 내고 다음 티켓을 다시 여는 편이 더 비싸다.

## 2. 현재 상태

### 2-1. 목록 API 가 지금 받는 것

[`dto/list-betting-events.query.dto.ts`](../../../be/src/modules/betting-events/dto/list-betting-events.query.dto.ts) — `page`·`size`·`status`·`sort`·`q`·`from`·`to` 일곱. 전역 `ValidationPipe` 에 `forbidNonWhitelisted: true` 가 걸려 있어 **DTO 에 없는 파라미터는 무시가 아니라 400** 이다. 즉 `?mine=unplaced` 는 지금 조용히 무시되는 게 아니라 에러이고, **DTO 에 칸을 더하는 것 자체가 공개 API 입력 계약의 확장**이다.

### 2-2. where 를 만드는 자리

[`betting-events.service.ts:1827`](../../../be/src/modules/betting-events/betting-events.service.ts) `buildEventListFilter(query, closingThreshold)` 가 조각 셋을 스프레드로 합쳐 `Prisma.BettingEventWhereInput` 하나를 만들고, [`queryEventPage`](../../../be/src/modules/betting-events/betting-events.service.ts) (L706) 가 그것을 `count` 와 `findMany` 에 **같은 객체로** 넘긴다. 그래서 필터를 `where` 에 얹기만 하면 `totalElements`·`totalPages` 는 자동으로 맞는다.

```ts
// 현재 (L1827~)
function buildEventListFilter(query, closingThreshold) {
  const startsAt = buildStartsAtRange(query.from, query.to);
  return {
    ...buildStatusFilter(query.status, closingThreshold),   // { OR: [...] } 일 수 있다
    ...(query.q === undefined ? {} : { title: { contains: query.q, mode: 'insensitive' } }),
    ...(startsAt === undefined ? {} : { startsAt }),
  };
}
```

**이 함수는 조회자(`user`)를 받지 않는다.** `mine` 판정에는 `userId` 가 필요하므로 인자를 하나 늘려야 한다. `queryEventPage` 는 이미 `user` 를 들고 있다(L706~728, `fetchMyBets` 에 넘긴다).

### 2-3. "걸었다" 의 정본은 이미 하나다

[`betting-events.service.ts:132`](../../../be/src/modules/betting-events/betting-events.service.ts)

```ts
const PLACED_BET_STATUSES = [QUEUED, CONFIRMED];   // REJECTED 제외
```

`myBetPlaced`(`fetchMyBets`, L437) 와 상세의 `myBet`(`fetchMyBet`) 이 둘 다 이것을 쓴다. **이번 필터도 같은 상수를 쓴다.** 갈리면 *참여 완료 도장이 찍힌 카드가 "안 건 것" 목록에 나오는* 화면이 된다.

`REJECTED` 를 빼 두는 이유는 그대로 유효하다 — 거절 행은 접수 경로가 제자리에서 재활용하므로(S15P21A503-315) 다시 걸 수 있는 상태다. **그래서 `REJECTED` 만 있는 이벤트는 `unplaced` 에 나오고, 이는 그 카드의 `myBetPlaced=false` 와 정확히 일치한다.**

### 2-4. 비로그인 경로가 실재한다

공개 컨트롤러는 클래스 단위 `@OptionalAuth()` 이고 핸들러가 `@MaybeCurrentUser() user: AuthenticatedUser | null` 을 받는다. **`user === null` 이 정상 경로다.** 관리자 컨트롤러는 `@CurrentUser() user: AuthenticatedUser` 라 항상 로그인이다.

## 3. 무엇을 할 것인가

### 3-1. DTO — 값 집합을 정해 받는다

[`dto/list-betting-events.query.dto.ts`](../../../be/src/modules/betting-events/dto/list-betting-events.query.dto.ts)

```ts
/** 내 참여 여부 필터 값 (S15P21A503-634). */
export const MINE_FILTERS = ['placed', 'unplaced'] as const;
export type MineFilter = (typeof MINE_FILTERS)[number];
```

```ts
@ApiPropertyOptional({ description: …, enum: MINE_FILTERS })
@IsOptional()
@IsIn(MINE_FILTERS)
mine?: MineFilter;
```

**`betPlaced=true|false` (boolean) 로 하지 않는 이유** — 쿼리스트링의 boolean 은 `true`/`1`/`yes` 변환 규칙을 DTO 에 따로 얹어야 하고, 나중에 값이 셋으로 늘 때(`all` 등) 타입을 바꿔야 한다. 문자열 열거는 `status`·`sort` 와 같은 모양이라 이 DTO 안에서 일관된다. FE 는 *"파라미터 이름·값은 BE 편한 대로"* 라고 명시했다.

**비로그인 판정을 데코레이터로 하지 않는다.** `mine` 값 하나만 봐서는 판정할 수 없고 조회자를 함께 봐야 한다 — `buildStartsAtRange` 가 `from`·`to` 두 필드를 함께 보려고 서비스로 내려간 것과 같은 자리다.

### 3-2. 서비스 — 조각 하나를 더한다

[`betting-events.service.ts`](../../../be/src/modules/betting-events/betting-events.service.ts)

```ts
function buildMineFilter(
  mine: MineFilter | undefined,
  user: AuthenticatedUser | null,
): Prisma.BettingEventWhereInput {
  if (mine === undefined) return {};

  if (user === null) throw /* 400 VALIDATION_FAILED, details: [{ field: 'mine', … }] */;

  const myPlacedBet = {
    userId: BigInt(user.userId),
    status: { in: PLACED_BET_STATUSES },
  };

  return mine === 'placed'
    ? { bets: { some: myPlacedBet } }
    : { bets: { none: myPlacedBet } };
}
```

`buildEventListFilter` 에 `user` 인자를 더하고 조각을 하나 얹는다. 호출부는 `queryEventPage` 한 곳(L718)뿐이고 거기에 `user` 가 이미 있다.

**`some` / `none` 이 관계 필터라 조인을 직접 쓰지 않는다.** Prisma 가 `EXISTS` / `NOT EXISTS` 서브쿼리로 낸다. `count` 와 `findMany` 가 같은 `where` 를 보므로 건수·쪽수가 함께 맞는다.

### 3-3. 스프레드 합성이 이번에도 안전한 이유 — 그리고 아직 안 고치는 이유

`buildEventListFilter` 주석에 경고가 달려 있다. *"`OR` 을 쓰는 조각이 하나라도 더 생기면 그때 `AND: [ … ]` 로 바꿔야 한다."*

**이 조각은 그 방아쇠가 아니다.** 쓰는 열쇠가 `bets` 하나이고, 기존 세 조각이 쓰는 열쇠(`OR`·`status`·`closesAt`·`title`·`startsAt`)와 겹치지 않는다. Prisma 는 한 Where 객체 안의 형제 필드를 전부 AND 로 잇는다.

```
(닫힘 OR 마감지남) AND 제목 AND 날짜 AND 내가_걺
```

**그래서 이 티켓에서 `AND: []` 로 바꾸지 않는다.** 방아쇠는 FE 요청 문서 §4 가 짚은 *"`q` 를 팀명까지 넓히기"* 이고, 그건 별건이다. 여기서 같이 고치면 이 티켓의 diff 에 동작이 안 바뀌는 구조 변경이 섞여 리뷰가 어려워진다. **다만 주석의 경고 목록에 `bets` 열쇠를 쓰는 조각이 생겼다는 사실은 적는다** — 다음 사람이 열쇠 충돌을 다시 세어 보게.

### 3-4. 비로그인은 400 — 401 이 아니다

| 안 | 동작 | 판단 |
|---|---|---|
| **A** | **400 `VALIDATION_FAILED`** | ✅ **채택** |
| B | 조건을 무시하고 전체 | ❌ 사용자가 걸었다고 생각한 조건이 조용히 안 걸린다 |
| C | 빈 목록 | ❌ *"안 건 경기가 하나도 없다"* 는 **사실과 반대**다 (전부 안 걸었으므로) |
| D | 401 | ❌ **아래** |

**401 을 쓰면 안 된다.** 이 저장소에서 `UNAUTHORIZED` 401 은 *"토큰이 없거나 위조·만료됐다 = 세션이 끝났다"* 를 뜻하고 **FE 가 그것을 전역에서 잡아 로그인 상태를 내린다.** 그 부작용이 실제로 문제가 된 적이 있어 로그인 실패만 `INVALID_CREDENTIALS` 로 덜어낸 것이 S15P21A503-514 다 (`common/errors/codes.ts:49~61`). 비로그인 사용자가 보내면 안 되는 파라미터를 보낸 것도 **인증 실패가 아니라 입력 오류**이므로 같은 이유로 401 이 아니다 — 401 로 내면 목록을 보던 멀쩡한 화면이 로그아웃된다.

던지는 자리와 모양은 `buildStartsAtRange` 와 같게 맞춘다 — `AppException(ERROR_CODES.VALIDATION_FAILED, 400, '조회 조건이 올바르지 않습니다.', details)`. 전역 `ValidationPipe` 의 `exceptionFactory` 도 같은 클래스·같은 코드를 만들므로 FE 가 보는 봉투가 일관된다.

FE 는 비로그인일 때 컨트롤을 아예 그리지 않으므로 이 400 은 실제로는 버그일 때만 난다 — **그게 드러나는 편이 낫다**는 것이 FE 의견이자 이 선택의 근거다.

### 3-5. 관리자 목록에도 같이 붙는다 — 의도한 것

`listEvents`(공개, L655)와 `listEventsForAdmin`(L683)이 **같은 `queryEventPage` 를 부르고 같은 DTO 를 쓴다.** 그래서 `mine` 은 `GET /api/v1/admin/betting-events` 에도 자동으로 붙고, 거기서 *"관리자 본인이 건 이벤트"* 를 뜻한다. 완료 기준이 명시한 동작이고 **그쪽에 따로 쓰는 코드는 없다.** 관리자 경로는 `@CurrentUser()` 라 `user === null` 이 될 수 없어 3-4 의 400 갈래를 타지 않는다.

### 3-6. 정렬 두 경로 모두에 걸린다

`sort=closesAt`(기본) 경로는 `readClosingSoonPage` 가 `where` 를 `{ AND: [where, participable] }` 로 한 겹 감싼다(L805~816). `bets` 조각은 그 안쪽 `where` 에 들어 있으므로 두 갈래(참여 가능 / 나머지) 모두에 그대로 적용된다. `sort=createdAt` 경로(`readNewestPage`)는 `where` 를 그대로 쓴다. **둘 다 따로 손댈 것이 없다.**

### 3-7. 인덱스를 추가하지 않는다

`bets` 에 `@@index([userId, createdAt])` 이 이미 있어 조회자 행을 먼저 좁힌다. 규모는 KBO 정규시즌 연 720경기다. `-583` 이 같은 이유로 `q` 에 인덱스를 두지 않은 판단과 같다. **마이그레이션 없음 → `pnpm migrate`·`pnpm generate` 실행 대상이 아니다.**

### 3-8. 바꿀 파일

| 파일 | 무엇을 |
|---|---|
| [`dto/list-betting-events.query.dto.ts`](../../../be/src/modules/betting-events/dto/list-betting-events.query.dto.ts) | `MINE_FILTERS`·`MineFilter` 상수, `mine` 칸 |
| [`betting-events.service.ts`](../../../be/src/modules/betting-events/betting-events.service.ts) | `buildMineFilter` 신설, `buildEventListFilter` 에 `user` 인자, 호출부 1곳, 스프레드 경고 주석 보강 |
| [`betting-events.controller.ts`](../../../be/src/modules/betting-events/betting-events.controller.ts) | Swagger 설명·400 문구 (**로직 변경 없음** — 핸들러가 DTO 를 통째로 받는다) |
| [`admin-betting-events.controller.ts`](../../../be/src/modules/betting-events/admin-betting-events.controller.ts) | 같음 |
| [`betting-events.service.spec.ts`](../../../be/src/modules/betting-events/betting-events.service.spec.ts) | 아래 스펙 |
| [`test/betting-events-list.e2e-spec.ts`](../../../be/test/betting-events-list.e2e-spec.ts) | e2e 스펙 (**착수 후 추가** — 아래 상자) |

> **📌 계획 변경 (구현 중)** — 원안은 서비스 유닛 스펙만이었다. **e2e 를 더했다.**
> 유닛은 Prisma 가 목이라 *"`where` 가 옳게 조립되는가"* 까지만 본다. 그런데 이 티켓이
> 실제로 약속한 것은 *"`some`/`none` 이 실 DB 에서 무엇을 돌려주는가"* 와
> *"`totalElements` 가 그 기준으로 나오는가"* 이고, **둘 다 목으로는 증명되지 않는다.**
> `-584` 스펙이 관계 집계 정렬을 두고 같은 한계를 적어 두고 e2e 로 넘긴 전례가 있다.
> 파일에 `seedBet` 헬퍼와 `myBetPlaced` 블록이 이미 있어 추가 비용이 작았다.

**응답 DTO 는 건드리지 않는다.** 나가는 모양은 한 글자도 안 바뀐다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | `mine=placed` 가 `bets: { some: … }` 를 건다 | 스펙 — `findMany`·`count` **둘 다** 그 `where` 로 불렸는지 (쪽수가 함께 맞는 근거) |
| 2 | `mine=unplaced` 가 `bets: { none: … }` 를 건다 | 스펙 — 같음 |
| 3 | 판정 상태가 `myBetPlaced` 와 같다 | 스펙 — `where` 안의 `status.in` 이 `['QUEUED','CONFIRMED']` 인지 (`REJECTED` 없음) |
| 4 | 기존 조건과 AND 로 묶인다 | 스펙 — `status=CLOSED`(최상위 `OR` 을 쓰는 갈래) + `q` + `from` + `mine` 을 함께 주고 `where` 에 **네 조각이 전부 살아 있는지**. 열쇠가 덮어써졌다면 여기서 깨진다 |
| 5 | 비로그인 + `mine=` → 400 | 스펙 — `listEvents(null, { mine: 'unplaced' })` 가 `AppException` 을 던지고 `code === VALIDATION_FAILED`·`status === 400`·`details[0].field === 'mine'` |
| 6 | 비로그인 + `mine` 없음은 그대로 200 | 스펙 — 기존 `listEvents(null, …)` 스펙이 계속 통과 |
| 7 | 관리자 목록에도 걸린다 | 스펙 — `listEventsForAdmin(user, { mine: 'placed' })` 의 `where` |
| 8 | 마감 임박순 경로에도 걸린다 | 스펙 — `sort` 기본값으로 불러 `AND: [where, …]` 안쪽에 `bets` 가 있는지 |
| 9 | 전체 회귀 | `pnpm test` — 기존 목록 스펙이 안 깨졌는지 (`buildEventListFilter` 시그니처가 바뀌므로) |
| 10 | 린트·타입 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |
| 11 | **실 DB 동작** (착수 후 추가) | e2e — 확정·접수·거절·안 건 것 넷을 심고 `placed`·`unplaced` 가 각각 무엇을 돌려주는지, `totalElements` 가 같이 맞는지. 비로그인 400 과 값 집합 밖 400 도 문 밖에서 확인 |

Swagger 는 문자열이라 자동 검증 대상이 아니다 — 결과 문서에 반영 사실만 적는다.

## 5. 하지 않을 것

- **`AND: [ … ]` 전환** — §3-3. 방아쇠는 `q` 확장(별건)이다
- **`q` 를 팀명까지 넓히기** (FE 요청 §4) — 별 티켓. 팀명 형식이 `betting_events.title`(정식명)과 `kbo_games.homeTeam`(축약명)에서 달라 [ADR-0013](../../adr/0013-team-name-notation.md) 을 함께 봐야 한다
- **구장 필터** (FE 요청 §3-1) — 별 티켓
- **지역 필터** (FE 요청 §3-2) — **저장된 데이터가 없다.** `stadium` 은 AI 가 정규화한 정식명(`한화생명 볼파크`)이라 지역 접두어가 없다. 결정이 먼저다
- **인덱스 추가·마이그레이션** — §3-7
- **응답 DTO 변경** — `myBetPlaced` 는 이미 있다
- **FE 파일** — 다른 파트 영역
- **기존 `q`·`from`·`to`·정렬 동작 변경** — 인자 하나가 늘 뿐 기존 갈래는 그대로다

## 6. 열린 질문

**없다.** 파라미터 이름(`mine`)·값 집합(`placed`|`unplaced`)·비로그인 동작(400)·판정 기준(`PLACED_BET_STATUSES`)·인덱스 미추가가 전부 티켓 본문에 확정돼 있고, FE 는 형식에 선호가 없다고 명시했다.

§3-1(문자열 열거 vs boolean)과 §3-3(지금 `AND: []` 로 안 바꿈)은 티켓이 정하지 않은 구현 판단이라 **근거를 적고 정했다.** 다르게 보신다면 코드 작업 전에 말씀해 주시면 바꾼다.
