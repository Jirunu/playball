# S15P21A503-574 — 베팅 이벤트 목록 검색 조건 바 (계획서)

| | |
|---|---|
| 티켓 | [S15P21A503-574](https://ssafy.atlassian.net/browse/S15P21A503-574) `[FE] 베팅 이벤트 목록 검색 조건 바` |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |
| 브랜치 | `feature/S15P21A503-574-event-list-search-bar` (`develop` `10c547a` 기준) |
| 담당 | 임지영 · Medium · SP 5 |
| 선행 | [-571](https://ssafy.atlassian.net/browse/S15P21A503-571) 페이지네이션 · [-583](https://ssafy.atlassian.net/browse/S15P21A503-583) BE 키워드·경기일 필터 · [-584](https://ssafy.atlassian.net/browse/S15P21A503-584) BE 기본 정렬 — **셋 다 머지 완료** |
| 완료 기준 | 키워드 디바운스 조회 · 날짜는 `startsAt` 기준이고 역순 범위를 막는다 · 정렬 기본값 · 조건 변경 시 1쪽 복귀 · 0건 빈 상태 문구 |

---

## 1. 왜 하는가

`-572` 가 상태 필터를 붙여 *"지금 걸 수 있는 것"* 은 찾을 수 있게 됐다. 남은 것은 **"어떤 경기인가"** 다.

목업 기준 목록은 40건대이고 한 쪽이 8건이다. *"한화 경기 어디 있지"* 를 하려면 지금은 **쪽을 넘기며 눈으로 찾는 수밖에 없다.** 제목이 `한화 이글스 vs 롯데 자이언츠` 형태라 **제목 검색 하나가 팀 검색이 된다.**

BE 가 [-583](https://ssafy.atlassian.net/browse/S15P21A503-583)·[-584](https://ssafy.atlassian.net/browse/S15P21A503-584) 로 `q`·`from`·`to`·`sort` 를 열어 두고 머지까지 끝냈다. **티켓이 기다리던 선행이 전부 풀렸고, 지금은 화면에 그 파라미터를 부를 수단이 없는 상태**다.

## 2. 현재 상태

### 2-1. 프론트 — 통로는 있고 조건이 없다

`-571`·`-572` 가 쿼리 통로를 뚫어 뒀다. `BettingEventListQuery` 가 `{ page, size, status? }` 뿐이다.

```
PublicEventList   상태 셀렉트 하나 + 조건 칩 한 줄 (자리는 이미 -572 가 잡아 뒀다)
  └─ publicBettingEventsAdapter.getPage(query, signal)     ← 쿼리를 그대로 통과시킨다
       ├─ http  → getPublicBettingEvents  : page·size·status 만 URL 에 싣는다
       └─ mock  → MockBettingEventsAdapter.getAll : status 만 거른다
```

`PublicEventList.tsx:238-245` 에 이 티켓을 예고하는 주석이 이미 있다 — *"키워드 입력·날짜 드롭다운·검색 버튼이 이 상자 안에 합류한다"*. **자리를 새로 설계하지 않는다.**

### 2-2. 백엔드 — 이미 열려 있다 (`list-betting-events.query.dto.ts`)

| 파라미터 | 규칙 | 안 지키면 |
|---|---|---|
| `q` | 제목 부분 일치, 대소문자 무시, **최대 200자** | 201자 → 400 |
| `from` · `to` | **`YYYY-MM-DD` KST 달력 날짜.** 양끝 포함 | 모양 틀림 · 없는 날짜 · `from > to` → 400 |
| `sort` | `closesAt` \| `createdAt` | 그 밖 → 400 |

넷은 `status` 와 **전부 AND** 다. 전역 `ValidationPipe` 가 `forbidNonWhitelisted` 라 **DTO 에 없는 파라미터는 무시가 아니라 400** 이다 — 이름을 틀리면 목록이 통째로 오류 화면이 된다.

### 2-3. 🔴 티켓 본문 두 줄이 BE 최종 계약과 어긋난다

티켓은 `-583`·`-584` 가 끝나기 **전에** 쓰였다. 두 군데가 지금 사실과 다르다.

| 티켓이 적은 것 | 실제 |
|---|---|
| *"`+09:00` 을 문자열로 붙인다"* | **붙일 것이 없다.** BE 가 `from`·`to` 를 `YYYY-MM-DD` 달력 날짜로 받아 KST 자정 경계를 서버가 계산한다. `<input type="date">` 값을 **그대로** 보내면 끝이다 |
| *"정렬 기본값은 지금과 같은 최신순"* | `-584` 가 **공개 목록 기본값을 `closesAt`(마감 임박순)으로 이미 바꿨다.** 지금 `/events` 는 최신순이 아니다 |

앞엣것은 오히려 쉬워진 것이라 그대로 간다 (`Date.toISOString()` 금지 원칙은 지켜진다 — `Date` 를 거치지 않는다). **뒤엣것은 사용자 결정이 필요하다 → 6절 Q1.**

## 3. 무엇을 할 것인가

파일 넷을 바꾼다. **어댑터(`publicBettingEventsAdapter.ts`)는 건드릴 것이 없다** — 쿼리 객체를 통째로 통과시키므로 타입만 늘면 된다. 티켓의 "대상" 목록에 있지만 변경 없음으로 보고한다.

### 3-1. `model/types.ts` — 쿼리 타입을 넓힌다

```ts
export const EVENT_SORTS = ['closesAt', 'createdAt'] as const
export type EventSort = (typeof EVENT_SORTS)[number]

export type BettingEventListQuery = {
  page: number
  size: number
  status?: BettingEventStatus
  q?: string
  from?: string   // 'YYYY-MM-DD' (KST 달력)
  to?: string     // 'YYYY-MM-DD' (KST 달력)
  sort?: EventSort
}
```

`EVENT_SORTS` 를 `@app/shared` 가 아니라 여기 적는 이유: **공유 패키지에 없다.** 상태값과 달리 BE DTO 안에만 있다. 값이 갈라지면 400 이 나므로 주석으로 원본 위치를 적어 둔다.

### 3-2. `api/publicBettingEventsApi.ts` — 있을 때만 싣는다

```ts
if (query.status !== undefined) search.set('status', query.status)
if (query.q !== undefined) search.set('q', query.q)
if (query.from !== undefined) search.set('from', query.from)
if (query.to !== undefined) search.set('to', query.to)
if (query.sort !== undefined) search.set('sort', query.sort)
```

`status` 가 이미 쓰는 방식 그대로다. **빈 문자열을 보내지 않는 것이 핵심** — `q=` 는 `@IsString` 을 통과해 "빈 문자열로 검색" 이 되고, `from=` 은 `@Matches` 에 걸려 400 이다. 화면이 조건을 지운 것뿐인데 오류가 날 일이 아니다.

### 3-3. `adapters/mockBettingEventsAdapter.ts` — 목업도 같은 조건을 건다

**티켓의 대상 목록에 없지만 필요하다.** `.env` 가 `VITE_BETTING_EVENTS_ADAPTER=mock` 이라 목업이 조건을 무시하면 **이 티켓을 눈으로 검증할 수단이 없다.** BE 연동 전까지 화면이 늘 같은 목록을 보여준다.

`getAll` 에 세 가지를 더한다 — 각각 BE 규칙을 그대로 흉내 낸다.

- `q` → 제목 부분 일치, **대소문자 무시** (`toLowerCase` 비교)
- `from`·`to` → `startsAt` 을 KST 달력 날짜로 환산해 `from ≤ 날짜 ≤ to`. 씨앗의 `startsAt` 은 `+09:00` 과 UTC(`closingSoon`)가 섞여 있어 **문자열을 자르면 안 된다** — 이미 있는 `kstDate()` 헬퍼를 쓴다
- `sort` → `createdAt` 이면 등록 내림차순, `closesAt` 이면 **참여 가능한 것 먼저(마감 오름차순) → 나머지(마감 내림차순)**

정렬을 "마감 오름차순" 한 줄로 두지 않는다. 그러면 **가장 오래전에 끝난 경기가 1번째로 온다** (`-584` 결과 문서 §2-1). 목업이 실제와 다른 순서를 보여주면 연동 시점에 화면이 바뀐 것처럼 보인다.

### 3-4. `components/PublicEventList.tsx` — 조건 바와 상태

바뀌는 것이 여기 다 모인다.

**상태 (state)**

| | 무엇 |
|---|---|
| `keyword` | 입력창의 현재 글자 (제어 컴포넌트) |
| `appliedKeyword` | 디바운스를 통과해 **서버에 실제로 실린** 값 |
| `from` · `to` | `<input type="date">` 원본 문자열 |
| `sort` | `EventSort` |

`keyword` 와 `appliedKeyword` 를 가르는 이유: 조회 effect 의 의존성이 `keyword` 면 **한 글자마다 요청이 나간다.** effect 는 `appliedKeyword` 만 본다.

**디바운스** — `usePayoutQuote.ts:97` 이 이미 쓰는 형태를 그대로 쓴다. 새 훅 파일을 만들지 않는다 (소비자가 하나다).

```ts
useEffect(() => {
  const timer = setTimeout(() => setAppliedKeyword(keyword.trim()), KEYWORD_DEBOUNCE_MS)
  return () => clearTimeout(timer)
}, [keyword])
```

`400ms` 로 둔다. `usePayoutQuote` 와 같은 값이다.

**날짜 검증** — 순수함수 하나. 소비자가 하나뿐이라 파일로 빼지 않는다 (코드 규칙 7).

```
from 과 to 가 둘 다 있고 from > to  →  조회하지 않고 안내 문구를 띄운다
```

`YYYY-MM-DD` 는 **문자열 비교가 곧 날짜 비교**라 `Date` 를 만들지 않는다. 달력에 없는 날짜(`2026-02-31`)는 `<input type="date">` 가 애초에 만들 수 없으므로 보지 않는다 — 브라우저가 막는 것을 한 번 더 검사하지 않는다.

**1쪽 복귀** — `-572` 가 만든 `applyStatus` 와 같은 길을 쓴다. 조건 하나당 하나씩 핸들러를 늘리는 대신, **"조건이 바뀌었다" 를 한 곳에서 처리한다.**

```ts
function applyCondition(change: () => void): void {
  setResult(null); setError(null); change(); setPage(1)
}
```

`WalletHistory` 의 `changeFilter` 와 같은 모양이다. 새 발명이 아니다.
⚠️ **디바운스로 올라오는 `appliedKeyword` 는 이 길을 못 탄다** (사용자 클릭이 아니라 타이머가 계기다). 그래서 `appliedKeyword` 가 바뀌면 쪽을 1로 되돌리는 effect 를 따로 둔다.

**조건 칩** — `-572` 가 만든 줄에 종류만 는다. 상태 · 키워드 · 날짜 범위 각각 × 버튼을 갖는다.
**정렬은 칩을 만들지 않는다** — 칩은 *"무엇이 걸러졌는가"* 를 말하는 자리고, 정렬은 거르지 않는다.

**빈 상태 문구** — 지금은 `status === ''` 하나로 갈라진다. 조건이 넷이 되므로 **"조건이 하나라도 걸렸는가"** 로 바꾼다.

| 조건 | 문구 |
|---|---|
| 없음 | 현재 공개된 이벤트가 없습니다. / 새로운 이벤트가 열리면 이곳에 표시됩니다. |
| 있음 | 조건에 맞는 이벤트가 없습니다. / 검색어나 기간을 바꿔 보세요. |

## 4. 검증

`.env` 는 `VITE_BETTING_EVENTS_ADAPTER=mock` 이다. **BE 를 띄우지 않고 목업으로 확인한다.**

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | `pnpm --filter fe typecheck` | 통과 (MR 직전 한 번) |
| 2 | `pnpm --filter fe lint` | oxlint 통과 |
| 3 | `pnpm fe:build` | 통과 |
| 4 | `한화` 입력 | 멈춘 뒤 한 번만 조회되고, 제목에 `한화` 가 든 카드만 남는다. 건수 문구가 함께 준다 |
| 5 | 입력을 지운다 | 전체 목록으로 돌아온다 (`q` 가 URL 에서 빠진다) |
| 6 | 시작일만 고른다 | 그 날짜 이후 경기만. 카드에 찍힌 날짜와 조건이 일치한다 |
| 7 | 시작 > 끝 | 조회가 나가지 않고 안내 문구. 카드는 이전 결과가 아니라 비워진다 |
| 8 | 3쪽에서 조건 변경 | 1쪽으로 돌아간다 (키워드·날짜·정렬·상태 넷 다) |
| 9 | 정렬 전환 | 카드 순서가 바뀐다. 마감 임박순에서 **끝난 경기가 위로 오지 않는다** |
| 10 | 없는 키워드 (`zzz`) | 조건 있음 문구가 뜬다. "현재 공개된 이벤트가 없습니다" 가 아니다 |
| 11 | 375px 폭 | 조건 바가 줄바꿈되고 가로 스크롤이 생기지 않는다 |
| 12 | 네트워크 탭 | 빈 조건이 URL 에 `q=`·`from=` 으로 실리지 않는다 |

**BE 실연동(`http`)은 이 티켓에서 확인하지 못한다.** 다른 어댑터 키가 전부 `mock` 이라 한 feature 만 `http` 로 돌리면 로그인·잔액이 함께 깨진다. 결과 문서에 남긴다.

## 5. 하지 않을 것

- **조건을 주소창(URL 쿼리)에 싣지 않는다.** `page` 도 안 싣고 있고(`PublicEventList.tsx:66-71`), `MyBetsPage`·`AdminEventList` 도 같다. 여기만 URL 을 쓰면 세 목록이 다르게 굴러간다. 셋을 함께 옮기는 것은 별건이다
- **관리자 목록(`AdminEventList`)에 같은 바를 붙이지 않는다.** BE 는 그쪽에도 필터를 열어 뒀지만 이 티켓의 범위가 아니다
- **`q` 를 팀명·설명까지 넓히지 않는다.** BE 가 제목만 본다. 자동 생성 이벤트는 제목에 팀명이 들어 있어 지금으로 충분하다
- **`category` 필터를 만들지 않는다.** 값이 `KBO` 하나다 (티켓 명시)
- **검색 결과 하이라이트·자동완성·최근 검색어를 만들지 않는다**
- **`AsyncView`·`useDebounce` 같은 공용 추상을 만들지 않는다.** 소비자가 하나다
- **`hotEventId` 기준을 손대지 않는다.** 조건이 걸리면 `HOT` 이 걸러진 목록 안에서만 뽑히는데, 지금도 "현재 쪽 안에서" 뽑고 있어 성격이 같다. 진짜 기준은 BE 응답이 생긴 뒤다

## 6. 결정된 질문 (2026-09-15 사용자 확인)

> **Q1 → A.** BE 기본값을 따른다. 기본 진입에서 `sort` 를 보내지 않고 마감 임박순을 받는다.
> **Q2 → 디바운스 400ms.** 티켓 완료 기준 그대로 간다.
>
> A 를 택했으므로 **티켓 완료 기준 *"정렬: 기본값은 지금과 같은 최신순이다"* 한 줄이 사실과
> 어긋난 채로 남는다.** Jira 본문 수정은 별도로 확인받는다.

### Q1. 🔴 정렬 기본값 — 티켓과 BE 가 다르다

티켓 완료 기준은 *"기본값은 지금과 같은 최신순"* 인데, **`-584` 가 공개 목록 기본값을 이미 마감 임박순으로 바꿨다.** 티켓이 그보다 먼저 쓰였다.

| | A. BE 기본값을 따른다 **(권장)** | B. 티켓 문구를 따른다 |
|---|---|---|
| FE 동작 | `sort` 를 **안 보낸다** → 마감 임박순 | 늘 `sort=createdAt` 을 보낸다 |
| 드롭다운 | `마감 임박순(기본)` / `최신순` | `최신순(기본)` / `마감 임박순` |
| 장점 | `-584` 가 의도한 UX 그대로. 걸 수 있는 경기가 위로 온다 | 티켓 문구와 글자 그대로 일치 |
| 단점 | 티켓 완료 기준 한 줄과 글자가 다르다 | **`-584` 를 화면에서 되돌린다.** BE 가 2쿼리를 들여 만든 정렬이 기본에서 안 쓰인다 |

A 를 권한다. `-584` 결과 문서가 *"공개 목록은 참여 가능한 것을 먼저"* 를 의도로 못 박았고, 그 티켓이 이 티켓보다 나중에 확정됐다. **A 로 가면 티켓 완료 기준 문구를 고쳐야 한다** (Jira 수정은 따로 확인받는다).

### Q2. 키워드를 올리는 계기 — 디바운스로 간다 (확인만)

티켓이 *"입력 디바운스 후"* 라고 못 박아 **디바운스로 간다.** 다만 저장소의 기존 검색 하나(`WalletHistory.tsx:403-433`)는 **검색 버튼 + Enter** 방식이라 두 화면이 다르게 굴러간다는 것을 적어 둔다.

가른 근거: `WalletHistory` 의 검색은 **금액 완전 일치·트랜잭션 해시**라 중간 글자가 의미 없어 타이핑 중 조회가 전부 헛방이다. 이쪽은 **제목 부분 일치**라 `한` → `한화` 가 각각 뜻이 있다. 조건이 달라 방식이 다른 것이 맞다고 본다.

다르게 보시면 버튼 방식으로 맞춘다.
