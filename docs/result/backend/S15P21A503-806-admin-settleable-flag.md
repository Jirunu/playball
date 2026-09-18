# [S15P21A503-806] 관리자 결산 가능 판정을 저장된 status 에서 분리

| | |
|---|---|
| 티켓 | [S15P21A503-806](https://ssafy.atlassian.net/browse/S15P21A503-806) |
| 브랜치 | `bugfix/S15P21A503-806-admin-settleable-flag` |
| 계획서 | [`docs/plan/backend/S15P21A503-806-admin-settleable-flag.md`](../../plan/backend/S15P21A503-806-admin-settleable-flag.md) |
| 상위 에픽 | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) [DEV] 1.5 관리자가 결과를 확정한다 |

**한 줄 결과** — 관리자 목록 응답에 `settleable` 한 칸을 더해 「결과 확정」 버튼의 판정을
`status` 에서 떼어냈다. 마감 여유 구간(로컬 15초 · 운영 45초)에 버튼이 미리 뜨고 누르면 409
로 거절되던 구간이 사라졌다.

---

## §0 개념 정리 — 한 이벤트에 마감이 두 개, 시계가 세 개다

이 문서에 계속 나오는 세 값부터 잡는다.

| 이름 | 값 | 무엇을 정하나 |
|---|---|---|
| **온체인 마감** | `closesAt` | 컨트랙트와 확정 API 가드가 보는 값. **결과 확정이 언제부터 되는가** |
| **화면 마감** | `displayClosesAt` = `closesAt − CLOSE_MARGIN_SECONDS` | 베팅 접수가 언제 닫히는가 |
| **여유 구간** | 그 둘 사이 (로컬 15초 · 운영 45초) | 접수는 닫혔고 확정은 아직인 시간 |

여유 구간이 존재하는 이유는 **막판 베팅이 체인에서 거절되는 것을 막기 위해서**다. 접수를
먼저 닫아 두고, 남은 베팅을 `closesAt` 전에 체인으로 밀어 넣을 시간을 번다.

그리고 이 구간을 여는 주체가 **릴레이어 마감 잡**이다.

```
closesAt − 15s          closesAt
    │                      │
    ▼                      ▼
────┼──────────────────────┼────────▶
    │   여유 구간           │
    │                      └─ 확정 API 가드가 열린다
    └─ 릴레이어가 DB status 를 CLOSED 로 UPDATE
       (같은 틱에 잔여 베팅 드레인이 돈다)
```

## §1 무엇이 문제였나

**「결과 확정」 버튼이 여유 구간 동안 떠 있었고, 누르면 409 `EVENT_NOT_CLOSED` 였다.**

세 곳이 서로 다른 시각을 보고 있었다.

| 무엇 | 보는 시각 |
|---|---|
| 릴레이어가 DB `status` 를 `CLOSED` 로 쓰는 시점 | `closesAt − margin` (**화면 마감**) |
| 확정 API(`POST :id/settlement`)가 통과시키는 시점 | `closesAt` (**온체인 마감**) |
| FE 가 버튼을 여는 조건 | `status === 'CLOSED'` |

첫 줄과 둘째 줄의 간격이 그대로 어긋난 구간이 된다.

### 789 가 왜 이걸 못 메웠나

[S15P21A503-789](https://ssafy.atlassian.net/browse/S15P21A503-789) 는 관리자 목록의 **조회
시점 판정 기준**을 화면 마감에서 온체인 마감으로 바꿨다. 그런데 파생 함수는 방향이 하나다.

```ts
function deriveStatus(stored, closesAt, closingThreshold) {
  if (stored === OPEN && closesAt <= closingThreshold) return CLOSED;
  return stored;   // ← 저장값이 이미 CLOSED 면 그대로 나간다
}
```

**릴레이어가 저장값을 먼저 `CLOSED` 로 바꿔 버리므로 파생이 적용될 기회가 없다.** 789 는
*"릴레이어가 아직 안 돈 구간"* 을 고쳤고, *"릴레이어가 이미 돈 구간"* 이 남아 있었다.

### 배제한 두 안 — 코드를 읽어 보니 실제로 막혀 있다

**C안 · 릴레이어를 늦춘다** → 같은 틱에서 `closeExpiredEvents` → `drainClosedEventsBatches`
순으로 도는데, 드레인의 조회 조건이 `event: { status: CLOSED }` 다. 조기 `CLOSED` 가 *"잔여
베팅을 체인으로 밀어 넣어라"* 의 **방아쇠**다. 늦추면 여유 구간의 존재 이유가 사라진다.

**B안 · 응답에서 `status` 를 `OPEN` 으로 되돌린다** (FE 변경 0줄) → **필터가 따라오지 못한다.**

```ts
// buildStatusFilter
if (status === CLOSED) {
  return { OR: [{ status: CLOSED },                              // ← 조기 CLOSED 가 걸린다
                { status: OPEN, closesAt: { lte: closingThreshold } }] };
}
```

필터는 DB 쿼리라 되돌릴 수 없다. `?status=CLOSED` 가 돌려준 항목이 화면에서 `OPEN` 배지를
달게 된다 — 789 가 e2e 로 못 박은 *"필터와 표시가 같은 기준을 쓴다"* 를 반대 방향으로 깨는
것이다.

### 그래서 A안 — 묻는 것이 다르면 칸도 달라야 한다

`status` 는 *"이 이벤트가 어느 단계인가"* 이고, 버튼이 묻는 것은 *"지금 확정 요청이
통과하는가"* 다. **한 칸으로 두 질문에 답하려 하면 둘 중 하나가 틀린다.**

## §2 구조 — 무엇을 어디서 바꿨나

### 바뀐 흐름

```
        [이전]                                [이후]
릴레이어 ─ status=CLOSED ─┐           릴레이어 ─ status=CLOSED ─┐
                         │                                    │
                         ▼                                    ▼
                    관리자 목록 응답                      관리자 목록 응답
                         │                              ┌─────┴─────┐
                         │ status                status │           │ settleable
                         ▼                              ▼           ▼
                  canSettleBettingEvent           상태 배지    canSettleBettingEvent
                         │                                          │
                         ▼                                          ▼
                   「결과 확정」 버튼                          「결과 확정」 버튼
                   (여유 구간에 잘못 열림)                  (closesAt 부터 열림)
```

**`status` 는 그대로 둔다.** 배지·필터·정렬은 한 글자도 안 바뀌었다.

### 파일별 변경

| 파일 | 무엇 |
|---|---|
| `be/…/dto/admin-betting-events-page.response.dto.ts` | `AdminBettingEventItemDto.settleable` 추가 |
| `be/…/betting-events.service.ts` | `toAdminItem` 이 그 값을 계산. JSDoc 두 곳 갱신 |
| `be/…/admin-betting-events.controller.ts` | Swagger 설명에 789 서술의 **경계**를 붙임 |
| `docs/design_priority.md` | 같은 정정 (완료 기준 3번) |
| `fe/…/model/types.ts` | 타입에 칸 추가 + `canSettleBettingEvent` 가 그것을 봄 |
| `fe/…/api/adminBettingEventsApi.ts` | 파서가 그 칸을 **필수 검사** |
| `be/…/betting-events.service.spec.ts` | 단위 6개 |
| `be/test/admin-betting-events-list.e2e-spec.ts` | e2e 4개 |

**릴레이어(`be/src/relayer/`)는 한 줄도 건드리지 않았다.**

## §3 코드 — 왜 그렇게 썼나

### 3-1. 계산은 한 줄이고, 새 조회가 없다

```ts
// toAdminItem
const reflected = row.status === SETTLED || row.status === CANCELLED;

return {
  ...this.toItem(row, closingThreshold, odds, pools, myBets),
  settleable: !reflected && row.closesAt.getTime() <= closingThreshold.getTime(),
  pendingFinalization: ...,
};
```

- `reflected` 는 `pendingFinalization` 이 **이미 세어 둔 값**이다. 다시 세지 않는다
- `closingThreshold` 는 관리자 경로에서 `new Date()` 이고, 이는 `settleEvent` 가드의
  `Date.now()` 와 같은 기준이다 — **두 번째 시계를 만들지 않았다**
- 새 컬럼·마이그레이션 없음. 조회 시점 계산이다

**`deriveStatus` 를 재사용하지 않았다.** 파생 `CLOSED` 는 *조기 `CLOSED`* 와 *마감이 지난
`CLOSED`* 를 구분하지 못한다. 그 구분이 이 티켓 전부라 재사용하면 아무것도 안 고쳐진다.

### 3-2. `??` 폴백은 목업 전용이고, 실서버에서는 돌지 않는다

```ts
// fe/src/features/betting-events/model/types.ts
export function canSettleBettingEvent(
  event: Pick<BettingEvent, 'status' | 'settleable'>,
): boolean {
  return event.settleable ?? event.status === 'CLOSED'
}
```

폴백이 필요한 이유는 **목업 어댑터의 관리자 목록이 공개 파서를 거치기 때문**이다
(`mockBettingEventsAdapter` → `publicBettingEventsApi.parseBettingEventPage`). 거기서는 이
칸이 실리지 않는다. 목업에는 릴레이어가 없어 조기 `CLOSED` 자체가 생기지 않으므로 예전 규칙이
여전히 맞다.

문제는 **실서버에서도 조용히 폴백으로 떨어지면 버그가 되돌아온다**는 것이다. 그래서 파서에서
막았다.

```ts
// fe/src/features/betting-events/api/adminBettingEventsApi.ts
typeof value.settleable !== 'boolean'   // ← 없으면 TypeError 를 던진다
```

| 경로 | `settleable` | 판정 | 서버가 칸을 빼먹으면 |
|---|---|---|---|
| `http` | 파서가 필수 검사 | 서버 계산값 | **그 자리에서 터진다** |
| `mock` | 없음 | `status === 'CLOSED'` | 해당 없음 |

### 3-3. 새 칸이 여는 문을 하나로 묶었다

`canCancelBettingEvent` 는 **`status` 그대로 뒀다.** 취소는 마감 전에도 가능해서
(`OPEN` 또는 `CLOSED`) 조기 `CLOSED` 가 그 판정을 어긋나게 만들지 않는다. 고장나지 않은 것을
같이 옮기지 않았다.

상태 배지·필터·정렬도 손대지 않았다. **`settleable` 을 읽는 곳은 `canSettleBettingEvent`
하나다.**

### 3-4. 789 의 문서 서술에 경계를 붙였다 (완료 기준 3번)

789 는 Swagger 와 `docs/design_priority.md` 에 *"관리자 목록은 온체인 마감(`closesAt`)으로
판정한다"* 라고 적었다. **저장값이 `OPEN` 인 동안에만 참이다.** 지우지 않고 경계를 붙였다 —
789 의 결정 자체는 유효하고(릴레이어 폴링 지연 구간은 여전히 그것이 막는다), 틀린 것은 그
서술의 **범위**였다.

```
"…온체인 마감으로 판정한다. 그 판정은 저장값이 OPEN 인 동안에만 적용된다 —
 릴레이어 마감 잡이 화면 마감에 저장값을 CLOSED 로 바꾸면 조회 시점 판정이 개입할
 여지가 없다. 그래서 결과 확정 가능 여부는 status 가 아니라 settleable 이 답한다."
```

## §4 검증 결과

### 4-1. 살아 있는 로컬 서버에서 마감 경계를 넘겼다

마감 100초 뒤 이벤트를 만들고 5초마다 관리자 목록을 찍었다 (로컬 여유 구간 15초).

```
T   15.0s  status=OPEN     settleable=False
T   10.0s  status=CLOSED   settleable=False   ← 릴레이어가 미리 닫았다
T    4.9s  status=CLOSED   settleable=False   ← 예전에는 여기서 버튼이 떴다
T   -0.2s  status=CLOSED   settleable=True    ← closesAt 정각
T  -15.7s  status=CLOSED   settleable=True
```

이어서 `settleable: true` 인 상태로 확정 요청을 실제로 보내 **200** 을 받았다. 칸과 가드가
양방향으로 맞는다.

Swagger 스키마 확인 — `settleable` 이 `AdminBettingEventItemDto` 에만 있고 공개
`BettingEventItemDto` 에는 없다.

### 4-2. 화면 (사용자 확인)

`/admin/events` 에서 두 분기를 눈으로 확인했다.

| 구간 | 카드 | 버튼 |
|---|---|---|
| 베팅 마감 + 여유 구간 | 마감 표시됨 | **「결과 확정」 없음** |
| 베팅 마감 + `closesAt` 경과 | 마감 표시됨 | **「결과 확정」 있음** |

### 4-3. 자동 검증

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest src/modules/betting-events` | **225 passed** (신규 6 포함) |
| `pnpm --filter be test:e2e -- admin-betting-events-list` | **29 passed** (신규 4 포함) |
| `pnpm typecheck` | ✅ 1회 |
| `pnpm lint` | ✅ 1회 |

신규 단위 테스트가 덮는 것:

| 케이스 | 기대 |
|---|---|
| 저장 `CLOSED` + `closesAt` 이 미래 (**여유 구간**) | `status: 'CLOSED'` · `settleable: false` |
| 저장 `OPEN` + 마감 지남 | `true` |
| 저장 `CLOSED` + 마감 지남 | `true` |
| `SETTLED` · `CANCELLED` | `false` |
| 공개 목록 항목 | 칸이 없다 |

## §5 아직 안 끝난 것 / 남은 위험

### 목업 어댑터 회귀를 안 돌렸다

`VITE_BETTING_EVENTS_ADAPTER=mock` 으로 `/admin/events` 를 띄워 **확정 버튼이 전과 같이
뜨는지** 확인하지 못했다. 로컬 `fe/.env` 가 전부 `http` 이고 그 파일을 이 티켓에서 바꾸지
않았다. 근거는 코드뿐이다 — 목업 경로에서는 `settleable` 이 `undefined` 라 `??` 폴백이
예전 규칙(`status === 'CLOSED'`)으로 떨어진다.

### `settleable` 은 "성공한다" 가 아니다

마감 가드를 통과한다는 것까지다. 이 칸이 보지 않는 것:

- **체인이 되돌리는 경우** (`EVENT_CHAIN_REJECTED`)
- **이미 나간 확정 요청** (`pendingFinalization`) — 지금 FE 는 이 칸을 읽지 않아서, 관리자가
  요청을 보낸 뒤 새로고침하면 버튼이 그대로 있다. **이 티켓 이전과 같은 동작**이고 일부러
  건드리지 않았다 (섞으면 버튼이 사라지는 경로가 하나 더 생긴다)

### 상세 응답에는 이 칸이 없다

확정 버튼은 관리자 **목록 카드**에만 있다. 상세(`GET /betting-events/:id`)에 확정 동작이
붙는 날 같은 칸이 필요해진다.

### 실사용 영향은 원래 크지 않았다

`closesAt = startsAt − 30분` 이고 결산은 경기가 끝난 뒤라, 관리자가 실제로 확정을 누르는
시점은 `closesAt` 으로부터 세 시간 반쯤 뒤다. 이번에 드러난 것도 마감을 1분 뒤로 잡고
경계에 일부러 서 있었기 때문이다.

### 손대지 않은 것

- 릴레이어 마감 잡 · 드레인 (`be/src/relayer/`)
- 공개 목록 · 상세 응답
- `status` 의 값 · 필터 · 정렬
- `CLOSE_MARGIN_SECONDS`
- `canCancelBettingEvent`
- `AdminBettingEventCard.tsx` (791 과 충돌 없음)
