# S15P21A503-436 — 충전·인출 확인 화면의 제출 방어 대칭화 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-436](https://ssafy.atlassian.net/browse/S15P21A503-436) `[FE] 충전·인출 확인 화면의 제출 방어 대칭화` |
| 계획서 | [`docs/plan/frontend/S15P21A503-433-fe-full-audit-plan.md`](../../plan/frontend/S15P21A503-433-fe-full-audit-plan.md) §3-1 `PT-06` · §3-2 `PT-01`·`PT-02`·`PT-05` |
| 브랜치 | `fix/S15P21A503-436-charge-withdraw-guard` (`develop` `4dd737f` 기준) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |

**한 줄 결과** — 충전 결과를 **자기 URL(`/charge/result?id=…`)로 옮겨** 완료 뒤 새로고침에
재결제 폼이 뜨던 경로를 없앴고(🔴 `PT-06`), 충전에 ref 래치를(`PT-01`), 인출에 진행 중 이탈
차단과 마운트 추적을(`PT-02`), 인출 잔액 조회 실패에 재시도 버튼을(`PT-05`) 넣어 두 화면의
방어 수준을 맞췄다.

---

## 0. 용어

| 말 | 뜻 |
|---|---|
| **확인 화면** | 금액을 확정하고 **실제 요청을 보내는** 화면. 충전 `/charge/confirm`, 인출 `/withdraw/confirm` |
| **`paymentId`** | 모킹 PG 결제 요청 식별자. **프런트가 만들고**, 서버 `point_transactions` 에 UNIQUE 다 — 같은 값이 두 번 오면 409 |
| **멱등 방어** | 같은 요청이 두 번 와도 한 번만 반영되게 하는 장치. 여기서는 서버의 `paymentId` UNIQUE 하나뿐이다 |
| **ref 래치(`inFlight`)** | 대입 즉시 보이는 잠금. React state 는 다음 렌더에 반영되므로 **같은 클릭 묶음 안의 두 번째 클릭**을 state 로는 못 막는다 |
| **`isBusy`** | 인출 확인 화면이 발급·서명·접수 중인 상태 |

## 1. 왜 — 결제 화면에서 새로고침은 흔한 행동이다

감사(`-433`)가 찾은 🔴 한 건이 이 티켓에 있다.

전에는 충전 성공이 **`ChargeConfirmForm` 의 컴포넌트 state** 로만 표시됐다. URL 은
`/charge/confirm?amount=X` 그대로였다. 그래서 완료 화면에서 새로고침하면

1. state 가 사라지고 `?amount=X` 만 살아남아 **충전 폼이 그대로 다시 뜬다**
2. `paymentId` 는 `useState(() => crypto.randomUUID())` 라 **마운트마다 새로 생긴다**
3. 한 번 누르면 서버가 보기에 **완전히 다른 요청**이다 — UNIQUE 제약에 걸리지 않는다

즉 이 경로는 유일한 멱등 방어를 **원리적으로 우회**했다. "혹시 안 됐나?" 하고 새로고침하는
것은 결제 화면에서 매우 흔한 행동이라, 이 경로는 실제로 밟힌다.

나머지 세 건은 같은 두 화면 쌍의 비대칭이다 — 한쪽에만 있는 방어를 반대쪽이 안 갖고 있었다.

## 2. `PT-06` — A안을 골랐다

계획서가 두 갈래를 제시했고, 지시대로 둘 다 검토했다.

| | **A안 — 결과를 URL 로** (채택) | **B안 — 완료 사실을 `sessionStorage` 에** |
|---|---|---|
| 무엇을 | 성공 후 `/charge/result?id=…` 로 `navigate(replace)` | 완료한 `paymentId`/`amount` 를 남기고 재진입 시 경고 |
| 새로고침하면 | **결과 화면이 다시 그려진다** | 폼 대신 "이미 충전하셨습니다" 안내 |
| 방어가 사라지는 조건 | 없음 — 상태가 URL 에 있다 | **스토리지가 비면 사라진다** (시크릿 창, 다른 탭, 스토리지 차단, 수동 삭제) |
| 변경 범위 | 라우트 1개 + 파일 1개 신설 + 확인 화면 정리 | 확인 화면 한 파일 |
| 뒤로가기 | 폼으로 돌아오지 않는다 (`replace`) | **폼으로 돌아온다** — 경고에 의존한다 |

**A안을 골랐다.** 이유는 하나다 — 🔴 는 *"방어가 있느냐"* 가 아니라 *"방어가 없어질 수
있느냐"* 로 판단해야 한다. B안의 방어는 브라우저 저장소라는 **지워질 수 있는 것** 위에
서 있고, 지워지는 순간 지금과 똑같은 상태로 되돌아간다. 그 조건(시크릿 창·스토리지 차단)이
드물지도 않다. 실제 결제 경로에서 "보통은 막힌다" 는 충분하지 않다.

**버린 쪽의 트레이드오프를 적어 둔다.** B안은 변경 범위가 훨씬 작다 — 라우트를 늘리지 않고,
`ChargeResultView` 를 옮기지 않아도 되고, 되돌리기도 쉽다. A안은 그 대가로 화면 하나와 경로
하나를 늘렸고, **결과를 서버에서 다시 읽는 왕복이 한 번 생겼다**(전에는 신청 응답을 그대로
그렸다). 신청 응답과 조회 응답이 같은 모양(`ChargeResult`)이라 뷰는 그대로 쓸 수 있었던 것이
A안의 비용을 크게 낮췄다 — 이 형태가 아니었다면 판단이 달라졌을 수 있다.

**A안이 새로 만든 성질 하나** — 목업 어댑터의 저장소는 메모리라 **목업으로 결과 화면을
새로고침하면 404** 가 뜬다. 실서버에서는 같은 건이 그대로 다시 읽힌다. 개발 환경의 성질이지
사용자 경로의 결함이 아니고, **어느 쪽이든 재결제 폼은 뜨지 않는다.** 그 사실을
`ChargeResultLoader` 주석에 적었다.

## 3. 구조 — 무엇이 어디에 생겼나

```
fe/src/app/
├─ routePaths.ts                                   chargeResult: '/charge/result'   🆕
└─ routes.tsx                                      AuthRouteGuard + ChargeResultPage 🆕

fe/src/features/point-charge/
├─ index.ts                                        ChargeResultPage export          🆕
└─ components/
   ├─ ChargeConfirmPage.tsx                        결과 state 제거 · navigate · ref 래치
   └─ ChargeResultPage.tsx                         🆕 결과 화면 (조회 + 폴링 뷰)

fe/src/features/point-withdrawal/components/
├─ WithdrawConfirmPage.tsx                         진행 중 이탈 차단 · 마운트 추적
└─ WithdrawPage.tsx                                잔액 조회 실패에 재시도 버튼
```

`ChargeResultPage.tsx` 의 `ChargeResultView` 와 폴링 상수는 **새로 쓴 것이 아니라
`ChargeConfirmPage.tsx` 에서 그대로 옮긴 것**이다. 결과가 자기 경로를 가졌으니 뷰도 그쪽에
사는 것이 맞다. 옮기면서 내용은 바꾸지 않았다.

## 4. 코드 — 무엇을 왜 그렇게 썼나

### 4-1. `ChargeResultPage.tsx` (신설) — `PT-06`

세 겹이다.

| 컴포넌트 | 하는 일 |
|---|---|
| `ChargeResultPage` | `?id=` 를 읽는다. 없으면 `/charge` 로 `replace` — 그릴 대상이 없다 |
| `ChargeResultLoader` | `chargeAdapter.getCharge(id)` 로 한 건을 읽는다. 로딩·오류·재시도 |
| `ChargeResultView` | 확인 화면에서 옮겨 온 결과 표시 + 확정 폴링 |

오류 화면에 **"다시 충전" 을 두지 않았다.** 실패한 것은 조회지 충전이 아니다. 여기서 재충전
버튼을 내밀면 이미 끝난 충전을 한 번 더 하게 만든다 — 이 화면이 막으려는 바로 그 사고다.
누를 수 있는 것은 **같은 건을 다시 읽기**와 **내 정보로** 둘뿐이다.

재시도는 `WalletHistory.tsx` 의 `retryCount` 패턴을 그대로 썼다 (`PT-05` 와 같은 방식).

### 4-2. `ChargeConfirmPage.tsx` — `PT-06` · `PT-01`

성공 처리가 바뀌었다.

```ts
const value = await chargeAdapter.charge({ paymentId, amount, paymentResult })
void navigate(`${ROUTE_PATHS.chargeResult}?id=${encodeURIComponent(value.id)}`, { replace: true })
```

- `replace: true` — 뒤로가기가 이 폼으로 돌아오지 않는다
- 성공 경로에서 **`setIsSubmitting(false)` 를 하지 않는다.** 이 컴포넌트는 곧 사라지고, 그
  사이 버튼은 잠겨 있어야 한다. 사라진 컴포넌트에 setState 하는 경로도 함께 없앴다
- 실패 경로에서만 `setIsSubmitting(false)` 한다

`PT-01` 은 `inFlight` ref 래치다. 104행 주석이 *"state 갱신 전에 두 번 눌릴 수 있다"* 고
정확히 그 문제를 지적하고 있었으므로 **주석을 고치지 않고 코드를 주석에 맞췄다.**

```ts
if (inFlight.current || isSubmitting) return
inFlight.current = true
```

`WithdrawConfirmPage` 와 같은 모양이다. `finally` 에서 푼다.

> `PT-01` 이 🔴 가 아니었던 이유는 그대로다 — 더블클릭의 두 요청은 **같은 `paymentId`** 라
> 서버 UNIQUE 가 두 번째를 409 로 되돌린다. 돈이 두 번 나가지 않고, 사용자가 영문 모를 409 를
> 보는 것이 문제였다. 🔴 는 `paymentId` 가 **달라지는** `PT-06` 쪽이다.

### 4-3. `WithdrawConfirmPage.tsx` — `PT-02`

두 가지를 넣었다.

**(1) 진행 중 이탈 차단.** "이전으로 돌아가기" 가 평범한 `<Link>` 였다. `disabled` 를 걸 수
없어서 충전 쪽(`ChargeConfirmPage`)과 같은 모양 — `useNavigate` + `disabled={isBusy}` 버튼 —
으로 바꿨다. `SECONDARY_BUTTON` 에 `disabled:` 유틸리티를 덧붙였다(같은 상수를 쓰는 로더의
`<Link>` 에는 `:disabled` 가 성립하지 않아 영향이 없다).

**(2) 마운트 추적.** 버튼은 브라우저 뒤로가기·로그아웃·세션 만료를 막지 못한다. 사라진
컴포넌트에 `setSubmit` 을 하면 접수 결과가 어디에도 그려지지 않고, 사용자는 인출이 안 된 줄
알지만 실제로는 포인트가 묶여 있다. `handleSubmit` 안의 `setSubmit` 7곳을 얇은 래퍼로 바꿨다.

```ts
const isMounted = useRef(true)
useEffect(() => {
  isMounted.current = true
  return () => { isMounted.current = false }
}, [])

const showSubmit = (next: Submit) => {
  if (!isMounted.current) return
  setSubmit(next)
}
```

`isMounted.current = true` 를 effect **본문에도** 둔 이유가 있다. StrictMode 는 개발에서
effect 를 걸었다 정리하고 다시 건다 — 되돌리지 않으면 첫 정리 이후 영영 거짓으로 남아 화면이
아무것도 그리지 않는다.

> ⚠️ **요청에 `AbortSignal` 을 물리지 않았다.** 발급·접수는 쓰기다. 끊으면 접수가 됐는지
> 모르게 되고, 그 상태가 이 화면에서 가장 위험하다(`deductionUnknown` 이 존재하는 이유와 같은
> 판단). 요청은 끝까지 가게 두고 **그리는 것만** 멈춘다.

### 4-4. `WithdrawPage.tsx` — `PT-05`

effect 의존성이 `[userId]` 뿐이라 한 번 실패하면 다시 돌 수 없는데, 오류 화면에는
*"잠시 후 다시 시도해 주세요"* 문구만 있고 누를 것이 없었다. `WalletHistory.tsx:566-579` 의
`retryCount` 패턴을 **그대로** 가져왔다 — 새 방식을 만들지 않았다.

```ts
const [retryCount, setRetryCount] = useState(0)
useEffect(() => { /* … */ void retryCount /* … */ }, [userId, retryCount])
```

버튼은 `setState({ kind: 'loading' })` → `setRetryCount(v => v + 1)` 순서로 누른다. 로딩으로
되돌려야 누른 것이 화면에 보인다.

## 5. 충전·인출 대칭성 — 이 변경 뒤

| 방어 | 충전 (전 → 후) | 인출 (전 → 후) |
|---|---|---|
| 결과가 URL 에 있다 | ❌ → ✅ `/charge/result?id=` | ❌ → ❌ (아래 설명) |
| 완료 후 새로고침에 재제출 폼 | 🔴 뜬다 → ✅ 안 뜬다 | ✅ 안 뜬다 (서명이 다시 필요) |
| ref 래치 (`inFlight`) | ❌ → ✅ | ✅ → ✅ |
| state 가드 | ✅ `isSubmitting` | ✅ `isBusy`·`accepted` |
| 진행 중 이탈 차단 | ✅ `disabled` 버튼 | ❌ `<Link>` → ✅ `disabled` 버튼 |
| 마운트 추적 | ✅ (성공 시 navigate — setState 자체가 없다) | ❌ → ✅ `isMounted` |
| 결과 불명 실패에 재시도 금지 | ✅ `UNCERTAIN` | ✅ `deductionUnknown` |
| 조회 실패 재시도 버튼 | ✅ `WalletHistory` · 🆕 결과 화면 | ❌ → ✅ `WithdrawPage` |
| 쓰기 요청에 `AbortSignal` | ✅ 안 붙임 | ✅ 안 붙임 |

**인출 결과를 URL 로 옮기지 않은 것은 의도다.** 이 티켓의 범위가 아니고, 그쪽의 함정이
훨씬 얕다 — 재제출마다 ① 지갑 서명을 새로 요구하고 ② 확인 화면이 진입할 때마다 서버 잔액으로
금액을 다시 검증한다(`WithdrawConfirmLoader`). 새로고침해도 **한 번 더 누르는 것만으로는**
인출이 나가지 않는다. 대칭을 맞추려면 인출 결과에도 경로를 주는 것이 맞지만, 그 판단은
별도 티켓이 할 몫으로 남긴다 (§7).

## 6. 검증

저장소 루트에서 각각 한 번씩 실행했다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | 통과 (진단 없음) |
| `pnpm --filter fe lint` | 통과 (oxlint 진단 없음) |
| `npx prettier --check <바뀐 7파일>` | `All matched files use Prettier code style!` |

`prettier` 는 **바뀐 파일만 `--check`(읽기 전용)** 로 확인했다. 저장소 전체 포맷은 돌리지
않았다.

### 하지 못한 검증

- **브라우저에서 재현하지 않았다.** 다른 세션이 5173 을 쓰고 있어 개발 서버를 띄우지 않았다.
  아래 네 가지는 **코드 추적 결론**이다.
- `PT-06` 육안 검증 — 충전 완료 → 새로고침 → **폼이 아니라 결과가 보이는가.** 감사 계획서
  §5-3 도 이 항목에 육안 검증을 권했다. **머지 전에 사람이 한 번 밟아 보기를 권한다**
- `PT-02` — 서명 대기 중 "이전으로 돌아가기" 가 실제로 잠기는가 (MetaMask 서명 창 필요)
- `PT-05` — 네트워크를 끊고 인출 화면에 들어가 재시도 버튼이 실제로 다시 조회하는가
- 자동화 테스트가 없다. `fe` 에 테스트 러너가 없어 이 티켓에서 추가하지 않았다

## 7. 남은 위험 · 안 한 것

- **인출 결과도 컴포넌트 state 다.** 위 §5 대로 함정은 얕지만 비대칭은 남아 있다.
  `/withdraw/result?id=…` 를 줄지는 별도 판단이 필요하다 — 이 티켓 범위 밖이다
- **목업으로 결과 화면을 새로고침하면 404** 다(§2). 개발 환경 한정이고 실서버는 다시 읽힌다.
  시연 중 새로고침하면 "충전 건을 찾을 수 없습니다" 가 뜰 수 있다는 것을 팀이 알고 있어야 한다
- **`ChargeConfirmPage` 의 `paymentId` 는 여전히 마운트마다 새로 생긴다.** 바꾸지 않았다 —
  URL 로 결과를 옮기면서 "완료 뒤 같은 폼으로 되돌아오는" 경로 자체가 사라졌기 때문이다.
  사용자가 `/charge` 에서 같은 금액으로 **다시 들어오면** 새 `paymentId` 로 새 충전이 되는데,
  이것은 결함이 아니라 의도다(두 번 충전하려는 사용자를 막을 이유가 없다)
- **`fe/src/features/auth/` 는 한 줄도 건드리지 않았다.** 다른 담당자 작업 영역이다
- 감사 §4 의 🟡·🔵(금액 포맷 중복 `XCT-05`, `formatAmount`/`formatPoint` 동일 구현 `PT-04`
  포함)는 **이 티켓의 범위가 아니라 그대로 두었다**
- 목업 결제 문구(`※ 목업 단계입니다`, `※ 포인트는 실제로 소각되고…`)는 손대지 않았다


---

## 부록. 검증 뒤 보완 — 목업이 새로고침을 견디게 했다 (2026-09-10)

`PT-06` 수정의 요지는 **"완료 화면을 새로고침해도 재결제 폼이 뜨지 않는다"** 이고,
그 확인은 **새로고침해 보는 것**으로만 할 수 있다.

그런데 목업 저장소가 모듈 변수(`const rows = new Map()`)라 새로고침에 사라진다.
→ 목업으로 결과 화면을 새로고침하면 결과가 아니라 **404 가 뜬다.**
**고쳐 놓고 눈으로는 고장난 것처럼 보이는 상태**가 된다. 육안 검증이 이 환경에서 이뤄지므로 그대로 둘 수 없었다.

`fe/src/features/point-charge/adapters/mockChargeAdapter.ts` 의 `rows` 를 `sessionStorage` 에 실었다.

| 판단 | 근거 |
|---|---|
| `sessionStorage` (not `localStorage`) | 탭을 닫으면 사라져 목업 시나리오가 세션 사이에 누적되지 않는다 |
| 읽기·쓰기 전부 try/catch | 시크릿 창·스토리지 차단에서 목업이 아예 못 뜨는 것이 더 나쁘다. 실패하면 빈 채로 간다 |
| **목업 어댑터에만** 넣었다 | 실 어댑터는 이 코드를 쓰지 않는다. 프로덕션 동작에 영향이 없다 |

**남는 차이**: 잔액 목업 원장(`earnPoints`)은 여전히 메모리라 새로고침에 되돌아간다.
결과 화면이 그려지는 것과 무관하고, 이 티켓에서 더 벌리지 않았다.
