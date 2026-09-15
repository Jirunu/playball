# [S15P21A503-574] 베팅 이벤트 목록 검색 조건 바 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-574](https://ssafy.atlassian.net/browse/S15P21A503-574) `[FE] 베팅 이벤트 목록 검색 조건 바` |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |
| 브랜치 | `feature/S15P21A503-574-event-list-search-bar` (`develop` `10c547a` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-574-event-list-search-bar.md`](../../plan/frontend/S15P21A503-574-event-list-search-bar.md) |
| 담당 | 임지영 (FE) |

**한 줄 결과** — `/events` 목록 위에 **키워드 · 경기일 범위 · 상태 · 정렬** 네 조건을 한 상자로 묶은 조건 바가 붙었다. 완료 기준 5개를 모두 채웠고, **정렬 기본값 한 줄만 티켓 문구와 다르게 구현했다**(사용자 확인 후, §5-1).

---

## 0. 먼저 알아야 할 것

이 문서에 계속 나오는 말 넷이다.

| 말 | 뜻 |
|---|---|
| **`startsAt` / `closesAt`** | `startsAt` 은 **경기 시작 시각**, `closesAt` 은 **베팅 마감 시각**이다. 둘은 다른 날일 수 있다. 카드에 날짜로 찍히는 값은 `startsAt` 이다 |
| **어댑터** | 화면과 서버 사이의 한 겹. 화면은 `fetch` 를 모르고 어댑터만 부른다. `.env` 의 `VITE_BETTING_EVENTS_ADAPTER` 로 **목업(mock) / 실서버(http)** 가 갈린다 |
| **디바운스** | 입력이 **멈춘 뒤에** 한 번만 일을 하는 것. 한 글자마다 서버를 부르지 않기 위한 장치 |
| **칩(chip)** | 지금 걸려 있는 조건을 되비추는 작은 알약 모양 표시. × 를 누르면 그 조건만 풀린다 |

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 값이 지나가는 길

```
[사용자 입력]
   │
   ├─ 키워드 ─── 400ms 디바운스 ──┐
   ├─ 경기일 from·to ────────────┤
   ├─ 상태 ──────────────────────┤   ← 넷이 같은 쿼리 객체로 모인다
   └─ 정렬 ──────────────────────┤
                                 ▼
  PublicEventList        조회 effect  (조건이 바뀌면 page 를 1 로 되돌린다)
                                 │
                                 ▼
  publicBettingEventsAdapter.getPage(query, signal)
        ├─ http  → getPublicBettingEvents  : 값이 있는 조건만 URL 에 싣는다
        └─ mock  → MockBettingEventsAdapter.getAll : 같은 조건을 배열에 건다
```

**화면은 목업인지 실서버인지 모른다.** 조건 바가 하는 일은 쿼리 객체 하나를 만드는 것까지다.

### 1-2. 바뀐 파일

| 파일 | 무엇이 | 줄 |
|---|---|---|
| [`model/types.ts`](../../../fe/src/features/betting-events/model/types.ts) | `EventSort` 타입 + `BettingEventListQuery` 에 `q`·`from`·`to`·`sort` | +30 |
| [`api/publicBettingEventsApi.ts`](../../../fe/src/features/betting-events/api/publicBettingEventsApi.ts) | 네 조건을 URL 에 싣는다 | +14 −7 |
| [`adapters/mockBettingEventsAdapter.ts`](../../../fe/src/features/betting-events/adapters/mockBettingEventsAdapter.ts) | `matchesConditions`·`sortSeeds` 신설, `getAll` 이 그것을 쓴다 | +66 −6 |
| [`adapters/publicBettingEventsAdapter.ts`](../../../fe/src/features/betting-events/adapters/publicBettingEventsAdapter.ts) | **목업 경로에만** 공개 기본 정렬을 채운다 (§5-2) | +7 −1 |
| [`components/PublicEventList.tsx`](../../../fe/src/features/betting-events/components/PublicEventList.tsx) | 조건 바 UI · 디바운스 · 칩 · 빈 상태 문구 | +277 −45 |

**새 파일은 없다.** 훅(`hooks/`)도 유틸(`utils/`)도 만들지 않았다 — 소비자가 이 화면 하나다.

### 1-3. 화면이 어떻게 달라졌나

```
이전                                 이후
┌──────────────────────┐            ┌──────────────────────────────────────────┐
│ [상태 전체 ▾]        │            │ 검색어 “한화” ×   2026-09-28 ~ 09-30 ×  │ ← 칩
└──────────────────────┘            ├──────────────────────────────────────────┤
                                    │ [팀 이름이나 제목 검색] [시작일]~[종료일] │
                                    │ [상태 전체 ▾] [마감 임박순 ▾]            │
                                    └──────────────────────────────────────────┘
```

## 2. 조건 넷이 각각 어떻게 도는가

### 2-1. 키워드 — 입력 상태와 조회 상태를 가른다

**상태가 둘이다.** `keyword`(입력창의 현재 글자)와 `appliedKeyword`(서버에 실제로 실린 값). 조회 effect 는 **뒤엣것만 본다** — 앞엣것을 보면 한 글자마다 요청이 나간다.

```ts
useEffect(() => {
  const next = keyword.trim()
  if (next === appliedKeyword) return        // ← 이미 올라간 값이면 타이머조차 안 잡는다

  const timer = setTimeout(() => {
    setResult(null); setError(null); setAppliedKeyword(next); setPage(1)
  }, KEYWORD_DEBOUNCE_MS)                    // 400ms
  return () => clearTimeout(timer)
}, [appliedKeyword, keyword])
```

**`if (next === appliedKeyword) return` 이 두 가지를 동시에 막는다.**

1. **첫 렌더의 헛방** — 이 줄이 없으면 마운트 직후 빈 문자열을 "적용" 하면서 목록을 비우고 **같은 조회를 두 번** 보낸다
2. **공백만 친 경우** — `'  '` 는 `trim()` 하면 `''` 이라 이미 올라간 값과 같다. 요청이 안 나간다

`400ms` 는 `usePayoutQuote` 가 쓰는 값과 같게 맞췄다. 같은 성격의 기다림을 화면마다 다른 수로 두면 체감이 갈린다.

⚠️ **입력 길이를 `maxLength={200}` 으로 막는다.** BE 의 `@MaxLength(200)` 과 같은 수다. 넘겨 보내면 400 이 나 **목록이 통째로 오류 화면**이 된다 — 검색어가 길었을 뿐인데 화면이 죽을 이유가 없다.

### 2-2. 경기일 — `Date` 를 만들지 않는다

`<input type="date">` 가 주는 `YYYY-MM-DD` 를 **그대로 들고 있다가 그대로 보낸다.**

```ts
const [from, setFrom] = useState('')   // '2026-09-28'
```

**티켓은 `+09:00` 을 붙이라고 적었지만 붙일 것이 없다.** BE 가 이 문자열을 **KST 달력 날짜**로 읽고 자정 경계를 자기가 계산한다([S15P21A503-583](https://ssafy.atlassian.net/browse/S15P21A503-583) `kstMidnightUtc`). 프론트가 오프셋을 붙일 자리가 아니다.

티켓의 진짜 요구(**`Date.toISOString()` 금지**)는 그대로 지켜진다 — `Date` 객체를 아예 거치지 않으므로 브라우저 타임존이 값에 끼어들 여지가 없다.

**기준이 `closesAt` 이 아니라 `startsAt` 인 이유**: 카드에 날짜로 찍히는 값이 `startsAt` 이다. `closesAt` 으로 거르면 마감과 경기가 날짜 경계를 넘는 이벤트에서 *"9월 14일로 검색했는데 09.15 카드가 나온다"* 가 되고, 사용자는 이것을 버그로 읽는다.

**뒤집힌 범위**는 조회를 아예 보내지 않는다.

```ts
const dateRangeInvalid = from !== '' && to !== '' && from > to
```

`YYYY-MM-DD` 는 **사전순 비교가 곧 날짜 비교**라 `Date` 를 만들 필요가 없다. 달력에 없는 날짜(`2026-02-31`)는 보지 않는다 — `<input type="date">` 가 애초에 만들지 못한다. 브라우저가 막는 것을 한 번 더 검사하지 않는다.

보내지 않는 쪽을 택한 이유: 보내면 BE 가 400 을 내고, **고칠 수 있는 문제가 "이벤트 목록을 불러오지 못했습니다" 라는 고칠 수 없어 보이는 문구**로 바뀐다.

### 2-3. 정렬 — 기본값을 화면이 정하지 않는다

`sort` 상태의 기본값은 **빈 문자열이고, 그때 `sort` 를 URL 에 싣지 않는다.** 안 보내면 BE 가 공개 목록 기본값(마감 임박순)을 쓴다.

```tsx
<option value="">마감 임박순</option>
<option value="createdAt">최신순</option>
```

**`closesAt` 을 고를 수 있는 줄을 따로 만들지 않았다.** 지금 그 값은 서버 기본값과 결과가 같아서, 옵션을 둘로 나누면 화면에 같은 뜻의 줄이 둘 생긴다.

⚠️ **빈 값의 라벨(`마감 임박순`)이 서버 기본값을 단언한다.** BE 가 공개 목록 기본 정렬을 바꾸면 **이 라벨도 함께 고쳐야 한다.** 코드에 경고 주석을 남겼다.

### 2-4. 조건이 바뀌면 1쪽으로

조건마다 따로 적지 않고 한 함수를 지난다.

```ts
function applyCondition(change: () => void): void {
  setResult(null)   // 안 비우면 새 응답까지 이전 조건의 카드가 남아 조건이 안 먹은 듯 보인다
  setError(null)
  change()
  setPage(1)        // 4쪽에서 조건을 좁히면 그 조건은 1쪽까지뿐일 수 있다
}
```

1쪽으로 안 되돌리면 **오류 없이 빈 목록**이 뜬다 — 화면은 멀쩡한데 아무것도 없는, 가장 헷갈리는 실패다.

**키워드만 이 함수를 못 탄다.** 조건을 올리는 계기가 사용자의 클릭이 아니라 디바운스 타이머라 핸들러에 끼워 넣을 자리가 없다. 그래서 같은 네 줄을 타이머 안에 적었다(§2-1).

> 처음에는 `useEffect(() => setPage(1), [appliedKeyword])` 로 뺐는데 **oxlint 의 `react(set-state-in-effect)` 가 잡았다.** 렌더가 연쇄되는 실제 문제라 타이머 안으로 옮겼다 — 규칙을 끄지 않았다.

### 2-5. 빈 상태 문구 — 판단 기준이 바뀌었다

전에는 `status === ''` 하나로 갈랐다. 조건이 넷이 됐으므로 **칩이 있는가**로 바꿨다. 상태만 보면 검색어로 0건이 났을 때 *"현재 공개된 이벤트가 없습니다"* 가 떠서 **사실과 다른 말**을 한다 — 이벤트는 있고 그 조건에 맞는 것이 없을 뿐이다.

| 조건 | 문구 |
|---|---|
| 없음 | 현재 공개된 이벤트가 없습니다. / 새로운 이벤트가 열리면 이곳에 표시됩니다. |
| 있음 | 조건에 맞는 이벤트가 없습니다. / 검색어나 기간을 바꿔 보세요. |

**정렬은 칩을 만들지 않는다.** 칩은 *"무엇이 걸러졌는가"* 를 말하는 자리고 정렬은 거르지 않는다. 정렬까지 칩으로 내면 항상 칩이 하나 떠 있어 "조건이 걸렸다" 는 신호가 무뎌진다.

## 3. 목업도 같은 규칙을 흉내 낸다

`.env` 가 `mock` 이라 **목업이 조건을 무시하면 이 티켓을 눈으로 검증할 수단이 없다.** 계획서의 "대상" 목록에 없던 파일이지만 필요해서 바꿨다.

```ts
function matchesConditions(event: MockEventSeed, query: BettingEventListQuery): boolean {
  if (query.status !== undefined && event.status !== query.status) return false
  if (query.q !== undefined && !event.title.toLowerCase().includes(query.q.toLowerCase())) return false

  const gameDate = kstDate(event.startsAt)      // ← 문자열을 자르지 않는다
  if (query.from !== undefined && gameDate < query.from) return false
  if (query.to !== undefined && gameDate > query.to) return false
  return true
}
```

**`startsAt` 을 문자열로 자르면 안 된다.** 목업 씨앗은 `+09:00` 로 적힌 것과 UTC(`closingSoon`)로 적힌 것이 섞여 있어서, 자르면 UTC 쪽만 하루 어긋난다. 이미 있던 `kstDate()` 를 썼다.

**정렬은 한 줄로 두지 않았다.**

```ts
if (sort === 'createdAt') return [...seeds].sort((a, b) => at(b.createdAt) - at(a.createdAt))

const bettable = (seed) => seed.status === 'OPEN' && at(seed.displayClosesAt) > now
return [
  ...seeds.filter(bettable).sort((a, b) => at(a.closesAt) - at(b.closesAt)),        // 마감 임박순
  ...seeds.filter((s) => !bettable(s)).sort((a, b) => at(b.closesAt) - at(a.closesAt)),
]
```

🔴 **`closesAt` 오름차순 한 줄이면 가장 오래전에 끝난 경기가 맨 위로 온다.** BE 도 두 그룹으로 나눠 푼다([S15P21A503-584](https://ssafy.atlassian.net/browse/S15P21A503-584) §2-1). 목업이 실제와 다른 순서를 보여주면 연동하는 날 화면이 바뀐 것처럼 보인다.

마감 동률에서 **참여자 많은 순**으로 가르는 것까지는 흉내 내지 않았다 — 실서버가 조회 뒤 재배열하는 몫이고, 목업 씨앗에는 마감이 정확히 같은 경기가 없다.

## 4. 검증 결과

### 4-1. 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | ✅ 통과 |
| `pnpm --filter fe lint` | ✅ 통과 (§2-4 의 경고를 코드로 해소한 뒤) |
| `pnpm fe:build` | ✅ 440ms. 청크 크기 경고는 **이 변경 이전부터 있던 것** |
| `prettier --check` | 2개 파일 `--write` 로 정리 |

### 4-2. 목업으로 확인한 것 (`VITE_BETTING_EVENTS_ADAPTER=mock`)

| 확인 | 결과 |
|---|---|
| 기본 진입 | 42건 · 1/6쪽. **베팅 중이 마감 임박순으로 먼저**(09.15→09.28→09.30→10.02), 끝난 경기가 뒤에 마감 내림차순 |
| `한화` 입력 | 42 → **10건**. 타이핑이 멈춘 뒤 한 번만 조회. 칩 `검색어 "한화"` 생성 |
| `ssg` (소문자) | **8건** — `SSG` 와 매칭. 대소문자를 안 가린다 |
| 입력을 지움 | **42건으로 복귀**, 칩 사라짐 |
| 시작일 `2026-09-28` 단독 | **3건** (09.28 · 09.30 · 10.02). 칩 `2026-09-28부터` |
| `2026-09-28 ~ 2026-09-30` | **2건**. 양끝 포함, 10.02 제외 |
| 시작 > 끝 | 조회가 안 나가고 *"시작일이 종료일보다 뒤입니다"*. 목록·건수 문구가 비워짐 |
| 3쪽에서 정렬 변경 | **1/6쪽으로 복귀** + 순서가 최신순으로 바뀜 |
| `zzz` (0건) | *"조건에 맞는 이벤트가 없습니다"* — "공개된 이벤트가 없습니다" 가 아니다 |
| 375px | 조건 바가 3줄로 줄바꿈. 가로 스크롤 없음 |
| 콘솔 | 새 오류 없음 |

### 4-3. 🔴 URL 조립은 `http` 로 바꿔 확인했다

목업으로는 **쿼리 문자열이 실제로 어떻게 생기는지 볼 수 없다.** `.env` 를 잠깐 `http` 로 바꿔(백업 후 복원) 나가는 요청을 직접 봤다. BE 는 안 띄웠고 — 연결이 거부돼도 **요청 URL 은 기록된다.**

```
기본 진입      GET /api/v1/betting-events?page=1&size=8
                 └ q·from·to·status·sort 가 전부 없다. 서버가 자기 기본 정렬을 쓴다

조건 셋        GET /api/v1/betting-events?page=1&size=8&status=OPEN
                   &q=%ED%95%9C%ED%99%94+%26+LG&from=2026-09-28
                 └ 한글과 `&` 가 URLSearchParams 로 안전하게 인코딩된다
                 └ 비어 있는 `to`·`sort` 는 키 자체가 없다
```

**`한화 & LG` 로 친 것은 일부러다.** `&` 를 직접 이어 붙였다면 여기서 쿼리가 쪼개졌을 것이다.

그리고 **7글자를 쳤는데 `q` 가 실린 요청은 하나뿐**이었다 — 디바운스가 실제로 도는 증거다.

`.env` 는 원본을 복사해 두었다가 되돌렸고, `git status` 에 안 잡히는 것까지 확인했다.

## 5. 계획서와 달라진 것 · 남은 위험

### 5-1. 정렬 기본값 — 티켓 완료 기준과 다르게 구현했다 (확인받음)

티켓 완료 기준은 *"정렬: 기본값은 지금과 같은 최신순이다"* 인데 **마감 임박순으로 구현했다.**

티켓이 [-584](https://ssafy.atlassian.net/browse/S15P21A503-584) 보다 **먼저 쓰였고**, 그 사이 BE 가 공개 목록 기본 정렬을 `closesAt` 으로 바꿔 머지했다. 티켓 문구대로 `sort=createdAt` 을 늘 실으면 **BE 가 2쿼리를 들여 만든 정렬이 기본 진입에서 안 쓰인다.**

2026-09-15 사용자 확인으로 **BE 기본값을 따르기로 했다.**

> 🔴 **남은 일: Jira 완료 기준 한 줄을 고쳐야 한다.** 지금 티켓 본문과 구현이 어긋난 채로 남아 있다.

### 5-2. `publicBettingEventsAdapter.ts` — "변경 없음" 으로 계획했다가 바꿨다

계획서는 이 파일을 *"쿼리를 통째로 통과시키므로 건드릴 것이 없다"* 고 적었다. **목업 경로 한 줄이 필요했다.**

```ts
return this.adapter.getAll({ sort: 'closesAt', ...query }, signal)
```

정렬 기본값을 정하는 것은 실서버에서는 BE 다. 화면이 기본 진입에서 `sort` 를 안 보내므로, **목업에서도 같은 순서가 나오려면 공개 경로의 기본값을 여기서 세워야 한다.** `http` 경로에는 채우지 않는다 — 채우면 서버가 자기 기본값을 못 쓴다.

같은 `getAll` 을 관리자 목록도 쓰기 때문에 목업 어댑터 자체는 `sort` 가 없으면 씨앗 순서를 유지한다. **관리자 목록 순서는 이 티켓이 건드리지 않았다.**

### 5-3. 실행하지 못한 검증 — 실제 BE 와의 연동

**BE 를 띄워 끝까지 돌려 보지 않았다.** 다른 어댑터 키(`AUTH`·`BETS`·`CHARGE` …)가 전부 `mock` 이라, 이 feature 만 `http` 로 돌리면 로그인·잔액이 함께 깨져 목록 화면까지 정상적으로 도달하지 못한다.

확인한 것은 **나가는 요청 URL 까지**(§4-3)다. 확인하지 못한 것:

- BE 가 그 URL 에 **200 을 주는지** (파라미터 이름·대소문자가 DTO 와 정확히 맞는지)
- 응답이 조건대로 **걸러져 오는지**
- 200자 초과·잘못된 날짜에서 BE 가 내는 **400 의 문구가 화면에 어떻게 보이는지**

셋 다 목업이 흉내 낸 규칙이라 어긋날 여지는 작지만, **증명된 것이 아니다.**

### 5-4. 그 밖에 남긴 것

| | 왜 안 했나 |
|---|---|
| 조건을 주소창(URL 쿼리)에 싣기 | `page` 도 안 싣고 있고 `MyBetsPage`·`AdminEventList` 도 같다. 여기만 URL 을 쓰면 세 목록이 다르게 굴러간다. 셋을 함께 옮기는 것이 맞다 |
| 관리자 목록에 같은 바 붙이기 | BE 는 그쪽에도 필터를 열어 뒀다. 이 티켓 범위가 아니다 |
| `q` 를 팀명·설명까지 넓히기 | BE 가 제목만 본다. 넓히려면 BE 가 `AND: []` 로 바꿔야 한다(`-583` §3-4 경고) |
| **참여 여부(`myBetPlaced`)로 거르기** | **BE 에 파라미터가 없다.** 응답 필드는 있지만 거를 수단이 없고, 현재 쪽만 걸러내면 총 건수·쪽 번호가 거짓말을 한다 → [요청 문서](../../../fe/docs/api/betting-events-list-filters.md) §2 |
| **구장·지역으로 거르기** | 구장은 `kbo_games` 조인이 필요하고, **지역은 저장된 데이터 자체가 없다**(`stadium` 이 `한화생명 볼파크` 형태로 지역 접두어가 없음) → 같은 문서 §3 |
| 팀 드롭다운 | `q` 에 팀명을 실어 보내면 BE 없이 된다. 별도 FE 티켓으로 뺐다 |
| `useDebounce`·`AsyncView` 같은 공용 추상 | 소비자가 이 화면 하나다 |
| `hotEventId` 기준 손대기 | 조건이 걸리면 걸러진 목록 안에서 `HOT` 이 뽑히는데, 지금도 "현재 쪽 안에서" 뽑고 있어 성격이 같다. 진짜 기준은 참여 금액이 응답에 생긴 뒤다 |

**`formatPoint` 가 이 화면까지 네 번째 복사본이라는 기존 경고**는 그대로다 — 이 티켓이 만든 것이 아니라 손대지 않았다.
