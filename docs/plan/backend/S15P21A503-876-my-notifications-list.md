# [S15P21A503-876] 내 알림 목록 조회 API 구현 — 계획

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-876](https://ssafy.atlassian.net/browse/S15P21A503-876) — [BE] 내 알림 목록 조회 API 구현 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 흡수한 티켓 | [S15P21A503-903](https://ssafy.atlassian.net/browse/S15P21A503-903) — 대상 이름·날짜 추가. **중복으로 종료되며 요구사항이 이 티켓에 합쳐졌다** (2026-09-22 코멘트) |
| 선행(완료) | [-870](https://ssafy.atlassian.net/browse/S15P21A503-870) 표·적재 함수 · [-871](https://ssafy.atlassian.net/browse/S15P21A503-871)·[-872](https://ssafy.atlassian.net/browse/S15P21A503-872)·[-874](https://ssafy.atlassian.net/browse/S15P21A503-874)·[-892](https://ssafy.atlassian.net/browse/S15P21A503-892)·[-893](https://ssafy.atlassian.net/browse/S15P21A503-893) 적재 지점 5종 |
| 뒤따르는 FE | [S15P21A503-904](https://ssafy.atlassian.net/browse/S15P21A503-904) — 알림 목록 커서 페이지네이션 전환 (임지영). **이 티켓이 먼저 머지돼야 한다** |
| 브랜치 | `feature/S15P21A503-876-my-notifications-list` |
| 담당 | Jira 담당자는 이정태. 이번 작업은 사용자 요청으로 이 세션에서 진행한다 |

**완료 기준 (2026-09-22 갱신본)**

> 본인 알림만 나오고 커서 규약으로 중복·누락 없이 목록이 이어지며, 목록 응답에 `targetTitle`과
> `targetDate`가 올바른 값 또는 `null`로 실린다.

⟲ **원문은 *"기존 목록 API의 페이지 규약을 따르며"* 였다.** §7 의 결정으로 커서로 바뀌었고,
티켓 설명·완료 기준도 함께 고쳤다(코멘트 기록).

---

## 1. 왜 이 작업이 필요한가

`notifications` 표에는 **이미 줄이 쌓이고 있다.** 적재 지점 다섯(베팅 거절 · 충전 실패 ·
인출 실패 · 이벤트 취소 · NFT 생성 실패)이 전부 머지됐다. 그런데 **그것을 꺼내는 경로가
없다.** 사용자에게 알리려고 만든 표가 사용자에게 닿지 않는 상태다.

프론트는 반대쪽에서 이미 끝까지 와 있다.

- [-879](https://ssafy.atlassian.net/browse/S15P21A503-879)가 어댑터를 만들면서 **경로와
  응답 모양을 먼저 정했다** — 서버가 없어서 `docs/api_convention.md` 를 근거로 추정한 것이다
- [-880](https://ssafy.atlassian.net/browse/S15P21A503-880)이 헤더 알림함을 붙였고 **지금은
  목업으로 돈다**. 배포 빌드는 `VITE_NOTIFICATIONS_ADAPTER=http` 라서 **이 API 가 없으면
  배포본의 알림함은 실패 카드만 그린다**
- [-881](https://ssafy.atlassian.net/browse/S15P21A503-881)(토스트)이 진행 중이다

즉 **이 티켓 하나가 에픽의 마지막 연결 고리**다. -879 결과 문서 §5 가 *"실행하지 못한 검증:
http 모드에서 200 응답 받기 — `-876`·`-877` 머지 후"* 로 그것을 명시해 두었다.

### 1-1. `targetTitle` · `targetDate` 가 왜 여기 붙었나 (흡수된 -903)

알림 행에는 **문장이 없다.** -870 이 정한 것이고(문장을 저장하면 표현을 고칠 때 옛 문구가
남는다), 그래서 문구는 화면이 `type` 으로 만든다. 문제는 그 문구가 **종류별 고정 문장**이라는
것이다.

```
경기가 취소되었습니다        ← 어느 경기?
경기가 취소되었습니다
경기가 취소되었습니다
```

FE 가 `targetId` 로 건건이 조회하면 **알림 20건에 요청이 20번** 나간다. 그래서 서버가 목록을
만들 때 한 번에 붙여 준다. -903 의 원문이 그 근거다.

> 🔴 **두 칸에 한해서는** FE 파서가 모르는 칸을 무시하므로 BE 를 먼저 배포해도 화면이 깨지지
> 않는다 (-903 원문). **페이지네이션은 다르다** — §7 결정 2 를 보라.

## 2. 현재 상태

### 2-1. 있는 것

| 것 | 위치 |
|---|---|
| `notifications` 표 (`userId`·`type`·`targetId`·`readAt`·`createdAt`) | `be/prisma/schema.prisma:1357` |
| `@@index([userId, id(sort: Desc)])` — **이 API 를 위해 미리 깔아 둔 인덱스** | 같은 곳 |
| `NOTIFICATION_TYPES` 5종 정본 | [`packages/shared/src/notifications.ts`](../../../packages/shared/src/notifications.ts) |
| 적재 함수 (leaf) | [`be/src/notifications/notification-log.ts`](../../../be/src/notifications/notification-log.ts) |
| 전역 `SelfOnlyGuard` — 경로 `:userId` 소유권 검사 | [`be/src/common/auth/self-only.guard.ts`](../../../be/src/common/auth/self-only.guard.ts) |
| 본이 될 **커서** 목록 API (쿼리·응답 모양) | `be/src/modules/comments/dto/list-comments.query.dto.ts` · `comments-page.response.dto.ts` |
| 본이 될 본인 조회 컨트롤러 (경로·Swagger 모양) | `be/src/modules/point-transactions/my-point-transactions.controller.ts` |
| FE 어댑터·파서 (**이 응답을 받을 쪽**) | `fe/src/features/notifications/api/notificationsApi.ts` |

### 2-2. 없는 것

- `be/src/modules/notifications/` 자체가 없다. **모듈을 새로 만드는 티켓이다**
- 알림을 읽는 코드가 저장소에 **한 줄도 없다** (적재만 있다)

### 2-3. 🔴 `src/notifications/` 와 `src/modules/notifications/` 는 다른 것이다

이름이 같아 헷갈리는 자리다.

| 경로 | 무엇 | 왜 거기 |
|---|---|---|
| `src/notifications/` | **적재** 함수 1개 (leaf) | indexer·relayer·modules 세 층이 전부 부른다. `modules/` 안에 있으면 `no-cross-module-import` 에 걸린다 |
| `src/modules/notifications/` (신규) | **조회** API | 평범한 도메인 모듈. HTTP 경로를 가진다 |

`.dependency-cruiser.cjs` 의 `notifications-must-stay-leaf` 는 `from: ^src/notifications/`
하나만 본다. **새 모듈은 그 규칙의 대상이 아니다.** 반대로 새 모듈이 `src/notifications/` 를
import 하지도 않는다 — 이 티켓은 적재하지 않는다.

## 3. 무엇을 할 것인가

### 3-1. 파일

```
be/src/modules/notifications/            (신규 폴더)
├─ notifications.module.ts               NotificationsService + 컨트롤러 등록
├─ notifications.controller.ts           GET /api/v1/users/:userId/notifications
├─ notifications.service.ts              조회 · 안 읽음 집계 · 대상 이름/날짜 붙이기
├─ notifications.service.spec.ts         단위 스펙 (Prisma 목)
└─ dto/
   ├─ list-my-notifications.query.dto.ts     size · after · before
   └─ my-notifications.response.dto.ts       항목 · 목록 DTO

be/src/app.module.ts                     (수정) NotificationsModule 한 줄
be/src/modules/README.md                 (수정) 모듈 절 1개 + 라우트 1줄
be/test/my-notifications.e2e-spec.ts     (신규) 실 DB e2e
```

### 3-2. 계약 — 커서. 댓글 API 와 같은 모양

```
GET /api/v1/users/{userId}/notifications
```

**한 라우트가 세 모드를 겸하고 `after`/`before` 의 유무만으로 갈린다.** 댓글
(`ListCommentsQueryDto`, -723)이 이미 그 형태이고, 같은 문제(새 항목이 앞에 꽂힌다)에 같은
해법을 쓰므로 **새 모양을 만들지 않는다.**

| 요청 | 뜻 | 응답에 실리는 것 |
|---|---|---|
| `?size=20` | 최초 진입 · 재개 | `items` · `totalCount` · `unreadCount` · `hasMore` |
| `?after=<id>` | **폴링** — 그보다 새 알림 | `items` · `totalCount` · `unreadCount` |
| `?before=<id>&size=20` | 더 보기 — 그보다 오래된 알림 | `items` · `totalCount` · `unreadCount` · `hasMore` |

```jsonc
{ "success": true,
  "data": {
    "items": [
      { "id": "42", "type": "EVENT_CANCELLED", "targetId": "7",
        "readAt": null, "createdAt": "2026-09-22T05:00:00.000Z",
        "targetTitle": "KIA vs 두산", "targetDate": "2026-09-23T09:30:00.000Z" }
    ],
    "totalCount": 37,      // 내 알림 전체 건수
    "unreadCount": 4,      // 내 알림 전체 기준 안 읽음
    "hasMore": true        // 폴링 모드에는 없다
  } }
```

- **커서 키는 `id`** 다. `BIGSERIAL` 이라 단조 증가하고 `createdAt` 과 달리 **동시 삽입에도
  동률이 없다.** 스키마의 `@@index([userId, id(sort: Desc)])` 가 정확히 이 쿼리용이다
- `size` 기본 20 · 상한 100. 범위 밖은 400
- `after`/`before` 는 **앞자리 0 없는 양의 정수 문자열** (`/^[1-9]\d*$/`). 댓글과 같은 규칙
- `after` 와 `before` 를 **함께 보내면 400**. 댓글에는 없는 규칙을 하나 더한다 — 두 모드가
  섞이면 어느 쪽을 따를지 서버가 조용히 고르게 된다
- 정렬은 **세 모드 모두 id 내림차순**(최신순). `before` 도 최신순으로 돌려준다 — 화면이
  아래에 이어 붙이기만 하면 된다
- id 는 전부 **문자열** (BIGINT 정밀도)

> 🔴 **`deletedIds` 를 두지 않는다.** 댓글에는 있지만 **알림은 지워지지 않는다** — 삭제
> 경로가 저장소에 없고, `readAt` 이 채워질 뿐이다. 없는 개념을 흉내 내지 않는다.

**`totalCount` 를 왜 남기나** — 커서라서 `totalPages` 는 사라지지만, 알림함이 *"전체 N건"* 을
말하거나 0건 분기를 판정할 근거는 남아야 한다. 댓글 응답도 같은 이유로 `totalCount` 를 싣는다.

### 3-3. `type` → 대상 표 → `targetTitle` · `targetDate`

| `type` | 대상 표 | `targetTitle` | `targetDate` |
|---|---|---|---|
| `BET_REJECTED` | `bets` | 그 베팅이 속한 `betting_events.title` | 같은 이벤트의 `startsAt` |
| `EVENT_CANCELLED` | `betting_events` | `title` | `startsAt` |
| `CHARGE_FAILED` | `point_transactions` | **`null`** | **`null`** |
| `WITHDRAWAL_FAILED` | `point_transactions` | **`null`** | **`null`** |
| `NFT_GENERATION_FAILED` | `nft_mints` | **`null`** | **`null`** |

**아래 셋이 `null` 인 이유** — 이름이 없다. 충전·인출 원장 줄과 NFT 발행 줄에는 제목에 해당하는
칸이 아예 없고, 붙일 수 있는 것은 *"10,000P 충전"* 처럼 **서버가 지어내는 문장**뿐이다.
그건 -870 이 *"문구는 화면이 만든다"* 로 그어 둔 선을 서버가 넘는 것이다. 티켓이
`targetDate` 를 **경기 `startsAt`** 으로 못 박은 것도 두 칸이 경기 맥락을 위한 것임을 말한다.

> ⚠️ **§7 결정 1 이다.** 다른 답이면 표의 아래 세 줄이 바뀐다.

**`startsAt` 을 `betting_events` 에서 읽고 `kbo_games` 를 조인하지 않는다.** `KboGame` 에도
같은 이름의 칸이 있지만 관계가 **선택(`bettingEventId BigInt?`)** 이라 없을 수 있고,
`BettingEvent.startsAt` 은 이벤트 생성 시점에 확정되는 필수 칸이다. 조인을 하나 줄이면서
값이 더 확실한 쪽을 쓴다.

**대상이 지워졌으면 두 칸 모두 `null`.** 표를 가로지르는 FK 가 없어 고아 참조가 생길 수 있다
(-870 §1-4). 조회 결과에 없으면 `null` 을 넣을 뿐 **알림 줄 자체는 목록에서 빼지 않는다** —
빼면 사용자가 받은 알림이 소리 없이 사라진다.

### 3-4. 🔴 N+1 을 만들지 않는다 — 종류별로 묶어서 2회

한 묶음(최대 100건)을 받은 뒤:

1. 이 묶음의 `BET_REJECTED` 의 `targetId` 를 **모아서** `bets.findMany({ where: { id: { in } } , select: { id, event: { select: { title, startsAt } } } })` **1회**
2. 이 묶음의 `EVENT_CANCELLED` 의 `targetId` 를 모아서 `bettingEvent.findMany` **1회**
3. 나머지 세 종류는 조회하지 않는다 (§3-3)

쿼리 총합은 **목록 1 + 전체 건수 1 + 안 읽음 1 + 대상 최대 2 = 최대 5회**이고, **항목 수와
무관하다.** 종류가 그 묶음에 없으면 그 쿼리는 아예 안 나간다.

### 3-5. 전체 건수와 안 읽음 개수

`totalCount` · `unreadCount` **둘 다 커서 조건을 빼고** 그 사용자 전체를 센다.
헤더 배지가 첫 묶음만 받아도 맞아야 하기 때문이다.

```ts
prisma.notification.count({ where: { userId } })                  // totalCount
prisma.notification.count({ where: { userId, readAt: null } })    // unreadCount
```

**폴링(`after`)에도 두 값을 싣는다.** 폴링은 새 알림이 왔는지 보는 자리이고, 그때 배지가
따라 올라야 한다 — 그 숫자를 받으려고 목록을 한 번 더 부르게 만들지 않는다.

> ⚠️ 스키마 주석이 짚어 둔 대로 `readAt` 은 인덱스에 없다. `userId` 접두 인덱스로 그 사람의
> 행만 훑고 나머지는 걸러진다. 사람당 행 수가 작아 지금은 문제가 아니다 — 문제가 되면
> 부분 인덱스를 거는 별도 티켓이다.

### 3-6. 인가

컨트롤러에 가드를 붙이지 않는다. `SelfOnlyGuard` 가 **전역**이라 경로에 `:userId` 가 있으면
자동으로 걸린다(-480). 형식 오류 400 · 남의 ID 403 도 그 가드가 만든다.
🔴 **경로의 `userId` 는 인가에만 쓰고, 조회는 `@CurrentUser()` 의 세션 값으로 한다** —
기존 본인 조회 API 전부가 그렇다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 서비스 단위 스펙 | `pnpm --filter be test -- notifications.service` — 세 모드의 `where`·`orderBy`·`take` · `hasMore` 판정 · 종류별 대상 매핑 · 고아 참조 `null` · 대상 조회 쿼리가 **필요한 종류에만** 나가는지(목 호출 횟수) |
| 2 | 실 DB e2e | `pnpm --filter be test:e2e -- my-notifications` — 아래 표 |
| 3 | 모듈 경계 | `pnpm depcruise` — 위반 0 |
| 4 | README 라우트 일치 | `pnpm --filter be test -- readme-routes` — 문서에 적은 경로가 실재하는지 |
| 5 | 린트·타입 | `pnpm lint` · `pnpm typecheck` **MR 직전 각 1회** |

**e2e 가 확인할 것**

| 확인 | 기대 |
|---|---|
| 본인 알림만 (완료 기준) | 다른 사용자 알림을 만들어 두고 내 목록에 **안 섞이는지** |
| 최신순 | 세 모드 모두 id 내림차순 |
| 커서 규약 (완료 기준) | `?size=2` → `?before=<마지막 id>&size=2` 로 이어 받을 때 **겹침도 빠짐도 없는지**. `hasMore` 가 마지막 묶음에서 `false` 인지 |
| 🔴 **커서가 offset 문제를 실제로 푸는지** | 첫 묶음을 받은 **뒤에 새 알림을 적재**하고 `before` 로 다음 묶음을 받는다 → 이전에 본 줄이 **다시 오지 않아야** 한다 (page 방식이면 밀려서 중복된다) |
| 폴링 | `?after=<최대 id>` → 그보다 새 것만. 새 것이 없으면 빈 배열 + 최신 `unreadCount` |
| `size=101` · `after=0` · `after`+`before` 동시 | 400 `VALIDATION_FAILED` |
| `totalCount`·`unreadCount` | 두 번째 묶음을 요청해도 **전체 기준** 값이 오는지 / 0건이면 둘 다 0 |
| `targetTitle`·`targetDate` (완료 기준) | `EVENT_CANCELLED`·`BET_REJECTED` 에 실제 값 / 나머지 3종에 `null` |
| 고아 참조 (완료 기준) | 존재하지 않는 `targetId` 의 알림 → 두 칸 `null`, **줄은 그대로 나온다** |
| 남의 `userId` | 403 |
| 토큰 없음 | 401 |

## 5. 하지 않을 것

- **읽음 처리 API** — [-877](https://ssafy.atlassian.net/browse/S15P21A503-877) 이다. `PATCH .../read` 를 이 티켓에서 만들지 않는다
- **중복 방지 유니크 키** — [-902](https://ssafy.atlassian.net/browse/S15P21A503-902) 다. 표를 건드리지 않는다
- **스키마 변경 · 마이그레이션** — 읽기만 한다. `pnpm migrate` 를 돌리지 않는다
- **`@app/shared` 수정** — 종류 5종을 그대로 쓴다
- **🔴 FE 수정** — [-904](https://ssafy.atlassian.net/browse/S15P21A503-904)(임지영)다. 커서로 가면서 FE 어댑터·파서가 **깨지는 것을 알고** 이 티켓은 서버만 고친다. 다른 파트 영역이다
- **필터·정렬 파라미터** (`type=`·`unread=` 등) — 요청에 없고 FE 도 안 보낸다. `forbidNonWhitelisted` 라 받지 않는 축은 400 이 되지만, **화면이 보내지 않는 축을 미리 열지 않는다**
- **`page`/`size` 를 함께 받는 호환 모드** — 두 모드를 같이 두면 하나는 당분간 아무도 안 쓰는 코드가 된다. 전환은 -904 가 한다
- **캐시** — 랭킹과 달리 개인 데이터이고 배지가 즉시 갱신돼야 한다

## 6. 커밋 계획 (예정)

1. `feat: [S15P21A503-876] 내 알림 목록 조회 API 구현` — 모듈 5장 + `app.module.ts` + README + e2e
2. `docs: [S15P21A503-876] 내 알림 목록 조회 계획서·결과 문서`

> 커밋은 **결과 문서까지 쓴 뒤 목록을 제시하고 허락을 받고** 한다.

## 7. 착수 전 결정 사항 (2026-09-22 확정)

### 결정 1 — 이름 없는 세 종류의 `targetTitle` 은 항상 `null`

`CHARGE_FAILED`·`WITHDRAWAL_FAILED`·`NFT_GENERATION_FAILED` 의 대상에는 제목 칸이 없다.

| | 내용 | 얻는 것 | 잃는 것 |
|---|---|---|---|
| **A ✅ 채택** | 세 종류는 항상 `null`. 경기가 걸린 두 종류만 값을 싣는다 | -870 의 *"문구는 화면이 만든다"* 를 지킨다. 티켓의 `targetDate`(경기 `startsAt`) 정의와 일관 | 충전 실패가 여러 건 쌓이면 화면에서 서로 구별되지 않는다 |
| B | 금액으로 제목을 짓는다 (`"10,000P 충전"`) | 같은 종류가 여러 건일 때 구별된다 | **서버가 화면 문구를 만든다.** 원화 표기·단위·말투가 서버에 박히고, FE `copy.ts` 와 두 곳이 문구를 말하게 된다 |

### 결정 2 — 🔴 페이지가 아니라 **커서**로 간다

알림은 댓글처럼 **새 항목이 앞에 꽂히는** 목록이라 offset 이 어긋난다 — 첫 쪽을 본 사이 새
알림이 오면 다음 쪽에서 한 건을 두 번 본다. 근본 원인을 지금 없애는 쪽을 택했다.

**두 가지가 따라온다.**

1. **티켓의 완료 기준을 고쳤다.** 원문은 *"기존 목록 API의 페이지 규약을 따르며"* 였다.
   Jira 설명·완료 기준을 커서 기준으로 갱신하고 코멘트로 근거를 남겼다
2. **머지된 FE 가 깨진다.** -879 어댑터가 `?page=&size=` 로 부르고 `page`·`size`·
   `totalElements`·`totalPages` 를 **필수로 파싱**한다(`notificationsApi.ts`). 없으면
   `TypeError` 로 목록이 통째로 죽는다.
   → 전환 티켓 [**-904**](https://ssafy.atlassian.net/browse/S15P21A503-904)(임지영, SP 2, High)를
   발행했다. **이 티켓이 먼저 머지돼야 한다** — 반대로 가면 -904 가 현재 page 기반 서버와 어긋난다

> ⚠️ **두 MR 사이의 창에는 알림함이 동작하지 않는다.** 배포 빌드는 `http` 어댑터로 돌기
> 때문이다. 이 사실을 결과 문서의 *"남은 위험"* 에도 적는다.
