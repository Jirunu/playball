# S15P21A503-809 · 베팅 이벤트 목록 응답에 댓글 수 추가

| | |
|---|---|
| 티켓 | [S15P21A503-809](https://ssafy.atlassian.net/browse/S15P21A503-809) |
| 제목 | [BE] 베팅 이벤트 목록 응답에 댓글 수(`commentCount`) 추가 |
| 브랜치 | `feature/S15P21A503-809-list-comment-count` (`bugfix/S15P21A503-806-admin-settleable-flag` `4cbc6fce` 에서 땄다 — §8-1) |
| 담당 | 조은진 (BE) |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) [DEV] 1.2 사용자가 배팅 목록을 조회한다 |
| 관련 | [S15P21A503-810](https://ssafy.atlassian.net/browse/S15P21A503-810) (blocks · FE 카드 표시) · [S15P21A503-723](https://ssafy.atlassian.net/browse/S15P21A503-723) · [S15P21A503-743](https://ssafy.atlassian.net/browse/S15P21A503-743) (댓글 소프트 삭제) |

**완료 기준 (티켓 원문)**

1. `GET /api/v1/betting-events` 의 각 항목에 `commentCount` 가 온다
2. 그 값이 `GET /api/v1/betting-events/:eventId/comments` 의 `totalCount` 와 일치한다
3. 댓글이 없는 이벤트는 `0` 이다 (`null` 아님)
4. Swagger 설명에 "사람 수가 아니라 글 수" 라는 점과 삭제 기준이 적혀 있다
5. 목록 쿼리가 이벤트당 한 번씩 세지 않는다 (N+1 없음)

---

## 1. 왜 이 작업이 필요한가

목록 카드 왼쪽 아래 `참여 10명` 옆에 **댓글 수**를 붙이려 한다(810). 그 값을 낼 곳이 지금
서버에 없다.

프론트가 지금 방식으로 구하려면 카드마다
`GET /api/v1/betting-events/:eventId/comments` 를 불러 `totalCount` 만 꺼내야 한다 —
**한 쪽(기본 20건)에 요청 20개**, 쪽을 넘길 때마다 다시 20개다. 게다가 그 요청은 댓글
본문·작성자까지 다 실어 오므로 숫자 하나를 얻으려고 페이지당 수백 행을 버리는 셈이다.

**810 은 이 티켓에 막혀 있다.** 여기서 칸이 나와야 카드를 그린다.

## 2. 현재 상태

### 2-1. 저장소에 `commentCount` 라는 이름이 없다

[`BettingEventItemDto`](../../../be/src/modules/betting-events/dto/betting-events-page.response.dto.ts)(`:79`)
에 댓글 관련 칸이 하나도 없다. 상세(`BettingEventDetailDto`)에도 없다.

### 2-2. 댓글 수를 아는 유일한 경로는 댓글 목록 API 다

```ts
// comments.service.ts:95  CommentsService.list
const totalCount = await this.prisma.eventComment.count({
  where: { eventId, deletedAt: null },
});
```

**이 한 줄이 완료 기준 2번이 말하는 "같은 기준" 의 정본이다.** 이벤트 하나당 한 번이라
목록에서 그대로 부를 수는 없다.

### 2-3. 🔴 `event_comments` 는 이 스키마의 첫 소프트 삭제고, 경로마다 기준이 갈린다

**댓글은 지워도 행이 남는다.** `deletedAt` 에 시각만 찍힌다
([`schema.prisma:1106`](../../../be/prisma/schema.prisma)) — 신고 기능이 없어서 문제 댓글을
나중에 확인할 방법이 DB 뿐이라 그렇게 정했다. 그래서 **조회마다 "그 행을 어떻게 볼 것이냐"
를 스스로 정해야 하고, 그 답이 셋으로 갈린다** (743 이후).

| 조회 | 그 행을 | 결과 |
|---|---|---|
| 댓글 목록 (`items`) | **싣는다 — 본문만 비운 묘비로** | 지운 댓글도 한 줄을 차지한다 |
| 댓글 수 (`totalCount`) | **뺀다** (`deletedAt IS NULL`) | 살아 있는 것만 센다 |
| 폴링 `deletedIds` | **읽어서 앱에서 고른다** | 지워진 id 만 뽑아 화면에 알린다 |

댓글 A · B · C 에서 B 를 지우면 같은 응답이 `items` 3줄 · `totalCount` 2 를 내놓는다.
**둘 다 맞다 — 세는 대상이 다르다.**

각 줄의 이유:

- **목록이 싣는 이유** — 723 은 걸렀다. 그랬더니 읽는 중에 위쪽 댓글이 지워지면 그 줄이
  통째로 사라져 아래가 위로 당겨졌다(읽던 자리가 튄다). 743 이 *"행은 싣되 내용만 비운다"*
  로 바꿨다 ([`comments.service.ts:333`](../../../be/src/modules/comments/comments.service.ts))
- **`totalCount` 가 빼는 이유** — 헤더의 `댓글 42개` 다. 지운 것까지 세면 숫자가 부푼다
- **`deletedIds` 가 다른 뜻인 이유** — ⚠️ 이 줄의 *"안 거른다"* 는 목록의 그것과 **다른
  말이다.** 응답에 싣는다는 뜻이 아니라 **쿼리에 `WHERE deletedAt IS NOT NULL` 을 안
  붙인다**는 뜻이다. `deletedAt` 이 인덱스에 없어서 조건을 붙이면 후처리 필터가 되고,
  지워진 게 드물수록(= 정상일수록) 50개를 채우려고 더 많이 훑는다. 조건 없이 최신 50행을
  읽고 앱에서 고른다

**우리가 따라갈 줄은 가운데다.** §3 에서 못 박는다.

### 2-4. 페이지 단위 집계 선례가 이미 있다 — `fetchPools`

[`fetchPools`](../../../be/src/modules/betting-events/betting-events.service.ts)(`:453`)
가 정확히 같은 모양의 문제를 이미 풀어 두었다.

```text
쪽 조회 → 그 쪽의 eventIds → groupBy({ by: ['eventId', …], where: { eventId: { in } } }) 한 번
```

[`queryEventPage`](../../../be/src/modules/betting-events/betting-events.service.ts)(`:820`)
가 `eventIds` 를 만들어 `fetchPools` · `fetchMyBets` · `fetchOdds` 에 차례로 넘긴다.
**새 집계가 들어갈 자리가 이미 나 있다.** 완료 기준 5번은 이 선례를 그대로 쓰면 자동으로
지켜진다.

### 2-5. 목록 카드 응답을 만드는 곳은 한 군데다

[`toItem`](../../../be/src/modules/betting-events/betting-events.service.ts)(`:1366`) 하나뿐이고,
관리자 항목([`toAdminItem`](../../../be/src/modules/betting-events/betting-events.service.ts) `:1458`)은
그 결과를 스프레드로 받아 칸을 더한다. `AdminBettingEventItemDto` 도
`extends BettingEventItemDto` 다 — **공개 DTO 에 칸을 더하면 관리자 목록도 같이 받는다**(§5-6).

## 3. 먼저 정한다 — 삭제된 댓글은 세지 않는다 (2026-09-18 사용자 확인)

티켓의 *"정해야 할 것"* 에 대한 답이다. **`deletedAt IS NULL` 만 센다** —
`comments.service.ts:95` 와 같은 조건, 즉 `totalCount` 와 같은 값이다. 완료 기준 2번이
그것을 요구한다.

> ⚠️ **티켓 본문의 걱정은 방향이 반대다.** 티켓은 *"카드에 `댓글 5개` 라 써 놓고 열었더니
> 3개면 화면이 거짓말"* 이라고 적었는데, 743 이후 댓글 목록은 **지워진 것도 묘비로 싣는다.**
> 그래서 실제로는 `items` 쪽이 더 길어진다 (`items` 는 차 있는데 `totalCount` 가 0 인
> 경우까지 가능하다 — `comments-page.response.dto.ts:129` 가 명시한다).
>
> **카드의 숫자가 맞춰야 할 상대는 `items.length` 가 아니라 댓글창 헤더의 "댓글 N개"** 이고,
> 그 헤더가 읽는 값이 `totalCount` 다. 두 숫자가 같으면 화면은 거짓말하지 않는다.

## 4. 대안 검토 — `_count` 를 카드 select 에 넣는 안은 안 쓴다

Prisma 7 이라 필터 걸린 관계 카운트를 쿼리 하나에 합칠 수 있다.

```ts
// EVENT_CARD_SELECT 에 넣는 안 (채택하지 않는다)
_count: { select: { comments: { where: { deletedAt: null } } } },
```

왕복이 하나 준다는 점은 맞지만 배제한다.

| 이유 | 내용 |
|---|---|
| 선례가 갈린다 | 같은 응답의 참여 인원·풀은 `fetchPools` 로 따로 센다. 댓글만 select 안에서 세면 *"집계는 어디서 하나"* 의 답이 두 개가 된다 |
| 목 픽스처가 전부 바뀐다 | [`EVENT_CARD_SELECT`](../../../be/src/modules/betting-events/betting-events.service.ts)(`:164`) 는 `findMany` 가 돌려주는 행의 모양이다. `_count` 를 넣으면 스펙의 `eventRow()` · `listRow()` 픽스처가 **전부** 그 칸을 갖고 있어야 한다 |
| 삭제 기준이 숨는다 | `deletedAt: null` 이 select 리터럴 안에 묻힌다. §2-3 처럼 갈리기 쉬운 규칙은 함수 하나에 주석과 함께 두는 편이 낫다 |

**왕복 한 번이 아깝지 않다.** 페이지당 1회 고정이고 `event_comments` 는
`@@index([eventId, id DESC])` 선두 칸으로 좁혀진다.

## 5. 무엇을 할 것인가

### 5-1. `betting-events.service.ts` — `fetchCommentCounts` 추가

`fetchPools` 바로 아래에 둔다. 모양을 일부러 맞춘다.

```ts
/**
 * 목록 한 쪽의 댓글 수를 한 번에 센다 (S15P21A503-809).
 *
 * 🔴 `deletedAt: null` 은 `CommentsService.list` 의 `totalCount` 와 **같은 조건이어야 한다.**
 * 갈리면 카드의 "댓글 N개" 와 댓글창 헤더의 숫자가 서로 다른 말을 한다.
 */
private async fetchCommentCounts(
  eventIds: readonly bigint[],
): Promise<Map<bigint, number>> {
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

> **댓글이 하나도 없는 이벤트는 `groupBy` 결과에 행이 아예 없다.** 그래서 `Map` 에 열쇠가
> 없고 읽는 쪽이 `?? 0` 으로 받는다 — 완료 기준 3번(`null` 아닌 `0`)이 여기서 지켜진다.

### 5-2. `queryEventPage` · `toItem` 에 끼운다

```ts
// queryEventPage (:821 근처)
const pools = await this.fetchPools(eventIds);
const commentCounts = await this.fetchCommentCounts(eventIds);
const myBets = await this.fetchMyBets(eventIds, user);
```

`queryEventPage` 의 반환에 `commentCounts` 를 더하고, `listEvents` ·
`listEventsForAdmin` 이 그것을 `toItem` / `toAdminItem` 에 넘긴다. `toItem` 은 한 줄이다.

```ts
participantCount: countParticipants(pools, row),
commentCount: commentCounts.get(row.id) ?? 0,
```

> **`fetchOdds` 와 달리 실패를 삼키지 않는다.** 배당은 체인이라 못 읽을 수 있어
> `ODDS_UNREACHABLE` 폴백이 있지만, 이건 평범한 DB 조회다. 던져지면 목록이 500 이 되는 것이
> 맞다 — 조용히 `0` 으로 내보내면 *"댓글 없음"* 이라는 틀린 사실이 카드에 박힌다.

### 5-3. `dto/betting-events-page.response.dto.ts` — `commentCount` 칸

`participantCount`(`:172`) **바로 뒤**에 둔다. 티켓이 지정한 자리이고 같은 성격(집계 수)이다.

```ts
@ApiProperty({
  description:
    '이 이벤트에 달린 댓글 수 (S15P21A503-809).\n\n' +
    '**사람 수가 아니라 글 수다** — 한 사람이 열 번 쓰면 10 이다. 바로 위 ' +
    '`participantCount` 와 세는 대상이 다르다.\n\n' +
    '**지워진 댓글은 빼고 센다**(`deletedAt IS NULL`). ' +
    '`GET /betting-events/:eventId/comments` 의 `totalCount` 와 **같은 기준·같은 값**이다 ' +
    '— 카드의 숫자와 댓글창 헤더의 "댓글 N개" 가 어긋나면 안 된다.\n\n' +
    '⚠️ **댓글 목록의 `items` 길이와는 다르다.** 그쪽은 지워진 댓글도 묘비로 싣는다 ' +
    '(S15P21A503-743). 비교 대상은 `totalCount` 뿐이다.\n\n' +
    '댓글이 없으면 `0` 이고 `null` 이 아니다.',
  minimum: 0,
  example: 12,
})
commentCount!: number;
```

완료 기준 4번이 이 블록이다.

### 5-4. 🔴 단위 스펙 — 목에 `eventComment` 가 없으면 **기존 스펙이 전부 깨진다**

[`createService`](../../../be/src/modules/betting-events/betting-events.service.spec.ts)(`:289`)
의 Prisma 목에 `eventComment` 키가 없다. 새 코드가 `this.prisma.eventComment.groupBy` 를
부르는 순간 **목록을 부르는 스펙 전부가** `Cannot read properties of undefined` 로 죽는다.
구현과 같은 커밋에서 목을 먼저 넓힌다.

```ts
// 기본은 "댓글 없음" 이다 — 기존 스펙들이 그대로 통과해야 한다.
const commentGroupBy = jest.fn().mockResolvedValue([]);

const prisma = {
  …
  eventComment: { groupBy: commentGroupBy },
} as unknown as PrismaService;
```

`Mocks` 타입과 반환값에도 `commentGroupBy` 를 더한다.

**붙일 곳** — `describe('BettingEventsService.listEvents')` 안의
`describe('카드 표시용 칸')`(`:1987`). 거기 `eventRow()` 픽스처가 이미 있다.

| 케이스 | 기대 |
|---|---|
| 두 이벤트에 댓글 3개·1개 | 각 카드에 `commentCount: 3` · `1` |
| `groupBy` 결과에 없는 이벤트 | `commentCount: 0` (`null`·`undefined` 아님) |
| 쪽에 이벤트가 여럿 | `eventComment.groupBy` 호출이 **정확히 1회**, `where.eventId.in` 에 그 쪽의 ID 전부 (완료 기준 5번) |
| 조회 조건 | 호출 인자에 `deletedAt: null` 이 있다 — §3 의 회귀 테스트 |
| 빈 페이지 | 행이 0개면 `groupBy` 를 **아예 안 부른다** |

### 5-5. 🔴 e2e — `clearEvents` 에 `eventComment` 를 먼저 더한다

[`betting-events-list.e2e-spec.ts`](../../../be/test/betting-events-list.e2e-spec.ts) 의
`clearEvents`(`:144`)가 `bet` → `bettingOption` → `kboGame` → `bettingEvent` 순으로 지운다.
**`eventComment` 가 빠져 있다.**

`EventComment.event` 관계는 `onDelete: Restrict` 다(`schema.prisma:1131`). 댓글을 심은
스펙이 뒷정리의 `bettingEvent.deleteMany` 에서 **FK 위반으로 걸려**, 이 티켓과 무관한
실패가 뒤따르는 스펙까지 번진다.

```ts
async function clearEvents(): Promise<void> {
  await prisma.bet.deleteMany({});
  await prisma.bettingOption.deleteMany({});
  // 댓글이 이벤트를 Restrict 로 잡는다 — 이벤트보다 먼저 끊는다 (S15P21A503-809).
  await prisma.eventComment.deleteMany({});
  await prisma.kboGame.deleteMany({});
  await prisma.bettingEvent.deleteMany({});
}
```

**붙일 케이스** — `describe('댓글 수')` 하나. `seedEvent` · `seedUser` 가 이미 있다.

| 케이스 | 기대 |
|---|---|
| 댓글 2개 + 그중 1개 소프트 삭제 | 목록 항목이 `commentCount: 1` |
| 같은 이벤트를 `GET :id/comments` 로 조회 | 그 응답의 `totalCount` 와 **같은 값** (완료 기준 2번) |
| 댓글 없는 이벤트 | `commentCount: 0` |

> 완료 기준 2번은 **두 API 를 한 스펙 안에서 실제로 불러 비교할 때만** 증명된다. 값을
> 상수로 단언하면 나중에 한쪽 기준이 바뀌어도 둘 다 초록이다.

### 5-6. 관리자 목록도 이 칸을 받는다 — 그대로 둔다 (결정)

`AdminBettingEventItemDto extends BettingEventItemDto` 이고 `toAdminItem` 이 `toItem` 을
스프레드하므로, 관리자 목록 응답에도 `commentCount` 가 실린다.

**막지 않는다.** 806 이 `settleable` 을 관리자 DTO 에만 둔 것과 반대로 보이지만 기준은 같다 —
*"그 목록이 여는 다음 동작에 필요한가"* 가 아니라 **"싣는 것이 해로운가"** 다. `settleable`
은 관리자만의 판정이라 공개에 실으면 뜻이 없고, 댓글 수는 공개 정보이며 쿼리도 같은 쪽에서
이미 한 번 돈다. **막으려면 `toAdminItem` 에서 칸을 지우는 코드를 따로 써야 한다** — 없애는
일에 코드를 더 쓰는 셈이다.

관리자 e2e([`admin-betting-events-list.e2e-spec.ts`](../../../be/test/admin-betting-events-list.e2e-spec.ts))에는
케이스를 더하지 않는다. 같은 `toItem` 이 만든 값이라 공개 쪽에서 이미 증명된다.

## 6. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 카드에 값이 실린다 | §5-4 단위 테스트 — `pnpm test` |
| 2 | 삭제된 댓글을 빼고 센다 | §5-5 e2e — 소프트 삭제 시드에서 `commentCount: 1` |
| 3 | `totalCount` 와 일치 | §5-5 e2e 가 두 API 를 실제로 부른다 (완료 기준 2번) |
| 4 | 댓글 없으면 `0` | 단위 + e2e 양쪽 |
| 5 | N+1 없음 | `eventComment.groupBy` 호출 횟수 단언 + 목록 e2e 를 돌리며 Prisma 쿼리 로그 확인 |
| 6 | 기존 목록 스펙 불변 | `pnpm test` — §5-4 의 목을 넓히지 않으면 여기서 무더기로 깨진다 |
| 7 | Swagger 문구 | `pnpm dev` → `/api/docs` 에서 `commentCount` 설명에 "글 수" · 삭제 기준이 보인다 |
| 8 | 타입·린트 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

> ⚠️ 5번의 쿼리 로그 확인은 로컬 DB(`pnpm infra:up`)가 떠 있어야 한다. 못 돌리면
> **결과 문서에 "실행하지 못한 검증" 으로 적는다.** 호출 횟수 단언은 목으로 이미 걸린다.

## 7. 하지 않을 것

- **FE 를 건드리지 않는다.** 카드 표시는 [810](https://ssafy.atlassian.net/browse/S15P21A503-810) 이다.
  공개 파서([`publicBettingEventsApi.ts:167`](../../../fe/src/features/betting-events/api/publicBettingEventsApi.ts))는
  모르는 칸을 그냥 버리므로 이 MR 만 먼저 머지돼도 화면은 그대로다
- **상세 응답(`GET /betting-events/:id`)에 더하지 않는다.** 상세 화면은 댓글창을 이미 띄우고
  그 헤더가 `totalCount` 를 직접 받는다 — 한 화면에 같은 숫자를 두 경로로 주게 된다
- **`CommentsService` 를 건드리지 않는다.** `totalCount` 계산이 정본이고 이 티켓은 그것을
  **따라가는** 쪽이다
- **댓글 수로 정렬·필터하지 않는다.** 요청받지 않았고, 정렬은 `reorderTiesByParticipants`
  까지 걸려 있는 구간이라 칸 하나 더한다고 붙일 곳이 아니다
- **마이그레이션·새 컬럼·비정규화 카운터를 만들지 않는다.** 조회 시점 집계다. `betting_events`
  에 `comment_count` 를 들고 다니면 댓글 작성·삭제 경로가 그것을 갱신해야 하고 인덱서와
  소유권이 얽힌다
- **묘비를 세는 두 번째 기준을 만들지 않는다** (§3)
- **`fetchPools` 와 한 쿼리로 합치지 않는다.** 다른 표다
- **응답 칸 이름을 `comments` 로 줄이지 않는다.** 티켓이 `commentCount` 로 지정했고
  `participantCount` 와 짝이 맞는다

## 8. 열린 질문

### 8-1. 브랜치를 어디서 딸까 — 806 머지를 기다릴지

806 은 커밋·푸시까지 끝났고(`2af9524b` · `4cbc6fce`, `develop` 보다 2개 앞) 머지만 남았다.
809 가 건드릴 파일 중 **둘이 그 커밋들과 겹친다.**

| 파일 | 806 이 건드린 줄 | 809 가 건드릴 줄 | 겹침 |
|---|---|---|---|
| `betting-events.service.ts` | 758-763 · 1445-1454 · **1484-1489** | 480 근처 · 821 · 1420 · **1483** | 🔴 맞닿음 |
| `betting-events.service.spec.ts` | 3334 · 3448-3513 | `createService`(289) · `카드 표시용 칸`(1987) | 없음 |
| `dto/…-page.response.dto.ts` | **admin** dto | **공개** dto | 다른 파일 |
| `test/…-list.e2e-spec.ts` | **관리자** 스펙 | **공개** 스펙 | 다른 파일 |

부딪히는 지점은 `toAdminItem` 의 첫 줄 하나다.

```ts
// :1482~
return {
  ...this.toItem(row, closingThreshold, odds, pools, myBets),  // ← 809 가 인자를 더할 줄
  // `settleEvent` 의 마감 가드와 **같은 비교**다 — …           // ← 806 이 넣은 블록
  settleable: …
```

**기능은 안 겹친다.** 806 은 *"확정을 눌러도 되나"*, 809 는 *"댓글 몇 개인가"* 로 서로의
판정을 읽지 않는다 — 응답을 조립하는 함수 하나를 같이 지나갈 뿐이라 순서가 어떻든 결과는
같다. 남는 문제는 텍스트 충돌 하나다.

**결정 (2026-09-18) — `bugfix/S15P21A503-806-admin-settleable-flag` 위에서 딴다.** 806 은 MR
까지 올라갔지만 백엔드 CI 가 오래 걸려 머지를 기다리면 시간이 놀게 된다. 겹침이 한 줄이고
기능이 독립이라 위에서 따는 비용이 작다.

**그래서 따라오는 것**

- 809 MR 의 대상 브랜치는 **806 브랜치**다. `develop` 으로 바로 올리면 806 커밋 2개가
  diff 에 섞여 보인다
- **806 이 먼저 머지돼야 809 가 머지된다.** 806 CI 가 깨져서 손보면 809 는 그 위로
  리베이스한다
- 커밋할 때 806 파일이 섞이지 않게 `git add` 경로를 하나씩 짚는다 (§5 의 파일만)

**확인 요청**: 806 머지를 기다릴까, 806 브랜치 위에서 바로 딸까.

### 8-2. 티켓 상태

아직 `해야 할 일` 이다. **806 을 닫고 나서** `진행 중` 으로 옮긴다 — 지금 옮기면 두 개가
동시에 진행 중으로 보인다.
