# [S15P21A503-821] 오류 안내에서 오류 번호를 숨긴다 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-821](https://ssafy.atlassian.net/browse/S15P21A503-821) · `작업` · `FE` · Medium |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| **브랜치** | `feature/S15P21A503-821-hide-request-id` (`origin/develop` `c2368af5` 기준) |
| **계획서** | [`docs/plan/frontend/S15P21A503-821-hide-request-id.md`](../../plan/frontend/S15P21A503-821-hide-request-id.md) |
| **결과 한 줄** | 화면에서 오류 번호를 그리던 **36곳을 전부 지우고**, `ErrorView` 에서 필드 자체를 없애 다시 그릴 수 없게 했다. 같은 자리에서 `ApiError` 가 아닌 오류의 **영문 원문 누출도 공용 계층에서 막았다.** |

---

## 0. 용어 — `requestId` 가 무엇인가

백엔드가 오류를 낼 때마다 `be/src/common/filters/all-exceptions.filter.ts` 가
`randomUUID()` 를 하나 만들어 응답 봉투에 실어 보낸다.

```json
{ "success": false,
  "error": { "code": "NOT_FOUND", "message": "요청한 정보를 찾을 수 없습니다.",
             "requestId": "3f1c…36자" } }
```

이 값이 화면에서 **"오류 번호"**(일부 화면은 "요청 번호")라는 이름으로 빨간 배너 아래에
찍히고 있었다. 서버 에러 코드(`NOT_FOUND` 같은 것)와는 다른 값이다.

⚠️ **이번 작업은 이 값을 응답에서 없애는 것이 아니다.** 응답 · 서버 로그 · 개발자 도구
네트워크 탭에는 그대로 있다. **화면에 그리는 경로 하나만** 잘랐다.

## 1. 구조 — 무엇이 어디서 바뀌었나

```
docs/
  api_convention.md                      ← §3 에 "화면은 그리지 않는다" 블록 추가 (+30줄)
  plan/frontend/S15P21A503-821-….md      ← 새 파일 (계획서)
  result/frontend/S15P21A503-821-….md    ← 새 파일 (이 문서)

fe/src/
  app/api/errorView.ts                   ← 🔴 진원지. 타입에서 requestId 제거 + 원문 누출 차단
  features/
    …/lib · hooks (파생 타입 6개)          ← requestId 를 들고 다니던 자리 제거
    …/components (컴포넌트 30개)           ← 화면에 그리던 블록 36개 제거
```

숫자로:

| 구분 | 수 |
|---|---|
| 바뀐 파일 | **34** (`fe/src` 33 + `docs/api_convention.md` 1) · 새 문서 2 |
| 지운 렌더 지점 | **36** (`오류 번호: ` 19 · `오류 번호 ` 15 · `요청 번호: ` 2) |
| 사라진 타입 필드 | **7** (`ErrorView` · `DetailError` · `SubmitState.failed` · `SubmitFailure` ×3 · `SubmitError.RETRYABLE`) |
| 고친 문구 | **1** (`ChargeConfirmPage` 의 "같은 요청 번호로" → "같은 요청으로") |
| `fe/src` diff | +37 / −180 |

**건드리지 않은 것** (계획서 §6 그대로)

- `fe/src/app/api/client.ts` 의 `ApiError.requestId` · `fe/src/app/types.ts` 의 봉투 타입
- 오류 배너 · 오류 문구 · 재시도 버튼
- `app/components/NotFound.tsx` 의 `404`(분류 라벨) · 트랜잭션 해시 · 이벤트 id · chainId
- 래플 응모의 `requestId`(멱등 키) · `SignupInformationStep` 의 `requestId`(요청 경합 카운터)
  — **이름만 같고 오류 번호가 아니다**
- `be/` · `infra/`

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `fe/src/app/api/errorView.ts` — 진원지 하나

```ts
export type ErrorView = { message: string }        // requestId 를 없앴다

export function toErrorView(cause: unknown, fallback: string): ErrorView {
  if (cause instanceof ApiError) return { message: cause.message }
  if (cause instanceof WalletError) return { message: cause.message }
  return { message: fallback }                     // 그 밖의 Error 는 message 를 버린다
}
```

**판단 1 — 필드를 남기지 않고 없앴다.** 렌더만 지우고 필드를 남기면 다음 사람이 옆 화면을
복사하며 다시 그린다(이 화면들은 지난 금요일 33곳에서 오늘 39곳으로 늘었다). 없애면 36곳의
참조가 **전부 컴파일 오류로 드러나** 빠뜨릴 수 없다. 실제로 `tsc -b` 가 전수 점검 역할을
했다. 규칙을 문서가 아니라 컴파일러가 강제한다.

**판단 2 — 원문 누출 차단을 공용 계층에 뒀다.** 전에는 마지막 줄이
`cause instanceof Error ? cause.message : fallback` 이라 `TypeError: Cannot read properties
of undefined` 같은 내부 문구가 그대로 화면에 떴다. 호출처가 42곳이라 화면별로 막으면 반드시
한 곳이 빠진다(그래서 지금까지 `detailError.ts` **한 곳에만** 방어가 있었다).

🔴 **`WalletError` 만 예외로 통과시킨다.** `WALLET_ERROR_MESSAGES` 12개는 우리가 쓴 한국어
안내다("MetaMask 잠금을 해제한 뒤 다시 시도해 주세요."). 전부 막으면 지갑 흐름 6곳이
"…하지 못했어요" 한 문장으로 뭉개진다 — 티켓이 노린 개선이 아니라 회귀다.
**대가**: 이 파일 첫 줄 주석이 *"도메인을 모른다"* 인데 `@/features/wallet/model/types` 를
import 하게 됐다. 대안(호출처 6곳에서 각각 분기)은 컴파일러가 누락을 잡아주지 못해 조용한
회귀를 남기므로 import 한 줄이 더 싸다고 봤다. 순환 참조는 없다 — `features/wallet` 은
`@/app/api` 를 import 하지 않는다. 이유는 함수 주석에 적어 뒀다.

### 2-2. 파생 타입 6곳 — 값을 나르던 통로를 끊었다

`ErrorView` 만 고치면 화면까지 값을 날라 주던 중간 타입이 남는다. 다음을 함께 지웠다.

| 파일 | 지운 것 |
|---|---|
| `features/betting-events/lib/detailError.ts` | `DetailError.requestId` · 반환 3곳 |
| `features/bets/hooks/useBetSubmission.ts` | `SubmitState.failed.requestId` · 대입 1곳 |
| `features/auth/components/SignupSubmitStep.tsx` | `SubmitFailure.requestId` · `Omit<…,'requestId'>` → `SubmitFailure` |
| `features/claims/components/ClaimPage.tsx` | `SubmitFailure.requestId` · 대입 1곳 |
| `features/point-withdrawal/components/WithdrawConfirmPage.tsx` | `SubmitFailure.requestId` · 대입 1곳 |
| `features/point-charge/components/ChargeConfirmPage.tsx` | `SubmitError.RETRYABLE.requestId` · 대입 1곳 |

`AdminEventCreate.tsx` · `AdminRaffleCreate.tsx` 의 `SubmitError` 는 `ErrorView & { … }` 라
**자동으로 따라 사라졌다.**

**판단 3 — `detailError.ts` 는 중복이 아니라고 보고 남겼다.** 공용 계층과 겹치는 것은 "비
`ApiError` 원문 차단" 하나뿐이고, 400 → *"이벤트 주소가 올바르지 않아요."*, 404 →
*"이벤트를 찾을 수 없어요."* 와 `retryable` 판정은 그 화면 고유다. 통째로 `toErrorView` 로
바꾸면 주소창 직접 진입(`/events/abc`)에서 *"입력값을 확인해 주세요."* 가 떠 뜻이 통하지
않는다. `requestId` 만 빼고 주석에 "공용 계층도 막지만 여기는 자기 문구를 쓴다" 를 적었다.

### 2-3. 컴포넌트 30개 — 배너는 그대로, 번호 줄만 제거

전부 같은 모양이라 기계적으로 지웠다. 딸려 있던 설명 주석
(*"서버가 낸 오류에만 붙는다"*, *"UUID 36글자라 … break-all"*)도 함께 지웠다. 근거가 사라진
주석은 다음 사람을 헷갈리게 한다.

```diff
   <p className="text-body-sm break-words text-failed">{error.message}</p>
-  {/* 서버가 낸 오류에만 붙는다 (S15P21A503-250). */}
-  {error.requestId === undefined ? null : (
-    <p className="mt-1 text-body-sm break-all text-failed">오류 번호: {error.requestId}</p>
-  )}
   <button …>다시 시도</button>
```

곁가지 둘:

- `PayoutQuoteLine.tsx` — 자식이 하나만 남아 쓸모없어진 `<>…</>` 를 함께 걷어냈다
  (내 변경 때문에 생긴 껍데기다)
- `ChargeConfirmPage.tsx` — *"같은 **요청 번호**로 보내므로 두 번 충전되지 않아요."* 는 값을
  찍는 자리가 아니라 멱등 재시도 안내였다. 화면에 번호가 하나도 없어진 뒤에 이 말이 남으면
  사용자가 없는 것을 찾는다 → **"같은 요청으로"** 로 단어만 바꿨다(뜻은 그대로)

### 2-4. `docs/api_convention.md` — 문서와 코드를 다시 맞췄다

§3 의 *"`requestId` 는 모든 에러 응답에 있다. 사용자가 알려 준 값으로 서버 로그를 찾는다"*
줄은 **지우지 않았다.** 응답 계약은 바뀌지 않았기 때문이다. 대신 §4 의
`### ⟲ … (S15P21A503-749)` 와 같은 형식으로 블록을 하나 덧붙였다.

- **언제·왜 내렸는지** — 2026-09-21 결정. 번호를 받아 줄 창구가 없고, 오류마다 새로 발급돼
  "아까 그 번호" 가 성립하지 않으며, UUID 가 정작 읽어야 할 문구를 밀어냈다
- **그럼 이제 어떻게 추적하는지** — ① 개발자 도구 네트워크 탭의 응답 본문에 `requestId` 가
  그대로 있다 ② 서버 로그는 **시각 · 엔드포인트 · 유저**로 좁힌다 ③ 화면에는 `code` 로 고른
  한국어 문구만 남는다
- **대가** — 스크린샷 한 장으로는 그 요청을 곧바로 특정할 수 없다(§4 참고)

## 3. 검증

| 단계 | 명령 | 결과 |
|---|---|---|
| 의존성 | `pnpm install --frozen-lockfile` | Done (18.2s) |
| 공유 패키지 | `pnpm --filter @app/shared build` | 성공 |
| 타입 | `pnpm --filter fe typecheck` (`tsc -b`) | **통과** — 남은 `requestId` 참조 없음 |
| 린트 | `pnpm --filter fe lint` (oxlint) | **통과** (각각 한 번만 실행) |
| 배포 인자 빌드 | `fe.build.args` 의 `VITE_*` 14개 export 후 `pnpm --filter fe build` | 성공. `index-*.js` **732.57 kB** (gzip 204 kB) — 인자 없이 빌드했을 때 나오는 죽은 번들이 아니다 |

**전수 확인**

```
grep -rF "오류 번호" fe/dist   → 0건
grep -rF "요청 번호" fe/dist   → 0건
grep -rF "오류 번호" fe/src    → 0건
grep -rF "요청 번호" fe/src    → 0건
번들 생존 확인: "같은 요청으로" 1건 · "불러오지 못했어요" 1건 (문구는 살아 있다)
```

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 장애 문의 추적 경로가 사라졌다 — 이 작업의 대가

전에는 사용자가 "오류 번호 3f1c…" 를 불러 주면 서버 로그에서 **그 요청 한 건**을 바로 집을
수 있었다. 이제 그 입구가 없다. 남은 방법은 **시각 · 엔드포인트 · 유저로 좁히는 것**뿐이고,
동시 접속이 많은 시간대·같은 엔드포인트에서 여러 건이 걸리면 어느 것인지 확정할 수 없다.
스크린샷으로 들어오는 문의는 특히 그렇다 — 화면에 남는 단서가 한국어 문구 하나뿐이다.

되돌릴 때는 **"번호를 받아 줄 창구"(문의 양식·채널)를 먼저 만들고** 나서 되돌린다. 창구
없이 번호만 다시 띄우면 지금과 같은 상태로 돌아간다.

### 4-2. 같은 종류의 누출이 3곳 더 남아 있다 (범위 밖 — 보고만 한다)

`toErrorView` 를 거치지 않고 각자 `cause instanceof Error ? cause.message : …` 를 쓰는
자리가 있다. **이번 티켓 범위가 아니라 고치지 않았다**(루트 `CLAUDE.md` §2-3).

- `fe/src/features/auth/components/SignupWalletStep.tsx:71,108`
- `fe/src/features/betting-events/components/AdminBettingEventCard.tsx:72,94`
- `fe/src/features/point-charge/components/ChargeConfirmPage.tsx:45`

세 곳 모두 `WalletError`·`ApiError` 가 아닌 오류가 오면 영문 원문이 뜬다. **별도 티켓이
필요하다.**

### 4-3. 실행하지 못한 검증

- **브라우저 실제 확인을 하지 못했다.** FE 전용 테스트 스크립트가 없고(`fe/AGENTS.md`),
  오류 상태 36곳을 실제로 띄워 보려면 각 실패 응답을 재현해야 한다. 근거로 삼은 것은
  `tsc -b` 통과와 번들 문자열 0건이다. **레이아웃이 깨졌는지는 눈으로 보지 않았다** —
  다만 지운 것이 배너 안의 마지막·중간 `<p>` 한 줄뿐이라 위험은 낮다고 본다
- `pnpm --filter fe format` 은 지시대로 실행하지 않았다. 지운 것이 줄 단위라 포맷이
  깨질 자리는 없다고 판단했다
- `pnpm test`·`pnpm depcruise` 는 BE 대상이라 실행하지 않았다

### 4-4. 티켓·커밋 상태

- 티켓은 착수 시점에 이미 **`진행 중`** 이었다(상태 전환 필요 없었다). 머지 후 `완료` 로
  바꾸는 것은 남아 있다
- **커밋 · push · MR 을 하지 않았다.** 지시대로 작업 트리에 변경만 남겼다
