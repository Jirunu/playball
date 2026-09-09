# S15P21A503-410 — 이벤트 상세에 베팅 진입 버튼 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-410](https://ssafy.atlassian.net/browse/S15P21A503-410) |
| 제목 | `[FE] 이벤트 상세에 베팅 진입 버튼 추가` |
| 유형 · 우선순위 · SP | 작업 · High · 2 |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다.` |
| 담당 · 상태 | 이현우 · `진행 중` |
| 브랜치 | `feature/S15P21A503-410-event-detail-bet-entry` (`develop` `08deadf` 기준) |
| 레이블 | FE |

**완료 기준 (티켓)**

> OPEN 이벤트 상세에 베팅 버튼이 보이고 누르면 베팅 화면으로 간다.
> CLOSED·SETTLED·CANCELLED 에서는 버튼을 비활성으로 두고 참가 마감 안내 문구를 함께 보여준다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 베팅 화면에 닿는 길이 없다

`/events/:id/bet` 라우트는 `routes.tsx:37` 에 이미 있고 화면(`PlaceBetPage`)도 완성돼 있다.
경로 헬퍼 `eventBetPath()` 도 `fe/src/app/routePaths.ts:44` 에 있다.
**그런데 이 헬퍼를 부르는 곳이 저장소 전체에 0건이다.**

```
$ grep -rn "eventBetPath" fe/src | grep -v routePaths.ts | wc -l
0
```

즉 지금 베팅 화면에 들어가는 유일한 방법은 주소창에 URL 을 직접 치는 것이다.
목록 → 상세 → 베팅으로 이어지는 흐름이 마지막 한 칸에서 끊겨 있다.

### 1-2. -390 통합 점검이 이 진입점에서 막힌다

[S15P21A503-390](https://ssafy.atlassian.net/browse/S15P21A503-390) 점검 항목이 *"목록에서 눌러
들어간다"* 를 요구한다. 지금 상태로는 점검자가 URL 을 손으로 조립해야 해서 그 항목을 통과시킬
수 없다. **이 티켓의 목적은 390 을 풀어 주는 것이다.**

### 1-3. 수명이 짧을 수 있다는 것을 알고 만든다

티켓 설명에 적혀 있듯 뒤이어 진행할 *"이벤트 상세에서 바로 베팅 진행"* 작업이 이 버튼을
대체할 수 있다. 그래서 **여기서 베팅 폼·금액 입력·지갑 연동을 만들지 않는다.** 링크 한 칸만
놓는다. 나중에 지울 때 지우기 쉬운 모양으로 둔다.

---

## 2. 현재 상태

### 2-1. 상세 화면 (`PublicEventDetail.tsx`, 121줄)

```
[이벤트 목록으로]            ← Link
제목 (h1)
┌─ 카드 ─────────────────────────────────┐
│ [상태 칩]                               │  BettingEventStatusChip
│ 선택지 · 풀 · 배당                       │  EventOddsPanel
│ 참가 마감 (한국 시간) …                   │  dl
│ … 기준                                   │  fetchedAt
└────────────────────────────────────────┘
```

- 상태는 `{ kind: 'loading' | 'success' | 'error' }` 유니온 하나로 관리한다
- `success` 에는 `event` 와 **`fetchedAt: Date`** 가 함께 담긴다 — "언제 기준 숫자인지"를
  보여주려고 응답 받은 시각을 저장해 둔 것이다. (§3-3 에서 이 값을 다시 쓴다)
- 화면 어디에도 베팅으로 가는 링크가 없다

### 2-2. 이미 있어서 다시 만들지 않아도 되는 것들

| 있는 것 | 위치 | 이 작업에서의 역할 |
|---|---|---|
| `eventBetPath(id)` | `app/routePaths.ts:44` | 목적지 경로. 호출부 0건 → 첫 호출부가 된다 |
| `AuthRouteGuard` | `routes.tsx:37-44` | 비로그인은 라우트가 로그인으로 보낸다 |
| `resolveBetGate(event, now)` | `features/bets/lib/betAmount.ts:81` | **"지금 걸 수 있는가" 판정 + 사유 문구** |
| accent CTA 토큰 | `design-system.md` §6 | `lime` 면 + `navy` 글자 + `radius-md` |

`resolveBetGate` 가 이미 하는 일:

```ts
CLOSED    → BLOCKED '베팅이 마감된 경기입니다.'
SETTLED   → BLOCKED '정산이 끝난 경기입니다.'
CANCELLED → BLOCKED '취소된 경기입니다.'
OPEN 인데 displayClosesAt 이 지남 → BLOCKED '베팅이 마감된 경기입니다.'
그 외 OPEN → OPEN
```

즉 **티켓 완료 기준이 요구하는 상태 4종 분기와 안내 문구가 이미 한 함수 안에 있고, 그 문구를
베팅 화면(`PlaceBetPage`)이 실제로 쓰고 있다.**

### 2-3. `AuthRouteGuard` — 버튼에서 로그인 처리를 하지 않는 근거

`routes.tsx:37-44` 가 `eventBet` 라우트를 가드로 감싼다. 비로그인 사용자가 버튼을 눌러도
라우터가 로그인 화면으로 보낸다. **버튼 쪽에서 로그인 여부를 따로 보지 않는다** — 두 곳이
판단하면 규칙이 갈라지고, 상세 화면이 인증 상태를 구독할 이유도 없다.

---

## 3. 무엇을 할 것인가

**파일 1개만 바꾼다: `fe/src/features/betting-events/components/PublicEventDetail.tsx`**

### 3-1. 자리 — `EventOddsPanel` 아래, 마감 시각 `dl` 위

```
│ [상태 칩]                               │
│ 선택지 · 풀 · 배당             (EventOddsPanel)
│                                        │
│ ┌──────────────┐                       │  ← 여기 (신규)
│ │   베팅하기    │  (OPEN)                │
│ └──────────────┘                       │
│  또는                                   │
│ ┌──────────────┐                       │
│ │   베팅하기    │  (비활성)              │
│ └──────────────┘                       │
│  베팅이 마감된 경기입니다.                │
│                                        │
│ 참가 마감 (한국 시간) …                   │
│ … 기준                                   │
```

선택지·배당을 본 **직후**가 결정하는 순간이고, 마감 시각과 조회 기준 시각은 결정한 다음에
확인하는 보조 정보다. 티켓에 적힌 자리와 같다.

### 3-2. OPEN — `Link` 로 둔다

```tsx
<Link to={eventBetPath(state.event.id)} className={BET_CTA}>베팅하기</Link>
```

- **`<button onClick={navigate}>` 이 아니라 `<Link>` 다.** 실제 이동이므로 가운데 클릭·새 탭·
  링크 주소 복사가 그대로 동작해야 한다
- 라벨은 **`베팅하기`** — 목적지 `PlaceBetPage` 의 `h1` 과 같은 말이다(`PlaceBetPage.tsx:127`).
  누른 뒤 나오는 제목과 버튼 글자가 다르면 같은 화면인지 확인하는 데 시간이 든다
- 경로 인자는 URL 파라미터(`id`)가 아니라 **서버가 준 `state.event.id`** 를 쓴다. 목록
  카드(`BettingEventCard.tsx:35`)가 `event.id` 를 쓰는 것과 같다

### 3-3. 비활성 — `resolveBetGate` 를 그대로 쓴다

```tsx
const gate = resolveBetGate(state.event, state.fetchedAt.getTime())
```

- **판정 시각으로 `fetchedAt` 을 쓴다.** 이 화면은 이미 "이 시각 기준" 이라고 선언하고 그 값을
  state 에 들고 있다. 새 state 를 만들 필요가 없고, 렌더 중 `Date.now()` 호출도 없다
  (`PlaceBetPage` 가 `useState(() => Date.now())` 로 피한 것과 같은 문제 — 린터 `react/purity`)
- `BLOCKED` 면 `<button type="button" disabled>` + 그 아래 `gate.reason` 한 줄
  - ~~`role="status"` 를 붙인다~~ → **구현 중 철회.** 이 카드를 감싸는 바깥 `div`(`:66`)가
    이미 `aria-live="polite"` 다. 안에 `role="status"`(= `aria-live="polite"`)를 또 두면
    live region 이 겹쳐 보조기술이 같은 문구를 두 번 읽을 수 있다. 바깥이 이미 알린다
- **문구를 새로 쓰지 않는다.** 사용자가 버튼을 누르기 전에 보는 이유와, 눌러서 들어간 뒤
  베팅 화면이 보여주는 이유가 **같은 문자열**이어야 한다

### 3-4. `resolveBetGate` 를 어떻게 가져오는가 — deep import 로 둔다

```ts
import { resolveBetGate } from '@/features/bets/lib/betAmount'
```

`@/features/bets`(index) 가 아니라 **파일 경로를 직접 가리킨다.** 근거:

- `bets/index.ts` 는 `resolveBetGate` 를 내보내지 않는다. 거기에 추가하면
  `betting-events/index → PublicEventDetail → bets/index → PlaceBetPage → betting-events/index`
  **순환**이 생긴다 (`PlaceBetPage.tsx:8` 이 이미 `@/features/betting-events` 를 부른다)
- `betAmount.ts` 는 파일 첫 줄에 *"아무것도 import 하지 않는 순수함수만 둔다"* 고 적혀 있는
  leaf 모듈이다. 이 파일만 직접 가리키면 **모듈 그래프에 순환이 생기지 않는다**
- `coding.md` 의 index 경유 규칙은 *"가능한 한"* 이고, 여기서는 지키는 쪽이 순환을 만든다

**다른 feature 파일은 한 줄도 고치지 않는다.**

### 3-5. 스타일 — 확정된 토큰만

`design-system.md` §6 accent 버튼 = `lime` 면 + `navy` 글자, disabled = `n-50` 면 + `n-300` 글자.
이 화면에 다른 accent 버튼이 없으므로 *"화면당 accent 1개"* 규칙에 걸리지 않는다.
같은 조합이 이미 `PlaceBetPage.tsx:40`·`ChargePage.tsx:21`·`ClaimPage.tsx:23` 에 있다.
**그 문자열을 그대로 쓰고 새 색·크기 값을 만들지 않는다.**

```ts
const BET_CTA =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 ' +
  'focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 ' +
  'disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'
```

`Link` 와 `button` 이 같은 클래스를 쓰므로 `Link` 에는 `inline-block` 만 덧댄다.

### 3-6. 예상 diff 규모

`import` 2줄 + 상수 1개 + JSX 약 15줄. **50줄 이내.**

---

## 4. 검증

`fe/.env` 는 `fe/.env.example` 을 그대로 복사했다 — 어댑터가 전부 `mock` 이라 백엔드 없이
상태 4종을 다 만들어 볼 수 있다.

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | OPEN 상세 | 버튼이 활성. 누르면 `/events/:id/bet` 로 가고 `베팅하기` 화면이 뜬다 |
| 2 | CLOSED 상세 | 버튼 비활성 + `베팅이 마감된 경기입니다.` |
| 3 | SETTLED 상세 | 버튼 비활성 + `정산이 끝난 경기입니다.` |
| 4 | CANCELLED 상세 | 버튼 비활성 + `취소된 경기입니다.` |
| 5 | 비로그인 + OPEN | 버튼을 누르면 `AuthRouteGuard` 가 로그인으로 보낸다 (버튼은 활성 그대로) |
| 6 | 로딩 · 오류 | 버튼이 `success` 안에만 있으므로 나타나지 않는다 |
| 7 | 키보드 | Tab 으로 버튼에 닿고 focus ring 이 보인다. 비활성 버튼은 건너뛴다 |
| 8 | 안내 문구 일치 | 2~4 에서 본 문구가 그 이벤트의 `/bet` 에 직접 들어갔을 때와 같은지 |
| 9 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` **각 1회** |

5번과 8번이 이 티켓에서 실수하기 쉬운 지점이다 — 5번은 버튼이 로그인을 중복 판정하지 않는지,
8번은 문구가 두 벌로 갈라지지 않았는지를 본다.

**dev 서버는 아직 띄우지 않았다.** 5173 이 다른 워크트리에서 쓰이고 있다고 들었다 —
구현 단계에서 확인이 필요해지면 먼저 알리고 띄운다.

---

## 5. 하지 않을 것

- **`BettingEventCard`(목록 카드)에 베팅 버튼 추가** — 담당자가 명시적으로 제외했다
- **`/events/:id/bet` 페이지 수정** — 티켓 범위 밖이다
- **상세 화면에서 베팅 폼·금액 입력·지갑 연동 구현** — 후속 "상세에서 바로 베팅" 작업의 몫이다
- **`resolveBetGate` 를 공용 위치로 옮기기 / `bets/index.ts` 수정** — §3-4. 다른 feature 를
  건드리지 않고 순환도 피한다
- **버튼 안에서 로그인·지갑 상태 판정** — §2-3. 가드와 베팅 화면이 이미 한다
- **마감 카운트다운·자동 갱신** — 요청받지 않았고 `PlaceBetPage` 도 하지 않는다
- **`eventBetPath` 헬퍼 수정** — 그대로 쓴다
- 인접 코드 리팩터링·포맷 정리

---

## 6. 열린 질문

### 6-1. 🔴 `resolveBetGate` 재사용 vs 상세 화면 자체 판정 — **재사용을 기본으로 잡았다**

| | A. `resolveBetGate` 재사용 (제안) | B. 이 파일 안에 상태별 문구 `Record` |
|---|---|---|
| 안내 문구 | 베팅 화면과 **같은 문자열** | 4벌을 새로 씀 → 갈라질 수 있음 |
| `OPEN` 인데 마감 시각이 지난 구간 | 자동으로 막힘 | 직접 짜거나 놓침 |
| 새 코드 | 0줄 | 상수 1개 + 분기 |
| 비용 | feature 간 deep import 1줄 | feature 자립 |

**A 를 권한다.** B 는 "버튼은 눌리는데 들어가면 막힌다" 를 만들 여지가 있다 — 마감 잡이
폴링 주기만큼 늦게 도는 구간에서 `status` 는 아직 `OPEN` 이기 때문이다. 이 구간은 목록
카드도 이미 시각으로 보완하고 있다(`BettingEventCard.tsx:20-24` 의 `isJoinable`).

다만 A 는 **티켓 완료 기준(상태 4종)보다 조금 더 막는다.** `OPEN` + 마감 시각 경과에도 버튼이
비활성이 된다. 완료 기준을 넘지 않는 범위로 딱 맞추길 원하시면 B 로 가겠다.

### 6-2. 비활성일 때 버튼을 아예 감출지

지금 안은 **비활성 버튼을 남긴다** — 티켓이 *"버튼을 비활성으로 두고"* 라고 못 박았고,
감추면 "여기서 베팅할 수 있는 화면" 이라는 정보 자체가 사라진다. 그대로 진행한다.

### 6-3. 라벨을 `베팅하기` 로 잡았다

목적지 화면 제목과 같은 말이다(§3-2). 목록 카드는 `참가 가능`·`참가 마감`처럼 *참가* 를
쓰고 있어 용어가 두 갈래이긴 한데, **용어 통일은 이 티켓의 범위가 아니다.** 링크는 목적지
쪽 말을 따르는 것이 덜 헷갈린다고 봤다. 다르게 원하시면 말해 달라.
