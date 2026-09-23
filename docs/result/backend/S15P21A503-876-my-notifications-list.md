# [S15P21A503-876] 내 알림 목록 조회 API 구현 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-876](https://ssafy.atlassian.net/browse/S15P21A503-876) — [BE] 내 알림 목록 조회 API 구현 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 흡수한 티켓 | [S15P21A503-903](https://ssafy.atlassian.net/browse/S15P21A503-903) — 대상 이름·날짜 추가 (중복 종료) |
| 발행한 티켓 | [S15P21A503-904](https://ssafy.atlassian.net/browse/S15P21A503-904) — [FE] 알림 목록 커서 페이지네이션 전환 (임지영) |
| 브랜치 | `feature/S15P21A503-876-my-notifications-list` |
| 계획서 | [`docs/plan/backend/S15P21A503-876-my-notifications-list.md`](../../plan/backend/S15P21A503-876-my-notifications-list.md) |
| 결과 | **`GET /api/v1/users/{userId}/notifications` 가 생겼다.** 알림 표를 만든 지 다섯 티켓 만에 처음으로 **꺼내는 경로**가 붙었다. 🔴 **페이지가 아니라 커서다** — 티켓 원문에서 뒤집힌 지점이고 FE 전환 티켓을 함께 발행했다 |

## §0 개념 정리 — 이 문서에 계속 나오는 말

### 0-1. 알림 한 줄에는 문장이 없다

DB 의 알림 행이 가진 것은 이게 전부다.

```
id   type              targetId   readAt   createdAt
42   EVENT_CANCELLED   7          NULL     2026-09-22T05:00:00Z
```

*"참여한 경기가 취소되었습니다"* 같은 문장은 **어디에도 저장돼 있지 않다.**
[-870](https://ssafy.atlassian.net/browse/S15P21A503-870)이 표를 만들며 정한 것이다 — 문장을
저장하면 표현을 고칠 때 이미 쌓인 알림이 옛 문구로 남는다. **문구·아이콘·목적지는 화면이
만든다** (`fe/src/features/notifications/model/copy.ts`).

### 0-2. 🔴 `targetId` 가 어느 표의 id 인지는 `type` 이 정한다

이 티켓에서 처음 보는 사람이 가장 헷갈릴 지점이다.

| `type` | `targetId` 가 가리키는 표 |
|---|---|
| `BET_REJECTED` | `bets.id` |
| `CHARGE_FAILED` · `WITHDRAWAL_FAILED` | `point_transactions.id` |
| `EVENT_CANCELLED` | `betting_events.id` |
| `NFT_GENERATION_FAILED` | `nft_mints.id` |

표가 갈려 **외래키를 걸 수 없다.** 결과가 둘이다.

- DB 는 `type` 과 `targetId` 의 짝이 맞는지 **지켜 주지 못한다**
- 가리키는 행이 지워져도 **알림은 남는다** (고아 참조)

**읽는 쪽이 종류로 분기해 조인할 표를 고른다** — 그게 이 티켓이다.

### 0-3. 커서 페이지네이션

"몇 번째 쪽" 이 아니라 "이 id 보다 앞/뒤" 로 묶음을 끊는 방식이다. 이 저장소에서는 댓글
([-723](https://ssafy.atlassian.net/browse/S15P21A503-723))이 처음 썼고 알림이 두 번째다.

```
page 방식:  1묶음 [N10 N9 N8]          ← 이때 N11 이 적재된다
            2묶음 skip 3 → [N8 N7 N6]  ← N8 을 두 번 본다 ❌

커서 방식:  1묶음 [N10 N9 N8]
            2묶음 before=N8 → [N7 N6 N5]  ← 새 알림과 무관하다 ✅
```

## §1 구조 — 무엇이 어디에 생겼나

### 1-1. 파일

```
be/src/modules/notifications/                (신규 폴더)
├─ notifications.module.ts                   Prisma 만 import. 체인 의존 없음
├─ notifications.controller.ts               GET /users/:userId/notifications
├─ notifications.service.ts      ◀ 이 티켓의 핵심 — 커서 3모드 + 대상 조인
├─ notifications.service.spec.ts             단위 23건 (Prisma 목)
└─ dto/
   ├─ list-my-notifications.query.dto.ts     size · after · before
   └─ my-notifications.response.dto.ts       항목 · 목록 DTO

be/src/app.module.ts                         (수정) import 1줄 + 등록 1줄
be/src/modules/README.md                     (수정) 13번 모듈 절
be/test/my-notifications.e2e-spec.ts         (신규) 실 DB e2e 30건
```

**스키마를 건드리지 않았다.** 표도 인덱스도 -870 이 이미 깔아 뒀다 —
`@@index([userId, id(sort: Desc)])` 가 *"-876 의 최신순과 안 읽음 개수"* 를 위해 미리 있던
것이고, 이번 쿼리가 정확히 그 모양이다. 마이그레이션이 없다.

### 1-2. 🔴 `src/notifications/` 와 `src/modules/notifications/` 는 다른 것이다

이름이 같아 헷갈리므로 먼저 잡는다.

| 경로 | 하는 일 | 생긴 티켓 |
|---|---|---|
| `src/notifications/notification-log.ts` | **적재**. `appendNotification()` 하나뿐인 leaf | -870 |
| `src/modules/notifications/` | **조회**. HTTP 경로를 가진 도메인 모듈 | **-876 (이번)** |

적재 함수가 `modules/` 밖에 있는 이유는 **부르는 곳이 세 층에 흩어져 있어서**다 —
`indexer/`·`relayer/`·`modules/point-transactions/`·`modules/nft/`. `modules/` 안에 두면
`no-cross-module-import` 가 그 호출들을 전부 막는다.

**이번 모듈은 그 함수를 import 하지 않는다.** 읽기만 하므로 필요가 없다. `.dependency-cruiser.cjs`
의 `notifications-must-stay-leaf` 는 `from: ^src/notifications/` 만 보므로 **새 모듈은 그
규칙의 대상이 아니다.**

### 1-3. 의존 방향

```
NotificationsController
        ↓
NotificationsService ──▶ PrismaService ──▶ notifications · bets · betting_events
        │
        └─ @app/shared (NOTIFICATION_TYPES — BE·FE 공용 정본)
```

`bets`·`betting-events` 의 **데이터**를 읽지만 그 **모듈**을 import 하지 않는다. Prisma 를
직접 읽는다 — 모듈 간 참조는 서비스 주입이 아니라 ID 로 한다(`no-cross-module-import`).
`claims` 가 베팅을 읽는 것과 같은 모양이다.

### 1-4. 한 경로, 세 모드

```
GET /api/v1/users/{userId}/notifications
```

| 요청 | 뜻 | 응답에 실리는 것 |
|---|---|---|
| `?size=20` | 최초 진입 · 재개 | `items` `totalCount` `unreadCount` `hasMore` |
| `?after=<id>` | **폴링** — 그보다 새 알림 | `items` `totalCount` `unreadCount` |
| `?before=<id>&size=20` | 더 보기 — 그보다 오래된 알림 | `items` `totalCount` `unreadCount` `hasMore` |

```jsonc
{ "success": true,
  "data": {
    "items": [
      { "id": "42", "type": "EVENT_CANCELLED", "targetId": "7",
        "targetTitle": "KIA vs 두산", "targetDate": "2026-09-23T09:30:00.000Z",
        "readAt": null, "createdAt": "2026-09-22T05:00:00.000Z" }
    ],
    "totalCount": 42,
    "unreadCount": 4,
    "hasMore": true
  } }
```

## §2 🔴 가장 큰 결정 — 페이지를 버리고 커서로 갔다

**티켓 원문의 완료 기준은 *"기존 목록 API의 페이지 규약을 따르며"* 였다.** 그것을 뒤집었으므로
근거와 대가를 함께 남긴다.

### 2-1. 왜 뒤집었나

알림은 **새 항목이 계속 앞에 꽂히는 목록**이다. offset 페이지네이션은 그런 목록에서 어긋난다
(§0-3). 댓글이 이미 같은 이유로 커서를 쓰고 있었고, `api_convention` §7 이 그 예외를 적어 두고
있다. 같은 문제에 두 가지 답을 갖는 것보다 맞는 쪽으로 통일하는 편이 낫다고 판단했다
(**사용자 결정**).

`id` 가 커서 키로 맞는 이유는 `BIGSERIAL` 이라 단조 증가하고 **`createdAt` 과 달리 동시
삽입에도 동률이 없어서**다. 실제로 이 저장소의 적재 지점은 한 트랜잭션에서 여러 줄을 남길 수
있다 — `-874`(이벤트 취소)가 확정 베팅자 전원에게 한 번에 적재한다. 그 줄들은 `createdAt` 이
같다.

### 2-2. 🔴 대가 — 머지된 FE 가 깨진다

[-879](https://ssafy.atlassian.net/browse/S15P21A503-879)가 **서버보다 먼저** 어댑터를 만들며
경로와 응답 모양을 `api_convention` 근거로 추정해 두었고, 그것이 `page`/`size` 였다.

```ts
// fe/src/features/notifications/api/notificationsApi.ts — 지금 머지돼 있는 코드
const params = new URLSearchParams({ page: String(query.page), size: String(query.size) })
…
if (typeof value.page !== 'number' || typeof value.totalPages !== 'number' || …) {
  throw new TypeError('알림 목록 응답 형식이 올바르지 않습니다.')
}
```

**필수 파싱이라 없으면 목록이 통째로 죽는다.** 게다가 서버의 전역 `ValidationPipe` 가
`forbidNonWhitelisted: true` 라 FE 가 보내는 `?page=1` 자체가 **400** 이다.

그래서 이렇게 처리했다.

| 한 일 | 내용 |
|---|---|
| Jira 티켓 수정 | -876 의 설명·완료 기준을 커서 기준으로 고치고 **코멘트로 근거를 남겼다** |
| FE 티켓 발행 | [**-904**](https://ssafy.atlassian.net/browse/S15P21A503-904) [FE] 알림 목록 커서 페이지네이션 전환 — 임지영 / High / SP 2 / 에픽 869 / `relates to` -876 |
| 순서 명시 | **-876 이 먼저 머지돼야 한다.** 반대로 가면 -904 가 현재 page 기반 서버와 어긋난다 |

> 🔴 **두 MR 사이의 창에는 배포본의 알림함이 동작하지 않는다.** 배포 빌드가
> `VITE_NOTIFICATIONS_ADAPTER=http` 로 돌기 때문이다. §5 에 위험으로 다시 적는다.

**`page`/`size` 호환 모드를 두지 않았다.** 두면 둘 중 하나는 아무도 안 쓰는 코드가 되고,
지우는 시점을 아무도 기억하지 않는다.

## §3 코드 — 파일별로

### 3-1. `dto/list-my-notifications.query.dto.ts` — 모드는 유무로 갈린다

`ListCommentsQueryDto` 를 그대로 본떴다. **새 모양을 만들지 않았다.**

```ts
size?: number    // 기본 20 · 상한 100
after?: string   // /^[1-9]\d*$/ — 폴링
before?: string  // /^[1-9]\d*$/ — 더 보기
```

불린 파라미터(`refresh=1` 같은 것)를 두지 않는 것도 댓글과 같다 — 쿼리스트링에 boolean 이
없어서 `true`/`1`/`yes` 중 무엇을 참으로 볼지 변환 규칙을 얹어야 하고, 애초에
**`after` 의 존재 자체가 "폴링이다" 를 뜻한다.**

### 3-2. `notifications.service.ts` — 이 티켓의 전부

#### ① 세 모드

```ts
if (after !== undefined && before !== undefined) throw 400
if (after !== undefined) return this.listNewer(...)   // 폴링
return this.listPage(...)                              // 최초 · 더 보기
```

**`after` 와 `before` 를 함께 주면 400 이다.** 댓글에 있는 규칙을 그대로 가져왔다 — 둘 다
받으면 *"새 것"* 과 *"옛 것"* 을 한 번에 묻는 것이라 정렬과 `hasMore` 의 의미가 모호해진다.
조용히 한쪽을 무시하면 화면이 못 알아챈다.

#### ② 🔴 `hasMore` 를 `items.length < size` 로 추론하지 않는다

```ts
take: size + 1,                      // 한 건 더 조회한다
const hasMore = rows.length > size;  // 넘치는지로 판정
items: rows.slice(0, size)           // 넘친 한 건은 버린다
```

추론하면 **경계에서 한 번 어긋난다** — 남은 것이 정확히 `size` 개면 "더 보기" 버튼이 남고,
눌렀을 때 0건이 온다. 단위 스펙에 그 경계를 따로 박아 뒀다(§4 의 *"정확히 size 개면 false"*).

#### ③ 🔴 두 집계는 커서 조건을 뺀다

```ts
this.prisma.notification.count({ where: { userId } }),                 // totalCount
this.prisma.notification.count({ where: { userId, readAt: null } }),   // unreadCount
```

**헤더 배지가 첫 20건만 받아도 맞아야 하기 때문**이다. 커서가 새어 들어가면 배지가 묶음
기준이 되어 **조용히** 틀린다 — 오류가 나지 않아 아무도 모른다. 단위 스펙이 `count` 에 넘어간
`where` 를 직접 대조한다.

**폴링 응답에도 두 값을 싣는다.** 폴링은 새 알림이 왔는지 보는 자리이고 그때 배지가 따라
올라야 한다 — 숫자 하나 때문에 목록을 한 번 더 부르게 만들지 않는다.

> 목록 쿼리에 `COUNT(*) OVER()` 로 합치지 않았다. 그러면 목록이 LIMIT 로 일찍 끝내지 못하고
> 그 사용자의 알림을 전부 훑는다 — 비용이 옮겨갈 뿐이다.

#### ④ 🔴 N+1 을 만들지 않는다 — 종류별로 묶어 최대 2회

항목마다 대상을 조회하면 20건에 쿼리가 20번 나간다. 종류별로 `targetId` 를 **모아서**
`id IN (...)` 한 번씩 던진다.

```
목록 1 + 집계 2 + 대상 최대 2 = 최대 5회   ← 항목 수와 무관하다
```

빈 배열이면 쿼리를 **아예 보내지 않는다** — `id IN ()` 은 항상 0건이라 갈 이유가 없다.
그래서 충전 실패만 20건 쌓인 사용자는 대상 쿼리가 0회다.

#### ⑤ 🔴 맥락 맵의 키가 `type:targetId` 인 이유

`targetId` 만으로 키를 잡으면 **종류가 다른데 숫자가 겹칠 때 서로의 제목을 가져간다.**

```
bets.id = 7            ← BET_REJECTED 가 가리킴
betting_events.id = 7  ← EVENT_CANCELLED 가 가리킴   둘 다 존재하는 것이 정상이다
```

이건 만들기는 쉽고 **눈으로 찾기는 어려운** 버그다 — 화면에 제목이 뜨긴 뜨는데 틀린 제목이
뜬다. 단위 스펙에 이 상황을 따로 세워 뒀다.

### 3-3. `targetTitle` · `targetDate` — 종류가 조인할 표를 고른다

| `type` | `targetTitle` | `targetDate` |
|---|---|---|
| `BET_REJECTED` | 그 베팅이 속한 이벤트의 제목 | 같은 이벤트의 `startsAt` |
| `EVENT_CANCELLED` | 그 이벤트의 제목 | `startsAt` |
| `CHARGE_FAILED` · `WITHDRAWAL_FAILED` · `NFT_GENERATION_FAILED` | **`null`** | **`null`** |

#### 🔴 아래 셋이 `null` 인 것은 조회 실패가 아니라 이름이 없기 때문이다

충전·인출 원장 줄과 NFT 발행 줄에는 **제목에 해당하는 칸이 아예 없다.** 붙일 수 있는 것은
*"10,000P 충전"* 처럼 서버가 지어내는 문장뿐인데, 그건 -870 이 *"문구는 화면이 만든다"* 로
그어 둔 선을 서버가 넘는 것이다. 원화 표기·단위·말투가 서버에 박히고 FE `copy.ts` 와
**두 곳이 문구를 말하게 된다** (**사용자 결정**).

그래서 **그 세 종류는 조회조차 하지 않는다.** 읽어 봐야 넣을 값이 없다.

#### `startsAt` 을 `betting_events` 에서 읽는다

`kbo_games` 에도 같은 이름의 칸이 있지만 그 관계는 **선택**이다(`bettingEventId` 가 nullable).
`BettingEvent.startsAt` 은 이벤트 생성 시점에 확정되는 필수 칸이라 조인을 하나 줄이면서 값이
더 확실한 쪽을 쓴다.

#### 대상이 지워졌어도 줄은 나온다

고아 참조(§0-2)면 **두 칸만 `null`** 이 되고 알림 줄 자체는 목록에 남는다. 빼면 사용자가 받은
알림이 소리 없이 사라진다. **"대상이 없는 종류" 와 "대상이 지워짐" 을 구분하지 않는다** —
화면이 할 일이 같다(제목 자리를 비운다).

> 🔴 `BET_REJECTED` 의 베팅 → 이벤트는 **필수 관계**라(`eventId` non-null) 베팅이 살아 있으면
> 이벤트도 반드시 있다. 이 조인만은 고아가 될 수 없다.

### 3-4. `notifications.controller.ts` — 가드가 없는 것이 정상이다

소유권 검사는 **전역 `SelfOnlyGuard`** 가 한다(-480). 경로에 `:userId` 가 있으면 자동으로
걸린다. 형식 오류 400 · 남의 ID 403 · **없는 ID 도 같은 403**(계정 존재 여부를 흘리지 않는다)
전부 그 가드가 만든다.

🔴 **경로의 `userId` 는 인가에만 쓰고, 조회는 `@CurrentUser()` 의 세션 값으로 한다.**
기존 본인 조회 API 전부가 같은 모양이다.

### 3-5. 응답 DTO — 댓글과 갈리는 한 곳

`CommentsPageDto` 를 본떴지만 **`deletedIds` 를 두지 않았다.** 댓글은 지워지므로 폴링이
*"이미 받아 둔 것 중 사라진 것"* 을 알려 줘야 한다. **알림에는 삭제 경로가 없다** — 상태가
바뀌는 것은 `readAt` 하나뿐이고 그것은 화면이 직접 일으킨다. 없는 개념을 흉내 내지 않았다.

## §4 검증 결과 — 실제로 돌린 것

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter be test -- notifications.service` | ✅ **23건 통과** (신규) |
| 2 | `pnpm --filter be test:e2e -- my-notifications` | ✅ **30건 통과** (신규, 실 DB `db-test` 5443) |
| 3 | `pnpm --filter be test` (전체 단위) | ✅ **2129건 / 91 스위트 통과** — 기존 회귀 없음 |
| 4 | `pnpm --filter be test -- readme-routes` | ✅ 2건 — README 에 적은 경로가 실재한다 |
| 5 | `pnpm depcruise` | ✅ 위반 0 (459 modules, 1979 deps) — `notifications-must-stay-leaf` 포함 |
| 6 | `pnpm lint` | ✅ 통과 (MR 직전 1회) |
| 7 | `pnpm typecheck` | ✅ 통과 (MR 직전 1회) |

### 4-1. e2e 가 실제로 확인한 것 (30건)

| 갈래 | 확인 |
|---|---|
| 인증·인가 | 토큰 없음 401 · 남의 `userId` 403 · **없는 `userId` 도 같은 403** |
| 소유 (완료 기준) | **남의 알림이 같은 대상을 가리켜도 섞이지 않는다** — `where` 가 빠지면 7건이 되도록 시드를 짰다 |
| 정렬 | id 내림차순 |
| 안 읽음 | 6건 중 1건이 읽음 → `unreadCount` 5 |
| 대상 (완료 기준) | `EVENT_CANCELLED`·`BET_REJECTED` 에 실제 제목·시각 / 나머지 3종 `null` |
| 고아 참조 (완료 기준) | 없는 `targetId` → **줄은 나오고 두 칸만 `null`** (500 이 아니다) |
| 커서 (완료 기준) | `before` 로 이어 받을 때 **겹침도 빠짐도 없음** · 마지막 묶음 `hasMore: false` |
| **🔴 커서가 문제를 실제로 푸는지** | **첫 묶음을 받은 뒤 알림을 적재하고** 다음 묶음을 받는다 → 이미 본 줄이 다시 오지 않는다 |
| 폴링 | `after` 가 그보다 새 것만 · 새 것 없으면 빈 배열이지만 개수는 최신 · `hasMore` 없음 |
| 집계 | `size=1` 로 받아도 두 개수는 전체 기준 |
| 400 | `size=0/101/abc` · `after=0/01/abc` · `before=-1` · `after`+`before` 동시 |
| **🔴 `page` 는 400** | 전환 전 FE 가 보내면 조용히 통하지 않고 드러난다 |
| 0건 | `items: []` · 두 개수 0 · `hasMore: false` |

### 4-2. 완료 기준 대조

| 기준 | 어디서 증명되나 |
|---|---|
| 본인 알림만 나온다 | e2e *"남의 알림은 같은 대상을 가리켜도 섞이지 않는다"* |
| 커서 규약으로 중복·누락 없이 이어진다 | e2e *"before 로 이어 받으면 겹침도 빠짐도 없다"* · *"첫 묶음 뒤에 새 알림이 적재돼도…"* |
| `targetTitle`·`targetDate` 가 올바른 값 또는 `null` | e2e 대상 5종 + 고아 참조 · 단위 스펙 종류별 매핑 |

## §5 아직 안 끝난 것 · 남은 위험

1. **🔴 -904 가 머지되기 전까지 배포본 알림함이 동작하지 않는다.** 배포 빌드가 `http`
   어댑터로 돌고, FE 가 보내는 `?page=1` 이 400 이 된다. **이 티켓을 먼저 머지하는 것이
   맞다** — 반대로 하면 -904 가 현재 page 기반 서버와 어긋난다. 창을 줄이려면 두 MR 을
   가까이 붙여 머지한다.
2. **읽음 처리 API 가 아직 없다** — [-877](https://ssafy.atlassian.net/browse/S15P21A503-877).
   `readAt` 을 채우는 경로가 없으므로 지금은 **`unreadCount` 가 줄어들 방법이 없다.**
   (e2e 는 읽은 줄을 Prisma 로 직접 심어 검증했다.)
3. **중복 알림을 막는 장치가 DB 에 없다** — [-902](https://ssafy.atlassian.net/browse/S15P21A503-902).
   같은 대상에 알림이 두 줄 쌓이면 이 API 는 **두 줄 다 보여준다.** 조회의 문제가 아니라
   적재의 문제라 이 티켓에서 다루지 않았다.
4. **`readAt` 이 인덱스에 없다.** 안 읽음 집계는 그 사용자의 알림을 훑고 거른다. 사람당 행
   수가 작아 지금은 문제가 아니다(스키마 주석이 같은 말을 한다). 문제가 되면 부분 인덱스를
   거는 별도 티켓이다.
5. **폴링 응답의 상한이 20건 고정이다.** 오래 열어 둔 탭이 한 번에 수백 건을 받아 토스트가
   그만큼 터지는 것을 막으려는 것인데, **넘친 것은 폴링으로는 영영 안 온다** — 화면을 새로
   열 때 최초 모드가 가져간다. -881(토스트)이 폴링 주기를 정할 때 이 상한과 맞춰야 한다.
6. **`totalCount` 의 소비처가 아직 없다.** 헤더 알림함은 20건만 그리고 페이지 넘김이 없다
   (-880 §4-5). 전체 알림 화면이 생기면 쓰인다.

## §6 실행하지 못한 검증

| 못 한 것 | 왜 | 언제 가능한가 |
|---|---|---|
| **FE 에서 실제로 화면에 그려지는지** | FE 가 아직 page 기반이다 | -904 머지 후 |
| 실제 적재로 쌓인 알림 조회 | e2e 는 Prisma 로 시드했다. 적재 경로(체인 이벤트·워커)를 태우지 않았다 | 적재 스펙들이 이미 덮는다 (-871·-872·-874·-892·-893) |
| 읽음 → `unreadCount` 감소의 왕복 | 읽음 API 가 없다 (§5-2) | -877 |
| 알림이 수천 건 쌓였을 때의 집계 성능 | 만들 데이터가 없다. 인덱스 부재(§5-4)가 드러나는 지점 | 별도 부하 티켓 |
