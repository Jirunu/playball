# S15P21A503-813 — 베팅 목록·상세를 주기적으로 갱신하고 바뀐 값만 애니메이션

| | |
|---|---|
| 티켓 | [S15P21A503-813](https://ssafy.atlassian.net/browse/S15P21A503-813) |
| 브랜치 | `feature/S15P21A503-813-periodic-refresh` |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) |
| 스토리 포인트 | 5 |

---

## 1. 왜 이 작업이 필요한가

지금은 **새로고침해야** 참여 현황이 바뀐다. 목록도 상세도 진입할 때 한 번만 조회한다.
베팅 직전에 보는 화면인데 배당과 지분이 멈춰 있다.

주기적으로 당겨 와 반영하되, **값이 실제로 바뀐 것만** 움직인다.

---

## 2. 현재 상태

### 2-1. 조회는 둘 다 effect 한 번

| 화면 | 파일 | 지금 |
|---|---|---|
| 목록 | `PublicEventList.tsx` | 조건이 바뀔 때마다 조회. 조건이 그대로면 안 부른다 |
| 상세 | `PublicEventDetail.tsx` (`EventDetailContent`) | `id` 가 바뀔 때만 조회 |

### 2-2. 🔴 애니메이션은 상세에만 있고, 하는 일이 다르다

`EventOddsPanel` 의 `useCountUpProgress` (`-653`)는 **진입 연출**이다. 주석이 스스로
*"값이 변했다는 신호가 아니라 화면을 열었다는 연출"* 이라고 적어 뒀다.

```text
바     균등분할(50:50)  ──0.9초──▶  실제 지분
금액   0                ──0.9초──▶  실제 값
배당   0                ──0.9초──▶  실제 값
```

**주기마다 이게 그대로 돌면 고장난 것처럼 보인다** — 바가 50:50 으로 튀었다가 다시
벌어지고 금액이 0 으로 떨어진다.

목록(`BettingEventCard` 의 `OptionSplit`)에는 애니메이션이 **아예 없다.** `flexGrow` 를
즉시 그린다.

### 2-3. 폴링 선례가 둘 있다 — 같은 모양이다

| 파일 | 하는 일 |
|---|---|
| `game-info/lib/relayPolling.ts` | 상태별 주기를 정하는 **순수함수**. `null` 이면 멈춤 |
| `game-info/components/LiveRelayPanel.tsx` | effect 안에서 `scheduleNext()` → `poll()` 재귀 |
| `event-comments/lib/commentPolling.ts` | 주기 + **재시도 백오프**(5초 → 30초) |
| `event-comments/hooks/useEventComments.ts` | `visibilitychange` · 무활동으로 끊는다 |

**순수함수가 주기를 정하고 훅이 타이머·가시성·재시도를 맡는다.** 세 번째도 그 모양이다.

`LiveRelayPanel` 의 루프가 특히 그대로 쓸 만하다.

```ts
let lastStatus = null                    // 상태를 state 가 아니라 지역변수로 들고 있다
const scheduleNext = () => {             // 매 틱마다 간격을 다시 계산한다
  const ms = pollIntervalMs(lastStatus)
  if (ms === null) return                // 멈춤
  timer = setTimeout(poll, ms)
}
return () => { controller.abort(); clearTimeout(timer) }   // 둘 다 해야 한다
```

🔴 **`abort` 와 `clearTimeout` 을 둘 다 해야 한다.** 하나만 하면 이탈 직후 도착한 응답이
`scheduleNext()` 를 불러 **아무도 안 보는 화면을 위한 폴링이 남는다** (그쪽 주석).

### 2-4. 다행히 사용자 입력은 안전하다

상세의 선택지·금액은 `useBetSubmission` 안의 `useState` 다. `EventDetailContent` 는
`id` 로만 `key` 를 받으므로 **폴링이 새 `event` 를 흘려도 리렌더일 뿐 언마운트가 아니다** —
`useState` 초기값은 다시 쓰이지 않는다.

⚠️ 다만 `now: fetchedAt.getTime()` 이 `useBetSubmission` 에 들어간다. 폴링이 `fetchedAt` 을
새로 쓰면 마감 판정 기준이 갱신된다 — **의도한 동작**이지만(화면이 "이 시각 기준" 이라고
적어 둔 값과 같아야 한다) 입력 중에 마감이 지나면 버튼이 잠긴다. 그건 사실이 그런 것이다.

---

## 3. 무엇을 할 것인가

### 3-1. `lib/eventPolling.ts` 🆕 — 주기를 정하는 순수함수

```ts
export function eventPollIntervalMs(
  screen: 'list' | 'detail',
  status: BettingEventStatus | null,
): number | null
```

| 화면 | 상태 | 주기 |
|---|---|---|
| 상세 | `OPEN` | **10초** |
| 목록 | (상태 무관) | **30초** |
| 상세 | `SETTLED` · `CANCELLED` | **`null` — 멈춘다** |
| 상세 | `CLOSED` | 60초 |

**`CLOSED` 에서 멈추지 않는 이유**: 마감은 지났지만 정산이 아직이라 상태가 곧 바뀐다.
그 전이를 놓치면 화면이 영영 `베팅 마감` 으로 남는다. `SETTLED`·`CANCELLED` 는 끝이다.

**목록은 상태로 가르지 않는다.** 한 쪽에 여러 상태가 섞여 있어 "이 목록의 상태" 라는 게
없다.

재시도 백오프는 `commentPolling.ts` 와 같은 모양으로 5초에서 시작해 30초까지 늘린다.

### 3-2. `hooks/useEventPolling.ts` 🆕 — 타이머와 가시성

`LiveRelayPanel` 의 루프를 훅으로 뺀다. 소비자가 둘이라 뺄 값이 있다.

```ts
useEventPolling({
  enabled,                       // 조건이 유효할 때만
  intervalMs: () => number|null, // 매 틱 다시 물어본다
  poll: (signal) => Promise<void>,
})
```

- **첫 폴은 하지 않는다.** 첫 조회는 지금 있는 effect 가 한다 — 그쪽을 건드리면 로딩
  스켈레톤·오류 화면 규칙을 다시 짜야 한다
- `document.visibilityState === 'hidden'` 이면 타이머를 걸지 않고, 다시 보이면 재개한다
- 언마운트에서 `abort` + `clearTimeout` **둘 다**

### 3-3. 🔴 폴링은 지금 조회 경로를 타지 않는다

이게 이 티켓에서 가장 틀리기 쉬운 곳이다.

| | 지금 조회 effect | 폴링 |
|---|---|---|
| 시작할 때 | `setResult(null)` → **스켈레톤** | 아무것도 안 한다 |
| 성공 | `setResult(...)` | `setResult(...)` (같다) |
| 실패 | `setError(...)` → **오류 화면** | **무시하고 다음 틱** |

폴링이 지금 경로를 타면 **주기마다 화면이 깜빡이고**, 한 번 실패하면 보고 있던 목록이
통째로 사라진다.

### 3-4. 🔴 변경 감지 — `lib/eventChanged.ts` 🆕

```ts
export function eventDisplayKey(event): string   // 비교용 지문
```

지문에 넣는 것: `status` · `participantCount` · 선택지별 `poolShareBp` · `pool` · `oddsBp`

**`myBetPlaced` 는 뺀다** — 내가 거는 순간에만 바뀌고 그건 폴링이 아니라 내 행동이다.
**`fetchedAt` 도 뺀다** — 매번 바뀌므로 넣으면 "항상 변경됨" 이 된다.

지문이 같으면 **`setState` 자체를 하지 않는다.** 리렌더도 안 돌고 애니메이션도 안 돈다.

⚠️ 목록은 카드마다 지문을 만들어 **페이지 전체를 이어 붙인 문자열** 하나로 비교한다.
카드별로 가르면 어느 카드가 움직여야 하는지를 목록이 알아야 하는데, 그건 카드가 스스로
판정하는 편이 맞다(§3-5).

### 3-5. 애니메이션 — 출발점을 "직전 표시값" 으로 일반화

지금 식이 이렇다.

```ts
barWidthBp(i) = evenShareBp + (share - evenShareBp) * progress
```

`evenShareBp` 자리에 **직전 값**을 넣으면 두 경우가 하나로 합쳐진다.

| 언제 | `from` | `to` |
|---|---|---|
| 첫 진입 | 균등분할 · 금액 0 · 배당 0 | 실제 값 |
| 폴링 갱신 | **직전에 그리던 값** | 새 값 |

그래서 `useCountUpProgress` 를 **`from` 스냅샷 + 진행도**로 바꾼다. 값이 바뀔 때마다
직전 값을 `from` 에 적고 진행도를 0부터 다시 돌린다.

```ts
function useValueTransition<T>(target: T, initialFrom: T): { from: T; progress: number }
```

🔴 **훅을 칸마다 부를 수 없다.** 칸 수가 데이터에 달려 있어 훅 개수가 흔들린다. 그래서
`from` 은 **값 묶음 하나**(지분 배열 · 금액 배열 · 배당 배열)를 통째로 스냅샷한다.

`prefers-reduced-motion` 이면 진행도가 처음부터 `1` 이다 — 지금과 같다.

### 3-6. 바뀌는 파일

```text
fe/src/features/betting-events/
├─ lib/eventPolling.ts            🆕 주기 · 백오프 (순수함수)
├─ lib/eventChanged.ts            🆕 비교용 지문 (순수함수)
├─ hooks/useEventPolling.ts       🆕 타이머 · 가시성
├─ hooks/useValueTransition.ts    🆕 from 스냅샷 + 진행도
├─ components/PublicEventList.tsx     폴링 붙이기
├─ components/PublicEventDetail.tsx   폴링 붙이기
└─ components/EventOddsPanel.tsx      출발점을 직전 값으로
```

⚠️ `-653` 이 count-up 을 `EventOddsPanel` 안에 국소로 둔 이유가 *"animation 은
`styling.md` §Deferred Decisions 가 아직 합의 전"* 이라서다. **공용 훅으로 빼면 그 결정을
건드린다.** 훅 주석에 그 사정을 이어 적고, 디자인 시스템 문서에는 적지 않는다.

---

## 4. 목록 카드에도 애니메이션 — 넣기로 결정 (2026-09-20)

티켓에는 *"목록에도 같은 움직임이 필요하다"* 로 적었는데, 담당자 말씀을 다시 보면
이렇다.

> 지금처럼 업데이트되면 숫자 올라가고 퍼센테지 바 움직이는 거는 10초에 한 번 땡겨올
> 때도 그대로 반영되면 좋겠네

**"지금처럼" 이 가리키는 것은 상세의 연출**이고, 목록에 없던 것을 새로 만들라는 말로는
안 읽힌다.

| | 어떻게 | 대가 |
|---|---|---|
| **A** (제안) | **상세만** 애니메이션. 목록은 값만 조용히 갈아끼운다 | 작업이 절반. 목록은 훑어보는 화면이라 8장이 동시에 꿈틀대면 오히려 방해다 |
| **B** | 목록 카드도 바가 움직인다 | 한 화면에 rAF 루프 8개. `OptionSplit` 이 `flexGrow` 라 구조도 상세와 달라 따로 짜야 한다 |

✅ **B로 간다** (2026-09-20 결정). 아래는 권했던 근거를 남겨 둔다 — 목록의 30초 갱신은 "숫자가 최신이다" 가 목적이고, 카드 8장이 동시에
움직이는 것은 읽기를 방해한다. B가 필요해지면 그때 별도 티켓이 낫다.

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 상세 갱신 | 목업 어댑터가 값을 바꾸게 하고 10초 뒤 화면이 따라오는지 |
| 변경 없음 | 값이 그대로인 동안 **아무것도 안 움직이는지** (리렌더도 안 도는지) |
| 출발점 | 갱신 때 바가 50:50 으로 튀지 않고 **직전 값에서** 가는지 |
| 첫 진입 | 지금 연출이 그대로인지 |
| 깜빡임 | 폴링 중에 스켈레톤이 안 뜨는지 |
| 실패 | 폴링이 실패해도 보던 값이 남는지 · 백오프로 다시 시도하는지 |
| 탭 숨김 | 요청이 멈추고 돌아오면 재개하는지 |
| 멈춤 | 정산·취소된 상세에서 폴링이 아예 안 도는지 |
| 입력 보존 | 상세에서 선택지·금액을 넣는 중 폴링이 그것을 되돌리지 않는지 |
| 팀 둘 필터 | `-811` 의 두 요청 경로도 폴링되는지 |
| 동작 줄이기 | 값만 즉시 갈아끼우는지 |
| 정적 검사 | MR 직전 `lint` · `typecheck` · `fe:build` 각 1회 |

⚠️ **목업이 값을 바꾸지 않는다.** 폴링해도 같은 값이 오므로 *"변경됐을 때"* 경로를 볼
방법이 없다. **목업 어댑터에 값이 흔들리는 장치를 넣어야 한다** — 그것도 이 티켓의
일부로 본다(§3 에 포함). BE 를 붙이기 전에는 그게 유일한 검증 수단이다.

---

## 6. 하지 않을 것

- **웹소켓·SSE 를 도입하지 않는다.** 폴링으로 충분하고 BE 에 새 경로가 필요하다
- **새 상태관리·서버상태 라이브러리를 넣지 않는다** (팀 합의)
- **관리자 목록을 건드리지 않는다**
- **첫 진입 연출(`-653`)의 모양을 바꾸지 않는다** — 출발점 식만 일반화한다
- **`-812` 의 구분선을 건드리지 않는다**
- **지금 조회 effect 의 로딩·오류 처리를 다시 짜지 않는다** — 폴링만 옆에 붙인다
- 쪽 번호를 주소창에 싣지 않는다

---

## 7. 열린 질문 정리

| # | 물음 | 결정 (2026-09-20) |
|---|---|---|
| ① | 목록 카드에도 애니메이션? (§4) | ✅ **넣는다** (B) |
| ② | 목업에 값이 흔들리는 장치 | ✅ **넣는다** |

> ✅ 둘 다 확인받았다. 구현에 들어간다.
