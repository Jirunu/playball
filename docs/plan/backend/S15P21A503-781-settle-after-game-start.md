# S15P21A503-781 · 경기 시작 전 정산 요청 차단

| | |
|---|---|
| 티켓 | [S15P21A503-781](https://ssafy.atlassian.net/browse/S15P21A503-781) |
| 제목 | [BE] 경기 시작 전 정산 요청 차단 |
| 브랜치 | `bugfix/S15P21A503-781-settle-after-game-start` (`origin/develop` `c2368af5` 에서 땄다) |
| 담당 | 조은진 (BE · FE 표시까지) |
| 상위 에픽 | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) [DEV] 1.5 관리자가 결과를 확정한다 |
| 관련 | [S15P21A503-789](https://ssafy.atlassian.net/browse/S15P21A503-789) · [S15P21A503-791](https://ssafy.atlassian.net/browse/S15P21A503-791) · [S15P21A503-806](https://ssafy.atlassian.net/browse/S15P21A503-806) |

**완료 기준 (티켓 원문)**

1. 경기 시작 전에 정산을 요청하면 409 로 거절되고, 취소는 그대로 접수된다
2. 경기 시작 후 정산 요청은 기존과 같이 동작한다
3. 관리자 화면이 받는 오류 코드와 문구가 무엇이 막혔는지 알려 준다

---

## 1. 왜 이 작업이 필요한가

결과 확정(`POST /admin/betting-events/{id}/settlement`)이 보는 시각 가드는 **온체인
마감(`closesAt`) 하나뿐**이다.

```ts
// be/src/modules/betting-events/betting-events.service.ts:1139
if (event.closesAt.getTime() > Date.now()) {
  throw new AppException(ERROR_CODES.EVENT_NOT_CLOSED, HttpStatus.CONFLICT, ...);
}
```

그런데 `closesAt = startsAt − 30분`이다(KBO 수집분은 `EVENT_CLOSE_LEAD_MS`, 수동 생성분은
`assertConsistent` 가 `closesAt < startsAt` 을 강제한다). 그래서 **경기 시작 30분 전부터
결과 확정이 그냥 통과한다** — 아직 던지지도 않은 경기에 승리 선택지를 박을 수 있고,
컨트랙트까지 나가는 확정이라 되돌릴 방법이 없다.

### 1-1. 지금 시간축

`closesAt = T`, 경기 시작 `= T + 30분` 인 이벤트 하나:

| 구간 | 지금 확정 요청 | 옳은 답 |
|---|---|---|
| `now < T` | 409 `EVENT_NOT_CLOSED` | 그대로 |
| `T ≤ now < T+30분` | **202 접수 → 온체인 확정** 🔴 | 거절해야 한다 |
| `T+30분 ≤ now` | 202 접수 | 그대로 |

### 1-2. 서버가 유일한 방어선이다

온체인 `Event` 구조체에 `startsAt` 이 아예 없다
([`PredictionMarket.sol:426`](../../../contracts/contracts/PredictionMarket.sol)). `settle` 이
보는 시각은 `closesAt` 하나뿐이라(`:715` `EventNotClosed`) 컨트랙트는 이 구간을 막을 수
없다. **취소는 지금도 시각을 보지 않는다** — `cancel`(`:765`)은 `SETTLED`·`CANCELLED` 두
상태만 거르고, `마감 전에도 취소된다 — 경기 시작 전 우천 취소` 테스트
([`contracts/test/PredictionMarket.ts:2061`](../../../contracts/test/PredictionMarket.ts))가
그것을 못 박아 두었다. BE `cancelEvent` 와 FE `canCancelBettingEvent` 도 같다. **취소 경로는
3층이 이미 일치하므로 한 줄도 건드리지 않는다.**

### 1-3. 가드만 고치면 806 이 되살아난다

「결과 확정」 버튼은 관리자 목록 응답의 `settleable` 칸이 연다
([types.ts:118](../../../fe/src/features/betting-events/model/types.ts) `canSettleBettingEvent`).
그 칸도 `closesAt` 만 본다.

```ts
// betting-events.service.ts:1536 (toAdminItem)
settleable: !reflected && row.closesAt.getTime() <= closingThreshold.getTime(),
```

서비스 가드만 `startsAt` 으로 올리면 **30분 동안 버튼은 떠 있고 누르면 409** 인 구간이
생긴다 — [806](./S15P21A503-806-admin-settleable-flag.md) 이 없앤 문제가 45초가 아니라 30분
크기로 돌아온다. `settleable` 은 「지금 확정 요청이 통과하는가」를 답하는 칸이므로 가드와
같은 조건을 봐야 한다.

### 1-4. 791 의 라벨이 틀린 시각을 가리키게 된다

관리자 카드의 마감 두 줄([791](../frontend/S15P21A503-791-admin-card-close-times.md))에서
윗줄은 이렇게 적혀 있다.

```tsx
// fe/src/features/betting-events/components/BettingEventCard.tsx:599
<dt>온체인 마감 (결산 기준 · 결과 확정 가능 시각)</dt>
```

`결과 확정 가능 시각` 이 781 이후 거짓이 된다. 60초 카운트다운도 같이 붙어 있어서, **다 세고
나도 버튼이 안 뜨는** 화면이 된다. 그대로 두면 이 티켓은 관리자 화면을 지금보다 더 헷갈리게
만든다.

---

## 2. 현재 상태

| 있는 것 | 위치 |
|---|---|
| 온체인 마감 가드 (`EVENT_NOT_CLOSED`) | `betting-events.service.ts:1139` `settleEvent` |
| 확정 대상 행 로딩 (`startsAt` 을 **읽지 않는다**) | `betting-events.service.ts:1240` `loadFinalizable` |
| 「결과 확정」 버튼을 여는 칸 | `betting-events.service.ts:1536` `toAdminItem` 의 `settleable` |
| 취소 경로 (마감·시작을 보지 않는다) | `betting-events.service.ts:1200` `cancelEvent` |
| 관리자 카드의 마감 두 줄 | `BettingEventCard.tsx:591` `CloseTimes` |
| 카드 본문의 경기 일시 | `BettingEventCard.tsx:770` `formatGameDateTime(event.startsAt)` |
| FE 오류 표시 | `AdminBettingEventCard.tsx:73` — `ApiError.message`(**서버 문구**)를 그대로 그린다 |

**없는 것**: `startsAt` 비교, 그에 해당하는 오류 코드.

FE 는 이 도메인의 오류 코드에 분기가 없고 서버 문구를 그대로 보여준다
(`fe/src/app/api/client.ts:235`). **완료 기준 3번은 서버 문구 하나로 채워진다.**

---

## 3. 무엇을 할 것인가

### 3-1. 오류 코드 하나를 더한다

`be/src/common/errors/codes.ts` — 결과 확정·취소 도메인 블록에 `EVENT_NOT_STARTED` 추가
(409). 기존 이름들(`EVENT_NOT_CLOSED` · `EVENT_NOT_ON_CHAIN`)과 같은 결이다.

- **`EVENT_NOT_CLOSED` 재사용이 아닌 이유**: 두 거절은 관리자가 할 일이 다르다. 마감 전은
  *"조금 기다렸다 다시"*, 시작 전은 *"경기가 열리고 결과가 나온 뒤에"* 다.
- 문구: `경기가 시작되기 전에는 결과를 확정할 수 없습니다.`

### 3-2. 가드를 더한다 — `closesAt` **다음**에

`betting-events.service.ts`

1. `loadFinalizable` 의 `select` 와 반환 타입에 `startsAt: true` 추가.
2. `settleEvent` 의 기존 `closesAt` 가드 **바로 뒤**에 `startsAt` 가드 추가.

순서가 중요하다. `closesAt < startsAt` 이므로 마감 전 구간은 두 조건을 모두 어긴다 —
`closesAt` 을 먼저 봐야 그 구간이 지금처럼 `EVENT_NOT_CLOSED` 로 답한다. 새 코드가 답하는
구간은 정확히 `[closesAt, startsAt)` 이다.

`cancelEvent` 는 건드리지 않는다 (§1-2).

### 3-3. `settleable` 을 같은 조건으로 맞춘다

`toAdminItem` 의 `settleable` 에 `startsAt <= closingThreshold` 를 더한다. 두 비교를 모두
남긴다 — 값이 답하는 질문이 *"이 요청이 통과하는가"* 라서 **가드와 조건이 글자 그대로
같아야** 한다. (`startsAt > closesAt` 불변식 때문에 `startsAt` 비교만으로도 논리적으로는
같지만, 그 불변식은 생성 API 가 지키는 것이고 이 칸은 시드·수기 입력 행도 지나간다.)

관리자 목록의 판정 기준 시각(`closingThreshold`)은 지금도 `new Date()` 라 그대로 쓴다.

**응답에 칸을 더하지 않는다.** 「언제부터 되나」를 담는 `settleableAt` 같은 칸을 새로 만들
수도 있지만, 그 값은 카드 본문의 경기 일시와 같은 시각이다(`startsAt`). 같은 값을 한 카드에
두 번 그리려고 계약을 늘리지 않는다.

### 3-4. 관리자 카드의 라벨을 사실과 맞춘다 (FE)

`fe/src/features/betting-events/components/BettingEventCard.tsx` `CloseTimes`

```
전  온체인 마감 (결산 기준 · 결과 확정 가능 시각)   19:00:00 (12초 후)
    베팅 마감 (접수 마감)                          18:59:15

후  온체인 마감 (결산 기준 · 결과 확정은 경기 시작 이후)   19:00:00
    베팅 마감 (접수 마감)                                18:59:15
```

- **`closesAt` 값은 그대로 둔다.** 관리자가 생성 폼에 넣은 마감이 온체인에 제대로 박혔는지
  확인하는 자리다 — 791 이 이 줄을 만든 이유(`11:00` 이 화면에 있어야 한다)가 그대로 살아
  있다. 라벨이 주장하던 *"결과 확정 가능 시각"* 만 사실로 바꾼다.
- **카운트다운을 뗀다.** 791 이 이 카운트다운을 넣은 이유는 *"버튼이 왜 아직인지 혹은 왜
  벌써 떠 있는지를 초 단위로 읽게 하는 인지 장치"* 였고, 그 대상은 **806 이 없앤 45초
  불일치**였다. 확정 시점이 `closesAt + 30분` 으로 옮겨가면 `closesAt` 60초 전 카운트다운은
  아무 질문에도 답하지 않는다. 791 자신이 *"관리자가 실제로 확정을 누르는 시점은 `closesAt`
  으로부터 세 시간 반쯤 뒤"* 라고 적어 두었다.
- 함께 죽는 것: `COUNTDOWN_FROM_SECONDS`, `CloseTimes` 의 `now` 파라미터,
  `fe/src/app/datetime.ts` 의 `secondsUntil`(791 이 이 카운트다운용으로 만들었고 **소비자가
  여기 하나뿐**이다). 지운다. `formatDateTimeSeconds` 는 두 줄이 계속 쓰므로 남는다.

### 3-5. Swagger·주석·정본 문서를 실제와 맞춘다

| 파일 | 고칠 것 |
|---|---|
| `admin-betting-events.controller.ts` | 확정 엔드포인트 설명의 *"마감 기준은 온체인 마감"* 절에 시작 시각 조건 추가 · 409 목록에 `EVENT_NOT_STARTED` 추가 · 목록 설명의 `settleable` 문단 보정 |
| `codes.ts` | `EVENT_NOT_CLOSED` 주석에 *"시작 전은 `EVENT_NOT_STARTED` 가 답한다"* 한 줄 |
| `docs/design_priority.md:49` | *"확정 가드가 `closesAt` 을 보기 때문"* → 확정 가드는 `closesAt` **과 경기 시작**을 본다로 정정 (SSOT) |

### 3-6. 테스트

**기존 픽스처가 `startsAt` 을 미래로 만든다** — 손대지 않으면 성공 경로 테스트가 무더기로
깨진다. 이 티켓의 실제 작업량은 여기에 있다. **기대값은 바꾸지 않는다. 픽스처의 `startsAt`
만 내린다.**

| 파일 | 지금 | 할 것 |
|---|---|---|
| `betting-events.service.spec.ts` `finalizableRow()` | `startsAt` 칸 자체가 없음 | 기본값을 **지난** 시각으로 추가 |
| 같은 파일 `listRow()` | `startsAt = NOW + 1시간` | 기본값을 지난 시각으로 (806 의 `settleable: true` 기대 2건이 이것 때문에 뒤집힌다) |
| `be/test/admin-settle-cancel.e2e-spec.ts` `seedEvent()` | `startsAt = closesAt + 30분` 고정 | `startsAt` 오버라이드를 받게 하고, 확정 성공·`EVENT_INVALID_OPTION` 케이스에 지난 시각을 넘긴다 |
| `be/test/admin-betting-events-list.e2e-spec.ts` `seedEvent()` | 같음 | 같음 (`settleable: true` 기대 1건) |

**더할 테스트**

- 단위(`settleEvent`): 마감은 지났고 시작 전이면 409 `EVENT_NOT_STARTED` 이고 **체인에 보내지
  않는다** / 시작 후면 통과한다 / 마감 전이면 여전히 `EVENT_NOT_CLOSED` 다(가드 순서 회귀)
- 단위(`settleable`): 마감은 지났고 시작 전이면 `false`
- 단위(`cancelEvent`): 시작 전이어도 취소는 접수된다 (완료 기준 1의 뒷문장)
- e2e(`admin-settle-cancel`): 같은 이벤트에 확정은 409 `EVENT_NOT_STARTED`, 취소는 202

FE 에는 테스트 파일이 없다. §4 의 수동 확인으로 대신한다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 가드 | `pnpm test -- betting-events.service` — 새 단위 테스트 통과, 기존 `EVENT_NOT_CLOSED` 2건 유지 |
| 2 | `settleable` 정렬 | 같은 스펙의 `결산 가능 판정` 블록 통과 |
| 3 | 응답 계약 | `pnpm test:e2e -- admin-settle-cancel admin-betting-events-list` |
| 4 | 회귀 | `pnpm test` 전체 한 번 |
| 5 | 화면 | `pnpm fe:dev` + 로컬 BE → `/admin/events` 에서 **마감은 지났고 시작 전인** 이벤트에 ① 확정 버튼이 없고 ② 윗줄이 `결과 확정은 경기 시작 이후` 이고 ③ 카운트다운이 없는지 본다. 시작이 지난 이벤트에는 버튼이 뜬다 |
| 6 | 빌드·정적 검사 | `pnpm fe:build` · MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |

> ⚠️ 5번은 `fe/.env` 가 `http` 어댑터일 때만 뜻이 있다. 목업은 씨앗 값을 그대로 내려줘
> `settleable` 을 싣지 않는다. 현재 로컬은 `http` 이므로 **바꾸지 않았는지 확인만** 한다.

---

## 5. 하지 않을 것

- **취소 경로 변경.** §1-2 — 컨트랙트·BE·FE 3층이 이미 일치한다.
- **컨트랙트 변경.** 온체인에 `startsAt` 이 없다. 서버 가드로 끝낸다.
- **응답에 새 칸 추가.** §3-3.
- **릴레이어 마감 잡·`deriveStatus`·공개 목록·공개 카드 변경.** 사용자 경로는 이 문제와
  무관하다. `showCloseTimes` 는 관리자 카드에서만 켜지므로 §3-4 도 공개 화면에 닿지 않는다.
- **`canSettleBettingEvent`·`SETTLEMENT_BLOCKED_MESSAGE` 변경.** 게이트 규칙은 그대로다.
- **이벤트 생성 폼 검증 변경.** `AdminEventCreate` 의 `startsAt` 규칙은 생성 시점의 것이고
  확정과 무관하다.
- **`docs/result/backend/raw/*.md` 수정.** 감사 시점 원본이다.
- **"경기가 끝났는가" 판정.** §6-1.

---

## 6. 남은 위험

1. **시작 시각만으로는 「경기 중 확정」을 막지 못한다.** 1회말에도 확정 요청이 통과한다.
   티켓이 `startsAt` 기준을 명시했으므로 그대로 간다 — 경기 종료 판정(KBO 결과 연동)은 별도
   티켓감이다.
2. **시연 이벤트는 시작 시각을 촘촘히 잡아야 한다.** 생성 폼과 `assertConsistent` 가 둘 다
   `startsAt > now` 를 요구하므로, 만들자마자 확정하는 경로는 이제 없다. 다만 **최소 간격
   강제는 없다** — `마감 = 지금+1분` / `시작 = 지금+2분` 으로 만들면 2분 뒤 확정까지 갈 수
   있다. KBO 수집분의 30분(`EVENT_CLOSE_LEAD_MS`)은 수집 경로에만 붙는 값이다.
3. **`EVENT_NOT_STARTED` 는 FE 에 분기가 없어 문구로만 전달된다.** 코드별 분기가 필요해지면
   FE 티켓으로 나간다.
4. **BE·FE 를 한 MR 에 담는다.** 나누면 먼저 머지된 쪽이 §1-4 상태(틀린 라벨)를 만든다.
   FE 변경은 791 에서 만든 `CloseTimes` 블록에 한정되고, 같은 파일의 다른 영역(댓글 수·주기
   갱신)과 겹치지 않는다.
