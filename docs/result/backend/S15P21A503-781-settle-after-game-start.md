# S15P21A503-781 · 경기 시작 전 정산 요청 차단 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-781](https://ssafy.atlassian.net/browse/S15P21A503-781) [BE] 경기 시작 전 정산 요청 차단 |
| 브랜치 | `bugfix/S15P21A503-781-settle-after-game-start` (`origin/develop` `a7b6ad5d` 기준) |
| 계획서 | [S15P21A503-781-settle-after-game-start.md](../../plan/backend/S15P21A503-781-settle-after-game-start.md) |
| 상위 에픽 | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) [DEV] 1.5 관리자가 결과를 확정한다 |

**한 줄 결과** — 결과 확정 API 가 경기 시작(`startsAt`)까지 보게 했다. 마감은 지났지만 경기
전인 30분 동안 확정은 409 `EVENT_NOT_STARTED` 로 막히고, 취소는 그대로 접수된다. 관리자
목록의 `settleable` 과 카드 라벨도 같은 기준으로 맞췄다.

---

## 0. 개념 정리 — 한 이벤트에 시각이 셋이다

이 문서에 계속 나오는 세 시각이다. 이름이 비슷해서 먼저 갈라 둔다.

| 이름 | 값 | 무엇을 여닫나 |
|---|---|---|
| **베팅 마감** (화면 마감) | `closesAt − CLOSE_MARGIN_SECONDS` (로컬 15초 · 운영 45초) | 사용자의 베팅 접수가 닫힌다 |
| **온체인 마감** | `closesAt` | 컨트랙트가 `settle` 을 받기 시작하는 시각 |
| **경기 시작** | `startsAt` = `closesAt + 30분` | **이번에 더한 기준.** 결과 확정이 열린다 |

세 번째가 30분 뒤인 이유는 `EVENT_CLOSE_LEAD_MS` 다 — KBO 경기 정보로 이벤트를 만들 때
마감을 경기 시작 30분 전으로 잡는다. 관리자가 손으로 만드는 이벤트도 `closesAt < startsAt`
을 강제받는다(`assertConsistent`).

**이번 변경 전에는 결과 확정이 두 번째 시각만 봤다.** 그래서 경기가 시작하기 30분 전부터
승리 선택지를 확정할 수 있었다 — 결과가 나오지도 않은 경기에, 되돌릴 수 없는 온체인
트랜잭션으로.

> 🔴 **컨트랙트는 이것을 막지 못한다.** 온체인 `Event` 구조체에 `startsAt` 이 아예 없고
> (`PredictionMarket.sol` `struct Event`), `settle` 이 보는 시각은 `closesAt` 하나다.
> **서버 가드가 유일한 방어선이다.**

---

## 1. 구조 — 무엇이 어디에 생겼나

```
be/src/common/errors/codes.ts
  └── EVENT_NOT_STARTED            ← 새 오류 코드 (409)

be/src/modules/betting-events/
  ├── betting-events.service.ts
  │    ├── loadFinalizable()       ← startsAt 을 읽어 온다 (select + 반환 타입)
  │    ├── settleEvent()           ← closesAt 가드 뒤에 startsAt 가드 추가
  │    ├── cancelEvent()           ← 변경 없음 (의도)
  │    └── toAdminItem()           ← settleable 이 두 시각을 함께 본다
  ├── admin-betting-events.controller.ts        ← Swagger 서술
  └── dto/admin-betting-events-page.response.dto.ts  ← settleable 설명

fe/src/
  ├── app/datetime.ts              ← secondsUntil 삭제 (소비자가 사라졌다)
  └── features/betting-events/components/BettingEventCard.tsx
       └── CloseTimes()            ← 라벨 정정 · 카운트다운 제거

docs/design_priority.md            ← 정본 한 문장 정정
```

### 1-1. 세 자리가 같은 조건을 본다

| 자리 | 하는 말 | 조건 |
|---|---|---|
| `settleEvent` 가드 | "이 요청을 받을까" | `closesAt ≤ now` **그리고** `startsAt ≤ now` |
| `settleable` 칸 | "지금 누르면 통과하나" | 같음 |
| 카드 라벨 | "언제부터 누를 수 있나" | 「결과 확정은 경기 시작 이후」 |

셋이 어긋나면 **버튼은 떠 있는데 누르면 409** 인 구간이 생긴다. 그 구간을 45초 크기로 겪은
것이 [806](./S15P21A503-806-admin-settleable-flag.md) 이고, 가드만 고쳤다면 같은 일이 30분
크기로 돌아왔을 것이다.

---

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `codes.ts` — 새 코드를 만든 이유

`EVENT_NOT_CLOSED` 를 재사용하지 않았다. 두 거절은 **관리자가 할 일이 다르다.**

- 마감 전(`EVENT_NOT_CLOSED`) → *"조금 기다렸다 다시"* (최대 45초)
- 시작 전(`EVENT_NOT_STARTED`) → *"경기가 열리고 결과가 나온 뒤에"* (최대 30분 + 경기 시간)

FE 는 이 도메인의 오류 코드에 분기가 없고 서버가 보낸 `message` 를 그대로 그린다
(`fe/src/app/api/client.ts` → `ApiError`). 그래서 문구가 곧 화면이다 —
`경기가 시작되기 전에는 결과를 확정할 수 없습니다.`

### 2-2. `settleEvent` — 순서가 뜻을 만든다

```ts
if (event.closesAt.getTime() > Date.now()) { ...EVENT_NOT_CLOSED }
if (event.startsAt.getTime() > Date.now()) { ...EVENT_NOT_STARTED }
```

`closesAt < startsAt` 이므로 **마감 전 구간은 두 조건을 모두 어긴다.** 마감 가드를 먼저 둬야
그 구간이 지금까지처럼 `EVENT_NOT_CLOSED` 로 답하고, 새 코드가 답하는 구간이 정확히
`[closesAt, startsAt)` 으로 좁혀진다. 순서를 뒤집으면 기존 응답 계약이 조용히 바뀐다.

`loadFinalizable` 의 `select` 에 `startsAt` 을 더했다. 이 메서드는 확정·취소가 공유하지만,
**취소는 이 값을 보지 않는다.**

### 2-3. `cancelEvent` — 건드리지 않은 것이 결정이다

우천 취소·연기는 경기 시작 전에 결정된다. 컨트랙트도 같은 판단이다.

```solidity
// PredictionMarket.sol:765 — 상태 둘만 본다. 시각 조건이 없다.
if (betEvent.state == EventState.SETTLED)   revert AlreadySettled();
if (betEvent.state == EventState.CANCELLED) revert AlreadyCancelled();
```

`마감 전에도 취소된다 — 경기 시작 전 우천 취소`(`contracts/test/PredictionMarket.ts`)가 그
동작을 이미 못 박아 두었다. **컨트랙트 · BE · FE 3층이 이미 일치하므로 한 줄도 바꾸지
않았다.**

### 2-4. `toAdminItem` — 두 비교를 모두 남긴 이유

```ts
settleable:
  !reflected &&
  row.closesAt.getTime() <= closingThreshold.getTime() &&
  row.startsAt.getTime() <= closingThreshold.getTime(),
```

`startsAt > closesAt` 불변식 때문에 뒤 비교만으로도 논리적으로는 같다. 그래도 둘을 남긴 것은
이 칸이 답하는 질문이 *"이 요청이 통과하는가"* 여서 **가드와 글자 그대로 같아야** 하기
때문이다. 불변식은 생성 API 가 지키는 것이고, 이 칸은 시드·수기 입력 행도 지나간다.

### 2-5. `BettingEventCard` — 라벨이 거짓말을 하게 되는 것을 막았다

791 이 만든 관리자 전용 두 줄에서 윗줄이 이랬다.

```
온체인 마감 (결산 기준 · 결과 확정 가능 시각)   19:00:00 (12초 후)
```

781 이후 `closesAt` 은 확정 가능 시각이 아니다. **값은 그대로 두고 라벨만 고쳤다** — 그
줄은 *"관리자가 폼에 넣은 마감이 온체인에 이렇게 박혔다"* 를 확인하는 자리라 여전히 쓸모가
있다(791 이 이 줄을 만든 이유).

```
온체인 마감 (결산 기준 · 결과 확정은 경기 시작 이후)   19:00:00
```

**카운트다운은 뗐다.** 791 계획서가 그 목적을 *"버튼이 왜 아직인지를 초 단위로 읽게 하는
인지 장치"* 라고 적었고, 대상이던 45초 어긋남은 806 이 `settleable` 로 없앴다. 확정 시점이
`closesAt + 30분` 으로 옮겨간 지금 마감 60초 전을 세어 줘 봐야 그 시각에 관리자가 할 일이
없다. 기다릴 시각은 카드 본문의 경기 일시가 이미 말한다.

딸려서 죽은 것을 함께 치웠다 — `COUNTDOWN_FROM_SECONDS`, `CloseTimes` 의 `now` 파라미터,
`fe/src/app/datetime.ts` 의 `secondsUntil`(791 이 이 카운트다운용으로 만들었고 소비자가
여기 하나뿐이었다).

> **「확정 가능 시각」 칸을 새로 만들지 않았다.** 그 값은 `startsAt` 과 같고, 경기 일시는
> 카드 본문에 이미 있다. 같은 값을 한 카드에 두 번 그리려고 응답 계약을 늘리지 않았다.

---

## 3. 검증 결과

| # | 무엇 | 명령 | 결과 |
|---|---|---|---|
| 1 | 가드 · `settleable` 단위 | `pnpm --filter be test -- betting-events.service` | ✅ 202 passed |
| 2 | 응답 계약 e2e | `pnpm --filter be test:e2e -- admin-settle-cancel admin-betting-events-list` | ✅ 2 suites · 58 passed |
| 3 | 전체 회귀 | `pnpm test` | ✅ 단위 81 suites · 1837 passed / e2e 53 suites · 1048 passed (5 suites · 44건 skip — Amoy 통합 스펙, 이 변경과 무관하게 원래 건너뛴다) |
| 4 | 타입 | `pnpm typecheck` | ✅ |
| 5 | 린트 | `pnpm lint` | ✅ |
| 6 | 프론트 빌드 | `pnpm fe:build` | ✅ (500kB 청크 경고는 기존 것) |

### 3-1. 더한 테스트

**단위** (`betting-events.service.spec.ts`)

- 마감은 지났지만 경기 시작 전이면 409 `EVENT_NOT_STARTED` 이고 **체인에 보내지 않는다**
- 경기가 시작한 뒤에는 그대로 전송한다
- 마감은 지났지만 경기 시작 전이어도 **취소는 된다**
- `settleable` 이 그 구간에서 `false` 다

**e2e** (`admin-settle-cancel.e2e-spec.ts`) — `경기 시작 전에는 확정만 막는다`

- 같은 이벤트에서 확정은 409 `EVENT_NOT_STARTED`, 취소는 202

**e2e** (`admin-betting-events-list.e2e-spec.ts`)

- 마감은 지났어도 경기 시작 전이면 `settleable: false`

### 3-2. 기존 테스트 픽스처를 고친 이유

**기대값은 하나도 바꾸지 않았다.** 픽스처가 `startsAt` 을 항상 미래로 만들고 있어서
(`closesAt + 30분` 고정), 그대로 두면 확정 성공 경로가 전부 새 가드에 걸린다.

| 파일 | 고친 것 |
|---|---|
| `betting-events.service.spec.ts` | `finalizableRow()` 2개에 지난 `startsAt` 기본값 추가 · `listRow()` 의 `startsAt` 을 `NOW + 1시간` → 지난 시각 |
| `admin-settle-cancel.e2e-spec.ts` · `admin-betting-events-list.e2e-spec.ts` | `seedEvent()` 가 `startsAt` 오버라이드를 받게 하고, 기본값은 실제 관계(`closesAt + 30분`) 유지 |

기존 `EVENT_NOT_CLOSED` 두 건에는 **현실적인 미래 `startsAt` 을 넣었다.** 마감 전이면 경기
시작 전이기도 하므로, 두 시각을 실제 순서대로 둬야 그 테스트가 **가드 순서**를 시험한다.

### 3-3. 수동 확인 — 로컬 체인 · 인덱서까지 태운 실제 경로

2026-09-21, 하드햇 로컬 체인 + BE(`dist/main`) + FE(5173) 로 확인했다. 관리자 API 로
`closesAt` 과 `startsAt` 을 2분 간격으로 잡은 이벤트를 만들고 세 구간을 지나며 요청했다.

| 구간 | `status` | `settleable` | 확정 요청 | 취소 요청 |
|---|---|---|---|---|
| 마감 전 | `OPEN` | `false` | 409 `EVENT_NOT_CLOSED` | — |
| **마감 ~ 경기 시작** | `CLOSED` | `false` | **409 `EVENT_NOT_STARTED`** | **202 접수** |
| 경기 시작 후 | `CLOSED` | **`true`** | **202 접수** | — |

거절 응답의 문구도 그대로 확인했다 — `경기가 시작되기 전에는 결과를 확정할 수 없습니다.`
(완료 기준 3번). 확정·취소 둘 다 인덱서가 로그를 받아 `SETTLED`·`CANCELLED` 로 반영하는
것까지 DB 에서 확인했다.

**화면**(`/admin/events`, 관리자 카드)도 같은 이벤트로 확인했다.

- 마감 ~ 경기 시작 구간에 **「결과 확정」 버튼이 없고 취소 버튼만 있다**
- 마감 줄이 `온체인 마감 (결산 기준 · 결과 확정은 경기 시작 이후)` 로 나온다
- 그 줄에 `(n초 후)` 카운트다운이 붙지 않는다
- 경기 시작 시각을 넘기면 확정 버튼이 나타나고, 눌러서 정산까지 된다

> **로컬에서 이 확인을 다시 하려면** 체인을 새로 띄운 뒤 두 가지를 먼저 치워야 한다. 둘 다
> 이 티켓과 무관한 로컬 환경 함정이고, 그냥 두면 **에러 없이** 이벤트가 목록에 안 나타난다.
>
> 1. `indexer_cursors` 의 `lastProcessedBlock` 이 옛 체인 높이에 멈춰 있다 → 행을 지우면
>    `INDEXER_START_BLOCK`(기본 1)부터 다시 읽는다
> 2. `betting_events.chainEventId` 와 `event_finalization_requests.chainEventId` 는
>    `@unique` 인데 새 체인은 번호를 1부터 다시 발급한다 → 옛 체인에서 온 행과 부딪힌다

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 「경기 중 확정」은 여전히 열려 있다

1회말에도 확정 요청이 통과한다. 티켓이 `startsAt` 기준을 명시했으므로 그대로 뒀다. 경기
종료 판정(KBO 결과 연동)은 별도 티켓감이다.

### 4-2. 시연 이벤트는 시작 시각을 촘촘히 잡아야 한다

생성 폼과 `assertConsistent` 가 둘 다 `startsAt > now` 를 요구하므로 **만들자마자 확정하는
경로는 이제 없다.** 다만 최소 간격 강제는 없어서 `마감 = 지금+1분` / `시작 = 지금+2분` 처럼
잡으면 2분 뒤 확정까지 갈 수 있다(§3-3 의 수동 확인이 그 방식이다). KBO 수집분의 30분은
수집 경로에만 붙는 값이다.

### 4-3. 범위 밖에서 발견한 것 — 고치지 않았다

`AdminBettingEventCard` 의 오류 처리가 [821](../frontend/S15P21A503-821-hide-request-id.md) 이 도입한
`toErrorView` 를 거치지 않고 `cause instanceof Error ? cause.message : ...` 를 그대로 쓴다.
서버 문구는 정상적으로 뜨므로 이 티켓의 완료 기준에는 영향이 없지만, 821 이 없애려던
*"내부 오류 문구가 그대로 노출되는"* 경로가 이 화면에 남아 있다. **보고만 한다.**
