# [S15P21A503-433] 프런트엔드 전수 감사 — 결함 목록과 수정 계획

| 항목 | 내용 |
|---|---|
| **작성일** | 2026-09-10 |
| **기준 커밋** | `develop` `4dd737f` |
| **범위** | `fe/src` 전체 — 154파일 22,133줄 (`index.css` 134줄 포함) |
| **발견** | 45건 — 🔴 1 · 🟠 11 · 🟡 29 · 🔵 4 (§2). 마지막 1건은 수정 작업 중 추가로 나왔다 |
| **상태** | 🔴·🟠 수정 착수. 🟡·🔵 는 목록만 (§4) |

---

## §0. 이 문서를 읽는 법

### 0-1. 발견 ID 접두사

| 접두사 | 영역 | 대상 |
|---|---|---|
| `APP-` | 앱 껍데기·라우팅·공용 HTTP | `fe/src/main.tsx`, `fe/src/index.css`, `fe/src/app/` |
| `AUTH-` | 인증 | `fe/src/features/auth/` |
| `BET-` | 베팅·베팅 이벤트 | `fe/src/features/bets/`, `fe/src/features/betting-events/` |
| `RAF-` | 응모(래플) | `fe/src/features/raffle-events/` |
| `PT-` | 포인트 충전·인출 | `fe/src/features/point-charge/`, `fe/src/features/point-withdrawal/` |
| `MSC-` | 수령·마일리지·지갑 | `fe/src/features/claims/`, `mileage/`, `wallet/` |
| `XCT-` | 횡단 | 영역을 가로지르는 중복·일관성·토큰·접근성·문서 드리프트 |

### 0-2. 심각도

FE 기준으로 재정의했다. 백엔드 감사(`S15P21A503-352`)의 "자금 손실·회계 불일치" 기준을 그대로 쓸 수 없어서다 —
프런트엔드는 원장을 갖지 않는다. 대신 **사용자가 무엇을 잘못 하게 되는가**로 매겼다.

| 표시 | 뜻 | 기준 |
|---|---|---|
| 🔴 | **치명** | 사용자가 돈을 잘못 쓰거나(중복 제출·금액 오표시·잘못된 잔액 판정) 화면이 죽어 스스로 회복하지 못한다 |
| 🟠 | **중요** | 기능이 잘못 동작해 사용자가 오해하거나 막힌다. 새로고침·재로그인 등 사람이 개입해야 회복된다 |
| 🟡 | **품질** | 동작은 하나 중복·불일치·접근성·문서 드리프트가 있다 |
| 🔵 | **사소** | 오탈자·죽은 코드·주석 |

"언젠가 문제가 될 수 있다"는 🟡 이하다. 심각도는 **지금 이 코드가 실제로 만들 수 있는 결과**로 매겼다.

### 0-3. 확인 수준

- **파일로 확인** — 코드를 직접 읽어 그 자리에 그것이 있음을 확인
- **코드 추적** — 여러 파일의 호출 관계를 따라간 결론. 조각은 확인했으나 조합은 실행하지 않음
- **추정** — 브라우저·라이브러리 동작에 의존. 재현하지 않음

### 0-4. 수정 범위 — 코드를 고친 영역과 고치지 않은 영역

이 감사는 백엔드 감사와 달리 **일부 항목을 그 자리에서 고쳤다.** 사용자가 "🔴·🟠는 즉시 수정, 🟡·🔵는 문서만"으로 지시했다.

**단 `fe/src/features/auth/` 는 한 줄도 고치지 않았다.** 임지영님이 `S15P21A503-394`(회원가입·로그인·내 정보 화면 점검)로
지금 작업 중인 영역이다. 루트 `CLAUDE.md` §3 "다른 파트의 영역을 요청 없이 건드리지 않는다"에 따라 **발견만 기록**했다.
`AUTH-` 항목은 전부 담당자에게 넘길 몫이다.

---

## §1. 조사 방법

### 1-1. 영역 분할

`fe/src` 를 7개 영역으로 나눠 병렬로 조사했다. 영역별 규모는 아래와 같다.

| 영역 | 경로 | 파일 | 줄 |
|---|---|---:|---:|
| `APP-` | `app/` + `main.tsx` + `index.css` | 14 | 935 |
| `AUTH-` | `features/auth/` | 27 | 3,147 |
| `BET-` | `features/bets/` + `features/betting-events/` | 36 | 6,983 |
| `RAF-` | `features/raffle-events/` | 28 | 4,594 |
| `PT-` | `features/point-charge/` + `point-withdrawal/` | 22 | 4,090 |
| `MSC-` | `features/claims/` + `mileage/` + `wallet/` | 27 | 2,496 |
| `XCT-` | 전체 횡단 | — | — |

`XCT-` 는 영역을 가로지르는 것만 본다 — 복제 코드, 어댑터 패턴 일관성, feature 경계 위반,
디자인 토큰 위반, 타입 안전성 우회, 접근성, 문서 드리프트, 죽은 코드.
한 feature 안에서 닫히는 문제는 해당 영역 담당이 본다.

### 1-2. 대조 기준

발견의 근거로 삼은 문서와 규칙:

- `fe/AGENTS.md` — 아키텍처 불변식, 스타일 계약, 완료 기준
- `fe/docs/conventions/coding.md` — 계층 책임, 명명, TypeScript, React·접근성
- `fe/docs/conventions/design-system.md` — 확정된 컬러·타이포·레이아웃 토큰
- `fe/docs/conventions/styling.md` — 미확정 범위의 스타일 소켓 계약
- 루트 `CLAUDE.md` §7 FE 불변식
- 도메인 불변식 — **베팅·인출 금액은 차감이 아니라 예약**(ADR-0009), 상태는 서버 `status` 가 1차 근거,
  중복 제출은 ref 래치 + 핸들러 재확인 두 겹, `AbortSignal` 은 읽기 전용

### 1-3. 발견에서 제외한 것

의도적으로 결함으로 세지 않은 항목이다. 세면 목록이 늘어나지만 신호가 줄어든다.

- **FE 테스트 부재** — 이 저장소에 FE 테스트 스크립트는 없다. 팀 합의 없이 추가하지 않기로 정해져 있다
- **다크 모드 미지원** — 만들지 않기로 확정됐다(`design-system.md`)
- **반응형 breakpoint 미사용** — 데스크톱 전용이 확정이다. 컨테이너가 1200px 고정이다
- **취향 문제** — 변수명, 함수 길이, 파일 분할

---

## §2. 발견 요약

| 영역 | 🔴 | 🟠 | 🟡 | 🔵 | 계 |
|---|---:|---:|---:|---:|---:|
| `APP-` | 0 | 1 | 3 | 1 | 5 |
| `AUTH-` | 0 | 0 | 3 | 1 | 4 |
| `BET-` | 0 | 1 | 5 | 0 | 6 |
| `RAF-` | 0 | 2 | 5 | 0 | 7 |
| `PT-` | 1 | 3 | 2 | 0 | 6 |
| `MSC-` | 0 | 0 | 3 | 0 | 3 |
| `XCT-` | 0 | 4 | 7 | 2 | 13 |
| 수정 중 추가 | 0 | 0 | 1 | 0 | 1 |
| **계** | **1** | **11** | **29** | **4** | **45** |

중복 집계는 하나로 합쳤다 — 같은 결함을 서로 다른 담당이 각자 찾은 것이 세 건 있다
(에러 바운더리 부재, 무가드 `BigInt`, 포맷 함수 복제). 독립적으로 같은 결론에 닿았으므로
신뢰 수준이 높다고 보고 각각 대표 ID 하나로 묶었다.

### 2-1. 이 감사가 실제로 무엇을 찾았나

사용자의 요청은 **"모순, 중복, 오류"** 였다. 셋이 각각 다른 모양으로 나왔다.

**모순 — 이 저장소의 가장 흔한 결함 유형이었다.** 주석·문서가 약속한 것과 코드가 하는 것이
어긋난 사례가 7건이다. 특이한 것은 **주석이 대체로 옳고 코드가 못 따라간 형태**라는 점이다.
그래서 대부분 "주석대로 고치면" 되는 수정이다.

| 어디 | 주석·문서가 말한 것 | 코드가 하는 것 |
|---|---|---|
| `app/api/client.ts:1` | "도메인을 모르는 HTTP 레이어. betting-event 같은 문자열이 여기 등장하면 잘못된 것" | 같은 파일 26-53행에 도메인 전용 오류 코드 12개와 화면 문구 |
| `app/api/client.ts:123-125` | "TOKEN_EXPIRED 도 UNAUTHORIZED 와 같이 **로그인 화면으로 보낸다**" | 보내지 않는다. 던지기만 한다 |
| `point-charge/ChargeConfirmPage.tsx:104` | "버튼 disabled 만으로는 부족하다. **state 갱신 전에 두 번 눌릴 수 있다**" | 바로 아래 줄에서 그 state 로만 막는다 |
| `bets/lib/betAmount.ts:38` | "정규식을 통과한 뒤에만 BigInt 를 부르므로 **BigInt 가 던지는 경로가 없다**" | 세 줄 아래에서 검증 없는 서버 값으로 `BigInt` 를 부른다 |
| `raffle-events/lib/validateCreateForm.ts:76` | "과거 시각을 막지 않는다. **백엔드가 막지 않고**" | 백엔드는 막는다 (`raffle-events.service.ts:466`) |
| `auth/adapters/authAdapter.ts:7` | "알 수 없는 값이면 던진다. **오타가 조용히 목업으로 떨어지면** … 헤맨다" | 바로 위 줄의 `?? 'mock'` 이 키 누락을 조용히 목업으로 만든다 |
| `mileage/lib/formatMileage.ts:2` 외 2곳 | "같은 두 줄이 이제 **네 곳**에 있다" | 아홉 곳이다 |

**중복 — 규모가 주석이 말하는 것보다 두 배 이상이었다.** §2-2 에 census 를 따로 뒀다.

**오류 — 돈이 두 번 나갈 수 있는 경로가 하나 있었다.** 🔴 는 그 한 건이다(`PT-06`).

### 2-2. 중복 census — 숫자를 확정한다

이전 작업 중에 "`formatDate` 가 여섯 벌" 이라고 보고한 적이 있는데 **틀렸다.**
전 저장소를 훑어 정확히 세었다.

**금액 포맷 — 9벌.** 9벌 중 **잘못된 값을 방어하는 것은 2벌뿐**이다.

| 파일 | 이름 | 방어 |
|---|---|---|
| `bets/lib/betAmount.ts:9` | `formatPoint` | ❌ |
| `claims/lib/formatPoint.ts:9` | `formatPoint` | ❌ |
| `mileage/lib/formatMileage.ts:9` | `formatMileage` | ❌ |
| `point-charge/lib/chargeAmount.ts:12` | `formatAmount` | ❌ |
| `point-withdrawal/lib/withdrawAmount.ts:20` | `formatPoint` | ❌ |
| `raffle-events/lib/formatMileage.ts:8` | `formatMileage` | ❌ |
| `raffle-events/lib/entryAmount.ts:13` | `format`(비공개, bigint 인자) | ❌ |
| `betting-events/lib/odds.ts:99` | `formatPool` | ✅ 정규식 후 `null` |
| `auth/components/MyProfilePage.tsx:29` | `formatBalance`(비공개) | ✅ try/catch |

**날짜 포맷 — 12벌.** 그 중 `formatDate` 라는 이름의 9벌은 **함수 본문이 바이트 단위로 같다**
(각 본문에서 공백을 지우고 md5 를 냈더니 9개가 전부 `fb213cfc` 로 일치했다).
**그런데 동작은 같지 않다** — 각자 자기 파일의 `DATE_FORMATTER` 상수를 가리키는데 그 옵션이 다르다.

| timeZone | 파일 수 | 어디 |
|---|---:|---|
| `Asia/Seoul` 고정 | 3 | `bets/MyBetsPage.tsx:33`, `bets/PlaceBetPage.tsx:30`, `betting-events/PublicEventDetail.tsx:41` |
| 브라우저 로컬 | 9 | `betting-events` 2곳, `raffle-events` 6곳, `mileage`·`point-charge` 각 1곳(`formatMoment`), `auth/lib/nonceExpiry.ts` |

**KST 를 고정한 3벌이 정확히 베팅 흐름(상세 → 베팅 → 내 베팅)이다.** 응모 흐름과 관리자
화면은 브라우저 로컬이다. 같은 이벤트의 마감 시각을 목록 카드(`BettingEventCard`, 로컬)와
상세(`PublicEventDetail`, KST)가 **다르게 표시할 수 있다** — 이것이 `XCT-06` 이 🟠 인 이유다.

---

## §3. 🔴 · 🟠 발견 상세

착수 대상이다. 줄 번호는 `4dd737f` 기준이다. **파일을 먼저 열어 확인하고 시작한다.**

### 3-1. 🔴 치명 (1건)

#### `PT-06` 🔴 충전 완료 후 새로고침하면 같은 화면에서 두 번째 결제가 나간다

- **파일** `fe/src/features/point-charge/components/ChargeConfirmPage.tsx:56-120`
- **확인 수준** 코드 추적 (BE 멱등 구현까지 파일로 대조)
- **무엇이**
  1. 충전 성공은 `result` **컴포넌트 state** 로만 표시된다(`:120`). **URL 이 바뀌지 않는다** — `/charge/confirm?amount=X` 그대로다
  2. `paymentId` 는 `useState(() => crypto.randomUUID())` 로 **마운트마다 새로 생성**된다(`:85`)
  3. 완료 화면에서 새로고침하면 재마운트 → `result` 는 `null`, `?amount=` 는 살아 있음 → **"N P 충전하기" 폼이 다시 뜬다.** 이미 충전됐다는 표시가 화면 어디에도 없다
  4. 한 번 누르면 **진짜 두 번째 충전이 나간다.** `paymentId` 가 달라 서버 멱등 방어가 걸리지 않는다
- **왜 문제인가** 서버의 `paymentId` UNIQUE 제약(`be/prisma/schema.prisma:446`, `point-transactions.service.ts:109`)이
  중복 결제를 막는 유일한 장치인데, **이 경로는 그 장치를 원리적으로 우회한다.**
  "혹시 안 됐나?" 하고 새로고침하는 것은 결제 화면에서 매우 흔한 행동이다.
  인출 쪽은 재제출마다 지갑 서명을 다시 요구해 같은 함정이 훨씬 얕다 — 대칭성이 깨진 자리다.
- **제안** 완료 결과를 URL 로 옮긴다(`/charge/result?id=…`). 그러면 새로고침이 결과 화면을 다시 그린다.
  최소 조치로는 완료 사실을 `sessionStorage` 에 남겨 같은 `amount` 로 재진입할 때 경고를 띄운다.

### 3-2. 🟠 중요 (11건)

#### `APP-01` 🟠 앱 전체에 ErrorBoundary 가 없다 — 렌더 예외 하나로 화면이 백지가 된다

- **파일** `fe/src/app/App.tsx`, `fe/src/main.tsx` (부재 확인)
- **확인 수준** 파일로 확인 — `ErrorBoundary`/`componentDidCatch`/`getDerivedStateFromError`/`errorElement` 검색 결과 **0건**
- **왜 문제인가** React 는 잡히지 않은 렌더 예외에 트리 전체를 언마운트한다. 한 화면의 한 칸이
  던지면 **앱 전부가 하얗게 된다.** 새로고침해도 같은 데이터가 와서 회복되지 않는다.
  `betting-events/lib/odds.ts` 파일 머리 주석이 이 사실을 이미 알고 있다 —
  *"fe/src 에 에러 바운더리가 없어서 여기서 던지면 상세 화면이 통째로 백지가 된다."*
  그 파일만 스스로 방어했고 나머지는 안 했다.
- **제안** `App.tsx` 최상위에 ErrorBoundary 를 하나 둔다. **이것이 이번 감사에서 레버리지가 가장 크다** —
  `XCT-05` 의 무가드 `BigInt` 7벌을 포함해 렌더 중 던지는 모든 경로의 결과를 "백지" 에서 "오류 패널" 로 바꾼다.

#### `XCT-05` 🟠 서버가 준 금액 문자열을 검증 없이 `BigInt` 에 넘긴다 (9벌 중 7벌)

- **파일** §2-2 표의 ❌ 7벌. 대표: `bets/lib/betAmount.ts:9`, `claims/lib/formatPoint.ts:9`
- **확인 수준** 파일로 확인 (BET·MSC·XCT 세 담당이 독립적으로 발견)
- **무엇이** 파서는 `typeof value.minBet !== 'string'` 까지만 본다
  (`publicBettingEventsApi.ts:61-62`, `adminBettingEventsApi.ts:173-174`).
  **숫자로 읽히는지 확인하지 않는다.** 그 값이 그대로 `BigInt()` 로 들어간다.
  형제 모듈 `odds.ts` 는 같은 종류의 값에 `UNSIGNED_INTEGER` 정규식을 걸고 그 이유를 적어 두었다.
  **같은 폴더의 두 파일이 같은 위험을 다르게 판단하고 있다.**
- **전제** 서버 계약 위반이 있어야 발동한다. 정상 동작에서는 나지 않는다.
- **왜 문제인가** 발동하면 렌더가 죽고, `APP-01` 때문에 화면 전체가 백지가 되며, 새로고침해도 같은 데이터가 온다.
  호출 지점은 `MyBetsPage`·`PlaceBetPage`·`PublicEventDetail`·`ClaimPage`·`WithdrawPage`·`WithdrawConfirmPage` 등이다.
- **제안** `odds.ts` 방식(정규식 후 `null`) 또는 `MyProfilePage` 방식(try/catch 후 원본 표시)으로 통일한다. `APP-01` 과 두 겹으로 간다.

#### `XCT-01` 🟠 `VITE_AUTH_ADAPTER` 만 키가 없으면 조용히 목업으로 떨어진다

- **파일** `fe/src/features/auth/adapters/authAdapter.ts:5`
- **확인 수준** 파일로 확인 (어댑터 선택 파일 8개 전부 대조)
- **무엇이** 이 한 줄만 다르다 — `import.meta.env.VITE_AUTH_ADAPTER ?? 'mock'`.
  나머지 7개는 전부 기본값 없이 `unknown` 으로 받아 `undefined` 를 포함한 모든 미인식 값에 던진다.
  **그리고 이 파일 바로 아래 주석이 그 위험을 정확히 설명한다** —
  *"오타가 조용히 목업으로 떨어지면 백엔드를 붙였는데 가짜 데이터가 나오는 상황을 한나절 헤맨다."*
  `?? 'mock'` 이 **키 누락**의 경우에 정확히 그 일을 한다.
- **왜 문제인가** `.env` 에 이 키만 빠지면 다른 어댑터는 전부 http 로 실서버를 보는데
  **인증만 목업으로 돈다.** 목업 계정(`admin`, ADMIN 역할)으로 로그인이 통과해 관리자 UI 가 열린다.
  실제 권한은 백엔드가 막으므로 🔴 은 아니지만, 설정 사고로서는 발견이 매우 늦다.
- **제안** `?? 'mock'` 을 지우고 나머지 7개와 같은 모양으로 맞춘다. 한 줄이다.
- ⚠️ **이 파일은 `features/auth/` 안에 있다.** §0-4 의 수정 금지 영역이므로 **담당자에게 넘긴다.**

#### `XCT-06` 🟠 목록과 상세가 같은 이벤트의 마감 시각을 다른 타임존으로 보여줄 수 있다

- **파일** §2-2 의 날짜 포맷 12벌 표. 핵심: `betting-events/BettingEventCard.tsx`(로컬) vs `betting-events/PublicEventDetail.tsx:41`(KST)
- **확인 수준** 파일로 확인 (`timeZone` 검색 결과 3건)
- **왜 문제인가** 목록과 상세가 같은 `displayClosesAt` 을 **다른 시각으로 렌더한다.**
  사용자 브라우저가 KST 가 아니면 같은 경기의 마감이 목록과 상세에서 다르게 보인다.
  베팅 마감을 잘못 안내하는 것이라 🟠 다.
- **전제** 국내 서비스라 대부분 브라우저 TZ 가 KST 다. 발생 빈도는 낮다.
- **제안** 공용 포맷 유틸 한 곳에서 타임존을 결정한다. `Asia/Seoul` 고정이 맞다 — KBO 경기 시각이다.

#### `XCT-12` 🟠 인출 3개 파일이 아직 "즉시 차감" 이라고 서술한다

- **파일** `point-withdrawal/adapters/withdrawalAdapterPort.ts`, `api/withdrawalApi.ts`, `model/types.ts`
- **확인 수준** 파일로 확인
- **무엇이** 같은 feature 의 `WithdrawConfirmPage.tsx` 는 예약 모델로 정정돼 있는데 이 셋은 그대로다.
- **왜 문제인가** 티켓 `-417` 이 베팅 쪽 "차감→예약" 문구를 정리했는데 **인출 쪽이 남았다.**
  ADR-0009 의 예약 모델과 어긋나는 서술이 API 계층에 남아, 다음 사람이 이 주석을 근거로 잘못 판단한다.
- **제안** `-417` 과 같은 방식으로 문구를 정정한다. 코드 동작 변경은 없다.

#### `PT-01` 🟠 충전 확인 화면의 중복 제출 방어가 한 겹뿐이다

- **파일** `fe/src/features/point-charge/components/ChargeConfirmPage.tsx:104-105`
- **확인 수준** 파일로 확인
- **무엇이** 가드가 `if (isSubmitting) return` — **state 하나뿐**이다. 파일에 `useRef` import 자체가 없다.
  옆의 `WithdrawConfirmPage.tsx:212,239-240,295` 는 `inFlight` ref + state 이중이다.
  그리고 `:104` 주석이 *"state 갱신 전에 두 번 눌릴 수 있다"* 고 **정확히 그 문제를 지적한 뒤 그 state 로 막는다.**
- **왜 🔴 이 아닌가** `paymentId` 가 마운트당 1회 생성이라 **두 요청이 같은 키를 쓴다.**
  서버 UNIQUE 가 두 번째를 409 로 되돌린다(파일로 확인: `schema.prisma:446`, `point-transactions.service.ts:109,162`).
  **돈이 두 번 나가지 않는다.** 다만 정당한 더블클릭에 사용자가 영문 모를 409 를 본다.
- **제안** `WithdrawConfirmPage` 와 같은 ref 래치를 넣는다.

#### `PT-02` 🟠 인출 확인 화면은 서명 대기 중에도 링크로 빠져나갈 수 있다

- **파일** `point-withdrawal/components/WithdrawConfirmPage.tsx:385-387` (대조: `ChargeConfirmPage.tsx:183-192`)
- **확인 수준** 코드 추적
- **무엇이** 충전은 "이전으로" 를 `disabled` 버튼으로 잠근다. 인출은 평범한 `Link` 다.
  `handleSubmit`(233-297)에 마운트 추적 ref 나 취소 장치가 없다.
- **왜 문제인가** MetaMask 서명 대기 중 이탈하면 `createIntent → signTypedData → requestWithdrawal`
  체인이 백그라운드에서 계속 진행된다. 접수가 성공해도 `setSubmit` 이 사라진 컴포넌트를 향하므로
  **화면에 남지 않는다.** 사용자는 인출이 안 된 줄 알지만 실제로는 접수되어 포인트가 묶여 있다.
- **제안** 진행 중에는 이동을 막거나, 최소한 마운트 여부를 ref 로 추적해 언마운트 후 `setSubmit` 을 막는다.

#### `PT-05` 🟠 인출 화면의 잔액 조회 실패에 재시도 버튼이 없다

- **파일** `point-withdrawal/components/WithdrawPage.tsx:53-107`
- **확인 수준** 파일로 확인
- **무엇이** effect 의존성이 `[userId]` 뿐이라 한 번 실패하면 다시 돌 방법이 없다.
  오류 렌더는 *"잠시 후 다시 시도해 주세요"* 문구만 보여주고 **누를 버튼이 없다.**
  같은 화면 트리의 `WalletHistory.tsx:566-579` 는 `retryCount` 패턴으로 실제 버튼을 제공한다.
- **왜 문제인가** 사용자가 인출 화면에 갇힌다. 안내는 재시도하라는데 수단이 없어 새로고침해야 한다.
  `coding.md` 의 "비동기 화면은 … 재시도를 처리한다" 요구가 빠져 있다.
- **제안** `WalletHistory` 의 `retryCount` 패턴을 그대로 쓴다.

#### `RAF-04` 🟠 응모 등록 폼이 과거 마감시각을 막지 않고, 주석은 백엔드도 안 막는다고 잘못 적었다

- **파일** `raffle-events/lib/validateCreateForm.ts:76`
- **확인 수준** 파일로 확인 (FE·BE 양쪽)
- **무엇이** FE 주석 — *"과거 시각을 막지 않는다. **백엔드가 막지 않고**(등록 시점 기준 검사가 없다)"*
  실제 BE `raffle-events.service.ts:466` — `closesAt` 이 현재 이하이면 400 `VALIDATION_FAILED` 다.
- **왜 문제인가** FE 검증이 통과시키고 서버가 400 을 준다. 관리자는 어느 칸이 틀렸는지 화면에서 안내받지 못한다.
- **제안** `validateCreateForm` 에 "마감은 현재보다 뒤" 검사를 추가하고 주석을 정정한다.

#### `RAF-05` 🟠 관리자 응모 목록이 50건에서 잘리고 페이지 이동 수단이 없다

- **파일** `raffle-events/components/AdminRaffleList.tsx`
- **확인 수준** 파일로 확인
- **무엇이** `page: 1`, `size: 50` 고정이고 쪽 이동 UI 가 없다.
- **왜 문제인가** 추첨 대상 이벤트가 50건을 넘으면 **51번째부터는 화면에서 닿을 수 없다.**
  추첨 실행은 이 목록에서만 하므로 그 이벤트들은 추첨을 못 한다.
- **제안** 쪽 이동을 붙인다. `WalletHistory` 의 `visiblePages` 패턴이 이미 저장소에 있다.

#### `APP-06` 🟠 인증 만료가 화면 상태에 반영되지 않는다 — **수정하지 않고 넘긴다**

- **파일** `app/api/client.ts:123-125`(주석), `features/auth/components/AuthProvider.tsx:22-49`
- **확인 수준** 코드 추적
- **무엇이** `client.ts` 주석은 *"TOKEN_EXPIRED 도 UNAUTHORIZED 와 같이 로그인 화면으로 보낸다"* 고 적었다.
  **그 코드가 없다.** `client.ts` 는 `ApiError` 를 던질 뿐이고, 401 을 인증 상태로 옮기는 코드가 저장소에 없다.
  `AuthProvider` 는 마운트 1회 조회와 `logIn`/`logOut` 으로만 상태를 바꾼다.
  `storage` 이벤트·`BroadcastChannel` 구독도 0건이다.
- **왜 문제인가** 세션 중 토큰이 만료되면 (1) 그 화면은 오류를 띄우지만 사용자는 여전히 로그인된 것으로 보이고
  (2) 다른 인증 화면으로 이동해도 가드가 `authenticated` 를 보고 통과시켜 거기서도 실패한다.
  **새로고침해야만 회복된다.** 다른 탭에서 로그아웃한 경우(`AUTH-03`)는 이 구조의 한 사례일 뿐이고,
  더 흔한 경로는 단순 토큰 만료다.
- **왜 안 고치는가** 두 가지다.
  1. 고칠 자리가 `AuthProvider.tsx` 인데 **임지영님이 `S15P21A503-394` 로 지금 작업 중인 영역**이다 (루트 `CLAUDE.md` §3)
  2. `client.ts` 만 고치면 공용 HTTP 계층에 인증 도메인을 넣는 것이 되어 `APP-02` 와 같은 위반을 하나 더 만든다
- **설계 선택지 (담당자용)**
  - (a) `AuthProvider` 가 `storage` 이벤트를 구독해 토큰 소멸을 감지한다 — 탭 간 문제만 푼다
  - (b) `client.ts` 가 401 을 이벤트로 방출하고(`EventTarget`) `AuthProvider` 가 구독한다 — 도메인을 client 에 넣지 않으면서 둘 다 푼다. **권장**
  - (c) 각 화면이 `ApiError.status === 401` 을 보고 처리한다 — 화면마다 중복되고 누락이 생긴다

---

## §4. 🟡 · 🔵 목록 — 고치지 않고 남긴다

사용자 지시에 따라 이 등급은 **기록만 한다.** 착수하려면 별도 티켓을 만든다.

### 4-1. 🟡 품질 (28건)

**중복 (5)** — `XCT-05` 금액 포맷 9벌 · `XCT-06` 날짜 포맷 12벌 · `PT-04` `formatAmount`/`formatPoint` 동일 구현 ·
`MSC-02` 5곳 복제 · `RAF-01` `formatDate` 6벌 (전부 §2-2 census 로 흡수)

**판정 로직 이원화 (2)** — `BET-01` `BettingEventCard.isJoinable()` vs `resolveBetGate` ·
`RAF-02` `RaffleCard` 가 `resolveRaffleStage` 를 안 쓰고 "시작 전" 을 재구현. **둘은 같은 모양의 결함이다.**

**feature 경계 (2)** — `XCT-03` `bets` ↔ `betting-events` 순환 의존, 양쪽이 서로의 비공개 내부를 직접 import ·
`XCT-04` `useBetSubmission` 이 `auth` 의 `index.ts` 를 두고 내부 경로로 간다

**공용 계층 오염 (1)** — `APP-02` `client.ts` 가 첫 줄의 자기 규칙을 어기고 도메인 오류 코드 12개를 갖는다

**접근성 (1)** — `XCT-07` 확인 흐름 3곳이 두 방식으로 갈렸고, 유일한 진짜 오버레이 모달
(`AdminRaffleList` 추첨 확인)에 **Esc 처리와 포커스 트랩이 없다**. 나머지 둘은 오버레이 없는
"확인 섹션" 에 `role="alertdialog"` 만 붙였다

**디자인 토큰 (3)** — `XCT-08` 비활성 버튼이 색 교체(12파일, 문서 규격)와 불투명도(3파일, 값이 40/50/60 제각각,
전부 `betting-events`)로 갈림 · `XCT-09` `md:` 접두사 4파일(데스크톱 전용 확정 위반) ·
`XCT-10` 문서의 8단계 spacing 에 없는 `*-5`(20px)가 3파일 5곳

**문서 드리프트 (3)** — `APP-04` `index.css` 의 heading/metric font-weight 토큰이 `design-system.md` §9 스냅샷에 없음 ·
`XCT-11` `user-withdrawable-balance.md` 가 아직 "미구현 요청" 이라 쓰는데 코드는 이미 나감 ·
`XCT-05`/`XCT-06` 의 주석이 복제 규모를 "네 곳"·"세 번째" 로 축소해 말함

**비동기 처리 (2)** — `BET-06` 목록 화면 3곳이 `controller.signal.aborted` 가드를 건너뜀 ·
`AUTH-01` `SignupWalletStep` 이 메모하지 않은 콜백을 effect 의존성에 둠

**오류 처리 (3)** — `BET-03` 관리자 정산·취소만 `toErrorView` 를 우회해 `requestId` 를 버림 ·
`AUTH-04` 세션 조회가 네트워크 실패와 파싱 실패를 구분하지 않음 ·
**신규: 응모 등록 폼이 서버가 준 `error.details` 를 버린다** (§5-2 참조)

**문구 (1, 수정 작업 중 추가 발견)** — `app/api/client.ts:43` 의 `WITHDRAW_CHAIN_REJECTED` 가
*"포인트는 차감되지 않았습니다"* 라고 말한다. **사용자에게 실제로 보이는 문자열**이고,
`-417`·`-437` 이 걷어낸 차감 어휘가 여기 남아 있다. 예약 모델에서는 *"묶였던 포인트가 다시 풀립니다"* 가 맞다.
결과가 틀린 것은 아니라(잔액은 온전하다) 🟡 로 둔다. `APP-02`(공용 계층이 도메인 문구를 갖는 문제)와 같은 자리다

**검증 누락 (1)** — `RAF-07` `prizeQuantity` 에 상한 없음(`entryAmount.ts` 에는 있음)

**기타 (6)** — `BET-02` 공개·관리자 이벤트 파서 중복이 **이미 갈라짐**(공개는 선택지 2개 강제, 관리자는 안 함) ·
`BET-04`/`MSC-01` `md:` 사용(`XCT-09` 로 흡수) · `PT-03` 목업이 빈 결과에 `totalPages` 를 1로 강제(실서버는 0) ·
`RAF-06` 비활성 CTA 스타일 2종(`XCT-08` 로 흡수) · `RAF-03` 실패 후 수량 변경 시 앞선 멱등키 상실

> `RAF-03` 은 담당이 🟠 로 올렸으나 **🟡 로 내렸다.** 멱등키를 유지해도 FE 는 그 요청의 서버 결과를
> 알 방법이 없다(409 가 성공을 뜻하는지 구분 못 한다 — 그것이 `-432` 요청의 이유다).
> 복구 경로는 원래 "내 응모 내역 확인" 이지 멱등키가 아니다.

### 4-2. 🔵 사소 (4건)

- `APP-05` 관리자 판정(`role === 'ADMIN'`)이 `AppHeader.tsx:87` 과 `AdminRouteGuard.tsx:21` 두 곳
- `AUTH-02` `signupInformationFields.ts` 만 자기 feature 의 barrel 을 경유(형제 파일은 순환 참조를 이유로 피함)
- `XCT-13` 죽은 export `canEnterAtAll`(`raffle-events`) — 아무도 쓰지 않음
- `XCT-14` 상태 칩 두 컴포넌트의 구조 중복 (주석에 이유가 있어 의도된 것으로 판단)

---

## §5. 후속 조치

### 5-1. 수정 티켓 분할안 (주제별)

| 티켓 | 주제 | 포함 발견 | 근거 |
|---|---|---|---|
| **T1** | 렌더 예외 방어 | `APP-01` · `XCT-05` | 에러 바운더리가 무가드 `BigInt` 의 결과를 바꾼다. 같이 가야 의미가 있다 |
| **T2** | 충전·인출 흐름 방어 대칭화 | `PT-06`(🔴) · `PT-01` · `PT-02` · `PT-05` | 전부 같은 두 화면 쌍의 비대칭이다. 나누면 대칭성 판단을 두 번 하게 된다 |
| **T3** | 예약 모델 문구 정정 | `XCT-12` | `-417` 의 남은 절반이다. 동작 변경이 없다 |
| **T4** | 응모 관리자 화면 | `RAF-04` · `RAF-05` | 같은 화면군이고 같은 담당 영역이다 |
| **T5** | 시각 표기 통일 | `XCT-06` | 고치려면 날짜 포맷 12벌 통합이 따라온다 — 🟡 중복 제거가 부수적으로 해결된다 |
| **넘김** | 인증 영역 | `APP-06` · `XCT-01` · `AUTH-01`~`04` | 임지영님 `-394` 영역. 코드를 건드리지 않는다 |

`XCT-01`(어댑터 기본값)은 한 줄 수정이지만 파일이 `features/auth/` 안이라 넘긴다.
**고치기 쉽다는 것이 남의 작업 영역을 건드릴 이유가 되지 않는다.**

### 5-2. 이 감사가 앞선 티켓의 오류를 둘 찾았다

**(1) `-432` 문서 두 건 중 하나가 틀렸다.** 브랜치는 push 됐고 **MR 은 아직 만들지 않았다.**

`fe/docs/api/raffle-create-validation-details.md` 는 백엔드에
*"400 응답에 `error.details` 를 달아 달라"* 고 요청한다. **이미 주고 있다.**

| 근거 | 내용 |
|---|---|
| `be/src/bootstrap.ts:38-46` | 전역 `ValidationPipe.exceptionFactory` 가 `{ field, reasons }` 배열을 실어 보낸다 |
| `be/src/modules/raffle-events/raffle-events.service.ts:464-487` | `assertConsistent` 도 같은 모양으로 `details` 를 만든다 |
| `be/src/common/filters/all-exceptions.filter.ts:80` | 봉투에 그대로 싣는다 |
| `fe/src/app/api/client.ts:126` | **FE 도 이미 꺼내고 있다** — `details: payload.error.details` |

차이는 필드 이름 하나뿐이다 — 요청한 `message: string` vs 실제 `reasons: string[]`.
**백엔드에 요청할 일이 아니라 FE 가 `reasons[0]` 을 읽으면 되는 일이다.**
→ 이 문서를 걷어내고 **"등록 폼이 서버가 준 `error.details` 를 버린다"** 는 FE 발견으로 바꾼다.

다른 한 건 `fe/docs/api/raffle-entry-conflict-codes.md` 는 **유효하다.**
409 다섯 갈래가 전부 `ERROR_CODES.CONFLICT` 이고 `details` 가 없어 한국어 `message` 매칭 외에 구분할 방법이 없다
(`raffle-entries.service.ts:226,287,295,303,335` 파일로 확인).

**(2) `-382` 의 주석이 백엔드 동작을 잘못 서술했다** — `RAF-04`. §3-2 에 있다.

### 5-3. 감사 공백 — 하지 못한 검증

- **실행 검증을 하지 않았다.** lint·typecheck·빌드·개발 서버를 돌리지 않았다(다른 세션과 5173 충돌 방지).
  수정 티켓에서 각각 실행한다
- **브라우저에서 재현하지 않았다.** `PT-06`·`PT-02`·`XCT-06` 은 코드 추적 결론이다.
  특히 `PT-06` 은 **육안 검증을 권한다** — 🔴 이고 실제 결제 경로다
- **`XCT-05` 의 발동 전제(서버가 숫자 아닌 문자열을 보내는 경로)를 백엔드에서 확인하지 않았다.**
  FE 방어 부재는 확인했으나 실제로 그런 응답이 나가는지는 보지 않았다
- **백엔드 대조는 grep 과 부분 읽기로 했다.** `-432`·`RAF-04` 관련 5개 파일만 해당 함수 전문을 읽었다
