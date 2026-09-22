# S15P21A503-806 · 관리자 결산 가능 판정을 저장된 status 에서 분리

| | |
|---|---|
| 티켓 | [S15P21A503-806](https://ssafy.atlassian.net/browse/S15P21A503-806) |
| 제목 | [BE] 관리자 결산 가능 판정을 저장된 `status` 에서 분리 |
| 브랜치 | `bugfix/S15P21A503-806-admin-settleable-flag` (`origin/develop` `4eee8410` 에서 땄다) |
| 담당 | 조은진 (BE) |
| 상위 에픽 | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) [DEV] 1.5 관리자가 결과를 확정한다 |
| 관련 | [S15P21A503-789](https://ssafy.atlassian.net/browse/S15P21A503-789) · [S15P21A503-791](https://ssafy.atlassian.net/browse/S15P21A503-791) (relates to) |

**완료 기준 (티켓 원문)**

1. 마감 여유 구간에 「결과 확정」 버튼이 뜨지 않고, `closesAt` 시점부터 뜬다
2. 릴레이어 마감 잡과 공개 목록·상세는 변경하지 않는다
3. 789 가 Swagger·`docs/design_priority.md` 에 적은 *"관리자 목록은 온체인 마감으로 판정한다"*
   서술이 실제 동작과 일치하게 된다

> **791 과의 관계** — 791(FE, 관리자 카드 마감 두 줄)은 아직 `develop` 에 없다. 이 브랜치는
> 791 이 건드린 파일(`fe/src/app/datetime.ts` · `BettingEventCard.tsx` ·
> `AdminBettingEventCard.tsx`)을 **한 개도 건드리지 않으므로** `develop` 에서 바로 땄다.
> 머지 순서는 상관없다.

---

## 1. 왜 이 작업이 필요한가

관리자 목록의 「결과 확정」 버튼이 **마감 여유 구간(로컬 15초 · 운영 45초) 동안 미리 뜨고,
누르면 409 `EVENT_NOT_CLOSED` 로 거절된다.** 791 작업 중 마감 경계에 서 있다가 발견했다
([791 계획서 §8](../frontend/S15P21A503-791-admin-card-close-times.md)).

### 1-1. 값이 세 곳에서 서로 다른 시각을 본다

| 무엇 | 보는 시각 | 코드 |
|---|---|---|
| 릴레이어 마감 잡이 DB `status` 를 `CLOSED` 로 쓰는 시점 | `closesAt − margin` (**화면 마감**) | [`relayer.service.ts:886`](../../../be/src/relayer/relayer.service.ts) `closeExpiredEvents` |
| 확정 API 가 통과시키는 시점 | `closesAt` (**온체인 마감**) | [`betting-events.service.ts:1092`](../../../be/src/modules/betting-events/betting-events.service.ts) `settleEvent` |
| FE 가 버튼을 여는 조건 | `status === 'CLOSED'` | [`types.ts:106`](../../../fe/src/features/betting-events/model/types.ts) `canSettleBettingEvent` |

첫 줄과 둘째 줄의 간격이 그대로 **버튼은 떠 있는데 API 는 거절하는 구간**이 된다.

### 1-2. 789 가 못 메운 이유 — 파생은 열린 것을 닫기만 한다

789 는 관리자 목록의 조회 시점 판정 기준(`closingThreshold`)을 화면 마감에서 온체인 마감으로
바꿨다. 그런데 파생 함수는 한 방향뿐이다.

```ts
// betting-events.service.ts:1703
function deriveStatus(stored, closesAt, closingThreshold) {
  if (stored === OPEN && closesAt <= closingThreshold) return CLOSED;
  return stored;   // ← 저장값이 이미 CLOSED 면 그대로 나간다
}
```

릴레이어가 `closesAt − margin` 에 **저장값을 먼저 `CLOSED` 로 바꿔 버리므로**, 파생이 적용될
기회 자체가 없다. 789 는 *"릴레이어가 아직 안 돈 구간"* 만 고쳤고, *"릴레이어가 이미 돈
구간"* 이 남았다.

### 1-3. 그래서 문서가 실제와 어긋나 있다 (완료 기준 3번)

789 가 Swagger([`admin-betting-events.controller.ts:107`](../../../be/src/modules/betting-events/admin-betting-events.controller.ts))와
[`docs/design_priority.md:49`](../../../docs/design_priority.md) 에 *"관리자 목록은 온체인
마감(`closesAt`)으로 판정한다"* 라고 적었다. **저장값이 `OPEN` 인 동안에만 참이다.**

## 2. 현재 상태

### 2-1. 릴레이어의 조기 `CLOSED` 는 없애면 안 된다

같은 틱에서 `closeExpiredEvents` → `drainClosedEventsBatches` 순으로 돈다
([`relayer.service.ts:254`](../../../be/src/relayer/relayer.service.ts)). 드레인의 조회
조건이 **`event: { status: CLOSED }`** 라, 조기 `CLOSED` 가 *"잔여 베팅을 `closesAt` 전에
체인으로 밀어 넣어라"* 의 방아쇠다. 여유 구간은 그 배치가 체인에 박힐 시간이다.

🔴 **그러므로 릴레이어를 늦추는 안(C안)은 배제된다.** 늦추면 막판 베팅이 마감 뒤에 도착해
체인에서 거절된다 — 여유 구간이 존재하는 이유 자체를 없애는 것이다.

### 2-2. 저장 `status` 를 응답에서 되돌리는 안(B안)도 배제된다

*"관리자 목록에서는 `CLOSED` 인데 `closesAt` 이 아직이면 `OPEN` 으로 되돌려 내보낸다"* 는 FE
변경이 0 줄이라 매력적이다. **필터가 따라오지 못한다.**

```ts
// betting-events.service.ts:2180  buildStatusFilter
if (status === CLOSED) {
  return { OR: [{ status: CLOSED },                              // ← 조기 CLOSED 가 여기 걸린다
                { status: OPEN, closesAt: { lte: closingThreshold } }] };
}
```

필터는 DB 쿼리라 되돌릴 수 없다. `?status=CLOSED` 가 돌려준 항목이 화면에서 `OPEN` 배지를
달고 있게 된다 — 789 가 *"필터가 표시와 다른 기준을 쓰면 안 된다"* 며 e2e 로 못 박은
바로 그 어긋남([`admin-betting-events-list.e2e-spec.ts:405`](../../../be/test/admin-betting-events-list.e2e-spec.ts))을
반대 방향으로 다시 만드는 것이다.

### 2-3. 그래서 A안 — 판정을 `status` 에서 떼어낸다

`status` 는 *"이 이벤트가 지금 어느 단계인가"* 이고, 버튼이 묻는 것은 *"지금 확정 요청을
보내면 통과하는가"* 다. **두 질문이 달라서 한 칸으로 답할 수 없다.** 답이 두 개면 칸도 두
개여야 한다.

응답에 `settleable` 한 칸을 더한다. 티켓이 정한 방향이고, 위 두 안을 배제한 근거가 §2-1 ·
§2-2 에 있다.

### 2-4. 계산에 필요한 값은 이미 손에 있다

[`toAdminItem`](../../../be/src/modules/betting-events/betting-events.service.ts) (`:1442`)
이 `row.closesAt` · `closingThreshold` 를 받고, 종결 여부는 **이미 한 줄로 세어 두었다.**

```ts
const reflected = row.status === SETTLED || row.status === CANCELLED;
```

새 조회도, 새 컬럼도, 마이그레이션도 없다.

### 2-5. FE 는 "한 줄" 이 아니다 — 네 군데다

티켓 본문은 *"FE 한 줄"* 이라고 적었다. 실제로 세어 보면 네 군데다.

| 파일 | 무엇 |
|---|---|
| [`model/types.ts:106`](../../../fe/src/features/betting-events/model/types.ts) | `canSettleBettingEvent` 의 판정 |
| 같은 파일 `:240` 근처 | `BettingEvent` 타입에 칸 추가 |
| [`api/adminBettingEventsApi.ts:150`](../../../fe/src/features/betting-events/api/adminBettingEventsApi.ts) | 파서가 그 칸을 읽는다 |
| [`adapters/mockBettingEventsAdapter.ts:589`](../../../fe/src/features/betting-events/adapters/mockBettingEventsAdapter.ts) | 목업 경로 — §3-4 |

⚠️ **목업 어댑터가 공개 파서를 거친다.** 관리자 목록도 목업에서는
`publicBettingEventsApi.parseBettingEventPage` 를 타므로(`mockBettingEventsAdapter.ts:551`)
`settleable` 이 실리지 않는다. 가드를 새 칸만 보게 바꾸면 **`VITE_BETTING_EVENTS_ADAPTER=mock`
에서 결과 확정 버튼이 영영 안 뜬다.** §3-4 에서 닫는다.

## 3. 무엇을 할 것인가

### 3-1. `dto/admin-betting-events-page.response.dto.ts` — `settleable` 칸 추가

`AdminBettingEventItemDto` 에 `settleable!: boolean` 을 더한다. **관리자 DTO 에만 둔다** —
공개 목록은 이 질문을 하지 않는다(다음 동작이 베팅이지 확정이 아니다).

`@ApiProperty` 설명에 담을 것:

- `status` 와 **무엇이 다른가** — `status` 는 저장값 기반이고 릴레이어가 여유 구간에 미리
  `CLOSED` 로 바꾼다. 이 칸은 `closesAt` 만 본다
- 뜻은 *"지금 `POST :id/settlement` 를 부르면 마감 가드를 통과한다"* 이지 **"성공한다"가
  아니다** — 체인이 되돌릴 수도, 이미 요청이 나가 있을 수도 있다
- `status: 'CLOSED'` + `settleable: false` 조합이 **정상**이라는 것 (여유 구간)

### 3-2. `betting-events.service.ts` `toAdminItem` — 한 줄 계산

```ts
const reflected = row.status === SETTLED || row.status === CANCELLED;

return {
  ...this.toItem(row, closingThreshold, odds, pools, myBets),
  // settleEvent 의 가드와 같은 비교여야 한다 (closesAt, 여유 구간 제외).
  settleable: !reflected && row.closesAt.getTime() <= closingThreshold.getTime(),
  pendingFinalization: ...,
};
```

`closingThreshold` 는 관리자 경로에서 `new Date()` 라(`:767`) `settleEvent` 의 `Date.now()`
와 같은 기준이다. **두 번째 시계를 만들지 않는다.**

> **`deriveStatus` 를 재사용하지 않는 이유** — 파생 `CLOSED` 는 *조기 `CLOSED`* 와 *마감이
> 지난 `CLOSED`* 를 구분하지 못한다. 그 구분이 이 티켓 전부다.

### 3-3. Swagger · `docs/design_priority.md` 문구 정정 (완료 기준 3번)

789 의 서술을 **지우는 것이 아니라 경계를 붙인다.**

| 파일 | 고칠 것 |
|---|---|
| `admin-betting-events.controller.ts` `@ApiOperation` | *"온체인 마감으로 판정한다"* → **저장값이 `OPEN` 인 동안에만** 그렇고, 릴레이어가 여유 구간에 먼저 `CLOSED` 로 바꾼다. 확정 가능 여부는 `settleable` 이 답한다 |
| `docs/design_priority.md:49` | 같은 한 문장에 `settleable` 을 한 절로 덧붙인다 |

### 3-4. FE — 가드가 새 칸을 보게 한다

```ts
// model/types.ts
/** 관리자 목록 응답에만 있는 칸. 공개 목록·상세에는 없다. */
settleable?: boolean

export function canSettleBettingEvent(
  event: Pick<BettingEvent, 'status' | 'settleable'>,
): boolean {
  // 목업 어댑터는 이 칸을 싣지 못한다(공개 파서를 거친다). 목업에는 릴레이어가 없어
  // 조기 CLOSED 자체가 생기지 않으므로, 거기서는 예전 규칙이 여전히 맞다.
  return event.settleable ?? event.status === 'CLOSED'
}
```

**`??` 를 조용한 폴백으로 두지 않는다.** `http` 경로에서는
`adminBettingEventsApi.parseBettingEvent` 가 `typeof value.settleable === 'boolean'` 을
**필수로 검사해 없으면 던진다.** 서버가 칸을 빼먹으면 화면이 조용히 옛 규칙으로 돌아가는 것이
아니라 그 자리에서 터진다.

| 경로 | `settleable` | 판정 |
|---|---|---|
| `http` (실서버) | 파서가 필수 검사 | 서버 계산값 |
| `mock` | 없음 | `status === 'CLOSED'` (릴레이어가 없어 참이다) |

**`AdminBettingEventCard.tsx` 는 건드리지 않는다.** 호출부 모양이 `canSettleBettingEvent(event)`
그대로라 791 과 충돌하지 않는다.

### 3-5. 테스트

**단위** — `betting-events.service.spec.ts` 의 `describe('BettingEventsService.listEventsForAdmin')`
에 붙인다. 픽스처 `listRow({ status, closesAt })` 가 이미 있다.

| 케이스 | 기대 |
|---|---|
| 저장 `CLOSED` + `closesAt` 이 아직 미래 (**여유 구간**) | `settleable: false`, `status: 'CLOSED'` — 이 티켓의 회귀 테스트 |
| 저장 `OPEN` + `closesAt` 지남 | `settleable: true` |
| 저장 `CLOSED` + `closesAt` 지남 | `settleable: true` |
| 저장 `SETTLED` · `CANCELLED` | `settleable: false` |
| 공개 목록 항목 | 그 칸이 없다 |

**e2e** — `be/test/admin-betting-events-list.e2e-spec.ts` 에 `describe('결산 가능 판정')` 을
더한다. `seedEvent({ status, closesAt })` · `secondsFromNow(CLOSE_MARGIN_SECONDS - 5)` 가
789 가 쓰던 그대로 있다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 여유 구간에 `settleable: false` | 위 단위 테스트 — `pnpm test` |
| 2 | 응답 계약 | 위 e2e — 여유 구간 시드에서 `status: 'CLOSED'` · `settleable: false` 가 **같은 항목에** 온다 |
| 3 | 공개 목록 불변 | `pnpm test` 의 기존 공개 목록 스펙이 그대로 통과 + 응답에 칸이 없다는 단언 |
| 4 | 릴레이어 불변 | `git diff --stat` 에 `be/src/relayer/` 가 **없다** |
| 5 | 🔴 화면 | 로컬 체인 + BE + `pnpm fe:dev`(`VITE_BETTING_EVENTS_ADAPTER=http`) → 마감 1분 뒤 이벤트를 만들고 `/admin/events` 에서 본다. 791 의 카운트다운이 `(15초 후)` → `(0초)` 로 가는 동안 **버튼이 없고**, `11:00:00` 을 지나면 새로고침 후 뜬다 |
| 6 | 목업 회귀 | `VITE_BETTING_EVENTS_ADAPTER=mock` 으로 `/admin/events` — 결과 확정 버튼이 **전과 같이** 뜬다 (§3-4 폴백의 증거) |
| 7 | 타입·린트 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

> ⚠️ **5번은 791 이 `develop` 에 들어온 뒤에야 카운트다운을 같이 볼 수 있다.** 791 없이도
> 버튼 유무는 확인되지만, *"왜 아직인지"* 가 화면에 안 보인다. 로컬 체인·BE 가 안 뜨면
> **결과 문서에 "실행하지 못한 검증" 으로 적는다.**
>
> ⚠️ 로컬 체인을 재기동했다면 인덱서 커서와 `chainEventId` 때문에 결합이 조용히 멈출 수
> 있다. 5번이 이상하면 코드를 의심하기 전에 그것부터 본다.

## 5. 하지 않을 것

- **릴레이어를 건드리지 않는다.** 조기 `CLOSED` 는 드레인의 방아쇠다 (§2-1)
- **`status` 의 값을 바꾸지 않는다.** 되돌리면 필터와 어긋난다 (§2-2)
- **789 의 `closingThreshold` 결정을 되돌리지 않는다.** 릴레이어 폴링 지연 구간은 여전히
  그것이 막는다 — 이 티켓은 **그 뒤 구간**을 메운다
- **공개 목록·상세 응답에 칸을 더하지 않는다.** 관리자 DTO 에만 둔다
- **상세 응답(`GET /betting-events/:id`)에 더하지 않는다.** 확정 버튼은 목록 카드에만 있다
- **`pendingFinalization` 을 `settleable` 에 섞지 않는다.** *"요청이 이미 나갔다"* 와
  *"마감이 지났다"* 는 다른 사실이고, 지금 FE 는 전자를 읽지 않는다. 섞으면 이 티켓이
  고치는 것 말고 **버튼이 사라지는 경로가 하나 더** 생긴다
- **`CLOSE_MARGIN_SECONDS` 값을 바꾸지 않는다**
- **FE 에 자기 시계 판정을 넣지 않는다.** `closesAt` 을 FE 가 `Date.now()` 와 비교하면 칸을
  더할 이유가 없어지지만, 그것이 [`types.ts:105`](../../../fe/src/features/betting-events/model/types.ts)
  주석이 못 박은 금지 사항이다 (시계 어긋남 + 여유 구간 상수 이식)
- **마이그레이션·새 컬럼을 만들지 않는다.** 조회 시점 계산이다
- **`settleable` 을 「결과 확정」 판정 말고 다른 곳에 물리지 않는다** (2026-09-18 결정).
  `canCancelBettingEvent` 는 `status` 그대로다 — 취소는 마감 전에도 가능해서 조기
  `CLOSED` 가 그 판정을 망가뜨리지 않는다. 상태 배지·정렬·필터도 손대지 않는다.
  **새 칸이 여는 문을 하나로 묶어 둔다**

## 6. 결정된 것 (2026-09-18, 사용자 확인)

**§3 을 그대로 진행한다. 열린 질문 두 개가 다 닫혔다.**

### 6-1. FE 변경을 이 티켓에 같이 넣는다

티켓은 `[BE]` 라벨이지만 완료 기준 1번이 FE 동작이다. BE 만 머지하면 칸만 생기고 버튼은
그대로 미리 뜬다 — 쪼개면 *"칸은 있는데 아무도 안 읽는"* 중간 상태가 남고, 그 상태에서는
§4-5(화면 검증)를 아무도 못 돌린다. **MR 하나에 BE + FE 를 같이 담는다.**

FE 쪽은 `AdminBettingEventCard.tsx` 를 건드리지 않으므로 791 과 충돌하지 않는다 (§3-4).

### 6-2. `settleable` 은 「결과 확정」 판정 하나만 본다

`canSettleBettingEvent` 만 새 칸으로 옮긴다. **`canCancelBettingEvent` 는 `status` 그대로
둔다** — 취소는 마감 전에도 가능해서(`OPEN` 또는 `CLOSED`) 릴레이어의 조기 `CLOSED` 가 그
판정을 어긋나게 만들지 않는다. 고장나지 않은 것을 같이 옮기지 않는다.

상태 배지·정렬·필터도 그대로다 (§5).

### 6-3. Swagger · `docs/design_priority.md` 두 곳 다 고친다

완료 기준 3번이 명시한다. 789 가 자기 티켓에서 같은 줄을 고친 전례가 있다. §3-3 대로 한다.
