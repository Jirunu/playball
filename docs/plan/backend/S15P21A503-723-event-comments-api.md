# S15P21A503-723 · 베팅 이벤트 댓글 API

> **기준 커밋**: `22d55bd5` (`origin/develop`, 2026-09-17 대조 완료). 아래 인용한 경로·줄번호는 전부 이 커밋 기준이다.
> **설계 원본**: 「베팅 이벤트 댓글 — 상세 설계 v2」(조은진, 2026-09-17). 이 문서는 그 설계를
> 저장소 실물과 대조해 **다른 곳을 고치고** 파일 단위로 옮긴 것이다. 다른 곳은 §3 에 모아 두었다.

| | |
|---|---|
| **티켓** | [S15P21A503-723](https://ssafy.atlassian.net/browse/S15P21A503-723) · Medium · SP 5 · 4주차 스프린트 |
| **브랜치** | `feature/S15P21A503-723-event-comments-api` (base `origin/develop` `22d55bd5`) — **아직 만들지 않았다**(§9) |
| **담당** | 이예준 · `BE` |
| **상위 에픽** | [93 · \[DEV\] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.](https://ssafy.atlassian.net/browse/S15P21A503-93) |
| **완료 기준** | `GET`/`POST /betting-events/{id}/comments` · `DELETE /comments/{commentId}` 동작. 비로그인 조회 200 · 작성 401 · 남의 댓글 삭제 403. `after`·`before` 유무로 갈리는 세 모드가 각각 맞는 값을 반환. 댓글만 달린 이벤트가 replay 후에도 남는다. `api_convention` §1·§7 갱신 |
| **짝** | [S15P21A503-724](https://ssafy.atlassian.net/browse/S15P21A503-724) `[FE] 베팅 상세 댓글 모달` (`relates to`) |
| **대체** | [657](https://ssafy.atlassian.net/browse/S15P21A503-657) · [658](https://ssafy.atlassian.net/browse/S15P21A503-658) — v1 기준이라 무효 |

---

## 1. 왜 이 작업이 필요한가

베팅 상세 페이지는 지금 **혼자 보는 화면**이다. 같은 경기를 보는 사람이 몇 명인지, 무슨
얘기를 하는지 알 방법이 없다. 경기가 진행되는 동안 사용자를 페이지에 머무르게 하는 요소가
AI 중계 패널 하나뿐이고, 그건 읽기 전용이다.

댓글은 그 자리를 메운다. **온체인에 올리지 않는다** — 가스비도 있지만 결정적인 것은
**삭제가 불가능**해서 악성 댓글이 영구 박제된다는 점이다. `CLAUDE.md` §7 이 정한 온체인
경계(참여·확정·정산·추첨) 밖이기도 하다.

### ⚠️ 정본에 없는 기능이다

`docs/design_priority.md` · `docs/api_convention.md` · `README.md` 어디에도 댓글·커뮤니티가
없다. 진행하기로 결정됐으므로 **문서에 자리를 만드는 것이 이 티켓의 완료 기준에 포함된다**
(§5-6). 안 하면 다음 사람이 "이건 왜 여기 있지" 하고 되돌린다.

---

## 2. 현재 상태 — 저장소를 훑은 결과

전부 `0baced2a` 에서 직접 확인했다. 설계안이 전제로 삼은 것들이다.

| 확인한 것 | 결과 | 근거 |
|---|---|---|
| 실시간 인프라 | **없다** | `WebSocket`·`EventSource`·`socket.io`·`react-query`·`@tanstack`·`swr` 전수 grep **0건** (`be/src`·`fe/src`·`packages`) |
| 폴링 선례 | **있다** | [relayPolling.ts](../../../fe/src/features/game-info/lib/relayPolling.ts) — 경기 중 3초. [LiveRelayPanel.tsx:119-160](../../../fe/src/features/game-info/components/LiveRelayPanel.tsx#L119-L160) 이 `setTimeout` 재귀로 돌린다 |
| 소프트 삭제 선례 | **없다** | `deletedAt` 전수 grep **0건.** 이 스키마의 첫 소프트 삭제다 |
| `users.profileImageUrl` | **없다** | 전수 grep **0건.** 설정하는 기능도 없다 → §3-1 |
| 페이지네이션 규약 | `page`/`size` 로 못 박힘 | [api_convention.md §7](../../api_convention.md) |
| 미정의 쿼리 파라미터 | **400 이다** | `forbidNonWhitelisted: true` — [bootstrap.ts:49-53](../../../be/src/bootstrap.ts#L49-L53) |
| BigInt 직렬화 | **전역 자동** | [response.interceptor.ts:16-24](../../../be/src/common/interceptors/response.interceptor.ts#L16-L24) 가 `bigint → string`. DTO 에서 손댈 필요 없다 |
| 모듈 간 import | **금지** | `.dependency-cruiser.cjs` 의 `no-cross-module-import` → §3-2 |
| `resetProjections` | 설계안 그대로 | [handlers/index.ts:86-88](../../../be/src/indexer/handlers/index.ts#L86-L88) → §7-1 |

### 2-1. 라우트 선례 — 다른 리소스 경로를 가진 컨트롤러가 이미 넷이다

```
modules/claims/my-claims.controller.ts             @Controller('users/:userId/claims')
modules/point-transactions/my-point-transactions   @Controller('users/:userId/point-transactions')
modules/point-transactions/my-withdrawals          @Controller('users/:userId/withdrawals')
modules/raffle-events/my-raffle-entries            @Controller('users/:userId/entries')
```

**폴더와 URL 은 별개다.** `claims` 모듈이 `users/...` 경로를 갖고 있어도 `users` 모듈을
import 하지 않는다. 이것이 §3-2 의 해법이 되는 선례다.

---

## 3. 🔴 설계안과 저장소가 다른 곳 — 먼저 읽는다

설계안은 코드 근거가 대체로 정확했다. 아래 넷만 실물과 다르다.

### 3-1. `users.profileImageUrl` 은 존재하지 않는다 → **이번 범위에서 뺀다** (결정됨)

설계안 §9 는 *"프로필 사진을 설정하는 기능은 별개고, 댓글은 `users` 의 칸 하나만 읽는다"*
고 적었다. 그 칸이 **없다.** 설정하는 기능도 없다.

**빼기로 결정했다** (2026-09-17). 기본 아바타만 그린다. 뺀 결과가 작지 않다:

| 설계안에 있던 것 | 빼면 |
|---|---|
| 근황 쿼리의 `JOIN users` | 사라진다 — PK 조회 하나만 남는다 |
| 응답 `snapshot[].profileImageUrl` | 사라진다 → **`snapshot` 자체가 단순해진다**(§3-1-1) |
| FE 의 `patch` 병합 로직 | 사라진다 — "지운 것 제거" 하나만 남는다 |
| 이미지 `lazy`·`onError` 폴백·고정 크기 박스 | 사라진다 |
| 설계안 §2 의 *"바뀐 프로필도 실시간 반영"* | **요구 자체가 없어진다** |

나중에 칼럼이 생기면 응답 필드 하나와 `select` 한 줄을 더하면 된다. 지금 미리 만들면
`CLAUDE.md` §2-2 의 *"예상에 근거한 것은 넣지 않는다"* 에 걸린다.

#### 3-1-1. 그래서 `snapshot` 을 `deletedIds` 로 바꾼다

설계안의 `snapshot` 은 *"최신 50개의 현재 상태"* 라서 `deleted: false` 인 줄까지 전부
돌려준다 — 50줄 × 70바이트 ≈ **3~4KB** 다. 그 형태였던 이유는 **프로필 사진이라는 "값" 을
실어야 했기 때문**이다.

> 🔴 **주기가 1초로 정해지면서(§7-7) 이 단순화의 값어치가 5배로 뛰었다.** 설계안의
> `snapshot` 을 그대로 두었으면 **뷰어 한 명당 3~4KB 를 초당** 내려보내게 된다 — 50명이면
> 초당 200KB 다. `deletedIds` 는 대개 빈 배열이라 사실상 0 이다.

값이 없어지면 남는 정보는 **"지워졌다"** 하나이고, 그건 **되돌아오지 않는 단방향**이다.
그러면 지워진 것의 id 만 주면 충분하다.

```jsonc
// 설계안                                    // 이 계획
"snapshot": [                                "deletedIds": ["1019"]
  { "id": "1019", "deleted": true,  ... },
  { "id": "1021", "deleted": false, ... },   // ← 아무것도 알려주지 않는 줄
  ...48줄 더
]
```

응답이 3~4KB → 대개 **빈 배열**이 되고, *"snapshot 이 변경분이 아니라 전체 상태라서
이름이 오해를 부른다"* 던 설계안의 경고가 통째로 사라진다. **이름이 하는 말과 내용이
같아진다.**

> ⚠️ 이 단순화는 **프로필 사진을 뺀 결과로만 성립한다.** 나중에 프로필을 실시간 반영하려면
> `deletedIds` 로는 부족하고 설계안의 `snapshot` 형태로 되돌아가야 한다. 그때 되돌리라고
> 이 문단을 남긴다.

### 3-2. 🔴 "`betting-events` 에 목록 라우트 1개" 는 depcruise 를 위반한다

설계안 §13 은 *"신설: BE 모듈 `comments` (+ `betting-events` 에 목록 라우트 1개)"* 라고
적었다. 그대로 하면 `betting-events.controller.ts` 가 `modules/comments/` 의 서비스를
import 해야 하는데, 이 규칙이 막는다:

```js
// be/.dependency-cruiser.cjs
{
  name: 'no-cross-module-import',
  comment: '모듈 간 직접 import 금지 — ID로 참조',
  from: { path: '^src/modules/([^/]+)/' },
  to:   { path: '^src/modules/(?!$1)[^/]+/' },
}
```

`pnpm depcruise` 가 즉시 실패한다.

**해법**: 댓글 라우트를 **전부 `comments` 모듈에 둔다.** Nest 의 `@Controller()` 경로는
폴더와 무관하므로 `comments` 폴더 안의 컨트롤러가 `betting-events/:eventId/comments` 를
선언할 수 있다. §2-1 의 네 컨트롤러가 이미 그 모양이다.

```
modules/comments/event-comments.controller.ts   @Controller('betting-events/:eventId/comments')
modules/comments/comments.controller.ts         @Controller('comments')
```

`betting-events` 모듈은 **한 줄도 건드리지 않는다.** 설계안보다 오히려 깔끔하다.

### 3-3. `@Throttle` 을 코드 상수로 두지 않는다 — 저장소 관례는 env 스키마다

설계안 §13 은 *"쓰기 레이트리밋은 `@Throttle(COMMENT_THROTTLE)` **코드 상수**로 둔다.
`@Throttle` 은 환경변수를 무시한다"* 고 적었다. **경고는 맞지만 결론이 반대다.**

[env.schema.ts:19-27](../../../be/src/common/config/env.schema.ts#L19-L27) 이 값을 환경변수로 뺀
이유를 명시한다:

> 🔴 **값을 환경변수로 뺀 이유가 시연이다.** 같은 와이파이를 쓰면 여러 명이 한 공인 IP 로
> 묶인다 — 발표·심사 당일에 상한이 걸리는 것이 가장 나쁜 결과라, 그 자리에서 넉넉히 올릴
> 수 있어야 한다.

`be/.env` **파일**로는 안 먹지만 **셸 환경변수·Compose 는 먹는다**
([env.schema.ts:61-76](../../../be/src/common/config/env.schema.ts#L61-L76)). 코드 상수로 박으면
시연 당일 재빌드 없이는 못 올린다.

**따라서 `THROTTLE_ENV` 에 `THROTTLE_COMMENT_*` 를 더하고 `readThrottleEnv()` 로 읽는다** —
[betting-event-ai.controller.ts:42-51](../../../be/src/modules/betting-events/betting-event-ai.controller.ts#L42-L51)
의 `AI_THROTTLE` 을 그대로 베낀다.

### 3-4. 유저 플로우 표는 `design_priority.md` 가 아니라 `api_convention.md` 에 있다

설계안 §1·§12 가 *"`design_priority.md` 유저 플로우에 자리를 만들어야 한다"* 고 적었다.
`design_priority.md` 에는 **유저 플로우 표가 없다** — 그 문서는 설계 문서 세대 구분과 대체
조항 7종이다. `1.0 ~ 3.1` 표는 [api_convention.md §1](../../api_convention.md) 에 있다.

고칠 곳은 `api_convention.md` 두 군데다 (§5-6). `design_priority.md` 는 §3-4 *"문서 갱신
책임"* 조항이 이 갱신을 요구하는 근거일 뿐, 그 파일 자체는 건드리지 않는다.

### 3-5. 사소한 것 — `PublicEventDetail.tsx` 는 617줄이 아니라 **816줄**이다

설계안 §13 의 숫자가 낡았다. FE 계획서(724)에서 다룬다. 결론은 안 바뀐다 — 패널 하나를
끼우는 변경이라 파일 길이와 무관하다.

### 3-6. 🔴 범위가 늘었다 — 클린봇을 만든다 (설계안 §2 를 뒤집는다)

설계안 §2 는 **금칙어 필터를 안 만든다**고 적었다 — *"오탐이 미탐보다 시끄럽다."*
**2026-09-17 결정으로 만들기로 뒤집혔다.** 조사 결과는 §5-7 에 있다.

설계안 §11 이 남겨 둔 정책 공백 — *"AI 는 예측·추천 표현이 금지인데 사용자 댓글은 막을 게
없다"* — 이 그 자리다. 신고 기능도 관리자 화면도 안 만들기로 했으므로, **막는 자리가
작성 시점 하나뿐**이다.

---

## 4. 무엇을 만드나 — 한눈에

```
be/prisma/schema.prisma                      EventComment 모델 추가 + BettingEvent·User 에 역관계
be/prisma/migrations/<ts>_event_comments/    마이그레이션 (pnpm migrate 가 생성)

be/src/modules/comments/                     ★ 신설
  comments.module.ts
  comments.service.ts                        조회·작성·삭제 전부 여기 (소프트 삭제 필터 단일 지점)
  comments.service.spec.ts
  event-comments.controller.ts               @Controller('betting-events/:eventId/comments')
  comments.controller.ts                     @Controller('comments')          ← DELETE 전용
  dto/
    list-comments.query.dto.ts               size · after · before  (🔴 refresh 없음 §5-3)
    create-comment.request.dto.ts            body
    comment.response.dto.ts                  항목 1건
    comments-page.response.dto.ts            items · deletedIds · totalCount · hasMore
    event-id.param.dto.ts · comment-id.param.dto.ts

be/src/modules/comments/lib/profanity.ts     클린봇 게이트 (korcen 을 감싸는 한 겹)  ← §5-7
be/src/modules/comments/lib/profanity.spec.ts

be/src/app.module.ts                         CommentsModule 등록
be/src/common/config/env.schema.ts           THROTTLE_COMMENT_* (작성) · THROTTLE_COMMENT_POLL_* (조회)  ← §7-7
be/src/common/errors/codes.ts                COMMENT_NOT_FOUND · COMMENT_PROFANITY_DETECTED
be/package.json                              + korcen (Apache-2.0, deps 0)  ← 🔴 승인 필요 §9-5
be/src/indexer/handlers/index.ts             resetProjections 보존 조건에 comments 추가  ← §7-1
be/src/modules/README.md                     comments 절 추가
be/.env.example                              THROTTLE_COMMENT_* 주석

be/test/event-comments.e2e-spec.ts           ★ 신설
be/test/replay.integration-spec.ts           "댓글만 달린 이벤트는 replay 후에도 남는다" 추가

docs/api_convention.md                       §1 표에 1.3 댓글 · §7 에 커서 예외
```

---

## 5. 파일별로 무엇을 하나

### 5-1. 스키마 — 테이블 하나, 인덱스 하나

```prisma
model EventComment {
  id      BigInt @id @default(autoincrement())
  eventId BigInt
  userId  BigInt
  body    String @db.VarChar(200)

  // 🔴 이 스키마의 첫 소프트 삭제다. 신고 기능이 없어 문제 댓글을 나중에 확인할 방법이
  // DB 뿐이라 물리 삭제하지 않는다.
  //
  // ⚠️ 이 칸을 보는 경로가 갈린다 — 목록·댓글 수는 `IS NULL` 로 거르고, 폴링의 근황
  // 조회만 **거르지 않는다.** 거기서 걸러 버리면 "지워졌다" 를 알려줄 방법이 사라진다.
  // 그래서 조회를 `comments.service.ts` 한 곳으로 묶는다.
  deletedAt DateTime? @db.Timestamptz(3)
  createdAt DateTime  @default(now()) @db.Timestamptz(3)

  // 🔴 **두 관계의 onDelete 가 갈린다. 실수로 맞추면 안 된다.**
  //
  // 이벤트: 기본값 Restrict. 댓글이 붙은 이벤트는 지워지면 안 된다 — §7-1 이 인덱서의
  // resetProjections 에서 그 삭제를 막는 근거와 같은 판단이다.
  event BettingEvent @relation(fields: [eventId], references: [id])

  // 사용자: **Cascade.** 사용자 없이 댓글만 남는 상태에 의미가 없고, 무엇보다
  // **e2e 42개 파일이 `prisma.user.deleteMany` 로 사용자를 직접 지운다.** Restrict 면
  // 댓글을 만든 스펙이 전부 FK 위반으로 깨진다 — `UserConsent` 가 정확히 같은 이유로
  // Cascade 다(그 모델 주석 ②).
  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  // 목록·커서 조회. id 가 BIGSERIAL 이라 id DESC 가 곧 최신순이다.
  @@index([eventId, id(sort: Desc)])
  @@map("event_comments")
}
```

`updatedAt` 을 두지 않는다 — 수정 기능이 없다.

#### 🔴 `onDelete` 를 안 쓰면 e2e 가 깨진다 — 첫 회독에서 놓쳤던 항목

처음에는 *"둘 다 기본값 `Restrict` 로 둔다"* 고 적었다. **틀렸다.**
`UserConsent` 모델 주석이 이 함정을 이미 적어 두었다:

> ② Prisma 의 필수 관계 기본값은 `Restrict` 인데, **e2e 41개 파일이 `prisma.user.deleteMany`
> 로 사용자를 직접 지운다.** 기본값이면 **가입 API 를 태운 스펙이 FK 위반으로 깨진다** —
> 지금은 3개지만 가입 API 를 쓰는 스펙이 생길 때마다 같은 함정을 다시 만난다.

지금 세어 보니 **42개**다. 댓글은 그 주석이 예고한 *"같은 함정을 다시 만나는"* 경우다.

> ⚠️ **`onDelete: Cascade` 가 이 저장소에서 세 번째 사용이 된다** (`UserConsent.user` ·
> `AiContent.game` 의 `Restrict` 에 이어). 관례에서 벗어나는 자리라 스키마 주석에 근거를
> 남긴다 — `UserConsent` 가 그렇게 해 두었고 같은 형식을 따른다.

**`user` 만 Cascade 이고 `event` 는 Restrict 다.** 한쪽만 보고 둘 다 맞추면 §7-1 의 replay
보호가 무너지거나(둘 다 Cascade) e2e 가 깨진다(둘 다 Restrict).

`BettingEvent` 와 `User` 에 역관계 한 줄씩 추가 (`comments EventComment[]`).

### 5-2. 라우트 셋

```
GET    /api/v1/betting-events/{eventId}/comments   @OptionalAuth   읽기 공개
POST   /api/v1/betting-events/{eventId}/comments                   로그인 필수 · @Throttle
DELETE /api/v1/comments/{commentId}                                본인만
```

삭제가 최상위인 이유는 댓글 id 가 전역 유일해서다 — 경로에 `eventId` 를 끼울 이유가 없다.
베팅·수령이 최상위로 나간 것과 같은 판단이다 ([api_convention §1](../../api_convention.md) 정정 문단).

#### 🔴 `@OptionalAuth()` 는 **클래스가 아니라 GET 메서드에** 붙인다

`BettingEventsController` 는 **모든 라우트가 읽기**라 클래스 단위로 붙였다. 여기는
`POST`·`DELETE` 가 섞여 있고, 전역 `JwtAuthGuard` 의 기본값이 *"인증 필요"* 다. 클래스에
붙이면 **작성과 삭제까지 비로그인에 열린다.**

```ts
@ApiTags('comments')
@ApiBearerAuth()                                     // ← 클래스 단위. ② 참고
@Controller('betting-events/:eventId/comments')
export class EventCommentsController {
  @Get()
  @OptionalAuth()                                    // ← 여기만
  @Throttle(COMMENT_POLL_THROTTLE)                   // 1초 폴링이 전역 120/분을 넘는다 (§7-7)
  list(@MaybeCurrentUser() user: AuthenticatedUser | null, ...) {}

  @Post()
  @Throttle(COMMENT_THROTTLE)                        // 작성은 사람이 누른다. 20/분
  create(@CurrentUser() user: AuthenticatedUser, ...) {}   // 가드 기본값이 지킨다
}
```

🔴 **조회에도 `@Throttle` 이 붙는다.** 읽기 경로에 레이트리밋을 얹는 것이 어색해 보이지만,
1초 폴링은 전역 상한(분당 120)을 **두 명이면 넘긴다**(§7-7). 빠뜨리면 시연장에서 429 다.

`optional-auth.decorator.ts` 의 예시 자체가 메서드 단위다.

**② 🔴 `@ApiBearerAuth()` 를 같이 붙인다. 모순이 아니다.** *"토큰이 필요하다"* 가 아니라
문서에 대고 *"이 요청은 토큰을 받을 수 있다"* 고 말하는 것이다. 없으면 **Swagger UI 가 이
경로에만 `Authorization` 을 안 싣고**, `mine` 이 **조용히 늘 `false`** 로 보인다.
S15P21A503-634 에서 `myBetPlaced`·`myBet` 이 실제로 그래서 오래 비어 있었고 아무도 몰랐다
([betting-events.controller.ts:36-47](../../../be/src/modules/betting-events/betting-events.controller.ts#L36-L47)).

**③ 잘못된 토큰은 익명이 아니라 401 이다** (S15P21A503-554). 그대로 둔다.

### 5-3. 조회 파라미터 — 한 엔드포인트가 세 모드를 겸한다

| 요청 | 뜻 | 응답에 실리는 것 |
|---|---|---|
| `?size=20` | 최초 진입 · 재개 | `items` · `totalCount` · `hasMore` |
| `?after=<id>` | **폴링** | `items` · `deletedIds` · `totalCount` |
| `?before=<id>&size=20` | "이전 댓글 더 보기" | `items` · `totalCount` · `hasMore` |

파라미터는 **`size` · `after` · `before` 셋뿐이고**, 모드는 `after`/`before` 의 **유무만으로**
결정된다.

#### 🔴 설계안의 `refresh` 파라미터를 없앤다 — 두 가지 이유

**① 저장소가 불린 쿼리 파라미터를 거부한다.** `list-betting-events.query.dto.ts:53-55` 가
`mine` 필터를 설계하며 근거를 남겼다:

> `betPlaced=true|false` 같은 boolean 이 아니라 문자열 열거인 이유는 **쿼리스트링에 boolean
> 이 없어서**다. `true`/`1`/`yes` 중 무엇을 참으로 볼지 변환 규칙을 따로 얹어야 하고, 값이
> 셋으로 늘 때 타입을 바꿔야 한다.

설계안의 `?refresh=1` 이 정확히 그 모양이다. **저장소에 불린 쿼리 파라미터가 하나도 없다**
(전수 확인).

**② 그런데 애초에 필요가 없다.** `after` 를 쓰는 곳은 폴링뿐이고, 폴링이 아닌 곳은 `after`
를 안 쓴다. **`after` 의 존재 자체가 "폴링이다" 를 뜻한다** — `refresh` 는 같은 말을 두 번
하는 것이다.

설계안이 `refresh=0` 을 둔 이유는 *"쿼리를 셋에서 둘로 줄인다"* 였는데, `deletedIds` 는
어차피 같은 조회에 얹히므로(§5-5) 아낄 쿼리가 없다.

**파라미터 하나와 그 변환 규칙, DTO 필드, 문서 한 줄이 통째로 사라진다.**

---

`hasMore` 는 **폴링 응답에 싣지 않는다** — 과거 방향 정보라 폴링과 무관하고, 값이 있으면
프론트가 "이걸 써야 하나" 하고 헷갈린다.
`totalCount` 는 **반대로 전 모드에 싣는다** — 헤더의 "댓글 42개" 는 어느 모드에서든 최신이어야 한다.

**`size` 는 다른 목록과 같은 값을 쓴다** — `DEFAULT_SIZE = 20` · `MAX_SIZE = 100`.
저장소는 이 두 상수를 **모듈마다 따로 선언한다** (`betting-events`·`claims`·
`point-transactions`·`raffle-events`·`users` 다섯이 각자 갖고 있다). 모듈 간 import 가
막혀 있어서다(§3-2). `comments` 도 `dto/list-comments.query.dto.ts` 에 자기 것을 둔다.

> ⚠️ `forbidNonWhitelisted: true` 라 DTO 에 없는 파라미터는 **400** 이다. `after`·`before`
> 를 반드시 DTO 에 선언한다. 반대로 오타를 낸 클라이언트는 조용히 기본값으로 도는 대신
> 즉시 드러난다 — 이 설정의 의도대로다. **없앤 `refresh` 를 보내면 400 이 된다**(FE 가
> 보낼 일이 없지만, 설계안을 보고 구현하면 그렇게 된다).

**`after` 와 `before` 를 동시에 주면 400 으로 막는다.** 둘 다 받으면 "새 것" 과 "옛 것" 을
한 번에 묻는 것이라 정렬·`hasMore` 의미가 모호해진다. 막는 쪽이 싸다.

### 5-4. 응답

봉투(`api_convention` §3)는 인터셉터가 자동으로 씌운다. `data` 안의 모양만 정한다.

```json
{ "items": [
    { "id": "1025",
      "author": { "userId": "7", "nickname": "타이거즈팬" },
      "body": "지금 들어왔는데 분위기 어때요",
      "createdAt": "2026-09-17T09:14:22.000Z",
      "mine": false }
  ],
  "deletedIds": ["1019"],
  "totalCount": 42,
  "hasMore": true }
```

| 필드 | 뜻 |
|---|---|
| `items[].id` | 문자열 (`api_convention` §5 — ID 는 문자열). 인터셉터가 자동 변환한다 |
| `items[].author` | **`nickname` 과 `userId` 만.** 🔴 `walletAddress` 가 나가면 누구나 그 사람의 온체인 베팅 내역 전부를 추적할 수 있다 |
| `items[].mine` | 삭제 버튼 노출 판정용. 비로그인이면 전부 `false`. 🔴 판정 타입은 §7-3 |
| `deletedIds` | 최신 50개 중 지워진 것의 id. 폴링 응답에만, 대개 빈 배열 (§3-1-1) |
| `totalCount` | 살아 있는 댓글 수. **전 모드에 실린다** |
| `hasMore` | 과거 방향으로 더 있는지 → "더 보기" 노출 여부 |

> **`totalCount` 를 매번 세는 이유**: 프론트가 증감시키면 **50개 밖에서 지워진 것을 영영 못
> 봐서** 숫자가 조용히 틀어진다. 실제보다 커진 채 남고 아무도 모른다. 매번 세면 틀릴 일이
> 없고, 대가는 인덱스를 타는 `COUNT` 하나다.

> **필드 이름이 `totalElements` 가 아닌 이유**: `api_convention` §7 의 `totalElements` ·
> `totalPages` 는 **페이지 응답의 짝**이다. 여기는 페이지가 없어 `totalPages` 도 없다.
> 짝 중 하나만 같은 이름으로 쓰면 "페이지 응답인가" 하고 오해를 부른다. §7 에 커서 예외를
> 적을 때 이 이름도 함께 적는다.

### 5-5. 쿼리 — 인덱스 하나로 넷을 다 탄다

**최초 진입 · 더 보기**

```sql
SELECT ... FROM event_comments
WHERE "eventId" = $1 AND "deletedAt" IS NULL
  -- 더 보기일 때만: AND id < $2
ORDER BY id DESC
LIMIT 21;   -- 20개만 주고, 21번째가 있었는지로 hasMore 를 판정한다
```

> `hasMore` 를 `items.length < size` 로 추론하면 **경계에서 한 번 어긋난다** — 남은 게 정확히
> 20개면 버튼이 그대로 있고, 눌렀을 때 0개가 온다. `LIMIT size + 1` 이 정확하다.

**폴링 — 새 댓글**

```sql
SELECT ... FROM event_comments
WHERE "eventId" = $1 AND id > $2 AND "deletedAt" IS NULL
ORDER BY id DESC LIMIT 50;
```

**폴링 — 지워진 것** (`after` 가 있을 때만)

```sql
SELECT id, "deletedAt" FROM event_comments
WHERE "eventId" = $1            -- ← deletedAt 조건이 없다
ORDER BY id DESC LIMIT 50;
```

앱에서 `deletedAt !== null` 인 것의 id 만 골라 `deletedIds` 로 싣는다.

#### 🔴 `WHERE deletedAt IS NOT NULL` 로 쓰면 안 된다 — 1초 폴링에서 아프다

*"지워진 것만 달라"* 가 더 직관적이라 그렇게 쓰기 쉽다. **인덱스가 못 받는다.**

인덱스는 `(eventId, id DESC)` 하나다. `deletedAt` 은 인덱스에 없으므로 **후처리 필터**다.
지워진 댓글이 드물면(정상이다) 50개를 채우려고 **그 이벤트의 댓글을 처음부터 끝까지 훑는다.**

| 이벤트의 댓글 | 지워진 것 | `IS NOT NULL` 이 읽는 행 | 위 쿼리가 읽는 행 |
|---|---|---|---|
| 1,000개 | 3개 | **1,000** (다 훑고 3개 반환) | **50** |
| 1,000개 | 0개 | **1,000** | **50** |

**지워진 것이 없을수록 더 비싸다** — 가장 흔한 경우가 가장 나쁘다. 5초 폴링이면 묻혔겠지만
**1초 폴링 × 뷰어 수**면 드러난다(§7-7).

위 쿼리는 `eventId` 로 좁히고 `id DESC` 로 **정확히 50행만** 읽고 멈춘다. 인덱스가
`ORDER BY` 까지 그대로 받는다.

> **응답 페이로드는 그대로 작다.** 50행을 *읽는* 것과 50행을 *내려보내는* 것은 다르다.
> 설계안이 50줄을 전부 실어 보낸 것을 §3-1-1 이 `deletedIds` 로 줄였고, 그 이득은 유지된다.
> **읽기는 설계안 방식, 응답은 줄인 방식** — 둘의 좋은 쪽만 취한다.

🔴 **이 쿼리만 유일하게 `deletedAt` 으로 거르지 않는다.** 실수로 `IS NULL` 을 넣으면 삭제
반영이 **조용히** 멈춘다 — 오류가 없어서 아무도 모른다. 반대로 댓글 수 쿼리에서 그 필터를
빠뜨리면 지운 댓글까지 세어 숫자가 부푼다. **이것이 조회를 서비스 한 곳으로 묶는 이유다.**

> ⚠️ **한계는 그대로다.** 화면 상위 50개 중 지워진 것이 51번째 이후로 밀리면 못 알려 준다.
> 그 조건은 "그 이벤트에 최근 댓글 50개 밖에서 삭제가 일어남" 이고, 다음 새로고침이
> 정리한다 — 실시간성을 잃는 것이지 틀린 값이 남는 것은 아니다.

**댓글 수 (전 모드)**

```sql
SELECT COUNT(*) FROM event_comments WHERE "eventId" = $1 AND "deletedAt" IS NULL;
```

> 목록 쿼리에 `COUNT(*) OVER()` 로 합칠 수도 있지만, 그러면 **목록 쿼리가 `LIMIT` 로 일찍
> 끝내지 못하고** 조건에 맞는 행을 전부 훑는다. 비용이 옮겨갈 뿐이라 따로 두는 편이 읽기도 쉽다.

폴링 한 번에 쿼리 **셋**(새 댓글 · 지워진 것 · 댓글 수). 최초·"이전 댓글 더 보기" 는 **둘**(목록 · 댓글 수).

### 5-6. 문서 갱신 — 완료 기준에 들어 있다

**`docs/api_convention.md` §1 표**에 한 줄:

```
| 1.3 댓글 ‡ | `GET`·`POST /betting-events/{id}/comments` · `DELETE /comments/{commentId}` |
```

**같은 문서 §7 에 커서 예외**를 적는다. 안 적으면 다음 사람이 "여기만 왜 다르지" 하고
되돌린다. 요지:

> 베팅 이벤트 댓글은 `page`/`size` 를 쓰지 않는다. **새 항목이 계속 앞에 꽂히는 목록**이라
> offset 이 어긋난다 — 1페이지 `[C10 C9 C8]` 을 읽는 사이 `C11` 이 달리면 2페이지가
> `skip 3 → [C8 C7 C6]` 이 되어 `C8` 을 두 번 본다. 대신 id 커서(`after`/`before`)를 쓴다.
> `id` 는 BIGSERIAL 이라 단조 증가하고 `createdAt` 과 달리 **동시 삽입에도 동률이 없다.**
> 응답의 개수 필드도 `totalElements`/`totalPages` 가 아니라 `totalCount`/`hasMore` 다.

**`be/src/modules/README.md`** 에 `comments` 절을 추가한다. [readme-routes.spec.ts](../../../be/src/modules/readme-routes.spec.ts)
가 **문서에 적힌 경로가 실재하는지** 검사하므로 경로를 정확히 적는다 (반대 방향은 안 본다).

### 5-7. 🔴 클린봇 — 무엇을 쓰고 왜 그것인가

#### 조사한 넷

2026-09-17 웹 조사. 이 프로젝트의 제약(3주 남음 · 한국어 · 새 인프라 없음 · 다른 파트
폴더를 안 건드림)으로 걸렀다.

| 안 | 방식 | 결과 |
|---|---|---|
| **A. `korcen` (npm)** | 한국어 사전·키워드 기반 | ✅ **채택** |
| B. OpenAI Moderation API | 원격 분류 모델 | ⚠️ 보류 — 전제 확인 필요 |
| C. Google Perspective API | 원격 분류 모델 | ❌ **탈락 — 서비스가 종료된다** |
| D. 한국어 전용 ML 모델 | AI 서버에 직접 추론 | ❌ 탈락 — 범위 초과 |

#### ❌ C 가 탈락한 이유 — 프로젝트보다 먼저 끝난다

Perspective API 는 한국어 `TOXICITY` 를 지원하고 무료라 1순위 후보였다. 그런데
**2026-12-31 에 서비스가 종료된다.** 증량 쿼터 신청은 이미 2026년 2월에 마감됐고, Google 이
**마이그레이션 지원을 제공하지 않는다**고 명시했다. 지금이 2026-09 이므로 붙이는 순간부터
3개월짜리다. 검토 대상에서 뺀다.

#### ❌ D 가 탈락한 이유 — 다른 파트 폴더이고 무겁다

`kor_unsmile` · `KcELECTRA` 같은 한국어 전용 모델이 정확도는 가장 높다. 하지만
**모델 가중치 + 추론 인프라**가 필요하고, 그게 들어갈 자리는 `ai/` — **다른 파트의
영역이다** (`CLAUDE.md` §3). 이 티켓에서 건드릴 수 없다.

#### ⚠️ B 를 보류한 이유 — 🔴 전제가 확인되지 않았다

OpenAI Moderation(`omni-moderation-latest`)은 **무료**이고 다국어다. 그리고 이 저장소에는
이미 OpenAI SDK 경로가 있다 — `ai/server/pyproject.toml` 이 `openai>=2,<3` 을 쓴다.

**그런데 직접 OpenAI 를 부르지 않는다.** `ai/server/src/kbo_ai_server/config.py` 를 보면:

```python
GMS_OPENAI_BASE_URL = "https://gms.ssafy.io/gmsapi/api.openai.com/v1"
gms_api_key: str | None = None
gms_model: str = "gpt-4.1-mini"
```

**SSAFY 의 GMS 프록시**를 경유한다. 여기서 두 가지가 확인되지 않는다:

1. **GMS 가 `/v1/moderations` 를 중계하는가.** 경로 모양(`gmsapi/api.openai.com/v1`)은 범용
   패스스루처럼 보이지만, 키가 chat completions 로만 스코프돼 있을 수 있다.
   **키 없이는 여기서 확인할 방법이 없다.**
2. **한국어 정확도.** OpenAI 가 공개한 다국어 벤치마크 40개 언어에 **한국어가 명시돼 있지
   않다.** 한국어 욕설은 우회 표기(`ㅅㅂ`·`시1발`·자모 분리)가 심해서, 영어권 모델이 잘하는
   부류가 아니다.

그리고 붙이면 **댓글 작성이 외부 호출에 묶인다** — GMS 가 느리거나 죽으면 댓글이 안 써진다.
지금 GMS 를 쓰는 곳은 AI 정보(사전 브리핑·질의응답)뿐이고 **그쪽은 실패해도 패널 하나가
접히면 그만**이다 (`fallback-ai.adapter.ts` 가 그 역할이다). 댓글 작성은 그 성질이 아니다.

> **B 는 버리는 게 아니라 2단으로 남긴다.** A 가 1차 게이트로 돌고, 실사용에서 미탐이
> 거슬리면 그때 **GMS 가 `/v1/moderations` 를 중계하는지 5분 스파이크**로 확인하고 2차
> 게이트로 얹는다. A 를 통과한 것만 태우면 호출량도 적다. 순서가 반대면 안 된다 — 확인되지
> 않은 전제 위에 댓글 작성 경로를 올리는 것이기 때문이다.

#### ✅ A 를 고른 이유

```
npm i korcen
```

| 항목 | 값 | 확인 |
|---|---|---|
| 라이선스 | Apache-2.0 | npm 레지스트리 |
| 의존성 | **0개** | `dependencies: null` |
| 타입 | `dist/index.d.ts` **동봉** | TS strict 저장소에 그대로 맞는다 |
| 크기 | 670KB (대부분 사전) | **BE 전용. FE 번들에 넣지 않는다** |
| 최근 배포 | 2025-05-13 (`1.0.1`) | ⚠️ 16개월 전 |
| 월 다운로드 | 약 5,250 | 작지만 버려진 패키지는 아니다 |
| API | `check(text)` | README 예시는 `const { check } = require('korcen')` · `check("content")` |

⚠️ **`check()` 의 정확한 반환 타입은 설치해 봐야 안다.** README 가 반환값을 명시하지 않는다.
동봉된 `dist/index.d.ts` 가 정본이므로 **설치 직후 그것부터 읽고**, `lib/profanity.ts` 의
시그니처를 `(text: string) => boolean` 으로 고정한다(§7-5). 비동기이거나 상세 결과를
돌려주더라도 **감싸는 쪽에서 불린로 좁힌다** — 바깥이 그 모양을 알 이유가 없다.

**결정적인 이유는 저장소에 같은 모양의 선례가 이미 있다는 것이다.**
`ai/server/src/kbo_ai_server/guardrails/prediction_filter.py` 가 정규식 목록 +
`assert_no_banned_prediction_language(text)` 로 **AI 출력**을 막는다. 클린봇은 그것의
**사용자 입력판**이고, 같은 판단·같은 모양이다.

- 새 인프라 0 · 외부 호출 0 · 지연 0 · 비용 0
- GMS 가 죽어도 댓글은 써진다
- 사전 기반이라 **왜 걸렸는지 설명 가능**하다. 원격 모델은 점수만 온다

⚠️ **약점을 숨기지 않는다.** 사전·키워드 기반이라 **처음 보는 우회 표기를 못 잡는다**
(미탐). 반대로 정상 단어가 걸릴 수도 있다(오탐) — 설계안 §2 가 안 만들기로 했던 바로 그
이유다. **그래서 걸린 내용을 로그로 남겨 실제 오탐·미탐을 센다**(아래).

#### 어디서 도는가 — BE 의 `POST` 핸들러 한 곳

```ts
// comments.service.ts · create()
if (containsProfanity(body)) {
  throw new AppException(
    ERROR_CODES.COMMENT_PROFANITY_DETECTED,
    HttpStatus.BAD_REQUEST,
    '부적절한 표현이 포함되어 있습니다.',
  );
}
```

🔴 **`BadRequestException` 이 아니라 `AppException` 이다.** 저장소의 서비스가 던지는 예외를
세어 보면 **`AppException` 52회, Nest 기본 예외 0회**다. Nest 기본 예외는 `{ statusCode,
message }` 를 던지는데 이 저장소의 오류 계약은 `{ success, error: { code, message, requestId } }`
봉투이고 **FE 가 `error.code` 로 분기한다** — 기본 예외를 쓰면 이 경로만 모양이 달라져
화면이 *"알 수 없는 오류"* 로 떨어진다. `app-throttler.guard.ts` 가 같은 이유를 적어 두었다.

🔴 **FE 에서 검사하지 않는다.** 브라우저 검사는 API 를 직접 부르면 끝이다. FE 에 넣으면
670KB 를 번들에 싣고 우회 가능한 검사를 하나 더 갖는 것뿐이다.
**막는 자리는 서버 한 곳이고, FE 는 400 을 받아 문구를 그린다.**

#### 사용자에게 보이는 것 — 작성 시점 거절 (결정됨 · 2026-09-17)

`POST` 가 **400 `COMMENT_PROFANITY_DETECTED`** 를 낸다. **DB 에 애초에 안 들어간다.**

| 이 방식이 안 건드리는 것 |
|---|
| 목록 쿼리 — 걸린 댓글이 존재하지 않는다 |
| `deletedIds` — 삭제와 무관하다 |
| `totalCount` — 셀 행이 없다 |
| 스키마 — `blindedAt` 같은 칸이 필요 없다 |

네이버 클린봇식 "저장하되 가림" 은 위 넷이 전부 갈라진다. 우리 규모에서 그 값은 없다.

#### 로그 — 🔴 **걸린 본문을 남긴다.** 안 남기면 오탐을 판단할 수 없다

처음에는 *"본문은 남기지 않고 길이와 사용자 id 만 남긴다"* 고 적었다. **자기모순이었다** —
로그를 남기는 목적이 *"오탐이 많은지"* 를 판단하는 것인데, **어떤 문장이 걸렸는지 모르면
그 판단을 할 수 없다.** 길이만 봐서는 "12자짜리가 걸렸다" 외에 알 수 있는 것이 없다.

```
[WARN] comment blocked by profanity filter: "오늘 개잘하네"
```

| 남긴다 | 안 남긴다 |
|---|---|
| **걸린 본문** — 이것이 로그의 존재 이유다 | **`userId`** — 누가 욕했는지 추적하는 것은 목적이 아니다 |
| 이벤트 id (어느 경기에서 잦은지) | |

**본문을 남기는 것이 부담이 적은 이유**: 이 텍스트는 **작성자가 공개 게시하려던 글**이다.
통과했으면 누구나 읽었을 문장이라 비밀이 아니다. 반대로 `userId` 를 함께 남기면 *"누가 무슨
욕을 했는지"* 대장이 되므로 **그쪽을 뺀다.**

목적은 하나다 — *"막상 써 보니 오탐이 너무 많다"* 를 감이 아니라 **실제 문장으로** 판단하는
것. 근거 없이 도입한 필터는 근거 없이 유지된다. §6-10 의 오탐 테스트가 배포 전 방어선이고,
이 로그가 배포 후 방어선이다.

---

## 6. 검증 — 단계 → 확인 방법

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 스키마 추가 | `pnpm migrate` → `pnpm generate` **순서대로**. `event_comments` 테이블과 인덱스가 생겼는지 |
| 2 | 서비스 조회 3모드 | `comments.service.spec.ts` — 최초·`after`·`before` 가 각각 맞는 `where`/`orderBy`/`take` 를 만드는지 |
| 3 | `hasMore` 경계 | 남은 게 정확히 `size` 개일 때 `hasMore: false` 인지 (`LIMIT size+1` 이 맞는지) |
| 4 | 삭제 필터 분기 | 지워진 댓글이 **목록과 `totalCount` 에서는 빠지고 `deletedIds` 에만 나오는지** |
| 5 | 권한 | e2e: 비로그인 `GET` **200** · 비로그인 `POST` **401** · 남의 댓글 `DELETE` **403** · 없는 댓글 **404** |
| 6 | `mine` 판정 | e2e: 토큰을 실은 `GET` 에서 내 댓글만 `mine: true`. 비로그인은 전부 `false` |
| 7 | 파라미터 검증 | `?after=1&before=2` → **400**. 미정의 파라미터(`refresh` 포함) → **400**. `size > 100` → **400** |
| 8 | 본문 검증 | 빈 문자열·공백만·201자 → **400** |
| 9 | 클린봇 차단 | `profanity.spec.ts` — 대표 욕설이 걸리는지. e2e: 걸린 `POST` → **400 `COMMENT_PROFANITY_DETECTED`** 이고 **DB 에 행이 안 생기는지** |
| 10 | 🔴 클린봇 오탐 | `profanity.spec.ts` — **정상 응원 문구가 안 걸리는지.** 야구 맥락 문장을 20개쯤 넣는다 ("오늘 개잘하네", "미친 수비", "역대급 경기") — **속어지만 욕설이 아닌 표현이 이 도메인에 많다** |
| 11 | 🔴 replay | `be/test/replay.integration-spec.ts` — *"댓글만 달린 이벤트는 replay 후에도 남는다"* (§7-1) |
| 11-b | 🔴 **레이트리밋** | ⚠️ **e2e 로는 검증되지 않는다** — 아래 |
| 11-c | 🔴 **사용자 삭제** | e2e: 댓글을 만든 뒤 `prisma.user.deleteMany` 가 **FK 위반 없이 통과**하는지 (§5-1 Cascade). 안 하면 42개 스펙의 정리 패턴을 그대로 밟는다 |
| 11-d | 삭제 조회 쿼리 | 지워진 댓글이 **0개인** 이벤트에 댓글 1,000개를 넣고 폴링 응답 시간이 수 ms 인지 (§5-5 — `IS NOT NULL` 로 잘못 쓰면 여기서 드러난다) |
| 12 | 모듈 경계 | `pnpm depcruise` — `comments` 가 다른 모듈을 import 하지 않는지 (§3-2) |
| 13 | 문서 | `pnpm test` 안의 `readme-routes.spec.ts` 통과 |
| 14 | MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** |

> **10번이 이 티켓에서 가장 중요한 검증이다.** 설계안이 금칙어 필터를 안 만들기로 했던
> 이유가 정확히 오탐이고, 야구 응원 어휘는 일상 대화보다 거칠다. 통과 못 하면 **차단 대신
> 로그만 남기는 쪽으로 후퇴하는 것이 맞다** — 그 판단을 §5-7 의 로그가 뒷받침한다.

### 🔴 11-b 를 e2e 로 쓰면 안 되는 이유 — 테스트 환경이 상한을 꺼 놓았다

처음에는 *"e2e 로 분당 60회 이상 불러 429 가 안 나는지 본다"* 고 적었다. **그 테스트는
무조건 통과한다 — 아무것도 검증하지 못한다.**

```bash
# be/.env.test:54
THROTTLE_DEFAULT_LIMIT=100000
```

테스트 환경이 상한을 **10만**으로 올려 둔다. `@Throttle` 을 아예 안 붙여도 통과한다.
그래야 하는 이유도 분명하다 — `app.module.ts` 주석이 적었듯 *"`auth`(10회/분)를 별도
묶음으로 두었더니 조회를 포함한 전 경로가 10회/분이 되어 **e2e 175건이 429 로 깨졌다**"*.

그리고 **레이트리밋 e2e 자체가 위험하다.** 스로틀러 카운터는 IP 기준 인메모리이고 같은
프로세스를 공유하므로, 일부러 상한을 채우는 스펙은 **같이 도는 다른 스펙을 429 로 떨어뜨린다.**

**그래서 이렇게 검증한다:**

| 무엇 | 어떻게 |
|---|---|
| 상한 **값**이 충분한가 | `env.schema.spec` 류 단위 테스트 — `readThrottleEnv().THROTTLE_COMMENT_POLL_LIMIT >= 400` |
| 데코레이터가 **붙어 있는가** | 컨트롤러 단위 테스트에서 `Reflect.getMetadata` 로 확인 (값이 아니라 존재) |
| 실제로 **안 걸리는가** | 🔴 **로컬에서 `be/.env` 기본값으로 띄우고 손으로** — 모달을 2분 열어 두고 429 가 안 나는지. `.env.test` 가 아닌 환경에서만 의미가 있다 |

세 번째가 진짜 검증이고 **자동화되지 않는다.** 결과 문서에 "수동으로 확인함" 을 적는다.

---

## 7. 함정과 대응

### 7-1. 🔴 `resetProjections` 의 FK — 잊으면 로컬 replay 가 통째로 죽는다

**착수를 막는 항목은 아니다.** 고치는 것은 `where` 절 한 줄이고 설계가 바뀌지 않는다.
다만 **잊으면 에러 메시지만 봐서는 댓글 때문인 줄 모른다.**

[be/src/indexer/handlers/index.ts:86-88](../../../be/src/indexer/handlers/index.ts#L86-L88):

```ts
// 재구축 불가한 데이터가 붙지 않은 행만 지운다. 참여 없는 낡은 행은 여전히 걷힌다.
await tx.bettingEvent.deleteMany({
  where: { bets: { none: {} }, aiContents: { none: {} } },
});
```

여기 걸리는 이벤트에 댓글이 FK 로 붙어 있으면 FK 위반으로 **replay 트랜잭션 전체가
롤백된다.** 댓글이 안 되는 게 아니라 **replay 가 아예 안 돈다.**

**얼마나 자주 걸리나** — 조건 셋을 다 만족해야 한다:

| 조건 | 실제 의미 |
|---|---|
| `bets: { none: {} }` | 아무도 베팅을 **시도조차** 안 함. 시도했다 거절돼도 `QUEUED` 행이 남아 보호된다 |
| `aiContents: { none: {} }` | 정산 후 복기가 아직 없음. 사전 정보는 `eventId` 를 안 채우므로 브리핑이 있어도 이 조건은 참이다 |
| 댓글이 하나라도 있음 | — |

위험 구간이 **"이벤트 생성 ~ 정산 복기 생성"** 사이로 한정된다.

| 환경 | 빈도 | 왜 |
|---|---|---|
| 운영 | 낮음 | 아무도 시도조차 안 한 경기에 댓글만 달려야 한다 |
| **로컬 · 개발** | **높음** | 시드 이벤트에 댓글만 달아 테스트하는 게 기본 흐름이고, **replay 를 제일 자주 돌리는 곳이 여기다** |

**해법** — 보존 조건에 한 줄:

```ts
where: { bets: { none: {} }, aiContents: { none: {} }, comments: { none: {} } },
```

그 자리 원칙이 이미 *"재구축 불가한 데이터가 붙지 않은 행만 지운다"* 다. 댓글은 사용자가
쓴 것이고 체인 로그에 대응물이 없으니 정확히 그 부류다.

> ⚠️ **ADR-0011 이 이 함수를 건드리려면 자기를 먼저 갱신하라고 못 박았다.** 이건 삭제 목록을
> 넓히는 게 아니라 보존 조건을 더하는 거라 방향이 반대지만, 같은 함수라 각주는 남긴다.

> **재조직(reorg) 경로는 문제 없다.** `be/src/reorg/reorg.service.ts` 에 `deleteMany` 가
> 없고 `pointTransaction`·`bet` 을 update 만 한다.

**부수 효과**: `resetProjections` 가 보존하는 행이 늘어난다 → **replay 후 남는 이벤트가
많아진다.** 의도한 것이고 `ResetSummary.keptEventIds` 에 그대로 드러난다.

### 7-2. 소프트 삭제 필터를 빠뜨리는 것이 곧 유출이다

이 스키마의 첫 소프트 삭제다. 선례가 없어서 **"어디에 필터를 넣어야 하는지" 를 알려 줄
코드가 없다.** 조회를 `comments.service.ts` 한 곳으로 묶고, 각 쿼리 위에 **왜 필터가
있는지/없는지**를 주석으로 남긴다. §5-5 의 세 쿼리가 전부 다르다.

### 7-3. 🔴 `mine` 판정 — 닉네임이 아니라 id 이고, **두 id 의 타입이 다르다**

닉네임은 `@unique` 지만 바뀔 수 있다. id 로 비교한다. 그런데 타입이 갈린다:

| | 타입 | 출처 |
|---|---|---|
| `AuthenticatedUser.userId` | **`string`** | `common/auth/authenticated-user.ts` — *"사용자 식별자(`users.id` 문자열)"* |
| `EventComment.userId` | **`bigint`** | Prisma 가 `BigInt` 칸을 그렇게 준다 |

```ts
mine: user !== null && BigInt(user.userId) === comment.userId
```

TS strict 가 `string === bigint` 를 컴파일 오류로 잡아 주므로 **조용히 틀리지는 않는다.**
다만 급하게 `String(comment.userId) === user.userId` 로 맞추고 싶어지는데, 그것도 맞긴 하다 —
**한쪽으로 통일해서 한 군데서만 변환한다.** 두 방향이 섞이면 다음 사람이 어느 쪽이 정본인지
모른다.

⚠️ **`BigInt()` 는 숫자가 아닌 문자열에 던진다.** 여기서는 토큰이 준 값이라 안전하지만,
같은 변환을 **경로 파라미터**(`commentId`)에 쓸 때는 다르다 — `codes.ts:109` 에
`BigInt('seed-1')` 이 던져 **500 이 나갔던** 기록이 있다. 경로·쿼리의 id 는 DTO 에서
검증하고 넘긴다.

### 7-4. 이벤트가 없을 때 404 를 갈라 둔다

공통 `NOT_FOUND`(이벤트 자체가 없다 → 화면은 목록으로 돌아가야 한다)와 `COMMENT_NOT_FOUND`
(댓글만 없다 → 화면은 그대로)를 갈라 둔다. [codes.ts:310](../../../be/src/common/errors/codes.ts#L310)
이 같은 판단을 이미 적어 두었다.

### 7-5. 🔴 클린봇을 `korcen` 에 직접 의존하지 않는다 — 한 겹을 둔다

`comments.service.ts` 가 `korcen` 을 직접 부르면 **교체 비용이 서비스 전체에 퍼진다.**
§5-7 이 예고한 대로 이 자리는 바뀔 가능성이 높다 — 2차 게이트를 얹거나, 오탐이 심하면
차단을 로그로 후퇴시키거나.

`lib/profanity.ts` 에 함수 하나를 두고 서비스는 그것만 부른다.
`prediction_filter.py` 가 정확히 그 모양이다 — 패턴 목록은 안에 있고 밖은
`assert_no_banned_prediction_language(text)` 하나만 안다.

### 7-6. 정렬 방향이 바뀌어도 **BE 응답은 안 바뀐다**

FE 가 "최신이 맨 아래" 로 뒤집혔다(724 §3-3). 그래도 서버는 그대로다:

- 커서 조회는 `ORDER BY id DESC` + `LIMIT` 가 자연스럽다. 최초 조회는 여전히 **최신 20개**다
- `after`(새 것) · `before`(과거) 의 의미도 그대로다 — **id 기준**이지 화면 위아래가 아니다
- `hasMore` 도 그대로 과거 방향이다

**뒤집는 것은 FE 의 렌더링 순서뿐이다.** 서버가 화면 방향을 알 필요가 없다 — 알게 만들면
나중에 화면이 바뀔 때마다 API 가 따라 바뀐다. DTO 주석에 *"배열은 id 내림차순이다.
화면 표시 순서와 무관하다"* 를 명시한다.

### 7-7. 🔴 1초 폴링은 **전역 레이트리밋과 정면충돌한다** — 같이 안 고치면 시연장에서 429

폴링 주기가 5초 → **1초**로 정해졌다(724 §5-10). 화면 쪽 결정이지만 **막는 것은 서버다.**

#### 지금 값

```ts
// be/src/common/config/env.schema.ts
THROTTLE_DEFAULT_LIMIT:  120      // 분당 120회
THROTTLE_DEFAULT_TTL_MS: 60_000   // = 초당 2회
```

🔴 **`ThrottlerGuard` 의 기본 추적 단위는 IP 다.** 사용자가 아니다
([app-throttler.guard.ts](../../../be/src/common/guards/app-throttler.guard.ts) 는 거절 응답만 바꾸고 추적 단위는 그대로다).

#### 산수

뷰어 한 명이 경기 상세에 머무는 1분 동안:

| | 주기 | 분당 요청 |
|---|---|---|
| 댓글 폴링 | **1초** | **60** |
| 중계 폴링 (같은 페이지, 경기 중) | 3초 | 20 |
| | | **= 80** |

| 상황 | 분당 요청 | 상한 120 |
|---|---|---|
| 혼자 쓰는 IP | 80 | 통과. **여유가 40뿐** — 상세 조회·잔액·페이지 이동이 그 40을 쓴다 |
| 🔴 **같은 와이파이 2명** | 160 | **429** |
| 🔴 **시연장 6명** | 480 | **429 (4배 초과)** |

`env.schema.ts` 가 경고한 상황이 정확히 이것이다:

> 🔴 **값을 환경변수로 뺀 이유가 시연이다.** 같은 와이파이를 쓰면 여러 명이 한 공인 IP 로
> 묶인다 — **발표·심사 당일에 상한이 걸리는 것이 가장 나쁜 결과**라…

#### ⚠️ 1초보다 짧게는 지금 설정에서 **혼자서도** 터진다

| 주기 | 댓글만 | + 중계 20 | 상한 120 |
|---|---|---|---|
| 1000ms | 60 | 80 | 통과 (여유 40) |
| 800ms | 75 | 95 | 통과 (여유 25) |
| **500ms** | **120** | **140** | 🔴 **혼자서도 초과** |

**1000ms 가 실질 하한이다.** "1초 이하" 를 500ms 로 읽으면 한 명도 못 쓴다.

#### 해법 — 전역을 올리지 않고 **댓글 조회만** 덮어쓴다

`app.module.ts` 주석이 방법을 정해 두었다:

> 🔴 **묶음을 하나만 둔다.** … 경로별로 다른 상한은 **묶음을 나누는 것이 아니라 라우트에서
> 이 묶음을 덮어쓰는 것**으로 표현한다.

```ts
// 조회(폴링) 전용 상한. 1초 폴링 × 시연장 인원을 감당해야 한다.
const COMMENT_POLL_THROTTLE = (() => {
  const env = readThrottleEnv();
  return { default: { limit: env.THROTTLE_COMMENT_POLL_LIMIT, ttl: env.THROTTLE_COMMENT_POLL_TTL_MS } };
})();
```

| | 기본값 | 근거 |
|---|---|---|
| `THROTTLE_COMMENT_POLL_LIMIT` | **400** | 시연장 6명 × 60 = 360 + 여유 |
| `THROTTLE_COMMENT_POLL_TTL_MS` | 60_000 | 다른 묶음과 같은 창 |
| `THROTTLE_COMMENT_LIMIT` (작성) | **20** | 대화 속도. 3초에 한 번 써도 안 걸린다 |

**조회와 작성의 상한을 갈라 둔다.** 조회는 기계가 1초마다 부르고, 작성은 사람이 손으로
누른다 — 같은 값을 쓸 이유가 없다.

⚠️ **전역 `THROTTLE_DEFAULT_LIMIT` 은 120 그대로 둔다.** 1000 으로 올리면 댓글 때문에
**로그인·충전·베팅의 레이트리밋이 통째로 무력화**된다.

> ⚠️ **그래도 IP 단위라는 성질은 안 없어진다.** 시연장 인원이 예상보다 많으면 400 도
> 모자란다. `@Throttle` 값은 `be/.env` **파일로는 안 바뀌고 셸 환경변수로만 바뀐다**
> (§3-3). 시연 전에 그 절차를 한 번 연습해 두는 편이 낫다.

#### 1초에서 가장 먼저 의심할 쿼리는 `COUNT` 다

폴링 한 번에 쿼리 셋인데(§5-5) 그중 `totalCount` 만 **인덱스 스캔이 아니라 집계**다.
1초 폴링이면 뷰어 50명에 초당 50번이다. 인덱스를 타므로 지금 규모에서는 감당되지만,
**느려지면 여기부터 본다.**

지금은 **그대로 매번 센다.** 설계안이 매번 세기로 한 이유(50개 밖에서 지워진 것을 프론트가
못 봐서 숫자가 조용히 틀어진다)가 여전히 유효하고, "N번에 한 번만 센다" 는 분기를 미리
만들지 않는다. **실측으로 아프다는 것이 확인되면** 그때 `after` 가 있는 폴링에만 싣는다.

> **1초 폴링을 원한다는 것은 원래 SSE 로 갈 신호다.** 설계안 §8 이 전환 기준을
> *"실사용 지연이 거슬리거나 동접이 수백"* 으로 적어 뒀다. 1초 폴링은 SSE 보다 **서버
> 부담이 크면서 실시간성은 더 나쁘다.** 다만 SSE 는 저장소에 선례가 **0건**이고 남은 기간이
> 3주라, **이번에는 폴링으로 가고 `after` 커서 API 를 그대로 두어 전환 경로를 열어 둔다** —
> 그때 바뀌는 것은 어댑터 한 층이다.

### 7-8. 주기는 FE 상수다 — 서버에 캐시를 두지 않는다

주기는 FE 상수다(724 §5-10). 서버는 주기를 모르고, 알 필요도 없다 — `@Throttle` 값이
**결과적으로 상한을 정할 뿐**이다(§7-7).

**서버에 캐시를 두지 않는다.** 중계의 3초에는 서버 캐시 TTL 3초라는 근거가 있지만 댓글에는
그런 캐시가 없다. 1초 폴링에서는 캐시가 더 솔깃해 보이는데, **넣으면 방금 쓴 내 댓글이 안
보이는 문제가 따라온다** — 낙관적 반영이 그것을 가려 주지만, 내가 쓴 뒤 남이 쓴 댓글까지
캐시 창만큼 늦어진다. 1초 폴링을 도입한 이유와 정면으로 어긋난다.

---

## 8. 하지 않을 것

| 안 만든다 | 왜 |
|---|---|
| 좋아요 · 베스트 댓글 | 팀 결정 (2026-09-17). 순수 시간순 |
| 신고 · 관리자 화면 | 팀 결정. 문제 댓글은 DB 에서 직접 확인·삭제 |
| 대댓글 (`parentId`) | 트리 정렬이 "새 것이 위로" 와 충돌한다. **칸도 미리 만들지 않는다** |
| 댓글 수정 | 수정 이력·이미 읽은 사람 문제가 따라온다. 삭제 후 재작성으로 대체 |
| ~~금칙어 필터~~ | **뒤집혔다 — 만든다** (§3-6 · §5-7) |
| 저장 후 가림 (`blindedAt`) | 작성 시점 거절로 간다. 목록·`deletedIds`·`totalCount` 판정이 갈리지 않는다 |
| 원격 모더레이션 API 를 1차 게이트로 | §5-7. GMS 가 `/v1/moderations` 를 중계하는지 **확인되지 않았다.** 확인 전에는 댓글 작성을 거기 묶지 않는다 |
| Perspective API | §5-7. **2026-12-31 종료** |
| 한국어 전용 ML 모델 | §5-7. `ai/` 는 다른 파트 폴더다 |
| FE 쪽 욕설 검사 | 우회 가능하고 번들만 670KB 늘어난다. 막는 자리는 서버 한 곳 |
| `users.profileImageUrl` | §3-1. 이번 범위 밖 |
| SSE · WebSocket (이번에는) | §7-7 · §7-8. `after` 커서 API 를 두면 나중에 어댑터 한 층만 바꿔 전환된다 |
| 서버측 캐시 | §7-8 |
| `betting-events` 모듈 변경 | §3-2 해법이 필요 없게 만든다 |
| `design_priority.md` 변경 | §3-4 |

---

## 9. 열린 질문 — 착수 전에 답이 필요하다

1. ✅ **브랜치를 `origin/develop`(`22d55bd5`)에서 땄다** (2026-09-17).

   > ⟲ **앞 판의 걱정을 정정한다.** 여기에는 *"722 와 마이그레이션 순서가 엇갈릴 수 있으니
   > 머지를 기다린다"* 고 적혀 있었다. **실측해 보니 그 위험은 없다.**
   >
   > | | 마지막 마이그레이션 |
   > |---|---|
   > | `origin/develop` | `20260916080000_add_claim_requests` |
   > | 722 브랜치 | `20260917030555_user_consents` |
   > | 이 티켓이 지금 만들면 | 시계상 그 뒤 — **앞설 수가 없다** |
   >
   > 마이그레이션 폴더는 타임스탬프 순으로 적용되는데, **나중에 만든 것이 먼저 정렬될 방법이
   > 없다.** 남는 것은 `schema.prisma` 텍스트 충돌 하나이고, 양쪽이 모델을 덧붙이고 `User` 에
   > 역관계를 한 줄씩 더하는 것이라 수동 병합이 간단하다.

   ⚠️ **자격증명이 없어 `git fetch` 를 실행하지 못했다.** `origin/develop` 은 마지막으로
   받아 둔 시점(`22d55bd5`)의 ref 다. 실제 원격이 더 앞서 있을 수 있으므로, **MR 올리기
   전에 한 번 `git pull --rebase origin develop` 로 맞춘다.**

2. ✅ **레이트리밋 — 정해졌다** (2026-09-17). 1초 폴링이 결정되면서 조회와 작성을 갈랐다:
   조회 `THROTTLE_COMMENT_POLL_LIMIT` **400/분**, 작성 `THROTTLE_COMMENT_LIMIT` **20/분**.
   근거와 산수는 §7-7. **전역 `THROTTLE_DEFAULT_LIMIT` 120 은 건드리지 않는다.**

   > ⚠️ 남은 것은 **시연장 실제 인원**이다. 400 은 6명 기준이다. 더 많으면 셸 환경변수로
   > 올려야 하고, 그 절차를 시연 전에 한 번 연습해 두는 편이 낫다 (§3-3).

3. ✅ **본문 길이 — 200자로 정해졌다** (2026-09-17). 야구 응원 댓글 성격에 맞춘 값이다.
   `@db.VarChar(200)` + DTO `@MaxLength(200)`.

   > ⚠️ **늘리는 것은 쉽고 줄이는 것은 어렵다.** 200자를 넘는 행이 하나라도 생기면
   > `VarChar` 를 줄일 때 마이그레이션이 실패한다. 지금 좁게 잡아 두는 것이 맞는 방향이다.
   >
   > 부수 효과: FE 가 긴 댓글을 접는 기준(724 §5-9)의 **필요성이 줄었다.** 500자는 약 17줄
   > 이라 접기가 필수였지만 200자는 약 7줄이다. 접기는 여전히 하되 기준을 3줄로 잡는다.

4. **657 · 658 의 상태.** 코멘트만 남기고 상태는 안 바꿨다 — 완료로 옮기면 하지 않은 일의
   SP 가 번다운에 잡힌다. 임지영 님 / 지라 담당자에게 넘길지 확인이 필요하다.

5. **🔴 새 의존성 `korcen` 승인.** `CLAUDE.md` §3 이 *"기존 도구로 해결되면 새 의존성을
   추가하지 않는다. 추가 전 목적·대안·유지보수 영향을 먼저 확인한다"* 고 못 박았다.
   §5-7 에 목적·대안 넷·유지보수 영향을 정리했다. 요약:

   | | |
   |---|---|
   | 목적 | 한국어 욕설 사전 검사. 직접 만들면 사전을 우리가 관리해야 한다 |
   | 대안 | 원격 API 셋 — 하나는 종료, 하나는 전제 미확인, 하나는 다른 파트 폴더 |
   | 유지보수 | Apache-2.0 · 의존성 0 · 타입 동봉 · **마지막 배포 16개월 전** |
   | 되돌리는 비용 | `lib/profanity.ts` 한 파일. 서비스는 그 함수만 안다 (§7-5) |

   **⚠️ 16개월 배포 공백이 이 안의 유일한 약점이다.** 사전 기반이라 보안 패치가 급한
   부류는 아니고 의존성이 0개라 전이 취약점도 없지만, **새 우회 표기가 추가되지 않는다.**
   그게 받아들일 만한지가 승인 판단의 핵심이다.

6. **클린봇 범위가 늘어난 만큼 SP 를 5 → 8 로 올릴지.** jira_convention §3 이 8 을
   **분할 신호**로 본다. 올린다면 `[BE] 댓글 클린봇` 을 별도 티켓으로 떼는 쪽이 맞다 —
   댓글 API 없이는 붙일 데가 없으므로 `blocks` 로 잇는다. **지금은 723 안에 두었다.**
