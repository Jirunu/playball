# S15P21A503-435 — 렌더 예외로 화면이 백지가 되는 경로 차단 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-435](https://ssafy.atlassian.net/browse/S15P21A503-435) |
| 근거 문서 | [`docs/plan/frontend/S15P21A503-433-fe-full-audit-plan.md`](../../plan/frontend/S15P21A503-433-fe-full-audit-plan.md) §3-2 `APP-01`·`XCT-05`, §2-2 금액 포맷 census |
| 브랜치 | `fix/S15P21A503-435-render-exception-guard` (`develop` `4dd737f` 기준) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |

**한 줄 결과** — 감사 분할안의 **T1(렌더 예외 방어)** 이다. 던지는 쪽(무가드 `BigInt` 6벌)과
받는 쪽(앱 최상위 ErrorBoundary)을 **두 겹으로** 막았다. 어느 한쪽만으로는 의미가 약하다 —
바운더리만 두면 값 하나 때문에 화면 전체가 폴백이 되고, 가드만 두면 다른 경로의 예외에 여전히 백지가 된다.

---

## 1. 왜 — 백지가 되는 경로가 실재했다

React 는 잡히지 않은 렌더 예외에 **트리 전체를 언마운트한다.** `fe/src` 전체에
`ErrorBoundary`/`componentDidCatch`/`getDerivedStateFromError`/`errorElement` 가 **0건**이었다
(`APP-01`). 한 칸이 던지면 앱 전부가 하얘지고, 새로고침해도 같은 데이터가 와서 회복되지 않는다.

던지는 쪽은 금액 포맷 함수다. 파서는 `typeof value.minBet !== 'string'` 까지만 보고
**숫자로 읽히는지는 확인하지 않는다.** 그 값이 그대로 `BigInt()` 로 들어간다(`XCT-05`).
같은 폴더의 `betting-events/lib/odds.ts` 는 이미 이 위험을 알고 스스로 방어했고,
그 파일 머리 주석이 *"fe/src 에 에러 바운더리가 없어서 여기서 던지면 상세 화면이 통째로 백지가 된다"*
고 적어 두었다. **이 티켓이 그 주석의 전제를 없앤다.**

## 2. 구조 — 무엇이 어디에 생겼나

```
fe/src/app/
├─ components/ErrorBoundary.tsx        🆕 클래스 컴포넌트 (React 19 에도 함수형 대안이 없다)
└─ App.tsx                             헤더 + main 을 바운더리로 감쌈

fe/src/features/
├─ bets/lib/betAmount.ts               formatPoint try/catch + checkBetAmount 한계값 3개 가드 + 주석 정정
├─ claims/lib/formatPoint.ts           formatPoint try/catch
├─ mileage/lib/formatMileage.ts        formatMileage try/catch
├─ point-charge/lib/chargeAmount.ts    formatAmount try/catch
├─ point-withdrawal/lib/withdrawAmount.ts  formatPoint try/catch
└─ raffle-events/lib/formatMileage.ts  formatMileage try/catch
```

`features/auth/` 는 **한 줄도 건드리지 않았다.** 임지영님 `S15P21A503-394` 영역이다
(`MyProfilePage.tsx` 는 선례로 읽기만 했다).

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 바운더리를 캔버스 안쪽·헤더 바깥쪽에 뒀다

```tsx
<div className="min-h-screen bg-n-25 text-navy">   {/* 캔버스는 App 이 계속 깐다 */}
  <ErrorBoundary>
    <AppHeader />
    <main className="mx-auto max-w-content px-4 py-6"><AppRoutes /></main>
  </ErrorBoundary>
</div>
```

**트레이드오프가 갈린 지점이다.** 두 자리가 후보였다.

| 자리 | 얻는 것 | 잃는 것 |
|---|---|---|
| `<AppRoutes/>` 만 감싼다 | 폴백에서도 헤더 내비게이션이 살아 있다 | **헤더가 던지면 여전히 백지다** |
| 헤더까지 감싼다 (선택) | 앱이 그리는 모든 것을 덮는다 | 폴백에 내비게이션이 없다 → **재시도 버튼이 유일한 탈출구** |

티켓이 "`App.tsx` 최상위" 를 지시했고, 감사의 요구도 *"렌더 중 던지는 모든 경로"* 였다.
헤더를 예외로 두면 그 요구가 부분적으로만 충족된다. 대신 **폴백에 재시도 버튼을 필수로 뒀다** —
없으면 사용자가 갇힌다. 캔버스 `div` 는 App 에 남겨 폴백이 레이아웃 클래스를 복제하지 않게 했다
(폴백은 `main` 컨테이너만 다시 만든다).

### 3-2. `componentDidCatch` 는 로그를 찍지 않고 `componentStack` 을 챙긴다

이 저장소 `fe/src/` 에는 `console.*` 이 **한 곳도 없다.** React 19 는 개발 모드에서 바운더리가
잡은 예외를 이미 콘솔에 보고하므로 여기서 또 찍을 이유가 없다. 대신
**`getDerivedStateFromError` 가 받지 못하는 값**인 `info.componentStack` 을 state 에 담아
개발 모드 상세에 쓴다. 두 메서드가 각자 다른 일을 한다.

### 3-3. 오류 내용은 `import.meta.env.DEV` 로 가른다

스택에는 내부 파일 경로와 함수 이름이 실려 있다. 사용자 화면에는 문구만 내보내고,
상세(`error.stack` + `componentStack`)는 개발 모드에서만 `<details>` 로 연다.
색·간격은 전부 `index.css` 토큰이고 hex·`[...]` 임의값을 새로 만들지 않았다.
폴백 구조·문구 톤은 `NotFound.tsx` 를, 재시도 버튼 클래스는
`point-charge/WalletHistory.tsx:572` 를 그대로 따랐다.

### 3-4. 포맷 함수는 `null` 이 아니라 **원본 문자열**을 돌려준다

`odds.ts` 선례(정규식 후 `null`)와 `MyProfilePage` 선례(try/catch 후 원본) 중 **후자를 골랐다.**

이 여섯 함수는 반환 타입이 `string` 이고 **호출부가 JSX 안에서 바로 쓴다.**
`null` 로 바꾸면 `MyBetsPage`·`PlaceBetPage`·`PublicEventDetail`·`ClaimPage`·`WithdrawPage`·
`WithdrawConfirmPage` 등 호출부를 전부 고쳐야 하고, 그 자리마다 "값 없음" 표시를 새로 설계해야 한다.
**이 티켓의 목적은 던지는 것을 막는 것이지 표시 규격을 바꾸는 것이 아니다.**

원본을 그대로 보여주는 것이 사용자에게도 문의에도 낫다 — 금액을 못 읽었다고 화면을 죽이는 것보다
서버가 준 값을 보여주면 무엇이 왔는지가 화면에 남는다.

**단점을 적어 둔다.** `BigInt('')` 는 던지지 않고 `0n` 이다. 서버가 빈 문자열을 주면
`try/catch` 가 걸리지 않고 화면에 `0` 이 뜬다. 표시 자리라 판단에 쓰이지 않으므로 받아들였다.

### 3-5. `checkBetAmount` 의 한계값만 정규식으로 갔다 — 판정에 쓰이는 값이라서

```ts
function toLimit(value: string): bigint | null {
  return /^\d+$/.test(value) ? BigInt(value) : null
}
```

`limits.minBet`·`maxBet`·`pointBalance` 는 **표시가 아니라 판정**에 쓰인다. try/catch 로는
모자라다 — `BigInt('')` 는 `0n`, `BigInt('0x10')` 은 `16n` 이라 **조용히 다른 수로 판정한다.**
셋 중 하나라도 못 읽으면 비교가 성립하지 않으므로 `VALID` 를 내주지 않고
*"베팅 한도를 확인할 수 없습니다"* 로 막는다. 여기서 통과시키면 화면이 "걸 수 있다" 고 안내한 뒤
서버가 거절한다.

같은 파일 38-39행 주석 — *"정규식을 통과한 뒤에만 BigInt 를 부르므로 BigInt 가 던지는 경로가 없다"* —
는 **입력값에만 참이고 한계값에는 거짓이었다.** 정정했다(`§2-1` 모순 표의 네 번째 줄).

## 4. 하지 않은 것

- **포맷 함수 통합.** 금액 포맷 9벌은 `XCT-05` 의 🟡 부분이고 감사가 별도 등급으로 분류했다.
  각 파일에서 제자리 방어만 했다. 여섯 파일에 같은 세 줄이 늘었다 — **중복이 한 겹 더 두꺼워졌다는 사실은
  통합 티켓의 근거로 남는다.**
- **`raffle-events/lib/entryAmount.ts` 의 `format`.** census 표에 ❌ 로 올라 있지만
  **인자가 `bigint` 라 던질 수 없다**(파일로 확인). 고칠 것이 없다.
  다만 같은 파일 `checkEntryQuantity` 안의 `BigInt(limits.entryPrice)`·`BigInt(limits.mileageBalance)`
  는 `checkBetAmount` 와 **정확히 같은 모양의 무가드 호출**이다. 티켓이 지시한 목록 밖이라 고치지 않았고,
  후속으로 남긴다 (지금은 ErrorBoundary 가 결과를 백지에서 폴백으로 바꾼다).
- **`features/auth/`.** `XCT-01`(`?? 'mock'`) 을 포함해 손대지 않았다.
- **`canWithdrawAtAll`·`entryCost` 등 다른 무가드 `BigInt`.** census 표의 7벌 밖이다.

## 5. 검증

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe lint` | 통과 (oxlint, 경고 0) |
| `pnpm --filter fe typecheck` | 통과 (`tsc -b`, 오류 0) |

각각 **한 번씩만** 실행했다. `react(set-state-in-effect)`·`react(refs)` 에 걸리지 않았다 —
`componentDidCatch` 는 effect 가 아니다.

## 6. 하지 못한 검증

- **브라우저에서 재현하지 않았다.** 다른 세션이 5173 을 쓰고 있어 `pnpm fe:dev` 를 띄우지 않았다.
  확인하지 못한 것: 폴백이 실제로 그려지는 모양, 재시도 버튼이 상태를 되돌린 뒤 정상 화면이 복구되는지,
  개발 모드 상세의 `componentStack` 이 채워지는지. **육안 검증을 권한다** — 일부러 던지는 컴포넌트를
  임시로 넣어 확인하는 것이 가장 빠르다.
- **`pnpm fe:build` 를 돌리지 않았다.** `import.meta.env.DEV` 가 프로덕션 번들에서 실제로 죽은 코드로
  제거되는지(= 스택 문구가 번들에 남지 않는지) 확인하지 못했다. Vite 의 정적 치환이므로 제거되는 것이
  맞지만 **실측하지 않았다.**
- **발동 전제를 백엔드에서 확인하지 않았다.** 서버가 숫자로 읽히지 않는 금액 문자열을 실제로 내려보내는
  경로가 있는지는 보지 않았다. `XCT-05` 는 원래 "서버 계약 위반이 있어야 발동" 하는 방어다.
- **테스트를 쓰지 않았다.** 이 저장소에 FE 테스트 스크립트가 없고 팀 합의 없이 추가하지 않기로 되어 있다.

## 6-2. 검증 뒤 보완한 것 (2026-09-10)

에이전트 작업을 검토하면서 두 가지를 더 손봤다.

### (1) 폴백에 "처음으로" 를 추가했다 — 재시도만으로는 탈출구가 아니다

원래 폴백에는 "다시 시도" 하나뿐이었다. 그런데 **원인이 서버가 준 값이면 재시도는 듣지 않는다** —
상태를 비우고 같은 화면을 다시 그리는데 같은 값이 다시 와서 즉시 폴백으로 돌아온다.
헤더까지 폴백에 덮여 있으므로 그 순간 사용자가 이동할 수단이 **주소창밖에 없다.**

`<Link>` 로는 풀리지 않는다. 라우터로 이동하면 주소만 바뀌고 바운더리의 `error` 상태는 그대로라
폴백이 계속 남는다. 그래서 **의도적으로 `<a href>`** 를 썼다 — 전체 새로고침이 이 자리에서는
성능 문제가 아니라 **유일하게 확실한 복구 수단**이다. 코드에 그 이유를 주석으로 남겼다.

### (2) `raffle-events/lib/entryAmount.ts` 도 같은 방어를 받았다

에이전트가 §4 후속으로 넘긴 항목인데, **`checkBetAmount` 와 정확히 같은 모양의 결함**이라
같은 티켓에서 처리하는 것이 맞다고 판단했다. 그 파일도 *"BigInt 가 던지는 경로가 없다"* 는
같은 거짓 주석을 갖고 있었다.

| 자리 | 처리 |
|---|---|
| `checkEntryQuantity` 의 `entryPrice`·`mileageBalance` | `toLimit` 로 읽고, 못 읽으면 **통과시키지 않는다** |
| `canEnterAtAll` | 못 읽으면 `true` — 값 하나 때문에 입력창을 막지 않는다. 실제 판정은 `checkEntryQuantity` 가 한다 |
| `entryCost` (미리보기) | 못 읽으면 빈 문자열 |

`EntryInvalidCode` 에 **`'UNREADABLE'` 을 새로 추가했다.** `INSUFFICIENT` 로 뭉치지 않은 이유가 있다 —
그 코드는 재시도 분기에 쓰이는데(S15P21A503-378), **잔액이 모자란 것과 잔액을 못 읽은 것은 다른 상황이다.**
소비자는 `RaffleEntryPage.tsx:306` 한 곳뿐이고 `INSUFFICIENT` 만 특별 취급하므로 영향이 없다.

**남은 흠 하나를 적어 둔다.** `entryCost` 가 빈 문자열을 돌려주면 미리보기 줄이
`formatMileage('')` 를 거치는데 `BigInt('')` 는 던지지 않고 `0n` 이라 **"0 M" 으로 보인다.**
공짜처럼 읽힐 수 있다. 다만 그 상황에서는 `checkEntryQuantity` 가 `UNREADABLE` 로 제출을 막고
사유를 띄우므로 **잘못 응모되지는 않는다.** 표시만 다듬는 일이라 이 티켓에서 더 벌리지 않았다.

## 7. 남은 위험

- 폴백은 **헤더까지 덮는다.** 재시도 버튼이 상태를 되돌려도 **같은 렌더가 다시 던지면 즉시 폴백으로
  돌아온다** — 서버가 계속 같은 값을 주는 경우가 그렇다. 그래서 §6-2 에서 "처음으로" 를 추가했다.
  §3-1 의 트레이드오프를 뒤집을 근거가 생기면 바운더리를 `<AppRoutes/>` 안쪽으로 옮긴다.
- 바운더리는 **렌더 예외만** 잡는다. 이벤트 핸들러·비동기 콜백의 예외는 여기 오지 않는다.
  그쪽은 각 화면의 `toErrorView` 경로가 계속 담당한다.
- 감사 분할안의 **T2(`PT-06` 🔴 포함)·T3·T4·T5 는 그대로 남아 있다.**
