# [S15P21A503-877] 알림 읽음 처리 API 구현 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-877](https://ssafy.atlassian.net/browse/S15P21A503-877) — [BE] 알림 읽음 처리 API 구현 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-877-notification-mark-read` |
| 계획서 | [`docs/plan/backend/S15P21A503-877-notification-mark-read.md`](../../plan/backend/S15P21A503-877-notification-mark-read.md) |

**한 줄 결과** — `PATCH /api/v1/users/{userId}/notifications/{notificationId}/read` 하나를
추가했다. 조건부 갱신 한 문장이 *"남의 알림은 못 바꾼다"* 와 *"다시 불러도 결과가 같다"* 를
동시에 지키고, 응답은 목록 항목과 같은 모양이다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

처음 보는 사람을 위해 용어부터 잡는다.

| 말 | 뜻 |
|---|---|
| **알림(notification)** | `notifications` 표의 한 줄. **문장이 없다** — `type`(종류)과 `targetId`(가리키는 대상)뿐이고 화면 문구는 FE 가 만든다 |
| **`readAt`** | 읽은 시각. **`NULL` 이 곧 "안 읽음"** 이다. `isRead` 불리언이 아닌 이유는 *"언제 읽었나"* 가 사라져서다 |
| **`unreadCount`** | `readAt IS NULL` 인 내 알림 수. 헤더 배지가 쓴다. **목록 조회(-876)가 준다** |
| **`SelfOnlyGuard`** | 경로에 `:userId` 가 있으면 자동으로 걸리는 **전역** 가드. 본인이 아니면 403. 컨트롤러에 `@UseGuards` 가 없는 것이 정상이다 |
| **봉투(envelope)** | 모든 응답을 `{ success, data }` 로 감싸는 전역 인터셉터의 결과 |
| **멱등(idempotent)** | 같은 요청을 여러 번 보내도 결과가 한 번 보낸 것과 같은 성질. 이 티켓 완료 기준의 절반이다 |

## 1. 무엇을 만들었나

```
PATCH /api/v1/users/{userId}/notifications/{notificationId}/read
  → 200  { success: true, data: <알림 1건> }
```

**요청 본문이 없다.** 바꿀 값이 `readAt` 하나뿐이라 무엇으로 바꿀지 받을 것이 없다.

응답은 **목록(`GET .../notifications`)의 항목 한 줄과 완전히 같은 모양**이다. 화면은
목록에서 그 줄만 갈아 끼우면 된다.

```json
{
  "success": true,
  "data": {
    "id": "1025",
    "type": "EVENT_CANCELLED",
    "targetId": "7",
    "targetTitle": "KIA 타이거즈 vs 두산 베어스",
    "targetDate": "2026-09-23T09:30:00.000Z",
    "readAt": "2026-09-22T06:00:00.000Z",
    "createdAt": "2026-09-22T05:00:00.000Z"
  }
}
```

| 상태 | 언제 |
|---|---|
| 200 | 읽음으로 바꿨다. **이미 읽은 알림도 200** 이고 처음 읽은 시각이 온다 |
| 400 | `userId`·`notificationId` 가 앞자리 0 없는 양의 정수 문자열이 아니다 |
| 401 | 토큰이 없거나 만료됐다 |
| 403 | 경로의 `userId` 가 본인이 아니다 (없는 ID 도 같은 403) |
| 404 | 그 알림이 없다. **남의 알림도 같은 404** 이고 구별되지 않는다 |

## 2. 구조 — 무엇이 어디에 생겼나

```
be/
├── src/modules/notifications/
│   ├── dto/
│   │   ├── list-my-notifications.query.dto.ts       (그대로)
│   │   ├── my-notifications.response.dto.ts         (그대로 — 응답 DTO 를 재사용한다)
│   │   └── notification-id.param.dto.ts        ★ 신규
│   ├── notifications.controller.ts             ◆ PATCH 핸들러 추가
│   ├── notifications.service.ts                ◆ markAsRead() 추가 · toItem() 추출
│   ├── notifications.service.spec.ts           ◆ 유닛 8건 추가
│   └── notifications.module.ts                 ◆ 주석만 (등록은 이미 돼 있었다)
└── test/
    └── notification-mark-read.e2e-spec.ts      ★ 신규
```

**마이그레이션이 없다.** `readAt` 칸은 -870 이 표를 만들 때 이미 넣어 뒀고, 이 티켓은
그 칸을 **처음으로 채우는 쪽**일 뿐이다.

**응답 DTO 를 새로 만들지 않았다.** 목록의 `MyNotificationItemDto` 를 그대로 쓴다 — 같은
것을 두 모양으로 내보내면 화면이 둘을 변환해야 한다.

### 2-1. 요청이 지나는 길

```
PATCH /users/42/notifications/1025/read
   │
   ├─① JwtAuthGuard ─────── 토큰 없음/만료 → 401
   ├─② SelfOnlyGuard ────── userId 형식 → 400 · 본인 아님 → 403   (전역, 컨트롤러에 없음)
   ├─③ ValidationPipe ───── notificationId 형식 → 400
   │     └ 🔴 DTO 가 `userId` 칸도 선언해야 한다 (§3-1)
   ├─④ toNotificationId() ─ BIGINT 범위 초과 → 404
   └─⑤ NotificationsService.markAsRead()
         ├ updateMany(where: { id, userId, readAt: null })   ← 완료 기준 둘이 여기 걸려 있다
         ├ findFirst(where: { id, userId })  → 없으면 404
         └ toItem(row, contexts)             → 목록과 같은 모양
```

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `dto/notification-id.param.dto.ts` (신규)

두 가지를 한다.

**① 경로 파라미터 검증** — `notificationId` 와 **`userId` 를 함께** 선언한다.

`userId` 는 **값을 쓰지 않는데도** 있어야 한다. 전역 `ValidationPipe` 가
`forbidNonWhitelisted: true` 라, `@Param()` 이 넘겨 주는 `{ userId, notificationId }` 중
DTO 에 없는 `userId` 가 *"허용되지 않은 속성"* 으로 걸려 **정상 요청이 400** 이 된다.

> ⚠️ **계획서(§4)에서 이 칸을 빼기로 썼던 것은 틀렸다.** 근거로 든 것은 `SelfOnlyGuard`
> 주석의 *"`userId` 용 파라미터 DTO 를 두지 않는다"* 였는데, 그 문장이 말하는 것은
> **정규식 판정을 두 벌로 두지 말라**는 것이지 칸 자체를 빼라는 것이 아니다.
> e2e 가 모든 요청을 400 으로 돌려주면서 드러났다. 선례
> (`NftMintIdParamDto`)가 같은 이유로 같은 칸을 두고 있었고, 정규식은 새로 쓰지 않고
> 가드의 `USER_ID_PATTERN` 을 **가져다 쓴다.**

**② `toNotificationId()` — BIGINT 범위 가드**

정규식은 *형식*만 본다. `99999999999999999999` 는 형식이 멀쩡해 통과하고 JS `BigInt` 변환도
성공하는데, 그대로 쿼리에 넣으면 **PostgreSQL `BIGINT` 범위를 벗어나 드라이버가 던져
500 이 나간다.** 자릿수로는 정확히 막을 수 없다 — 19자리 `9999999999999999999` 도 넘친다.

`common/bigint-range.ts` 의 `MAX_BIGINT` 로 걸러 **404** 를 낸다. 400 이 아닌 이유는
담을 수 없는 값이 곧 *"가리킬 수 있는 줄이 아예 없다"* 라서고, 그 문서의 응답 코드 표에서
경로 `id` 는 전부 404 다.

🔴 **메시지를 서비스의 404 와 똑같이 맞췄다.** 다르면 그 차이만으로 *"그 ID 대는 존재한다"*
를 알려 주게 된다.

### 3-2. `notifications.service.ts` — `markAsRead()`

이 티켓의 전부다.

```ts
await this.prisma.notification.updateMany({
  where: { id: notificationId, userId, readAt: null },
  data: { readAt: new Date() },
});

const row = await this.prisma.notification.findFirst({
  where: { id: notificationId, userId },
  select: this.rowSelect,
});
if (row === null) throw new AppException(ERROR_CODES.NOT_FOUND, 404, '알림을 찾을 수 없습니다.');

return this.toItem(row, await this.loadTargetContexts([row]));
```

**`where` 의 세 조각이 각각 일을 한다.**

| 조각 | 없으면 |
|---|---|
| `id` | — |
| `userId` | **남의 알림이 바뀐다.** `SelfOnlyGuard` 는 이것을 못 막는다 (§3-3) |
| `readAt: null` | **읽은 시각이 매번 덮인다.** 완료 기준 ②가 깨진다 |

🔴 **조회 후 검사(`findUnique` → `if` → `update`)를 쓰지 않았다.** 검사와 갱신 사이에 남이
끼어들 수 있고(TOCTOU), 동시 호출 시 둘 다 검사를 통과해 **뒤엣것이 시각을 덮어쓴다.**
`where` 에 조건을 다 넣으면 DB 가 한 문장으로 판정한다.

🔴 **갱신 건수로 분기하지 않는다.** `count === 0` 은 *"이미 읽었다"* 와 *"내 것이 아니다"*
를 둘 다 뜻해 그것만으로는 갈라지지 않는다. 어차피 응답에 실을 줄을 다시 읽어야 하므로
(`updateMany` 는 갱신된 행을 돌려주지 않는다) **그 조회 결과의 유무로 판정한다** — 없으면
404, 있으면 성공이다. 건수는 볼 일이 없다.

### 3-3. 🔴 `SelfOnlyGuard` 가 막지 못하는 구멍

이 티켓에서 가장 놓치기 쉬운 자리라 따로 적는다.

```
PATCH /users/42/notifications/999/read     ← 나는 42번, 999번은 7번 사용자의 알림
        └─ 본인이다 → 가드 통과 ✅
```

가드가 보는 것은 **경로의 `userId`** 뿐이다. 알림 id 가 누구 것인지는 DB 를 봐야 알고,
가드는 DB 를 보지 않는다. **`where` 의 `userId` 가 유일한 방어선이다.**

### 3-4. 403 이 아니라 404 인 이유

댓글 삭제(`DELETE /comments/{id}`)는 *"있는데 남의 것"* 을 403 으로 답한다. 여기서는 404 다.

| | 댓글 | 알림 |
|---|---|---|
| 남의 것이 화면에 보이나 | **보인다** | 절대 안 보인다 |
| 403 이 흘리는 정보 | 없음 (이미 아는 것) | **"그 번호의 알림이 존재한다"** |

알림 id 는 `BIGSERIAL` 이라 전역 연속 정수다. 403/404 가 갈리면 번호를 훑는 것만으로
**전체 알림 발생량과 시점**을 추정할 수 있다. 발행 폐기
(`DELETE /users/{userId}/nft-mints/{mintId}`)가 *"남의 발행 존재 여부를 흘리지 않는다"* 로
같은 선택을 해 뒀고, `SelfOnlyGuard` 가 없는 계정도 같은 403 으로 답하는 것과 같은 판단이다.

### 3-5. `toItem()` 추출 — 목록과 읽음이 같은 모양을 내보내게

기존 `toItems()` 안의 `rows.map(...)` 콜백 본문을 `private toItem(row, contexts)` 으로
꺼냈다. **동작은 그대로다** — `toItems()` 는 `rows.map((row) => this.toItem(row, contexts))`
가 됐을 뿐이다.

읽음 처리가 항목 1건을 만들어야 하는데, 배열 helper 만 있으면 `items[0]` 이 타입상
`undefined` 가 될 수 있어(`noUncheckedIndexedAccess`) **일어날 수 없는 분기**를 쓰게 된다.
한 줄짜리 helper 를 꺼내는 쪽이 그것보다 싸다.

### 3-6. 응답이 200 인 이유 — 계획서에서 뒤집힌 지점

계획서는 처음에 **204 No Content** 로 갔다. FE 호출부가 *"응답 본문을 쓰지 않는다"* 로
못 박고 있었기 때문이다.

그런데 `docs/api_convention.md` §2 가 정확히 이 경우를 명시하고 있었다.

> **`PATCH` 는 200 이다** (S15P21A503-621). 리소스를 만들지 않으므로 201 이 아니고,
> **204 를 쓰지 않는다** — `ResponseInterceptor` 가 모든 응답에 봉투를 씌우는 구조라 본문
> 없는 응답이 §3 계약과 어긋난다. **수정된 리소스를 그대로 돌려준다.**

저장소의 204 두 곳은 모두 `DELETE` 이고, `nft-mints.controller.ts` 의 주석이 *"그 규칙은
`PATCH` 문단의 것이라 삭제에는 걸리지 않는다"* 로 그 경계를 이미 적어 두었다. 즉
**우리 경우가 그 문단이 직접 가리키는 자리**였다. 컨벤션을 따라 200 + 수정된 리소스로
바꿨다.

FE 는 본문을 무시할 뿐이라 이 변경으로 깨지지 않는다.

### 3-7. `unreadCount` 를 싣지 않은 것

개수를 말하는 곳을 **목록 조회 하나로** 유지했다. 두 곳이 말하면 한쪽만 갱신되는 순간이
생긴다. FE 주석도 같은 말을 한다 — *"배지 숫자는 다음 목록 조회가 `unreadCount` 로 준다."*

## 4. 검증 결과

| 검증 | 명령 | 결과 |
|---|---|---|
| 타입체크 (워크스페이스 전체) | `pnpm typecheck` | ✅ 통과 |
| 린트 (워크스페이스 전체) | `pnpm lint` | ✅ 통과 |
| 백엔드 유닛 전체 | `pnpm --filter be exec jest` | ✅ **91 suites · 2136 tests 통과** |
| 이 티켓 e2e | `jest --config test/jest-e2e.json notification-mark-read` | ✅ **12 tests 통과** |

### 4-1. 완료 기준이 실제로 지켜지는지

e2e 가 **응답만이 아니라 DB 를 직접 다시 읽어** 확인한다. 응답이 404 인데 실제로는 갱신된
경우를 응답만 보면 잡을 수 없기 때문이다.

| 완료 기준 | 검증한 방법 | 결과 |
|---|---|---|
| 남의 알림은 바꾸지 못한다 | 내 `userId` + 남의 알림 id → 404, **그 알림의 `readAt` 이 여전히 `null`** 임을 Prisma 로 확인 | ✅ |
| 〃 (경로 단계) | 남의 `userId` → 403, DB 무변경 | ✅ |
| 다시 호출해도 결과가 같다 | 같은 알림을 연달아 두 번 → 둘 다 200, **두 응답의 `readAt` 문자열이 글자 그대로 같다** | ✅ |
| 〃 (처음부터 읽힌 줄) | 시드에서 `readAt` 을 박아 둔 알림 → 200, **그 시각이 그대로** 온다 | ✅ |

그 밖에 덮은 것: 401 · 400(형식) · 404(없는 id, 남의 id 와 **구별되지 않음**) ·
404(BIGINT 초과) · BIGINT 문자열 직렬화 · `targetTitle`/`targetDate` 동봉 ·
읽음 처리가 목록의 `unreadCount` 에 반영되는지.

### 4-2. 유닛에서 본 것

유닛(8건 추가, 총 30건 통과)은 **쿼리를 어떻게 만드는가**를 본다. 목 Prisma 는 `where` 를
실행하지 않으므로, 여기서는 완료 기준이 걸려 있는 **조각을 빠뜨리지 않았는지**를 고정한다 —
`where.userId` 와 `where.readAt: null`, 그리고 다시 읽는 조회도 `userId` 로 한정하는지.

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. 실행하지 못한 검증

- **e2e 스위트 전체(`jest --config test/jest-e2e.json`)를 돌리지 않았다.** 이 티켓의
  스펙 하나만 돌렸다(12/12 통과). 유닛 2136건이 전부 통과했고 이 변경이 건드린 것은
  알림 모듈 하나지만, **다른 e2e 와의 상호작용은 확인되지 않았다.** CI 가 덮는다.
- **`pnpm test`(루트)는 환경 문제로 실패한다.** 이 작업과 무관하다 — 그 스크립트가 내부에서
  `pnpm --filter @app/shared build` 를 부르고, 그때 `engines.node >=22 <23` 검사가
  **이 머신의 Node v24.18.0** 에 걸린다. 저장소는 Node 22.x 고정이다(`.nvmrc`).
  jest 를 직접 부르면 정상 동작한다.
- **`pnpm depcruise` 를 돌리지 않았다.** 모듈 경계를 바꾸지 않았다 — 새 import 는 전부
  `common/` 과 같은 모듈 안이다.

### 5-2. 남은 위험

- **`readAt` 은 인덱스에 없다.** `@@index([userId, id DESC])` 뿐이라 `unreadCount` 집계는
  그 사용자의 행을 훑는다. 이 티켓이 새로 만든 문제는 아니고(스키마 주석이 같은 판단을
  적어 뒀다), 읽음 처리 자체는 PK 단건 갱신이라 영향이 없다.
- **"모두 읽음" 이 없다.** 알림이 많이 쌓인 사용자는 한 건씩 눌러야 한다. 티켓 범위 밖이라
  만들지 않았다 — 필요하면 별도 티켓이다.
- **읽음을 되돌리는 경로가 없다.** 의도한 것이다. 되돌리는 개념 자체를 두지 않았다.

### 5-3. 뒤따르는 것

- FE 호출부(`markNotificationRead`)는 **이미 머지돼 이 경로를 부르고 있다.** 이 브랜치가
  머지되면 그 호출이 실제로 동작한다.
- [S15P21A503-904](https://ssafy.atlassian.net/browse/S15P21A503-904) (FE 커서 페이지네이션
  전환)는 **목록 쪽** 작업이라 이 티켓과 독립이다.
