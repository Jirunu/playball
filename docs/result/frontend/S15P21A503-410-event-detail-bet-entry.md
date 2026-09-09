# S15P21A503-410 — 이벤트 상세에 베팅 진입 버튼 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-410](https://ssafy.atlassian.net/browse/S15P21A503-410) `[FE] 이벤트 상세에 베팅 진입 버튼 추가` |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다.` |
| 브랜치 | `feature/S15P21A503-410-event-detail-bet-entry` (`develop` `08deadf` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-410-event-detail-bet-entry.md`](../../plan/frontend/S15P21A503-410-event-detail-bet-entry.md) |
| 담당 | 이현우 |

**한 줄 결과** — 이벤트 상세에 베팅 화면으로 가는 버튼을 붙였다. 파일 1개 · 52줄 추가.
걸 수 있는지 판정과 막힌 이유 문구는 새로 쓰지 않고 **베팅 화면이 쓰는 함수를 그대로 불렀다.**

---

## 0. 이 문서에 계속 나오는 것들

| 말 | 뜻 |
|---|---|
| **이벤트 상세** | `/events/:id`. 선택지·배당·마감 시각을 보는 화면 (`PublicEventDetail`) |
| **베팅 화면** | `/events/:id/bet`. 금액을 넣고 지갑으로 서명해 실제로 거는 화면 (`PlaceBetPage`) |
| **`status`** | 이벤트의 상태 4종 — `OPEN` `CLOSED` `SETTLED` `CANCELLED` (`packages/shared/src/statuses.ts:20`) |
| **`displayClosesAt`** | **화면 마감.** 온체인 마감(`closesAt`)보다 앞이고, 사용자가 실제로 참가할 수 있는 시각 |
| **게이트(`resolveBetGate`)** | "지금 이 경기에 걸 수 있는가" 를 판정하고, 안 되면 **이유 문구까지 돌려주는** 순수 함수 |
| **`AuthRouteGuard`** | 로그인이 필요한 라우트를 감싸는 컴포넌트. 비로그인이면 로그인 화면으로 보낸다 |

---

## 1. 무엇이 문제였나

`/events/:id/bet` 라우트도, 그 화면(`PlaceBetPage`)도, 경로를 만들어 주는
`eventBetPath()` 헬퍼도 **전부 이미 있었다.** 없던 것은 그 헬퍼를 **부르는 곳**이다.

```
$ grep -rn "eventBetPath" fe/src | grep -v routePaths.ts | wc -l
0        ← 작업 전
1        ← 작업 후
```

즉 베팅 화면에 들어가려면 주소창에 URL 을 직접 쳐야 했다. 목록 → 상세 → 베팅으로 이어지는
흐름이 마지막 한 칸에서 끊겨 있었고, 그래서
[S15P21A503-390](https://ssafy.atlassian.net/browse/S15P21A503-390) 통합 점검의
*"목록에서 눌러 들어간다"* 항목을 통과시킬 수 없었다.

---

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 바뀐 파일은 하나뿐이다

```
fe/src/
├─ app/
│  ├─ routePaths.ts              (안 바뀜) eventBetPath() ← 이제 호출된다
│  └─ routes.tsx                 (안 바뀜) eventBet 라우트에 AuthRouteGuard
└─ features/
   ├─ bets/
   │  ├─ lib/betAmount.ts        (안 바뀜) resolveBetGate() ← 여기서 가져다 쓴다
   │  └─ components/PlaceBetPage.tsx  (안 바뀜) 목적지 화면
   └─ betting-events/
      └─ components/
         └─ PublicEventDetail.tsx   ★ 유일한 변경 (+52 / −1)
```

**다른 feature 는 한 줄도 고치지 않았다.** `bets/index.ts` 도 그대로다 (이유는 §3-3).

### 2-2. 화면에서 버튼이 앉은 자리

```
[이벤트 목록으로]
경기 제목 (h1)
┌─ 카드 ────────────────────────────────────┐
│ [상태 칩]                                  │
│                                            │
│ 선택지 · 풀 비율 · 배당                      │  EventOddsPanel
│                                            │
│ ┌──────────────┐                           │  ★ BetEntry (신규)
│ │   베팅하기    │                            │
│ └──────────────┘                           │
│                                            │
│ 참가 마감 (한국 시간)                        │
│ 2026. 9. 30. 오후 5:59                      │
│ 2026. 9. 9. 오후 12:00 기준                  │
└────────────────────────────────────────────┘
```

선택지와 배당을 본 **직후**가 결정하는 순간이다. 마감 시각과 조회 기준 시각은 결정한 다음에
확인하는 보조 정보라 버튼 아래에 남겼다.

### 2-3. 두 갈래 — 무엇을 보고 갈리나

```
                        resolveBetGate(event, fetchedAt)
                                    │
                 ┌──────────────────┴──────────────────┐
            kind: 'OPEN'                          kind: 'BLOCKED'
                 │                                     │
        <Link to={eventBetPath}>              <button disabled>
             베팅하기                              베팅하기
                 │                            + gate.reason 한 줄
                 ▼
        /events/:id/bet
                 │
          AuthRouteGuard ──(비로그인)──▶ /login
                 │
            PlaceBetPage
```

**판정이 두 군데에 있지 않다.** 버튼이 보는 게이트와 베팅 화면이 자기 진입에서 보는 게이트가
같은 함수다 — 그래서 "버튼 옆에서 본 이유" 와 "들어가서 보는 이유" 가 같은 문자열이 된다.

### 2-4. 상태별로 무엇이 보이나

| `status` | 버튼 | 함께 나오는 문구 |
|---|---|---|
| `OPEN` (마감 전) | **활성** — 누르면 베팅 화면 | 없음 |
| `OPEN` (화면 마감 지남) | 비활성 | 베팅이 마감된 경기입니다. |
| `CLOSED` | 비활성 | 베팅이 마감된 경기입니다. |
| `SETTLED` | 비활성 | 정산이 끝난 경기입니다. |
| `CANCELLED` | 비활성 | 취소된 경기입니다. |

2행(`OPEN` 인데 화면 마감이 지난 구간)은 **티켓 완료 기준에는 없던 칸**이다. 담당자 승인을
받고 넣었다 — 근거는 §3-2.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `BetEntry` — 이 파일 안의 작은 컴포넌트

```tsx
function BetEntry({ event, fetchedAt }: { event: BettingEventDetail; fetchedAt: Date }) {
  const gate = resolveBetGate(event, fetchedAt.getTime())

  if (gate.kind === 'OPEN') {
    return (
      <Link to={eventBetPath(event.id)} className={`mt-6 inline-block ${BET_CTA}`}>
        베팅하기
      </Link>
    )
  }

  return (
    <div className="mt-6">
      <button type="button" disabled className={BET_CTA}>
        베팅하기
      </button>
      <p className="mt-2 text-body-sm text-n-400">{gate.reason}</p>
    </div>
  )
}
```

**왜 별도 컴포넌트인가.** `EventDetailContent` 의 JSX 한가운데서는 `const gate = …` 를 선언할
수 없다. 분리하면 게이트 판정과 두 갈래가 한눈에 들어온다. 이 파일은 이미 `EventDetailContent`
라는 지역 컴포넌트를 아래에 두는 구조라 모양도 어긋나지 않는다.

**왜 `Link` 와 `button` 을 섞었나.**

- 활성일 때는 **실제로 다른 화면으로 가는 것**이라 링크여야 한다. 그래야 가운데 클릭·새 탭·
  링크 주소 복사가 동작한다. `<button onClick={navigate}>` 로 만들면 이 셋이 전부 죽는다
- 비활성일 때는 갈 곳이 없다. 비활성 링크라는 것은 HTML 에 없고, `<button disabled>` 는
  포커스를 받지 않아 키보드 사용자가 눌리지 않는 것을 헛되이 시도하지 않는다

**왜 라벨이 `베팅하기` 인가.** 목적지 화면의 `h1` 이 정확히 `베팅하기` 다
(`PlaceBetPage.tsx:127`). 누르기 전에 읽은 글자와 눌러서 나온 제목이 다르면 사용자가 "여기가
맞나" 를 한 번 더 확인한다.

> 용어가 완전히 통일된 것은 아니다 — 목록 카드는 `참가 가능`·`참가 마감`처럼 *참가* 를 쓴다.
> 링크는 목적지 쪽 말을 따르는 편이 낫다고 보고 그대로 두었다. **용어 통일은 이 티켓 범위가
> 아니다.**

### 3-2. 판정을 새로 쓰지 않았다 — `resolveBetGate` 재사용

`fe/src/features/bets/lib/betAmount.ts:81` 이 이미 이렇게 한다.

```ts
CLOSED    → BLOCKED '베팅이 마감된 경기입니다.'
SETTLED   → BLOCKED '정산이 끝난 경기입니다.'
CANCELLED → BLOCKED '취소된 경기입니다.'
OPEN 인데 displayClosesAt 이 지남 → BLOCKED '베팅이 마감된 경기입니다.'
그 외 OPEN → OPEN
```

**대안은 이 파일 안에 상태별 문구 `Record` 를 새로 두는 것이었다.** 계획서 §6-1 에서 두 안을
비교했고 담당자가 재사용(A)을 택했다. 재사용 쪽이 나은 이유:

1. **문구가 한 벌이다.** 따로 쓰면 나중에 한쪽만 고쳐져 갈라진다
2. **`OPEN` 인데 화면 마감이 지난 구간을 함께 막는다.** 마감 잡이 폴링 주기만큼 늦게 돌면
   `status` 는 아직 `OPEN` 이다. 이 구간에서 버튼을 열어 두면 **"눌렸는데 들어가니 막혀 있다"**
   가 된다. 목록 카드도 이미 같은 보완을 한다 (`BettingEventCard.tsx:20-24` 의 `isJoinable`)

**대가:** 티켓 완료 기준(상태 4종)보다 조금 더 막는다. 승인된 범위 확장이다.

**판정 시각으로 `fetchedAt` 을 쓴다.** 이 화면은 이미 "이 시각 기준" 이라고 표시하려고 응답
받은 시각을 state 에 들고 있다. 그 값을 그대로 쓰면 새 state 가 필요 없고, 렌더 중에
`Date.now()` 를 부르지 않게 된다 — 렌더마다 값이 달라지면 판정이 스스로 뒤집히고 린터
(`react/purity`)도 잡는다. `PlaceBetPage` 가 `useState(() => Date.now())` 로 피한 것과 같은 문제다.

### 3-3. import 를 index 가 아니라 파일로 직접 걸었다

```ts
import { resolveBetGate } from '@/features/bets/lib/betAmount'
```

`coding.md` 는 *"feature 외부 코드는 **가능한 한** index.ts 를 통해"* 라고 한다. 여기서는
지키는 쪽이 문제를 만든다.

```
bets/index.ts 에 resolveBetGate 를 추가하면:

  betting-events/index → PublicEventDetail → bets/index → PlaceBetPage → betting-events/index
  └──────────────────────────── 순환 ─────────────────────────────────────────────┘
```

`PlaceBetPage.tsx:8` 이 이미 `@/features/betting-events` 를 부르고 있어서 생기는 고리다.
반면 `betAmount.ts` 는 파일 첫 줄에 *"아무것도 import 하지 않는 순수함수만 둔다"* 고 적힌
leaf 모듈이라, **이 파일만 직접 가리키면 모듈 그래프에 고리가 생기지 않는다.**

그래서 `bets/index.ts` 를 건드리지 않았다. 판단이 맞는지는 빌드로 확인했다 (§4-3).

### 3-4. 스타일 — 새 값을 만들지 않았다

```ts
const BET_CTA =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 ' +
  'focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 ' +
  'disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'
```

`design-system.md` §6 의 accent 버튼(`lime` 면 + `navy` 글자) · disabled(`n-50` 면 + `n-300`
글자)와 같고, 같은 문자열이 이미 `PlaceBetPage.tsx:40`·`ChargePage.tsx:21`·`ClaimPage.tsx:23`
에 있다. **새 색·크기 값을 만들지 않았다.** 이 화면에 다른 accent 버튼이 없어
*"화면당 accent 1개"* 규칙에도 걸리지 않는다.

### 3-5. 계획서에서 한 가지 바꿨다 — `role="status"` 철회

계획서 §3-3 은 안내 문구에 `role="status"` 를 붙인다고 적었다. **구현하면서 뺐다.**

이 카드를 감싸는 바깥 `div`(`PublicEventDetail.tsx:76`)가 이미 `aria-live="polite"` 다.
그 안에 `role="status"`(= `aria-live="polite"`)를 또 두면 live region 이 겹쳐 보조기술이 같은
문구를 두 번 읽을 수 있다. 바깥이 이미 알린다. 계획서에도 이 취소선을 반영해 두었다.

### 3-6. 하지 않은 것

- **로그인 여부를 버튼에서 보지 않는다.** `eventBet` 라우트가 `AuthRouteGuard` 로 감싸여 있어
  (`routes.tsx:37-44`) 비로그인은 라우터가 로그인으로 보낸다. 버튼이 또 판단하면 규칙이 두
  군데가 되고, 상세 화면이 인증 상태를 구독할 이유도 없어진다
- **목록 카드(`BettingEventCard`)는 건드리지 않았다** — 담당자가 명시적으로 제외했다
- **베팅 화면(`PlaceBetPage`)도 건드리지 않았다** — 티켓 범위 밖이다
- 마감 카운트다운·자동 갱신, `eventBetPath` 수정, 인접 코드 리팩터링

---

## 4. 검증 결과

### 4-1. 게이트 매핑 — 실제 목업 데이터로 확인

목업 이벤트 5건(`mockBettingEventsAdapter.ts`)에 `resolveBetGate` 를 그대로 돌려
버튼 상태와 문구를 확인했다. 기준 시각은 2026-09-09 12:00 KST.

```
#57 OPEN      마감 2026-09-30 → 버튼 활성
#56 OPEN      마감 2026-09-28 → 버튼 활성
#55 CLOSED    마감 2026-08-20 → 비활성 · "베팅이 마감된 경기입니다."
#54 SETTLED   마감 2026-08-14 → 비활성 · "정산이 끝난 경기입니다."
#53 CANCELLED 마감 2026-08-31 → 비활성 · "취소된 경기입니다."
#-- OPEN      마감 2026-08-01 → 비활성 · "베팅이 마감된 경기입니다."   ← §3-2 의 구간
```

§2-4 표와 일치한다. 마지막 줄이 완료 기준을 넘어 추가로 막는 칸이다.

> 확인용 스크립트는 저장소 밖(세션 임시 폴더)에서 돌렸다. **저장소에 남긴 파일이 없다.**
> `fe` 에는 테스트 프레임워크가 없고 (`AGENTS.md`) 팀 합의 없이 추가하지 않았다.

### 4-2. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ exit 0 (`be` · `packages/shared` eslint) |
| `pnpm --filter fe lint` | ✅ exit 0 (oxlint, 지적 없음) |
| `pnpm typecheck` | ✅ exit 0 (`be` · `fe` · `contracts` · `shared`) |
| `pnpm fe:build` | ✅ exit 0 — 339 modules, 2.12s |

### 4-3. 순환 참조가 없다는 확인

`pnpm fe:build` 출력에 **circular dependency 경고가 없다.** Rollup 은 모듈 고리를 만나면
경고를 낸다. §3-3 의 판단(leaf 모듈 직접 import 는 고리를 만들지 않는다)이 확인됐다.

### 4-4. 산출물이 새지 않았다

```
$ git status --porcelain
 M fe/src/features/betting-events/components/PublicEventDetail.tsx
?? docs/plan/frontend/S15P21A503-410-event-detail-bet-entry.md
```

빌드로 생긴 `fe/dist/` · `packages/shared/dist/` · `be/src/generated/` 와 `fe/.env` 는 전부
`.gitignore` 에 걸려 있음을 `git check-ignore` 로 확인했다.

---

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. 🔴 브라우저에서 눈으로 확인하지 못했다

계획서 §4 의 1~8번 중 **브라우저가 필요한 항목을 실행하지 못했다.**

| # | 항목 | 상태 |
|---|---|---|
| 1 | OPEN 에서 눌러 베팅 화면 진입 | ❌ 미실행 |
| 2~4 | 상태별 비활성 + 문구 | ⚠️ 로직만 확인 (§4-1). 화면 렌더는 미확인 |
| 5 | 비로그인 + 버튼 → 로그인으로 가는지 | ❌ 미실행 |
| 7 | 키보드 Tab · focus ring | ❌ 미실행 |
| 8 | 문구가 베팅 화면과 같은지 | ⚠️ 같은 함수를 쓰므로 코드상 보장. 화면 대조는 미확인 |

**dev 서버는 담당자 요청으로 올려 두었다** — 5173 을 쓰던 `pred_block-390` 워크트리의 vite
프로세스를 내리고 이 워크트리에서 `pnpm fe:dev` 를 띄웠다. 서버는 응답한다
(`GET /` · `GET /events/57` 모두 200).

**그런데도 위 항목이 미실행인 이유:** 이 저장소에는 브라우저를 자동으로 몰 수단이 없다
(playwright·puppeteer 미설치). 화면은 클라이언트 렌더라 `curl` 로는 껍데기 HTML 만 오고
버튼이 그려졌는지 알 수 없다. **승인 없이 의존성을 추가하지 않았다**(`AGENTS.md`).
→ **사람이 직접 눌러 보는 확인이 남아 있다.** 아래 표의 주소를 그대로 열면 된다.

| 주소 | 이벤트 | 기대 |
|---|---|---|
| `/events/57` | 두산 베어스 vs LG 트윈스 (`OPEN`) | 버튼 활성 → 누르면 `베팅하기` 화면 |
| `/events/56` | 삼성 라이온즈 vs KIA 타이거즈 (`OPEN`) | 버튼 활성 |
| `/events/55` | 롯데 자이언츠 vs 한화 이글스 (`CLOSED`) | 비활성 + `베팅이 마감된 경기입니다.` |
| `/events/54` | NC 다이노스 vs KT 위즈 (`SETTLED`) | 비활성 + `정산이 끝난 경기입니다.` |
| `/events/53` | 키움 히어로즈 vs SSG 랜더스 (`CANCELLED`) | 비활성 + `취소된 경기입니다.` |

렌더 자체는 타입체크와 production build 가 통과했고 JSX 구조가 단순해서 깨질 여지는 작지만,
**"눌러서 갔다" 를 직접 본 적은 없다는 점을 그대로 남긴다.**

### 5-2. 이 버튼은 오래 못 갈 수 있다

티켓 설명대로 후속 *"이벤트 상세에서 바로 베팅 진행"* 작업이 이 버튼을 대체할 수 있다.
그것을 전제로 **`BetEntry` 컴포넌트 하나와 import 두 줄로 격리해 두었다** — 그때 이 컴포넌트와
JSX 한 줄만 지우면 되고, 남의 feature 에 남긴 흔적이 없다.

### 5-3. 완료 기준보다 넓게 막는다

§3-2 의 마지막 줄 — `status` 가 `OPEN` 인데 `displayClosesAt` 이 지난 구간도 비활성이다.
담당자 승인을 받은 확장이지만, **"티켓에 적힌 것보다 더 막는다" 는 사실 자체는 기록해 둔다.**
되돌리려면 `BetEntry` 의 게이트를 상태만 보는 분기로 바꾸면 된다.

### 5-4. 이 워크트리의 환경 문제 (코드와 무관)

작업 중 발견해 보고한다. **이 티켓에서 고치지 않았다.**

1. **`@app/shared` 가 빌드돼 있지 않으면 `pnpm typecheck` · `pnpm lint` 가 전부 실패한다.**
   새 워크트리에서 `pnpm install` 직후 `be` 311건 · `fe` 다수의 `TS2307 Cannot find module
   '@app/shared'` 가 났다. `pnpm --filter @app/shared build` 를 한 번 돌리자 **모두 통과**했다.

   **실행 경로는 이미 막아 두었다** — `pnpm fe:dev` 는 `pnpm build`(= shared 빌드)를 먼저
   돌린다. 구멍은 **검사 경로**다: `pnpm typecheck` · `pnpm lint` 를 단독으로 부르면 shared 를
   빌드하지 않는다. `pnpm install` 직후 검사부터 돌리는 사람(그리고 CI 가 같은 순서라면 CI 도)
   이 여기서 막힌다. `postinstall` 이나 두 스크립트의 선행 단계 한 줄이면 될 것으로 보인다 —
   **별도 티켓 감이다.**
2. **Node 버전 불일치.** 저장소는 `>=22 <23` 을 요구하는데 실행 환경은 `v24.18.0` 이라
   모든 pnpm 명령이 `WARN Unsupported engine` 을 낸다. 검사는 전부 통과했지만 고정 버전과
   다르다는 점을 남긴다.

### 5-5. 용어 두 갈래

목록 카드는 *참가*(`참가 가능`·`참가 마감`), 베팅 화면과 이 버튼은 *베팅*(`베팅하기`)을 쓴다.
이 티켓에서 통일하지 않았다 (§3-1). 정리하려면 화면 전반을 함께 봐야 한다.
