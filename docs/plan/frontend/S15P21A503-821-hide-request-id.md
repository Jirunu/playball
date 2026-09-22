# [S15P21A503-821] 오류 안내에서 오류 번호를 숨긴다 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-821](https://ssafy.atlassian.net/browse/S15P21A503-821) |
| **브랜치** | `feature/S15P21A503-821-hide-request-id` (`origin/develop` `c2368af5` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| **레이블 · 우선순위** | `FE` · Medium |
| **상태** | 티켓이 이미 `진행 중` 이었다 (전환 불필요) |

**완료 기준** (티켓 원문)

1. 어느 화면에서도 오류 번호가 보이지 않는다 (티켓은 33곳, **실제로 세어 보니 36곳**)
2. `ApiError` 가 아닌 오류의 영문 원문이 화면에 노출되지 않는다
3. `docs/api_convention.md` 의 `requestId` 용도 서술이 실제와 맞는다
4. 오류 문구 자체(무엇이 잘못됐는지)는 그대로 보인다

---

## 1. 왜 이 작업이 필요한가

화면의 "오류 번호" 는 서버 에러 코드가 아니라
`be/src/common/filters/all-exceptions.filter.ts:47` 이 **오류마다 새로 발급하는
`randomUUID()`** 다. 36자짜리 UUID 가 빨간 배너 아래 한 줄을 차지하는데,

- 사용자가 그 값을 옮겨 적어 문의하는 경로가 실제로 운영되고 있지 않다.
  (문의 창구·티켓 양식이 없다. 사용자는 이 값을 어디에 써야 하는지 모른다.)
- 값이 매 요청 새로 발급되므로 **같은 증상을 두 번 겪으면 번호가 다르다.** 사용자가
  "아까 그 번호" 를 다시 말할 수 없다.
- 화면 폭을 UUID 가 먹고 `break-all` 로 두 줄이 되며, 정작 읽어야 할 문구를 밀어낸다.

🔴 **2026-09-21, 사용자가 "완전히 숨긴다" 로 정했다.** "자세히" 로 접어 두는 안은
고르지 않았다 — 접어 두면 여전히 UI 에 남고, 위 세 문제 중 첫째·둘째가 그대로다.

같이 처리해야 할 것이 하나 더 있다. `fe/src/app/api/errorView.ts:32` 가 `ApiError` 가
아닌 임의 `Error` 의 **원문 메시지를 그대로 화면에 흘린다.**

```ts
return { message: cause instanceof Error ? cause.message : fallback }
```

`TypeError: Cannot read properties of undefined ...` 같은 문구가 사용자에게 보인다.
방어는 `fe/src/features/betting-events/lib/detailError.ts:42-45` 한 화면에만 있고,
그 주석이 *실제로 겪은 사고*라고 적고 있다. **오류 번호만 지우면 내부 정보 노출은
그대로 남는다** — 같은 티켓에서 함께 막는다.

## 2. 지금 상태

### 2-1. 공용 계층

| 파일 | 지금 |
|---|---|
| `fe/src/app/api/client.ts:72,85,237` | `ApiError.requestId` — 봉투의 `error.requestId` 를 담는다 |
| `fe/src/app/api/errorView.ts:14` | `ErrorView = { message: string; requestId?: string }` |
| `fe/src/app/api/errorView.ts:28-33` | `toErrorView(cause, fallback)` — 42곳이 호출 |
| `fe/src/app/types.ts:48` | 응답 봉투 타입. 서버 계약 |

### 2-2. 화면에 그리는 곳 — 직접 센 전수 (`grep -rn "오류 번호\|요청 번호" fe/src --include=*.tsx` → 39줄)

39줄 중 **렌더 36줄**, 주석 2줄, 오류와 무관한 안내 문구 1줄이다.

라벨이 세 종류로 갈려 있다 — `오류 번호: ` · `오류 번호 ` · `요청 번호: `.

| # | 파일 | 줄 | 라벨 |
|---|---|---|---|
| 1 | `fe/src/features/auth/components/MyProfilePage.tsx` | 175 | `오류 번호:` |
| 2 | `fe/src/features/auth/components/SignupSignatureStep.tsx` | 157 | `오류 번호:` |
| 3 | `fe/src/features/auth/components/SignupSubmitStep.tsx` | 290 | `오류 번호:` |
| 4 | `fe/src/features/auth/components/WalletBindingStatus.tsx` | 29 | `오류 번호:` |
| 5 | `fe/src/features/bets/components/MyBetsPage.tsx` | 744 | `오류 번호` |
| 6 | `fe/src/features/bets/components/PayoutQuoteLine.tsx` | 62 | `오류 번호` |
| 7 | `fe/src/features/betting-events/components/AdminEventCreate.tsx` | 668 | `오류 번호:` |
| 8 | `fe/src/features/betting-events/components/AdminEventList.tsx` | 124 | `오류 번호:` |
| 9 | `fe/src/features/betting-events/components/AdminPendingEventList.tsx` | 200 | `오류 번호:` |
| 10 | `fe/src/features/betting-events/components/PublicEventDetail.tsx` | 208 | `오류 번호:` |
| 11 | `fe/src/features/betting-events/components/PublicEventDetail.tsx` | 940 | `오류 번호` |
| 12 | `fe/src/features/betting-events/components/PublicEventList.tsx` | 1122 | `오류 번호:` |
| 13 | `fe/src/features/chatbot/components/ChatPanel.tsx` | 165 | `오류 번호` |
| 14 | `fe/src/features/chatbot/components/FixedQuestionPanel.tsx` | 224 | `오류 번호` |
| 15 | `fe/src/features/claims/components/ClaimPage.tsx` | 308 | `오류 번호` |
| 16 | `fe/src/features/claims/components/ClaimPage.tsx` | 444 | `오류 번호` |
| 17 | `fe/src/features/game-info/components/PregameBriefPanel.tsx` | 135 | `요청 번호:` |
| 18 | `fe/src/features/game-info/components/ResultSummaryPanel.tsx` | 161 | `요청 번호:` |
| 19 | `fe/src/features/mileage/components/MileageHistory.tsx` | 77 | `오류 번호:` |
| 20 | `fe/src/features/nft-cards/components/NftDecidePage.tsx` | 505 | `오류 번호` |
| 21 | `fe/src/features/nft-cards/components/NftUploadPage.tsx` | 113 | `오류 번호` |
| 22 | `fe/src/features/nft-cards/components/NftUploadPage.tsx` | 353 | `오류 번호` |
| 23 | `fe/src/features/point-charge/components/ChargeConfirmPage.tsx` | 316 | `오류 번호` |
| 24 | `fe/src/features/point-charge/components/ChargeResultPage.tsx` | 95 | `오류 번호` |
| 25 | `fe/src/features/point-charge/components/WalletHistory.tsx` | 680 | `오류 번호:` |
| 26 | `fe/src/features/point-withdrawal/components/WithdrawConfirmPage.tsx` | 249 | `오류 번호` |
| 27 | `fe/src/features/point-withdrawal/components/WithdrawConfirmPage.tsx` | 469 | `오류 번호` |
| 28 | `fe/src/features/point-withdrawal/components/WithdrawPage.tsx` | 109 | `오류 번호` |
| 29 | `fe/src/features/raffle-events/components/AdminRaffleCreate.tsx` | 399 | `오류 번호:` |
| 30 | `fe/src/features/raffle-events/components/AdminRaffleList.tsx` | 216 | `오류 번호:` |
| 31 | `fe/src/features/raffle-events/components/AdminRaffleList.tsx` | 351 | `오류 번호:` |
| 32 | `fe/src/features/raffle-events/components/RaffleDetailPage.tsx` | 129 | `오류 번호:` |
| 33 | `fe/src/features/raffle-events/components/RaffleEntryPage.tsx` | 164 | `오류 번호:` |
| 34 | `fe/src/features/raffle-events/components/RaffleEntryPage.tsx` | 593 | `오류 번호:` |
| 35 | `fe/src/features/raffle-events/components/RaffleListPage.tsx` | 132 | `오류 번호:` |
| 36 | `fe/src/features/raffle-events/components/RaffleResultPage.tsx` | 157 | `오류 번호:` |

**렌더가 아닌 3줄**

- `SignupSignatureStep.tsx:100` · `SignupSubmitStep.tsx:64` — 주석. 딸린 코드와 함께 정리한다
- `ChargeConfirmPage.tsx:319` — *"같은 **요청 번호**로 보내므로 두 번 충전되지 않아요."*
  값을 그리는 곳이 아니라 **멱등 재시도 안내 문구**다. 화면에 번호가 하나도 없게 된 뒤에도
  "요청 번호" 라는 말이 남으면 사용자가 없는 것을 찾는다 → **"같은 요청으로" 로만 고친다**
  (뜻은 유지, 단어만 제거). 전수 검증(`grep -rF`) 도 이 줄 때문에 애매해지지 않게 된다

### 2-3. `requestId` 를 들고 다니는 파생 타입 — 지워야 이어서 사라진다

| 파일 | 지점 |
|---|---|
| `features/betting-events/lib/detailError.ts` | `DetailError.requestId` (12) · 반환 3곳 (56·57·61) |
| `features/bets/hooks/useBetSubmission.ts` | `failed` 상태 필드 (38) · 대입 (324) |
| `features/auth/components/SignupSubmitStep.tsx` | `SubmitFailure.requestId` (32) · `Omit<…,'requestId'>` (35) · 62 · 66 |
| `features/claims/components/ClaimPage.tsx` | `SubmitFailure.requestId` (81) · 대입 (96) |
| `features/point-withdrawal/components/WithdrawConfirmPage.tsx` | `SubmitFailure.requestId` (84) · 대입 (169) |
| `features/point-charge/components/ChargeConfirmPage.tsx` | `RETRYABLE` 갈래 (34) · 대입 (40) |
| `AdminEventCreate.tsx:39` · `AdminRaffleCreate.tsx:47` | `ErrorView & { … }` — **자동으로 따라 사라진다** |

## 3. 판단 세 가지 — 여기서 확정한다

### 판단 1 — `ErrorView.requestId` **필드를 없앤다** (남기고 렌더만 지우지 않는다)

근거:

- 필드를 없애면 36곳의 참조가 전부 **타입 오류로 드러난다.** 빠뜨릴 수 없다.
  남기면 화면 수가 계속 늘고 있는 지금(금요일 33곳 → 오늘 39곳) 다음 사람이 옆 화면을
  복사하면서 **다시 그린다.** 규칙을 문서가 아니라 컴파일러가 강제하게 한다.
- `ErrorView` 는 **화면용** 타입이다. 화면에 그리지 않기로 한 값이 화면용 타입에 남아
  있을 이유가 없다.
- ⚠️ **`ApiError.requestId`(`client.ts:72`)와 `ApiErrorBody`(`types.ts:48`)는 건드리지
  않는다.** 응답에는 그대로 있고, 개발자 도구 네트워크 탭에서 볼 수 있어야 한다.
  없애는 것은 **화면으로 나가는 경로 하나**뿐이다.

### 판단 2 — `Error` 원문 차단은 **공용 계층(`toErrorView`)에 둔다**

```ts
export function toErrorView(cause: unknown, fallback: string): ErrorView {
  if (cause instanceof ApiError) return { message: cause.message }
  if (cause instanceof WalletError) return { message: cause.message }
  return { message: fallback }
}
```

근거:

- 화면별로 두면 42개 호출처마다 같은 방어를 다시 써야 하고, 한 곳만 빠져도 그 화면에서만
  영문이 샌다. `detailError.ts` 의 주석이 *그 사고를 실제로 겪었다*고 적고 있다.
- 🔴 **`WalletError` 는 통과시킨다.** `WALLET_ERROR_MESSAGES`(12개)는 우리가 쓴 한국어
  안내다("MetaMask 잠금을 해제한 뒤 다시 시도해 주세요." 등). 전부 막으면 지갑 흐름 6곳
  (`useWalletBinding` · `SignupSignatureStep` · `useBetSubmission` · `ClaimPage` ·
  `NftDecidePage` · `WithdrawConfirmPage`)이 "…하지 못했어요" 한 문장으로 뭉개진다.
  이건 이 티켓이 노린 개선이 아니라 **회귀**다.
- 대가: `errorView.ts` 첫 줄 주석이 *"도메인을 모른다"* 인데 `@/features/wallet/model/types`
  를 import 하게 된다. 대안은 (a) 지갑 문구 포기 (회귀), (b) 지갑 흐름 6곳에서
  `cause instanceof WalletError ? cause.message : fallback` 을 각각 넘기기 —
  (b)는 컴파일러가 누락을 잡아주지 못해 **조용한 회귀**를 남긴다. import 한 줄이 더 싸다.
  주석에 "왜 이 하나만 예외인지" 를 적는다. 순환 참조는 없다
  (`features/wallet` 은 `@/app/api` 를 import 하지 않는다).

### 판단 3 — `detailError.ts` 는 **중복이 아니다. 남긴다** (`requestId` 만 뺀다)

`toDetailError` 가 하는 일 중 공용 계층과 겹치는 것은 "비 `ApiError` 원문 차단" 하나뿐이고,
나머지는 그 화면 고유다 — 400 → `이벤트 주소가 올바르지 않아요.`, 404 →
`이벤트를 찾을 수 없어요.`, 그리고 `retryable` 판정. 통째로 `toErrorView` 로 대체하면
주소창 직접 진입("`/events/abc`")에서 *"입력값을 확인해 주세요."* 가 뜬다 — 이 화면에서
뜻이 통하지 않는 문구다. **유지하고 `requestId` 만 뺀다.** 비 `ApiError` 분기의 주석은
"공용 계층도 막지만 이 화면은 자기 문구를 쓴다" 로 갱신한다.

## 4. 무엇을 할 것인가 — 파일 단위

1. `fe/src/app/api/errorView.ts` — `ErrorView` 에서 `requestId` 제거, `toErrorView` 를
   판단 2대로, 주석 갱신(왜 내렸는지 + 티켓 번호)
2. 파생 타입 6개(§2-3) — 필드·대입 제거
3. 컴포넌트 30개 — 렌더 블록 36개와 딸린 주석 제거. **배너 자체와 `{error.message}` 는 그대로**
4. `fe/src/features/point-charge/components/ChargeConfirmPage.tsx:319` — "같은 요청 번호로"
   → "같은 요청으로"
5. `docs/api_convention.md` — §3 의 `requestId` 줄(225)은 **지우지 않고**, 그 아래
   §4 의 `### ⟲ …(S15P21A503-749)` 와 같은 형식으로
   `### ⟲ 화면은 requestId 를 그리지 않는다 (S15P21A503-821)` 블록을 추가한다.
   적을 것: 언제·왜 내렸는지 / **그럼 이제 어떻게 추적하는지**
   (개발자 도구 네트워크 탭의 응답 본문 · 서버 로그를 시각·엔드포인트·유저로 좁히기)
6. `docs/result/frontend/S15P21A503-821-hide-request-id.md` — 결과 문서

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 의존성 · 공유 패키지 | `pnpm install --frozen-lockfile` → `pnpm --filter @app/shared build` |
| 누락 없음 | `pnpm --filter fe typecheck` — `requestId` 참조가 남아 있으면 **여기서 터진다** |
| 린트 | `pnpm --filter fe lint` (한 번만) |
| 배포 인자 빌드 | `fe.build.args` 를 export 한 뒤 `pnpm --filter fe build`. ⚠️ 인자 없이 빌드하면 259KB 죽은 번들이 "성공" 으로 끝난다 |
| 🔴 전수 | `grep -rF "오류 번호" fe/dist`·`요청 번호` **0건**, `fe/src` 도 0건 |

## 6. 하지 않을 것

- `ApiError.requestId`(`client.ts`)·`ApiErrorBody`(`types.ts`) 제거 — 응답에서 없애는 게 아니다
- 오류 배너·`{error.message}`·재시도 버튼 제거
- `app/components/NotFound.tsx` 의 `404` (오류 번호가 아니라 분류 라벨이다)
- 트랜잭션 해시 · 이벤트 id · chainId 표시
- 래플 응모의 `requestId`(멱등 키, 부르는 쪽이 만든다) · `SignupInformationStep` 의
  `requestId`(요청 경합 카운터) — **이름만 같고 오류 번호가 아니다**
- `infra/nginx/` · `infra/PROD-SETUP.md` · `be/` — 다른 에이전트 작업 중
- `pnpm --filter fe format`
- 커밋 · push · MR

## 7. 열린 질문 · 보고할 것

- **`toErrorView` 밖에 같은 누출이 3곳 더 있다** — `SignupWalletStep.tsx:71,108` ·
  `AdminBettingEventCard.tsx:72,94` · `ChargeConfirmPage.tsx:45` 가 각자
  `cause instanceof Error ? cause.message : …` 를 쓴다. **이번 범위 밖이라 고치지 않고
  보고만 한다**(CLAUDE.md §2-3). 별도 티켓이 필요하다.
- 티켓 원문(제목 외)·상위 에픽·스토리 포인트를 확인하지 못했다. 완료 기준은 지시 내용으로
  재구성한 것이다.
