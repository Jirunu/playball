# [S15P21A503-554] 이벤트 목록에 내 참여 여부 추가 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-554](https://ssafy.atlassian.net/browse/S15P21A503-554) `[BE] 이벤트 목록에 내 참여 여부 추가` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-554-my-bet-placed` (develop 기준) |
| 담당 | 조은진 (BE) |
| 관련 | [S15P21A503-528](https://ssafy.atlassian.net/browse/S15P21A503-528) `[FE] 이벤트 목록 카드 개편` (완료) · [S15P21A503-553](https://ssafy.atlassian.net/browse/S15P21A503-553) (직전 티켓, 같은 응답에 카드용 칸 4종 추가) · [S15P21A503-570](https://ssafy.atlassian.net/browse/S15P21A503-570) (후속, 상세에 개인 필드를 넣고 `@Public()` 을 걷어낸다) |

**완료 기준** (티켓 원문)

- 항목마다 `myBetPlaced: boolean | null` 이 실린다 (비로그인 `null`)
- **목록·상세 모두** 비로그인 요청이 200 이고, 만료·위조 토큰 요청이 401 이다
- 컨트롤러에 `@Public()` 이 남아 있지 않다 — 응모 이벤트와 같은 배선이다
- 상세 **응답 본문**은 바뀌지 않았다 (인증 모드만 바뀐다)
- Swagger 설명에 비로그인·만료 토큰 동작을 적었다

> 🔄 **2026-09-14 범위 변경.** 원래 완료 기준은 *"상세 조회 동작이 바뀌지 않았다"* 였고 상세 메서드에 `@Public()` 을 남길 계획이었다. [S15P21A503-570](https://ssafy.atlassian.net/browse/S15P21A503-570) 을 **이 티켓 직후 이어서** 하기로 정해, 과도기가 하루 안쪽이라 같은 줄을 두 번 만지지 않기로 했다 (§4-1).

---

## 1. 왜 이 작업이 필요한가

FE 가 목록 카드에 **`베팅 완료` 칩**을 달고 **아직 안 건 경기를 위로 정렬**하려 한다. 그런데 목록 항목에 *"내가 걸었나"* 를 말해 주는 칸이 없다.

지금 구조에서는 서버가 그 답을 만들 수조차 없다. `BettingEventsController` 는 **클래스 단위 `@Public()`** 이라 전역 `JwtAuthGuard` 가 **Authorization 헤더를 아예 읽지 않는다** — 로그인한 사용자가 불러도 서버는 누가 부르는지 모른다.

그래서 이 티켓은 칸 하나를 더하는 일이 아니라 **그 라우트의 인증 모드를 바꾸는 일**이고, 그 대가가 아래 §5 에 있다.

이미 같은 모양의 선례가 있다. 응모 목록(`RaffleEventsController`)이 `@OptionalAuth()` 로 `myEntries` · `myMileageBalance` 를 싣고 있다. **새 층을 만들지 않고 그 패턴을 그대로 따른다.**

---

## 2. 현재 상태

### 2-1. 인증 모드 세 가지

| 데코레이터 | 가드 동작 | 쓰는 곳 |
|---|---|---|
| `@Public()` | 헤더를 **읽지 않는다**. 깨진 토큰도 통과 | `BettingEventsController` (클래스) |
| `@OptionalAuth()` | 토큰이 **없을 때만** 익명 통과. 있으면 평소대로 검증 → 만료·위조는 401 | `RaffleEventsController` (클래스) |
| (없음) | 기본이 잠금. 토큰 없으면 401 | 그 밖 전부 |

### 2-2. 🔴 가드가 `isPublic` 을 먼저 본다 — 함정

[`jwt-auth.guard.ts:46`](../../../be/src/modules/auth/guards/jwt-auth.guard.ts#L46)

```ts
const isPublic = this.reflector.getAllAndOverride(IS_PUBLIC_KEY, [
  context.getHandler(), context.getClass(),
]);
if (isPublic === true) return true;   // ← 여기서 끝난다
```

`@OptionalAuth()` 는 **3단계에서만** 읽힌다. 1단계에서 `isPublic` 이 `true` 면 가드는 헤더도 안 보고 나간다. `getAllAndOverride` 는 **핸들러 → 클래스** 순으로 찾아 먼저 걸린 값을 쓴다.

그래서 배선에 따라 이렇게 갈린다.

| 배선 | 목록의 `isPublic` | 결과 |
|---|---|---|
| 지금 (클래스 `@Public`) | 클래스에서 `true` | 헤더를 안 읽는다. 누가 부르는지 모른다 |
| 목록 **메서드에만** `@OptionalAuth` 추가 | **여전히 클래스에서 `true`** | 🔴 **아무것도 안 바뀐다.** `@OptionalAuth` 가 읽히지도 않는다 |
| **클래스 `@OptionalAuth` · `@Public` 제거** | `undefined` | 헤더를 읽는다 → 원하는 동작 (이 티켓이 택한 것) |

가운데 줄이 함정이다 — 데코레이터를 붙였는데 **아무 에러 없이 조용히 무시된다.** 그래서 `@Public()` 을 **클래스에서 치워야** 한다. 치우면 상세까지 딸려 나가는데, §4-1 의 이유로 **그것을 받아들인다.**

### 2-3. 목록·상세 컨트롤러의 현재 배선

[`betting-events.controller.ts`](../../../be/src/modules/betting-events/betting-events.controller.ts)

```
@Controller('betting-events')
@Public()                      ← 클래스
  ├─ GET /                     목록   listEvents(query)
  └─ GET /:id                  상세   getEvent(params)
```

같은 URL 접두사를 쓰는 `relay` · `pregame-brief` · `ai-questions` 는 **다른 컨트롤러**에 있고 잠겨 있다([`auth-guard.e2e-spec.ts:210`](../../../be/test/auth-guard.e2e-spec.ts#L210)). 이 변경은 그쪽을 건드리지 않는다.

### 2-4. 목록 한 페이지가 지금 던지는 쿼리

[`betting-events.service.ts:391` `queryEventPage`](../../../be/src/modules/betting-events/betting-events.service.ts#L391)

```
① bettingEvent.count      (where)
② bettingEvent.findMany   (페이지 20건 · options · kboGame 조인)
③ fetchPools              (bet.groupBy — 페이지 전체 1회, -553)
④ fetchOdds               (체인 멀티콜 1회)
```

**공개 목록과 관리자 목록이 이 메서드를 공유한다.** `listEventsForAdmin` 은 같은 결과에 `pendingFinalization` 한 칸만 더한다. 그 공유가 설계라는 사실 자체가 e2e 로 못박혀 있다 — [`betting-events-list.e2e-spec.ts:433`](../../../be/test/betting-events-list.e2e-spec.ts#L433) *"그 칸을 빼면 두 경로의 본문이 같다"*.

### 2-5. "걸었다" 를 판정할 재료

`bets` 테이블 — 상태는 `QUEUED` · `CONFIRMED` · `REJECTED` 셋이고, `@@unique([eventId, walletAddress])` 로 **1인 1이벤트 1행**이다. 거절 행은 접수 경로가 제자리에서 재활용한다(-315).

---

## 3. 무엇을 "걸었다" 로 볼 것인가

| 상태 | `myBetPlaced` | 이유 |
|---|---|---|
| `QUEUED` | `true` | 체인에 아직 없어도 **사용자는 이미 걸었다.** 포인트도 예약돼 있다 |
| `CONFIRMED` | `true` | — |
| `REJECTED` | `false` | 접수 경로가 그 행을 재활용하므로 **다시 걸 수 있는 상태**다. `베팅 완료` 로 칠하면 걸 수 있는 경기를 못 걸게 막는다 |
| 행 없음 | `false` | — |
| 비로그인 | `null` | "안 걸었다" 와 "모른다" 는 다르다. `false` 로 뭉개면 FE 가 비로그인 카드 전부를 `베팅 가능` 으로 칠한다 |

⚠️ **§2-4 의 `fetchPools`(= `CONFIRMED` 만)와 기준이 다르다.** 같은 응답 안에서 기준이 갈리는 것이 이상해 보이지만 묻는 질문이 다르다 — 풀은 *"체인에 얼마가 있나"*(돈), 이 칸은 *"내가 이 경기에 손을 댔나"*(행동)다. DTO 설명에 이 차이를 적는다.

---

## 4. 무엇을 할 것인가

### 4-1. `be/src/modules/betting-events/betting-events.controller.ts`

```
@Controller('betting-events')
@OptionalAuth()                ← @Public() 에서 교체. 예외 없음
  ├─ GET /       listEvents(@MaybeCurrentUser() user, @Query() query)
  └─ GET /:id    getEvent(@Param() params)   ← 시그니처 그대로. 데코레이터만 사라진다
```

- 목록·상세 `@ApiOperation` 설명에 **비로그인 200 · 만료 토큰 401** 을 적는다 (완료 기준 5번).
- 목록·상세 **양쪽에** `@ApiErrorEnvelope(401, '토큰을 실어 보냈는데 만료됐거나 위조됐다')` 를 더한다.
- 클래스 JSDoc 을 응모 문장 틀로 고친다 — 현재 *"비인증 또는 만료 토큰 사용자도 정상 조회가 가능하다"* 는 **이 변경으로 거짓이 된다.**
- 상세 `getEvent` 는 **인자도 본문도 그대로다.** 개인 필드는 -570 의 몫이다.

#### 응모(`raffle-events`)와 맞추는 지점

새 층을 만들지 않고 이미 있는 모양을 그대로 쓴다.

| 항목 | 응모 | 이 티켓 |
|---|---|---|
| 클래스 데코레이터 | `@OptionalAuth()` | 같게 |
| 클래스 JSDoc | *"비로그인 조회를 허용하되, 토큰이 실려 오면 검증한다. 잘못된 토큰은 익명이 아니라 401 이다"* | 같은 문장 틀 |
| 파라미터 순서 | `@MaybeCurrentUser() user` → `@Query()` | 같게 |
| 서비스 시그니처 | `listEvents(user, query)` | 같게 |
| 401 에러 문구 | `@ApiErrorEnvelope(401, '토큰을 실어 보냈는데 만료됐거나 위조됐다')` | 그대로 재사용 |
| 개인 필드를 놓는 층 | 항목마다 다르면 항목 DTO(`myEntries`), 페이지 내내 같으면 페이지 DTO(`myMileageBalance`) | `myBetPlaced` 는 **항목 DTO** |
| `null` 설명 | `0`(로그인·안 넣음) vs `null`(모름) | `false`(안 걸었음) vs `null`(모름) |
| 서비스 내부 | `user === null ? null : this.sumEntries(...)` 를 `Promise.all` 안에서 가른다 | 같은 모양 |

#### 🔴 상세까지 바꾼다 — 예외를 남기지 않는다

**규칙은 양쪽이 같다: 개인 필드를 싣는 응답만 토큰을 본다.** 응모는 읽기 라우트 셋이 전부 개인 필드를 실어서 예외가 없을 뿐이다.

| 라우트 | 개인 필드 | 이 티켓 후 |
|---|---|---|
| 응모 목록 · 상세 · 결과 | `myEntries` · `myMileageBalance` · `myResult` | `@OptionalAuth` (오늘 그대로) |
| 베팅 목록 | `myBetPlaced` ← 이번에 추가 | `@OptionalAuth` |
| 베팅 상세 | **아직 없다** → -570 이 넣는다 | `@OptionalAuth` |

**규칙만 보면 상세는 아직 토큰을 볼 이유가 없다.** 개인 필드가 없는데 만료 토큰에서 401 이 나고, 그 라우트를 부르는 곳이 로그인 화면인 **베팅 창**(`PlaceBetPage`)이다 — 즉 **비용이 이익보다 먼저 도착한다.**

그럼에도 지금 바꾸는 이유는 하나뿐이다 — **[S15P21A503-570](https://ssafy.atlassian.net/browse/S15P21A503-570) 을 이 티켓 직후 이어서 한다.** 과도기가 하루 안쪽이면 실사용자가 그 구간을 만날 일이 없고, 상세 메서드에 `@Public()` 을 달았다가 다음 커밋에서 지우는 왕복이 없어진다.

> ⚠️ **이 전제가 깨지면 판단도 깨진다.** -570 이 다음 주로 밀리면 그 기간 내내 베팅 창이 만료 토큰에서 401 을 낸다. 밀릴 것 같으면 상세 메서드에 `@Public()` 을 되살리는 쪽이 낫다 — 한 줄이라 되돌리기 쉽다.

### 4-2. `dto/betting-events-page.response.dto.ts`

`BettingEventItemDto` 에 한 칸 추가.

```ts
@ApiProperty({
  description: '조회자가 이 이벤트에 걸었는지. 비로그인은 null …',
  type: Boolean,
  nullable: true,
  example: true,
})
myBetPlaced!: boolean | null;
```

설명에 담을 것 — ① `QUEUED`·`CONFIRMED` 가 `true`, `REJECTED` 는 `false` ② 비로그인 `null` 의 뜻 ③ `participantCount`·`pool` 과 기준이 다른 이유(§3) ④ **정렬은 서버가 하지 않는다**(§6).

### 4-3. `betting-events.service.ts`

| 대상 | 변경 |
|---|---|
| `listEvents` | 시그니처 `(user: AuthenticatedUser \| null, query)` |
| `queryEventPage` | 인자에 `user` 추가 → `fetchMyBets` 를 `fetchPools` 와 같은 자리에서 부른다 |
| `fetchMyBets` (신규) | 페이지 ID 목록 + `userId` → `ReadonlySet<bigint>`. 비로그인이면 애초에 부르지 않는다 |
| `toItem` | 인자에 `myBets: ReadonlySet<bigint> \| null` 추가 → `myBets === null ? null : myBets.has(row.id)` |

```ts
const rows = await this.prisma.bet.findMany({
  where: {
    userId: BigInt(user.userId),
    eventId: { in: [...eventIds] },
    status: { in: PLACED_BET_STATUSES },   // [QUEUED, CONFIRMED]
  },
  select: { eventId: true },
});
```

- **로그인 시 페이지당 쿼리 1회 증가, 비로그인은 0.** 건수에 비례하지 않는다(-553 이 세운 기준과 같다).
- `@@index([userId, createdAt])` 이 있어 한 사용자의 행만 먼저 좁힌다. 한 사람의 전체 베팅 수는 수백 단위라 그 뒤 `eventId` 필터는 메모리에서 끝난다.
- `userId` 로 조회한다. `walletAddress` 도 같은 답을 주지만(`users.walletAddress` 가 unique), `userId` 가 FK 이고 `walletAddress` 는 체인 대조용 비정규화 칸이다.
- `BigInt(user.userId)` 변환은 응모 쪽 `sumEntries` 와 같은 방식이다.

### 4-4. 테스트

| 파일 | 할 일 |
|---|---|
| `be/src/modules/betting-events/betting-events.service.spec.ts` | `listEvents({})` 호출 20여 곳에 `null` 인자 추가. `myBetPlaced` 단위 케이스 3종(비로그인 `null` / `QUEUED`·`CONFIRMED` `true` / `REJECTED` `false`) |
| `be/test/betting-events-list.e2e-spec.ts` | 🔴 *"깨진 토큰이 딸려 와도 200 이다"*(L288) → **401 로 뒤집는다.** 주석도 함께 고친다 — 그 주석이 지금과 반대 이유를 적고 있다. `myBetPlaced` e2e 케이스 추가 |
| `be/test/auth-guard.e2e-spec.ts` | L182~194 의 *"만료된 토큰을 가진 사람이 목록조차 못 본다"* 주석이 이 라우트에 대해 낡는다. **테스트 자체(무토큰 200)는 그대로 통과한다** — 주석만 고친다 |
| `be/test/betting-event-detail.e2e-spec.ts` | 🔴 *"깨진 토큰이 딸려 와도 200 이다"*(L297) → **401 로 뒤집는다.** 파일 머리말 주석(L28)과 L295~296 주석도 함께 고친다. **나머지 케이스는 손대지 않는다** — 응답 본문이 안 바뀌는 것이 완료 기준이라 그대로 통과하는 것이 곧 증거다 |

---

## 5. ⚠️ 알고 받는 대가 — 만료 토큰이면 목록·상세 대신 에러 박스

티켓이 2026-09-14 로컬 재현으로 확인한 내용이다(응모 목록에서 오늘 이미 일어난다).

| 상황 | 지금 | 바꾼 뒤 (목록·상세 **둘 다**) |
|---|---|---|
| 토큰 없음 | 200 | 200 · `myBetPlaced: null` (상세는 칸 없음) |
| 토큰 정상 | 200 | 200 · `true`/`false` |
| 토큰 만료·위조 | 200 (조용히 무시) | **401** |

만료 토큰 방문자는 목록 대신 *"로그인이 만료되었습니다"* 에러 박스를 본다. **상세도 같다** — 그쪽은 베팅 창(`PlaceBetPage`)이 부르는 경로다. **막다른 길은 아니다** — 401 을 받는 순간 FE 의 `dropSession()` 이 토큰을 지우므로 **"다시 시도" 한 번이면 200 으로 목록이 나온다.**

리프레시 토큰이 없고(-128) `ACCESS_TOKEN_TTL` 이 `7d` 라 **모든 사용자가 7일에 한 번 이 화면을 만난다.**

**그럼에도 401 을 택했다**(팀 논의, 2026-09-14). 반대로 하면 상단 바는 로그인 상태인데 개인 칸만 비어 *"로그아웃된 것처럼"* 보이는 화면이 되고, 세션이 끊긴 사실이 아무 데서도 드러나지 않는다.

FE 가 그 재시도를 자동화하는 것을 검토 중이지만 **FE 몫이고 이 티켓 범위가 아니다.**

---

## 6. 검증

> ⚠️ e2e 는 실 DB(`db-test`, 5443)가 필요하다. 없으면 그 사실을 결과 문서에 적는다.

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 비로그인 목록 | `GET /api/v1/betting-events` → 200 · 모든 항목 `myBetPlaced: null` |
| 2 | 로그인 목록 | 건 경기 `true` · 안 건 경기 `false` |
| 3 | 거절 건 | `REJECTED` 행만 있는 이벤트가 `false` |
| 4 | 만료·위조 토큰 | `Bearer this.is.not.a.jwt` → **401** |
| 5 | 상세 **본문** 불변 | `betting-event-detail.e2e-spec.ts` 가 토큰 케이스 한 건만 바뀌고 나머지 전부 통과 |
| 5-1 | 상세 인증 모드 | 상세에 토큰 없이 200 · 위조 토큰 **401** |
| 6 | 잠긴 라우트 불변 | `auth-guard.e2e-spec.ts` 의 relay·pregame-brief·ai-questions 401 유지 |
| 7 | 쿼리 수 | 로그인 목록 1회 요청에 `bet` 조회가 **1회**. 서비스 spec 의 prisma 목 호출 수로 본다 |
| 8 | 관리자 목록 | §7 결정에 따라 e2e *"두 경로의 본문이 같다"* 를 맞춘다 |
| 9 | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` · `pnpm test` |

---

## 7. 결정한 것

### Q1. 관리자 목록에도 `myBetPlaced` 를 실을 것인가 → **A안으로 확정** (2026-09-14)

`AdminBettingEventItemDto` 가 `BettingEventItemDto` 를 **상속**하고 `toAdminItem` 이 `toItem` 을 **그대로 펼친다**. 그래서 §4-2 에서 칸을 더하면 **관리자 응답에도 자동으로 따라붙는다.** 무엇을 하든 [`betting-events-list.e2e-spec.ts:433`](../../../be/test/betting-events-list.e2e-spec.ts#L433)("두 경로의 본문이 같다")를 손봐야 한다 — 지금 그 테스트는 **공개(무토큰) vs 관리자(관리자 토큰)** 를 비교하는데, 조회자가 다르면 이 칸의 값이 갈리기 때문이다.

**A안 (추천) — 공유 DTO 에 두고 관리자 목록도 조회자 기준으로 채운다**

- 코드: `listEventsForAdmin` 도 `@CurrentUser` 를 받아 `queryEventPage` 에 넘긴다. 그뿐이다
- e2e: 비교 테스트가 **공개 경로도 관리자 토큰으로** 부르게 고친다(2줄). 그러면 조회자가 같아져 *"의도적으로 다른 칸은 `pendingFinalization` 하나"* 라는 원래 불변식이 그대로 남는다
- 대가: 관리자 응답에 티켓이 요구하지 않은 칸이 하나 는다(추가라 하위 호환은 깨지지 않는다)

**B안 — 공개 목록에만 싣는다**

- DTO 를 쪼개야 한다. `myBetPlaced` 없는 기반 클래스를 새로 만들고 관리자 DTO 가 그것을 상속하게 바꾼다 — **클래스 셋의 상속 관계를 재배치**하는 변경이다
- e2e 비교 테스트는 `pendingFinalization` 에 더해 `myBetPlaced` 도 벗겨야 하고, "의도적으로 다른 칸" 목록이 둘로 는다
- 이득: 관리자 API 표면이 안 늘어난다

**A안으로 간다.** 티켓 범위(공개 목록) 밖의 응답이 한 칸 느는 것이 유일한 손해인데, B안은 그것을 막으려고 DTO 상속 구조를 건드린다 — *"망가지지 않은 것을 리팩터링하지 않는다"* 와 정면으로 부딪히고, 두 경로가 같은 페이지를 공유한다는 기존 불변식도 흐려진다.

### Q2. e2e 실행 환경 → **띄워서 실행을 시도한다** (2026-09-14)

`db-test`(5443)를 올리고 `prisma migrate deploy` 후 e2e 를 실제로 돌린다. 띄우지 못하면 스펙은 작성하되 **실행하지 못한 것**으로 결과 문서에 명시하고, 단위 테스트·`lint`·`typecheck` 결과만 증거로 남긴다.

---

## 8. 하지 않을 것

- **정렬을 서버에서 하지 않는다.** FE 가 받은 20건 안에서 정렬하기로 합의했다. 서버가 정렬하면 로그인 여부에 따라 페이지 경계가 갈려 쪽 넘김이 흔들린다
- **`@OptionalAuth` 의 뜻을 바꾸지 않는다.** 가드도, 데코레이터도 그대로다
- **응모(`raffle-events`) 라우트를 건드리지 않는다**
- **상세 응답에 개인 필드를 넣지 않는다.** [S15P21A503-570](https://ssafy.atlassian.net/browse/S15P21A503-570) 의 몫이다 — 그 티켓이 미정산 예상 수령액을 싣고 `@Public()` 을 걷어낸다
- **FE 를 한 줄도 고치지 않는다.** 만료 토큰 자동 재시도는 FE 몫이다
- **리프레시 토큰을 만들지 않는다**(-128 의 범위)

---

## 9. 작업 트리 정리 — ✅ 처리함

이 티켓의 조사 과정에서 `be/src/modules/auth/access-token.ts` 의 `ACCESS_TOKEN_TTL` 이 `'20s'` 로 낮춰져 있었다(§5 만료 동작 재현용). **2026-09-14 작업 시작 전에 `'7d'` 로 되돌렸다.**

검증 4번은 만료 대기 없이 **위조 토큰**(`Bearer this.is.not.a.jwt`)으로 확인한다 — 가드에서 같은 401 경로를 탄다. 만료 토큰을 굳이 실물로 재현할 이유가 없다.

`contracts/deployments/31337.json` 은 수정 상태로 남아 있다(로컬 체인 재배포 산물). 이 티켓과 무관하므로 **커밋 목록에 넣지 않는다.**
