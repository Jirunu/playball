# [S15P21A503-553] 이벤트 목록 응답에 카드 표시용 칸 추가 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-553](https://ssafy.atlassian.net/browse/S15P21A503-553) `[BE] 이벤트 목록 응답에 카드 표시용 칸 추가` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-553-list-card-fields` (develop 기준) |
| 담당 | 조은진 (BE) |
| 관련 | [S15P21A503-528](https://ssafy.atlassian.net/browse/S15P21A503-528) `[FE] 이벤트 목록 카드 개편` (완료) · FE 요청 문서 [`fe/docs/api/betting-events-list-card-fields.md`](../../../fe/docs/api/betting-events-list-card-fields.md) |

**완료 기준** (티켓 원문)

- `poolShareBp` · `pool` 이 상세와 같은 모양·뜻으로 목록 선택지에 실린다
- `participantCount` 가 항목에 실리고 `CONFIRMED` 기준이다
- `game` 이 상세와 같은 모양으로 항목에 실린다 (수동 생성 이벤트는 `null`)
- 목록 한 페이지의 집계 쿼리가 **1회**다 (건수에 비례해 늘지 않는다)
- 상세 DTO 의 비용 관련 서술과 "목록에는 없다" 서술을 갱신했다
- 비로그인에서 200 이다 (넷 다 개인 정보가 아니다)

---

## 1. 왜 이 작업이 필요한가

FE 가 목록 카드를 "참여 판단이 가능한 모양" 으로 개편했다(-528, 완료). 그런데 **카드가 쓰려는 값 중 넷이 목록 응답에 없다.** FE 는 그 칸들을 optional 로 타입에 넣고 파서를 *"있으면 받는다"* 로 만들어 둔 채 **목업으로만 화면을 켜 놓은 상태**다.

그 결과 지금 이런 일이 벌어진다.

```
목업 모드   비율 바 보임 · 참여 인원 보임        ← 개발자가 보는 화면
실서버      비율 바 없음 · 참여 인원 없음        ← 사용자가 보는 화면
```

FE 요청 문서가 *"BE 가 필드를 추가하면 프론트를 다시 고치지 않아도 실서버에서 켜집니다"* 라고 적고 있다. **이 티켓은 FE 코드를 한 줄도 건드리지 않고 그 차이를 없앤다.**

특히 비율 바는 반반으로 그릴 수 없다. 같은 폭 두 칸을 사용자는 50:50 으로 읽는데 실제가 25:75 면 화면이 없는 정보를 꾸며 낸 것이 된다. 그래서 FE 는 값이 없으면 퍼센트를 아예 안 그리게 해 뒀고, 그 자리가 지금 비어 있다.

---

## 2. 현재 상태

### 2-1. 목록과 상세가 가진 칸

| | 목록 `BettingEventItemDto` | 상세 `BettingEventDetailDto` |
|---|---|---|
| `options[].optionIndex` · `label` · `oddsBp` | O | O |
| `options[].pool` | X | O |
| `options[].poolShareBp` | X | O |
| `participantCount` | X | X (상세에도 없다) |
| `game` | X | O |
| `totalPool` | X | O (이번에 목록에 넣지 않는다 — §6) |

### 2-2. 지금 목록 한 페이지가 던지는 쿼리

[`betting-events.service.ts:311` `queryEventPage`](../../../be/src/modules/betting-events/betting-events.service.ts#L311)

```
① bettingEvent.count       (where)
② bettingEvent.findMany    (where · orderBy createdAt desc · skip/take · options 조인)
③ fetchOdds                (체인 멀티콜 1회 — 페이지 전체를 같은 블록에서 읽는다)
```

공개 목록(`listEvents`)과 관리자 목록(`listEventsForAdmin`)이 이 함수를 공유한다. 관리자 쪽만 `pendingFinalization` 한 칸을 더 붙인다.

### 2-3. 상세가 같은 계산을 이미 하고 있다

[`betting-events.service.ts:415`](../../../be/src/modules/betting-events/betting-events.service.ts#L415)

```ts
const sums = await this.prisma.bet.groupBy({
  by: ['optionIndex'],
  where: { eventId: id, status: { in: POOLED_BET_STATUSES } },
  _sum: { amount: true },
});
```

`POOLED_BET_STATUSES` 는 `['CONFIRMED']` 하나다. 접수(`QUEUED`)를 빼는 이유가 [서비스 파일 66줄 근처 주석](../../../be/src/modules/betting-events/betting-events.service.ts#L66)에 길게 적혀 있다 — 아직 체인에 없는 돈이라 더하면 온체인 풀과 반드시 어긋난다.

### 2-4. 갱신해야 하는 서술 두 곳

[`betting-event-detail.response.dto.ts`](../../../be/src/modules/betting-events/dto/betting-event-detail.response.dto.ts) 안에 이번 작업으로 **사실이 아니게 되는 문장**이 둘 있다.

| 자리 | 지금 문장 | 왜 틀리게 되나 |
|---|---|---|
| 파일 상단 주석 | *"목록은 페이지당 최대 100건이라 **건마다** 선택지별 집계를 돌리면 조회 비용이 뛴다"* | 건마다 돌지 않는다. 페이지 전체에 `IN` 을 거는 groupBy **1회**다 |
| `game` 필드 설명 | *"**목록 응답에는 이 칸이 없다.**"* | 이번에 생긴다 |

---

## 3. 무엇을 할 것인가

### 3-1. `betting-events.service.ts` — 집계 한 번을 더한다

`queryEventPage` 안, `findMany` 로 페이지를 읽은 **다음에** 그 페이지의 이벤트 ID 들로 groupBy 를 한 번 돈다.

```ts
// 페이지가 비면 IN () 을 만들지 않는다
const eventIds = rows.map((row) => row.id);
const sums = eventIds.length === 0 ? [] : await this.prisma.bet.groupBy({
  by: ['eventId', 'optionIndex'],
  where: { eventId: { in: eventIds }, status: { in: POOLED_BET_STATUSES } },
  _sum: { amount: true },
  _count: true,
});
```

- **`by` 에 `eventId` 를 더한 것이 전부다.** 상세와 같은 `where` · 같은 `POOLED_BET_STATUSES` 를 쓴다.
- `_sum`(지분)과 `_count`(인원)를 **같은 결과에서** 받는다. 쿼리가 둘로 늘지 않는다.
- `bets` 의 `@@index([eventId, status, batchId])` 선두 두 칸을 그대로 탄다.
- `findMany` 와 `Promise.all` 로 묶지 않는다 — **페이지 결과가 나와야 ID 를 알 수 있다.** 순차 2단계다.

**참여 인원에 `DISTINCT` 를 쓰지 않는 근거** — `bets` 의 `@@unique([eventId, walletAddress])`(1인 1이벤트 1회, [schema.prisma:434](../../../be/prisma/schema.prisma#L434))와 `users.walletAddress` 의 unique 가 겹쳐 **이벤트당 유저는 최대 1행**이다. 행을 세면 그것이 참여 인원이다.

`participantCount` 는 그 이벤트의 **선언된 선택지들**의 `_count` 합으로 만든다. 집계 결과를 통째로 더하지 않는 것은 상세의 `totalPool` 이 이미 쓰는 규칙과 같다 — 화면에 보이는 `pool` 들의 합과 어긋날 여지를 남기지 않는다.

### 3-2. `betting-events.service.ts` — `select` 에 `kboGame` 을 더한다

`queryEventPage` 의 `findMany` `select` 에 상세(`getEvent`)와 **같은 6칸**을 더한다.

```ts
kboGame: {
  select: { id: true, gameDate: true, startsAt: true,
            awayTeam: true, homeTeam: true, status: true },
},
```

변환은 이미 있는 `toGameDto()` 를 그대로 쓴다. **새 변환 함수를 만들지 않는다.**

### 3-3. `betting-events.service.ts` — `toItem` 이 새 칸을 채운다

`toItem` 의 `row` 타입에 `kboGame` 을 더하고, 집계 결과를 인자로 받는다. 선택지 변환은 **상세의 `toDetailOption()` 을 재사용한다** — 만들 모양이 상세와 같아서다.

`toAdminItem` 은 `toItem` 을 호출하므로 자동으로 따라온다. 관리자 목록 e2e 의 *"그 칸을 빼면 두 경로의 본문이 같다"* 단언은 그대로 성립한다.

### 3-4. `betting-events-page.response.dto.ts` — 칸 넷을 선언한다

- `BettingEventOptionDto` 에 `pool` · `poolShareBp` 추가 (§7 열린 질문 ①)
- `BettingEventItemDto` 에 `participantCount` · `game` 추가
- `game` 의 타입은 상세의 `BettingEventGameDto` 를 **import 해서 재사용**한다. 이 파일은 이미 같은 파일에서 `ODDS_UNAVAILABLE` 을 import 하고 있어 방향이 같다 — 순환이 생기지 않는다.

`game` 설명에 **홈/원정 판정 근거**를 적는다. 확인했다 — [`event-creation.worker.ts:187`](../../../be/src/modules/kbo-games/event-creation.worker.ts#L187) 이 `const labels = [game.awayTeam, game.homeTeam]` 로 만들므로 **자동 생성 이벤트는** `optionIndex 0 = 원정`, `1 = 홈` 이 확정이다. `game === null` 인 수동 생성 이벤트에는 그 규칙이 없다.

### 3-5. `betting-event-detail.response.dto.ts` — 서술 둘을 갱신한다

§2-4 표의 두 문장을 고친다. **설명 문구만 바꾼다 — 상세 응답의 칸은 하나도 건드리지 않는다.**

### 3-6. 스펙

| 파일 | 더할 것 |
|---|---|
| `be/src/modules/betting-events/betting-events.service.spec.ts` | `listEvents` 묶음에 ⓐ 선택지에 `pool`·`poolShareBp` 가 상세와 같은 값으로 실린다 ⓑ `participantCount` 가 `CONFIRMED` 만 센다 ⓒ `game` 이 실리고 연결 없으면 `null` 이다 ⓓ **집계 groupBy 호출이 페이지당 1회다** (건수 비례 아님) ⓔ 페이지가 0건이면 groupBy 를 아예 부르지 않는다 |
| `be/test/betting-events-list.e2e-spec.ts` | 비로그인 200 응답에 네 칸이 실린다 |

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 집계·조인 구현 | `pnpm test` — 위 ⓐ~ⓔ 가 통과 |
| 2. 쿼리 1회 보장 | 스펙 ⓓ 가 `prisma.bet.groupBy` mock 의 호출 횟수를 **1** 로 단언 (이벤트 3건 페이지) |
| 3. 비로그인 200 | e2e — 토큰 없이 `GET /api/v1/betting-events` 가 200 이고 네 칸이 있다 |
| 4. 관리자 경로 회귀 | 기존 e2e *"그 칸을 빼면 두 경로의 본문이 같다"* 가 그대로 통과 |
| 5. 상세 회귀 | 기존 `getEvent` 스펙 전부 통과 (상세 응답 모양 불변) |
| 6. MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** |

FE 는 고치지 않는다. 검증은 **응답 JSON 이 FE 파서가 읽는 모양인지**로 한다 — `poolShareBp` 는 number, `pool` 은 string, `participantCount` 는 number.

---

## 5. 하지 않을 것

- **FE 코드를 건드리지 않는다.** 파서가 이미 `typeof value.poolShareBp === 'number'` 로 받고 있다. `game` 을 읽어 `isHome`·`venue` 를 채우는 것은 FE 쪽 후속이다
- **`myBetPlaced` 를 넣지 않는다.** FE 요청 ②지만 이 티켓 범위가 아니다 — 로그인 여부에 따라 값이 갈려 비로그인 계약을 같이 설계해야 한다
- **경기장(`stadium`)을 넣지 않는다.** 티켓이 *"`game` 칸이 경기장이 들어갈 그릇"* 이라고 적고 별도 티켓으로 넘겼다
- **`totalPool` 을 목록에 넣지 않는다.** 티켓이 요청하지 않았고 카드도 쓰지 않는다. 필요하면 FE 가 `pool` 들을 더하면 된다
- **상세 응답의 칸을 바꾸지 않는다.** 상세에서 바뀌는 것은 설명 문구뿐이다
- **인덱스를 새로 만들지 않는다.** 기존 `@@index([eventId, status, batchId])` 로 충분하다
- **`poolShareBp` 를 `oddsBp` 에서 역산하지 않는다.** 출처가 다르다 (DB 집계 vs 체인)

---

## 6. 성능 — 늘어나는 비용

페이지당 DB 쿼리가 **3 → 4** 가 된다 (count · findMany · **groupBy** · 그리고 체인 멀티콜 1회). groupBy 는 페이지 크기(최대 100)에 `IN` 을 거는 **한 번**이고 건수에 비례해 늘지 않는다. 상세 DTO 주석이 걱정하던 "건마다 집계" 는 이 구조에서 생기지 않으며, 그 서술을 §3-5 에서 갱신한다.

---

## 7. 결정된 것 · 열린 질문

### ① 목록 선택지 DTO 를 상세 것과 합칠까, 따로 둘까 — **(가) 로 확정**

> **결정 (2026-09-14, 사용자 확인)** — **(가) 두 클래스 유지.** `BettingEventOptionDto` 에 `pool` · `poolShareBp` 를 더하고 상세의 `BettingEventDetailOptionDto` 는 그대로 둔다. 서비스의 변환 함수(`toDetailOption`)만 재사용한다.
>
> 논의에서 *"목록이 상세와 같아지면 상세 창의 의미가 없어지지 않나"* 가 나왔다. 확인한 것을 남긴다.
>
> - **DTO 클래스를 합치고 나누는 것은 보이는 정보와 무관하다.** 실리는 칸은 티켓이 정하고, 클래스 구조는 Swagger 문구가 한 벌이냐 두 벌이냐의 차이다.
> - 응답 수준에서는 지적이 맞다 — 이 작업 후 **상세 응답 ≈ 목록 항목 + `totalPool`** 이 된다.
> - 그러나 **상세 화면의 실체는 응답이 아니라 다른 API 들**이다. 베팅 폼 · 예상 수령액 견적(`usePayoutQuote`) · 지갑 카드 · AI 영역 넷(`PregameBriefPanel` 등)은 목록에 없다. 목록은 *고르는 곳*, 상세는 *거는 곳*이다.
> - 경계를 더 벌리는 안(목록은 비율만, `pool` 은 상세에만)도 검토했다. **카드가 `pool` 을 안 쓰는 것은 확인했다** (`BettingEventCard.tsx` 는 `poolShareBp`·`participantCount`·`venue`·`isHome` 만 읽는다). 다만 티켓 완료 기준이 `pool` 을 명시해 **티켓 수정이 필요해 채택하지 않았다.**

<details>
<summary>당시 비교표</summary>

### ① 목록 선택지 DTO 를 상세 것과 합칠까, 따로 둘까

이번 변경으로 목록 선택지와 상세 선택지의 **필드가 완전히 같아진다** (`optionIndex` · `label` · `oddsBp` · `pool` · `poolShareBp`). 두 클래스를 나눠 둔 유일한 이유였던 *"목록에 풀을 넣으면 비싸다"* 가 이번에 사라진다.

| | (가) 두 클래스 유지 ← **추천** | (나) 하나로 합치기 |
|---|---|---|
| 하는 일 | `BettingEventOptionDto` 에 두 칸을 더한다. 필드 선언이 두 파일에 중복된다 | 목록 DTO 가 `BettingEventDetailOptionDto` 를 그대로 쓴다 |
| Swagger | 목록·상세가 각자 문구를 가진다 (목록 카드 맥락 / 상세 맥락) | 한 문구를 공유. 상세의 긴 경고문이 목록 스키마에도 그대로 붙는다 |
| 위험 | 중복. 한쪽만 고치면 어긋난다 | **목록 응답 스키마 이름이 바뀐다.** 문서를 읽는 쪽이 영향을 받는다 |
| 최소 변경 | O — 상세 쪽 선언을 안 건드린다 | 상세 파일까지 바뀐다 |

**(가) 를 추천합니다.** 클래스는 나눠 두되 서비스의 변환 함수(`toDetailOption`)는 재사용해서, 실제 계산이 두 벌 되는 일은 막습니다. 값이 어긋날 위험은 계산 쪽에 있지 선언 쪽에 있지 않습니다.

</details>

### ② `participantCount` 를 상세에도 넣을까 — **넣지 않는다**

티켓이 **목록만** 말하고 있어 범위 밖으로 둔다. 상세에 넣는 것 자체는 `getEvent` 의 기존 groupBy 에 `_count: true` 한 줄이라 비용이 거의 없으므로, 필요해지면 **별도 티켓에서 한 줄로 끝난다.** 이 티켓에서 미리 넣지 않는다.
