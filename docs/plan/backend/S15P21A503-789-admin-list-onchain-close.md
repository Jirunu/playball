# [S15P21A503-789] 관리자 목록 마감 판정을 온체인 마감 기준으로 변경

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-789](https://ssafy.atlassian.net/browse/S15P21A503-789) |
| 제목 | [BE] 관리자 목록 마감 판정을 온체인 마감 기준으로 변경 |
| 브랜치 | `bugfix/S15P21A503-789-admin-list-onchain-close` (from `develop`) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) — [DEV] 1.5 관리자가 결과를 확정한다 |
| 파트 | BE |

**완료 기준 (티켓 원문)**

- 마감 45초 전에는 관리자 목록에 `OPEN` 으로 나온다
- 마감 시각부터 `CLOSED` 로 바뀌고 결과 확정 요청이 통과한다
- `status=CLOSED` 필터와 마감 임박 정렬도 같은 기준을 쓴다
- 공개 목록의 판정은 바뀌지 않는다

---

## 1. 왜 이 작업이 필요한가

한 이벤트의 "마감" 이 **두 개**다.

| 이름 | 값 | 쓰는 곳 |
|---|---|---|
| 온체인 마감 | `closesAt` | 컨트랙트 `PredictionMarket.settle`, BE 결산 가드 `settleEvent` |
| 화면 마감 | `closesAt − CLOSE_MARGIN_SECONDS` (prod 45초 / 로컬 15초) | 베팅 접수 거절, 목록·상세의 파생 `status` |

화면 마감이 앞선 것은 의도다 — 베팅은 서명을 모아 배치로 보내므로, 배치가 체인에 도착하기
전에 `closesAt` 이 지나면 컨트랙트가 그 건들을 통째로 거절한다. 여유를 두고 접수를 먼저
닫는다 ([`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md) `CLOSE_MARGIN_SECONDS` 절).

**문제는 관리자 결산 경로만 이 여유 구간을 잘못 물려받는다는 것이다.**

```
       T−45s                                  T (= closesAt)
─────────┼──────────── 45초 ────────────────────┼────────────
         │  관리자 목록:  status = CLOSED       │  CLOSED
         │  FE:          「결과 확정」 버튼 뜸   │  버튼 뜸
         │  BE settleEvent: closesAt > now → 409 │  통과
         └── 이 구간에서 누르면 EVENT_NOT_CLOSED ┘
```

- FE `canSettleBettingEvent` 는 **서버 `status` 만** 본다
  ([`fe/src/features/betting-events/model/types.ts:106`](../../../fe/src/features/betting-events/model/types.ts)) — 자기 시계로 재계산하지 않는 것은 옳은 설계다.
- BE `settleEvent` 는 **온체인 마감**으로 막는다
  ([`be/src/modules/betting-events/betting-events.service.ts:1064`](../../../be/src/modules/betting-events/betting-events.service.ts)) — 컨트랙트가 보는 값이 `closesAt` 이라 이쪽도 옳다.
- 어긋난 것은 **관리자 목록이 내려주는 `status`** 하나다.

KBO 경기는 같은 시각에 시작하므로 마감도 같은 시각에 몰린다. 그날 경기 5건이 **한꺼번에**
45초 동안 "눌리는데 실패하는" 버튼을 띄운다. 실패하면 409 만 남고 체인에도 DB 에도 흔적이
없어(`settleEvent` 는 DB 를 바꾸지 않는다) 관리자는 무엇이 잘못됐는지 알 수 없다.

**왜 FE 를 고치지 않는가** — FE 가 `closesAt` 으로 재계산하면 여유 상수와 시계 오차를
프론트에 다시 박게 된다. 서버가 파생 상태를 내려주는 설계 자체를 깨는 방향이다. 어긋난
쪽(= 관리자 목록의 판정 기준) 하나만 고친다.

**왜 공개 목록은 그대로 두는가** — 사용자 경로는 지금 일관된다. 화면 마감에 카드가 닫히고
베팅 접수도 같은 시각에 거절된다. 공개 목록을 온체인 마감으로 바꾸면 **마지막 45초 동안
「베팅 가능」으로 보이는데 접수는 거절되는** 정반대의 어긋남이 생긴다.

## 2. 현재 상태

`listEvents`(공개)와 `listEventsForAdmin`(관리자)이 `queryEventPage` 한 곳을 공유한다.
그 안에서 기준 시각을 **혼자 계산해서** 표시·필터·정렬 세 군데에 같은 값을 흘린다.

```
queryEventPage(query, user, defaultSort)          ← be/src/modules/betting-events/betting-events.service.ts:765
  └ closingThreshold = now + closeMarginSeconds   ← 774  ⚠️ 두 경로가 같은 값을 쓴다
      ├ buildEventListFilter → buildStatusFilter  ← 필터 (?status=OPEN / CLOSED)
      ├ readClosingSoonPage → buildStatusFilter   ← 정렬 (참여 가능 그룹 가르기)
      ├ reorderTiesByParticipants                 ← 정렬 (동률 재배열 시 그룹 경계)
      └ toItem → deriveStatus                     ← 표시 (응답 status)
```

기준 시각이 이미 인자로 흐르고 있다. **계산 위치만 부르는 쪽으로 올리면** 네 군데가 자동으로
같이 움직인다 — 티켓 본문이 가리키는 방향이다.

`displayClosesAt` 은 `toItem` 이 `this.closeMarginSeconds` 로 따로 계산한다(1352). 이것은
**표시용 화면 마감 시각**이라 판정 기준과 다른 값이고, 이번 변경 대상이 아니다.

## 3. 무엇을 할 것인가

### 3-1. `be/src/modules/betting-events/betting-events.service.ts`

- `queryEventPage` 에 `closingThreshold: Date` 인자를 추가하고, 내부 계산(774행)을 지운다.
- `listEvents` — `new Date(Date.now() + this.closeMarginSeconds * 1000)` 을 넘긴다 (지금과 같은 값).
- `listEventsForAdmin` — `new Date()` 를 넘긴다. `settleEvent` 가드와 같은 기준이 된다.
- 두 호출부에 **왜 기준이 다른지** 주석을 남긴다. 이 한 줄 차이가 이 티켓의 전부라, 근거가
  없으면 다음 사람이 "복붙 실수" 로 보고 되돌린다.
- `listEventsForAdmin` · `queryEventPage` 의 JSDoc 에 기준 차이를 적는다.

### 3-2. `be/src/modules/betting-events/admin-betting-events.controller.ts`

Swagger `@ApiOperation` 설명이 *"화면 마감(`closesAt − CLOSE_MARGIN_SECONDS`)이 지난 `OPEN`
은 `CLOSED` 로 나온다"* 라고 명시한다(109~110행). 온체인 마감 기준으로 고치고, **공개 목록과
다른 유일한 판정 지점**이라는 것과 그 이유(결산 가드와 맞춘다)를 적는다.

### 3-3. `docs/design_priority.md` (정본 SSOT) — 한 문장 단서 추가

49행이 *"`CLOSED` 는 `closesAt - CLOSE_MARGIN_SECONDS` 시각에 따라 DB 및 프론트엔드가 조회
시점에 판정하는 계산값"* 이라고 쓴다. 이 변경 뒤에는 **공개 경로에 한해** 참이다.

여기를 고치는 이유 — 정본이 틀린 채로 남으면 다음 사람이 이 문서를 근거로 관리자 경로를
"원복" 한다. 원문 정정 항목의 서술 구조는 건드리지 않고 **관리자 결산 경로는 온체인
마감(`closesAt`)으로 판정한다**는 단서 한 문장만 덧붙인다.

### 3-4. 테스트

**`be/test/admin-betting-events-list.e2e-spec.ts`** — 지금 이 파일이 낡은 동작을 **고정**하고
있다. 뒤집는다.

| 기존 테스트 | 바뀌는 내용 |
|---|---|
| `화면 마감이 지난 OPEN 은 CLOSED 로 나온다` (347행) | → 화면 마감이 지나도 온체인 마감 전이면 `OPEN` |
| (없음) | → **추가**: 온체인 마감이 지난 `OPEN` 은 `CLOSED` |
| `status=OPEN 은 화면 마감이 지난 행을 빼고 센다` (401행) | → 온체인 마감 전 행은 전부 포함 |
| `status=CLOSED 는 잡이 아직 안 닫은 행을 포함한다` (409행) | → 픽스처를 온체인 마감이 지난 행으로 바꾼다 |
| `displayClosesAt 이 closesAt 보다 여유 상수만큼 앞선다` (304행) | **그대로 둔다** — 표시값은 안 바뀐다 |

**`be/test/betting-events-list.e2e-spec.ts`(공개)** — **손대지 않는다.** 이 파일이 그대로
통과하는 것이 *"공개 목록의 판정은 바뀌지 않는다"* 의 증거다.

**`be/src/modules/betting-events/betting-events.service.spec.ts`** — 필터·정렬이 새 기준을
쓰는지 확인하는 단위 테스트를 더한다.

- 관리자 목록에 `?status=OPEN` → `closesAt: { gt: NOW }` 로 조회한다 (`NOW + margin` 이 아니다)
- 같은 질의를 공개 목록으로 부르면 `closesAt: { gt: NOW + margin }` 그대로다
- 마감 임박 정렬(`sort=closesAt`)의 그룹 가르기도 관리자에서는 `NOW` 를 쓴다

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 관리자 목록이 온체인 마감 기준으로 판정 | `pnpm test` — 3-4 의 e2e 두 갈래(마감 전 `OPEN` / 마감 후 `CLOSED`)가 통과 |
| 2 | 필터·정렬이 같은 기준 | `pnpm test` — `?status=OPEN` · `?status=CLOSED` e2e 와 단위 테스트 통과 |
| 3 | 공개 목록 불변 | `be/test/betting-events-list.e2e-spec.ts` 를 **고치지 않은 채** 통과 |
| 4 | 결산 요청이 실제로 통과 | 로컬 체인 + 시드로 `closesAt` 이 방금 지난 이벤트를 만들고, 관리자 화면에서 「결과 확정」이 T 전에는 안 뜨고 T 후에는 눌려 200 이 나오는 것 확인 |
| 5 | 타입·린트 | MR 직전 `pnpm lint` · `pnpm typecheck` 각각 한 번 |

> ⚠️ **4번을 목업 어댑터로 하면 아무것도 증명되지 않는다.** `MockBettingEventsAdapter.getAll`
> 은 파생 판정을 아예 하지 않고 씨앗의 `status` 를 그대로 내려준다 — `displayClosesAt` 을 보는
> `bettable` 은 정렬에만 쓴다. 고치기 전에도 45초 구간이 안 보이고 고친 뒤에도 달라지는 것이
> 없다. `VITE_BETTING_EVENTS_ADAPTER=http` 로 확인한다 (현재 로컬 `fe/.env` 가 이미 `http` 다).

> ⚠️ 4번은 로컬 하드햇에서 **트랜잭션이 있어야 블록이 생겨** 체인 시계가 멈춘다. 마감 직후
> 첫 결산이 `EVENT_CHAIN_REJECTED` 로 되돌아올 수 있다 — 이 티켓의 결함이 아니라 로컬 전용
> 함정이다. 실패하면 아무 트랜잭션이나 한 번 태워 블록을 전진시키고 다시 시도한다.

## 5. 하지 않을 것

- **공개 목록·상세(`listEvents` · `getEvent`)의 판정을 바꾸지 않는다.** 사용자 경로는 지금
  일관된다.
- **`displayClosesAt` 을 건드리지 않는다.** 표시용 화면 마감 시각이고 베팅 접수 기준이라
  관리자 목록에서도 같은 값이어야 한다.
- **FE 를 고치지 않는다.** `canSettleBettingEvent` 는 서버 `status` 만 보므로 BE 변경만으로
  버튼 타이밍이 맞는다. 확인한 경로:
  `AdminEventList` → `AdminBettingEventCard` (`canSettleBettingEvent`) → `adminBettingEventsApi`.
- **`CLOSE_MARGIN_SECONDS` 값이나 `settleEvent` 가드를 건드리지 않는다.**
- **결산 실패의 흔적 부재(재시도·기록 없음)를 이 티켓에서 다루지 않는다.** 별건이다.
- **마감 잡(`closeExpiredEvents`)을 건드리지 않는다.**
- **관리자 카드의 마감 시각 표시를 손대지 않는다 — [S15P21A503-791](https://ssafy.atlassian.net/browse/S15P21A503-791)
  이 그 티켓이다.** 관리자 카드에 온체인 마감과 베팅 마감을 초 단위로 나란히 적는 일이고,
  두 값(`closesAt` · `displayClosesAt`)은 **이미 관리자 목록 응답에 있고 FE 파서도 이미 둘 다
  들고 있다**([`adminBettingEventsApi.ts:201`](../../../fe/src/features/betting-events/api/adminBettingEventsApi.ts)).
  791 은 이 티켓에 BE 작업을 더 요구하지 않는다.

## 6. 791 과의 관계 — 따로 머지해도 되는가

변경 뒤 T−45s~T 구간의 관리자 카드는 `status = OPEN` 인데 마감 줄은
`베팅 마감 시각이 지났습니다` 로 나온다(`displayClosesAt` 이 이미 지났으므로).
791 이 이 표시를 정리한다.

**791 을 기다리지 않아도 된다.** 지금과 비교하면 이렇다.

| | T−45s~T 구간의 관리자 화면 |
|---|---|
| 지금 | `CLOSED` + 「결과 확정」 버튼 — **누르면 409** |
| 789 만 머지 | `OPEN` + 버튼 없음 + `베팅 마감 시각이 지났습니다` — 눌러서 깨질 것이 없다 |
| 789 + 791 | 위 + 온체인 마감·베팅 마감이 초 단위로 나란히 — 왜 아직 못 누르는지가 읽힌다 |

가운데 줄이 지금보다 나쁘지 않으므로 순서를 묶을 이유가 없다.

> ⚠️ **791 은 티켓 본문이 적은 것보다 크다.** *"감싸는 쪽(`AdminBettingEventCard`)에서
> 처리한다"* 고 했지만 `BettingEventCard` 는 슬롯 prop 이 없고(`event`·`now`·`hot` 뿐)
> 자기 마감 줄을 **분 단위로** 이미 그린다. 옆에 한 줄을 더하면 **한 카드에 시각 서술이
> 세 개**가 된다. 그리고 `fe/src/app/datetime.ts` 에 **초 단위 포맷터가 없다** —
> `formatDateTime` 은 `timeStyle:'short'`, `formatDeadline` 은 시 단위다. 791 착수 때
> 확인할 일이고, 이 티켓에서는 아무것도 하지 않는다.

## 7. 열린 질문

1. **3-3(정본 SSOT 한 문장 추가)을 이 MR 에 포함할지** — BE 코드와 같은 MR 에 넣는 것이
   맞다고 보지만, 정본 문서라 리뷰어가 별건을 원할 수 있다.
