# S15P21A503-375 — 응모 이벤트 목록 화면 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-375](https://ssafy.atlassian.net/browse/S15P21A503-375) |
| 계획서 | [`docs/plan/frontend/S15P21A503-375-raffle-event-list.md`](../../plan/frontend/S15P21A503-375-raffle-event-list.md) |
| 브랜치 | `feature/S15P21A503-375-raffle-event-list` (`develop` `e765115` 기준) |
| 담당 | 조은진 (원담당 이현우에게서 인계) |

**한 줄 결과** — `/raffles` 의 `ComingSoon` 자리표시가 실제 목록 화면으로 바뀌었다.
목업 4종이 서로 다른 상태로 그려지고, 카드에서 상세로 이동하는 링크와 그 자리표시 라우트까지
함께 넣었다.

---

## 0. 개념 정리

이 문서에 계속 나오는 세 가지부터 잡는다.

**응모(raffle)** 는 예측(betting)과 다른 도메인이다. 맞히는 것이 아니라 추첨으로 뽑히고,
쓰는 화폐도 포인트가 아니라 **마일리지**다. 마일리지는 충전으로 생기지 않고 예측 이벤트
정산 때 적립된다.

**엔트리(entry)** 는 응모권 한 장이다. `1엔트리 = entryPrice 마일리지` 이고, 한 사람이
여러 장 넣을 수 있다. 카드의 "총 엔트리" 는 참여자 수가 아니라 장수의 합이다.

**어댑터(adapter)** 는 화면과 서버 사이의 경계다. 화면은 `fetch` 를 직접 부르지 않고
`raffleEventsAdapter` 싱글턴만 부르며, 그 싱글턴이 env 값에 따라 목업 또는 HTTP 구현으로
갈린다. 이 티켓은 전부 목업으로 확인했다.

## 1. 구조 — 무엇이 어디에 생겼나

```
fe/src/
├── app/
│   ├── routePaths.ts                          (수정) raffleDetail 상수 + raffleDetailPath()
│   └── routes.tsx                             (수정) /raffles 실제 화면 · /raffles/:id 자리표시
└── features/raffle-events/
    ├── index.ts                               (수정) RaffleListPage 를 배럴에 추가
    ├── components/                            ← 신규 디렉터리
    │   ├── RaffleListPage.tsx                 목록 화면 (라우트가 붙는 곳)
    │   ├── RaffleCard.tsx                     카드 한 장
    │   └── RaffleStatusChip.tsx               상태 칩 (-376 · -380 이 함께 쓴다)
    ├── lib/                                   ← 신규 디렉터리
    │   └── formatMileage.ts                   천 단위 표시
    ├── model/ · api/ · adapters/              (기존, -373 산출물 — 건드리지 않음)
```

화면이 데이터를 받는 경로는 한 줄이다.

```
RaffleListPage
  └─ raffleEventsAdapter.getAll({ page: 1, size: 20 }, signal)
       └─ MockRaffleEventsAdapter (VITE_RAFFLE_EVENTS_ADAPTER=mock)
            └─ 픽스처 4종 → parseRaffleEventsPage → RaffleEventsPage
```

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `RaffleStatusChip.tsx` (신규)

`Record<RaffleEventStatus, string>` 두 개(라벨·스타일)와 `span` 하나. 예측 이벤트 칩과
**같은 토큰**을 쓴다: 진행 중 `bg-info-bg text-info` / 마감 `bg-n-50 text-n-500` /
추첨 완료 `bg-success-bg text-success`.

기존 `BettingEventStatusChip` 을 재사용하지 않은 이유는 그쪽이 `BettingEventStatus`(4값,
`SETTLED`·`CANCELLED` 포함)에 묶여 있어 `DRAWN` 을 표현할 수 없기 때문이다. 티켓이 미리
지시한 판단이고 그대로 따랐다.

상세(`-376`)와 결과(`-380`) 화면이 이 파일을 그대로 쓴다.

### 2-2. `RaffleCard.tsx` (신규) — 이 티켓에서 가장 손이 많이 간 곳

`BettingEventCard` 구조를 따랐다. 카드 전체가 `Link` 이고 포커스 링은 바깥 `Link` 가 받는다.

**"시작 전" 을 어떻게 보여줬는가.** 서버 `status` 판정에 `opensAt` 이 들어가지 않아서
**아직 열리지 않은 이벤트도 `OPEN` 으로 온다**(`model/types.ts` 주석이 명시). 그대로 두면
목업 12번(진행 중)과 11번(이틀 뒤 오픈)이 똑같이 "진행 중" 으로 보여, 완료 기준의
"목업 4종이 각각 의도한 상태로 그려진다" 를 못 채운다.

한편 티켓에는 "🔴 프론트가 자기 시계로 상태를 뒤집지 않는다" 가 있다. 둘을 동시에 지키려고
**칩은 서버 값 그대로 두고, 라벨을 한 줄 덧붙였다.**

```tsx
function isBeforeOpen(event: RaffleEvent): boolean {
  if (event.status !== 'OPEN') return false
  const opensAt = new Date(event.opensAt).getTime()
  return !Number.isNaN(opensAt) && opensAt > Date.now()
}
```

`BettingEventCard` 가 이미 같은 방법을 쓴다 — 칩은 서버 상태, 그 아래 `isJoinable()` 로
계산한 "참가 가능" 라벨을 따로 붙인다. 새 패턴을 만든 것이 아니라 있는 패턴을 따라갔다.

**`myEntries` 는 `null` 이면 그 줄을 그리지 않는다.** `?? 0` 을 쓰지 않았다 — `null` 은
비로그인이고 `0` 은 로그인했지만 안 넣은 상태다. 뭉개면 비로그인 사용자에게 "0개 넣었다"
고 말하게 된다.

**제목에 `event.title` 을 넣었다.** 디자인 항목은 "상품명 h3" 라고 적혀 있지만, 데이터
모델에서 카드의 정체성이자 링크 텍스트가 되는 것은 `title`("9월 KBO 구단 굿즈 세트 응모")
이고 `prize.name`("KBO 구단 굿즈 세트")은 그 안에 이미 들어 있다. 상품명은 바로 아래 줄에
당첨 인원과 함께 뒀다. 정보가 빠지지는 않았지만 **해석이 들어간 부분이라 여기 적어 둔다.**

### 2-3. `RaffleListPage.tsx` (신규)

`PublicEventList` 의 상태 4종(로딩 · 오류+재시도 · 빈 목록 · 목록) 구조를 그대로 옮겼다.
`AbortController` 로 정리하고 `AbortError` 는 무시한다.

보유 마일리지 요약 카드는 `myMileageBalance !== null` 일 때만 렌더한다. 라임(`bg-lime`)은
화면에서 이 카드 하나에만 썼다.

`page: 1 · size: 20` 을 상수로 고정하고 쪽 이동 UI 는 만들지 않았다 (§4 참고).

### 2-4. `formatMileage.ts` (신규)

`BigInt(value).toLocaleString('ko-KR')` 두 줄. feature 를 넘어 import 하지 않는 판단을 따라
사본을 하나 더 뒀다.

### 2-5. `routePaths.ts` (수정)

```ts
raffleDetail: '/raffles/:id',
// …
export function raffleDetailPath(id: string): string {
  return ROUTE_PATHS.raffleDetail.replace(':id', encodeURIComponent(id))
}
```

원래 이 상수는 `-376`(상세 화면) 몫이었다. 근거가 "**링크를 만드는 티켓이 상수도 만든다**"
였는데, 담당이 옮겨오면서 링크를 만드는 티켓이 375 가 됐다. 기존 주석의 "상세는 가리키는
링크가 없어 두지 않는다" 문장도 함께 갱신했다.

### 2-6. `routes.tsx` (수정)

```tsx
<Route path={ROUTE_PATHS.raffles} element={<RaffleListPage />} />
<Route path={ROUTE_PATHS.raffleDetail} element={<ComingSoon title="응모 이벤트 상세" />} />
```

카드가 상세를 가리키는데 화면이 없으면 클릭했을 때 빈 화면이 뜬다. 그래서 **`-396` 이
목록에 대해 썼던 방법을 상세에 한 번 더 적용했다** — 자리표시 라우트를 먼저 걸고, `-376` 이
실제 화면으로 교체한다. 이 티켓이 지금 목록 자리표시를 교체하고 있으니 같은 패턴이 한 바퀴
더 도는 셈이다.

`ComingSoon` import 는 지우지 않았다. `/admin/raffles` 와 이 새 자리표시가 아직 쓴다.

## 3. 검증 결과

`pnpm --filter fe dev` + 브라우저 육안 확인. 목업 어댑터 기준이다.

| 항목 | 결과 |
|---|---|
| 목업 4종 구분 | ✅ 12=`진행 중` · 11=`진행 중` + "2026. 9. 11. 오후 3:40 오픈" · 10=`마감` · 9=`추첨 완료` |
| 비로그인 | ✅ 200 으로 목록이 뜨고 마일리지 요약 카드와 "내 엔트리" 가 렌더되지 않음 |
| 로딩 | ✅ "불러오는 중…" |
| 빈 목록 | ✅ `PAGE` 를 잠시 `2` 로 두어 확인 ("현재 열려 있는 응모 이벤트가 없습니다") → **되돌림** |
| 오류 + 재시도 | ✅ `VITE_RAFFLE_EVENTS_ADAPTER=http` + 백엔드 미기동 → "서버에 연결할 수 없습니다" + 재시도 버튼이 다시 로딩으로 전환 → **env 되돌림** |
| 키보드 | ✅ Tab 으로 카드 전체에 포커스가 가고 navy 링이 보인다 |
| `pnpm --filter fe lint` | ✅ 통과 (oxlint) |
| `pnpm --filter fe typecheck` | ✅ 통과 (`tsc -b`) |
| `pnpm fe:build` | ✅ 통과 (351 modules, 1.18s) |
| `pnpm lint` (루트) | ✅ 통과. **단 fe 를 포함하지 않는다** — §5 참고 |

**로그인 상태 육안 확인은 하지 못했다.** 이유와 확인 방법은 §4 에 적었다.

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 로그인 상태 육안 확인 (완료 기준 미충족)

완료 기준의 "비로그인·로그인 두 상태를 눈으로 확인한다" 중 **로그인 쪽을 못 채웠다.**
목업 계정으로 로그인하려면 비밀번호를 입력해야 하는데, 에이전트가 인증 목적으로 비밀번호를
입력하지 않는 제약에 걸렸다. 코드 경로 자체(요약 카드 · 내 엔트리 렌더 조건)는 비로그인
쪽에서 반대 분기로 확인했지만, 화면을 눈으로 본 것은 아니다.

**확인 방법** — 개발 서버가 떠 있는 상태에서

1. `fe/.env` 의 `VITE_AUTH_ADAPTER` 를 `mock` 으로 둔다 (지금 그렇게 되어 있다)
2. `/login` 에서 목업 계정으로 로그인한다 (`mockAuthAdapter.ts` 상단 `MOCK_USERS` 참고,
   `yebin` 의 마일리지가 `1200` 이라 확인에 적당하다)
3. `/raffles` 에서 ① 상단 라임 요약 카드에 `1,200 M` ② 10번·9번 카드의 "내 엔트리" 4·5
   ③ 12번·11번에는 "내 엔트리 0" 이 보이는지 확인한다
4. 확인 후 `VITE_AUTH_ADAPTER` 를 **`http` 로 되돌린다**

### 4-2. 응모 목업의 로그인 판정이 mock auth 에 묶여 있다 (`-373` 에서 넘어온 제약)

`MockRaffleEventsAdapter` 는 `readMileageBalance()` 로 로그인 여부를 판단하는데, 그 함수는
`findMockUserByAccessToken()`(mock auth 원장)을 읽는다. 그래서 **`VITE_AUTH_ADAPTER=http`
이면 실제로 로그인해도 응모 목록은 계속 비로그인으로 보인다.**

목업끼리 짝을 맞춰야 한다는 뜻이고, 잘못된 동작은 아니다. 다만 `-376`·`-377` 을 목업으로
확인할 때도 같은 제약이 걸리므로 미리 적어 둔다.

### 4-3. 페이지네이션 UI 없음

티켓은 `PublicEventList.tsx` 를 "목록·페이지네이션 패턴" 출처로 적었지만 **그 파일에
페이지네이션이 없다**(`getFirstPage()` 로 1쪽만 그린다). 응모 포트는 `getAll({page, size})`
라 값을 화면이 정해야 해서 `1 · 20` 으로 고정했다.

목업이 4건이라 지금은 문제가 없지만, **실서버에 21건 이상 쌓이면 21번째부터 화면에서
사라진다.** 예측 이벤트 목록도 같은 상태라 이 화면만 고치는 것은 맞지 않다고 보고 범위 밖에
뒀다. 두 화면을 함께 다루는 별도 티켓이 필요하다.

### 4-4. 보고만 하고 고치지 않은 것

- **루트 `pnpm lint` 가 fe 를 검사하지 않는다.** `pnpm generate && pnpm --filter be --filter
  @app/shared lint` 라서 프론트는 `pnpm --filter fe lint` 로 따로 돌려야 한다.
  루트 `CLAUDE.md` §5 표는 `pnpm lint` 를 "린트" 라고만 적어 두어 오해할 여지가 있다.
  (루트 `pnpm typecheck` 는 `pnpm -r typecheck` 라 fe 를 포함한다.)
- **`formatMileage` 와 같은 두 줄이 이미 7곳에 있다** — `auth` · `bets` · `betting-events` ·
  `claims` · `mileage` · `point-charge` · `point-withdrawal`, 그리고 이 티켓이 8번째다.
  `features/mileage/lib/formatMileage.ts` 주석은 "네 곳" 이라고 적고 있어 이미 실제와 다르다.
  내 변경 때문에 생긴 차이가 아니라 그대로 두었다. 공용으로 뺄지 판단하는 chore 가 필요하다.
- 워크트리의 `contracts/deployments/31337.json` 수정은 이 티켓과 무관해 커밋에 담지 않았다.

### 4-5. `-376` 담당자에게 전달할 것

- `raffleDetail` 상수와 `raffleDetailPath()` 는 **이미 있다.** 다시 만들지 않는다.
- `routes.tsx` 의 `/raffles/:id` 자리표시를 `RaffleDetailPage` 로 **교체**하면 된다.
- `RaffleStatusChip` 은 `features/raffle-events/components/` 에 있다. 같은 feature 안이라
  배럴을 거치지 않고 직접 import 한다.
