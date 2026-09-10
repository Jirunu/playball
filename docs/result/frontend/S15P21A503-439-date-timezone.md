# S15P21A503-439 — 날짜 표시 타임존을 KST로 통일 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-439](https://ssafy.atlassian.net/browse/S15P21A503-439) `[FE] 날짜 표시 타임존을 KST로 통일` |
| 계획서 | [`docs/plan/frontend/S15P21A503-433-fe-full-audit-plan.md`](../../plan/frontend/S15P21A503-433-fe-full-audit-plan.md) §2-2 · §3-2 `XCT-06` |
| 브랜치 | `fix/S15P21A503-439-date-timezone` (`develop` `4dd737f` 기준) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |

**한 줄 결과** — **B안을 택했다.** `fe/src/app/datetime.ts` 한 곳이 타임존을 정하고
화면 12벌이 그것을 쓴다. 날짜 포맷터 12벌과 `formatDate` 10벌이 사라졌고(**순증 47줄 ·
순감 152줄**), 같은 이벤트의 마감이 목록과 상세에서 다르게 보일 수 있던 경로가 없어졌다.

---

## 0. 무엇이 문제였는가

날짜 포맷터가 **13벌**이었고(감사가 센 12벌 + `auth` 1벌), 그중 **`Asia/Seoul` 을 고정한
것은 셋뿐**이었다. 나머지는 브라우저 로컬 타임존으로 렌더했다.

| 화면 | 타임존 | 같은 값을 보여주는가 |
|---|---|---|
| `BettingEventCard` (목록) | **브라우저 로컬** | ❌ |
| `PublicEventDetail` (상세) | `Asia/Seoul` | ❌ |

둘 다 `event.displayClosesAt` 을 그린다. **사용자 브라우저가 KST 가 아니면 같은 경기의
베팅 마감이 목록과 상세에서 다른 시각으로 보인다.** 마감을 잘못 안내하는 것이라 🟠 다.

---

## 1. A안과 B안 — 무엇을 왜 골랐는가

계획서는 이 항목을 🟠 로, **중복 제거(12벌 통합)는 🟡** 로 나눠 두었다. 그래서 선택지가
갈렸다.

| | **A안** 각 파일에 `timeZone` 한 줄 | **B안** 공용 유틸 (**택함**) |
|---|---|---|
| 고치는 파일 | 10 | 13 + 새 파일 1 |
| 🟠 해결 | ✅ 오늘은 | ✅ **구조적으로** |
| 🟡(중복) | 그대로 12벌 | 함께 해결 |
| 재발 | **가능하다** — 14번째 포맷터가 `timeZone` 을 빠뜨리면 같은 버그다 | 새 포맷터를 만들 이유가 없다 |
| 되돌리기 | 쉽다 | `app/` 에 모듈 하나가 남는다 |

### 왜 B인가 — 세 가지

**(1) 이 결함은 "복제" 그 자체다.** `XCT-06` 은 옵션 하나를 빠뜨려서 생긴 것이 아니라
**같은 함수가 12벌로 갈라져 있어서** 생겼다. A안은 오늘의 증상만 지운다. 내일 열네 번째
화면이 `Intl.DateTimeFormat` 을 새로 만들면 같은 감사 항목이 다시 올라온다 —
**이미 그렇게 자라났다**(`RaffleEntryPage.tsx:37-41` 에 *"이 feature 안에서 세 번째 사본"*
이라는 주석이 붙어 있었다. 사본이 늘고 있다는 것을 알면서도 못 막았다).

**(2) 통합 비용이 거의 없었다.** 13벌의 옵션이 **문자 단위로 같았다** —
`ko-KR` · `dateStyle: 'medium'` · `timeStyle: 'short'`. `formatDate` 래퍼 10벌은 본문이
byte 단위로 같았다(감사 §2-2 가 md5 로 확인해 둔 그대로다). **variant 를 설계할 필요가
없었다.** 인자 하나(`invalidFallback`)면 남은 차이가 다 흡수됐다.

> 이것이 판단을 바꾼 사실이다. 옵션이 화면마다 달랐다면 공용화는 `props` 설계가 되고
> "요청받지 않은 유연성" 이 됐을 것이다. 같았으므로 **추상화를 만든 것이 아니라 중복을
> 지운 것**이다.

**(3) 완료 기준을 "오늘" 이 아니라 "앞으로" 로 읽었다.** 티켓의 기준은 *"KBO 경기 시각을
다루는 모든 화면이 같은 타임존으로 표시한다"* 다. A안은 이 문장을 **13개 파일이 각자
지켜야 하는 약속**으로 두고, B안은 **깨질 수 없는 사실**로 만든다.

### B의 대가 — 정직하게

- **바꾼 파일이 13개다.** A안(10개)보다 많고, 이미 옳던 3개(`MyBetsPage`·`PlaceBetPage`·
  `PublicEventDetail`)도 건드렸다.
- **`app/` 에 새 모듈이 생겼다.** `app/` 은 `App.tsx`·`api/`·`components/`·`routePaths.ts`
  ·`routes.tsx`·`types.ts` 로 구성돼 있었고 여기에 `datetime.ts` 가 하나 더 붙었다.
  선례는 있다 — `app/api/errorView.ts` 가 25개 파일이 쓰는 공용 순수 모듈이다.
- **리뷰 diff 가 크다.** 다만 대부분이 **삭제**다(순감 152줄, 순증 47줄).

---

## 2. 만든 것

`fe/src/app/datetime.ts` — export 는 **함수 하나뿐**이다.

```ts
export function formatDateTime(value: string | Date, invalidFallback = '확인 필요'): string
```

| 설계 | 왜 |
|---|---|
| 포맷터 인스턴스를 **export 하지 않는다** | 인스턴스를 내주면 호출부가 다른 옵션으로 다시 감쌀 수 있다. 타임존을 여기서만 정한다는 성질이 깨진다 |
| `string \| Date` 를 받는다 | 조회 시각(`fetchedAt`)은 이미 `Date` 다. 문자열만 받으면 `.toISOString()` 왕복이 생긴다. 실사용 2곳 |
| `invalidFallback` 기본값 `'확인 필요'` | 10곳이 쓰던 폴백 그대로다. 내역 표 2곳만 다른 값(원본 문자열)을 넘긴다 |
| **읽을 수 없는 값을 여기서 막는다** | `Intl` 은 유효하지 않은 `Date` 에 `RangeError` 를 던진다. 폴백이 없으면 시각 하나로 화면이 백지가 된다 |

---

## 3. 바꾼 곳

### 3-1. `formatDate` 10벌 → 삭제

`AdminPendingEventList` · `BettingEventCard` · `PublicEventDetail` · `RaffleCard` ·
`AdminRaffleList` · `RaffleDetailPage` · `RaffleEntryPage` · `RaffleResultPage` ·
`AdminRaffleDrawResult` — 각 파일에서 `DATE_FORMATTER` 상수와 `formatDate` 함수를 지우고
`formatDateTime` import 로 바꿨다. 호출부 이름만 `formatDate(` → `formatDateTime(` 이다.

`DATE_FORMATTER.format(...)` 을 직접 부르던 2곳(`AdminPendingEventList:236`,
`PublicEventDetail:137` — 둘 다 `fetchedAt` 이라는 `Date`)도 같은 함수로 모았다.

### 3-2. 래퍼가 없던 2곳

`MyBetsPage`(`CREATED_FORMATTER`)와 `PlaceBetPage`(`CLOSE_FORMATTER`)는 래퍼 없이
`FORMATTER.format(new Date(x))` 를 직접 불렀다. `formatDateTime(x)` 로 바꿨다.

> ⚠️ **동작이 하나 바뀐다.** 이 두 곳에는 **NaN 가드가 없었다** — 서버가 이상한 시각을
> 주면 `Intl` 이 `RangeError` 를 던져 화면이 백지가 됐다. 이제 `확인 필요` 가 뜬다.
> 의도한 것은 아니고 공용 함수를 쓰면 따라오는 결과인데, **되돌릴 이유가 없어 그대로
> 뒀다.** 감사 `APP-01`(ErrorBoundary 부재)·`XCT-05`(무가드 변환)와 같은 방향이다.

### 3-3. `formatMoment` 2곳 — 래퍼를 남겼다

`MileageHistory` · `WalletHistory` 는 폴백이 다르다(읽을 수 없으면 **원본 문자열**,
`WalletHistory` 는 `undefined` 에 `-`). 한 줄짜리 래퍼로 남기고 그 판단의 주석을 지켰다.

```ts
function formatMoment(value: string | undefined): string {
  if (value === undefined) return '-'
  return formatDateTime(value, value)
}
```

---

## 4. 판단이 갈렸던 지점 — 거래 시각도 KST 로 할 것인가

**했다.** `MileageHistory` · `WalletHistory` 의 `formatMoment` 는 경기 시각이 아니라
**거래 시각**(충전·인출·마일리지 적립 시점)이다. 티켓이 따로 판단하라고 짚은 자리다.

| | KST 고정 (**택함**) | 브라우저 로컬 유지 |
|---|---|---|
| 근거 | 한 화면 안에서 기준이 하나다 | "내가 언제 충전했나" 는 **내 로컬 시각**이 자연스럽다 |
| 문제 | 해외에서 접속한 사용자에게 자기 로컬과 다른 시각이 보인다 | **같은 화면에서 두 기준이 섞인다** |

**결정적인 것은 두 시각이 같은 화면에 있다는 사실이다.** `WalletHistory` 는 지갑 화면의
내역 표이고, 사용자는 그 옆에서 베팅 마감과 응모 마감을 본다. *"마감 21:00 전에 충전했나"*
를 판단하려면 **두 숫자가 같은 자 위에 있어야 한다.** 기준이 갈리면 그 비교가 조용히
틀린다 — 오류가 나지 않는 종류의 틀림이라 더 나쁘다.

부수적으로: 국내 서비스이고, 관리자 등록 폼이 이미 `+09:00` 을 못박고 화면이
*"한국 시간(KST, +09:00) 기준입니다"* 라고 안내한다. 표시 기준을 KST 하나로 두는 것이
그 안내와 맞다.

> ⚠️ **화면에 "한국 시간" 이라고 쓰여 있는 곳은 `PublicEventDetail` 의 `참가 마감 (한국
> 시간)` 하나뿐이다.** 이제 모든 시각이 KST 인데 그 사실을 말하는 자리는 여전히 하나다.
> 문구를 어디까지 붙일지는 이 티켓에서 정하지 않았다(§7).

---

## 5. 건드리지 않은 것

**`features/auth/lib/nonceExpiry.ts:22`** — 다른 담당자(`-394`) 영역이라 읽기만 했다.
옵션도 다르다(`timeStyle: 'short'` 만). 감사 `XCT-01`·`AUTH-01`~`04` 와 함께 넘긴다.

> 이 파일은 논스 만료 시각을 보여준다. **로컬 타임존이라 지금도 다른 기준이다.** 담당자가
> `formatDateTime` 을 쓸지, `timeStyle` 만 필요하니 따로 둘지는 그쪽 판단이다.

---

## 6. 검증 결과

### 6-1. 실행한 것

| # | 확인 | 명령 · 방법 | 결과 |
|---|---|---|---|
| 1 | 남은 포맷터가 있는가 | `grep -rn "Intl.DateTimeFormat" fe/src` | ✅ `app/datetime.ts` 1개 + `auth/lib/nonceExpiry.ts`(범위 밖) |
| 2 | `DATE_FORMATTER` 잔재 | `grep -rn "DATE_FORMATTER" fe/src/features` | ✅ 0건 |
| 3 | 13벌의 옵션이 정말 같았는가 | 13개 선언을 모두 출력해 대조 | ✅ `ko-KR`·`medium`·`short` 로 동일. 차이는 `timeZone` 유무뿐 |
| 4 | 고아 주석 | 지운 함수에 붙어 있던 설명 3개(`PublicEventDetail`·`RaffleDetailPage`·`RaffleEntryPage`) 확인 후 제거 | ✅ |
| 5 | 린트 (fe) | `pnpm --filter fe lint` (oxlint) | ✅ 통과 |
| 6 | 타입체크 (fe) | `pnpm --filter fe typecheck` (`tsc -b`) | ✅ 통과 |
| 7 | 포맷 | 바꾼 파일만 `prettier --check` | ⚠️ §6-3 |

### 6-2. 실행하지 못한 것

**브라우저로 확인하지 않았다.** 다른 세션이 5173 을 쓰고 있어 개발 서버를 띄우지 않았다.

| # | 못 한 확인 | 왜 필요한가 |
|---|---|---|
| 1 | `TZ` 를 KST 가 아닌 값으로 두고 목록·상세를 나란히 열어 같은 시각인지 | **이 티켓의 본체다.** 정적 확인으로는 렌더 결과를 못 본다 |
| 2 | 잘못된 시각 문자열에 `확인 필요` 가 뜨는지(§3-2 의 새 동작) | 두 화면에서 새로 생긴 경로다 |
| 3 | 내역 표(`WalletHistory`)의 `-` 와 원본 폴백이 그대로인지 | 래퍼를 다시 쓴 자리다 |

1번이 가장 필요하다. 브라우저 개발자 도구에서 센서로 타임존을 바꾸거나
`TZ=America/New_York pnpm fe:dev` 로 확인할 수 있다.

### 6-3. 포맷 — 3줄만 손으로 맞췄다

**이 저장소는 `prettier --check` 가 원래 깨끗하지 않다**(건드리지 않은
`RaffleListPage.tsx` 도 걸린다). 그래서 `pnpm --filter fe format` 을 돌리지 않았다 —
돌리면 관계없는 포맷 변경이 이 diff에 섞인다.

**내 변경이 만든 것만** 손으로 맞췄다. `formatDateTime(x)` 가 `FORMATTER.format(new Date(x))`
보다 짧아서 세 곳이 한 줄에 들어가게 됐다 — `PlaceBetPage:176` · `AdminPendingEventList:224`
· `MyBetsPage:412`. 나머지 prettier 경고는 전부 **내가 건드리지 않은 줄**이고 그대로 뒀다.

> 부수 사고 하나: 일괄 수정 스크립트가 11개 파일을 **CRLF 로 바꿔 놓았다.** 커밋 전에
> LF 로 되돌렸다(`git status` 는 깨끗하게 나오지만 작업 트리의 줄바꿈이 바뀌면 다음 사람의
> diff가 통째로 뒤집힌다).

---

## 7. 완료 기준 점검 · 남은 위험

| 기준 | 상태 | 근거 |
|---|---|---|
| 경기 시각을 다루는 모든 화면이 같은 타임존 | ⚠️ **코드로만 확인** | 포맷터가 하나뿐이다(§6-1 #1). 브라우저 미확인(§6-2 #1) |
| `features/auth` 를 건드리지 않았다 | ✅ | §5 |

**타임존을 화면이 말하지 않는다.** 이제 전부 KST 인데 그 사실을 적은 곳은
`참가 마감 (한국 시간)` 한 자리뿐이다. 해외 접속 사용자는 자기 시계와 다른 숫자를 보면서
**왜 다른지 알 수 없다.** 문구를 어디까지 붙일지(레이블마다? 화면 하단 한 줄?)는 디자인
판단이라 이 티켓에서 정하지 않았다 — **별도 논의가 필요하다.**

**`auth` 만 다른 기준으로 남았다**(§5). 담당자 작업이 끝나면 맞춰야 한다.

**`AdminRaffleList.tsx` 가 `S15P21A503-438` 브랜치와 겹친다.** 두 티켓 모두 `develop`
에서 갈라졌고 같은 파일을 고쳤다(-438 은 쪽 이동, -439 는 포맷터). **머지할 때 충돌한다.**
겹치는 줄은 파일 머리의 상수 영역이라 해소는 어렵지 않지만, 먼저 머지되는 쪽 기준으로
나중 브랜치를 리베이스해야 한다.

---

## 8. 바뀐 파일

```
fe/src/app/datetime.ts                                          | 신규 (+48)
fe/src/features/bets/components/MyBetsPage.tsx                  | 11 +--
fe/src/features/bets/components/PlaceBetPage.tsx                | 11 +--
fe/src/features/betting-events/components/AdminPendingEventList.tsx | 15 +--
fe/src/features/betting-events/components/BettingEventCard.tsx  | 17 +--
fe/src/features/betting-events/components/PublicEventDetail.tsx | 17 +--
fe/src/features/mileage/components/MileageHistory.tsx           | 13 +--
fe/src/features/point-charge/components/WalletHistory.tsx       | 15 +--
fe/src/features/raffle-events/components/AdminRaffleDrawResult.tsx | 15 +--
fe/src/features/raffle-events/components/AdminRaffleList.tsx    | 13 +--
fe/src/features/raffle-events/components/RaffleCard.tsx         | 15 +--
fe/src/features/raffle-events/components/RaffleDetailPage.tsx   | 16 +--
fe/src/features/raffle-events/components/RaffleEntryPage.tsx    | 20 +--
fe/src/features/raffle-events/components/RaffleResultPage.tsx   | 13 +--
13 files changed, 47 insertions(+), 152 deletions(-)  (+ 신규 파일)
```

**`features/auth/` 를 건드리지 않았다. 생성물·임시 파일·새 의존성 없음.**
