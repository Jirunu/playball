# [S15P21A503-554] 이벤트 목록에 내 참여 여부 추가 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-554](https://ssafy.atlassian.net/browse/S15P21A503-554) `[BE] 이벤트 목록에 내 참여 여부 추가` |
| 브랜치 | `feature/S15P21A503-554-my-bet-placed` (develop 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-554-my-bet-placed.md`](../../plan/backend/S15P21A503-554-my-bet-placed.md) |
| 후속 | [S15P21A503-570](https://ssafy.atlassian.net/browse/S15P21A503-570) — 이 티켓 직후 착수가 전제다 (§6) |

**한 줄 결과** — 이벤트 목록 항목에 `myBetPlaced` 한 칸이 실리고, 그 칸을 만들기 위해 `betting-events` 컨트롤러가 **`@Public()` 에서 `@OptionalAuth()` 로** 바뀌었다. 그 대가로 **만료·위조 토큰이 200 에서 401 로** 바뀐다(목록·상세 모두).

---

## 0. 개념 정리 — 인증 모드 세 가지

이 문서에 계속 나오는 말부터 잡는다. 이 저장소의 모든 라우트는 전역 `JwtAuthGuard` 를 지나고, 데코레이터가 그 가드의 행동을 정한다.

| 데코레이터 | 토큰 없음 | 정상 토큰 | **만료·위조 토큰** |
|---|---|---|---|
| `@Public()` | 통과 | 통과 (**익명 취급**) | **통과** (익명 취급) |
| `@OptionalAuth()` | 통과 (익명) | 통과 (**사용자 주입**) | **401** |
| (없음 = 기본) | 401 | 통과 | 401 |

`@Public()` 은 **Authorization 헤더를 아예 읽지 않는다.** 그래서 로그인한 사용자가 불러도 서버는 누가 부르는지 모른다 — 이것이 이 티켓의 출발점이다.

**용어 두 개 더**

- **접수(`QUEUED`)** — 사용자가 걸었고 포인트도 예약됐지만 아직 체인에 안 올라간 상태
- **확정(`CONFIRMED`)** — 온체인 로그를 인덱서가 반영한 상태. 풀에 세는 것은 이쪽뿐이다

---

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 바뀐 파일

```
be/src/modules/betting-events/
├── betting-events.controller.ts          ← @Public() → @OptionalAuth(), 조회자 주입
├── admin-betting-events.controller.ts    ← 목록에 @CurrentUser 추가
├── betting-events.service.ts             ← fetchMyBets 신설, 조회자를 배선
├── betting-events.service.spec.ts        ← 호출부 34곳 + 새 케이스 6건
└── dto/
    └── betting-events-page.response.dto.ts   ← myBetPlaced 칸

be/test/
├── betting-events-list.e2e-spec.ts       ← 깨진 토큰 200→401, 개인 칸 5건
├── betting-event-detail.e2e-spec.ts      ← 깨진 토큰 200→401
└── auth-guard.e2e-spec.ts                ← 주석만 (테스트는 그대로 통과)
```

### 1-2. 요청 하나가 도는 길

```
GET /api/v1/betting-events
  │
  ├─ JwtAuthGuard          @OptionalAuth() → 토큰 있으면 검증, 없으면 익명 통과
  │                        (만료·위조면 여기서 401)
  ├─ @MaybeCurrentUser()   request.user 또는 null
  │
  └─ BettingEventsService.listEvents(user, query)
       └─ queryEventPage(query, user)
            ① bettingEvent.count
            ② bettingEvent.findMany        페이지 20건
            ③ fetchPools(eventIds)         bet.groupBy — 확정만
            ④ fetchMyBets(eventIds, user)  bet.findMany — 접수+확정  ← 신설
            ⑤ fetchOdds(rows)              체인 멀티콜 1회
       └─ toItem(row, …, myBets)
            myBetPlaced = myBets === null ? null : myBets.has(row.id)
```

**④ 는 로그인했을 때만 돈다.** 비로그인이면 `fetchMyBets` 가 쿼리를 던지지 않고 `null` 을 돌려주고, 그 `null` 이 그대로 `myBetPlaced: null` 이 된다.

### 1-3. 응답이 어떻게 갈리나

| 조회자 | HTTP | `myBetPlaced` |
|---|---|---|
| 비로그인 | 200 | `null` |
| 로그인 · 그 경기에 걸었음 | 200 | `true` |
| 로그인 · 안 걸었음 | 200 | `false` |
| 만료·위조 토큰 | **401** | — |

---

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `betting-events.controller.ts` — 인증 모드 교체

```ts
@Controller('betting-events')
@OptionalAuth()                    // @Public() 에서 교체. 예외 없음
  ├─ GET /       listEvents(@MaybeCurrentUser() user, @Query() query)
  └─ GET /:id    getEvent(@Param() params)     // 시그니처 그대로
```

**왜 메서드가 아니라 클래스인가.** 가드가 `IS_PUBLIC_KEY` 를 먼저 보고 `true` 면 헤더도 안 읽고 나간다. 그래서 **목록 메서드에만 `@OptionalAuth()` 를 달면 클래스의 `@Public()` 이 이겨 아무 에러 없이 조용히 무시된다.** `@Public()` 을 클래스에서 걷어내야만 동작한다.

**왜 상세에 `@Public()` 을 남기지 않았나.** 상세는 개인 필드가 없어 지금은 토큰을 볼 이유가 없다 — 즉 **비용만 지고 이익은 없다.** 그럼에도 남기지 않은 이유는 [-570](https://ssafy.atlassian.net/browse/S15P21A503-570)이 상세에 미정산 예상 수령액(개인 필드)을 넣으면서 어차피 그 줄을 지우기 때문이다. **그 티켓을 바로 이어서 한다는 전제**로 왕복을 없앴다. 컨트롤러 JSDoc 에 이 판단을 적어 뒀다.

Swagger 도 함께 고쳤다 — 클래스 설명이 *"비인증 또는 만료 토큰 사용자도 정상 조회가 가능하다"* 였고, 이 변경으로 **거짓이 되기 때문**이다. 목록·상세 양쪽에 `@ApiErrorEnvelope(401, ...)` 을 더했다.

### 2-2. `dto/betting-events-page.response.dto.ts` — 칸 하나

```ts
myBetPlaced!: boolean | null;
```

`BettingEventItemDto` 에 넣었다. 항목마다 값이 다르므로 페이지 수준이 아니라 **항목 수준**이다(응모의 `myEntries` 가 항목, `myMileageBalance` 가 페이지인 것과 같은 기준).

설명에 네 가지를 적었다 — ① `null`(비로그인)과 `false`(안 걸었음)의 차이 ② 접수는 `true`·거절은 `false` ③ 같은 응답의 `participantCount`·`pool` 과 기준이 다른 이유 ④ 서버가 이 값으로 정렬하지 않는다는 것.

### 2-3. `betting-events.service.ts` — 조회자 배선과 새 쿼리

```ts
const PLACED_BET_STATUSES = [QUEUED, CONFIRMED];
type MyBetSnapshot = ReadonlySet<bigint> | null;   // null = 비로그인
```

```ts
private async fetchMyBets(eventIds, user): Promise<MyBetSnapshot> {
  if (user === null) return null;          // 쿼리를 아예 던지지 않는다
  if (eventIds.length === 0) return new Set();

  const rows = await this.prisma.bet.findMany({
    where: {
      userId: BigInt(user.userId),
      eventId: { in: [...eventIds] },
      status: { in: PLACED_BET_STATUSES },
    },
    select: { eventId: true },
  });
  return new Set(rows.map((row) => row.eventId));
}
```

**같은 응답 안에서 상태 기준이 갈리는 것이 의도다.** 바로 위의 `POOLED_BET_STATUSES` 는 확정만 센다 — 풀이 묻는 것은 *"체인에 얼마가 있나"* 라 접수를 섞으면 온체인 풀과 어긋난다. 이 칸이 묻는 것은 *"내가 이 경기에 손을 댔나"* 이므로, **접수를 빼면 방금 건 사용자에게 `베팅 가능` 카드를 다시 보여주게 된다.** 코드 주석에 이 대비를 적어 뒀다.

**거절(`REJECTED`)을 뺀 이유**는 그 행을 접수 경로가 제자리에서 재활용하기 때문이다([-315](https://ssafy.atlassian.net/browse/S15P21A503-315)). 다시 걸 수 있는 상태인데 `베팅 완료` 로 칠하면 걸 수 있는 경기를 못 걸게 막는다.

**`walletAddress` 가 아니라 `userId` 로 좁혔다.** 둘 다 같은 답을 주지만(`users.walletAddress` 가 unique) `userId` 가 FK 이고 `walletAddress` 는 체인 대조용 비정규화 칸이다. `@@index([userId, createdAt])` 이 한 사람의 행만 먼저 좁혀 준다.

**쿼리 증가는 로그인 시 페이지당 1회, 비로그인 0회다.** 건수에 비례하지 않는다 — [-553](https://ssafy.atlassian.net/browse/S15P21A503-553)이 세운 기준과 같다.

### 2-4. 관리자 목록에도 같은 칸이 실린다

`AdminBettingEventItemDto` 가 `BettingEventItemDto` 를 **상속**하고 `toAdminItem` 이 `toItem` 을 그대로 펼치므로, 칸을 더하면 관리자 응답에도 따라붙는다. 두 선택지가 있었다.

| | 한 일 | 안 한 일 |
|---|---|---|
| **A안 (택함)** | `listEventsForAdmin(user, query)` 로 조회자를 받아 같은 기준으로 채운다 | — |
| B안 | — | `myBetPlaced` 없는 기반 클래스를 새로 만들어 상속 구조를 재배치 |

**A안을 택한 이유** — B안이 막으려는 것은 "관리자 응답에 칸 하나 증가"뿐인데, 그 대가로 **망가지지 않은 DTO 상속 구조를 건드린다.** 게다가 *"두 경로가 같은 페이지 조회를 공유한다"* 는 기존 불변식이 흐려진다. 관리자 Swagger 에 이 판단을 적어 뒀다.

그 불변식을 지키는 e2e([`betting-events-list.e2e-spec.ts`](../../../be/test/betting-events-list.e2e-spec.ts) *"그 칸을 빼면 두 경로의 본문이 같다"*)는 **공개 경로도 관리자 토큰으로 부르도록** 2줄 고쳤다. 조회자가 다르면 이 칸 때문에 어긋나는데, 그 테스트가 보려는 것은 *"같은 조회자에게 같은 본문이 나가는가"* 이기 때문이다.

### 2-5. 테스트

| 파일 | 한 일 |
|---|---|
| `betting-events.service.spec.ts` | `bet.findMany` 목 추가. 호출부 34곳에 조회자 인자. **새 케이스 6건** — 비로그인 `null`·쿼리 안 함 / `true`·`false` 갈림 / 상태 조건과 `userId` 좁힘 / 페이지당 1회 / 빈 페이지 / 관리자 목록 |
| `betting-events-list.e2e-spec.ts` | 깨진 토큰 **200 → 401**. **새 케이스 5건** — 비로그인 `null` / `true`·`false` / 접수 `true`(같은 응답의 `participantCount` 는 0) / 거절 `false` / 남의 베팅은 안 셈 |
| `betting-event-detail.e2e-spec.ts` | 깨진 토큰 **200 → 401**. 나머지 케이스 무수정 — **그것이 본문 불변의 증거다** |
| `auth-guard.e2e-spec.ts` | 주석만. *"토큰 없이 열린다"* 는 약속은 그대로라 테스트는 통과한다 |

---

## 3. 검증 결과

전부 `fnm env` 로 Node 22.23.2 를 잡고 실행했다.

| 명령 | 결과 |
|---|---|
| `pnpm typecheck` | ✅ be · fe · contracts · shared 전부 통과 |
| `pnpm lint` | ✅ be · shared 통과 |
| `pnpm test` | ✅ shared 58건 · **be 단위 1241건**(62 suite) · **be e2e 805건 통과**(43 suite, 3 suite 29건 skip, 6 todo) |

e2e 는 실 DB(`infra-db-test-1`, 5443)로 돌렸다. `prisma migrate deploy` 는 *"No pending migrations"* — 스키마 변경이 없는 티켓이다.

### 3-1. 실서버 수동 검증

자동 테스트는 전부 스스로 심은 데이터로 돈다. **이미 쌓여 있던 개발 DB(`app`, 5442)의 실제 행과 대조**하려고 `pnpm dev` 로 띄워 직접 불렀다.

개발 DB 의 베팅 6건은 전부 `user01` 의 것이고, 그중 **이벤트 1 이 `REJECTED`** 다 — 이 티켓에서 가장 조용히 틀리기 쉬운 자리가 마침 실데이터에 있었다.

| # | 요청 | 결과 |
|---|---|---|
| 1 | 비로그인 목록 | 200 · 전 항목 `myBetPlaced: null` |
| 2 | `user01` 목록 (13건) | **DB 상태와 13건 전부 일치** — 이벤트 1(`REJECTED`) `false`, 2·3·4·8·18(`CONFIRMED`) `true`, 나머지 `false` |
| 3 | 목록 + 위조 토큰 | **401** `UNAUTHORIZED` |
| 4 | 상세 + 위조 토큰 | **401** `UNAUTHORIZED` |
| 5 | 상세 + 토큰 없음 | 200 · 응답에 `myBetPlaced` 칸 **없음**(본문 불변) |
| 6 | 관리자 목록 | `myBetPlaced` · `pendingFinalization` 둘 다 실림 |
| 7 | 잠긴 라우트 회귀 | `relay` · `pregame-brief` · `auth/session` 전부 401 유지 |

⚠️ **접수(`QUEUED`) 상태만 실서버로 못 봤다.** 개발 DB 에 그 상태의 행이 없고, 확인하려면 행을 심어야 해서 건드리지 않았다. e2e 의 *"접수(QUEUED) 상태도 true 다"* 가 덮는다.

**완료 기준 대조**

| 완료 기준 | 확인 |
|---|---|
| 항목마다 `myBetPlaced: boolean \| null` (비로그인 `null`) | ✅ e2e 5건 |
| 목록·상세 모두 비로그인 200, 만료·위조 401 | ✅ 두 e2e 파일 |
| 컨트롤러에 `@Public()` 이 남아 있지 않다 | ✅ import 까지 제거 |
| 상세 **응답 본문** 불변 | ✅ 상세 e2e 가 토큰 케이스 1건만 바뀌고 나머지 전부 통과 |
| Swagger 에 비로그인·만료 토큰 동작 기재 | ✅ 목록·상세·관리자 목록 |

---

## 4. 못 한 검증

- **만료 토큰을 실물로 재현하지 않았다.** 위조 토큰(`Bearer this.is.not.a.jwt`)으로 확인했다 — 가드에서 같은 401 경로를 타므로 동작은 같지만, `TOKEN_EXPIRED` 코드가 실제로 나가는 화면까지는 이 티켓에서 보지 않았다. 티켓 본문의 2026-09-14 로컬 재현(응모 목록)이 그 경로를 이미 확인했다.
- **접수(`QUEUED`) 상태를 실서버로 못 봤다** (§3-1). e2e 가 덮는다.
- **FE 를 띄워 화면으로 확인하지 않았다.** `베팅 완료` 칩과 정렬은 FE([-528](https://ssafy.atlassian.net/browse/S15P21A503-528), 완료) 몫이고, 그쪽 파서가 이미 *"있으면 받는다"* 로 돼 있다.

---

## 5. 남은 위험

### 🔴 -570 이 밀리면 판단이 깨진다

상세를 지금 `@OptionalAuth()` 로 바꾼 유일한 근거가 **"-570 을 바로 이어서 한다"** 이다. 밀리면 그 기간 내내 **베팅 창(`PlaceBetPage`)이 만료 토큰에서 401** 을 낸다 — 상세는 그 화면이 부르는 경로다.

막다른 길은 아니다. 401 을 받는 순간 FE 의 `dropSession()` 이 토큰을 지우므로 **"다시 시도" 한 번이면 200** 이다. 리프레시 토큰이 없고(`-128`) TTL 이 `7d` 라 사용자당 7일에 한 번 마주친다.

**밀릴 것 같으면 상세 메서드에 `@Public()` 을 되살리는 쪽이 낫다** — 한 줄이라 되돌리기 쉽다.

### ⚠️ 관리자 응답 표면이 한 칸 늘었다

A안의 대가다. 추가라 하위 호환은 깨지지 않지만, 관리자 화면이 쓰지 않는 칸이 하나 늘었다.

### ⚠️ 접수 건이 거절되면 칩이 되돌아간다

`QUEUED` 를 `true` 로 보므로, 체인에서 거절되면 카드가 `베팅 완료` → `베팅 가능` 으로 돌아간다. 사용자 입장에서 맞는 표시이지만(다시 걸 수 있게 된 것이므로), **FE 가 그 전이를 어떻게 보여주는지는 확인하지 않았다.**

---

## 6. 참고 — 이 작업 중 발견한 것 (고치지 않음)

[`fe/src/features/betting-events/api/publicBettingEventsApi.ts:49`](../../../fe/src/features/betting-events/api/publicBettingEventsApi.ts#L49) 의 주석이 낡았다.

> `poolShareBp` 는 상세에만 온다. 목록에 생기는 날 자동으로 켜지도록 **있으면 받는다** — BE 에 추가를 요청해 둔 상태라…

[-553](https://ssafy.atlassian.net/browse/S15P21A503-553)이 머지되면서 목록에도 온다. **FE 영역이고 이 티켓 범위가 아니라 보고만 한다.**
