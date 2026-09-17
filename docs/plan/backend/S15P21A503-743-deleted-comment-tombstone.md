# [BE] 삭제된 댓글을 목록에서 감추지 말고 삭제 표시로 내려주기

| | |
|---|---|
| **티켓** | [S15P21A503-743](https://ssafy.atlassian.net/browse/S15P21A503-743) |
| **브랜치** | `feature/S15P21A503-743-deleted-comment-tombstone` (base: `develop` @ `88e58977`) |
| **담당** | 이예준 (BE) |
| **상위 에픽** | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) — `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| **관련** | [S15P21A503-723](https://ssafy.atlassian.net/browse/S15P21A503-723) (이 모듈을 만든 티켓, 완료) · [S15P21A503-724](https://ssafy.atlassian.net/browse/S15P21A503-724) (`relates to`, 화면 쪽) |

**완료 기준**

- 최초·`after`·`before` 세 모드 모두 지워진 댓글을 `deleted: true` · `body: ""` 로 싣는다
- 지워진 댓글의 본문·닉네임이 응답 어디에도 남지 않는다
- `totalCount` 는 지금처럼 **살아 있는 댓글 수**다 (묘비는 세지 않는다)
- 폴링의 `deletedIds` 는 그대로 둔다 — 이미 받아 둔 항목을 묘비로 바꾸는 신호로 쓴다
- 단위·e2e 테스트가 통과하고, 삭제 후 목록에 묘비가 남는 케이스가 있다
- `api_convention` 과 723 결과 문서의 달라진 서술을 갱신했다

---

## 1. 왜 이 작업이 필요한가

댓글을 지우면 **상자째 사라진다.** 목록이 위로 당겨지면서 읽던 자리가 밀리고, 대화가 있었다면 답글만 남아 맥락이 끊긴다. 남이 지운 경우에는 "내가 방금 본 게 뭐였지" 가 된다.

커뮤니티 댓글창이 보통 쓰는 방식은 **묘비(tombstone)** 다 — 상자는 그대로 두고 본문만 `작성자에 의해 삭제되었습니다` 로 바꾼다. 자리가 유지되니 목록이 안 튀고, 지워졌다는 사실 자체는 남는다.

지금 구조로는 **화면이 그걸 할 수가 없다.** 서버가 지워진 행을 응답에서 빼기 때문에 프론트에 도착조차 하지 않는다. 프론트에서만 흉내 내면 *"이번 세션에 내가 지운 것"* 만 묘비가 되고 새로고침하면 사라진다 — 동작이 일관되지 않아 고장으로 보인다.

> 이 판단은 723 에서 한 번 내렸던 것을 뒤집는 것이다. 그때는 *"지워진 것은 없는 것"* 으로 단순하게 갔고, 그래서 세 조회가 전부 `deletedAt: null` 로 거르고 폴링만 `deletedIds` 로 예외를 뒀다. 소프트 삭제를 택해 **행을 남겨 둔 덕분에** 지금 뒤집는 비용이 작다.

## 2. 현재 상태

### 2-1. `deletedAt` 을 보는 곳 — 네 군데

| 위치 | 지금 | 근거 |
|---|---|---|
| `list()` 의 `count` | `deletedAt: null` | [comments.service.ts:83](../../../be/src/modules/comments/comments.service.ts#L83) |
| `listNewer()` 의 `items` | `deletedAt: null` | [comments.service.ts:105](../../../be/src/modules/comments/comments.service.ts#L105) |
| `listNewer()` 의 `deletedIds` | **안 거른다** (의도적) | [comments.service.ts:111](../../../be/src/modules/comments/comments.service.ts#L111) |
| `listPage()` 의 `items` | `deletedAt: null` | [comments.service.ts:154](../../../be/src/modules/comments/comments.service.ts#L154) |

`remove()` 는 `deletedAt` 을 찍기만 하고 행은 남긴다 — 바꿀 것이 없다.

### 2-2. 응답 항목

`CommentItemDto` 는 `id` · `author` · `body` · `createdAt` · `mine` 다. **삭제 여부를 나타내는 필드가 없다.**

### 2-3. 테스트

- 단위 `be/src/modules/comments/comments.service.spec.ts` — 24 케이스
- e2e `be/test/event-comments.e2e-spec.ts`

**뒤집히는 단언은 정확히 둘이다.** (점검해서 특정했다)

| 위치 | 지금 | 바뀐 뒤 |
|---|---|---|
| `🔴 소프트 삭제…` → `목록·totalCount 에서 빠지고…` | `items` 가 `['남는 것']` | `['', '남는 것']` — 지운 쪽 id 가 커서 **맨 앞**에 온다 |
| 같은 케이스의 폴링 단언 | `deletedIds` 만 본다 | `items` 에도 묘비가 온다 (§4-4 가 여기서 실제로 터진다) |

`행 자체는 남는다 — 물리 삭제가 아니다` 는 그대로 통과한다. `커서 모드` 블록의
`expect(page.deletedIds).toEqual([])` 도 지운 것이 없는 케이스라 영향이 없다.

## 3. 무엇을 할 것인가

### 3-1. `dto/comments-page.response.dto.ts`

`CommentItemDto` 에 두 가지를 바꾼다.

```ts
@ApiProperty({ description: '지워진 댓글인지. true 면 body 는 "" 이고 author 가 없다.' })
deleted!: boolean;

@ApiPropertyOptional({ type: CommentAuthorDto })   // 필수 → 선택
author?: CommentAuthorDto;
```

🔴 **`author` 를 선택으로 바꾸는 것이 이 티켓에서 가장 파급이 큰 한 줄이다.** 이유는 §4-1 에.

**`body` 는 필수로 두고 `""` 를 보낸다.** 같이 선택으로 뺄 수도 있지만 그러면 화면이
`body` 를 읽는 모든 자리에 분기가 생긴다. 빈 문자열은 **살아 있는 댓글에서는 나올 수
없는 값이다** — `create-comment.request.dto.ts` 가 `@MinLength` 로 막는다. 그래도
`deleted` 플래그를 따로 두는 이유는, *"빈 본문 = 삭제"* 라는 암묵 규칙에 화면이 기대면
나중에 그 규칙이 깨질 때 **조용히** 틀리기 때문이다. 판정은 플래그로, 값은 빈 문자열로.

### 3-2. `comments.service.ts`

| 바꿀 것 | 어떻게 |
|---|---|
| `listNewer()` 의 `where` | `deletedAt: null` **제거** |
| `listPage()` 의 `where` | `deletedAt: null` **제거** |
| `rowSelect` | `deletedAt: true` 추가 |
| `toItem()` | 지워진 행이면 `{ id, createdAt, deleted: true, body: '', mine: false }` 로 끊어 돌려준다 |
| `list()` 의 `count` | **그대로** — `totalCount` 는 살아 있는 수다 |
| `listNewer()` 의 `deletedIds` | **그대로** |

`CommentRow` 타입에 `deletedAt: Date | null` 을 더한다.

### 3-3. 문서

- `docs/api_convention.md` — 댓글 항목 설명에 `deleted` 를 더한다
- `docs/result/backend/S15P21A503-723-event-comments-api.md` — "목록에서 빠진다" 서술에 **이 티켓에서 뒤집혔다는 표시**를 단다 (지우지 않는다. 그때의 판단 기록은 남는 편이 낫다)

### 3-4. 테스트

- 단위: `toItem` 분기 3 케이스 — 지워진 행의 `body`/`author`/`mine`, 세 모드에 묘비가 실리는지
- e2e: `🔴 소프트 삭제` 블록을 **"목록에 묘비로 남는다"** 로 고쳐 쓴다. `totalCount` 가 안 오르는 것, 본문이 응답 어디에도 없는 것을 함께 본다

## 4. 함정과 대응

### 4-1. 🔴 `author` 를 선택으로 바꾸면 **프론트 전체가 아니라 한 곳만** 바뀌어야 한다

지워진 댓글의 닉네임을 안 보내기로 하면 타입이 `author?: ...` 가 된다. `noUncheckedIndexedAccess` 를 쓰는 FE 에서 이건 **모든 사용처에 `?.` 를 퍼뜨릴 수 있는** 변경이다.

실제 사용처를 세어 보면 그렇지 않다:

| 파일 | `author` 를 쓰는가 |
|---|---|
| `lib/commentList.ts` | ❌ `id` 만 본다 |
| `hooks/useEventComments.ts` | ❌ |
| `components/CommentFeed.tsx` | ❌ |
| `components/CommentBubble.tsx` | ✅ **여기 하나** |

`CommentBubble` 이 묘비 분기를 **맨 위에서 먼저** 처리하면 그 아래 코드는 `author` 가 있는 경우만 본다. FE 타입을 `deleted` 로 가르는 판별 유니온으로 두면 컴파일러가 그걸 강제한다 — 724 에서 그렇게 한다.

⚠️ **`create()` 의 반환 타입도 같이 느슨해진다.** 작성 응답은 절대 묘비일 수 없는데
`CommentItemDto` 를 공유하므로 타입상으로는 `author?` 다. 여기에 별도 DTO 를 파지
않는다 — 필드가 하나 다른 클래스가 둘이 되면 Swagger 스키마도 둘이 되고, 화면이
판별 유니온을 쓰면 `deleted: false` 가지로 좁혀져서 실질적인 불편이 없다.

### 4-2. 🔴 `deletedAt: null` 을 빼는 것은 **느려지는 게 아니라 빨라진다**

직관과 반대라 적어 둔다. `deletedAt` 은 인덱스 `(eventId, id DESC)` 에 없다. 지금은 인덱스로 행을 찾은 뒤 **후처리 필터**로 지워진 것을 떨어뜨리고, `take` 를 채우려고 더 읽는다. 조건을 빼면 인덱스가 `ORDER BY` 까지 그대로 받아 정확히 `take` 행에서 멈춘다.

723 의 `deletedIds` 쿼리가 **이미 같은 이유로** 조건을 안 걸고 있다 ([comments.service.ts:111](../../../be/src/modules/comments/comments.service.ts#L111)). 같은 근거가 이제 목록에도 적용된다.

### 4-3. ⚠️ 한 페이지에 묘비가 섞이면 `hasMore` 의 의미가 미묘하게 바뀐다

`listPage` 는 `size + 1` 행을 읽어 넘치는지로 `hasMore` 를 정한다. 이제 그 20행에 묘비가 섞이므로 **"살아 있는 댓글 20개" 가 아니라 "행 20개"** 다. 극단적으로 한 페이지가 전부 묘비일 수 있다.

고치지 않는다. 화면은 묘비도 한 줄로 그리므로 **보이는 줄 수는 그대로 20** 이고, 오히려 지금이 일관된다. 다만 `totalCount`(살아 있는 수)와 목록 길이의 간극이 더 커지므로 DTO 주석에 적는다.

### 4-4. ⚠️ 폴링이 같은 삭제를 두 경로로 알린다

`after` 폴링에서 어떤 댓글이 **`after` 보다 새로우면서 지워져 있으면** `items` 에 묘비로도 오고 `deletedIds` 에도 낀다.

기존 e2e 가 정확히 그 모양이다 — `after=<kept>` 로 폴링하는데 `removed` 의 id 가 더 커서 양쪽에 다 걸린다. 화면은 둘 다 "묘비로 만들라" 로 해석하므로 결과가 같다. **멱등이라 막지 않는다.** 724 의 `removeDeleted` 가 *없애는* 대신 *표시하는* 함수로 바뀌면 자연히 성립한다.

`deletedIds` 를 없앨 수는 없다 — `items` 는 `id > after` 만 주므로 **이미 받아 둔(= `after` 이하) 댓글이 지워진 경우**를 알릴 길이 그것뿐이다.

### 4-5. 🔴 지워진 본문이 다른 경로로 새지 않는지

이 티켓의 요지는 본문을 **안 보내는 것**이다. `toItem` 한 곳에서 끊으므로 세 모드가 같은 보장을 받는다. 다만 `rowSelect` 는 여전히 `body` 를 **DB 에서 읽어 온다** — 응답 직전에 버린다. 읽지 않게 하려면 쿼리를 둘로 쪼개야 하는데, 새는 지점이 `toItem` 하나뿐이라 값하지 않는다. e2e 에서 응답 JSON 전체에 원문이 없는지로 검증한다.

### 4-6. ⚠️ 목록이 **묘비뿐**인 상태가 새로 생긴다

댓글 하나를 쓰고 지우면 `items` 는 묘비 1개, `totalCount` 는 0 이다. 지금까지는 그 조합이 나올 수 없었다(둘 다 0 이었다).

API 는 이게 맞다 — 지워졌다는 사실을 보여주는 것이 이 티켓의 목적이다. 다만 화면이 빈 상태를 `totalCount` 로 판정하면 **묘비 위에 "첫 댓글을 남겨 보세요" 가 겹친다.** 724 는 `comments.length` 로 판정하므로 괜찮지만, API 가 그 상황을 만든다는 것은 여기 적어 둔다.

### 4-7. ✅ 부수 효과 — `deletedIds` 의 "상위 50개" 근거가 더 단단해진다

723 은 `deletedIds` 를 조건 없이 최신 50행에서 뽑으면서 *"화면이 들고 있는 상위 50개와 같은 구간"* 이라고 적었다. **엄밀히는 틀렸었다** — 화면 목록은 지워진 것이 빠진 상태라 DB 상위 50행보다 더 과거까지 뻗어 있었다.

이제 화면도 묘비를 들고 있으므로 두 구간이 **실제로 같아진다.** 고칠 것은 없고, 723 이 남긴 주석의 근거가 사후에 맞아떨어지는 경우다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 세 모드가 묘비를 싣는다 | e2e — 작성 → 삭제 → 최초·`after`·`before` 각각 조회 |
| 작성 응답은 `deleted: false` | e2e — `POST` 직후 응답 |
| 묘비에 `author` 가 아예 없다 | e2e — `'author' in item` 이 false |
| 본문·닉네임이 안 샌다 | e2e — 응답 JSON 문자열에 원문·닉네임이 없다 |
| `totalCount` 가 안 오른다 | e2e — 삭제 전후 비교 |
| 행은 남아 있다 | 기존 e2e 케이스 유지 |
| 회귀 | `pnpm test` (단위 + e2e) |
| 타입·린트 | `pnpm lint` · `pnpm typecheck` — **MR 직전 각각 한 번** |

## 6. 하지 않을 것

- **프론트 렌더링** — 724 에서 한다. 이 티켓은 API 까지다
- **마이그레이션** — 스키마는 안 바뀐다. `deletedAt` 은 723 에 이미 있다
- **"관리자가 삭제함" 같은 다른 사유** — 지금 삭제 경로는 본인 삭제 하나뿐이다. 사유를 구분하는 필드를 미리 만들지 않는다
- **묘비 복구·수정** — 없다
- **`deletedIds` 제거** — 이미 받아 둔 항목을 묘비로 바꾸는 신호로 계속 쓴다

## 7. 열린 질문

### Q1. 지워진 댓글에 닉네임을 남길 것인가 — ✅ **안 남긴다** (2026-09-17 확정)

- 본문만 지우고 작성자를 남기면 *"누가 무언가를 썼다가 지웠다"* 가 영구히 박제된다. 그건 삭제라기보다 기록이다
- `mine` 도 안 보낸다. 보내면 지운 사람만 자기 묘비를 다르게 보게 되어 오히려 눈에 띈다
- 대가: `author` 가 선택 필드가 된다 (§4-1). 사용처가 한 곳이라 감당된다

검토했으나 택하지 않은 쪽: 닉네임을 남기면 `author` 가 필수로 유지되어 FE 변경이 더 작아진다. 대신 묘비가 `심플 · 1분 전 · 작성자에 의해 삭제되었습니다` 로 **이름을 달고** 남는다.

### Q2. 묘비를 **언제까지** 남길 것인가

지금 제안은 **영원히** 다. 오래된 묘비를 목록에서 빼는 규칙(예: 7일 지난 것)은 넣지 않는다 — 시연 기간이 그보다 짧고, 규칙이 생기면 `hasMore`·커서 계산이 같이 복잡해진다. 필요해지면 별도 티켓.
