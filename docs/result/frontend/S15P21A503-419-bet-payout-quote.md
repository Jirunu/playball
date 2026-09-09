# S15P21A503-419 — 베팅 전 예상 수령액 표시 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-419](https://ssafy.atlassian.net/browse/S15P21A503-419) |
| 제목 | `[FE] 베팅 전 예상 수령액 표시` |
| 유형 · 우선순위 · SP | 작업 · Medium · **3** |
| 상위 에픽 | [S15P21A503-389](https://ssafy.atlassian.net/browse/S15P21A503-389) `[TEST] 1.8까지 프론트 화면 통합 점검` |
| 담당 · 상태 | 이현우 · `진행 중` (머지 후 `완료`) |
| 브랜치 | `feature/S15P21A503-419-bet-payout-quote` (`origin/develop` `c574cd3` 기준, 작업 후 `bcc0e3c` 머지) |
| 계획서 | [`docs/plan/frontend/S15P21A503-419-bet-payout-quote.md`](../../plan/frontend/S15P21A503-419-bet-payout-quote.md) |

**한 줄 결과** — 금액을 입력하면 예상 수령액이 보인다. 백엔드 `GET /bets/quotes` 를 프론트에
처음 붙였고, **화면은 계산하지 않는다** — 서버가 준 값을 표시만 한다.

---

## 0. 개념 — 배당률이 두 개다

이 문서에서 가장 헷갈리는 지점이라 먼저 잡는다. **이름이 같고 값이 다른 `oddsBp` 가 둘 있다.**

| | 상세 조회의 `oddsBp` (`-317`) | 견적의 `oddsBp` (`-319`) |
|---|---|---|
| 어디에 보이나 | 이벤트 상세의 배당 패널 | 이번에 만든 예상 수령액 줄 |
| 뜻 | **내 베팅이 반영되기 전** | **내 베팅을 더한 뒤** |
| 크기 | 항상 더 후하다 | 실제값 |
| 산정 불가 표현 | 센티널 문자열 **`'0'`** | **`null`** + `available: false` |

같은 화면에 **두 숫자가 나란히 뜬다.** 백엔드가 예까지 들어 설명해 둔 자리다:

```
현재 풀 30000 (선택지0 = 20000), oddsBp = 14250
5000 × 14250 / 10000 = 7125   ← 상세 배당률로 계산한 값
실제(5000 반영)              = 6650   ← 이 API 가 주는 값
```

**둘이 달라 보이는 것이 정상이고, 같으면 버그다.** 그 차이를 사용자에게 설명하는 것이
화면의 주의 문구다(§3-3).

---

## 1. 왜 이 작업을 했는가

**사용자가 얼마 받는지 모르고 걸었다.**

백엔드 [-319](https://ssafy.atlassian.net/browse/S15P21A503-319) 가 견적 API 를 냈지만
프론트에는 호출부가 하나도 없었다(`grep -rn "quotes" fe/src` → 0건). 상세 화면에 배당률이
떠 있긴 했는데 그것으로 곱하면 **항상 실제보다 후한 숫자**가 나온다 — 즉 *"직접 계산하면
틀리는"* 상태였다.

---

## 2. 구조 — 무엇이 어디에 생겼는가

```
fe/src/features/
├── bets/
│   ├── model/types.ts                  ← + PayoutQuote · PayoutQuoteQuery
│   ├── api/betsApi.ts                  ← + fetchPayoutQuote() · parsePayoutQuote()
│   ├── adapters/
│   │   ├── betsAdapterPort.ts          ← + getPayoutQuote(query, signal)
│   │   ├── httpBetsAdapter.ts          ← 위임 한 줄
│   │   └── mockBetsAdapter.ts          ← 목업 견적 + mockQuotePayout() 산식
│   ├── hooks/usePayoutQuote.ts         ★ 신규 — 디바운스 · 경쟁 응답 폐기 · 취소
│   ├── components/PayoutQuoteLine.tsx  ★ 신규 — 두 화면이 함께 쓰는 표시
│   └── components/PlaceBetPage.tsx     ← 훅 + 컴포넌트 연결
└── betting-events/
    ├── adapters/mockEventSeeds.ts      ← 풀이 이리로 옮겨 옴 + MOCK_OFFCHAIN_EVENT_ID
    ├── adapters/publicBettingEventsAdapter.ts  ← 풀을 씨앗에서 읽도록
    ├── adapters/mockBettingEventsAdapter.ts    ← 목업 이벤트 58 추가
    ├── index.ts                        ← 씨앗 두 개를 경계에 노출
    └── components/PublicEventDetail.tsx ← 훅 + 컴포넌트 연결
```

### 2-1. 값이 흐르는 길

```
   금액 입력 (두 화면 공통)
        │
   checkBetAmount()  ──── INVALID 면 여기서 끝. 요청이 나가지 않는다
        │ VALID
   usePayoutQuote()  ──── 디바운스 300ms → abort → 요청
        │
   betsAdapter.getPayoutQuote()
        │                    ├── http  → GET /api/v1/bets/quotes
        │                    └── mock  → mockQuotePayout() (목업 전용 산식)
        │
   되울림 대조 · 질문 키 대조
        │
   PayoutQuoteLine   ──── idle · loading · ready · unavailable · failed
```

### 2-2. 두 화면이 같은 것을 그린다

```
   /events/:id/bet                    /events/:id
   PlaceBetPage.tsx              PublicEventDetail.tsx
        │                                 │
        ├──── usePayoutQuote ─────────────┤   (조회)
        └──── PayoutQuoteLine ────────────┘   (표시)
```

**직전 티켓(-417)에서는 공용화하지 않았는데 여기서는 했다.** 판단이 갈린 이유가 있다:

| | -417 (접수됨 카드) | -419 (이번) |
|---|---|---|
| 공유할 것 | 문자열 4개 | 상태 분기 넷 + 서식 + 주의 문구 |
| 마크업 | 두 화면이 실제로 달랐다 | **같아도 되는 새 블록** |
| 안 묶으면 | 문장이 갈라진다 | **표시 로직이 통째로 갈라진다** |

---

## 3. 코드 — 무엇을 왜 그렇게 썼는가

### 3-1. 늦게 온 응답을 버리는 네 장치

이 훅은 **금액을 고칠 때마다** 불린다. 응답이 타자 속도보다 느리면 순서가 뒤집혀, 화면이
*"방금 지운 금액의 견적"* 을 표시하게 된다. 네 장치를 쓰는데 **역할이 각각 다르다.**

| 장치 | 막는 것 |
|---|---|
| **질문 키(`key`)** | 늦게 온 응답이 화면에 남는 것. 답과 질문을 붙여 두고 **렌더 중에** 대조 |
| **되울림 대조** | 서버가 **다른 질문에 답한** 경우. 백엔드가 요청값 세 칸을 되울려 주는 이유 |
| `AbortController` | 버려질 응답의 클라이언트 처리 |
| 디바운스 300ms | 요청 수와 **화면 떨림** |

앞의 둘은 겹쳐 보이지만 겨냥하는 것이 다르다 — 키는 **우리가 질문을 바꾼** 경우를, 되울림은
**서버가 엉뚱한 답을 준** 경우를 잡는다. `abort` 로는 둘 다 못 막는다: **이미 날아오고 있는
응답을 되돌리지 못한다.**

### 3-2. `idle` · `loading` 을 상태로 두지 않는다

처음에는 effect 안에서 `setState({ kind: 'idle' })` 을 불렀는데, **린터가 잡았다** —
`react(set-state-in-effect)`. 고치면서 구조가 나아졌다.

```ts
// 물어볼 수 있으면 질문 키, 아니면 null
const key = isOpen && optionIndex !== null && amount !== null
  ? toKey(eventId, optionIndex, amount) : null

if (key === null) return { kind: 'idle' }                       // 렌더 중 파생
if (answered === null || answered.key !== key) return { kind: 'loading' }
return answered.state
```

**렌더가 연쇄되지 않는 것보다 중요한 효과가 있다.** effect 로 상태를 만들면 조건이 바뀐
순간과 상태가 바뀌는 순간 사이에 **지난 답이 한 프레임 남는 틈**이 생긴다 — 금액을 지웠는데
이전 견적이 잠깐 더 보이는 종류다. 파생으로 바꾸면 그 틈이 구조적으로 사라진다.

### 3-3. 화면 — `PayoutQuoteLine`

| 상태 | 화면 |
|---|---|
| `loading` | `예상 수령액 계산 중…` |
| `ready` | `예상 수령액 6,650 P (1.33배)` + `원금 포함 금액입니다.` + 주의 문구 |
| `unavailable` | `지금은 예상 수령액을 낼 수 없습니다. 베팅은 그대로 하실 수 있습니다.` |
| `failed` | `예상 수령액을 불러오지 못했습니다. 베팅은 그대로 하실 수 있습니다.` (+ 오류 번호) |

**주의 문구** (완료 기준 3번):

> 내 베팅을 반영한 현재 판 기준입니다. 마감까지 다른 참여가 들어오면 내려갑니다.

**왜 이 문장들인가**

- `원금 포함 금액입니다.` — `expectedPayout` 이 원금을 포함한다. 5,000 을 걸어 6,650 이면
  순이익은 1,650 이다. 이 말이 없으면 **수익으로 읽힌다.**
- `내 베팅을 반영한 현재 판 기준` — 티켓 완료 기준은 *"지금 풀 기준"* 이라고 적었지만 그건
  **백엔드 계약과 어긋난다**(§0). 그대로 쓰면 사용자는 상세 배당률로 곱한 값을 기대한다.
- `베팅은 그대로 하실 수 있습니다.` — 견적은 부수 정보다. 못 냈다고 베팅이 막히지 않는다는
  것을 말해 주지 않으면 사용자가 멈춘다.
- **`이길 확률` · `추천` · `유리` 를 쓰지 않는다.** 이것은 풀 계산 결과이지 승패 예상이
  아니다(루트 `CLAUDE.md` §7). 옆의 `formatPoolShare` 도 같은 경고를 달고 있다.

**`formatOdds` 는 그대로 쓰되 `null` 을 앞에서 가른다.** 견적의 산정 불가는 `null` 인데
`formatOdds` 는 센티널 `'0'` 에서만 `unavailable` 을 낸다 — `null` 을 넘기면 정규식을
통과하지 못해 `unreadable`(*"서버가 이상함"*)로 떨어져 **없는 값을 서버 오류로 말하게 된다.**

### 3-4. 언제 부르는가 — 서버 왕복으로 검증을 대신하지 않는다

```
gate.kind === 'OPEN'    // 마감된 판에 묻지 않는다  → 409 회피
selected !== null       // 선택지가 있어야 견적이 성립
check.kind === 'VALID'  // minBet~maxBet 안         → 422 회피
```

`checkBetAmount` 가 `VALID` 를 주는 값은 백엔드 판정과 같다 — 컨트롤러가 *"여기서 통과한
금액은 접수에서도 통과한다"* 고 적어 두었다.

### 3-5. 🔴 목업에만 산식이 있다

`mockBetsAdapter.mockQuotePayout()` 이 백엔드의 `quotePayout` 을 재현한다. **규칙 1(도메인
규칙을 프론트에서 재구현하지 않는다)과 부딪히는 자리라 근거를 남긴다.**

- 규칙 1이 겨냥하는 것은 **운영 경로**다. 화면과 `httpBetsAdapter` 는 서버가 준 값을
  표시만 하고 계산하지 않는다.
- 로컬은 어댑터를 전부 `mock` 으로 띄운다. **목업이 숫자를 못 내면 이 기능을 아무도 볼 수
  없다.**
- 선례가 같은 자리에 있다 — `publicBettingEventsAdapter` 가 `NET_POOL_BP = 9500` 으로
  `oddsBp` 를 직접 계산한다(`-317` 목업).
- 담당자 확인을 거쳤다 (계획서 §7-2).

옮기면서 백엔드의 **모양까지** 지켰다. 나란히 두고 비교할 수 있어야 하기 때문이다:

- **내 금액은 두 풀에 동시에 들어간다.** 하나만 더하면 존재할 수 없는 판이 된다
- **수수료는 뺄셈으로 만든다.** 배당분과 수수료를 각각 내리면 합이 `totalPool` 보다
  작아지는 조합이 생기고(10001 → 9500 + 500 = 10000), 그 1 포인트는 어느 장부에도 없다
- **곱셈 먼저, 나눗셈은 마지막 한 번만.** 비율을 먼저 내리면 대부분 0 이 된다
- 적중자 0명 분기는 **탈 수 없지만 남겼다**(`amount > 0` 이라 `newOptionPool > 0`) —
  컨트랙트와 같은 모양을 유지하려고

### 3-6. 목업 풀을 씨앗 파일로 옮겼다

`MOCK_POOLS` 가 `publicBettingEventsAdapter` 안에만 있었다. **상세의 배당률과 예상 수령액이
같은 풀을 봐야 한다** — 두 어댑터가 각자 숫자를 들고 있으면 화면에 뜬 배당률로 계산한 값과
견적이 어긋나고, 그건 **실서버에서는 일어날 수 없는 모습**이다.

`mockEventSeeds.ts`(목업들이 공유하는 씨앗, `-384` 가 같은 이유로 만든 파일)로 옮기고
`readMockEventPools(eventId)` 로 읽는다.

### 3-7. 목업 이벤트 `58` 을 추가했다 — **계획에 없던 변경**

`available: false` 를 재현할 이벤트가 없으면 화면의 산정 불가 분기를 **연동 전까지 한 번도
눌러보지 못한다.** 완료 기준 2번(*"숫자를 지어내지 않고 그 사실을 말한다"*)을 확인할 방법이
없어서 넣었다. `mockEventSeeds` 문서가 말하는 *"번호 하나가 확인할 경우 하나"* 원칙과 같다.

| 번호 | 재현하는 것 |
|---|---|
| `57` | 양쪽에 베팅이 있는 보통 경기 |
| `56` | 아무도 걸지 않은 판 — 견적이 `9500`(원금 미만) |
| `58` | **온체인 경기가 아니다** — `available: false` |

> 공개 이벤트 목록에 카드가 하나 는다. 목업 한정이다.

### 3-8. 깊은 경로 import 를 쓴 이유

`PayoutQuoteLine` 이 `@/features/betting-events`(배럴)가 아니라
`@/features/betting-events/lib/odds` 를 직접 가리킨다. 배럴은 화면들을 끌고 오고 그중
`PublicEventDetail` 이 이 컴포넌트를 쓰므로 **고리가 생긴다.** `odds.ts` 는 아무것도 import
하지 않는 말단 모듈이라 직접 가리키면 고리가 없다 — `useBetSubmission` 이 타입을 깊게
가져오는 것과 같은 이유이고, `PublicEventDetail` 도 이미 같은 판단을 주석으로 남겨 두었다.

---

## 4. 검증 결과

### 4-1. 산식 대조 — 백엔드 문서의 예시와 일치한다

목업 산식을 독립적으로 계산해 백엔드 컨트롤러의 예시와 맞춰 보았다.

| 경우 | 결과 | 판정 |
|---|---|---|
| 57번(풀 30000, 선택지0 = 20000)에 `5000` | **6,650 P · 1.33배** | ✅ 백엔드 문서의 값과 **정확히 같다** |
| 같은 판을 상세 배당률(1.42배)로 곱하면 | 7,125 P | ✅ 견적이 **더 작다** — §0 의 함정에 빠지지 않았다 |
| 56번(풀 0/0)에 `5000` | **4,750 P · 0.95배** | ✅ DTO 가 말한 *"원금 미만이 정상"* 과 일치 |
| 58번 | 숫자 없음 | ✅ `available: false` |

### 4-2. 실행한 명령

| # | 확인 | 명령 | 결과 |
|---|---|---|---|
| 1 | 린트 (be · shared) | `pnpm lint` | ✅ 통과 |
| 2 | 린트 (fe) | `pnpm --filter fe lint` | ✅ 통과 — **한 번 잡혔다가 고쳤다**(§3-2) |
| 3 | 타입체크 (전체) | `pnpm typecheck` | ✅ 통과 (fe · be · contracts · shared) |
| 4 | 포맷 | `pnpm --filter fe exec prettier --write <새 파일>` | 적용 |
| 5 | 모듈 변환 | 개발 서버에서 새·수정 모듈 9개 요청 | ✅ 전부 200, 순환·해석 오류 없음 |
| 6 | **develop 머지** | `git merge origin/develop` (`c574cd3` → `bcc0e3c`) | ✅ **conflict 없음** |

**머지 후 1·2·3 을 다시 돌려 전부 통과했다.** develop 이 8 커밋 앞서 있었고
`fe/src/app/routes.tsx`·`routePaths.ts` 를 건드렸지만
([-375](https://ssafy.atlassian.net/browse/S15P21A503-375) 응모 이벤트 목록,
[-368](https://ssafy.atlassian.net/browse/S15P21A503-368) Amoy 연동), 이 작업이 만진
`bets`·`betting-events` 와 겹치는 파일이 없었다.

> ⚠️ **`pnpm lint` 는 `fe` 를 돌지 않는다** (`package.json:16` 이
> `--filter be --filter @app/shared`). FE 변경에서는 2번을 따로 돌려야 한다.

### 4-3. 실행하지 못한 것 — **브라우저 육안 확인**

**개발 서버를 5173 에 띄워 담당자에게 확인을 요청했고, 내가 직접 화면을 본 것은 아니다.**
아래는 정적으로 확인한 것과 그러지 못한 것의 구분이다.

| 확인 항목 | 어떻게 했나 |
|---|---|
| 숫자가 맞는가 | ✅ 산식 독립 계산 (§4-1) |
| 모듈이 로드되는가 | ✅ Vite 변환 요청 (§4-2 #5) |
| **금액을 고칠 때 떨리지 않는가** | ❌ 확인 못 함 — 디바운스의 두 근거 중 하나였다 |
| **두 화면의 표시가 같아 보이는가** | ❌ 확인 못 함 (코드는 같은 컴포넌트다) |
| **범위 밖 금액에서 요청이 안 나가는가** | ❌ 네트워크 탭을 못 봤다 (코드상 `check` 가 막는다) |

---

## 5. 완료 기준 점검

| 기준 | 상태 | 근거 |
|---|---|---|
| 금액을 입력하면 예상 수령액이 보인다 | ✅ | §2-1 · §4-1 |
| 산정 불가에서 숫자를 지어내지 않는다 | ✅ | `usePayoutQuote.toAnswerState` 가 `available` 과 `null` 을 **둘 다** 본다. 58번으로 재현 가능 |
| 확정 배당이 아니라는 것이 문구에 드러난다 | ✅ | §3-3 주의 문구. **티켓 문장을 고쳐 썼다**(§0) |
| 이미 있는 것을 쓴다 (`formatOdds`) | ✅ | 배율 서식은 재사용, `null` 만 앞에서 가른다 |
| 예측·추천 표현을 쓰지 않는다 | ✅ | §3-3 |

---

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. 남은 위험

**목업 산식이 백엔드와 갈라질 수 있다.** `mockQuotePayout` 은 손으로 옮긴 사본이고, 둘을
묶어 주는 장치가 없다. 백엔드가 수수료율이나 반올림을 바꾸면 **목업만 조용히 틀린 숫자를
보여준다.** `packages/test-vectors` 에 견적 정답표가 생기면 그때 대조할 수 있는데, 지금
그 파일의 소비자는 `be` 와 `contracts` 뿐이라 이 티켓에서 늘리지 않았다.

**디바운스 300ms 에 저장소 근거가 없다.** 관행값이다. 이것이 저장소의 첫 디바운스라 이후
기준이 된다 — 쓰면서 조정하기로 담당자와 정했다.

**목업이 `oddsBlockNumber` 에 `'1'` 을 넣는다.** 체인이 없어 뜻이 없는 값이다. 화면이 이
칸을 쓰지 않으므로 지금은 무해하지만, 나중에 *"언제 기준"* 을 표시하게 되면 목업에서
의미 없는 블록 번호가 보인다.

### 6-2. 범위 밖으로 둔 것

- **`packages/test-vectors` 에 견적 벡터를 추가하지 않았다** (§6-1)
- **잔액·중복 참여를 견적으로 판정하지 않는다.** 컨트롤러가 *"걸 수 있는지가 아니라 걸면
  얼마인지를 답한다"* 고 했다. 그 판정은 `POST /bets/intents` 몫이다
- **상세 화면의 배당 패널을 손대지 않았다.** 두 숫자가 다른 것은 정상이다(§0)

---

## 7. 바뀐 파일

```
fe/src/features/bets/adapters/betsAdapterPort.ts               |  13 +
fe/src/features/bets/adapters/httpBetsAdapter.ts               |  13 +-
fe/src/features/bets/adapters/mockBetsAdapter.ts               | 109 +++++-
fe/src/features/bets/api/betsApi.ts                            |  61 ++++
fe/src/features/bets/components/PlaceBetPage.tsx               |  20 +
fe/src/features/bets/components/PayoutQuoteLine.tsx            | 신규
fe/src/features/bets/hooks/usePayoutQuote.ts                   | 신규
fe/src/features/bets/model/types.ts                            |  61 ++++
fe/src/features/betting-events/adapters/mockBettingEventsAdapter.ts |  21 +
fe/src/features/betting-events/adapters/mockEventSeeds.ts      |  37 ++
fe/src/features/betting-events/adapters/publicBettingEventsAdapter.ts | 18 +-
fe/src/features/betting-events/components/PublicEventDetail.tsx |  20 +
fe/src/features/betting-events/index.ts                        |   9 +-
```

**`.env`·생성물·임시 파일·새 의존성 없음.** 운영 경로에 계산 로직 없음(목업만 예외, §3-5).
