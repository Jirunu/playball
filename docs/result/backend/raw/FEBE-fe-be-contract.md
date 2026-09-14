# [S15P21A503-352] FE ↔ BE 계약 정합 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `FEBE-01~16` |
| **감사 대상** | `fe/src/**/api/ ↔ BE DTO` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

전수 대조를 마쳤다. 먼저 **전제로 받은 "확정 사실" 두 건이 현재 코드와 다르다** — 코드를 우선한다(CLAUDE.md §3).

---

# FE ↔ BE API 계약 전수 대조 감사

## 0. 전달받은 "확정 사실" 정정 (재조사 결과)

| # | 전달받은 내용 | 실제 코드 | 근거 |
|---|---|---|---|
| 1a | FE `ERROR_MESSAGES` 에 `BET_*`·`CLAIM_*` 문구가 없어 폴백이 나간다 | **틀림.** `BET_*` 5종, `CLAIM_*` 4종, `WITHDRAW_*` 3종이 전부 있다 | `fe/src/app/api/client.ts:30-51` |
| 1b | `TOKEN_EXPIRED` 는 BE 가 안 던져 죽은 분기다 | **틀림.** BE `sessionExpired()` 가 던지고 두 곳에서 호출된다 | `be/src/modules/auth/auth.service.ts:295, 329, 365-367` |
| 1c | `SIGNATURE_INVALID` 문구가 FE 에 없다 | **맞음.** 다만 BE 가 `AppException` 에 한국어 문구를 실어 보내므로 폴백까지 가지 않는다 | `be/.../bets.service.ts:391`, `client.ts:75` |
| 2 | `-335` 내 참가 내역이 **목업 어댑터로만** 돈다 | **틀림.** `httpBetsAdapter` 가 실제 `GET /api/v1/me/claims` 를 부르고 있고, FE 요청 문서도 **"✅ 반영 완료 — 이 문서는 닫혔습니다(2026-09-08)"** 로 닫혔다. 남은 것은 **소스 주석만 옛날 상태**라는 점이다 | `fe/src/features/bets/api/betsApi.ts:189`, `fe/docs/api/my-bets.md:9-25` |
| 3 | 인출 응답 `{id,status,amount,chainId,txHash}`(201), 폴링 `GET /me/withdrawals/:id`, 잔액 없음 | **맞음** (`@Post()` 에 `@HttpCode` 없음 → 201) | `be/.../withdrawals.controller.ts:83`, `create-withdrawal.response.dto.ts:18-56` |
| 4 | ADR-0009 로 `pointBalance` 의미가 "가용 베팅액" | **맞고, 그것이 최대 결함의 원인이다** → FEBE-01 | `be/src/modules/users/users.service.ts:70` |

---

## A. 발견 사항

### 🔴 FEBE-01 — 인출 화면이 "가용 **베팅**액"을 "인출 가능액"으로 표시한다 (ADR-0009 회귀)

**위치** FE `fe/src/features/point-withdrawal/components/WithdrawPage.tsx:139-147`, `WithdrawConfirmPage.tsx:119,151` ↔ BE `be/src/modules/users/users.service.ts:70`, `be/src/balance/ledger.ts:630,644`

**문제** `GET /api/v1/me` 의 `pointBalance` 는 ADR-0009 이후 `(soft−softReserved) + (hard−hardReserved)` = **가용 베팅액**이다. 인출이 실제로 보는 값은 `hard − hardReserved`(`availableForWithdraw`)이고, **그 값을 내려주는 엔드포인트가 없다.** FE 는 `pointBalance` 를 그대로 "인출 가능액"으로 라벨링하고, 그 값으로 인출 금액 상한까지 검증한다.

**근거 (양쪽)**
```ts
// be/src/balance/ledger.ts:20-21 (주석), 630/644 (함수)
// 가용 베팅액 = (softBalance − softReserved) + (hardBalance − hardReserved)
// 가용 인출액 =                                hardBalance − hardReserved
export function availableForBet(...)      // ← GET /me 가 쓰는 것
export function availableForWithdraw(...) // ← withdrawals.service.ts:683 에서만 쓰이고 노출 안 됨
```
```ts
// be/src/modules/users/users.service.ts:70
pointBalance: availableForBet(user).toString(),
```
```tsx
// fe/.../WithdrawPage.tsx:133-147
 * 인출 가능액.
 * `GET /me` 의 `pointBalance` 를 그대로 쓴다. …
      <p className="text-body-sm text-n-400">인출 가능액</p>
      <span className="text-h2 tabular-nums">{formatPoint(pointBalance)}</span>
```
```ts
// be/src/common/errors/codes.ts (WITHDRAW_INSUFFICIENT_BALANCE 주석)
// 인출이 보는 것은 **가용 인출액(`hardBalance − hardReserved`)** 이다 — 체인에 실재하는
// 토큰만 소각할 수 있어 Soft 를 쓸 수 없다 (S15P21A503-355).
```

**영향** 충전 직후(민팅 확정 전) Soft 가 있는 사용자에게 **인출 불가능한 금액이 인출 가능액으로 표시**된다. `WithdrawConfirmPage.tsx:151` 의 사전 검증도 같은 값을 쓰므로 통과하고, 지갑 서명까지 마친 뒤 접수에서 `422 WITHDRAW_INSUFFICIENT_BALANCE` 로 떨어진다. 로컬 Hardhat(즉시 확정)에서는 안 드러나고 **Polygon Amoy 로 옮기는 순간 상시 재현**된다 — ADR-0009 §맥락이 명시한 그 구간이다.

**수정 방향 (BE 우선)** `GET /api/v1/me` 응답에 `withdrawableBalance`(= `availableForWithdraw`) 를 추가한다. ADR-0009 §결과가 *"화면이 미확정/확정/묶인 금액을 구분해 보여줄 수 있다"* 를 이점으로 들었는데 **API 가 그 구분을 내주지 않아 이점이 실현되지 않은 상태**다. 이상적으로는 `soft`·`hard`·`softReserved`·`hardReserved` 4칸 또는 파생 2칸을 내린다. **FE 는** 그 필드로 인출 화면을 바꾸고, `pointBalance` 라벨은 "베팅 가능 포인트"로 고친다. `pointBalance` 필드명 유지는 유효하지만 **의미가 갈라진 두 화면이 같은 필드를 쓰는 것이 문제**이므로 합의 사항이다.

**확인 수준** 코드 정독 · 실행 미검증

---

### 🟠 FEBE-02 — `/me/point-transactions` 가 `BURNED` 를 주면 FE 파서가 목록 전체를 throw 한다

**위치** FE `fe/src/features/point-charge/api/chargeApi.ts:22-24,38-45,105-113` ↔ BE `be/src/modules/point-transactions/dto/my-point-transactions.response.dto.ts:51`

**문제** BE 원장 목록의 `status` 는 `POINT_TRANSACTION_STATUSES`(`REQUESTED|PAID|BURNED|COMPLETED|FAILED`)인데, FE 는 그 목록 요소를 `parseChargeResult` 로 검증하고 그 안의 `isChargeStatus` 는 `CHARGE_STATUSES`(`REQUESTED|PAID|COMPLETED|FAILED`) — **`BURNED` 가 빠졌다.**

```ts
// be/.../my-point-transactions.response.dto.ts:36-51
    enum: POINT_TRANSACTION_STATUSES,   // REQUESTED, PAID, BURNED, COMPLETED, FAILED
  status!: PointTransactionStatus;
```
```ts
// fe/.../chargeApi.ts:22-24, 41-45
function isChargeStatus(value: unknown): value is ChargeStatus {
  return typeof value === 'string' && (CHARGE_STATUSES as readonly string[]).includes(value)
}
…
    !isChargeStatus(value.status) ||
  ) { throw new TypeError('충전 응답 형식이 올바르지 않습니다.') }
```

**영향** 현재는 FE 가 항상 `direction=CHARGE` 를 붙여 호출해서(`historySource.ts:81`) 터지지 않는다. **`historySource.ts` 를 지우고 서버 목록 하나로 전환하는 순간** — 그 파일 주석(`:27`)이 예고한 바로 그 전환 — WITHDRAW 줄이 섞이면서 **내역 표가 통째로 뜨지 않는다.**

**수정 방향 (FE)** `parseWalletHistoryRow` 가 `POINT_TRANSACTION_STATUSES` 를 쓰거나, 방향별 상태 유니온(`PointTransactionState`, `@app/shared`)으로 검증한다. BE 는 정상이다.

**확인 수준** 코드 정독 · 실행 미검증

---

### 🟠 FEBE-03 — 공개 목록 파서가 선택지 **정확히 2개**를 강제한다. BE 는 2~255개를 허용한다

**위치** FE `fe/src/features/betting-events/api/publicBettingEventsApi.ts:46` ↔ BE `be/src/modules/betting-events/dto/create-betting-event.request.dto.ts:54-60`

```ts
// fe/.../publicBettingEventsApi.ts:45-48
function parseBettingEvent(value: unknown): BettingEvent {
  if (!isRecord(value) || !Array.isArray(value.options) || value.options.length !== 2) {
    throw new TypeError('이벤트 응답 형식이 올바르지 않습니다.')
  }
```
```ts
// be/.../create-betting-event.request.dto.ts:54-60
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(255)
```

**영향** 선택지 3개짜리 이벤트가 하나라도 만들어지면 **공개 목록 페이지 전체가 렌더되지 않는다**(요소 하나가 던지면 `items.map` 이 던진다). 관리자 폼은 2개만 만들지만(`AdminEventCreate.tsx`), API·시드·다른 클라이언트는 막지 않는다. 참고로 **관리자 목록 파서(`adminBettingEventsApi.ts:145-161`)에는 이 제약이 없어** 같은 데이터에 두 화면이 다르게 반응한다.

**수정 방향 (합의)** 2지선다 고정이 제품 결정이면 **BE DTO 를 `@ArrayMaxSize(2)` 로 좁혀** 계약을 한 곳에서 강제한다. 아니면 FE 가 길이 검사를 풀고 관리자 파서와 맞춘다.

---

### 🟠 FEBE-04 — `aiSummary` 를 BE 가 어디서도 내려주지 않는다 (정산 요약 기능이 http 모드에서 죽어 있음)

**위치** FE `fe/src/features/betting-events/api/publicBettingEventsApi.ts:72`, `components/BettingEventCard.tsx:52-53` ↔ BE `betting-events-page.response.dto.ts` / `betting-event-detail.response.dto.ts` (**필드 없음**)

```tsx
// fe/.../BettingEventCard.tsx:52-53
{event.status === 'SETTLED' && event.aiSummary ? (
  <p className="mt-3 text-body-sm">경기 요약: {event.aiSummary}</p>
```

**영향** `-300` 이 만든 "정산 완료 이벤트 AI 요약" 이 **목업에서만 보이고 http 모드에서는 항상 안 보인다.** 이미 `docs/result/backend/S15P21A503-185-bet-placement.md:203` 와 `docs/plan/backend/S15P21A503-181-event-detail-odds.md:173` 이 *"FE·BE 가 합의해야 한다"* 로 남긴 미해결 건이며, **아직 합의되지 않았다.**

**수정 방향 (합의 → BE)** `ai_contents` 를 조인해 목록/상세 DTO 에 `aiSummary: string | null` 을 넣거나, 기능을 접고 FE 필드를 제거한다.

---

### 🟠 FEBE-05 — 내 베팅의 정산 근거 3종·마일리지가 BE 응답에 없어 화면 칸이 상시 빈다

**위치** FE `fe/src/features/bets/api/betsApi.ts:298-306, 321` ↔ BE `be/src/modules/claims/dto/my-claims.response.dto.ts` (**`totalPool`·`winnerPool`·`rake`·`mileageAmount` 전부 없음**)

```ts
// fe/.../betsApi.ts:298-306, 316-321
    totalPool:  optionalNullableString(value.totalPool,  '…'),
    winnerPool: optionalNullableString(value.winnerPool, '…'),
    rake:       optionalNullableString(value.rake,       '…'),
    /* 🔴 **여기만 던지지 않는다.** 서버가 아직 주지 않는 필드라(S15P21A503-338 요청 중) … */
    mileageAmount: typeof value.mileageAmount === 'string' ? value.mileageAmount : null,
```
BE `MyClaimItemDto` 가 실제로 주는 필드: `eventId, eventTitle, eventStatus, optionIndex, optionLabel, amount, winningOptionIndex, settledAt, payoutAmount, claimStatus, claimedAt, claimTxHash, betStatus, createdAt, betTxHash, chainId, rejectReason, isHit` — 18칸. 위 4칸은 없다.

**영향** 화면이 죽지는 않는다(관대한 파서). 다만 정산 내역 근거와 마일리지 칸이 **영구히 비어 있다.** 열려 있는 요청 문서 두 건(`fe/docs/api/my-bets-settlement-pool.md`, `fe/docs/api/my-bets-mileage.md`)이 아직 미반영이다.

**수정 방향 (BE)** `MyClaimItemDto` 에 4칸을 추가하거나, 반영 불가면 두 요청 문서를 명시적으로 닫고 FE 가 칸을 지운다.

---

### 🟠 FEBE-06 — BE 가 주는 `pendingFinalization` 을 FE 확정 화면이 버린다 (-326)

**위치** FE `fe/src/features/betting-events/api/adminBettingEventsApi.ts:145-195` (파서가 필드를 매핑하지 않음), `components/AdminBettingEventCard.tsx:24-32, 95-113` ↔ BE `be/.../dto/admin-betting-events-page.response.dto.ts:94-106`

```ts
// be/.../admin-betting-events-page.response.dto.ts:94-106
export class AdminBettingEventItemDto extends BettingEventItemDto {
  pendingFinalization!: PendingFinalizationDto | null;  // kind, winningOptionIndex, chainId, txHash, nonce, requestedAt
}
```
```tsx
// fe/.../AdminBettingEventCard.tsx:24, 113  ← 로컬 state 뿐
const [settlementResult, setSettlementResult] = useState<SettleBettingEventResponse | null>(null)
…
                확정 요청이 반영 대기 중입니다.
```

**영향** "확정 요청 접수됨 / 인덱서 반영 대기" 표시가 **컴포넌트 로컬 state 로만 존재**한다. 새로고침·페이지 이동·다른 관리자 세션에서는 사라져 **같은 이벤트에 확정 요청을 두 번 보내게 된다**(BE 는 `EVENT_ALREADY_FINALIZED` 409 로 막지만 가스와 혼선이 발생). BE 는 이 문제를 풀라고 필드를 이미 내려주고 있다.

**수정 방향 (FE)** 관리자 목록 파서에 `pendingFinalization` 을 추가하고, 카드의 대기 표시를 로컬 state 가 아니라 이 값으로 그린다. `grep -rn "pendingFinalization" fe/src` → **0건**.

---

### 🟠 FEBE-07 — 202 뒤 폴링 규약이 관리자 화면에만 없다

**위치** FE `AdminEventCreate.tsx:316-326`, `AdminBettingEventCard.tsx:95-113` (폴링 없음) ↔ BE `admin-betting-events.controller.ts:58, 166, 218` (전부 `@HttpCode(HttpStatus.ACCEPTED)`)

| 흐름 | BE 상태 | FE 폴링 | 상한 도달 문구 |
|---|---|---|---|
| 충전 `POST /point-transactions/charges` | 201 | ✅ 3s / 60s (`ChargeConfirmPage.tsx:367,377,411`) | ✅ |
| 수령 `POST /claims` | **202** | ✅ 3s / 60s (`ClaimPage.tsx:35,41,184`) | ✅ `:511` |
| 인출 `POST /point-transactions/withdrawals` | 201 | ✅ 3s / 60s (`WithdrawConfirmPage.tsx:389,395,428`) | ✅ `:522` |
| 이벤트 생성 `POST /admin/betting-events` | **202** | ❌ 없음 | ❌ 안내 문구만 |
| 확정 `POST /admin/betting-events/:id/settlement` | **202** | ❌ 없음 | ❌ |
| 취소 `POST /admin/betting-events/:id/cancellation` | **202** | ❌ 없음 | ❌ |

**영향** 관리자는 반영 여부를 목록 수동 새로고침으로만 확인한다. 생성은 `GET /admin/betting-events/pending` 이 대체 경로로 있지만(FEBE-06 참고) 확정·취소에는 그런 것도 없다.

**수정 방향 (FE)** 세 화면에 같은 3초/60초 폴링을 붙인다. 확정·취소는 `pendingFinalization` 이 `null` 이 되는 것을 종료 조건으로 쓸 수 있다(FEBE-06 과 한 티켓).

---

### 🟡 FEBE-08 — `GET /api/v1/bets/quotes` 를 FE 가 전혀 부르지 않는다

**위치** BE `be/src/modules/bets/bets.controller.ts:52-92`, `dto/payout-quote.response.dto.ts` ↔ FE **소비자 없음** (`grep -rn "quotes\|expectedPayout" fe/src` → 0건)

BE 는 `available`·`expectedPayout`·`oddsBp`·`oddsBlockNumber` 를 내려주는 견적 API 를 구현해 두었는데, `PlaceBetPage.tsx` 에는 예상 수령액 표시가 아예 없다(`grep -n "예상\|payout\|배당"` → 0건). **견적 관련 새 코드·필드가 FE 에 반영되지 않았다.**

**수정 방향 (합의)** FE 가 베팅 화면에 예상 수령액을 붙이거나, 안 쓸 거면 BE 가 엔드포인트를 유지할 이유를 문서화한다.

---

### 🟡 FEBE-09 — 목록의 `oddsBp`·`oddsBlockNumber` 를 FE 파서가 버린다

**위치** FE `publicBettingEventsApi.ts:30-39`(`parseOption` 이 `optionIndex`·`label` 만), `:85-108`(페이지 파서가 `oddsBlockNumber` 미수용) ↔ BE `betting-events-page.response.dto.ts:32`(`oddsBp!: string`), `:153`(`oddsBlockNumber!: string | null`)

**영향** 목록 카드에 배당을 못 띄운다(상세로 들어가야 보인다). `oddsBlockNumber` 는 "이 배당은 몇 번 블록 기준" 을 알려주는 값인데 상세에서도 버려진다 — **늦게 도착한 응답을 가려낼 근거가 사라진다.**

**수정 방향 (FE)** 목록 옵션 타입에 `oddsBp` 를 추가하고, 상세 파서에서 `oddsBlockNumber` 를 살린다.

---

### 🟡 FEBE-10 — 페이지 수준 전적 통계 3종을 FE 가 버린다

**위치** BE `my-claims.response.dto.ts:208-234`(`hitRate`, `settledBets`, `hitBets`) ↔ FE `betsApi.ts:376-395`(파서가 `items/page/size/totalElements/totalPages` 만)

`grep -rn "hitRate|settledBets|hitBets" fe/src` → **0건**. FE 요청 문서(`my-bets.md:22-24`)가 *"요청하지 않았는데 함께 온 것"* 으로 기록해 두었지만 소비하지 않는다. BE 주석(`:295`)이 *"목록이 `?status=QUEUED` 로 좁혀져 있어도 이 값은 내 전적 전체다"* 라고 정의를 명시해 두었으므로 FE 가 붙이기 쉬운 상태다.

---

### 🟡 FEBE-11 — 시간 표시가 화면마다 타임존 고정 여부가 다르다

`timeZone: 'Asia/Seoul'` **고정함**: `MyBetsPage.tsx:29-33`, `PlaceBetPage.tsx:34-38`, `PublicEventDetail.tsx:18-22`
`timeZone` **없음**(브라우저 로컬): `BettingEventCard.tsx:10-13`, `AdminPendingEventList.tsx:18-21`, `MileageHistory.tsx:29`, `WalletHistory.tsx:112`, `auth/lib/nonceExpiry.ts:22`

BE 응답은 전부 ISO 8601 UTC 다(`docs/api_convention.md:196`). 해외/타임존 변경 환경에서 **같은 마감 시각이 목록 카드와 상세에서 다르게 보인다.** 요청 방향(`toOffsetIso` 가 `+09:00` 을 붙이는 것, `adminBettingEventsApi.ts:40-42`)은 BE `@Matches(UTC_OFFSET_SUFFIX)`(`create-betting-event.request.dto.ts:68-70`)와 정확히 일치한다 — **문제는 표시 쪽뿐이다.**

**수정 방향 (FE)** 포맷터를 공용 모듈로 모으고 전부 `Asia/Seoul` 로 고정한다.

---

### 🟡 FEBE-12 — `CLAIM_STATUSES`·`ASSETS` 가 `@app/shared` 밖에서 두 벌로 산다

- `CLAIM_STATUSES`: BE `be/src/modules/claims/claim-status.ts:13-19` ↔ FE `fe/src/features/claims/model/types.ts:38-49`. **값 5종은 현재 일치**하나 공용 패키지에 없어 한쪽만 바뀌면 조용히 갈라진다. FE 주석(`bets/model/types.ts:136-139`)이 *"`CANCELED`/`CANCELLED` 로 목록이 통째로 죽었던 것과 같은 종류의 사고"* 라며 같은 위험을 이미 겪었다고 적어 두었다.
- `ASSETS`(`POINT|MILEAGE`): BE `list-my-point-transactions.query.dto.ts:27` ↔ FE `HISTORY_ASSETS`(`point-charge/model/types.ts:84`). BE 가 *"`@app/shared` 에 두지 않는다"* 를 근거와 함께 적어 두었으므로 **의도된 중복**이다 — 보고만 한다.

**수정 방향 (합의)** `CLAIM_STATUSES` 는 `@app/shared/statuses.ts` 로 올린다(`BET_STATUSES` 등과 같은 자리).

---

### 🟡 FEBE-13 — `credentials: true` 인데 FE 는 쿠키를 쓰지 않는다

**위치** BE `be/src/bootstrap.ts:52-55` ↔ FE `fe/src/app/api/client.ts:100-110`

```ts
// be/src/bootstrap.ts
  app.enableCors({ origin: config.get('CORS_ORIGIN', { infer: true }), credentials: true });
```
```ts
// fe/src/app/api/client.ts:100-102
    // 쿠키를 쓰지 않는다. 리프레시 토큰을 두지 않기로 확정되어 httpOnly 쿠키가
    // 필요 없어졌고, 액세스 토큰은 Authorization 헤더로만 보낸다.
```
`credentials: true` 는 불필요하게 표면을 넓힌다(단, `origin` 이 와일드카드가 아니므로 지금 당장의 취약점은 아니다). Origin 은 BE 기본값 `http://localhost:5173`(`env.schema.ts:13`)·`be/.env.example:2` ↔ FE `vite.config.ts:14-18` `strictPort: true` 로 **정확히 일치**한다. **배포 도메인 설정은 `infra/` 에서 확인되지 않았다 — 미검증.**

**수정 방향 (BE)** `credentials` 를 제거하거나, 남기는 이유를 주석으로 남긴다.

---

### 🟡 FEBE-14 — `StalePendingEventDto.category` 를 FE 파서가 버린다

BE `stale-pending-events.response.dto.ts:24`(`category!: string`) ↔ FE `adminBettingEventsApi.ts:229-251`(6칸만 매핑). 화면에 종목이 안 뜬다. `staleMinutes` 는 FE 가 `1`(`:27`), BE 는 `@Min(1) @Max(10080)`(`stale-pending-events.query.dto.ts:28,31`) — **일치**.

---

### 🔵 FEBE-15 — 소스 주석 5곳이 "BE 에 엔드포인트가 없다" 로 남아 있다 (전부 이미 생겼다)

| FE 위치 | 주석 내용 | 실제 |
|---|---|---|
| `bets/api/betsApi.ts:185-189` | *"⚠️ 아직 없는 엔드포인트다 … `me/claims` 가 `CONFIRMED` 만 조회해서"* | `status` 필터 개방됨 (`list-my-claims.query.dto.ts:56-67`) |
| `bets/model/types.ts:204-206` | *"BE 에 내 베팅 목록 조회가 없어 … 요청해 둔 상태"* | 반영 완료 |
| `bets/adapters/betsAdapterPort.ts:28` | *"붙일 엔드포인트가 아직 없다 … 목업만 실제 데이터를 낸다"* | 틀림 |
| `point-charge/api/chargeApi.ts:84-88` | *"⚠️ 백엔드에 아직 이 엔드포인트가 없다"* | `my-point-transactions.controller.ts:30,44` 존재 |
| `point-charge/lib/historySource.ts:15-16` | *"통째로 주는 API 가 백엔드에 없다 … 실제로 있는 것은 인출 전용 뿐"* | 틀림 |

**영향** 다음 사람이 목업 전용이라 믿고 실제 계약을 다시 조사하게 된다. 특히 `historySource.ts` 는 **존재 이유가 사라졌는데 유지되고 있다**(자기 주석 `:27` 이 *"백엔드가 원장 목록을 내주면 이 파일은 사라진다"* 라고 예고). 지우기 전에 FEBE-02 를 먼저 고쳐야 한다.

### 🔵 FEBE-16 — `fe/docs/api/my-point-transactions.md` 가 닫히지 않았다

문서(`:26-30`)가 *"백엔드 컨트롤러를 훑어보면 그 경로가 없습니다"* 라고 적혀 있으나 `-205` 가 구현했다(`be/src/modules/point-transactions/my-point-transactions.controller.ts`, 다섯 축 `page/size/direction/status/asset/q` 전부 수용). `my-bets.md` 처럼 "✅ 반영 완료" 로 닫아야 한다.

---

## B. 확인했으나 문제 없음 (일치 계약)

| 계약 | 근거 |
|---|---|
| **응답 봉투** `{success,data}` / `{success:false,error:{code,message,details,requestId}}` | `response.interceptor.ts:53` ↔ `app/types.ts:41-46`, `client.ts:118-131`. 페이지 정보를 봉투 형제가 아니라 `data` 안에 두는 것도 양쪽 합치 (`api_convention.md:136-137,285`) |
| **BigInt → 문자열** 직렬화 | `response.interceptor.ts:22-31` ↔ FE 가 금액·id 를 문자열로만 다룸. **`Number()` 로 금액을 변환하는 곳이 FE 에 한 곳도 없다** — `odds.ts:79,85` 도 `BigInt` 다 |
| **EIP-712** 발급 응답 무가공 전달 | `bets/lib/toSubmitRequest.ts:26-33`, `point-withdrawal/lib/toSubmitRequest.ts:21-26` 이 `document.message` 에서만 값을 꺼낸다. `typedDataSigning.ts:47-50` 이 문서를 `JSON.stringify` 로 그대로 전달. **`@app/shared` 로 재구성하는 것은 목업 어댑터뿐**(`mockBetsAdapter.ts:1`, `mockClaimsAdapter.ts:6`, `mockWithdrawalAdapter.ts:6`) → 체인 거절 위험 없음 |
| `chainId`·`verifyingContract` 출처 | 전부 **BE intent 응답**. FE `targetChain`(`networks.ts:46-66`)은 지갑 네트워크 안내에만 쓰고 서명 문서에 넣지 않는다. Amoy(80002) 도 `KNOWN_CHAINS` 에 이미 있음 |
| `deadline` 유닉스 초 정수 강제 | FE 파서 3종이 `typeof message.deadline !== 'number'` 로 거부(`betsApi.ts:100`, `claimsApi.ts:94`, `withdrawalApi.ts:84`) ↔ BE `@IsInt() @Min(1)`(`create-bet.request.dto.ts:73-77` 등) |
| `nonce`·`amount` 문자열 (78자 이하 10진) | FE 그대로 전달 ↔ BE `@Matches(/^[1-9]\d{0,77}$/)` |
| **지갑 논스 메시지 한 글자 대조** | BE 발급 `buildChallengeMessage`(`wallet-challenge.ts:82-87`) → 응답 `message` → FE `signMessage(address, message)` 가 **문구를 손대지 않고 그대로**(`messageSigning.ts:30-37`, 주석 `:24`) → BE 검증이 같은 함수로 재조립(`:186`). 발급·검증이 같은 코드라 불일치 여지가 구조적으로 없음 |
| 지갑 주소 대소문자 | BE `AuthUserDto.walletAddress` *"항상 소문자로 저장·반환한다"*(`auth-user.dto.ts:16`), `issueWalletChallenge` 가 `toLowerCase()`(`:103`), 검증도 `toLowerCase()`(`:185,190`) ↔ FE `parseAuthUser` 가 `toLowerCase()`(`authApi.ts:47`), 요청도 소문자(`:119,127`). 체크섬 표기는 화면에서만(`toChecksumAddress`) |
| **요청 필드 여분 없음** (`forbidNonWhitelisted`) | 9개 POST 전수 확인. 특히 `SignupSubmitStep.tsx:120-121` 이 `passwordConfirmation` 을, `adminBettingEventsApi.ts:46-49` 가 `teamA/teamB` 를 **의도적으로 제거**하고 이유를 주석으로 남김 |
| 쿼리 파라미터 이름 | `page`·`size`(`pageSize` 아님) 전 경로 일치. `status`·`direction`·`asset`·`q`·`staleMinutes` 전부 BE DTO 와 이름·값 일치 |
| 페이지 크기 상한 | FE 최대 100 (`historySource.ts:35`, `publicBettingEventsAdapter.ts:74`) ≤ BE `MAX_SIZE = 100`(6개 DTO 전부) |
| 상태 코드 | 201: charges·bets·withdrawals / 202: claims·admin 3종 / 200: `auth/log-in`·`log-out`·`wallet-nonce`·intents 2종 — FE 주석 기술과 전부 일치 |
| 인증 | `Authorization: Bearer` 헤더만(`client.ts:88-92`), 토큰 없으면 헤더 생략 → 비로그인 공개 조회(`@Public()` on `betting-events.controller.ts:23`) 통과. `getSession` 이 401 을 `null` 로 정상 처리(`authApi.ts:150`) |
| 관리자 403 | BE `AdminGuard`(`admin-betting-events.controller.ts:40`) ↔ FE `AdminRouteGuard` 가 로그인 검사 후 역할 검사 순서 |
| `/me/mileage-grants` (`VITE_MILEAGE_ADAPTER`) | 요청 `page`·`size` ↔ BE 동일. 응답 5칸(`id, amount, betId, eventTitle, createdAt`) + 페이지 4칸 **완전 일치** (`mileageApi.ts:23-73` ↔ `my-mileage-grants.response.dto.ts:13-77`). FE 주석대로 관대한 칸 없이 전부 필수로 검증 — **가장 깨끗한 계약** |
| `/me/withdrawals`·`/me/withdrawals/:id` | 응답 7칸 일치, `createdAt`/`failReason` 부재 처리까지 정확(`withdrawalApi.ts:135-136`) |
| `/me/claims`·`/me/claims/:eventId` | 18칸 중 FE 가 읽는 18칸 전부 존재. 단건은 BE 가 non-CONFIRMED 를 404 로 막아(`claims.service.ts:375`) FE 의 `claimStatus` 필수 검증(`claimsApi.ts:147`)이 성립 |
| 어댑터 스위치 env | 7종 전부 `.env.example` 에 존재하고, 오타 시 로드 시점 throw(기본값 없음). `VITE_MILEAGE_ADAPTER` 도 등록됨(`.env.example:16`) |
| **FE 규칙: 컴포넌트 직접 `fetch` 없음** | `grep` 결과 `fetch(` 는 `client.ts:105` 한 곳뿐 |
| **FE 규칙: `client.ts` 도메인 무지** | 경로 상수 없음. 다만 → C절 참고 |

---

## C. 다른 영역에 넘길 의심점

1. **`client.ts` 에 도메인 지식이 스며들었다 (FE 규칙 경계)** — 파일 첫 줄이 *"도메인을 모르는 HTTP 레이어. betting-event 같은 문자열이 여기 등장하면 잘못된 것"* 인데, `ERROR_MESSAGES`(`:30-51`)에 `BET_*`·`CLAIM_*`·`WITHDRAW_*` 도메인 문구 12개가 있다. 경로가 아니라 문구라 위반은 아니지만, 도메인 문구는 각 feature 로 내리는 편이 자기 규칙과 맞는다. FE 담당 판단.
2. **`historySource.ts` 를 지울 시점 판단** — BE `-205` 가 이미 완결된 원장 목록을 내주므로 이 파일의 존재 이유가 사라졌다. 삭제는 FEBE-02(BURNED 파서) 선행이 필수. FE 티켓.
3. **`fe/docs/api/admin-prediction-events.md`** 는 이번 감사 범위 밖(-326 전 시점 문서)이나, 파일명이 옛 도메인명(`prediction-events`)이라 갱신 여부 확인 필요.
4. **BE `modules/raffle-events` 전체에 FE 소비자가 없다** — 컨트롤러 4개(`raffle-events`, `admin-raffle-events`, `raffle-entries`, `my-raffle-entries`)에 대응하는 FE feature 가 존재하지 않는다. 응모 기능 자체가 FE 미착수인지 확인 필요(기능 로드맵 영역).
5. **배포 도메인 CORS** — `infra/` 에서 프로덕션 `CORS_ORIGIN` 을 확인하지 못했다. 인프라 감사 영역.

---

## D. 부록 1 — FE 호출 지점 전수표

| # | FE 위치 | 메서드 | 경로 | 요청 필드 | 기대 응답 | BE 컨트롤러 | 일치 | 목업전용 |
|---|---|---|---|---|---|---|---|---|
| 1 | `authApi.ts:112` | GET | `/api/v1/auth/availability` | `field`,`value` | `{available}` | `auth.controller.ts:52` | ✅ | — |
| 2 | `authApi.ts:117` | POST | `/api/v1/auth/wallet-nonce` | `walletAddress`(소문자) | `{nonce,message,expiresAt}` | `:82` (200) | ✅ | — |
| 3 | `authApi.ts:125` | POST | `/api/v1/auth/sign-up` | 9칸 | `AuthUserDto` | `:109` (201) | ✅ | — |
| 4 | `authApi.ts:133` | POST | `/api/v1/auth/log-in` | `loginId`,`password` | `{user,accessToken}` | `:142` (200) | ✅ | — |
| 5 | `authApi.ts:138` | POST | `/api/v1/auth/log-out` | — | `null` | `:173` (200) | ✅ | — |
| 6 | `authApi.ts:147` | GET | `/api/v1/auth/session` | — | `AuthUserDto` | `:203` | ✅ | — |
| 7 | `authApi.ts:156` | GET | `/api/v1/me` | — | `MyProfileResponseDto` 9칸 | `users.controller.ts:32` | ⚠️ **FEBE-01** | — |
| 8 | `publicBettingEventsApi.ts:144` | GET | `/api/v1/betting-events?page&size` | `page=1`,`size=20` | `BettingEventsPageDto` | `betting-events.controller.ts:33` | ⚠️ FEBE-03/04/09 | — |
| 9 | `publicBettingEventsApi.ts:164` | GET | `/api/v1/betting-events/:id` | — | `BettingEventDetailDto` | `:68` | ⚠️ FEBE-04/09 | — |
| 10 | `adminBettingEventsApi.ts:83` | POST | `/api/v1/admin/betting-events` | 7칸(`+09:00`) | `{chainId,txHash,nonce}` | `admin-...controller.ts:53` (202) | ✅ / ⚠️FEBE-07 | — |
| 11 | `adminBettingEventsApi.ts:225` | GET | `/api/v1/admin/betting-events?page&size&status` | `page,size,status?` | `AdminBettingEventsPageDto` | `:104` | ⚠️ **FEBE-06** | — |
| 12 | `adminBettingEventsApi.ts:273` | GET | `/api/v1/admin/betting-events/pending?staleMinutes` | `staleMinutes=1` | `{items[]}` | `:138` | ⚠️ FEBE-14 | — |
| 13 | `adminBettingEventsApi.ts:107` | POST | `/api/v1/admin/betting-events/:id/settlement` | `winningOptionIndex` | `ChainTxReceiptDto` | `:165` (202) | ✅ / ⚠️FEBE-06,07 | — |
| 14 | `adminBettingEventsApi.ts:134` | POST | `/api/v1/admin/betting-events/:id/cancellation` | — | `ChainTxReceiptDto` | `:217` (202) | ✅ / ⚠️FEBE-06,07 | — |
| 15 | `betsApi.ts:167` | POST | `/api/v1/bets/intents` | `eventId,optionIndex,amount` | 서명문서 | `bets.controller.ts:103` (200) | ✅ | — |
| 16 | `betsApi.ts:178` | POST | `/api/v1/bets` | 6칸 | `CreateBetResponseDto` | `:154` (201) | ✅ | — |
| — | **소비자 없음** | GET | `/api/v1/bets/quotes` | — | `PayoutQuoteDto` | `:52` | ❌ **FEBE-08** | — |
| 17 | `betsApi.ts:408` | GET | `/api/v1/me/claims?page&size&status` | `page,size,status?` | `MyClaimsPageDto` | `my-claims.controller.ts:36` | ⚠️ FEBE-05/10 | **아니오**(주석만 옛말, FEBE-15) |
| 18 | `claimsApi.ts:179` | POST | `/api/v1/claims/intents` | `eventId` | 서명문서 | `claims.controller.ts:40` (200) | ✅ | — |
| 19 | `claimsApi.ts:190` | POST | `/api/v1/claims` | 4칸 | `ClaimTxReceiptDto` | `:94` (202) | ✅ | — |
| 20 | `claimsApi.ts:201` | GET | `/api/v1/me/claims/:eventId` | — | `MyClaimItemDto` | `my-claims.controller.ts:73` | ✅ | — |
| 21 | `chargeApi.ts:64` | POST | `/api/v1/point-transactions/charges` | `paymentId,amount,paymentResult` | `CreateChargeResponseDto` | `point-transactions.controller.ts:41` (201) | ✅ | — |
| 22 | `chargeApi.ts:77` | GET | `/api/v1/point-transactions/charges/:id` | — | `ChargeDetailResponseDto` | `:94` | ✅ | — |
| 23 | `chargeApi.ts:149` | GET | `/api/v1/me/point-transactions?page&size&direction&asset&status&q` | 실제로는 `page,size,direction=CHARGE` | `MyPointTransactionsPageDto` | `my-point-transactions.controller.ts:44` | ⚠️ **FEBE-02** | 아니오 |
| 24 | `withdrawalApi.ts:151` | POST | `/api/v1/point-transactions/withdrawals/intents` | `amount` | 서명문서 | `withdrawals.controller.ts:40` (200) | ✅ | — |
| 25 | `withdrawalApi.ts:162` | POST | `/api/v1/point-transactions/withdrawals` | 4칸 | `CreateWithdrawalResponseDto` | `:83` (201) | ✅ | — |
| 26 | `withdrawalApi.ts:175` | GET | `/api/v1/me/withdrawals/:id` | — | `MyWithdrawalItemDto` | `my-withdrawals.controller.ts:74` | ✅ | — |
| 27 | `withdrawalApi.ts:212` | GET | `/api/v1/me/withdrawals?page&size` | `page,size` | `MyWithdrawalsPageDto` | `:43` | ✅ | — |
| 28 | `mileageApi.ts:87` | GET | `/api/v1/me/mileage-grants?page&size` | `page,size` | `MyMileageGrantsPageDto` | `users.controller.ts:61` | ✅ | — |
| — | **소비자 없음** | ALL | `/api/v1/raffle-events`, `/admin/raffle-events`, `/raffle-entries`, `/me/raffle-entries` | — | — | 4개 컨트롤러 | ❌ C-4 | — |

**목업 전용으로만 도는 기능: 없다.** 7개 어댑터 모두 `http` 구현이 실제 BE 경로를 부르며, `mock`/`http` 는 `.env` 스위치다.

---

## E. 부록 2 — 에러 코드 분기 대조표

| 코드 | FE 분기 위치 | FE 문구 | BE 던지는 위치 | 상태 |
|---|---|---|---|---|
| `INVALID_REQUEST` | `client.ts:11` | 입력값을 확인해 주세요. | `all-exceptions.filter.ts:28`(400 폴백) | ✅ |
| `VALIDATION_FAILED` | `client.ts:12` | 입력값을 확인해 주세요. | `bootstrap.ts:41`(전역 파이프) + 5개 서비스 | ✅ |
| `UNAUTHORIZED` | `client.ts:13`, `authApi.ts:150`(401→null) | 로그인이 필요합니다. | `auth.service.ts:345,356`, `users.service.ts:53` | ✅ |
| `TOKEN_EXPIRED` | `client.ts:15` | 로그인이 만료되었습니다… | **`auth.service.ts:365-367`** (`:295`, `:329` 호출) | ✅ **살아 있는 분기** (전달받은 정보 정정) |
| `FORBIDDEN` | `client.ts:16` | 권한이 없습니다. | `AdminGuard` → 403 폴백(`filter:30`) | ✅ |
| `NOT_FOUND` | `client.ts:17`, `PlaceBetPage.tsx:62`(TERMINAL), `detailError.ts:57` | 요청한 정보를 찾을 수 없습니다. | 5개 서비스 | ✅ |
| `CONFLICT` / `UNPROCESSABLE_ENTITY` / `TOO_MANY_REQUESTS` / `INTERNAL_ERROR` | `client.ts:20-24` | — | 필터 폴백 | ✅ |
| `NETWORK_ERROR` / `UNEXPECTED_RESPONSE` | `client.ts:114,133`, `errorView.ts:19` | 서버에 연결할 수 없습니다. | **클라이언트 생성** | ✅ 의도적 |
| `USER_LOGIN_ID_DUPLICATED` | `SignupSubmitStep.tsx:31` | 이미 사용 중인 아이디입니다… (단계 복귀) | `auth.service.ts:51` | ✅ |
| `USER_NICKNAME_DUPLICATED` | `SignupSubmitStep.tsx:35` | 이미 사용 중인 닉네임입니다… | `auth.service.ts:55` | ✅ |
| `WALLET_ALREADY_BOUND` | `SignupSubmitStep.tsx:39` | 이미 다른 계정에 연결된 지갑… | `auth.service.ts:59` | ✅ |
| `NONCE_EXPIRED` | `SignupSubmitStep.tsx:44` | 서명이 만료되었습니다… | `auth.service.ts:66` | ✅ |
| `SIGNATURE_INVALID` | `SignupSubmitStep.tsx:48` (가입만) | 지갑 서명을 확인할 수 없습니다… | `auth.service.ts:70`, **`bets.service.ts:391`**, **`claims.service.ts:203`**, **`withdrawals.service.ts:243`** | ⚠️ **베팅·수령·인출 경로에는 FE 전용 분기도 `client.ts` 문구도 없다** → BE 가 보낸 문구로 떨어진다(열화는 아니나 화면 맥락에 안 맞는 문구가 나갈 수 있음). FE 는 서명 전 `recoverTypedDataSigner`(`typedDataSigning.ts:76`)로 선차단 |
| `BET_EVENT_CLOSED` | `client.ts:34`, `PlaceBetPage.tsx:62`(TERMINAL) | 베팅이 마감된 경기입니다. | `bets.service.ts:753` (409) | ✅ |
| `BET_ALREADY_PLACED` | `client.ts:35`, `PlaceBetPage.tsx:62` | 이미 참여한 경기입니다… | `bets.service.ts:879` (409) | ✅ |
| `BET_NONCE_DUPLICATED` | `client.ts:36` | 서명이 이미 사용되었습니다… | `bets.service.ts:652` (409) | ✅ |
| `BET_AMOUNT_OUT_OF_RANGE` | `client.ts:37` | 베팅 금액이 허용 범위를 벗어났습니다. | `bets.service.ts:717` (422) | ✅ |
| `BET_INSUFFICIENT_BALANCE` | `client.ts:38` | 포인트가 부족합니다. | `bets.service.ts:468` (422) | ✅ |
| `CLAIM_NOT_SETTLED` | `client.ts:53`, `ClaimPage.tsx:49`(TERMINAL) | 아직 결과가 확정되지 않았습니다. | `claims.service.ts:441` (409) | ✅ |
| `CLAIM_NOTHING_TO_CLAIM` | `client.ts:54`, TERMINAL | 이 경기에서 받을 금액이 없습니다. | `claims.service.ts:449` (422) | ✅ |
| `CLAIM_ALREADY_CLAIMED` | `client.ts:55`, TERMINAL | 이미 수령한 건입니다. | `claims.service.ts:433` (409) | ✅ |
| `CLAIM_CHAIN_REJECTED` | `client.ts:56` (재시도 허용) | 체인이 수령 요청을 되돌렸습니다… | `claims.service.ts:587` (409) | ✅ |
| `WITHDRAW_INSUFFICIENT_BALANCE` | `client.ts:41`, `WithdrawConfirmPage.tsx:32`(TERMINAL) | 인출 가능한 포인트가 부족합니다. | `withdrawals.service.ts:507` (422) | ✅ (단 FEBE-01 로 **도달 빈도가 부당하게 높다**) |
| `WITHDRAW_AMOUNT_INVALID` | `client.ts:42`, TERMINAL | 인출 금액이 허용 범위를 벗어났습니다. | `withdrawals.service.ts:658` (422) | ✅ |
| `WITHDRAW_CHAIN_REJECTED` | `client.ts:43` | 체인이 인출 요청을 거절했습니다. 포인트는 차감되지 않았습니다. | `withdrawals.service.ts:581` (409) | ✅ |
| `CHAIN_SEND_FAILED` | `ChargeConfirmPage.tsx:40`, `ClaimPage.tsx:85`, `WithdrawConfirmPage.tsx:76` — **문구가 아니라 "결과 불명" 전용 분기** | (전용 UI) | `point-transactions.service.ts:429`, `claims.service.ts:595`, `withdrawals.service.ts:564`, `betting-events.service.ts:1015` — 전부 502 | ✅ 의도적으로 `ERROR_MESSAGES` 제외(`client.ts:39`) |
| `CHARGE_PAYMENT_DUPLICATED` | **코드 분기 없음** — `ChargeConfirmPage.tsx:39` 가 **status 409** 로만 판별 | (DUPLICATE UI) | `point-transactions.service.ts:379` (409) | ⚠️ 우연히 동작. 같은 화면에 409 를 내는 다른 코드가 생기면 오분류 |
| `CHARGE_CHAIN_REJECTED` | **분기 없음** → `RETRYABLE` 로 떨어짐 | BE 문구 사용 | `point-transactions.service.ts:458` (422) | ⚠️ 재시도 버튼이 뜨는데 같은 요청은 계속 거절된다(경미한 열화) |
| `EVENT_METADATA_DUPLICATED` | **없음** | 폴백 | `betting-events.service.ts:903` (409) | ⚠️ BE 문구 의존 |
| `EVENT_CHAIN_REJECTED` | **없음** | 폴백 | `betting-events.service.ts:1007` (생성 422 / 확정·취소 409) | ⚠️ |
| `EVENT_ALREADY_FINALIZED` | 목업만(`mockBettingEventsAdapter.ts:313`) | — | `betting-events.service.ts:583` (409) | ⚠️ **http 경로에 분기 없음** |
| `EVENT_NOT_CLOSED` | **없음** | 폴백 | `betting-events.service.ts:481` (409) | ⚠️ |
| `EVENT_INVALID_OPTION` | **없음** | 폴백 | `betting-events.service.ts:493` (422) | ⚠️ |
| `EVENT_NOT_ON_CHAIN` | **없음** | 폴백 | `betting-events.service.ts:591`, `claims.service.ts:409` (409) | ⚠️ |

> **표에서 읽히는 패턴**: 사용자 화면(베팅·수령·인출·충전)은 코드 분기가 촘촘하고, **관리자 화면(`EVENT_*` 6종)은 하나도 없다.** 여섯 코드가 전부 관리자에게 다른 행동을 요구하는데(목록 새로고침 / 선택지 재선택 / 마감 대기 / 시드 데이터 문제) BE 가 실은 문구 한 줄로만 구분된다. FEBE-06·07 과 같은 티켓에서 처리하는 것이 자연스럽다.

---

## 실행하지 못한 검증

- **읽기 전용 감사**라 `pnpm typecheck`·`pnpm lint`·서버 기동·실제 HTTP 왕복을 하지 않았다. 모든 판정은 소스 정독 기반이다.
- `fe/.env`(git-ignored) 의 실제 어댑터 설정을 확인하지 못했다 — `.env.example` 기준으로는 7종 전부 `mock` 이다. **어느 화면이 지금 실제로 BE 를 부르는지는 각자의 `.env` 에 달려 있다.**
- 배포 환경 `CORS_ORIGIN`·`VITE_API_BASE_URL` 값은 `infra/` 범위라 확인하지 않았다.
- Prisma 스키마의 `softBalance`/`hardBalance` 컬럼 존재는 `ledger.ts` 의 raw SQL 로만 확인했고 `schema.prisma` 를 직접 열지 않았다.
