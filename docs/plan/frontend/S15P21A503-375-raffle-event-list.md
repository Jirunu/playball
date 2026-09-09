# S15P21A503-375 — 응모 이벤트 목록 화면 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-375](https://ssafy.atlassian.net/browse/S15P21A503-375) |
| 유형 · 우선순위 · SP | 작업 · Medium · 3 |
| 상위 에픽 | [S15P21A503-99](https://ssafy.atlassian.net/browse/S15P21A503-99) `[DEV] 2.1 사용자가 현재 열려 있는 응모 이벤트를 조회한다` |
| 스토리 링크 | `implements` [S15P21A503-143](https://ssafy.atlassian.net/browse/S15P21A503-143) `Slice 2.1.1 응모 이벤트 목록을 조회한다` |
| 선행 | `is blocked by` [S15P21A503-373](https://ssafy.atlassian.net/browse/S15P21A503-373) — **완료·머지됨** |
| 담당 · 상태 | 조은진 · `진행 중` (원담당 이현우에게서 인계) |
| 브랜치 | `feature/S15P21A503-375-raffle-event-list` (`develop` `e765115` 기준) |

**완료 기준 (티켓)**

> - 목업 4종이 각각 의도한 상태로 그려진다
> - 비로그인·로그인 두 상태를 눈으로 확인한다
> - 로딩·오류·빈 목록 세 경로가 모두 화면을 만든다
> - `pnpm --filter fe typecheck` · `lint` 통과. `routes.tsx` 를 건드렸으므로 `pnpm fe:build` 까지 돌린다

---

## 1. 왜 이 작업이 필요한가

헤더에 "응모 이벤트" 링크가 이미 있고([`AppHeader.tsx`](../../../fe/src/app/components/AppHeader.tsx)),
누르면 `<ComingSoon title="응모 이벤트" />` 자리표시가 뜬다. `-396` 이 링크와 라우트 자리를
먼저 잡아 둔 결과다. 이 티켓은 **경로를 새로 만드는 것이 아니라 그 자리표시를 실제 화면으로
교체한다.**

`-373` 이 머지되면서 어댑터·타입·목업이 전부 들어왔다. 화면을 올릴 조건이 갖춰졌고,
이 화면이 없으면 응모 흐름 전체(상세 `-376` · 투입 `-377` · 결과 `-380`)에 들어가는
입구가 없다.

## 2. 현재 상태

### 있는 것 (`-373` 산출물, `develop` 에 머지됨)

```
fe/src/features/raffle-events/
├── index.ts                              배럴 — feature 밖에서는 여기만 import
├── model/types.ts                        RaffleEvent · RaffleEventsPage · RafflePrize …
├── api/raffleEventsApi.ts                런타임 검증 + 도메인 매핑
└── adapters/
    ├── raffleEventsAdapterPort.ts        getAll · getOne · getResult · createEntry
    ├── raffleEventsAdapter.ts            env 분기 싱글턴
    ├── httpRaffleEventsAdapter.ts
    └── mockRaffleEventsAdapter.ts        픽스처 4종
```

목업 픽스처 4종 — 이 화면이 그려야 할 네 가지다.

| id | 제목 | 저장값 | `status` (판정) | 시각 |
|---|---|---|---|---|
| 12 | 9월 KBO 구단 굿즈 세트 응모 | `OPEN` | `OPEN` | 진행 중 |
| 11 | 10월 잠실 직관 티켓 응모 | `OPEN` | **`OPEN`** | **아직 시작 전** (`opensAt` 이 +2일) |
| 10 | 8월 사인볼 응모 | `OPEN` | `CLOSED` | 마감·추첨 전 |
| 9 | 8월 잠실 시즌권 응모 | `DRAWN` | `DRAWN` | 추첨 완료 |

### 없는 것

- `components/` 디렉터리 자체가 없다. 이 티켓이 처음 만든다.
- `RaffleStatusChip` — 상세(`-376`)·결과(`-380`)가 이 파일을 기다린다.
- 상세 화면과 `raffleDetail` 라우트 상수 (`-376` 소관, 아직 없음) → **§7 Q1**

### 막고 있는 것 — 착수 전에 먼저 해결해야 한다

`fe/.env` 에 `VITE_RAFFLE_EVENTS_ADAPTER` 가 없다. `raffleEventsAdapter.ts` 는 기본값 없이
throw 하므로 **지금 `pnpm fe:dev` 를 띄우면 앱이 로드되지 않는다.** `fe/.env.example:18` 에
`VITE_RAFFLE_EVENTS_ADAPTER=mock` 이 추가돼 있으니 로컬 `fe/.env` 에 같은 줄을 넣어야 한다.
(`.env` 는 gitignore라 커밋 대상이 아니다 → **§7 Q3**)

## 3. 무엇을 할 것인가

### 3-1. `fe/src/features/raffle-events/components/RaffleStatusChip.tsx` (신규)

[`BettingEventStatusChip.tsx`](../../../fe/src/features/betting-events/components/BettingEventStatusChip.tsx)
와 같은 모양. `Record<RaffleEventStatus, string>` 두 개(라벨·스타일)와 `span` 하나.

| status | 라벨 | 토큰 |
|---|---|---|
| `OPEN` | 진행 중 | `bg-info-bg text-info` |
| `CLOSED` | 마감 | `bg-n-50 text-n-500` |
| `DRAWN` | 추첨 완료 | `bg-success-bg text-success` |

`rounded-full px-3 py-1 text-body-sm font-medium`. 색만으로 상태를 전달하지 않도록 텍스트를
병기한다. 베팅 칩을 재사용하지 않는다 — 그쪽은 `BettingEventStatus`(4값)에 묶여 있다.

### 3-2. `fe/src/features/raffle-events/lib/formatMileage.ts` (신규)

`BigInt(value).toLocaleString('ko-KR')` 두 줄. feature 를 넘어 import 하지 않는 판단을 따른다.
**이것이 같은 함수의 다섯 번째 사본이다**(`bets` · `claims` · `point-withdrawal` · `mileage`).
[`features/mileage/lib/formatMileage.ts`](../../../fe/src/features/mileage/lib/formatMileage.ts)
주석이 "네 번째가 생겼다는 사실은 별도 chore 로 남긴다" 고 적어 뒀다 — 그 주석을 다섯 번째로
갱신만 하고, 공용으로 빼는 것은 이 티켓 범위가 아니다.

### 3-3. `fe/src/features/raffle-events/components/RaffleCard.tsx` (신규)

[`BettingEventCard.tsx`](../../../fe/src/features/betting-events/components/BettingEventCard.tsx)
구조를 따른다. `article` + 제목 + 칩 + `dl` 메타.

- 카드: `rounded-lg border border-n-100 bg-n-0 p-6`
- 상품명 `text-h3` (navy) · 보조 정보 `text-body-sm text-n-400`
- 기준 마일리지 · 총 엔트리 `text-metric-sm tabular-nums`
- `myEntries` 는 **`null` 이면 그 영역을 렌더하지 않는다.** `?? 0` 을 쓰지 않는다 —
  `null` 은 비로그인, `0` 은 로그인했고 안 넣음이다
- 날짜는 `Intl.DateTimeFormat('ko-KR')` — `BettingEventCard` 의 `formatDate` 와 같은 형태
- 상품 이미지(`prize.imageUrl`)는 목업 4종이 전부 `null` 이다. 자리를 비우고 레이아웃이
  깨지지 않는 것만 확인한다

### 3-4. `fe/src/features/raffle-events/components/RaffleListPage.tsx` (신규)

[`PublicEventList.tsx`](../../../fe/src/features/betting-events/components/PublicEventList.tsx)
의 상태 4종(로딩 · 오류+재시도 · 빈 목록 · 목록) 구조를 그대로 따른다.

```
useEffect → AbortController → raffleEventsAdapter.getAll({ page: 1, size: 20 }, signal)
  .then(setResult)
  .catch(AbortError 는 무시, 나머지는 toErrorView)
```

- 상단 보유 마일리지 요약 카드 — `myMileageBalance` 가 `null`(비로그인)이면 **카드 자체를
  렌더하지 않는다.** `text-metric-md tabular-nums`
- 라임(`#E2FA4B`)은 화면당 한 곳 → 이 요약 카드에만
- `aria-live="polite"` 로 로딩·오류 영역을 감싼다 (`PublicEventList` 와 동일)

### 3-5. `fe/src/features/raffle-events/index.ts` (수정)

`RaffleListPage` 를 export 에 추가한다. `routes.tsx` 가 feature 밖이라 배럴을 거쳐야 한다.
`RaffleCard` · `RaffleStatusChip` 은 내지 않는다 — 상세·결과 화면은 같은 feature 안이라
직접 import 한다.

### 3-6. `fe/src/app/routes.tsx` (수정)

`ROUTE_PATHS.raffles` 의 `<ComingSoon title="응모 이벤트" />` 를 `<RaffleListPage />` 로 교체.
가드를 씌우지 않는다. `ComingSoon` import 는 **지우지 않는다** — `/admin/raffles` 가 아직 쓴다.

### 3-7. 페이지네이션은 만들지 않는다 (판단)

티켓은 `PublicEventList.tsx` 를 "목록·페이지네이션 패턴" 출처로 적었지만, **그 파일에
페이지네이션이 없다.** `getFirstPage()` 로 1쪽만 가져와 그대로 그린다. 응모 포트는
`getAll({page, size})` 라 화면이 값을 정해야 해서, `page: 1 · size: 20` 상수로 고정하고
UI 를 만들지 않는다. 기존 목록 화면과 같은 수준을 유지하는 쪽을 택했다 — 필요해지면
두 화면을 함께 고치는 별도 티켓이 맞다. (티켓 설명의 "페이지네이션" 문구는 사실과 다르므로
결과 문서에 적는다.)

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 목업 4종 렌더 | `pnpm fe:dev` → `/raffles`. 12=진행 중 · 11=진행 중(+시작 전 표시, §7 Q2) · 10=마감 · 9=추첨 완료 |
| 2. 비로그인 | 로그아웃 상태로 `/raffles`. 200 으로 목록이 뜨고, 요약 카드와 `내 엔트리` 가 **안 보인다** |
| 3. 로그인 | 로그인 후 같은 화면. 요약 카드에 잔액, 10·9 카드에 내 엔트리 4·5 가 보인다 |
| 4. 로딩 | 목업 `LATENCY_MS = 200` 구간에 "불러오는 중…" 이 뜬다 |
| 5. 빈 목록 | 목업이 빈 결과를 낼 방법이 없다 → `seedRows()` 를 일시적으로 `[]` 로 두고 확인 후 **되돌린다** |
| 6. 오류 + 재시도 | 목업에 오류 주입 수단이 없다 → `VITE_RAFFLE_EVENTS_ADAPTER=http` + 백엔드 미기동으로 확인 |
| 7. 키보드 | Tab 으로 카드 링크에 포커스가 가고 링이 보인다 |
| 8. 정적 검사 | MR 직전 **한 번씩** — `pnpm lint` · `pnpm typecheck` · `pnpm fe:build` |

> 5·6번은 코드를 잠깐 건드려야 확인된다. 되돌린 것을 `git status` 로 확인하고, 확인 방법
> 자체를 결과 문서에 남긴다.

## 5. 하지 않을 것

- 필터 · 검색 · 정렬 (최신순 고정, `status` 쿼리는 관리자 화면 몫)
- 페이지네이션 UI (§3-7)
- `AuthRouteGuard` — 비로그인 200 이 이 슬라이스의 조건이다
- 401 전역 리다이렉트 — 만료 토큰이면 목록을 비우지 말고 로그인 안내로 잇는다
- `ComingSoon.tsx` 삭제 (`/admin/raffles` 가 아직 쓴다. `-383` 이 마지막 참조를 없앤다)
- `formatMileage` 를 공용으로 승격 (별도 chore)
- 이 feature 에 잔액 상태를 새로 만드는 것 — 잔액 정본은 `GET /me`, 목록의
  `myMileageBalance` 는 이 화면용 스냅샷이다
- 상세 화면 본체 (`-376`)
- 워크트리에 남아 있는 `contracts/deployments/31337.json` 변경 — 이 티켓과 무관하다.
  커밋에 담지 않는다

## 6. 예상 커밋

1. `feat: [S15P21A503-375] 응모 상태 칩과 카드 컴포넌트 추가`
2. `feat: [S15P21A503-375] 응모 이벤트 목록 화면 구현`
3. `docs: [S15P21A503-375] 계획서·결과 문서`

## 7. 열린 질문 — 착수 전에 답이 필요하다

> **결정 (2026-09-09, 사용자 확인)** — Q1 은 **C 안**(상수·헬퍼·링크를 만들고 `/raffles/:id`
> 를 `ComingSoon` 자리표시로 등록), Q2 는 **`BettingEventCard` 방식**(칩은 서버 `status`
> 그대로, 라벨을 한 줄 덧붙임), Q3 은 **허락받아 `fe/.env` 에 키를 추가**했다.
> 구현 결과는 [결과 문서](../../result/frontend/S15P21A503-375-raffle-event-list.md)에 있다.

### Q1. 카드에서 상세로 가는 링크를 이 티켓에서 만드는가 ⚠️ **가장 중요**

완료 기준에 "**상세로 이동한다**" 가 있는데, 같은 티켓이 "`routePaths.ts` 에 상수를
추가하지 않는다" 고도 적었다. 그리고 `raffleDetail` 상수·화면은 `-376` 소관이라 **아직
없다.** 셋을 동시에 만족시킬 수 없다.

| 안 | 내용 | 대가 |
|---|---|---|
| **A** | 카드에 링크를 걸지 않는다. `-376` 이 나중에 링크를 붙인다 | 완료 기준 한 줄을 못 채운다 |
| **B** | `raffleDetail` 상수·헬퍼·링크를 만들고 라우트는 등록하지 않는다 | 클릭하면 빈 화면이 뜬다. 가장 나쁘다 |
| **C** ✅ | 상수·헬퍼·링크를 만들고, `routes.tsx` 에 `/raffles/:id` 를 **`ComingSoon` 자리표시로 등록**한다. `-376` 이 실제 화면으로 교체한다 | `routes.tsx` 에 자리표시가 한 줄 더 늘어난다 |

**C 안을 제안한다.** 이유는 두 가지다. ① `-396` 이 목록에 대해 정확히 이 방법을 썼고
(`raffles` 상수 + `ComingSoon` 라우트), 지금 이 티켓이 그 자리표시를 교체하는 중이다 —
같은 패턴이 한 바퀴 더 도는 것뿐이다. ② `-376` 티켓 본문의 근거가 "**링크를 만드는 티켓이
상수도 만든다**" 인데, 담당이 옮겨오면서 링크를 만드는 티켓이 375 가 됐다. 근거가 그대로
375 를 가리킨다.

C 를 택하면 `-376` 설명의 "`routePaths.ts` 에 `raffleDetail` 을 추가한다" 항목을 "자리표시
라우트를 실제 화면으로 교체한다" 로 고쳐 둔다.

### Q2. "시작 전" 을 목록에서 어떻게 보여주는가

픽스처 11 은 `opensAt` 이 이틀 뒤인데 `status` 는 `OPEN` 으로 온다. 백엔드 판정에 `opensAt`
이 들어가지 않아서고, `model/types.ts` 주석이 "시작 여부는 **화면이 `opensAt` 을 현재 시각과
비교해서** 판단해야 한다" 고 못 박아 뒀다. 그런데 이 티켓에는 "🔴 프론트가 자기 시계로
상태를 뒤집지 않는다" 가 있다. 그대로 두면 **12번과 11번이 똑같이 "진행 중" 으로 보이고**,
완료 기준의 "목업 4종이 각각 의도한 상태로 그려진다" 를 못 채운다.

**제안: 칩은 서버 `status` 그대로 두고(뒤집지 않는다), 카드에 별도 라벨을 한 줄 더 둔다.**
`BettingEventCard` 가 이미 같은 방법을 쓴다 — 칩은 서버 상태, 그 아래 `isJoinable()` 로
계산한 "참가 가능" 라벨을 따로 붙인다. 응모에서는 `opensAt > now` 일 때 "9월 11일 오픈"
같은 라벨을 칩 아래에 붙이면, 규칙을 어기지 않으면서 4종이 구분된다.

### Q3. 로컬 `fe/.env` 에 키를 추가해도 되는가

`VITE_RAFFLE_EVENTS_ADAPTER=mock` 한 줄이 없으면 앱이 뜨지 않아 §4 검증을 하나도 못 한다.
값은 비밀이 아니고 `.env.example` 에 그대로 공개돼 있지만, `.env` 는 손대기 전에 확인받는
편이 낫다고 판단했다. **허락하면 그 한 줄만 추가하고, 아니면 직접 넣어 달라.**
