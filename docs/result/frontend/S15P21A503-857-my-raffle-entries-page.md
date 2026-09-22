# [FE] 내 응모 내역 페이지 추가 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-857](https://ssafy.atlassian.net/browse/S15P21A503-857) |
| 브랜치 | `feature/S15P21A503-857-my-raffle-entries-page` (`develop` `d233c78b` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-857-my-raffle-entries-page.md`](../../plan/frontend/S15P21A503-857-my-raffle-entries-page.md) |
| 담당 | 임지영 (FE) |
| 결과 | 헤더 `내 베팅` 옆에 `내 응모` 를 두고 `/account/raffles` 를 새로 만들었다. BE 가 `-205` 로 이미 만들어 둔 `GET /users/{userId}/entries` 를 쓴다 — **BE 변경이 없다.** |

---

## 0. 용어

| 말 | 뜻 |
|---|---|
| **응모(raffle)** | 마일리지를 넣고 추첨을 기다리는 이벤트. 베팅(포인트로 결과를 맞히는 것)과 다른 도메인이다 |
| **응모권(entry)** | 응모 한 장. 한 이벤트에 나눠 넣을 수 있다 |
| **응모 줄** | **응모를 넣은 한 번**의 기록. 3장을 두 번에 나눠 넣었으면 줄이 **두 개**다 |
| **어댑터** | 화면과 서버 사이의 경계. 화면은 싱글턴만 부르고 그 뒤에서 HTTP 구현과 목업 구현이 갈아 끼워진다 (`.env`) |

## 1. 무엇이 어디에 생겼는가

### 1-1. 새 feature 하나 + 기존 파일 넷

```
fe/src/features/raffle-entries/                   ← 새로 생겼다
├─ index.ts                                       배럴
├─ model/types.ts                                 MyRaffleEntry · Page · Query
├─ api/raffleEntriesApi.ts                        GET /users/{id}/entries + 런타임 검증
├─ adapters/
│  ├─ raffleEntriesAdapterPort.ts                 인터페이스 (getMyEntries 하나)
│  ├─ httpRaffleEntriesAdapter.ts
│  ├─ mockRaffleEntriesAdapter.ts
│  └─ raffleEntriesAdapter.ts                     env 분기. 모르는 값이면 throw
└─ components/MyRafflesPage.tsx                   화면

fe/src/app/routePaths.ts                          myRaffles: '/account/raffles'
fe/src/app/routes.tsx                             AuthRouteGuard + MyRafflesPage
fe/src/app/components/AppHeader.tsx               `내 응모` 링크 한 줄
fe/src/features/raffle-events/
├─ index.ts                                       readMockRaffleEntries · RaffleStatusChip 내보냄
└─ adapters/mockRaffleEventsAdapter.ts            응모 줄 기록 + 투입 시 한 줄 추가
fe/.env · fe/.env.example                         VITE_RAFFLE_ENTRIES_ADAPTER=mock
```

### 1-2. 왜 `features/raffle-events` 안에 넣지 않았나

같은 "응모" 지만 **부르는 경로도 가드도 다르다.**

| | `features/raffle-events` | `features/raffle-entries` (새로 생김) |
|---|---|---|
| 경로 | `/raffle-events` | `/users/{userId}/entries` |
| 인증 | **비로그인도 200** | 인증 필수. 남의 ID 는 **403** |
| 주어 | 이벤트 | 사용자 |

베팅이 `betting-events`(공개) / `bets`(내 것)로 갈라 둔 것과 같은 선이다. `raffleEventsAdapterPort`
주석이 이미 *"사용자 단위 목록이라 화면도 따로다. 별도 티켓으로 다룬다"* 라고 적어 뒀고, 이
티켓이 그 별도 티켓이다.

### 1-3. 데이터가 흐르는 길

```
MyRafflesPage ─→ raffleEntriesAdapter ─┬→ (http) raffleEntriesApi ─→ GET /api/v1/users/{id}/entries
                                       └→ (mock) mockRaffleEntriesAdapter
                                                    │
                                                    └─ readMockRaffleEntries()
                                                         (features/raffle-events 의 응모 목업)
```

화면은 `fetch` 를 직접 부르지 않는다. 검증·매핑은 `api/` 에서만 하고 **목업도 같은 파서를
거친다.**

## 2. 코드 — 파일별로

### 2-1. `model/types.ts` — 세 값짜리 `isWinner`

```ts
isWinner: boolean | null
```

🔴 **`true`(당첨) · `false`(낙첨) · `null`(아직 추첨 전)** 세 값이다. `?? false` 한 글자면
추첨을 기다리는 응모가 전부 낙첨으로 그려진다. BE DTO 가 이 위험을 못 박아 뒀다.

`mileageSpent` 는 **정수 문자열**이다. 저장값이 아니라 `quantity × entryPrice` 역산이고
(ADR-0008), 단가가 불변이라 그 계산이 성립한다.

응답 타입과 도메인 타입을 **짝으로 두지 않았다** — 아홉 칸이 전부 1:1 이라 짝을 두면 매퍼가
항등함수가 된다 (`features/raffle-events` 와 같은 판단, `features/mileage` 와는 다른 선택).

### 2-2. `api/raffleEntriesApi.ts` — 검증

`isNullableBoolean` 이 `true`·`false`·`null` 은 통과시키고 **`undefined` 는 막는다.** 추첨 전이면
서버가 명시적으로 `null` 을 실어 주므로, 칸이 아예 없으면 계약이 어긋난 것이다.

경로의 `userId` 는 `encodeURIComponent` 로 감싼다 (`features/mileage` 와 같다).

### 2-3. `adapters/` — 넷

포트에 메서드가 **하나**다. 응모를 넣는 것(`POST /raffle-events/{id}/entries`)은 대상 이벤트가
주어라 `features/raffle-events` 포트에 남는다 — 두 포트가 같은 동작을 나눠 갖지 않는다.

`raffleEntriesAdapter.ts` 는 `VITE_RAFFLE_ENTRIES_ADAPTER` 가 `mock`·`http` 가 아니면 **던진다.**
오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터" 를 한나절 헤맨다.

### 2-4. 목업은 응모 투입과 **같은 저장소**를 본다 — 이번 작업의 유일한 기존 파일 변경

`mockRaffleEventsAdapter` 가 응모 목업 세계의 유일한 저장소다. 내 응모 내역 목업이 자기 배열을
따로 들면 **"방금 응모했는데 내역에 없다"** 가 되고, 그게 목업 탓인지 버그인지 구분할 수
없어진다 (`-384` 가 포인트 잔액에서 실제로 겪은 일이다).

그래서 그 파일에 세 가지를 넣었다.

**① 응모 줄 기록.** `MockRow.myEntries` 는 **합계**라 "언제 몇 장씩 나눠 넣었는지" 를 복원할 수
없다. 줄 단위 기록이 따로 필요하다.

```ts
type MockMyEntry = { id: string; raffleEventId: string; quantity: number; createdAt: string }
const myEntryRows: MockMyEntry[] = seedMyEntries()
```

씨앗은 `myEntries > 0` 인 이벤트마다 한 줄씩이고, 응모 시각은 저장해 둔 것이 없어 **오픈 한
시간 뒤**로 잡는다. 제목·단가·당락은 **여기 두지 않는다** — 읽을 때 이벤트 줄에서 가져온다.
복제해 두면 관리자가 추첨을 돌린 뒤 한쪽만 바뀐다.

**② 투입이 한 줄을 붙인다.** `createEntry` 안에서 `myEntryRows.push(...)`. 멱등 재시도는 그 위에서
이미 돌아가므로 같은 요청이 두 줄을 만들지 않는다.

**③ 읽는 창구.** `readMockRaffleEntries()` 를 export 하고 배럴로 재수출했다 —
`readMockMileageGrants`(`features/bets` → 마일리지 목업)와 같은 방법이다. **응답 모양 그대로**
돌려주므로 받는 쪽이 같은 파서를 거친다.

```ts
const drawn = deriveStatus(row) === 'DRAWN'
const isWinner = drawn ? (row.draw?.iWon ?? false) : null
```

추첨이 끝난 이벤트에서만 당락을 말한다. 서버와 같은 규칙이다.

### 2-5. `components/MyRafflesPage.tsx` — 화면

**① 결과 한 줄은 `raffleStatus` 를 먼저 본다.**

| 상태 | 문구 |
|---|---|
| `OPEN` · `CLOSED` | `추첨을 기다리는 중이에요.` |
| `DRAWN` + 당첨 | `🎉 당첨 — {상품}` |
| `DRAWN` + 낙첨 | `아쉽게 안 됐어요.` |
| `DRAWN` + `null` | `결과를 확인할 수 없어요.` |

🔴 **`isWinner` 부터 보지 않는다.** 그러면 추첨 전의 `null` 을 낙첨으로 그린다. 마지막 줄
(`DRAWN` 인데 `null`)은 서버가 안 보내야 할 것을 보낸 경우인데, **낙첨으로 단정하지 않고**
중립 문구로 떨어뜨린다 — 사용자에게 없는 사실을 말하지 않는다.

당첨을 **글자로** 말한다. 색이나 뱃지로만 알리지 않는다 (`AGENTS.md`).

**② 카드 모양을 응모 목록 카드에 맞췄다 — 자리마다 무엇이 들어가나.**

🔴 **`RaffleCard` 와 같은 값을 쓴다** (2026-09-22 사용자 요청): 둥글기·테두리·여백
(`px-4 py-2.5`)·가운데 정렬·모서리 칩·`hover:border-navy-l2`·칩 아래 `h-7 sm:h-0` 여백까지.
두 화면의 카드가 나란히 기억되는데 한쪽만 다르면 같은 종류로 안 읽힌다.

| `RaffleCard` 의 자리 | 이 화면 |
|---|---|
| 모서리 칩 (상태) | 그대로 — `RaffleStatusChip variant="corner" openAsAccent` |
| 큰 글씨: 상품 · 당첨 N명 | **제목** |
| 부제: 제목 | 없음 |
| 가운데 패널: 내 상태·다음 행동 | **추첨 결과** |
| 가운데: `총 응모권 N장이 쌓였어요.` | **`응모권 N장 · N M`** (내가 넣은 것) |
| 아래 왼쪽 단가 / 오른쪽 마감 | **응모 시각 / 갈 곳** |

**상품을 크게 쓸 수 없는 이유**: 이 응답에는 `prize` 가 통째로 오지 않고 `raffleEventTitle`
만 온다. 상품 이름은 **당첨됐을 때만** `prizeName` 으로 와서 가운데 패널에 들어간다.

⚠️ 칩에 `beforeOpen` 을 주지 않는다. 이 응답에 `opensAt` 이 없어 "시작 전" 을 판정할 수 없다.
넣어 둔 응모가 있는 이벤트라 이미 열렸던 것이고, 어긋나는 경우는 관리자가 오픈 시각을
미래로 고친 때뿐이다.

**②-1. 카드 전체가 링크다** (사용자 요청).

🔴 **안에 링크를 또 두지 않는다.** 중첩 `<a>` 는 HTML 규칙 위반이고 키보드·낭독기에서
깨진다. 오른쪽 아래 `결과 보기 →` 는 **글자일 뿐** 목적지는 카드와 같다 — `RaffleCard` 의
`추가 응모하기 →` 가 같은 이유로 링크가 아니다.

목적지도 `RaffleCard` 와 같은 규칙으로 가른다 — **추첨이 끝났으면 결과, 그 전에는 상세**다.
추첨 전에 결과 API 를 부르면 409 라 막다른 길이 된다.

**③ 머리 합계에 금액을 쓰지 않는다.**

```
지금까지 4번 응모했어요.
```

서버가 **쓴 마일리지 합계를 주지 않는다.** 현재 쪽의 합으로 말하면 2쪽으로 넘어갔을 때
숫자가 줄어드는 화면이 된다. 전체를 셀 수 있는 것은 `totalElements` 뿐이라 그것만 말한다
(2026-09-22 사용자 결정).

**④ 쪽 이동.** `이전` / `N / M` / `다음`. `totalPages > 1` 일 때만 그린다. 쪽을 옮길 때 목록을
먼저 비우고 **앞 쪽의 오류도 지운다** — 안 지우면 다음 쪽이 정상으로 떠도 오류 상자가 남는다.

**⑤ 상태 칩은 배럴을 열어 `RaffleStatusChip` 을 가져다 쓴다.**

배럴에는 *"카드·칩은 내지 않는다"* 가 적혀 있었다. 그 규칙이 선 것은 **쓸 사람이 전부 그
feature 안에 있을 때**였고, 내 응모 내역이 같은 카드 모양을 써야 해서 조건이 바뀌었다.
값만 베껴 두면 문구·색이 갈라지는 날 **같은 상태가 화면마다 다른 이름**으로 나온다.
배럴 주석에 그 판단을 적어 두었다. **카드 자체는 여전히 내보내지 않는다** — 보여주는 값이
달라 같은 컴포넌트가 될 수 없다.

(`MyBetsPage` 는 비슷한 자리에서 "값만 맞춘다" 를 택했는데, 그쪽이 베낀 것은 모듈 내부의
클래스 문자열 **한 줄**이었다. 이쪽은 라벨 3개 + 색 3개 + 라임 예외 + 모서리 모양이라
베끼면 갈라질 자리가 여덟 곳이다.)

`formatMileage` 는 **이 파일 안에 둔다.** 소비자가 하나뿐이라 `lib/` 로 빼지 않는다 (코드 규칙 7).

### 2-6. 라우트와 헤더

```tsx
<Route path={ROUTE_PATHS.myRaffles} element={<AuthRouteGuard><MyRafflesPage /></AuthRouteGuard>} />
```

응모 조회(목록·상세·결과)에 가드가 없는 것과 **반대**다. 서버도 남의 `userId` 를 403 으로 막는다.

경로는 `/account/raffles` 다. 서버 경로는 `/users/{id}/entries` 지만 화면 경로는 사용자가
읽는 말이라 목록(`/raffles`)과 같은 낱말을 쓰는 편이 `entries` 보다 낫다고 봤다.

헤더에서는 `내 베팅` **오른쪽**에 둔다. 베팅과 응모는 나란한 두 참여 방식이고, 각자의 "내가
한 것" 이 헤더에서도 나란해야 한다.

## 3. 검증 결과

목업(`VITE_RAFFLE_ENTRIES_ADAPTER=mock`) · 개발 서버 5173 · 계정 `yebin`.
목업 씨앗은 응모 4건(마감 1 · 추첨 완료 3 — 그중 당첨 1)이다.

| # | 확인한 것 | 결과 |
|---|---|---|
| 1 | 헤더 진입점 | ✅ `내 응모 -> /account/raffles` 가 `내 베팅` 바로 뒤 |
| 2 | 목록 | ✅ 4줄, 최신순 |
| 3 | 머리 문구 | ✅ `지금까지 4번 응모했어요.` |
| 4 | **추첨 전을 낙첨으로 안 그린다** | ✅ `마감` 줄이 `추첨을 기다리는 중이에요.` |
| 5 | 당첨 | ✅ `🎉 당첨 — 올스타전 프리미엄석 2매`, 링크가 `결과 보기` |
| 6 | 낙첨 | ✅ `아쉽게 안 됐어요.` 로 당첨과 구분 |
| 7 | 금액 역산 | ✅ 4장×150=600 · 5장×500=2,500 · 3장×300=900 · 2장×400=800 |
| 8 | **카드 전체가 링크** | ✅ 첫 카드 클릭 → `/raffles/10`(상세), 추첨 완료 카드 → `/raffles/9/result`. 카드 안의 중첩 `<a>` **0개** |
| 8-1 | 응모 목록 카드와 같은 모양 | ✅ 모서리 칩·가운데 정렬·가운데 패널·아래 두 칸 (스크린샷) |
| 9 | **새 응모 반영** | ✅ 아래 §3-1 |
| 10 | 쪽 이동 | ✅ 아래 §3-2 |
| 11 | 빈 상태 | ✅ 아래 §3-3 |
| 12 | 비로그인 차단 | ✅ 로그아웃 후 `/account/raffles` → `/login` |
| 13 | 375px | ✅ 헤더가 한 줄 유지(`내 베팅 내 응모 내 정보`), 카드 넘침 없음 (스크린샷) |
| 14 | `pnpm --filter fe lint` | ✅ oxlint 통과 |
| 15 | `pnpm --filter fe typecheck` | ✅ `tsc -b` 통과 |
| 16 | `pnpm fe:build` | ✅ 872ms 빌드 성공 (라우팅·env 를 건드려 build 까지 돌렸다) |
| 17 | `prettier --check` | ✅ (3파일은 `--write` 로 맞춘 뒤 재확인) |

### 3-1. 새 응모가 내역에 뜨는가 (#9)

응모를 넣고 **SPA 이동**으로 돌아왔다 (전체 새로고침은 목업이 메모리라 씨앗으로 초기화된다).

```js
await raffleEventsAdapter.createEntry({ raffleEventId: '12', requestId: crypto.randomUUID(), quantity: 2 })
// 헤더 링크로 내 베팅 → 내 응모 이동
→ head: "지금까지 5번 응모했어요."
→ 첫 줄: "9월 가을야구 기념 응모 / 진행 중 / 응모권 2장 · 200 M / 추첨을 기다리는 중이에요."
```

맨 위에 새 줄이 붙었고 금액(200 M)이 접수증의 `spentMileage` 와 같다. 상태가 `OPEN` 이라
당락을 말하지 않는다.

⚠️ **투입은 어댑터를 직접 불렀다.** 투입 화면(`RaffleEntryPage`)이 같은 어댑터를 부르는
배선은 이번에 건드리지 않은 기존 코드다.

### 3-2. 쪽 이동은 어떻게 봤나 (#10)

목업 씨앗이 4줄뿐이라 20줄을 채울 수 없다. `PAGE_SIZE` 를 **임시로 2로** 바꿔 확인하고
되돌렸다.

- 1쪽: 2줄 · `1 / 2` · `이전` 비활성
- `다음` → 2쪽: 2줄 · `2 / 2` · `다음` 비활성 · 첫 줄이 바뀜
- `이전` → 1쪽으로 정확히 복귀

### 3-3. 빈 상태는 어떻게 봤나 (#11)

목업 씨앗의 `myEntries` 를 **임시로** 전부 0 으로 바꿔 확인하고 되돌렸다 (`git diff` 로 원복
확인).

`아직 응모한 이벤트가 없어요.` + 안내 + `응모하러 가기 ›`(→ `/raffles`) 가 떴다.

### 3-4. 못 해 본 것

| 못 한 것 | 왜 |
|---|---|
| **실서버 연동** | BE 는 준비돼 있지만 이번 검증은 목업으로만 했다. `http` 로 돌리려면 BE 를 띄우고 세션이 필요하다 |
| **20줄 넘는 실제 목록** | 목업 씨앗이 4줄이고 마일리지 잔액(1,200 M)으로는 20줄을 만들 수 없다. §3-2 로 대신 확인했다 |
| **투입 화면에서 끝까지 넣어 보기** | 브라우저 창이 뒤에 있어 실제 클릭이 안 먹었다. 어댑터 호출로 대신했다 (§3-1) |
| **키보드·낭독기 실조작** | 같은 이유. DOM 클릭과 `disabled`·링크 목적지로만 확인했다. `<button>`·`<Link>` 라 Tab·Enter 는 표준 동작이지만 **눈으로 보지는 못했다** |
| **403 경로** | 남의 `userId` 로 부르는 화면 경로가 없다. `useCurrentUserId()` 가 세션의 ID 만 넣는다 |

## 4. 완료 기준 대조

| 기준 | |
|---|---|
| 헤더에 `내 응모` 가 `내 베팅` 옆에 | ✅ |
| 무엇을·얼마를·언제·어떻게 됐는지 | ✅ 제목 / 응모권 N장 · N M / 응모 시각 / 결과 줄 |
| 추첨 전을 낙첨으로 안 그린다 | ✅ |
| 20건이 넘으면 쪽을 넘긴다 | ✅ (§3-2 의 방법으로 확인) |
| 비로그인 차단 | ✅ |
| 빈 상태에서 응모하러 가는 길 | ✅ |

## 5. 이번에 안 건드린 것

- **BE 코드** — 필요한 API 가 이미 있다
- **응모 목록 화면(`RaffleListPage`)** — 앞선 토글 안(§계획서 머리말)은 버렸고 그 파일은 그대로다
- **이벤트 단위 묶음** — 서버가 주는 줄 단위를 그대로 그린다
- 상태 필터·정렬·검색 · 마일리지 적립 내역 · `내 베팅` 과 탭으로 묶기 · 요약 그래픽

## 6. 남은 위험

### 6-1. ⚠️ `.env` 키가 하나 늘었다 — 팀원에게 알려야 한다

`fe/.env` 는 gitignore 라 **받아도 자동으로 생기지 않는다.** 키가 없으면 어댑터가 던져
**앱이 아예 안 뜬다** (의도한 동작이다).

```
VITE_RAFFLE_ENTRIES_ADAPTER=mock
```

`fe/.env.example` 에는 넣었다.

### 6-2. 같은 이벤트가 카드 여러 장으로 보인다

응모를 세 번 나눠 넣었으면 카드가 세 장이다. **의도한 것이다** (2026-09-22 결정) — 서버가
주는 모양이고 `내 베팅` 도 줄 단위다. 이벤트 단위로 묶으려면 같은 이벤트의 줄이 쪽 경계에
걸치는 문제가 있어 **서버 집계가 필요하다.**

### 6-3. 목업의 응모 시각은 지어낸 값이다

씨앗 줄의 `createdAt` 은 "오픈 한 시간 뒤" 다. 저장해 둔 것이 없어서인데, **실서버는 진짜
응모 시각을 준다.** 목업 화면의 날짜가 부자연스러워 보여도 연동 후에는 달라진다.

### 6-4. 헤더가 한 칸 더 좁아졌다

`-661` 에서 390px 에서 `내 베팅` 이 세 줄로 쥐어짜여 헤더가 166px 로 부푼 전력이 있는 자리다.
375px 에서 확인했고 지금은 한 줄에 들어간다. **다음에 헤더 항목을 또 늘리면 이 자리를 먼저
본다.**
