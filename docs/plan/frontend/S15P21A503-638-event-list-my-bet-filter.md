# S15P21A503-638 베팅 이벤트 목록 참여 여부 필터 — 계획서

|           |                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------ |
| 티켓      | [S15P21A503-638](https://ssafy.atlassian.net/browse/S15P21A503-638)                                           |
| 제목      | [FE] 베팅 이벤트 목록 참여 여부 필터                                                                          |
| 브랜치    | `feature/S15P21A503-638-event-list-my-bet-filter` (`origin/develop` `0baced2a` 기준)                          |
| 담당      | 임지영 · SP 2 · Medium                                                                                         |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) [DESIGN] 서비스 UX 흐름 및 UI 디자인 개선  |
| BE 선행   | [S15P21A503-634](https://ssafy.atlassian.net/browse/S15P21A503-634) **완료·머지됨**                            |

**완료 기준** (티켓 §2 화면 동작 + §3)

- 조건 바에서 `안 한 경기` / `참여한 경기` 로 목록을 거를 수 있다
- 조건을 바꾸면 1쪽으로 돌아간다
- 걸린 조건이 칩에 뜨고 `×` 로 풀린다
- 0건이면 조건 있음 빈 상태 문구가 뜬다
- **비로그인이면 이 컨트롤을 그리지 않는다**
- 조건 바 셀렉트의 `⌄` 가 글자 쪽으로 붙는다
- 1440px · 375px 에서 조건 바가 깨지지 않는다

---

## 1. 왜 이 작업이 필요한가

**"아직 걸 수 있는 경기 찾기" 에 지금 대체 수단이 없다.** 반대편인 "내가 건 경기" 는 `/me/bets`
화면이 이미 한다. 목록을 훑다 보면 이미 건 카드가 `참여 완료` 도장을 달고 섞여 있고, 사용자는
그것을 눈으로 건너뛰며 스크롤해야 한다.

**서버가 걸러야 하는 이유**는 `-571`·`-572`·`-574` 와 같다. 한 쪽(20건)을 받아 FE 가 거르면
`42건의 이벤트가 있어요` 와 `1 / 6 쪽` 이 전부 거짓말이 된다. `totalElements` 는 서버가 조건을
알아야 계산된다.

BE `-634` 가 `mine` 파라미터로 이 요구를 받았고 **FE 가 요청 문서에서 제안한 세 가지가 그대로
확정됐다.** 더 기다릴 것이 없다.

## 2. 현재 상태

### 2-1. BE 계약 — 확정됐다

`be/src/modules/betting-events/dto/list-betting-events.query.dto.ts`

| | 값 |
| --- | --- |
| 파라미터 | `mine=placed` \| `mine=unplaced`. 생략하면 안 거른다 |
| 판정 기준 | `PLACED_BET_STATUSES = [QUEUED, CONFIRMED]` — 카드의 `myBetPlaced` **와 같은 상수**를 공유한다 (`betting-events.service.ts:133`) |
| `REJECTED` | "걸었다" 로 보지 않는다. 다시 걸 수 있으므로 `unplaced` 에 나온다 |
| 비로그인 + `mine` | **400 `VALIDATION_FAILED`** (401 아님 — "401 은 세션 종료를 뜻해 프론트가 로그인 상태를 내린다") |
| 다른 조건과의 관계 | `status`·`q`·`from`·`to`·`mine` 전부 **AND** |
| `totalElements`·`totalPages` | `mine` 을 반영해 나온다 |

🔴 **`myBetPlaced` 와 기준이 같다는 점이 이 기능의 전부다.** 갈라지면 *"참여 완료 도장이 찍힌
카드가 '안 한 경기' 목록에 뜨는"* 화면이 된다. BE 가 상수를 공유해 이 위험을 없앴으므로 FE 는
판정을 흉내 내지 않는다 — **서버가 준 목록을 그대로 그린다.**

### 2-2. FE — 조건이 일곱, `mine` 자리는 없다

`fe/src/features/betting-events/components/PublicEventList.tsx` (732줄)

| 곳 | 지금 |
| --- | --- |
| 조건 state | `status` · `keyword`(→`appliedKeyword`) · `from` · `to` · `sort` (`:177`~`:201`) |
| 조회 | `useEffect` 에서 빈 조건은 **키 자체를 뺀다** (`:277`~`:283`) |
| 조건 변경 | `applyCondition(change)` 가 1쪽 복귀를 함께 처리한다 (`:323`) |
| 칩 | `chips` 배열에 `{key, label, clear}` 를 밀어 넣는다 (`:361`~`:397`) |
| 컨트롤 모양 | `CONTROL` 상수 하나를 **검색 input · 날짜 input 2개 · select 4개가 공유**한다 (`:22`) |
| 쿼리 타입 | `BettingEventListQuery` 에 `mine` 없음 (`model/types.ts:332`) |
| 쿼리 직렬화 | `publicBettingEventsApi.ts:268`~`:272` 에 `mine` 없음 |
| 목업 | `matchesConditions` 가 `status`·`q`·`from`·`to` 만 본다 (`mockBettingEventsAdapter.ts:415`) |
| 로그인 여부 | 이 화면은 **`useAuth()` 를 아직 안 쓴다.** `MyBetsPage` 가 `@/features/auth` 에서 가져다 쓰는 패턴이 있다 |

`AuthState.status` 는 `'loading' | 'authenticated' | 'anonymous'` 세 값이다. `user !== null` 로
대신하면 **조회 중과 비로그인이 구분되지 않는다.**

### 2-3. 🔴 `CONTROL` 을 셀렉트 전용과 나눠야 한다

티켓 §3 이 요구하는 `appearance-none` 은 **셀렉트의 화살표만 끄는 게 아니다.** `CONTROL` 은 지금
`type="date"` input 2개도 함께 쓰는데, 거기에 `appearance-none` 이 걸리면 **브라우저 달력 아이콘이
같이 사라진다.** 날짜 칸을 여는 유일한 단서다.

→ `CONTROL` 은 공통 모양으로 두고, 화살표 교체분을 따로 만들어 셀렉트에만 붙인다.

> **구현하며 바꾼 것 ①** — 클래스(`SELECT_CONTROL`)가 아니라 **`CSSProperties` 객체
> (`SELECT_ARROW`)** 로 만들고 `style` 로 준다. 값이 data URI 라 Tailwind 임의값 대괄호 안에서
> 따옴표·쉼표가 어떻게 파싱될지에 기대게 되는데, 한 곳에서만 쓰는 배경이라 객체가 확실하다.
>
> **화면에서 잰 결과 당겨지는 폭은 8px 이다** (상태 셀렉트 96 → 88px). 크롬이 네이티브 화살표에
> 잡아 두는 자리가 약 20px 인데 이를 24px padding + 12px 화살표로 바꿔 글자 끝에서 6px 로 좁혔다.
> ⚠️ **남는 틈은 이 방법으로 못 없앤다** — 셀렉트 폭은 *가장 긴 옵션*에 맞춰지므로
> `홈팀 전체`(51.9px)를 고른 동안 `한화 이글스`(76.1px)만큼의 빈자리가 구조적으로 남는다.
> 없애려면 고른 값에 따라 폭이 변해야 하고, 그러면 조건을 바꿀 때마다 오른쪽 칸들이 가로로
> 흔들린다 — `-712` 가 세로로 고친 것과 같은 종류의 문제다.

## 3. 무엇을 할 것인가

### 3-1. `model/types.ts` — 값 집합

```ts
export const MINE_FILTERS = ['placed', 'unplaced'] as const
export type MineFilter = (typeof MINE_FILTERS)[number]
```

`BettingEventListQuery` 에 `mine?: MineFilter` 를 더한다. BE DTO 의 `MINE_FILTERS` 와 같은 이름·같은
값이다. `@app/shared` 에는 없는 값이라 FE 에 적는다.

### 3-2. `api/publicBettingEventsApi.ts` — 직렬화 한 줄

`:272` 의 `sort` 옆에 `if (query.mine !== undefined) search.set('mine', query.mine)`.

### 3-3. `components/PublicEventList.tsx` — 본체

1. `const { status: authStatus } = useAuth()` — 이름이 기존 `status`(이벤트 상태 필터)와 겹치므로
   **반드시 별칭**을 준다
2. `const [mine, setMine] = useState<MineFilter | ''>('')` — `''` 가 "전체". `status`·`sort` 와 같은 꼴
3. 조회 `useEffect` 에 참여 조건 추가 + 의존성 배열에 반영
4. **세션이 없으면 조건을 안 싣는다** — `authStatus !== 'authenticated'` 인데 `mine` 이 남아
   있으면 다음 조회가 **400 으로 목록 전체가 오류 화면**이 된다. 컨트롤을 숨기는 것만으로는 부족하다
5. 셀렉트를 **상태 필터 오른쪽**(`:596` 뒤, 정렬 앞)에 넣는다. `authStatus === 'authenticated'` 일
   때만 그린다
6. 칩에 참여 조건을 더한다 (`status` 칩과 같은 모양)
7. 셀렉트 다섯(홈팀·원정팀·상태·정렬 + 새 참여)에 화살표를 적용

> **구현하며 바꾼 것 ②** — 4번을 **effect 로 state 를 되돌리는 대신 렌더에서 파생**한다:
> `const appliedMine = authStatus === 'authenticated' ? mine : ''`. 조회·칩·셀렉트가 전부 이
> 값을 본다.
>
> 되돌리는 방식은 oxlint 의 `react(set-state-in-effect)` 에 걸렸고, 실제로도 세션이 끊길 때마다
> 렌더가 한 번 더 돌고 조회 effect 가 두 번 돌았다. 파생하면 `authStatus` 가 바뀌는 그 렌더에서
> 값이 이미 `''` 이라 **400 요청이 애초에 만들어지지 않는다.** 쪽 번호도 되돌릴 필요가 없다 —
> 조건이 풀리면 결과가 넓어지기만 해서 보고 있던 쪽이 사라지지 않는다.
>
> 🔴 **이 방어는 가정이 아니라 실제 경로다.** 401 응답과 다른 탭 로그아웃은 **화면을 옮기지 않고**
> 상태만 `anonymous` 로 바꾼다(`AuthProvider.tsx` 의 `dropSession`, S15P21A503-505). 목록은 그대로
> 떠 있다. 반면 헤더의 로그아웃 버튼은 `/` 로 이동시켜 이 경로를 타지 않는다.

라벨: `참여 전체` / `안 한 경기` / `참여한 경기`

### 3-4. `adapters/mockBettingEventsAdapter.ts` — 목업도 같은 조건을 흉내 낸다

`matchesConditions` 에 한 줄:

```ts
if (query.mine !== undefined && mockBetPlaced(event.id) !== (query.mine === 'placed')) return false
```

`myBetPlaced` 를 만드는 것과 **같은 함수**(`mockEventSeeds.ts:246` `mockBetPlaced`)를 쓴다. 다른
근거로 거르면 목업에서 도장과 필터가 어긋나 BE 계약을 검증하는 의미가 없어진다.

## 4. 검증

| # | 단계 | 확인 방법 |
| --- | --- | --- |
| 1 | 목업 모드 · 로그인 상태에서 `안 한 경기` 선택 | `참여 완료` 도장이 찍힌 카드가 **한 장도 없다** |
| 2 | `참여한 경기` 선택 | 뜨는 카드가 **전부** 도장을 달고 있다 |
| 3 | 1·2 에서 건수·쪽수 | `N건의 이벤트가 있어요` 와 `1 / M 쪽` 이 걸러진 수와 맞는다 |
| 4 | 2쪽으로 간 뒤 조건 변경 | 1쪽으로 돌아온다 |
| 5 | 칩 | 뜨고, `×` 로 풀리고, 풀면 1쪽으로 돌아온다 |
| 6 | 조건 조합 | `상태=OPEN` + `안 한 경기` 가 AND 로 걸린다 |
| 7 | 0건 조건 | `조건에 맞는 이벤트가 없습니다` (조건 있음 문구) |
| 8 | 로그아웃 | 컨트롤이 사라지고 **목록이 오류 없이 다시 뜬다** (3-3 ④) |
| 9 | 화살표 | 셀렉트 넷의 `⌄` 가 글자 쪽에 붙고, **날짜 칸 2개의 달력 아이콘은 그대로다** |
| 10 | 반응형 | 1440px 한 줄, 375px 줄바꿈이 깨지지 않는다 |
| 11 | 정적 검사 | `pnpm --filter fe typecheck` · `pnpm --filter fe lint` **각 1회** |

⚠️ **목업으로 검증할 수 없는 것 둘** — 둘 다 `http` 모드에서 따로 봐야 한다.

- **비로그인 400** — 목업 어댑터는 로그인 상태를 모른다 (`mockEventSeeds.ts:238` 주석: *"목업
  모드에서는 로그아웃해도 스티커가 남는다"*). 8번은 "컨트롤이 사라지는가" 까지만 본다
- **`myBetPlaced` 와 `mine` 의 기준 일치** — 같은 상수를 쓴다는 것은 BE 코드로 확인했지만,
  실제 응답으로 대조한 것은 아니다

## 5. 하지 않을 것

- **구장·지역 검색** — `-645` 다. 같은 파일이지만 티켓이 다르다
- **`q` 를 팀명까지 넓히기** — BE 미착수 (`-634` 결과 문서 §6-1)
- **티켓 §4 의 "BE 목록 API 가 붙는 날 확인" 4가지** — `http` 모드 연동 확인은 범위가 다르다.
  §6 에서 묻는다
- **판정 기준을 FE 에서 다시 계산하기** — 서버가 준 목록을 그대로 그린다
- **관리자 목록(`AdminEventList`)에 `mine` 붙이기** — BE 는 받지만 관리자에게 의미가 없다
- **조건 바 전반 리팩터링** — 컨트롤이 8개가 되지만 지금 구조로 버틴다. 줄바꿈이 실제로 깨지면
  그때 별 티켓

## 6. 열린 질문

1. **드롭다운 문구** — `참여 전체` / `안 한 경기` / `참여한 경기` 로 간다. 다른 문구가 좋으면 지금
2. **`authStatus === 'loading'` 일 때** — 컨트롤을 안 그린다(제안). 세션이 확인되면 나타나므로
   조건 바가 한 번 재배치된다. `flex-wrap` 이라 다른 칸이 밀리는 정도이고, 자리를 미리 비워 두면
   비로그인 사용자에게 영구히 빈 칸이 남는다
3. **티켓 §4 를 이번에 볼 것인가** — BE 목록 API 가 이제 존재하므로 `http` 모드 확인이 가능해졌다.
   4가지 중 ③(제목에서 날짜 제거)은 **목업 제목까지 손대야 해서** 이 티켓을 꽤 키운다.
   **별 티켓을 권한다**
