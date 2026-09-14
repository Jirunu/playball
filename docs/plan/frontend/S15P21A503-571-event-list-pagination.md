# S15P21A503-571 — 베팅 이벤트 목록 페이지네이션 (계획서)

| | |
|---|---|
| 티켓 | [S15P21A503-571](https://ssafy.atlassian.net/browse/S15P21A503-571) |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |
| 브랜치 | `feature/S15P21A503-571-event-list-pagination` |
| 담당 | 임지영 · High · SP 3 |
| 완료 기준 | 2쪽 이상일 때 이동 가능 · 첫/마지막 쪽에서 버튼 비활성 · 쪽 이동 시 이전 요청 취소 · 건수 표시가 `totalElements` 기준 |

---

## 1. 왜 하는가

`/events` 가 **첫 20건만 보여주고 나머지를 볼 방법이 없다.** 21번째 이벤트는 존재하지만 화면에서 도달할 수 없다.

지금 화면은 이 사실을 숨기기까지 한다. 목록 위에 `최신 이벤트 20개` 라고 적는데, 이 20은 **서버가 가진 전체 건수가 아니라 지금 받아 온 배열의 길이**다 (`result.items.length`, [PublicEventList.tsx:172](../../../fe/src/features/betting-events/components/PublicEventList.tsx)). 서버에 50건이 있어도 화면은 20개라고 말한다. 사용자는 그게 전부라고 믿는다.

이 티켓은 그 두 가지를 고치고, **뒤따르는 `-572`(상태 필터)·`-574`(검색 조건 바)가 얹힐 쿼리 구조를 함께 세운다.** 세 티켓이 같은 파일의 같은 상태를 건드리므로 먼저 자리를 만드는 쪽이 싸다.

## 2. 현재 상태

### 호출 경로

```
PublicEventList.tsx
  └─ publicBettingEventsAdapter.getFirstPage(signal)     ← 인자가 signal 뿐이다
       ├─ (http) getPublicBettingEvents(signal)          ← page=1&size=20 하드코딩
       └─ (mock) MockBettingEventsAdapter.getAll({page:1, size:20}, signal)
```

막힌 지점이 **어댑터 인터페이스**다. 이름부터 `getFirstPage` 라서 첫 쪽 말고는 요청할 수단이 없다.

```ts
// adapters/publicBettingEventsAdapter.ts
export interface PublicBettingEventsAdapter {
  getFirstPage(signal?: AbortSignal): Promise<BettingEventPage>
  getById(id: string, signal?: AbortSignal): Promise<BettingEventDetail>
}
```

```ts
// api/publicBettingEventsApi.ts
const FIRST_PAGE = 1
const PAGE_SIZE = 20

export async function getPublicBettingEvents(signal?: AbortSignal): Promise<BettingEventPage> {
  const search = new URLSearchParams({ page: String(FIRST_PAGE), size: String(PAGE_SIZE) })
  ...
}
```

### 이미 있는 것

**응답은 이미 페이지 정보를 다 싣고 있다.** `parseBettingEventPage` 가 `page`·`size`·`totalElements`·`totalPages` 를 검증해서 통과시키는데 화면이 `items` 만 쓴다. 즉 **서버도 파서도 준비돼 있고 화면만 안 쓰고 있다.**

BE 쪽도 그대로 쓸 수 있다 — `ListBettingEventsQueryDto` 가 `page`(1부터)·`size`(1~100)를 받는다. 0 이나 음수는 400 이다.

### 따라갈 기존 패턴

같은 저장소에 쪽 이동 UI가 이미 두 벌 있다. 새로 디자인하지 않는다.

| 화면 | 파일 | 모양 |
|---|---|---|
| 내 참가 내역 | `features/bets/components/MyBetsPage.tsx:543-563` | `[이전]  3 / 7 쪽  [다음]` 가운데 정렬 |
| 관리자 이벤트 목록 | `features/betting-events/components/AdminEventList.tsx:168-190` | 같은 모양 |

둘 다 `useState(1)` + `useEffect` 의존성에 `page` 를 넣고, `disabled={page <= 1}` / `disabled={page >= totalPages}` 로 끝을 막는다. **`AbortController` 도 이미 이 패턴 안에 있다.**

## 3. 무엇을 할 것인가

### 3-1. `api/publicBettingEventsApi.ts` — 쿼리를 인자로 받는다

`getPublicBettingEvents(signal)` → `getPublicBettingEvents(query, signal)`.

```ts
export const PUBLIC_PAGE_SIZE = 20

export async function getPublicBettingEvents(
  query: BettingEventListQuery,
  signal?: AbortSignal,
): Promise<BettingEventPage> {
  const search = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  if (query.status) search.set('status', query.status)
  ...
}
```

`BettingEventListQuery`(`{page, size, status?}`)는 **`model/types.ts:207` 에 이미 있다.** 관리자 목록이 쓰는 타입을 그대로 재사용한다 — 공개용 쿼리 타입을 새로 만들지 않는다.

`status` 를 지금 실어 보내는 이유: 타입에 이미 있는 선택 필드라 분기 한 줄이면 되고, `-572` 가 이 파일을 다시 열지 않아도 된다. **화면에 필터 UI는 만들지 않는다** — 그건 `-572` 다.

### 3-2. `adapters/publicBettingEventsAdapter.ts` — 인터페이스 이름을 바꾼다

`getFirstPage(signal)` → `getPage(query, signal)`. http·mock 두 구현 모두.

이름을 바꾸는 이유는 `getFirstPage(query)` 가 거짓말이 되기 때문이다. 호출부는 `PublicEventList` 하나뿐이라 파급이 없다 — 배럴(`index.ts`)이 내보내는 것은 어댑터 **싱글턴**이지 메서드 이름이 아니다.

mock 쪽 `getById` 가 내부적으로 `getAll({page:1, size:100})` 을 부르는 부분은 **건드리지 않는다.** 상세는 이 티켓과 무관하다.

### 3-3. `components/PublicEventList.tsx` — 쪽 상태와 이동 UI

1. `const [page, setPage] = useState(1)` 추가, 조회 `useEffect` 의존성에 `page` 추가
2. `getPage({ page, size: PUBLIC_PAGE_SIZE }, signal)` 호출
3. 목록 위 `최신 이벤트 20개` 문구를 **지운다** (사용자 결정, 2026-09-14)
4. 목록 아래 `[이전]  2 / 3 쪽  [다음]` 추가 (`MyBetsPage` 마크업 그대로)
5. 쪽을 옮기면 목록 상단으로 스크롤을 올린다

3번은 원래 "`totalElements` 기준으로 고친다" 였다. **그 자리에 `-574` 의 검색바가 들어올 예정**이라 문구를 고쳐 놨다가 곧 지우게 된다. 지금 지운다.

완료 기준의 `건수 표시가 totalElements 기준` 은 이것으로 **충족이 아니라 소멸**한다 — 잘못된 건수를 보여주지 않는 것이 목적이었고, 표시가 없으면 틀릴 것도 없다. 전체 건수는 쪽 표시(`2 / 3 쪽`)가 대신 말한다. 결과 문서에 그대로 적는다.

5번을 넣는 이유: 카드가 크고 세로로 길어서 "다음" 을 누른 자리가 **새 목록의 한가운데**다. 올리지 않으면 쪽이 바뀐 것을 눈치채기 어렵다. `window.scrollTo({ top: 0 })` 한 줄이고, `prefers-reduced-motion` 을 건드리지 않도록 `behavior` 는 지정하지 않는다.

`hotEventId` 는 **손대지 않는다.** 지금도 "받아 온 목록 안에서 가장 마감이 가까운 것"을 고르므로, 쪽마다 HOT 이 하나씩 생긴다. 이게 맞는 동작인지는 `-571` 범위가 아니다 → §6 에 남긴다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 타입 | `pnpm --filter fe typecheck` — 어댑터 시그니처 변경이 호출부에 반영됐는가 |
| 2. 린트 | `pnpm --filter fe lint` |
| 3. 빌드 | `pnpm fe:build` |
| 4. 쪽 이동 | dev 서버에서 `[다음]` → 카드 목록이 바뀌고 `2 / N 쪽` 으로 갱신 |
| 5. 끝 막기 | 1쪽에서 `[이전]` 비활성, 마지막 쪽에서 `[다음]` 비활성 |
| 6. 건수 | 상단 문구가 현재 쪽 카드 수가 아니라 전체 건수를 말하는가 |
| 7. 요청 취소 | DevTools Network — `[다음]` 연타 시 앞 요청이 `canceled` 로 끊기는가 |
| 8. 반응형 | 375px 에서 쪽 이동 버튼이 넘치지 않는가 |

**4~7번에 문제가 있다.** 아래 §7-1 을 먼저 정해야 돌릴 수 있다.

### 3-4. 목업은 손대지 않는다 — 이미 42건이다

처음에 "목업이 7건뿐이라 쪽 이동을 볼 수 없다" 고 적었는데 **오독이었다.** `MOCK_EVENTS` 배열 끝에 `...pastEvents()` 가 있다.

| 출처 | 건수 |
|---|---|
| `MOCK_EVENTS` 에 직접 적힌 것 | 7 |
| `MOCK_BRANCH_EVENTS` (분기 재현용) | 11 |
| `MOCK_FILLER_EVENTS` (`Array.from({length: 24})`) | 24 |
| **합계** | **42** |

`size=20` 이면 `totalPages = 3` 이라 **쪽 이동을 그대로 검증할 수 있다.** 씨앗을 늘리지 않는다.

## 5. 하지 않을 것

- **상태 필터 UI** — `-572`. API 레이어에 `status` 를 실어 보낼 자리만 만든다
- **검색·정렬·날짜 범위** — `-574`. BE 파라미터부터 필요하다
- **URL 쿼리스트링 동기화**(`?page=2`) — 새로고침·공유 시 쪽 유지. 기존 두 화면(`MyBetsPage`·`AdminEventList`)도 안 하고 있어 여기만 하면 셋이 달라진다. 세 화면을 함께 옮기는 별도 `chore` 가 맞다
- **무한 스크롤** — 쪽 이동이 이미 저장소의 확립된 패턴이다
- **페이지 번호 버튼**(`1 2 3 …`) — `totalPages` 를 모를 때의 생략 처리·현재 쪽 강조 등 판단이 붙는다. `이전/다음` 으로 완료 기준을 다 채운다
- **`hotEventId` 기준 변경** — 임시 기준이라고 코드에 이미 적혀 있다. 진짜 기준은 BE 응답이 생긴 뒤
- **`myBetPlaced` 표시** — 아래 §6 참고. 별개 티켓
- **기본 정렬을 마감 임박순으로** — BE 정렬이 `createdAt desc` 고정이라 **프론트에서 하면 현재 쪽 20건 안에서만 줄이 선다.** 2쪽의 3시간 뒤 마감이 1쪽 뒤에 묻히는데 화면은 멀쩡해 보인다. `-574` 가 요청 중인 `sort` 파라미터가 있어야 하고, 그래서 `-574` 로 넘겼다 (사용자 결정, 2026-09-14).
  - 곁들여: BE 가 마감임박순으로 정렬해 주면 **"HOT 맨 위"는 저절로 된다.** 지금 HOT 기준이 "OPEN 중 마감이 가장 가까운 1건" 이라 정렬 1번째가 곧 HOT 이다
- **NEW 태그** — 보류 (사용자 결정, 2026-09-14)
- **카드 전체를 상세 링크로** — 별도 티켓. 카드 안에 링크가 3개(제목 + 선택지 칸 2개)라 감쌀 수 없고, stretched-link 로 풀어야 한다

## 6. 작업 중 발견한 것 (보고만 한다)

`develop` 을 방금 당겨 보니 **BE 공개 목록 API 가 바뀌어 있다** (`c2b72fc`, S15P21A503-554).

1. **`@Public()` → `@OptionalAuth()`.** 이제 **만료·위조 토큰을 실어 보내면 401** 이다. 전에는 헤더를 아예 안 읽어서 익명 처리였다.
   - `.claude/CLAUDE.md` 에 적어 둔 "목록 조회는 세션 없이도 200" 은 **여전히 유효하다** — 토큰을 안 보내면 그대로 200 이다. 바뀐 것은 *깨진 토큰을 보냈을 때* 다.
   - ⚠️ 다만 **세션이 만료된 사용자가 `/events` 를 열면 목록이 통째로 오류 화면**이 된다. FE 에 전역 401 처리가 없어 `toErrorView` 의 일반 문구가 뜬다. **이 티켓 범위가 아니지만 실사용에서 바로 만나는 경로다.**
2. **응답에 `myBetPlaced` 가 추가됐다** — 로그인 시 `true`/`false`, 비로그인 시 `null`. 카드의 `베팅 완료` 칩이 읽을 값이다.
   - FE 파서는 모르는 필드를 조용히 버리므로 **깨지지 않는다.** 화면에 안 쓰일 뿐이다.

둘 다 별도 티켓감이다. 이 계획서에서는 건드리지 않는다.

## 7. 열린 질문 — **모두 결정됨 (2026-09-14)**

| | 결정 |
|---|---|
| 7-1 목업 데이터 | **질문 자체가 무효.** 목업은 7건이 아니라 **42건**이고 3쪽이 나온다 (§3-4). 내가 `...pastEvents()` 를 놓치고 셌다. B(씨앗 늘리기)로 결정됐었으나 할 일이 없다 |
| 7-2 상단 문구 | **제거** — 그 자리에 `-574` 검색바가 들어온다 (§3-3) |

기록 목적으로 아래 원문을 남긴다. **7-1 의 전제(7건)는 틀렸다.**

### 7-1. 🔴 목업으로는 쪽 이동을 눈으로 볼 수 없다

`.env` 가 `VITE_BETTING_EVENTS_ADAPTER=mock` 인데 **`MOCK_EVENTS` 가 7건뿐**이다. `size=20` 이면 `totalPages = 1` 이라 **쪽 이동 UI 자체가 안 뜬다.** §4 의 4~7번을 돌릴 수 없다.

(스크린샷에 `최신 이벤트 20개` 가 찍혀 있던 건 그때 `http` 로 붙어 있었다는 뜻이다.)

선택지:

| | 방법 | 대가 |
|---|---|---|
| **A** | 검증 동안만 `http` 로 바꿔 로컬 BE 로 확인 | BE·DB 를 띄워야 한다. 실제 응답으로 보는 게 가장 정확 |
| **B** | `MOCK_EVENTS` 를 25건 안팎으로 늘린다 | 목업 씨앗이 커진다. 다른 화면(상세·베팅 예상 수령액)이 같은 씨앗을 보므로 영향 확인 필요 |
| **C** | 검증 동안만 `PUBLIC_PAGE_SIZE` 를 3으로 낮췄다 되돌린다 | 제일 싸지만 **되돌리는 걸 잊으면 그대로 머지된다** |

**A를 권합니다.** BE 가 방금 목록 API 를 바꿨으니(§6) 어차피 한 번 붙여 보는 게 좋고, `myBetPlaced` 가 실제로 오는지도 같이 확인됩니다. 로컬 BE 기동이 어려우면 B 로 갑니다.

### 7-2. 상단 문구를 뭐라고 쓸까

현재: `최신 이벤트 20개`. `totalElements` 기준으로 바꾸면 숫자의 의미가 달라지므로 문구도 같이 봐야 합니다.

- `전체 이벤트 47개` — 사실 그대로
- `전체 47개 중 21-40번째` — 위치까지. 쪽 표시(`2 / 3 쪽`)와 겹칩니다

**`전체 이벤트 47개` 를 권합니다.** 위치는 아래 쪽 표시가 이미 말합니다.

---

> ⛔ 여기서 멈춥니다. §7 의 두 질문에 답을 받고 코드를 시작합니다.
