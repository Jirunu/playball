# [S15P21A503-877] 알림 읽음 처리 API 구현 — 계획

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-877](https://ssafy.atlassian.net/browse/S15P21A503-877) — [BE] 알림 읽음 처리 API 구현 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 선행(완료) | [-870](https://ssafy.atlassian.net/browse/S15P21A503-870) 표·적재 함수 (**Blocks 링크**) · [-876](https://ssafy.atlassian.net/browse/S15P21A503-876) 목록 조회 — 모듈·컨트롤러가 이미 서 있다 |
| 기다리는 쪽 | [-879](https://ssafy.atlassian.net/browse/S15P21A503-879) FE 어댑터 — `markNotificationRead()` 가 **이미 머지돼 이 경로를 부르고 있다** |
| 브랜치 | `feature/S15P21A503-877-notification-mark-read` |
| 담당 | Jira 담당자는 이정태. 이번 작업은 사용자 요청으로 이 세션에서 진행한다 |

**완료 기준 (티켓 원문)**

> 남의 알림은 바꾸지 못하고, 이미 읽은 알림을 다시 호출해도 결과가 같다.

---

## 1. 왜 이 작업이 필요한가

`notifications.readAt` 은 **아무도 채우지 않는 칸이다.** -870 이 표를 만들면서 넣었고,
-876 이 그 값을 읽어 `unreadCount` 를 세지만, **NULL 을 시각으로 바꾸는 경로가 없다.**
지금 상태에서는 사용자가 알림함을 열어도 배지 숫자가 영원히 줄지 않는다.

프론트는 이미 반대쪽에 도착해 있다.

- [`fe/src/features/notifications/api/notificationsApi.ts:136`](../../../fe/src/features/notifications/api/notificationsApi.ts#L136)
  의 `markNotificationRead()` 가 **`PATCH /users/{userId}/notifications/{id}/read` 를
  이미 부른다.** -879 가 서버 없이 `api_convention` 만 보고 먼저 정한 경로다
- -876 의 컨트롤러 Swagger 설명이 *"읽음 처리는 이 경로가 아니다 — `PATCH
  .../{id}/read`(S15P21A503-877)"* 로 이 티켓을 가리키고 있다
- 응답 DTO 의 `readAt` 설명도 *"채우는 것은 `PATCH .../read`(-877)다"* 로 같은 약속을 한다

즉 **경로·메서드·응답 계약은 이미 세 곳에 적혀 있다.** 이 티켓은 새로 설계하는 것이
아니라 그 약속을 서버에 세우는 일이다.

### 1-1. 왜 이것이 "그냥 UPDATE 한 줄" 이 아닌가

완료 기준 두 문장이 각각 함정을 하나씩 가리킨다.

**① 남의 알림은 바꾸지 못한다** — 경로의 `userId` 만 보면 안 된다. 전역 `SelfOnlyGuard`
가 막는 것은 *"남의 `userId` 로 부르는 것"* 이다. 그러나 **내 `userId` 로 부르면서 남의
알림 id 를 넣는 것**(`PATCH /users/42/notifications/999/read`, 999번이 7번 사용자 것)은
가드가 보지 못한다. 알림 id 는 전역 연속 정수라 훑기가 쉽다.

**② 이미 읽은 알림을 다시 호출해도 결과가 같다** — "다시 호출해도 200" 만으로는 부족하다.
`readAt = now()` 를 무조건 덮어쓰면 **호출할 때마다 읽은 시각이 갱신된다.** 결과가 같지
않다. 두 번 눌러도 처음 읽은 시각이 남아야 한다.

## 2. 현재 상태

### 2-1. 있는 것

| 것 | 위치 |
|---|---|
| `notifications` 표 · `readAt DateTime? @db.Timestamptz(3)` | [`be/prisma/schema.prisma`](../../../be/prisma/schema.prisma) |
| `NotificationsModule` · `NotificationsController`(`users/:userId/notifications`) · `NotificationsService` | [`be/src/modules/notifications/`](../../../be/src/modules/notifications/) |
| 전역 `SelfOnlyGuard` — 경로 `:userId` 형식(400)·소유권(403) | [`be/src/common/auth/self-only.guard.ts`](../../../be/src/common/auth/self-only.guard.ts) |
| 본이 될 **쓰기 + 소유권 + 204** 엔드포인트 | [`be/src/modules/comments/comments.controller.ts`](../../../be/src/modules/comments/comments.controller.ts) (`DELETE /comments/{id}`) |
| 본이 될 **경로 파라미터 DTO** | [`be/src/modules/comments/dto/comment-id.param.dto.ts`](../../../be/src/modules/comments/dto/comment-id.param.dto.ts) |
| FE 호출부 (머지됨) | `fe/src/features/notifications/api/notificationsApi.ts` |

### 2-2. 없는 것

- `PATCH` 핸들러, 경로 파라미터 DTO, 서비스 메서드
- 그 셋을 덮는 유닛 스펙 · e2e 스펙

### 2-3. 이미 정해져 바꾸지 않는 것

| 항목 | 값 | 근거 |
|---|---|---|
| 경로 | `PATCH /api/v1/users/{userId}/notifications/{notificationId}/read` | FE 호출부가 머지돼 돌고 있다 |
| 성공 응답 | **204 No Content** | FE 가 *"응답 본문을 쓰지 않는다 — 배지 숫자는 다음 목록 조회가 준다"* 로 명시. 두 곳이 개수를 말하면 한쪽만 갱신되는 순간이 생긴다 |
| 소유권 1차 | 전역 `SelfOnlyGuard` (컨트롤러에 `@UseGuards` 없음) | -876 컨트롤러와 같다 |

## 3. 설계 — 갈리는 지점 셋

### 3-1. 🔴 멱등을 **조건부 갱신 한 번**으로 만든다

```ts
const marked = await this.prisma.notification.updateMany({
  where: { id, userId, readAt: null },   // ← `readAt: null` 이 핵심이다
  data: { readAt: new Date() },
});
if (marked.count === 1) return;          // 방금 읽음으로 바꿨다

// count === 0 은 두 가지다 — 이미 읽었거나, 내 알림이 아니거나 없거나
const mine = await this.prisma.notification.count({ where: { id, userId } });
if (mine === 0) throw /* 404 */;
// 이미 읽은 것 → 아무것도 하지 않고 204
```

- `where` 에 `userId` 를 **같이** 넣는다. 조회 후 검사(`findUnique` → `if` → `update`)
  가 아니라 **한 문장이라 TOCTOU 가 없다.**
- `readAt: null` 조건이 **읽은 시각을 덮어쓰지 못하게 막는다.** 두 번째 호출은 0건을
  갱신하고 처음 시각이 그대로 남는다 — 완료 기준 ②가 여기서 지켜진다.
- 흔한 경로(안 읽은 알림)는 **쿼리 1회**다. 두 번째 쿼리는 `count === 0` 일 때만 나간다.

> 대안이었던 `findUnique` → 검사 → `update` 는 쿼리가 항상 2회이고, 동시 호출 시 둘 다
> 검사를 통과해 **뒤엣것이 시각을 덮어쓴다.** 채택하지 않는다.

### 3-2. 🔴 남의 알림 id 는 **403 이 아니라 404** 다

댓글 삭제는 *"있는데 남의 것"* 을 403 으로 답한다. **여기서는 404 로 답한다** — 두
도메인의 성질이 다르다.

| | 댓글 | 알림 |
|---|---|---|
| 남의 것의 존재 | **화면에 이미 보인다** | 절대 보이지 않는다 |
| 403 이 흘리는 정보 | 없음 (이미 아는 것) | **"그 번호의 알림이 존재한다"** |

알림 id 는 전역 연속 정수(`BIGSERIAL`)라, 403/404 가 갈리면 번호를 훑는 것만으로
**전체 알림 발생량과 시점을 추정**할 수 있다. `SelfOnlyGuard` 가 *"존재하지 않는 ID 도
같은 403"* 으로 계정 존재를 숨기는 것과 같은 판단이다 — **없는 것과 남의 것을 한 답으로
합친다.**

### 3-3. 에러 코드는 공통 `NOT_FOUND` 를 쓴다 (열린 질문 A)

`COMMENT_NOT_FOUND` 처럼 전용 코드를 만들 수도 있다. 그러나 이 저장소가 코드를 가른
기준은 언제나 **"화면이 할 일이 다른가"** 였고, 지금 FE 호출부는 응답 본문도 에러 코드도
보지 않는다(실패하면 그냥 다음 목록 조회가 진실을 준다). 쓰는 데가 없는 코드를 먼저
만들지 않는다 — §7 에서 사용자 판단을 묻는다.

## 4. 무엇을 할 것인가 — 파일 단위

| 파일 | 변경 | 내용 |
|---|---|---|
| `be/src/modules/notifications/dto/notification-id.param.dto.ts` | **신규** | `notificationId` + **`userId`** — `NftMintIdParamDto` 와 같은 모양. BIGINT 범위 가드 `toNotificationId()` 포함 |
| `be/src/modules/notifications/notifications.controller.ts` | 수정 | `@Patch(':notificationId/read')` + `@HttpCode(204)` + Swagger(요약·204·400/401/403/404) 추가. 기존 `@Get()` 은 손대지 않는다 |
| `be/src/modules/notifications/notifications.service.ts` | 수정 | `markAsRead(user, notificationId)` 추가. §3-1 의 두 단계 |
| `be/src/modules/notifications/notifications.service.spec.ts` | 수정 | 유닛 케이스 4종 (아래 §5) |
| `be/test/notification-mark-read.e2e-spec.ts` | **신규** | 실 DB 로 가드·소유권·멱등 확인 |

`notifications.module.ts` 는 **바꾸지 않는다** — 컨트롤러·서비스·`PrismaModule` 이 이미
등록돼 있다. 마이그레이션도 없다 — `readAt` 칸이 이미 있다.

> ⟲ **구현 중 두 군데가 뒤집혔다. 결과 문서 §3-1 · §3-6 에 근거가 있다.**
>
> 1. **파라미터 DTO 에 `userId` 칸이 필요했다.** 전역 `ValidationPipe` 가
>    `forbidNonWhitelisted: true` 라 선언하지 않으면 **정상 요청이 400** 이 된다. 위
>    표는 고쳐 두었다. (`SelfOnlyGuard` 주석의 *"DTO 를 두지 않는다"* 는 **정규식을 두 벌로
>    두지 말라**는 뜻이었다 — 칸을 빼라는 뜻이 아니다.)
> 2. **응답이 204 가 아니라 200 이다.** `api_convention` §2 가 *"`PATCH` 는 200 이고
>    204 를 쓰지 않는다 — 수정된 리소스를 그대로 돌려준다"* 로 이 경우를 직접 가리킨다.
>    §7 표의 C 를 그렇게 고쳤다.
> 3. BIGINT 범위 가드(`toNotificationId()`)를 함께 넣었다. 정규식만으로는 20자리 id 가
>    통과해 **500 이 나간다** (`common/bigint-range.ts`).

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 안 읽은 알림을 읽음으로 바꾼다 | 유닛: `updateMany` 가 `{id, userId, readAt: null}` 로 불린다 / e2e: 204 → 목록 재조회 시 `readAt` 이 문자열이고 `unreadCount` 가 1 줄어든다 |
| 2. **멱등** (완료 기준 ②) | e2e: 같은 요청을 **두 번** 보내 둘 다 204, **두 응답 사이 `readAt` 값이 문자 그대로 같다** |
| 3. **남의 알림** (완료 기준 ①) | e2e: 내 `userId` + 남의 알림 id → **404**, 그리고 **그 알림의 `readAt` 이 여전히 `null`** 임을 Prisma 로 직접 확인 |
| 4. 남의 `userId` | e2e: `PATCH /users/{남}/notifications/{id}/read` → 403 (`SelfOnlyGuard`) |
| 5. 없는 알림 id | e2e: 404. 3번과 **응답이 구별되지 않는다** |
| 6. 형식 오류 | e2e: `notificationId = abc` → 400 `VALIDATION_FAILED` |
| 7. 비로그인 | e2e: 토큰 없이 → 401 |
| 8. 전체 | MR 직전 `pnpm lint` · `pnpm typecheck` **각 1회**, `pnpm --filter be test` |

> ⚠️ e2e 는 실 DB(`db-test`, 5443)가 필요하다. 없으면 **결과 문서에 "실행하지 못한 검증"
> 으로 적는다.**

## 6. 하지 않을 것

- **모두 읽음(bulk) API** — 티켓에 없다. 필요해지면 별도 티켓이다
- **`unreadCount` 를 응답에 싣기** — FE 가 명시적으로 안 쓴다(§2-3)
- **FE 수정** — -904 의 범위다. 이 티켓은 BE 만 만진다
- **`readAt` 인덱스 추가** — 스키마 주석이 *"사람당 행 수가 작아 지금은 문제가 아니다"*
  로 이미 판단해 뒀다. 이 티켓은 단건 PK 갱신이라 그 판단을 건드릴 이유가 없다
- **읽음 해제(unread) 경로** — 없는 개념이다
- **`notifications.module.ts` · `-876` 목록 로직 수정**

## 7. 열린 질문 — 확정됨 (2026-09-22, 사용자 확인)

| | 질문 | 결정 | 근거 |
|---|---|---|---|
| A | 남의 알림 id → 403 인가 404 인가 | **404** | §3-2. 없는 것과 남의 것을 한 답으로 합쳐 알림 존재를 흘리지 않는다. 댓글(403)과 갈린다 |
| B | 404 의 에러 코드 | **공통 `NOT_FOUND`** | §3-3. FE 가 에러 코드를 보지 않는다. 쓰는 데 없는 전용 코드를 미리 만들지 않는다 |
| C | 성공 응답 | ~~204 No Content~~ → **200 + 수정된 알림 1건** | `api_convention` §2 가 *"`PATCH` 는 200 이고 204 를 쓰지 않는다 — 수정된 리소스를 그대로 돌려준다"* 로 이 경우를 직접 가리킨다 (구현 중 발견, 2차 확인) |

> `unreadCount` 는 여전히 싣지 않는다. 개수를 말하는 곳은 목록 조회 하나로 둔다 — 두 곳이
> 말하면 한쪽만 갱신되는 순간이 생긴다. 바꿔야 할 때가 온다면 -904 에서 *"읽은 직후 배지를
> 즉시 줄이고 싶다"* 가 나올 때이고, 그때는 별도 판단이다.
