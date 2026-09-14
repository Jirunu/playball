# S15P21A503-571 — 베팅 이벤트 목록 페이지네이션 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-571](https://ssafy.atlassian.net/browse/S15P21A503-571) |
| 브랜치 | `feature/S15P21A503-571-event-list-pagination` |
| 계획서 | [`docs/plan/frontend/S15P21A503-571-event-list-pagination.md`](../../plan/frontend/S15P21A503-571-event-list-pagination.md) |
| 결과 | `/events` 에 쪽 이동을 붙였다. 목업 42건이 8건씩 6쪽으로 나뉘고 끝 쪽에서 버튼이 잠긴다. 잘못된 건수를 말하던 `최신 이벤트 20개` 문구는 지웠다 |

---

## 0. 이 문서에 나오는 말

| 말 | 뜻 |
|---|---|
| **어댑터** | 화면과 서버 사이의 갈아끼우는 층. `.env` 의 `VITE_BETTING_EVENTS_ADAPTER` 가 `http`(진짜 서버)와 `mock`(프론트 안의 가짜 데이터) 중 하나를 고른다. **화면 코드는 어느 쪽인지 모른다** |
| **쪽(page)** | 목록을 8건씩 끊은 단위. **1부터** 센다 — 서버가 0 과 음수를 400 으로 막는다 |
| **`totalPages`** | 전체 쪽 수. 서버가 응답에 실어 준다. 프론트가 계산하지 않는다 |
| **`AbortSignal`** | 요청을 도중에 끊는 표준 장치. 화면을 떠나거나 다음 요청이 시작되면 앞 요청을 취소한다 |

## 1. 무엇이 문제였나

`/events` 가 **첫 20건만 보여주고 나머지를 볼 방법이 없었다.** 21번째 이벤트는 DB에 있는데 화면에서 도달할 수 없었다.

막힌 곳은 화면이 아니라 **어댑터의 함수 이름**이었다.

```ts
getFirstPage(signal?: AbortSignal): Promise<BettingEventPage>
```

이름 그대로 첫 쪽만 가져온다. 쪽 번호를 넘길 자리가 아예 없었다.

게다가 화면이 목록 위에 `최신 이벤트 20개` 라고 적고 있었는데, 이 20은 **서버가 가진 전체 건수가 아니라 방금 받아 온 배열의 길이**였다. 서버에 42건이 있어도 화면은 20개라고 말했다. 사용자는 그게 전부라고 믿는다.

## 2. 구조 — 무엇이 어떻게 바뀌었나

### 호출 경로

```
[전]
PublicEventList
  └─ adapter.getFirstPage(signal)              ← 쪽 번호를 넘길 자리가 없다
       ├─ (http) getPublicBettingEvents(signal)     page=1&size=20 하드코딩
       └─ (mock) mock.getAll({page:1, size:20})     1 로 굳어 있다

[후]
PublicEventList  ── page 상태(useState) ──┐
  └─ adapter.getPage({page, size}, signal)│
       ├─ (http) getPublicBettingEvents(query, signal)   page·size·status? 를 쿼리스트링으로
       └─ (mock) mock.getAll(query, signal)              같은 쿼리를 그대로 받는다
```

핵심은 **쪽 번호가 화면에서 서버까지 한 줄로 흐르게 된 것**이고, 그 통로에 `status` 자리도 같이 뚫어 뒀다. 다음 티켓(`-572` 상태 필터)이 API 파일을 다시 열지 않아도 된다.

### 바뀐 파일

| 파일 | 무엇을 |
|---|---|
| `api/publicBettingEventsApi.ts` | 쿼리를 인자로 받게. `PUBLIC_PAGE_SIZE` 를 내보냄 |
| `adapters/publicBettingEventsAdapter.ts` | `getFirstPage` → `getPage(query, signal)` (http·mock 양쪽) |
| `components/PublicEventList.tsx` | `page` 상태, 쪽 이동 UI, 건수 문구 제거 |
| `features/raffle-events/components/RaffleListPage.tsx` | **주석 한 덩어리만.** 내 변경으로 사실과 달라져서 |

목업 데이터는 **건드리지 않았다.** 계획 단계에서 "7건뿐이라 쪽 이동을 못 본다" 고 적었는데 오독이었다 — §5 에 적는다.

## 3. 코드 — 파일별로

### 3-1. `api/publicBettingEventsApi.ts`

`FIRST_PAGE` · `PAGE_SIZE` 상수를 지우고 `PUBLIC_PAGE_SIZE` 하나를 **내보낸다.**

```ts
export const PUBLIC_PAGE_SIZE = 8

export async function getPublicBettingEvents(
  query: BettingEventListQuery,
  signal?: AbortSignal,
): Promise<BettingEventPage> {
  const search = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  if (query.status !== undefined) search.set('status', query.status)
  ...
}
```

**내보내는 이유**: 화면이 요청할 때 같은 값을 써야 쪽 번호가 맞는다. 양쪽에 같은 수를 따로 적으면 한쪽만 고쳤을 때 오류 없이 조용히 어긋난다.

**값은 8이다.** 관리자 목록·내 참가 내역은 20인데 여기만 다르다. 카드 한 장이 세로로 길어(선택지 두 칸 · 경기장 · 마감) 20장이면 한 쪽을 훑는 데 스크롤이 한참 걸린다. 쪽 이동이 생긴 이상 한 쪽은 훑을 수 있는 길이여야 한다 (사용자 결정, 2026-09-14).

**`status` 를 `undefined` 로만 거르는 이유**: 빈 문자열을 실어 보내면 BE 의 `@IsIn` 이 400을 낸다. 사용자가 필터를 "전체" 로 되돌린 것뿐이라 오류가 날 일이 아니다. (필터 UI 자체는 `-572` 가 만든다. 여기서는 통로만 뚫었다.)

쿼리 타입은 새로 만들지 않고 `model/types.ts` 의 `BettingEventListQuery`(`{page, size, status?}`)를 그대로 썼다 — 관리자 목록이 이미 쓰던 타입이다.

### 3-2. `adapters/publicBettingEventsAdapter.ts`

```ts
getPage(query: BettingEventListQuery, signal?: AbortSignal): Promise<BettingEventPage>
```

이름을 바꾼 이유는 `getFirstPage(query)` 가 **거짓말이 되기 때문**이다. 호출부가 `PublicEventList` 하나뿐이라 파급이 없었다 — 배럴(`index.ts`)이 내보내는 것은 어댑터 **싱글턴**이지 메서드 이름이 아니다.

목업 쪽도 쿼리를 그대로 넘긴다. 여기서 `page` 를 1로 굳혔다면 목업에서만 쪽 이동이 죽어, BE 연동 전까지 이 기능을 검증할 수 없었을 것이다.

### 3-3. `components/PublicEventList.tsx`

**(a) 쪽 상태**

```ts
const [page, setPage] = useState(1)
```

주소창에 싣지 않았다. 새로고침하면 1쪽으로 돌아간다. `MyBetsPage`·`AdminEventList` 도 같은 방식이라, 여기만 URL 을 쓰면 세 목록이 서로 다르게 굴러간다. 셋을 함께 옮기는 것은 별도 작업이다.

**(b) 쪽 이동 함수 — 갱신 함수 형태를 일부러 쓰지 않았다**

```ts
function goToPage(next: number): void {
  setPage(next)
  setError(null)
  window.scrollTo({ top: 0 })
}
```

`MyBetsPage` 는 `setPage((current) => current + 1)` 를 쓴다. 여기서는 **렌더 시점의 `page` 로 계산한 값을 그대로 넣는다.** 차이가 실제로 드러난다:

| | 끝에서 두 번째 쪽에서 `다음` 을 빠르게 두 번 | 결과 |
|---|---|---|
| 갱신 함수 형태 | 두 클릭이 각각 +1 | **마지막 쪽 너머** — 없는 쪽, 빈 목록 |
| 이 형태 | 두 클릭이 같은 값으로 합쳐짐 | **한 칸만** — 끝을 안 넘음 |

버튼의 `disabled` 는 **직전 렌더의 값**이라 연타를 막지 못한다. 급한 사용자가 한 칸만 가는 쪽이, 없는 쪽으로 가서 빈 화면을 보는 것보다 낫다고 판단했다. (실측으로 확인했다 — §4)

`setError(null)` 이 여기 있는 이유: 앞 쪽에서 난 오류를 지우지 않으면 다음 쪽이 정상으로 떠도 오류 상자가 남는다. 처음에는 조회 `useEffect` 안에 뒀는데 **oxlint 의 `react(set-state-in-effect)` 가 잡았다** — 렌더가 한 번 더 도는 데다, 지워야 할 계기는 "사용자가 쪽을 옮겼다" 는 이 사건이 맞다.

`window.scrollTo` 는 카드가 세로로 길어 `다음` 버튼이 화면 아래쪽에 있기 때문이다. 누른 자리가 그대로 새 목록의 한가운데가 되어, 올리지 않으면 쪽이 바뀐 것을 알아채기 어렵다. `behavior` 를 지정하지 않아 브라우저 기본값을 따르므로 사용자의 모션 설정을 거스르지 않는다.

**(c) 쪽 이동 UI**

```tsx
{result.totalPages > 1 && (
  <nav aria-label="이벤트 목록 쪽 이동" className="mt-6 flex items-center justify-center gap-3">
    <button disabled={page <= 1} onClick={() => goToPage(page - 1)}>이전</button>
    <p>{page} / {result.totalPages} 쪽</p>
    <button disabled={page >= result.totalPages} onClick={() => goToPage(page + 1)}>다음</button>
  </nav>
)}
```

- **한 쪽뿐이면 내지 않는다.** 늘 비활성인 버튼 두 개는 알려 주는 것이 없다. (형제 화면 둘은 항상 그린다 — 여기서만 다르다)
- `<nav aria-label>` 로 감쌌다. 스크린 리더가 목록 끝의 버튼 두 개를 무엇인지 알 수 있어야 한다
- 버튼 스타일 `PAGE_BUTTON` 은 `MyBetsPage`·`AdminEventList` 와 같은 모양을 따랐다

**(d) 건수 문구 제거**

```tsx
{/* `최신 이벤트 N개` 문구가 여기 있었다. ... */}
```

지운 이유는 두 가지다. ① 그 N이 전체 건수가 아니라 현재 쪽 길이라 틀린 말이었다. ② **그 자리에 `-574` 의 검색바가 들어온다** — 고쳐 놨다가 곧 지우게 된다.

### 3-4. `raffle-events/components/RaffleListPage.tsx` — 주석만

응모 목록 위에 이런 주석이 있었다.

> 쪽 이동 UI 도 두지 않는다 — 예측 이벤트 목록(PublicEventList)과 같은 수준이다. 그쪽은 포트가 `getFirstPage()` 라 값이 안 보이는데…

**내 변경 때문에 두 군데가 사실과 달라졌다.** `getFirstPage()` 는 없어졌고, "같은 수준" 도 아니게 됐다. 코드는 고치지 않고(범위 밖) 주석을 사실대로 바꿨다 — 응모 목록도 21번째부터 도달할 수 없다는 점을 명시해 뒀다.

## 4. 검증 결과

### 정적 검사

```bash
pnpm --filter fe typecheck   # tsc -b        통과 (출력 없음)
pnpm --filter fe lint        # oxlint        통과 (경고 0)
pnpm fe:build                # tsc -b && vite build   성공, 1.03s
```

`lint` 는 처음에 `react(set-state-in-effect)` 경고를 냈고, §3-3 대로 고쳐서 없앴다. 빌드의 `chunks are larger than 500 kB` 경고는 **이 티켓 전부터 있던 것**이다.

### 브라우저 실측 (`mock` 어댑터, 42건)

| 확인 | 결과 |
|---|---|
| 쪽 수 | `1 / 6 쪽` — 42건 ÷ 8 = 6쪽 ✅ |
| 1쪽 | 카드 8장, `이전` 비활성 ✅ |
| 중간 쪽 | 카드 8장, 양쪽 활성, 첫 카드가 바뀜 ✅ |
| 6쪽 | 카드 **2장** (42 − 40), `다음` 비활성 ✅ |
| 스크롤 | 쪽 이동 후 `window.scrollY === 0` ✅ |
| 연타 | 끝 쪽에서 `이전` 두 번 빠르게 → 한 칸만 이동. 끝을 넘지 않음 (§3-3 의도대로) ✅ |
| 건수 문구 | 페이지 텍스트에서 사라짐 ✅ |
| 375px | `nav` 너비 343px, `document.scrollWidth === 375` — 가로 넘침 없음 ✅ |

### 못 돌린 검증

- **`AbortSignal` 로 요청이 실제로 끊기는지 네트워크에서 확인하지 못했다.** `.env` 가 `mock` 이라 HTTP 요청 자체가 나가지 않는다. 목업 어댑터는 `signal.aborted` 를 보고 `AbortError` 를 던지므로 취소 경로가 동작하긴 하지만, **DevTools 에서 `canceled` 를 눈으로 본 것은 아니다.** BE 를 붙이는 날 다시 봐야 한다
- **스크린샷을 남기지 못했다.** 브라우저 패널 뷰포트가 188px 로 잡혀 있어 렌더가 타임아웃했다. 위 수치는 전부 `getBoundingClientRect` · DOM 조회로 잰 값이다

## 5. 계획과 달라진 것

**계획서 §7-1 의 전제가 틀렸다.** "목업이 7건뿐이라 쪽 이동을 볼 수 없으니 25건으로 늘리자(B안)" 고 적고 사용자 승인까지 받았는데, `MOCK_EVENTS` 배열 끝의 `...pastEvents()` 를 세지 않은 것이었다.

| 출처 | 건수 |
|---|---|
| `MOCK_EVENTS` 에 직접 적힌 것 | 7 |
| `MOCK_BRANCH_EVENTS` | 11 |
| `MOCK_FILLER_EVENTS` (`Array.from({length: 24})`) | 24 |
| **합계** | **42** |

**목업 파일은 손대지 않았다.** 42건이면 8건씩 6쪽이라 검증에 충분하다.

## 6. 완료 기준 대조

| 완료 기준 | |
|---|---|
| 2쪽 이상일 때 이동 가능 | ✅ |
| 첫 쪽에서 `이전`, 마지막 쪽에서 `다음` 비활성 | ✅ |
| 쪽 이동 시 이전 요청을 `AbortSignal` 로 취소 | ⚠️ 코드는 `controller.signal` 을 넘기고 cleanup 에서 `abort()` 한다. **네트워크로 확인은 못 했다**(§4) |
| 건수 표시가 `totalElements` 기준 | ❌ **충족이 아니라 소멸.** 표시 자체를 지웠다 |

마지막 항목을 풀어 쓴다. 이 기준의 목적은 **틀린 건수를 보여주지 않는 것**이었다. 표시를 지우면 틀릴 것도 없고, 전체 규모는 `2 / 6 쪽` 이 대신 말한다. 그 자리에 `-574` 검색바가 들어올 예정이라 문구를 고쳐 두면 곧 다시 지우게 된다 — 사용자와 합의한 결정이다(2026-09-14).

## 7. 남은 위험

1. 🔴 **세션이 만료된 사용자는 `/events` 가 통째로 오류 화면이 된다.**
   `develop` 의 `c2b72fc`(S15P21A503-554)에서 공개 목록 API 가 `@Public()` → `@OptionalAuth()` 로 바뀌었다. **만료·위조 토큰을 실어 보내면 401** 이다. 토큰을 안 보내면 여전히 200이라 "비로그인 조회 가능" 규칙 자체는 지켜지지만, FE 에 전역 401 처리가 없어 만료된 쿠키를 들고 있으면 목록이 안 뜬다. **이 티켓 범위가 아니지만 실사용에서 바로 만나는 경로다.**
2. **응답의 `myBetPlaced` 를 화면이 쓰지 않는다.** 같은 커밋에서 추가된 칸이다(로그인 시 `true`/`false`, 비로그인 `null`). FE 파서가 모르는 필드를 조용히 버려 **깨지지는 않고**, 카드의 `베팅 완료` 표시가 없을 뿐이다.
3. **응모 목록(`/raffles`)도 같은 문제를 그대로 안고 있다.** 21번째부터 도달할 수 없다. 주석에만 적어 뒀다(§3-4).
4. **기본 정렬이 여전히 최신 등록순이다.** 마감 임박순은 BE `sort` 파라미터가 있어야 하고 `-574` 로 넘겼다. 프론트에서 하면 현재 쪽 8건 안에서만 줄이 서서, 뒷쪽의 급한 경기가 앞쪽 뒤에 묻힌다.
5. **`hotEventId` 가 쪽마다 하나씩 생긴다.** "받아 온 목록 중 마감이 가장 가까운 것" 이라 쪽마다 하나씩 붙는다. 한 쪽이 8건이 되면서 **목록 전체에 HOT 이 6개** 생겼다 — 한 쪽에 한 개씩이다. 코드에 임시 기준이라고 이미 적혀 있고, 진짜 기준(참여 금액·인원)은 BE 응답이 생긴 뒤다.
