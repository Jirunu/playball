# [S15P21A503-809] 베팅 이벤트 목록 응답에 댓글 수 추가

| | |
|---|---|
| 티켓 | [S15P21A503-809](https://ssafy.atlassian.net/browse/S15P21A503-809) |
| 브랜치 | `feature/S15P21A503-809-list-comment-count` (`bugfix/S15P21A503-806-admin-settleable-flag` 위) |
| 계획서 | [`docs/plan/backend/S15P21A503-809-list-comment-count.md`](../../plan/backend/S15P21A503-809-list-comment-count.md) |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) [DEV] 1.2 사용자가 배팅 목록을 조회한다 |
| 관련 | [S15P21A503-810](https://ssafy.atlassian.net/browse/S15P21A503-810) (이 티켓에 막혀 있던 FE) |

**한 줄 결과** — 목록 응답의 각 항목에 `commentCount` 를 더했다. 프론트가 카드마다 댓글 API
를 부르지 않아도 되고(한 쪽에 요청 20개 → 0개), 서버는 쪽당 집계 쿼리 **한 번**을 더 쓴다.

---

## §0 개념 정리 — 왜 "댓글 수" 가 두 개일 수 있나

이 문서 내내 나오는 것은 숫자 두 개다. **둘 다 맞는 값이고 서로 다르다.**

`event_comments` 는 이 스키마의 첫 **소프트 삭제** 테이블이다. 댓글을 지워도 행이 남고
`deletedAt` 에 시각만 찍힌다 — 신고 기능이 없어서 문제 댓글을 나중에 확인할 방법이 DB 뿐이다.

그래서 조회마다 "그 행을 어떻게 볼 것이냐" 가 갈린다 (S15P21A503-743).

| 값 | 지워진 댓글을 | 뜻 |
|---|---|---|
| 댓글 목록의 `items` | **싣는다** — 본문만 비운 **묘비**로 | 화면의 "삭제된 댓글입니다" 한 줄 |
| 댓글 목록의 `totalCount` | **뺀다** | 댓글창 헤더의 `댓글 42개` |

댓글 A · B · C 에서 B 를 지우면 같은 응답이 `items` 3줄 · `totalCount` 2 를 내놓는다.

**이 티켓이 더한 `commentCount` 는 `totalCount` 쪽이다.** 카드의 숫자가 맞춰야 할 상대는
목록의 길이가 아니라 **상세로 들어갔을 때 보이는 헤더**이기 때문이다. 둘이 다르면 사용자
눈에는 화면이 거짓말한 것으로 보인다.

## 1. 구조 — 값이 카드까지 가는 길

### 1-1. 전

프론트가 카드마다 댓글 API 를 불러 `totalCount` 만 꺼내야 했다.

```text
카드 20장 → GET .../101/comments   → totalCount 만 꺼내고 본문·작성자는 버림
          → GET .../102/comments
          → …20번… (쪽을 넘길 때마다 다시 20번)
```

### 1-2. 후

목록 요청 하나 안에서 끝난다.

```text
GET /api/v1/betting-events?page=1&size=20
  │
  ├─ ① 이벤트 20행 조회           → rows (id 101…120)
  ├─ ② 그 쪽의 eventIds 뽑기      → [101…120]
  │
  ├─ ③ 쪽 단위 집계 — 각각 쿼리 "한 번"
  │      fetchPools          참여 인원·풀     (기존)
  │      fetchCommentCounts  댓글 수          ← 이번에 추가
  │      fetchMyBets         내 참여 여부     (기존)
  │      fetchOdds           배당             (기존)
  │
  └─ ④ toItem 이 행 하나를 카드 한 장으로 합친다
```

③ 이 던지는 SQL 은 이 한 방이다.

```sql
SELECT event_id, COUNT(*) FROM event_comments
WHERE event_id IN (101, …, 120) AND deleted_at IS NULL
GROUP BY event_id;
```

**이벤트가 20개든 100개든 쿼리는 1개다.** `event_comments` 의
`@@index([eventId, id DESC])` 선두 칸을 탄다.

### 1-3. 바뀐 파일

```text
be/src/modules/betting-events/
├── betting-events.service.ts              ← 집계 함수 + 배선 + 칸 채우기
├── betting-events.service.spec.ts         ← Prisma 목 확장 + 5케이스
└── dto/betting-events-page.response.dto.ts ← commentCount 선언

be/test/
└── betting-events-list.e2e-spec.ts        ← 뒷정리 순서 + 3케이스
```

**마이그레이션도 새 컬럼도 없다.** 조회 시점 집계다.

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `fetchCommentCounts` — `fetchPools` 를 그대로 베꼈다

```ts
private async fetchCommentCounts(
  eventIds: readonly bigint[],
): Promise<CommentCountSnapshot> {
  // 빈 페이지에 IN () 을 만들지 않는다. `fetchPools` 와 같은 이유다.
  if (eventIds.length === 0) return new Map();

  const counts = await this.prisma.eventComment.groupBy({
    by: ['eventId'],
    where: { eventId: { in: [...eventIds] }, deletedAt: null },
    _count: true,
  });

  return new Map(counts.map((row) => [row.eventId, row._count]));
}
```

**새 방식을 만들지 않았다.** 같은 문제(쪽 단위 집계)를 이미 `fetchPools` 가 풀어 뒀고, 그
모양을 따르면 읽는 사람이 한 번만 배우면 된다.

`deletedAt: null` 한 조각이 §0 의 결정 전부다. 그 줄 위에 **왜 이 조건이어야 하는지**를
주석으로 박아 뒀다 — 나중에 누가 무심코 지우면 카드와 헤더가 조용히 갈라진다.

### 2-2. 없는 열쇠는 "모른다" 가 아니라 "0" 이다

`GROUP BY` 는 **댓글이 하나라도 있는 이벤트만** 행으로 돌려준다. 0개인 이벤트는 결과에 아예
없어서 `Map` 에 열쇠가 없다.

```ts
commentCount: commentCounts.get(row.id) ?? 0,
```

완료 기준의 *"댓글이 없는 이벤트는 `0` 이고 `null` 이 아니다"* 가 이 한 글자다.

> **`?? 0` 이 조용한 폴백이 되는 경로는 없다.** 집계는 평범한 DB 조회라 실패하면 목록 조회
> 전체가 던진다(배당처럼 센티널로 삼키지 않는다). 그래서 `0` 이 나오는 경우는 *"정말 댓글이
> 없다"* 뿐이다.

### 2-3. 관리자 목록도 이 칸을 받는다

`toAdminItem` 이 `toItem` 의 결과를 스프레드하고 `AdminBettingEventItemDto` 가
`BettingEventItemDto` 를 상속하므로, 관리자 목록에도 `commentCount` 가 실린다.

**막지 않았다.** 같은 브랜치의 806 이 `settleable` 을 관리자 전용으로 둔 것과 반대로 보이지만
기준은 같다 — *"그 목록이 여는 다음 동작에 필요한가"* 가 아니라 **"싣는 것이 해로운가"** 다.
`settleable` 은 공개 화면에 뜻이 없는 값이고, 댓글 수는 공개 정보이며 쿼리도 같은 쪽에서 이미
한 번 돈다. 빼려면 오히려 **지우는 코드를 따로 써야 한다.**

### 2-4. Swagger 설명에 세 가지를 적었다

완료 기준이 요구한 것 + 읽는 사람이 헷갈릴 것.

1. **사람 수가 아니라 글 수** — 한 사람이 열 번 쓰면 10. 바로 위 `participantCount` 와 세는
   대상이 다르다
2. **삭제 기준** — `deletedAt IS NULL`, `totalCount` 와 같은 값
3. ⚠️ **`items.length` 와는 다르다** — 그쪽은 묘비까지 싣는다

### 2-5. 🔴 단위 스펙 — 목을 먼저 넓혀야 했다

`createService` 의 Prisma 목에 `eventComment` 키가 없었다. 새 코드가
`this.prisma.eventComment.groupBy` 를 부르는 순간 **목록을 부르는 스펙 전부**가
`Cannot read properties of undefined` 로 죽는다. 구현과 같은 커밋에서 같이 넓혔다.

```ts
// 기본은 "댓글 없음" 이라 기존 스펙들이 그대로 통과한다.
const commentGroupBy = jest.fn().mockResolvedValue([]);
… eventComment: { groupBy: commentGroupBy },
```

### 2-6. 🔴 e2e — 뒷정리 순서에 댓글을 끼워 넣었다

`clearEvents` 가 `bet → bettingOption → kboGame → bettingEvent` 순으로 지운다. 여기에
`eventComment` 가 없었다.

`EventComment.event` 는 `onDelete: Restrict` 다. 댓글을 심은 스펙이 뒷정리에서 **FK 위반으로
죽고**, 그 실패가 댓글과 아무 상관 없는 뒤 스펙들까지 번진다. 이벤트보다 먼저 끊는다.

```ts
await prisma.bettingOption.deleteMany({});
// 댓글이 이벤트를 Restrict 로 잡는다 — 이벤트보다 먼저 끊는다 (S15P21A503-809).
await prisma.eventComment.deleteMany({});
await prisma.kboGame.deleteMany({});
await prisma.bettingEvent.deleteMany({});
```

### 2-7. 완료 기준 2번은 **두 API 를 실제로 불러** 비교했다

```ts
const page = asPage(await get(undefined).expect(200));
const comments = await request(app.getHttpServer())
  .get(`${PATH}/${eventId}/comments`)
  .expect(200);

expect(page.items[0]?.commentCount).toBe(totalCount);
// 묘비까지 실리는 목록 길이와는 원래 다르다는 것도 같이 박아 둔다.
expect(items).toHaveLength(3);
```

값을 상수로 단언했다면 나중에 한쪽 기준만 바뀌어도 둘 다 초록이다. **서로를 기준으로**
비교해야 갈라지는 순간 깨진다.

## 3. 검증 결과

| 무엇 | 명령 | 결과 |
|---|---|---|
| 단위 (해당 스펙) | `pnpm --filter be exec jest betting-events.service.spec.ts` | **188 passed** (신규 5) |
| 단위 (백엔드 전체) | `pnpm --filter be test` | **통과** |
| e2e (목록 2종) | `pnpm --filter be test:e2e -- betting-events-list` | **71 passed** (신규 3) |
| 타입 | `pnpm typecheck` | **통과** |
| 린트 | `pnpm lint` | **통과** |

신규 케이스가 실제로 보는 것:

| 케이스 | 무엇을 막나 |
|---|---|
| 이벤트별로 3개·1개를 나눠 싣는다 | 집계 결과가 섞여 남의 댓글 수가 뜨는 것 |
| 집계에 없는 이벤트는 `0` | `undefined`·`null` 이 응답에 새는 것 |
| `deletedAt: null` 로 묻는다 | 지워진 댓글까지 세어 헤더와 갈리는 것 |
| 집계 호출이 쪽당 1회 | N+1 (완료 기준 5번) |
| 빈 페이지면 안 묻는다 | 쓸모없는 `IN ()` 왕복 |
| e2e — 소프트 삭제 1건 섞어 `commentCount: 1` | 실 DB 에서의 조건 오작동 |
| e2e — `totalCount` 와 값 비교 | 두 API 가 갈라지는 것 (완료 기준 2번) |
| e2e — 댓글 없으면 `0` | 완료 기준 3번 |

### 완료 기준 대조

| # | 기준 | 상태 |
|---|---|---|
| 1 | 각 항목에 `commentCount` 가 온다 | ✅ |
| 2 | `totalCount` 와 일치 | ✅ e2e 가 두 API 를 불러 비교 |
| 3 | 없으면 `0` (`null` 아님) | ✅ 단위 + e2e |
| 4 | Swagger 에 "글 수" · 삭제 기준 | ✅ §2-4 |
| 5 | N+1 없음 | ✅ 호출 횟수 단언 |

## 4. 곁다리 — 806 의 e2e 회귀를 찾아 고쳤다

이 작업 중 `betting-events-list.e2e-spec.ts` 의
`그 칸을 빼면 두 경로의 본문이 같다` 가 실패했다. **원인은 806 이었다.**

그 스펙은 *"관리자 목록 = 공개 목록 + 관리자 전용 칸"* 을 지키는 덫이다. 관리자 응답에서
전용 칸을 지우고 공개 응답과 `toEqual` 로 비교하는데, **지우는 칸 목록에
`pendingFinalization` 하나만** 적혀 있었다. 806 이 `settleable` 을 더하면서 전용 칸이 둘이
됐고 이 파일을 갱신하지 않았다.

덫이 제대로 울린 것이라 고칠 것은 덫이 들고 있는 **목록**이었다. 원인이 있는 곳에 고쳐야
그 MR 의 CI 가 초록이 되므로 **806 브랜치에 커밋했다** (`bd4dd6ff`).

## 5. 남은 것 · 위험

- **FE 는 아직 이 칸을 안 읽는다.** [810](https://ssafy.atlassian.net/browse/S15P21A503-810)
  이 카드에 그린다. 공개 파서가 모르는 칸을 버리므로 이 MR 만 먼저 머지돼도 화면은 그대로다
- **머지 순서가 묶여 있다.** 이 브랜치는 806 위에 있다 — **806 이 먼저 머지돼야 한다**
- **카드의 숫자는 쪽을 불러온 시점의 값이다.** 폴링을 붙이지 않았다. 카드에서 실시간일 이유가
  없고, 상세로 들어가면 댓글창이 자기 폴링으로 헤더를 맞춘다
- **상세 응답(`GET /betting-events/:id`)에는 더하지 않았다.** 상세 화면은 댓글창이 이미
  `totalCount` 를 직접 받는다 — 한 화면에 같은 숫자를 두 경로로 줄 이유가 없다
- **실행하지 못한 검증 없음.** 계획서 §6 의 5번(쿼리 로그 육안 확인)은 호출 횟수 단언으로
  대체했다 — 목이 `groupBy` 호출을 세고, 이벤트 3건에 1회인 것을 인자까지 확인한다
