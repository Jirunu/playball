# [S15P21A503-723] 베팅 이벤트 댓글 API — 결과 문서

| | |
|---|---|
| **티켓** | [S15P21A503-723](https://ssafy.atlassian.net/browse/S15P21A503-723) · Medium · SP 5 · 4주차 스프린트 |
| **브랜치** | `feature/S15P21A503-723-event-comments-api` (base `origin/develop` `22d55bd5`) |
| **계획서** | [docs/plan/backend/S15P21A503-723-event-comments-api.md](../../plan/backend/S15P21A503-723-event-comments-api.md) |
| **담당** | 이예준 · `BE` |
| **짝** | [S15P21A503-724](https://ssafy.atlassian.net/browse/S15P21A503-724) `[FE] 베팅 상세 댓글 모달` |

**한 줄 결과** — 베팅 이벤트 상세에 댓글을 달 수 있는 API 셋(조회·작성·삭제)을 만들었다.
조회는 **한 라우트가 세 모드를 겸하는 id 커서 방식**이고, 작성 경로에 **클린봇**이 붙는다.

---

## §0. 먼저 알아야 할 개념 넷

이 문서에 계속 나온다. 처음 보는 사람을 위해 먼저 잡는다.

### ① 커서 페이지네이션 — "몇 번째 쪽" 이 아니라 "이 id 다음"

이 저장소의 다른 목록은 `?page=2&size=20` 으로 *"21번째부터 20개"* 를 받는다. 댓글은 그렇게
못 한다 — **새 댓글이 계속 앞에 꽂히기 때문**이다.

```
1페이지 읽음:  [C10 C9 C8]          ← 이때 C11 이 달린다
2페이지 요청:  skip 3 → [C8 C7 C6]  ← C8 을 두 번 본다
```

대신 *"`C8` 보다 오래된 것"* 처럼 **기준 id** 를 준다. 사이에 뭐가 끼어들어도 어긋나지 않는다.

### ② 소프트 삭제 — 지웠지만 행은 남는다

`DELETE` 를 받아도 행을 없애지 않고 `deletedAt` 에 시각만 찍는다. 사용자에게는 사라진
것으로 보인다. **신고 기능이 없어서** 문제 댓글을 나중에 확인할 방법이 DB 뿐이라 남긴다.

**이 스키마의 첫 소프트 삭제다.** 그래서 어디서 걸러야 하는지 알려 주는 선례가 없었다.

> ⚠️ **이 문단의 "사용자에게는 사라진 것으로 보인다" 는 [S15P21A503-743](https://ssafy.atlassian.net/browse/S15P21A503-743) 에서 뒤집혔다.**
> 지금은 목록에 **묘비**(`deleted: true` · 본문 없음)로 남아 자리를 지킨다. 아래 §의
> `deletedAt` 표도 같이 바뀌었다 — 그때의 판단 기록으로 원문을 남겨 둔다.

### ③ 폴링 — 서버가 밀어 주는 게 아니라 화면이 계속 묻는다

WebSocket·SSE 가 이 저장소에 없다. 화면이 **1초마다** *"내가 마지막으로 받은 id 다음에 새
댓글 있어?"* 라고 묻는다. 그 질문이 위 ①의 `after` 다.

### ④ 클린봇 — 작성 시점에 막는다

부적절한 표현이 들어 있으면 **400 을 내고 DB 에 넣지 않는다.** 저장한 뒤 가리는 방식
(네이버 클린봇)이 아니다.

---

## §1. 구조 — 무엇이 어디에 생겼나

```
be/prisma/
  schema.prisma                                모델 EventComment 추가
                                               User·BettingEvent 에 역관계 한 줄씩
  migrations/20260917043327_event_comments/    테이블·인덱스·FK 2개

be/src/modules/comments/                       ★ 신설 모듈
  comments.module.ts                           컨트롤러 2 · 서비스 1 · 체인 의존 없음
  comments.service.ts                          🔴 조회·작성·삭제 전부. 삭제 필터 단일 지점
  comments.service.spec.ts                     24건
  event-comments.controller.ts                 @Controller('betting-events/:eventId/comments')
  comments.controller.ts                       @Controller('comments')   ← 삭제 전용
  lib/profanity.ts                             클린봇 게이트 (korcen + 보완 패턴)
  lib/profanity.spec.ts                        130건 (KBO 커뮤니티 코퍼스)
  dto/
    comment-event-id.param.dto.ts              경로의 eventId
    comment-id.param.dto.ts                    경로의 commentId
    list-comments.query.dto.ts                 size · after · before
    create-comment.request.dto.ts              body (trim + 200자)
    comments-page.response.dto.ts              항목 · 페이지 응답

be/src/
  app.module.ts                                CommentsModule 등록
  common/errors/codes.ts                       COMMENT_NOT_FOUND · COMMENT_PROFANITY_DETECTED
  common/config/env.schema.ts                  THROTTLE_COMMENT_* · THROTTLE_COMMENT_POLL_*
  indexer/handlers/index.ts                    🔴 resetProjections 보존 조건에 comments
  modules/README.md                            5. comments 절

be/test/
  event-comments.e2e-spec.ts                   ★ 신설 29건
  replay.integration-spec.ts                   "댓글만 달린 이벤트는 replay 후에도 남는다"

be/.env.example                                THROTTLE_COMMENT_* 주석
be/package.json                                + korcen (Apache-2.0)
docs/api_convention.md                         §1 표에 1.3 댓글 · §7 에 커서 예외
```

### 1-1. 라우트 셋

```
GET    /api/v1/betting-events/{eventId}/comments   공개 (로그인하면 mine 이 채워진다)
POST   /api/v1/betting-events/{eventId}/comments   로그인 필수 · 201
DELETE /api/v1/comments/{commentId}                본인만 · 204
```

**삭제만 최상위**다. 댓글 id 가 전역 유일해서 경로에 `eventId` 를 끼워도 검증에 쓰이지 않는
장식이 된다 — 베팅·수령이 최상위로 나간 것과 같은 판단이다.

### 1-2. 🔴 목록 컨트롤러가 `betting-events` 모듈에 없는 이유

URL 은 `betting-events/...` 인데 파일은 `modules/comments/` 에 있다. **일부러 그렇다.**

`betting-events` 모듈에 두면 그쪽이 `CommentsService` 를 import 해야 하는데
`be/.dependency-cruiser.cjs` 의 `no-cross-module-import` 가 막는다. Nest 의 `@Controller()`
경로는 폴더와 무관하므로 `comments` 안에서 선언하면 된다 — `claims` 가
`users/:userId/claims` 를, `raffle-events` 가 `users/:userId/entries` 를 갖는 것과 같은 모양이고
저장소에 이미 넷 있다.

**덕분에 `betting-events` 모듈은 한 줄도 바뀌지 않았다.**

### 1-3. 모드는 파라미터 **유무**로 갈린다

| 요청 | 뜻 | 응답에 실리는 것 |
|---|---|---|
| `?size=20` | 최초 진입 · 재개 | `items` · `totalCount` · `hasMore` |
| `?after=<id>` | **폴링** | `items` · `deletedIds` · `totalCount` |
| `?before=<id>&size=20` | 이전 댓글 더 보기 | `items` · `totalCount` · `hasMore` |

**계획서 원안의 `refresh=1` 을 없앴다.** 이유는 §3-1.

---

## §2. 데이터 — `event_comments`

```sql
CREATE TABLE "event_comments" (
    "id"        BIGSERIAL NOT NULL,
    "eventId"   BIGINT NOT NULL,
    "userId"    BIGINT NOT NULL,
    "body"      VARCHAR(200) NOT NULL,
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "event_comments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "event_comments_eventId_id_idx" ON "event_comments"("eventId", "id" DESC);

ALTER TABLE "event_comments" ADD CONSTRAINT "event_comments_eventId_fkey"
  FOREIGN KEY ("eventId") REFERENCES "betting_events"("id") ON DELETE RESTRICT;
ALTER TABLE "event_comments" ADD CONSTRAINT "event_comments_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id")           ON DELETE CASCADE;
```

**테이블 하나, 인덱스 하나.** `updatedAt` 을 두지 않는다 — 수정 기능이 없다.

### 🔴 두 FK 의 방향이 다르다 — 실수로 맞추면 한쪽이 깨진다

| 관계 | `onDelete` | 왜 |
|---|---|---|
| `event` | **RESTRICT** | 댓글이 붙은 이벤트가 지워지면 안 된다. 인덱서의 `resetProjections` 도 같은 판단으로 그 삭제를 막는다(§4-1) |
| `user` | **CASCADE** | **e2e 42개 파일이 `prisma.user.deleteMany` 로 정리한다.** `RESTRICT` 면 댓글을 만든 스펙이 전부 FK 위반으로 깨진다 |

`user` 쪽은 계획서 초안에 **없던 수정**이다. `UserConsent.user` 주석이 같은 이유로 Cascade 를
쓰면서 *"가입 API 를 쓰는 스펙이 생길 때마다 같은 함정을 다시 만난다"* 고 예고해 두었는데,
댓글이 그 예고에 걸린 첫 사례다. 지금 세어 보니 42개다.

> `onDelete: Cascade` 는 이 저장소에서 **세 번째** 사용이다. 관례에서 벗어나는 자리라
> 스키마 주석에 근거를 남겼다.

---

## §3. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 3-1. `dto/list-comments.query.dto.ts` — `refresh` 를 없앴다

계획서 원안은 폴링을 `?after=<id>&refresh=1` 로 불렀다. **불린 파라미터를 만들지 않았다.**

`list-betting-events.query.dto.ts:53-55` 가 `mine` 필터를 설계하며 근거를 남겨 두었다:

> `betPlaced=true|false` 같은 boolean 이 아니라 문자열 열거인 이유는 **쿼리스트링에 boolean
> 이 없어서**다. `true`/`1`/`yes` 중 무엇을 참으로 볼지 변환 규칙을 따로 얹어야 한다.

확인해 보니 **저장소에 불린 쿼리 파라미터가 하나도 없다.** 그리고 더 결정적으로,
`after` 를 쓰는 곳은 폴링뿐이고 폴링이 아닌 곳은 `after` 를 안 쓴다 — **`after` 의 존재
자체가 "폴링이다" 를 뜻하므로** `refresh` 는 같은 말을 두 번 하는 것이었다.

파라미터 하나와 변환 규칙, DTO 필드, 문서 한 줄이 통째로 사라졌다.

> ⚠️ 전역 `forbidNonWhitelisted: true` 라 **`refresh=1` 을 보내면 400** 이다. 원안을 보고
> 구현하면 정확히 그렇게 되므로 FE 계획서에도 적어 두었다.

`DEFAULT_SIZE = 20` · `MAX_SIZE = 100` 은 다른 목록과 같은 값이고, **모듈 안에 따로
선언**한다 — 모듈 간 import 가 막혀 있어 다섯 모듈이 각자 갖고 있는 관례를 따른다.

### 3-2. `comments.service.ts` — 삭제 필터가 갈리는 단일 지점

조회 셋이 `deletedAt` 을 **다르게** 본다. 선례가 없어 알려 줄 코드가 없으므로 한 클래스에
묶고 각 쿼리 위에 이유를 적었다.

| 조회 | `deletedAt` | 빠뜨리면 |
|---|---|---|
| 목록 | `IS NULL` 로 거른다 ~~→ **743 에서 "거르지 않는다" 로 뒤집힘**~~ | 지운 댓글이 화면에 남는다 |
| 댓글 수 | `IS NULL` 로 거른다 | 숫자가 부푼다 |
| 폴링의 `deletedIds` | **거르지 않는다** | 삭제 반영이 **조용히** 멈춘다 |

> 🔴 **743 이후의 표**는 목록 줄만 다르다 — *"거르지 않는다 / 빠뜨리면 지운 댓글이
> 화면에서 **사라져** 목록이 튄다"*. 공교롭게도 조건을 뺀 쪽이 **더 빠르다**. 바로 아래
> `deletedIds` 항목이 적어 둔 인덱스 근거가 그대로 목록에도 적용되기 때문이다.

#### 🔴 `deletedIds` 를 "지워진 것만" 으로 조회하지 않았다

계획서 검토 중에 발견한 결함이다. 직관적으로는 이렇게 쓴다:

```sql
WHERE "eventId" = $1 AND "deletedAt" IS NOT NULL   -- ❌
```

**인덱스가 못 받는다.** 인덱스는 `(eventId, id DESC)` 이고 `deletedAt` 은 거기 없으므로
후처리 필터가 된다. 50개를 채우려고 그 이벤트의 댓글을 계속 훑는다:

| 이벤트의 댓글 | 지워진 것 | `IS NOT NULL` | 실제 구현 |
|---|---|---|---|
| 1,000개 | 3개 | **1,000행** | **50행** |
| 1,000개 | 0개 | **1,000행** | **50행** |

**지워진 것이 없을수록 더 비싸다** — 가장 흔한 경우가 가장 나쁘다. 5초 폴링이면 묻혔겠지만
**1초 폴링**에서는 드러난다.

그래서 조건 없이 최신 50행만 읽고 **앱에서 거른다.** 응답에는 지워진 id 만 실으므로
페이로드는 그대로 작다 — **읽기는 넓게, 응답은 좁게.**

#### `hasMore` 는 `size + 1` 로 판정한다

`items.length < size` 로 추론하면 **경계에서 한 번 어긋난다** — 남은 게 정확히 20개면
버튼이 그대로 있고, 눌렀을 때 0개가 온다. 21개를 조회해 넘치는지로 본다.

#### `mine` 은 타입이 갈린다

`AuthenticatedUser.userId` 는 **문자열**, `comment.userId` 는 **bigint** 다. 호출부에서
`BigInt()` 로 좁혀 한 방향으로 통일했다. TS strict 가 `string === bigint` 를 컴파일 오류로
잡아 주므로 조용히 틀리지는 않는다.

### 3-3. `event-comments.controller.ts` — 가드와 상한

**`@OptionalAuth()` 를 클래스가 아니라 GET 메서드에만** 붙였다. `BettingEventsController` 는
모든 라우트가 읽기라 클래스 단위로 붙였지만, 여기는 `POST` 가 섞여 있고 전역
`JwtAuthGuard` 의 기본값이 *"인증 필요"* 다 — **클래스에 붙이면 작성까지 비로그인에 열린다.**

`@ApiBearerAuth()` 를 함께 붙였다. 모순이 아니라 문서에 대고 *"이 요청은 토큰을 받을 수
있다"* 고 말하는 것이고, 없으면 Swagger UI 가 토큰을 안 실어 `mine` 이 조용히 늘 `false` 로
보인다(S15P21A503-634 의 `myBetPlaced` 가 실제로 그랬다).

#### 🔴 조회에도 `@Throttle` 이 붙는다

읽기 경로에 상한을 얹는 것이 어색해 보이지만 **1초 폴링이 기본 묶음을 넘긴다.**

| | 분당 요청 | 기본 상한 120 |
|---|---|---|
| 뷰어 1명 (댓글 60 + 중계 20) | 80 | 통과, 여유 40 |
| **같은 공인 IP 2명** | 160 | 🔴 **429** |
| **시연장 6명** | 480 | 🔴 **429** |

`ThrottlerGuard` 의 추적 단위가 사용자가 아니라 **IP** 라서 그렇다. 전역을 올리면 로그인·
충전·베팅 상한까지 함께 풀리므로, `app.module.ts` 주석이 정한 방법대로 **이 라우트에서만
덮어썼다**(조회 400/분, 작성 20/분).

### 3-4. `lib/profanity.ts` — 클린봇 (korcen + 보완 패턴)

#### 무엇을 쓰고 왜 그것인가

넷을 비교했다(계획서 §5-7). 요지:

| 안 | 결과 |
|---|---|
| **`korcen` (npm)** | ✅ 채택 — Apache-2.0 · 의존성 0 · 타입 동봉 · 외부 호출 없음 |
| OpenAI Moderation | ⚠️ 보류 — 저장소가 SSAFY GMS 프록시를 경유하는데 `/v1/moderations` 중계 여부를 확인할 수 없다 |
| Google Perspective | ❌ **2026-12-31 서비스 종료** |
| 한국어 전용 ML 모델 | ❌ `ai/` 는 다른 파트 폴더 |

#### 🔴 실측 — korcen 단독은 미탐 25건, **그리고 정상 한국어를 막는다**

KBO 커뮤니티(엠엘비파크·국내야구 갤러리)의 실제 표현과 최신 우회 표기를 조사해 코퍼스
165건(정상 95 · 욕설 70)을 만들고 재 봤다.

| | korcen 단독 | 보완 후 |
|---|---|---|
| 오탐 (정상 95건 중) | **3건** | **0건** |
| 미탐 (욕설 70건 중) | **25건** | **0건** |

##### ① 오탐 — `~할 시` + `발-` 한자어가 통째로 막힌다

korcen 은 띄어쓰기 우회(`시 발`)를 잡으려고 `시` + 공백 + `발` 을 욕설로 본다. 그런데
한국어에서 **`~할 시`(when)** 와 **`발-` 로 시작하는 한자어**가 만나면 정확히 그 모양이다:

```
경기 취소 시 발표합니다     연장 시 발생하는 규칙
우천 시 발권 취소           득점 시 발동되는 보너스
```

**전부 400 이 난다.** 야구 댓글에 충분히 나올 수 있는 문장이고, 사용자는 자기가 왜 막혔는지
알 수 없다.

단어 목록(`발생`·`발표`·`발권`…)을 나열하는 대신 **규칙 하나**로 갈랐다 — `시` 뒤의 `발` 에
**한글이 바로 붙어 있으면** 그것은 `발X` 라는 단어다.

| | `발` 다음 | 판정 |
|---|---|---|
| `경기 시 발생한` | `생` (한글) | 정상어 → 지운다 |
| `시 발` · `시 발 뭐야` | 없음 · 공백 | 욕설 → 그대로 |

붙여 쓴 `시발`·`시발점` 은 건드리지 않는다 — korcen 이 자체 문맥 판단으로 이미 옳게 가른다
(`시발점` · `씨받이` 는 통과한다).

##### ② 미탐 — 우회 표기는 잡으면서 **정자 표기를 놓친다**

| 입력 | korcen |
|---|---|
| `시발` · `시1발` · `ㅅㅂ` · `ㅄ` · `씨빨` · `급식충` · `한남충` | ✅ 잡는다 |
| **`씨발`** · `빙신` · `개쉐이` · `앰창` · `쌍놈` · `틀딱` · `맘충` | ❌ 놓친다 |
| `시.발` · `씨-발` · `병1신` · `씨8` (삽입·치환) | ❌ 놓친다 |
| `tlqkf` · `qudtls` (키보드 영타) | ❌ 놓친다 |

세 겹으로 메웠다:

| 층 | 무엇 |
|---|---|
| **정상어 제거** | `시 발X` 를 먼저 지운다. 안 지우면 뒤의 두 층이 그 오탐을 물려받는다 |
| **구두점·숫자 제거 후 재검사** | `시.발` → `시발`, `병1신` → `병신` 으로 되돌려 사전에 다시 태운다 |
| **보완 패턴 12개** | 사전이 끝내 못 잡는 것. `씨발` 계열 · `빙신` · `앰창` · 키보드 영타 등 |

⚠️ **보완 패턴을 넓히지 않는다.** 한 줄 더할 때마다 오탐 위험이 는다. 추가할 때는
`profanity.spec.ts` 의 정상 문구 목록을 먼저 늘리고 통과를 확인한다.

#### 서비스가 `korcen` 을 직접 부르지 않는다

이 자리는 바뀔 가능성이 높다 — 미탐이 거슬리면 원격 모더레이션을 2차로 얹거나, 반대로
오탐이 심하면 차단 대신 로그만 남기는 쪽으로 후퇴할 수 있다. `containsProfanity()` 한 겹을
두어 그 변경이 서비스로 번지지 않게 했다.
`ai/server/.../guardrails/prediction_filter.py` 가 AI **출력**에 대해 같은 모양을 쓴다.

#### 로그는 본문을 남기고 작성자를 뺀다

계획서 초안은 *"본문은 안 남기고 길이와 userId 만"* 이었는데 **자기모순이었다.** 로그의
목적이 오탐 판단인데 어떤 문장이 걸렸는지 모르면 판단할 수 없다. 뒤집었다:

- **남긴다**: 걸린 본문 — 통과했으면 누구나 읽었을 공개 글이라 비밀이 아니다
- **안 남긴다**: `userId` — 누가 욕했는지 추적은 목적이 아니고, 함께 남기면 그 대장이 된다

---

## §4. 인덱서 — replay 를 지킨다

### 4-1. `resetProjections` 보존 조건

```ts
await tx.bettingEvent.deleteMany({
  where: {
    bets: { none: {} },
    aiContents: { none: {} },
    comments: { none: {} },   // ← 추가
  },
});
```

그 자리 원칙이 *"재구축 불가한 데이터가 붙지 않은 행만 지운다"* 인데, **댓글은 사용자가 쓴
것이고 체인 로그에 대응물이 없어** 정확히 그 원칙이 보호해야 할 부류다.

**빠뜨리면 댓글이 안 되는 게 아니라 replay 가 아예 안 돈다** — FK 위반으로 트랜잭션 전체가
롤백된다. 에러 메시지만 봐서는 댓글 때문인 줄 모른다. 특히 로컬·개발에서 잦다(시드 이벤트에
댓글만 달아 테스트하는 흐름이 기본이고, replay 를 제일 자주 돌리는 곳도 거기다).

> ⚠️ ADR-0011 이 이 함수를 건드리려면 자기를 먼저 갱신하라고 못 박았다. 이 변경은 **삭제
> 목록을 넓히는 게 아니라 보존 조건을 더하는** 것이라 방향이 반대지만, 같은 함수라 코드에
> 각주를 남겼다. 보존되는 행이 늘어나므로 `ResetSummary.keptEventIds` 도 길어진다 —
> 의도한 것이다.

---

## §5. 검증 결과

전부 실제로 실행했다.

| # | 항목 | 명령 | 결과 |
|---|---|---|---|
| 1 | 스키마 | `prisma validate` · `pnpm migrate` · `pnpm generate` | ✅ |
| 2 | 클린봇 (오탐 포함) | `jest src/modules/comments/lib` | ✅ **130건** |
| 3 | 서비스 (쿼리 모양) | `jest src/modules/comments` | ✅ **24건** |
| 4 | HTTP·실 DB | `test:e2e event-comments.e2e-spec` | ✅ **29건** |
| 5 | replay 보호 | `test:e2e replay.integration-spec` | ✅ **6건** |
| 6 | 모듈 경계 | `pnpm depcruise` | ✅ 위반 0 (370 모듈) |
| 7 | README 경로 | `jest readme-routes.spec.ts` | ✅ 2건 |
| 8 | 백엔드 전체 단위 | `pnpm --filter be exec jest` | ✅ **71 스위트 / 1,592건** |
| 9 | 린트 | `pnpm lint` | ✅ |
| 10 | 타입체크 | `pnpm typecheck` | ✅ 4개 워크스페이스 |

### 5-1. 🔴 가장 중요한 검증 — 클린봇 오탐 0건

계획서가 이 티켓 최대 위험으로 꼽은 항목이다. 댓글 기획 v2 가 원래 금칙어 필터를 안
만들기로 했던 근거가 *"오탐이 미탐보다 시끄럽다"* 였고, **야구 응원 어휘는 일상 대화보다
거칠다.**

KBO 커뮤니티 표현을 조사해 만든 **정상 문구 95건이 전부 통과**한다:

| 묶음 | 예 |
|---|---|
| `개-` 강조 | `오늘 개잘하네` · `불펜 개터졌다` · `개판이네 진짜` |
| 파괴 은유 | `처발렸다` · `탈탈 털렸네` · `방화범이 또` · `똥볼만 던지네` |
| 비판 | `갖다 버려라` · `은퇴해라` · `빡친다 진짜` · `먹튀 확정` |
| 🔴 **욕설처럼 보이는 야구 용어** | `병살타` · `자살 하나 추가` · `폭투` · `살인타구` · `시발점` |
| 🔴 **`~할 시` + `발-`** | `경기 시 발생한 문제` · `우천 시 발권 취소` |

아래 두 묶음이 특히 중요하다. **경기 중계 용어를 막으면 기능 자체가 우습고**, `시 발생` 은
korcen 이 실제로 막던 자리다.

### 5-2. 🔴 replay 테스트가 실제로 회귀를 잡는지 확인했다

테스트를 쓴 뒤 **보존 조건을 일부러 빼고 돌려** 실패를 확인하고 복원했다.

```
조건 있음 → Tests: 6 passed
조건 없음 → ● 🔴 댓글만 달린 이벤트는 replay 후에도 남는다   FAIL
```

### 5-3. ⚠️ 실행하지 못한 검증 — 레이트리밋

**e2e 로는 검증되지 않는다.** `be/.env.test` 가 `THROTTLE_DEFAULT_LIMIT=100000` 으로 상한을
꺼 두기 때문이다(그래야 e2e 175건이 429 로 안 깨진다 — `app.module.ts` 주석). `@Throttle` 을
아예 안 붙여도 통과하므로 그 테스트는 아무것도 검증하지 못한다.

게다가 상한을 일부러 채우는 스펙은 인메모리 IP 카운터를 공유해 **같이 도는 다른 스펙을
429 로 떨어뜨린다.**

**남은 확인**: `be/.env` 기본값으로 서버를 띄우고 모달을 2분 열어 둔 채 429 가 안 나는지
**손으로** 본다. FE(724)가 붙은 뒤에 가능하다.

### 5-4. ⚠️ 개발 DB 를 리셋했다

`prisma migrate dev` 가 드리프트를 만났다 — 로컬 `app` DB 에 722 의 `user_consents`
마이그레이션이 적용돼 있는데 이 브랜치에는 그 폴더가 없다. **사용자 동의를 받고**
`prisma migrate reset` 후 `pnpm seed` 로 복구했다.

잃은 것: 사용자 6명 · 이벤트 4개(베팅·수령 기록은 0건). 시드가 같은 규모를 다시 만든다.

> 계획서는 마이그레이션 **순서**만 따졌고(그건 문제가 아니었다) **로컬 DB 상태**는 놓쳤다.
> 722 브랜치로 돌아가면 그쪽 마이그레이션이 다시 적용된다.

---

## §6. 아직 안 끝난 것 / 남은 위험

### 6-1. 완료 기준 대비

| 완료 기준 | |
|---|---|
| 세 라우트가 동작한다 | ✅ |
| 비로그인 조회 200 · 작성 401 · 남의 댓글 삭제 403 | ✅ e2e |
| `after`·`before` 모드가 맞는 값을 돌려준다 | ✅ (`refresh` 는 없앴다 — §3-1) |
| 욕설 작성은 400 이고 행이 안 생긴다 / 정상 응원 문구가 안 걸린다 | ✅ |
| 댓글만 달린 이벤트가 replay 후에도 남는다 | ✅ |
| `api_convention` §1 · §7 갱신 | ✅ |

**완료 기준은 전부 채웠다.**

### 6-2. 남은 위험

| | |
|---|---|
| 🔴 **클린봇 미탐** | 사전 기반이라 **처음 보는 우회 표기를 못 잡는다.** 보완 패턴으로 메운 것은 실측으로 확인된 구멍뿐이다. 실사용 로그로 판단한다 |
| ⚠️ **korcen 이 16개월간 배포되지 않았다** | 마지막 배포 2025-05. 사전 기반이라 보안 패치가 급한 부류는 아니고 의존성이 0개라 전이 취약점도 없지만, **새 우회 표기가 추가되지 않는다** |
| ⚠️ **레이트리밋 실측 미완** | §5-3. FE 가 붙은 뒤 수동 확인 |
| ⚠️ **`origin/develop` 이 최신인지 확인 못 함** | 자격증명이 없어 `git fetch` 를 실행하지 못했다. **MR 전에 `git pull --rebase origin develop`** 로 맞춰야 한다 |
| ⚠️ **722 와 `schema.prisma` 충돌** | 양쪽이 모델을 덧붙이고 `User` 에 역관계를 한 줄씩 더한다. 마이그레이션 순서는 어긋나지 않는다(타임스탬프가 나중이다). 수동 병합이 간단하다 |
| **정책 공백** | AI 는 예측·추천 표현이 금지인데(`CLAUDE.md` §7) 사용자 댓글은 클린봇이 **욕설만** 막는다. *"○번에 걸어라"* 같은 글은 그대로 올라간다. 신고 기능이 없으므로 문제가 되면 관리자가 DB 에서 직접 지운다 |

### 6-3. 이 브랜치에 섞여 있는 다른 티켓 파일

브랜치를 옮길 때 **717 티켓의 작업 파일이 딸려 왔다.** 이 티켓의 커밋에서 제외한다.

```
M  docs/adr/0008-raffle-mileage-deduction.md
M  docs/adr/README.md
?? docs/adr/0016-nft-mint-mileage-deduction.md
?? docs/plan/backend/S15P21A503-717-nft-mint-mileage-deduction.md
?? docs/result/backend/S15P21A503-717-nft-mint-mileage-deduction.md
```
