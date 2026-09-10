# [S15P21A503-352] API 규약 준수 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `API-01~21` |
| **감사 대상** | `docs/api_convention.md 대조` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

백엔드 전 컨트롤러·DTO 를 `docs/api_convention.md` 정본과 전수 대조했다. 컨트롤러 16개 / 엔드포인트 37개 / DTO 64개 / `AppException` 던지는 자리 71곳을 모두 읽었다.

---

# A. 발견 사항

### [API-01] `pointBalance` 하나로는 인출 가능액을 표현할 수 없다 — §6-4 가 ADR-0009 에 의해 무효화됐는데 규약도 API 도 따라가지 않았다
**심각도** 🟠 / **위치** `be/src/modules/users/users.service.ts:70` · `be/src/balance/ledger.ts:626-646` · `be/src/modules/users/dto/my-profile.response.dto.ts:53-59` · `docs/api_convention.md:263-267`

**문제(§6-4 위반 예정 · 규약 갱신 필요)** — §6-4 는 이렇게 못 박고 있다.

```
### 6-4. 잔액은 하나다
`pointBalance` 하나만 내려준다. **베팅 접수 즉시 차감(선반영)하므로 인출 가능액이
`pointBalance` 와 같다.**
```

ADR-0009(`docs/adr/0009-soft-hard-balance.md:19-24`)가 이 전제를 폐기했다 — `pointBalance` 컬럼을 제거하고 네 칸에서 **두 개의 서로 다른 값**을 파생한다.

```
가용 베팅액 = (soft − softReserved) + (hard − hardReserved)
가용 인출액 = hard − hardReserved
```

코드는 ADR 대로 두 함수를 갖췄다.

```ts
// be/src/balance/ledger.ts:630
export function availableForBet(balance: BalanceColumns): bigint { ... }
// be/src/balance/ledger.ts:644
export function availableForWithdraw(balance: BalanceColumns): bigint {
  return balance.hardBalance - balance.hardReserved;
}
```

그런데 **API 는 앞의 것 하나만 내려준다.**

```ts
// be/src/modules/users/users.service.ts:70
pointBalance: availableForBet(user).toString(),
```

`availableForWithdraw` 를 부르는 곳은 `withdrawals.service.ts:683`(판정) 한 곳뿐이고 **응답에 실리는 자리가 없다.**

**근거·현재 상태** — `grantSoft`(`ledger.ts:142`)를 호출하는 코드가 아직 없다(`point-transactions.service.ts:188` 이 *"선지급(-356)이 여기에 `grantSoft` 를 붙인다"* 로 예고만 해 둠). 그래서 지금은 `soft === 0` 이라 두 값이 같고, **§6-4 는 오늘 기준으로는 아직 사실이다.** 하지만 ADR-0009 는 이미 승인·구현됐고, `-356` 이 머지되는 순간 문서와 코드가 동시에 갈라진다.

**판정(요청받은 몫)** — **규약 갱신이 필요하다. 지금 해야 한다.**
1. §6-4 를 ADR-0009 언어로 다시 쓴다 — "잔액은 하나다"가 아니라 "**표시 잔액은 하나이고 인출 판정액은 별개다**".
2. `GET /me` 에 가용 인출액 필드를 **미리 추가할지 결정**해야 한다. 없으면 `-356` 이후 화면은 `pointBalance` 만 보고 인출 버튼을 열었다가 422 `WITHDRAW_INSUFFICIENT_BALANCE` 를 받는다 — 사용자에게는 *"1000P 있는데 인출이 안 된다"* 로 보인다. `create-bet.response.dto.ts:18-20` 이 이미 이 위험을 주석으로 예고해 두었다.

**영향 범위(FE)** — `fe/src/features/auth/api/authApi.ts:60,71` (`pointBalance` 파서) · `fe/src/features/auth/model/types.ts:27` · `fe/src/features/auth/components/MyProfilePage.tsx:196` · `fe/src/features/point-withdrawal/api/withdrawalApi.ts`
**확인 수준** — 코드 전수 확인(grep + 호출자 추적). `-356` 이후 동작은 미구현이라 추론.

---

### [API-02] `GET /point-transactions/charges/{id}` 는 "내 것" 인데 `/me` 하위가 아니다
**심각도** 🟠 / **위치** `be/src/modules/point-transactions/point-transactions.controller.ts:94`

**문제(§1 위반)** — §1 은 *"**"내 것" 조회는 `/me` 하위로 통일.** `/users/{id}/bets` 처럼 만들면 남의 자원 접근 검증이 매번 필요해진다"* 로 정했다. 이 엔드포인트는 정확히 그 검증을 매번 하고 있다.

```ts
// point-transactions.controller.ts:94-124
@Get('charges/:id')
getCharge(@CurrentUser() user: AuthenticatedUser, @Param() params: ChargeIdParamDto) {
  return this.pointTransactionsService.getCharge(user, BigInt(params.id));
}
```
서비스는 소유권 불일치를 404 로 감춘다(`point-transactions.service.ts:299,320`) — §1 이 없애려던 바로 그 코드다.

**근거** — 같은 저장소의 짝인 인출 단건은 `/me` 아래에 있고, 그 컨트롤러가 이 불일치를 스스로 적어 두었다.
```ts
// my-withdrawals.controller.ts:26-27
// > 충전 단건이 `GET /point-transactions/charges/{id}` 인 것과 다른데, 그쪽은 *같은
// > `paymentId` 로 재조회가 막힌다* 는 별개 사정에서 나온 배치다(S15P21A503-277).
```
그 사유는 **경로 위치와 무관하다** — `paymentId` 재사용 제약은 `POST` 쪽 이야기다.

**영향 범위(FE)** — `fe/src/features/point-charge/api/chargeApi.ts` 가 `/api/v1/point-transactions/charges` 를 이미 부른다.
**수정 방향** — ① `GET /me/charges/{id}` 로 옮기고 구경로를 한동안 병행하거나, ② §1 의 `/me` 조항에 "충전 단건은 예외" 를 근거와 함께 명문화한다. 지금은 규약이 근거 없이 깨져 있다.
**확인 수준** — 코드 확인.

---

### [API-03] `GET /admin/betting-events/pending` — 경로에 상태를 넣었다
**심각도** 🟠 / **위치** `be/src/modules/betting-events/admin-betting-events.controller.ts:138`

**문제(§1 위반)** — §1: *"**필터·정렬·페이징은 쿼리스트링에만.** 경로에 상태를 넣지 않는다 (`/betting-events?status=OPEN` ⭕ / `/betting-events/open` ❌)"*. `/admin/betting-events/pending` 은 금지 예시와 같은 모양이고, `pending` 은 복수형 명사도 아니다.

```ts
@Get('pending')
listStalePending(@Query() query: StalePendingEventsQueryDto)
```

**반론과 판정** — 실제로 읽는 테이블은 `betting_events` 가 아니라 `pending_event_metadata`(대기소)라 "상태 필터" 라기보다 다른 컬렉션이다. 그렇다면 이름이 리소스를 드러내야 한다 — `/admin/pending-betting-events` 처럼. 현재 이름은 **URL 만 봐서는 상태 필터로 읽힌다.**
**수정 방향** — 리소스명을 복수형 명사로 바꾸거나(`/admin/pending-event-metadata`), §1 에 "대기소는 별도 컬렉션" 예외를 근거와 함께 적는다.
**영향 범위(FE)** — 현재 FE 소비처 없음(파싱 대상 경로 목록에 없다). **지금이 고치기 가장 싼 시점이다.**
**확인 수준** — 코드 확인 + FE 경로 전수 grep.

---

### [API-04] 응모 추첨·결과 경로가 §1 설계표와 다르다
**심각도** 🟠 / **위치** `be/src/modules/raffle-events/raffle-events.controller.ts:101` · `be/src/modules/raffle-events/admin-raffle-events.controller.ts:32,80`

**문제(§1 표 불일치)** — §1 표는 이렇게 적었다.

| 유저 플로우 | 규약(§1) | 구현 |
|---|---|---|
| 2.4 추첨 | `POST /raffle-events/{id}/draw` | `POST /admin/raffle-events/{id}/draw` |
| 2.5 결과 | `GET /raffle-events/{id}/draw-result` | `GET /raffle-events/{id}/result` |

추첨 쪽(`/admin` 접두)은 §1 의 *"관리자 API 는 `/admin` 세그먼트로 분리"* 조항과 오히려 맞으므로 **표가 낡은 것**이다. 결과 쪽(`draw-result` → `result`)은 **근거 없는 이름 변경**이다.

```ts
// raffle-events.controller.ts:101
@Get(':id/result')
```

**영향 범위(FE)** — 응모 기능의 FE 는 아직 없다(`fe/src/features/` 에 raffle 디렉터리 없음). 소비처가 생기기 전이라 **한쪽으로 맞추는 비용이 지금 0 이다.**
**수정 방향** — `result` 로 갈 것이면 §1 표를 `draw-result → result` 로 정정하고, `POST /raffle-events/{id}/draw` 행도 `/admin/…` 로 고친다. 표에 아예 없는 `POST /admin/raffle-events` 도 함께 채운다.
**확인 수준** — 코드 확인 + FE 부재 확인.

---

### [API-05] 202 를 쓰는 엔드포인트가 4개인데 §2 상태 코드 표에 202 가 없다
**심각도** 🟠 / **위치** `docs/api_convention.md:104-114` · 코드 4곳

다른 에이전트가 확정한 사실 ①의 **정확한 범위**를 확정한다. 202 를 쓰는 곳은 넷이다.

| 엔드포인트 | 근거 |
|---|---|
| `POST /admin/betting-events` | `admin-betting-events.controller.ts:58` `@HttpCode(HttpStatus.ACCEPTED)` |
| `POST /admin/betting-events/:id/settlement` | 같은 파일 `:166` |
| `POST /admin/betting-events/:id/cancellation` | 같은 파일 `:218` |
| **`POST /claims`** | `claims.controller.ts:97` |

**문제(§2 위반)** — §2 표에 202 행이 없어 규약만 읽는 사람은 200/201 중 하나를 기대한다.

**부수 발견 🔵** — `be/src/modules/README.md:33` 의 제목이 *"**왜 생성·확정·취소만 202 인가**"* 인데, 같은 파일 `:41` 이 `POST /api/v1/claims` 도 **202** 라고 적고 있다. **"만" 이 틀렸다** — 네 번째가 이미 있다.

**수정 방향** — §2 표에 `202 | 접수 (체인 전송 후 기다리지 않는 요청) — 응답 시점에 가리킬 리소스가 없다` 한 행을 추가하고, `modules/README.md:33` 제목에서 "만" 을 뺀다.
**영향 범위(FE)** — `fe/src/app/api/client.ts` 는 `success` 로만 분기하므로 실제 파손은 없다.
**확인 수준** — 코드 전수 확인.

---

### [API-06] 금액 필드가 전부 단위 없는 `amount` 다 — §5 "단위를 필드명에" 의 체계적 위반
**심각도** 🟠 / **위치** DTO 12개 이상

**문제(§5 위반)** — §5 는 이름까지 지정했다.
> **단위를 필드명에 드러낸다**: `betAmount` 처럼 모호하게 두지 말고 `betAmountPoint`, `mileageAmount` 처럼 재화 종류를 명시한다. **포인트와 마일리지가 섞이는 것이 이 서비스에서 가장 헷갈리는 지점이다.**

실제로는 포인트도 마일리지도 전부 `amount` 다.

| 파일:줄 | 필드 | 재화 |
|---|---|---|
| `bets/dto/create-bet.request.dto.ts:49` · `create-bet.response.dto.ts:59` | `amount` | 포인트 |
| `bets/dto/payout-quote.query.dto.ts:53` · `payout-quote.response.dto.ts:41` | `amount` | 포인트 |
| `point-transactions/dto/create-charge.request.dto.ts:48` · `create-charge.response.dto.ts:45` · `charge-detail.response.dto.ts:42` | `amount` | 포인트 |
| `point-transactions/dto/create-withdrawal.request.dto.ts:26` · `create-withdrawal.response.dto.ts:39` · `my-withdrawals.response.dto.ts:41` · `my-point-transactions.response.dto.ts:57` | `amount` | 포인트 |
| `claims/dto/my-claims.response.dto.ts:58` | `amount` | 포인트 |
| **`users/dto/my-mileage-grants.response.dto.ts:33`** | **`amount`** | **마일리지** |

**마지막 줄이 규약이 경고한 그 사고다** — 같은 이름 `amount` 가 한쪽에서는 포인트, 한쪽에서는 마일리지다. 두 목록을 한 화면에 합칠 때 타입이 구분해 주지 않는다.

같은 절의 다른 필드도 단위가 없다: `minBet`/`maxBet`(`create-betting-event.request.dto.ts:93,104`), `entryPrice`(마일리지, `create-raffle-event.request.dto.ts:108`), `payoutAmount`(`my-claims.response.dto.ts:83`), `expectedPayout`(`payout-quote.response.dto.ts:63`).

**수정 방향** — FE 가 이미 전부 소비 중이므로 일괄 개명은 비용이 크다. **둘 중 하나를 고른다**: ① 마일리지 쪽만 `mileageAmount` 로 좁혀 가장 위험한 충돌을 없앤다(`MyMileageGrantItemDto.amount`), ② §5 에 *"단일 재화 문맥의 리소스에서는 `amount` 를 허용한다"* 는 완화 조항을 근거와 함께 넣는다. **지금은 규약이 지켜지지 않는 채로 방치돼 있다.**
**영향 범위(FE)** — `fe/src/features/mileage/api/mileageApi.ts` · `fe/src/features/point-charge/` · `fe/src/features/bets/api/betsApi.ts`
**확인 수준** — DTO 전수 확인.

---

### [API-07] 같은 개념에 이름이 둘 — `spentMileage` vs `mileageSpent`
**심각도** 🟠 / **위치** `be/src/modules/raffle-events/dto/create-raffle-entry.response.dto.ts:29` vs `be/src/modules/raffle-events/dto/my-entries.response.dto.ts:45`

```ts
// create-raffle-entry.response.dto.ts:26-29  (POST /raffle-events/{id}/entries)
@ApiProperty({ description: '이번 투입으로 차감된 마일리지. 정수 **문자열**', example: '300' })
spentMileage!: string;

// my-entries.response.dto.ts:39-45  (GET /me/entries)
@ApiProperty({ description: '이 응모로 나간 마일리지. 정수 문자열이다.…' })
mileageSpent!: string;
```

**문제(§5 위반)** — 같은 값(응모 한 줄의 차감 마일리지)을 **같은 모듈 안에서** 두 이름으로 내려준다. 화면이 투입 직후 응답으로 낙관적 갱신을 하고 목록을 다시 읽으면 파서 두 벌이 필요하다.

**부수** — 잔액도 같은 문제다. `myMileageBalance`(`create-raffle-entry.response.dto.ts:37`, `raffle-events-page.response.dto.ts:41`) vs `mileageBalance`(`my-profile.response.dto.ts:66`).

**수정 방향** — `mileageSpent` 로 통일한다(§5 의 `mileageAmount` 예시와 어순이 같다). FE 소비처가 아직 없어 지금이 비용 0 이다.
**확인 수준** — DTO 전수 확인.

---

### [API-08] 응모 도메인이 전용 에러 코드를 하나도 만들지 않았다 — 화면이 사유를 구분할 수 없다
**심각도** 🟠 / **위치** `be/src/modules/raffle-events/raffle-entries.service.ts:286,294,302,225,334` · `raffle-draw.service.ts:191,267,275` · `raffle-events.service.ts:218` · `raffle-entries.service.ts:202`

**문제(§4 위반)** — §4 는 이렇게 시작한다.
> **HTTP 상태에서 역산하지 않고, 예외를 던지는 쪽이 직접 명시한다.** 400 이 전부 `INVALID_REQUEST` 가 되면 프론트가 사유를 구분할 수 없다.

베팅·수령·인출은 도메인 코드를 만들었는데(`BET_EVENT_CLOSED`, `CLAIM_NOT_SETTLED`, `WITHDRAW_AMOUNT_INVALID` …) **응모는 전부 공통 `CONFLICT` 다.** 서로 다른 **여섯 가지** 사유가 같은 코드로 나간다.

```ts
// raffle-entries.service.ts:286-289
throw new AppException(ERROR_CODES.CONFLICT, HttpStatus.CONFLICT, '이미 추첨이 끝난 이벤트입니다.');
// :294-297
throw new AppException(ERROR_CODES.CONFLICT, HttpStatus.CONFLICT, '아직 응모가 시작되지 않았습니다.');
// :302-305
throw new AppException(ERROR_CODES.CONFLICT, HttpStatus.CONFLICT, '응모가 마감된 이벤트입니다.');
// :334-337  (멱등키가 다른 내용에 이미 쓰임)
throw new AppException(ERROR_CODES.CONFLICT, HttpStatus.CONFLICT, '이미 사용된 요청 식별자입니다.');
// :225-228  (동시 재시도)
throw new AppException(ERROR_CODES.CONFLICT, HttpStatus.CONFLICT, '이미 처리 중인 요청입니다.');
// raffle-events.service.ts:218-221  (추첨 전 결과 조회)
throw new AppException(ERROR_CODES.CONFLICT, HttpStatus.CONFLICT, '아직 추첨이 진행되지 않은 이벤트입니다.');
```
잔액 부족도 마찬가지다 — `raffle-entries.service.ts:202` 가 공통 `UNPROCESSABLE_ENTITY` 를 쓴다. 베팅은 `BET_INSUFFICIENT_BALANCE`, 인출은 `WITHDRAW_INSUFFICIENT_BALANCE` 로 나눠 두었고, `codes.ts` 는 그 이유를 *"화면 문구가 다르다"* 로 적었다.

**§3 과 겹치는 실질 피해** — §3 은 *"**프론트가 `message` 문자열로 분기하는 것 금지**"* 다. 코드가 전부 `CONFLICT` 이므로 화면이 "시작 전" 과 "마감 후" 를 구분하려면 **금지된 방법밖에 없다.** "재시도하면 됨"(동시 요청)과 "영원히 안 됨"(마감)이 같은 값이라 재시도 버튼을 띄울 근거도 없다.

**수정 방향** — 응모 도메인 코드를 §4 절차(*"그 도메인의 첫 티켓이 프론트와 맞춰서 정한다"*)대로 신설한다. 최소 `RAFFLE_NOT_OPEN` · `RAFFLE_CLOSED` · `RAFFLE_ALREADY_DRAWN` · `RAFFLE_NOT_DRAWN` · `RAFFLE_REQUEST_ID_CONFLICT` · `MILEAGE_INSUFFICIENT_BALANCE`.
**영향 범위(FE)** — 소비처 아직 없음. `fe/src/app/api/client.ts` 의 `ERROR_MESSAGES` 에 짝을 넣어야 한다(§9-2).
**확인 수준** — `AppException` 전수 grep.

---

### [API-09] `docs/api_convention.md` §9-3 이 사실과 다르다 — `TOKEN_EXPIRED` 는 실제로 던진다
**심각도** 🟠 / **위치** `docs/api_convention.md:393-400` vs `be/src/modules/auth/auth.service.ts:295,329,365-371`

**다른 에이전트가 확정한 사실 ②를 정정한다.** `TOKEN_EXPIRED` 를 던지는 곳이 **있다.**

```ts
// auth.service.ts:365-371
private sessionExpired(): AppException {
  return new AppException(
    ERROR_CODES.TOKEN_EXPIRED,
    HttpStatus.UNAUTHORIZED,
    '로그인이 만료되었습니다. 다시 로그인해 주세요.',
  );
}
```
호출자 두 곳:
```ts
// auth.service.ts:295 — JWT 만료
if (cause instanceof Error && cause.name === 'TokenExpiredError') throw this.sessionExpired();
// auth.service.ts:329 — 로그아웃으로 무효화된 토큰
if (user.tokenVersion !== claims.tokenVersion) throw this.sessionExpired();
```
두 경로 다 전역 `JwtAuthGuard`(`guards/jwt-auth.guard.ts:79`)가 `authService.authenticate()` 로 태우므로 **모든 인증 라우트에서 나간다.**

**문제** — §9-3 은 *"**백엔드는 이 코드를 보내지 않는다.** 지금은 프론트에 죽은 분기다"* 라고 단언한다. **틀렸다.** FE 분기(`fe/src/app/api/client.ts:15,125`)는 살아 있고 정상 동작 중이다. 컨트롤러 Swagger 문구도 이미 사실대로 적고 있다(`auth.controller.ts:186,216`, `users.controller.ts:46`).

**수정 방향** — §9-3 절 전체를 "구현됐다"로 정정하거나 삭제한다. 낡은 문서 때문에 다음 사람이 살아 있는 코드를 죽은 것으로 오해해 지울 수 있다.
**확인 수준** — 호출 경로 추적 확인.

---

### [API-10] `TOO_MANY_REQUESTS` 는 도달 불가능한데 전 엔드포인트 Swagger `enum` 에 뜬다
**심각도** 🟡 / **위치** `be/src/common/errors/codes.ts:24` · `be/src/common/filters/all-exceptions.filter.ts:32`

**문제(§4 위반)** — §4: *"**아무도 던지지 않는 코드를 미리 넣지 않는다.** `ApiErrorBody` 가 `ERROR_CODES` 로 Swagger `enum` 을 만들고 전 엔드포인트가 그것을 공유하므로, 오지 않을 코드에 프론트가 분기를 만들게 된다."*

429 를 만드는 코드가 저장소에 없다 — 레이트 리밋 가드도 `@nestjs/throttler` 의존성도 없다(grep 결과 0건). 폴백 표(`all-exceptions.filter.ts:32`)는 429 HttpException 이 던져질 때만 도는데 그것을 던지는 곳이 없다.

`INVALID_REQUEST`(`filter:26`)는 다르다 — 프레임워크가 만드는 400(잘못된 JSON 본문 등)이 실제로 여기에 걸리므로 도달 가능하다. **`TOO_MANY_REQUESTS` 만 죽은 코드다.**

**수정 방향** — 레이트 리밋 도입 계획이 있으면 `codes.ts` 주석에 그 티켓 번호를 적고, 없으면 §4 규칙대로 뺀다. `fe/src/app/types.ts` 의 `CommonErrorCode` 도 함께(§9-2).
**확인 수준** — grep 전수 확인.

---

### [API-11] `GET /raffle-events/*` 3개에 `@ApiBearerAuth` 가 없다 — Swagger 로 개인 필드를 시험할 수 없다
**심각도** 🟡 / **위치** `be/src/modules/raffle-events/raffle-events.controller.ts:26-29`

```ts
@ApiTags('raffle-events')
@Controller('raffle-events')
@OptionalAuth()          // ← @ApiBearerAuth() 가 없다
export class RaffleEventsController {
```

**문제(ADR-0004 / Swagger 계약)** — 세 엔드포인트 모두 **토큰이 있으면 응답이 달라진다** — `myEntries`·`myMileageBalance`·`myResult` 가 채워진다(`:46`, `:108-110`). Swagger UI 에는 자물쇠가 안 붙어 토큰을 실을 방법이 없고, 문서만 보면 "인증과 무관한 API" 로 읽힌다. 게다가 컨트롤러 스스로 *"토큰을 실어 보냈는데 만료·위조면 **401**"*(`:58`, `:85`, `:119`)을 문서화해 놓고 자물쇠는 없다.

**대조** — 다른 컨트롤러는 전부 붙였다: `bets.controller.ts:39`, `claims.controller.ts:29`, `withdrawals.controller.ts:29`, `my-raffle-entries.controller.ts:28`, 메서드 단위로는 `users.controller.ts:33,62`, `point-transactions.controller.ts:42,95`.

**수정 방향** — 클래스에 `@ApiBearerAuth()` 를 추가한다. `@OptionalAuth()` 와 충돌하지 않는다 — Swagger 는 "보낼 수 있다" 만 표시한다.
**확인 수준** — 컨트롤러 전수 확인.

---

### [API-12] `status!: 'DRAWN'` — 응모 상태 2곳이 `@app/shared` 를 안 쓴다
**심각도** 🟡 / **위치** `be/src/modules/raffle-events/dto/draw-raffle-event.response.dto.ts:48-52` · `be/src/modules/raffle-events/dto/raffle-event-result.response.dto.ts:92-96`

```ts
@ApiProperty({
  description: '추첨 완료 상태 (`DRAWN`)',
  example: 'DRAWN',
})
status!: 'DRAWN';
```

**문제(§9 · §6 위반)** — §9: *"도메인 상태 enum 은 `@app/shared`(`packages/shared`)가 **단일 정본**이다."* §6: *"오타를 막는 곳이 그 파일뿐이다."* 이 두 DTO 는 문자열 리터럴을 로컬에 재선언했고, `@ApiProperty` 에 `enum: RAFFLE_EVENT_STATUSES` 도 없어 **Swagger 스키마가 그냥 `string`** 이다.

같은 모듈의 다른 DTO 는 제대로 했다 — `raffle-event-detail.response.dto.ts:30`, `create-raffle-event.response.dto.ts:66`, `my-entries.response.dto.ts:49` 는 `enum: RAFFLE_EVENT_STATUSES` 를 준다.

**부수 🟡** — 반대 방향의 느슨함도 있다. `create-raffle-event.response.dto.ts:69` 와 `raffle-event-detail.response.dto.ts:33` 은 `enum:` 은 주면서 TS 타입을 `status!: string` 으로 넓혔다. 같은 모듈의 `my-entries.response.dto.ts:52` 는 `raffleStatus!: RaffleEventStatus` 로 정확하다. 셋을 맞춘다.

**서비스 쪽 🟡** — `raffle-events.service.ts:288` 이 `status: 'DRAWN'` 리터럴을 직접 쓴다. `indexer/handlers/settle.ts:15-17` 은 `BETTING_EVENT_STATUSES[2]` 로 상수에서 뽑는 좋은 예다.
**확인 수준** — 상태 리터럴 전수 grep.

---

### [API-13] `details` 모양이 세 가지다 — 화면이 한 파서로 못 읽는다
**심각도** 🟡 / **위치** `be/src/modules/bets/bets.service.ts:716-726` · `be/src/modules/betting-events/betting-events.service.ts:1006-1011`

**문제(§3)** — §3 은 `details` 를 *"필드 단위 검증 오류 등 부가 정보"* 로 정의했고, 전역 `ValidationPipe`(`bootstrap.ts:44-47`)가 정한 정본 모양은 `[{ field, reasons }]` 다. 실제로는 세 가지가 섞여 나간다.

| 모양 | 자리 | 예 |
|---|---|---|
| `[{field, reasons}]` (정본) | `bootstrap.ts:44` · `bets.service.ts:711,853` · `claims.service.ts:475` · `withdrawals.service.ts:711` · `point-transactions.service.ts:216` · `betting-events.service.ts:1188` · `raffle-events.service.ts:485` | ✅ |
| **평범한 객체** | `bets.service.ts:722` | `{ minBet: '1000', maxBet: '100000' }` |
| **평범한 객체** | `betting-events.service.ts:1010,1017` · `claims.service.ts` · `withdrawals.service.ts` | `{ failure: 'REVERTED', detail: … }` |

`point-transactions.service.ts:210` 이 스스로 *"`details` 모양을 전역 `ValidationPipe` 의 오류와 맞춰 화면이 한 가지만 다루게 한다"* 고 적어 두었는데, 위 두 자리가 그 원칙을 깬다.

**판정** — `{minBet,maxBet}` 는 화면이 "1,000~100,000P 사이여야 합니다" 를 만들 재료라 값 자체는 유용하다. **`details` 를 판별 가능하게 하거나(`{ kind: 'FIELD_ERRORS' | 'RANGE' , … }`), §3 에 "정본은 필드 배열이고 도메인 예외는 자유 객체" 를 명문화한다.** 지금은 프론트가 타입을 좁힐 수 없다.
**영향 범위(FE)** — `fe/src/app/api/errorView.ts`
**확인 수준** — `AppException` 전수 확인.

---

### [API-14] 불리언 `available` 2개가 `is~`/`has~` 접미사를 안 지킨다
**심각도** 🟡 / **위치** `be/src/modules/bets/dto/payout-quote.response.dto.ts:51` · `be/src/modules/auth/dto/availability.response.dto.ts:18`

**문제(§5 위반)** — §5 표: `불리언 | is~ / has~ 접미사 (isWinner, hasClaimed)`.

```ts
// payout-quote.response.dto.ts:51
available!: boolean;
// availability.response.dto.ts:18
available!: boolean;
```
같은 저장소의 다른 불리언은 전부 지킨다 — `isWinner`(`my-entries.response.dto.ts:64`), `isHit`(`my-claims.response.dto.ts:174`), `isEntered`·`isWinner`(`raffle-event-result.response.dto.ts:53,65`).

**수정 방향** — `isAvailable` 로 개명. 견적(`-319`)은 FE 소비처가 아직 없어 비용 0 이다. 인증 쪽은 FE 가 이미 소비 중이므로(`fe/src/features/auth/`) 별도 판단이 필요하다.
**확인 수준** — DTO 전수 확인.

---

### [API-15] 요청의 `deadline` — 시간인데 `~At` 도 아니고 ISO 도 아니다
**심각도** 🟡 / **위치** `be/src/modules/bets/dto/create-bet.request.dto.ts:78` · `claims/dto/create-claim.request.dto.ts:53` · `point-transactions/dto/create-withdrawal.request.dto.ts:53`

**문제(§5 위반, 다만 의도적)** — §5 는 시간 필드에 `~At` 접미사와 ISO 8601 + UTC 오프셋을 요구한다. 이 셋은 `deadline!: number`(유닉스 초)다.

```ts
@IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER)
deadline!: number;
```

**판정 — 위반이지만 고치면 안 된다.** 이 값 자체가 EIP-712 서명 대상(`uint64`)이라 표기를 바꾸면 서명이 깨진다. DTO 주석이 그 이유를 정확히 적어 두었고(`create-bet.request.dto.ts:66-71`), 응답에서는 규약대로 `deadlineAt` ISO 로 바꿔 내려준다(`create-bet.response.dto.ts:75`) — **좋은 처리다.**
**수정 방향** — §5 시간 행에 *"온체인 서명 페이로드에 들어가는 값은 예외 — 유닉스 초 정수를 그대로 쓰고 이름에 `At` 을 붙이지 않는다. 응답은 `~At` ISO 로 변환한다"* 를 근거와 함께 추가한다. 지금은 규약 위반처럼만 보인다.
**확인 수준** — DTO 전수 확인.

---

### [API-16] `chainId` 는 ID 인데 number 다 — §5 "ID 는 문자열" 과 어긋난다
**심각도** 🟡 / **위치** DTO 8곳

**문제(§5 해석 충돌)** — §5 표는 `ID | **문자열.** 접두사 없음` 이다. 저장소는 `chainId` 를 일관되게 number 로 내린다.

`chain-tx-receipt.response.dto.ts:33` · `claim-tx-receipt.response.dto.ts:28` · `create-betting-event.response.dto.ts:18` · `admin-betting-events-page.response.dto.ts:60` · `stale-pending-events.response.dto.ts:45` · `charge-detail.response.dto.ts:56` · `create-charge.response.dto.ts:53` · `create-withdrawal.response.dto.ts:46` · `my-withdrawals.response.dto.ts:54` · `my-point-transactions.response.dto.ts:73` · `my-claims.response.dto.ts:151` · 서명 도메인 3종(`create-bet-intent.response.dto.ts:17` 등)

**판정** — §5 의 "ID" 는 **우리 DB 의 BIGINT 기본키**를 뜻한 것이고 `chainId`(EIP-155, 안전 정수 범위)는 대상이 아니라고 읽는 것이 합리적이다. 같은 DTO 안에서 `nonce` 는 규약대로 문자열이다(`chain-tx-receipt.response.dto.ts:48`, *"프론트 파서가 `string` 으로 검증한다"*). **일관돼 있으므로 코드는 두고, §5 표의 "ID" 행에 "우리 DB 의 기본키를 말한다. `chainId` 같은 외부 식별자는 대상이 아니다" 를 한 줄 붙인다.**
**확인 수준** — DTO 전수 확인.

---

### [API-17] `claimStatus` 가 TS 는 nullable 인데 Swagger 는 아니다
**심각도** 🟡 / **위치** `be/src/modules/claims/dto/my-claims.response.dto.ts:85-97`

```ts
@ApiProperty({
  description: '수령 상태. **서버가 계산해 내려주는 파생값이다** …',
  enum: CLAIM_STATUSES,
  example: 'CLAIMABLE',
})          // ← nullable: true 가 없다
claimStatus!: ClaimStatus | null;
```
같은 파일의 다른 nullable 필드는 전부 `nullable: true` 를 붙였다(`:63,72,82,104,113,140,150,160,172`).

**실제 값** — `resolveClaimStatus`(`claims/claim-status.ts:53-59`)는 항상 5종 중 하나를 돌려주고 `null` 을 낼 경로가 없다. **TS 타입이 과하게 넓다.** `| null` 을 지우는 것이 맞다 — 지금은 프론트가 쓰지 않을 `null` 분기를 만들게 된다.
**확인 수준** — 판정 함수 전수 확인.

---

### [API-18] `ARCHITECTURE.md` 엔드포인트 표가 코드와 어긋나고 절반이 없다
**심각도** 🔵 / **위치** `docs/ARCHITECTURE.md:173-191`

**다른 에이전트가 확정한 사실 ④를 수치로 확정한다.** 표에 11개, 코드에 **37개**. 26개가 빠졌다.

**게다가 있는 행 하나가 틀렸다.**
```
| `POST` | `/api/v1/admin/betting-events` | **관리자** | … **즉시 응답**(201). …
```
코드는 **202** 다(`admin-betting-events.controller.ts:58`). §1 이 *"지금 열려 있는 엔드포인트 목록은 `docs/ARCHITECTURE.md` 에 있고"* 로 이 표를 가리키므로 규약이 틀린 문서를 정본으로 지목하고 있다.

**빠진 것** — `bets` 3 · `claims` 4 · `point-transactions` 4(charges/:id, withdrawals×3) · `me/*` 5 · `raffle-events` 5 · `admin/betting-events` 2(settlement, cancellation) · `me/mileage-grants` 1.

**수정 방향** — 아래 **부록 D 를 그대로 붙인다.** 그리고 §1 이 `/docs`(Swagger)를 정본으로 가리키게 바꾸는 편이 유지비가 낮다 — 표는 손으로 못 따라간다는 것이 이미 증명됐다.
**확인 수준** — 문서·코드 대조 확인.

---

### [API-19] `modules/README.md` 에 모듈 3개가 통째로 없다
**심각도** 🔵 / **위치** `be/src/modules/README.md`

문서에 있는 모듈: `auth`(§1) · `betting-events`(§2) · `claims`(§3) · `users`(§4).
코드에 있는데 문서에 없는 모듈: **`bets`** · **`point-transactions`** · **`raffle-events`**.

`bets` 는 특히 문제다 — `claims` 절이 `:49-51` 에서 *"`bets` 와 나누어 둔 이유는…"* 로 존재하지 않는 절을 참조한다. 인출 4종·응모 5종은 최근에 늘었는데 문서에 흔적이 없다.
**확인 수준** — 문서 outline 확인.

---

### [API-20] `EVENT_NOT_ON_CHAIN` 주석이 사용처를 좁게 적었다
**심각도** 🔵 / **위치** `be/src/common/errors/codes.ts:96-106`

**다른 에이전트가 확정한 사실 ③의 근거를 확정한다.** 주석은 *"`chainEventId` 가 온체인 번호가 아니어서 **확정·취소**를 보낼 수 없음 (409)"* 라고 적었고 근거로 `-191`(관리자 확정·취소)만 든다. 실제로는 **수령 경로도 던진다.**

```ts
// be/src/modules/claims/claims.service.ts:408-411
throw new AppException(
  ERROR_CODES.EVENT_NOT_ON_CHAIN,
  HttpStatus.CONFLICT,
  …
```
`claims.controller.ts:73,127` 이 Swagger 에 이미 적어 두었다.
**수정 방향** — 주석에 "수령(`POST /claims`, `POST /claims/intents`)도 같은 코드를 쓴다" 한 줄.
**확인 수준** — grep 확인.

---

### [API-21] UTC 오프셋 정규식이 두 파일에 복제됐다
**심각도** 🔵 / **위치** `be/src/modules/betting-events/dto/create-betting-event.request.dto.ts:23` · `be/src/modules/raffle-events/dto/create-raffle-event.request.dto.ts:25`

동일한 `const UTC_OFFSET_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;` 가 두 번 선언돼 있다. `no-cross-module-import` 때문에 서로 못 가져오는 것이 원인이므로 `be/src/common/` 으로 올리는 것이 맞다. **동작에는 문제가 없다** — 아래 B 절 참조.
**확인 수준** — grep 확인.

---

# B. 확인했으나 문제 없음

- **§5 요청 시간 UTC 오프셋 필수 — 래플에도 있다.** 감사 지시가 의심한 *"`-278` 이 베팅에 넣은 방식이 래플 `opensAt`/`closesAt` 에 없는 것 아닌가"* 는 **사실이 아니다.** `create-raffle-event.request.dto.ts:83-98` 이 `opensAt`·`closesAt` 양쪽에 `@IsISO8601()` + `@Matches(UTC_OFFSET_SUFFIX)` 를 걸었다. 요청 본문에 시간이 들어오는 DTO 는 이 둘(`CreateBettingEventRequestDto`, `CreateRaffleEventRequestDto`)뿐이고 **둘 다 지킨다.** (복제 문제만 API-21)
- **§3 봉투 우회 없음.** 컨트롤러에서 `@Res`·`res.json`·직접 `{ success }` 조립을 grep 했고 **0건**. 전부 `ResponseInterceptor`(`response.interceptor.ts:38`)를 지난다.
- **§8 헤더.** `Idempotency-Key`·`X-Request-Id` 를 **읽는 코드가 없다**(`@Headers`·`headers[` grep 0건). 규약의 ⟲ 정정 그대로다. 응모의 멱등은 헤더가 아니라 본문 `requestId`(`create-raffle-entry.request.dto.ts:21`)로 처리하며, `create-charge.request.dto.ts:30` 이 *"`Idempotency-Key` 헤더는 쓰지 않는다(api_convention §8)"* 를 명시해 둔 것도 확인했다.
- **§7 페이지네이션 — 최근 늘어난 조회 API 전부 규약을 지킨다.** 목록 8개(`/betting-events`, `/admin/betting-events`, `/me/claims`, `/me/point-transactions`, `/me/withdrawals`, `/me/mileage-grants`, `/me/entries`, `/raffle-events`)가 전부 `page`(≥1) + `size`(1~100) + `@Type(() => Number)` 를 갖췄고, 응답 5필드(`items`/`page`/`size`/`totalElements`/`totalPages`)가 `data` **안에** 있다. `sort` 파라미터는 어디에도 없다. 서비스도 전부 `?? DEFAULT_PAGE` / `?? DEFAULT_SIZE` 로 기본값을 적용한다(8곳 확인). `totalPages` 0건=0 규칙도 DTO 마다 명시돼 있다.
- **쿼리 DTO `@Type(() => Number)`** — 숫자 쿼리 파라미터 전부에 붙어 있다. `payout-quote.query.dto.ts:37` 이 *"쿼리스트링은 전부 문자열로 도착한다. 접수 API 는 JSON 본문이라 이 변환이 필요 없었다"* 로 이유까지 적었다.
- **중첩·배열 검증** — `CreateRaffleEventRequestDto.prize` 가 `@IsObject()` + `@ValidateNested()` + `@Type()` 3종 세트를 갖췄고(`:116-118`), 주석이 *"`@ValidateNested` 는 값이 없는 경우를 통과시킨다 — `@IsObject` 가 없으면 상품을 빼고 보낸 요청이 검증을 지나 서비스에서 터진다"* 로 함정을 기록했다. 배열은 `labels` 에 `each: true` 2개(`create-betting-event.request.dto.ts:57-58`).
- **`@ApiProperty` 누락 0건.** DTO 64개 + `health.response.dto.ts` 의 모든 public 필드를 스크립트로 검사했고 **누락 없음**.
- **`@ApiEnvelope` / `@ApiOperation` / `@ApiTags` 누락 0건.** 37개 핸들러 전부에 봉투 데코레이터가 있다. `ApiEmptyEnvelope` 를 쓴 곳은 `log-out` 하나(`auth.controller.ts:182`).
- **§6-2 `TX_BATCH_STATUSES` 응답 유출 없음.** `BUILDING`/`SUBMITTED`/`MINED` 를 DTO 에서 전수 grep — 0건. 베팅 상태는 어디서나 `BET_STATUSES` 3종만 노출한다.
- **§6-1 베팅 상태 3종.** `create-bet.response.dto.ts:41`, `my-claims.response.dto.ts:121`, `list-my-claims.query.dto.ts:63` 모두 `enum: BET_STATUSES` 를 `@app/shared` 에서 가져온다.
- **§4 `INTERNAL_ERROR` 마스킹.** `all-exceptions.filter.ts:62-63` 이 `AppException` 이 아닌 예외의 `message` 를 `undefined` 로 만들고 스택은 `logger.error` 로만 남긴다(`:69-73`). 의도적 5xx 는 §4 의 명시적 예외 그대로다(`CHAIN_SEND_FAILED` 502 4곳).
- **`AppException` 메시지 누락 0건.** `super(message ?? code, status)`(`app.exception.ts:25`)가 메시지 없는 예외에 코드 문자열을 새게 하는데, 인자 3개 미만으로 생성하는 자리를 스크립트로 검사했고 **0건**.
- **`ERROR_CODES` 명명** — 42개 전부 `SCREAMING_SNAKE_CASE`. 정의만 있고 안 던지는 코드는 `TOO_MANY_REQUESTS` 하나(API-10). 던지는데 정의 없는 코드는 **0건**.
- **§2 200/201 판정** — `intents` 3종이 전부 `@HttpCode(HttpStatus.OK)` 이고(`bets:107`, `claims:43`, `withdrawals:43`) 세 곳 다 *"만들어지는 리소스가 없다 — api_convention §2 의 200 = 조회 성공"* 을 주석으로 남겼다. `POST /auth/wallet-nonce`·`/auth/log-in`·`/auth/log-out` 도 200 이 옳다. 추첨(`@HttpCode(200)`, `admin-raffle-events.controller.ts:81`)은 상태 전이라 §2 의 *"200 = 상태 변경 성공"* 에 해당한다.
- **라우트 순서 충돌 없음.** `/bets/quotes` vs `/bets`, `/admin/betting-events/pending` vs `/:id/…`, `/raffle-events/:id` vs `/:id/result`, `/me/withdrawals` vs `/:id` — 전부 세그먼트 수나 정적 우선순위로 갈린다.
- **§1 인증 엔드포인트 4종** — `POST /auth/log-in`·`/sign-up`·`/log-out`·`/wallet-nonce` 는 동사 URL 이고 `GET /auth/session`·`/auth/availability` 는 단수·비복수형이다. **§1 이 "규약 공백" 으로 명시했으므로 위반으로 세지 않는다.** 사실만 기록한다.
- **§1 `/me` 통일** — `/me`, `/me/claims`, `/me/claims/:eventId`, `/me/withdrawals`, `/me/withdrawals/:id`, `/me/point-transactions`, `/me/mileage-grants`, `/me/entries` 8개가 규약대로 배치됐다. 예외는 API-02 하나.
- **§1 `/admin` 분리** — `admin/betting-events`(`AdminGuard`, `:40`), `admin/raffle-events`(`AdminGuard`, `:33`) 둘 다 세그먼트 + 가드가 짝을 이룬다.
- **§3 `bigint` 직렬화** — `response.interceptor.ts:22-24` 가 replacer 로 문자열화. `number` 로 새는 금액 필드 없음(모든 금액이 `!: string`).

---

# C. 다른 영역에 넘길 의심점

1. **릴레이어·인덱서의 상태 문자열 리터럴** — `be/src/relayer/relayer.service.ts` 14곳(`:150,158,261,269,291,305,309,345,363,366,401,407,459,473,561`)과 `be/src/indexer/handlers/mileage.ts:41` 이 `'QUEUED'`·`'OPEN'`·`'CLOSED'`·`'FAILED'` 등을 리터럴로 쓴다. `@app/shared` 상수를 안 거치므로 §6 의 *"오타를 막는 곳이 그 파일뿐"* 이 성립하지 않는다. `indexer/handlers/settle.ts:15-17` 이 `BETTING_EVENT_STATUSES[2]` 로 뽑는 좋은 대비 예다. **컨트롤러·DTO 밖이라 이 감사 범위를 넘는다 — 릴레이어/인덱서 담당에게.**
2. **`raffle-draw.service.ts:142` 의 의도적 `INTERNAL_ERROR` 500** — `'추첨 대상 상품이 존재하지 않습니다.'` 를 실어 보낸다. §4 상 `AppException` 5xx 는 문구가 그대로 나가도 되지만, "상품 없는 이벤트" 는 **생성 API 가 `prize` 를 필수로 받으므로 발생할 수 없는 상태**다. CLAUDE.md §2-2 *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"* 와의 정합을 응모 담당이 판단할 일.
3. **`POST /point-transactions/withdrawals` 는 201, `POST /claims` 는 202** — 둘 다 단건 온체인 전송인데 코드가 갈린다. 인출은 원장 줄을 만들고 수령은 안 만드는 것이 근거라 **일관성이 있다고 판단했으나**, `modules/README.md` 의 202 기준 서술과 함께 백엔드 리드가 한 번 확인해 두는 편이 좋다.
4. **`GET /me/claims` 응답의 `hitRate`/`settledBets`/`hitBets`** — 페이지 봉투 안에 필터·페이지와 무관한 전역 집계가 섞여 있다(`my-claims.response.dto.ts:218-234`). §7 이 금지하지는 않지만 `data` 안의 다섯 필드가 한 축이 아니게 된다. 별도 `GET /me/stats` 로 뺄지 FE 와의 합의 사항.

---

# D. 부록 1 — 전체 엔드포인트 인벤토리 (코드 기준 정답표)

전역 프리픽스 `api/v1`(`bootstrap.ts:29`). 인증 열: **P**=`@Public`, **B**=Bearer(전역 가드 기본), **A**=Bearer+`AdminGuard`, **O**=`@OptionalAuth`.

| # | 메서드 | 경로 (`/api/v1` 생략) | 코드 | 인증 | 요청 DTO | 응답 DTO | 페이지네이션 | Swagger |
|---|---|---|---|---|---|---|---|---|
| 1 | GET | `/health` | 200 기본 | P | — | `HealthResponseDto` | — | Tags·Op·Env·Err500 |
| 2 | GET | `/auth/availability` | 200 기본 | P | `AvailabilityQueryDto` | `AvailabilityResponseDto` | — | Tags·Op·Env·Err400 |
| 3 | POST | `/auth/wallet-nonce` | **200** `@HttpCode` | P | `WalletNonceRequestDto` | `WalletNonceResponseDto` | — | Tags·Op·Env·Err400 |
| 4 | POST | `/auth/sign-up` | 201 기본 | P | `SignUpRequestDto` | `SignUpResponseDto` | — | Tags·Op·Env(201)·Err400,409 |
| 5 | POST | `/auth/log-in` | **200** `@HttpCode` | P | `LogInRequestDto` | `LogInResponseDto` | — | Tags·Op·Env·Err400,401 |
| 6 | POST | `/auth/log-out` | **200** `@HttpCode` | B | — | `null` | — | Tags·Op·**Bearer**·EmptyEnv·Err401 |
| 7 | GET | `/auth/session` | 200 기본 | B | — | `AuthUserDto` | — | Tags·Op·**Bearer**·Env·Err401 |
| 8 | GET | `/me` | 200 기본 | B | — | `MyProfileResponseDto` | — | Tags·Op·**Bearer**·Env·Err401 |
| 9 | GET | `/me/mileage-grants` | 200 기본 | B | `ListMyMileageGrantsQueryDto` | `MyMileageGrantsPageDto` | ✅ | Tags·Op·**Bearer**·Env·Err400,401 |
| 10 | GET | `/betting-events` | 200 기본 | P | `ListBettingEventsQueryDto` | `BettingEventsPageDto` | ✅ | Tags·Op·Env·Err400 |
| 11 | GET | `/betting-events/:id` | 200 기본 | P | `BettingEventIdParamDto` | `BettingEventDetailDto` | — | Tags·Op·Env·Err400,404 |
| 12 | POST | `/admin/betting-events` | **202** `@HttpCode` | A | `CreateBettingEventRequestDto` | `CreateBettingEventResponseDto` | — | Tags·Op·Bearer·Env(202)·Err400,401,403,409,422,502 |
| 13 | GET | `/admin/betting-events` | 200 기본 | A | `ListBettingEventsQueryDto` | `AdminBettingEventsPageDto` | ✅ | Tags·Op·Bearer·Env·Err400,401,403 |
| 14 | GET | `/admin/betting-events/pending` | 200 기본 | A | `StalePendingEventsQueryDto` | `StalePendingEventsResponseDto` | **❌ 없음** | Tags·Op·Bearer·Env·Err400,401,403 |
| 15 | POST | `/admin/betting-events/:id/settlement` | **202** `@HttpCode` | A | `BettingEventIdParamDto` + `SettleBettingEventRequestDto` | `ChainTxReceiptDto` | — | Tags·Op·Bearer·Env(202)·Err400,401,403,404,409,422,502 |
| 16 | POST | `/admin/betting-events/:id/cancellation` | **202** `@HttpCode` | A | `BettingEventIdParamDto` | `ChainTxReceiptDto` | — | Tags·Op·Bearer·Env(202)·Err400,401,403,404,409,502 |
| 17 | GET | `/bets/quotes` | 200 기본 | B | `PayoutQuoteQueryDto` | `PayoutQuoteDto` | — | Tags·Op·Bearer(클래스)·Env·Err400,401,404,409,422 |
| 18 | POST | `/bets/intents` | **200** `@HttpCode` | B | `CreateBetIntentRequestDto` | `CreateBetIntentResponseDto` | — | Tags·Op·Bearer·Env·Err400,401,404,409,422 |
| 19 | POST | `/bets` | 201 기본 | B | `CreateBetRequestDto` | `CreateBetResponseDto` | — | Tags·Op·Bearer·Env(201)·Err400,401,404,409,422 |
| 20 | POST | `/claims/intents` | **200** `@HttpCode` | B | `CreateClaimIntentRequestDto` | `CreateClaimIntentResponseDto` | — | Tags·Op·Bearer·Env·Err400,401,404,409,422 |
| 21 | POST | `/claims` | **202** `@HttpCode` | B | `CreateClaimRequestDto` | `ClaimTxReceiptDto` | — | Tags·Op·Bearer·Env(202)·Err400,401,404,409,422,502 |
| 22 | GET | `/me/claims` | 200 기본 | B | `ListMyClaimsQueryDto` | `MyClaimsPageDto` | ✅ (+`hitRate`·`settledBets`·`hitBets`) | Tags·Op·Bearer·Env·Err400,401 |
| 23 | GET | `/me/claims/:eventId` | 200 기본 | B | `ClaimEventIdParamDto` | `MyClaimItemDto` | — | Tags·Op·Bearer·Env·Err400,401,404 |
| 24 | POST | `/point-transactions/charges` | 201 기본 | B | `CreateChargeRequestDto` | `CreateChargeResponseDto` | — | Tags·Op·**Bearer(메서드)**·Env(201)·Err400,401,409,422,502 |
| 25 | GET | `/point-transactions/charges/:id` | 200 기본 | B | `ChargeIdParamDto` | `ChargeDetailResponseDto` | — | Tags·Op·**Bearer(메서드)**·Env·Err400,401,404 |
| 26 | POST | `/point-transactions/withdrawals/intents` | **200** `@HttpCode` | B | `CreateWithdrawalIntentRequestDto` | `CreateWithdrawalIntentResponseDto` | — | Tags·Op·Bearer·Env·Err400,401,422 |
| 27 | POST | `/point-transactions/withdrawals` | 201 기본 | B | `CreateWithdrawalRequestDto` | `CreateWithdrawalResponseDto` | — | Tags·Op·Bearer·Env(201)·Err400,401,409,422,502 |
| 28 | GET | `/me/point-transactions` | 200 기본 | B | `ListMyPointTransactionsQueryDto` | `MyPointTransactionsPageDto` | ✅ | Tags·Op·Bearer·Env·Err400,401 |
| 29 | GET | `/me/withdrawals` | 200 기본 | B | `ListMyWithdrawalsQueryDto` | `MyWithdrawalsPageDto` | ✅ | Tags·Op·Bearer·Env·Err400,401 |
| 30 | GET | `/me/withdrawals/:id` | 200 기본 | B | `WithdrawalIdParamDto` | `MyWithdrawalItemDto` | — | Tags·Op·Bearer·Env·Err400,401,404 |
| 31 | POST | `/admin/raffle-events` | 201 기본 | A | `CreateRaffleEventRequestDto` | `CreateRaffleEventResponseDto` | — | Tags·Op·Bearer·Env(201)·Err400,401,403 |
| 32 | POST | `/admin/raffle-events/:id/draw` | **200** `@HttpCode` | A | `RaffleEventIdParamDto` | `DrawRaffleEventResponseDto` | — | Tags·Op·Bearer·Env(200)·Err400,401,403,404,409 |
| 33 | GET | `/raffle-events` | 200 기본 | O | `ListRaffleEventsQueryDto` | `RaffleEventsPageDto` | ✅ (+`myMileageBalance`) | Tags·Op·Env·Err400,401 / **Bearer 없음** |
| 34 | GET | `/raffle-events/:id` | 200 기본 | O | `RaffleEventIdParamDto` | `RaffleEventDetailDto` | — | Tags·Op·Env·Err400,401,404 / **Bearer 없음** |
| 35 | GET | `/raffle-events/:id/result` | 200 기본 | O | `RaffleEventIdParamDto` | `RaffleEventResultResponseDto` | — | Tags·Op·Env·Err400,401,404,409 / **Bearer 없음** |
| 36 | POST | `/raffle-events/:id/entries` | 201 기본 | B | `RaffleEventIdParamDto` + `CreateRaffleEntryRequestDto` | `CreateRaffleEntryResponseDto` | — | Tags·Op·Bearer·Env(201)·Err400,401,404,409,422 |
| 37 | GET | `/me/entries` | 200 기본 | B | `ListMyRaffleEntriesQueryDto` | `MyRaffleEntriesPageDto` | ✅ | Tags·Op·Bearer·Env·Err400,401 |

> 컨트롤러 16개: `HealthController` · `AuthController` · `UsersController` · `BettingEventsController` · `AdminBettingEventsController` · `BetsController` · `ClaimsController` · `MyClaimsController` · `PointTransactionsController` · `WithdrawalsController` · `MyPointTransactionsController` · `MyWithdrawalsController` · `AdminRaffleEventsController` · `RaffleEventsController` · `RaffleEntriesController` · `MyRaffleEntriesController`

---

# E. 부록 2 — `AppException` 전수표 (71곳)

`💡` = 공통 코드로 던져 사유 구분이 안 되는 자리(API-08).

## 공통·인증

| 파일:줄 | 코드 | HTTP | 409/422 판정 |
|---|---|---|---|
| `bootstrap.ts:39` | `VALIDATION_FAILED` | 400 | — 형식 오류, 적절 |
| `common/auth/admin.guard.ts:34` | `FORBIDDEN` | 403 | — 적절 |
| `auth/guards/jwt-auth.guard.ts:71` | `UNAUTHORIZED` | 401 | — 적절 |
| `auth/auth.service.ts:152` | `NONCE_EXPIRED` / `SIGNATURE_INVALID` (`CHALLENGE_ERRORS`) | 400 | — 값 형식 오류, 적절 |
| `auth/auth.service.ts:201` | `CONFLICT` 💡 | 409 | 적절(UNIQUE 필드 판별 실패 폴백) |
| `auth/auth.service.ts:209` | `USER_LOGIN_ID_DUPLICATED` / `USER_NICKNAME_DUPLICATED` / `WALLET_ALREADY_BOUND` | 409 | **적절** — 리소스 상태(이미 점유됨) |
| `auth/auth.service.ts:344` (`invalidCredentials`) | `UNAUTHORIZED` | 401 | — 적절 |
| `auth/auth.service.ts:355` (`unauthenticated`) | `UNAUTHORIZED` | 401 | — 적절 |
| `auth/auth.service.ts:366` (`sessionExpired`) | **`TOKEN_EXPIRED`** | 401 | — 적절 (**API-09**: 규약 §9-3 이 "안 던진다"고 틀리게 적음) |
| `users/users.service.ts:52` | `UNAUTHORIZED` | 401 | — 적절 |

## 베팅 (`bets`)

| 파일:줄 | 코드 | HTTP | 409/422 판정 |
|---|---|---|---|
| `bets.service.ts:390` | `SIGNATURE_INVALID` | 400 | — 적절 |
| `bets.service.ts:467` | `BET_INSUFFICIENT_BALANCE` | 422 | **적절** — 값 규칙 위반(잔액 부족), §2 표의 명시 예시 |
| `bets.service.ts:651` | `BET_NONCE_DUPLICATED` | 409 | **적절** — 리소스 상태(UNIQUE 충돌) |
| `bets.service.ts:707` | `VALIDATION_FAILED` + `[{field:'optionIndex'}]` | 400 | — 적절 |
| `bets.service.ts:716` | `BET_AMOUNT_OUT_OF_RANGE` | 422 | **적절** — 값 규칙 위반. ⚠️ `details` 모양 이탈(**API-13**) |
| `bets.service.ts:752` | `BET_EVENT_CLOSED` | 409 | **적절** — 리소스 상태(마감) |
| `bets.service.ts:803` | `BET_INSUFFICIENT_BALANCE` | 422 | **적절** (발급 단계 빠른 실패) |
| `bets.service.ts:850` | `VALIDATION_FAILED` + `[{field:'deadline'}]` | 400 | — 적절 |
| `bets.service.ts:869` (`notFound`) | `NOT_FOUND` | 404 | — 적절 |
| `bets.service.ts:878` (`alreadyPlaced`) | `BET_ALREADY_PLACED` | 409 | **적절** — 리소스 상태(1인 1이벤트) |

## 베팅 이벤트 (`betting-events`)

| 파일:줄 | 코드 | HTTP | 409/422 판정 |
|---|---|---|---|
| `betting-events.service.ts:480` | `EVENT_NOT_CLOSED` | 409 | **적절** — 리소스 상태(마감 전) |
| `betting-events.service.ts:492` | `EVENT_INVALID_OPTION` | 422 | **적절** — 값 규칙 위반(그 이벤트에 없는 번호) |
| `betting-events.service.ts:582` | `EVENT_ALREADY_FINALIZED` | 409 | **적절** — 리소스 상태 |
| `betting-events.service.ts:590` | `EVENT_NOT_ON_CHAIN` | 409 | **적절** — 그 줄의 상태 |
| `betting-events.service.ts:902` | `EVENT_METADATA_DUPLICATED` | 409 | **적절** — 리소스 상태(중복 존재) |
| `betting-events.service.ts:1006` (`toChainError`, **생성** 경로 `:965`) | `EVENT_CHAIN_REJECTED` | **422** | **적절** — 마감 시각·베팅 범위 등 입력 오류. `:963` 주석이 근거 |
| `betting-events.service.ts:1006` (`toChainError`, **확정·취소** 경로 `:635`) | `EVENT_CHAIN_REJECTED` | **409** | **적절** — 이미 종결 등 리소스 상태. `codes.ts:60-66` 이 이 분기를 명문화 |
| `betting-events.service.ts:1014` | `CHAIN_SEND_FAILED` | 502 | — 적절(`AppException` 5xx, §4 예외 조항) |
| `betting-events.service.ts:1096` | `NOT_FOUND` | 404 | — 적절 |
| `betting-events.service.ts:1185` | `VALIDATION_FAILED` + `[{field}]` | 400 | — 적절 |

## 수령 (`claims`)

| 파일:줄 | 코드 | HTTP | 409/422 판정 |
|---|---|---|---|
| `claims.service.ts:202` | `SIGNATURE_INVALID` | 400 | — 적절 |
| `claims.service.ts:408` | `EVENT_NOT_ON_CHAIN` | 409 | **적절** (**API-20**: `codes.ts` 주석이 이 사용처를 안 적음) |
| `claims.service.ts:432` | `CLAIM_ALREADY_CLAIMED` | 409 | **적절** — 리소스 상태 |
| `claims.service.ts:440` | `CLAIM_NOT_SETTLED` | 409 | **적절** — 리소스 상태 |
| `claims.service.ts:448` | `CLAIM_NOTHING_TO_CLAIM` | 422 | **적절** — 값 규칙(지급액 0). `codes.ts` 가 *"새로고침해도 달라지지 않는다"* 로 409 와 구분 |
| `claims.service.ts:471` | `VALIDATION_FAILED` + `[{field:'deadline'}]` | 400 | — 적절 |
| `claims.service.ts:562` | `NOT_FOUND` | 404 | — 적절 |
| `claims.service.ts:586` | `CLAIM_CHAIN_REJECTED` | 409 | **적절** — 체인이 상태를 이유로 거절. 이 판단이 `EVENT_CHAIN_REJECTED` 의 409/422 분기를 낳음 |
| `claims.service.ts:594` | `CHAIN_SEND_FAILED` | 502 | — 적절 |

## 포인트 충전·인출 (`point-transactions`)

| 파일:줄 | 코드 | HTTP | 409/422 판정 |
|---|---|---|---|
| `point-transactions.service.ts:212` | `VALIDATION_FAILED` + `[{field:'amount'}]` | 400 | — 적절(BIGINT 초과). `:208` 주석이 404 와 다른 이유를 기록 |
| `point-transactions.service.ts:299` | `NOT_FOUND` | 404 | — 적절 |
| `point-transactions.service.ts:320` | `NOT_FOUND` | 404 | — **적절** (남의 건도 404 로 감춤, 존재 노출 방지) |
| `point-transactions.service.ts:378` | `CHARGE_PAYMENT_DUPLICATED` | 409 | **적절** — 리소스 상태(UNIQUE) |
| `point-transactions.service.ts:428` | `CHAIN_SEND_FAILED` | 502 | — 적절 |
| `point-transactions.service.ts:457` | `CHARGE_CHAIN_REJECTED` | 422 | **적절** — 민팅 입력 오류. 생성 경로와 같은 판단 |
| `withdrawals.service.ts:242` | `SIGNATURE_INVALID` | 400 | — 적절 |
| `withdrawals.service.ts:506` | `WITHDRAW_INSUFFICIENT_BALANCE` | 422 | **적절** — 값 규칙(가용 인출액 부족). **API-01 의 화면 노출 문제와 직결** |
| `withdrawals.service.ts:563` | `CHAIN_SEND_FAILED` | 502 | — 적절 |
| `withdrawals.service.ts:580` | `WITHDRAW_CHAIN_REJECTED` | 409 | **적절** — 논스 재사용 등 상태 |
| `withdrawals.service.ts:589` | `CHAIN_SEND_FAILED` | 502 | — 적절 |
| `withdrawals.service.ts:657` | `WITHDRAW_AMOUNT_INVALID` | 422 | **적절** — 값 규칙(0 또는 BIGINT 초과) |
| `withdrawals.service.ts:684` | `WITHDRAW_INSUFFICIENT_BALANCE` | 422 | **적절** (발급 단계 빠른 실패) |
| `withdrawals.service.ts:707` | `VALIDATION_FAILED` + `[{field:'deadline'}]` | 400 | — 적절 |
| `withdrawals.service.ts:748` | `NOT_FOUND` | 404 | — 적절 |

## 응모 (`raffle-events`)

| 파일:줄 | 코드 | HTTP | 409/422 판정 |
|---|---|---|---|
| `raffle-events.service.ts:173` | `NOT_FOUND` | 404 | — 적절 |
| `raffle-events.service.ts:210` | `NOT_FOUND` | 404 | — 적절 |
| `raffle-events.service.ts:218` | `CONFLICT` 💡 | 409 | 상태 코드는 적절(추첨 전). **코드가 공통이라 사유 구분 불가 — API-08** |
| `raffle-events.service.ts:481` | `VALIDATION_FAILED` + `[{field}]` | 400 | — 적절 |
| `raffle-entries.service.ts:172` | `NOT_FOUND` | 404 | — 적절 |
| `raffle-entries.service.ts:202` | `UNPROCESSABLE_ENTITY` 💡 | 422 | 상태 코드는 적절(마일리지 부족). **`MILEAGE_INSUFFICIENT_BALANCE` 가 있어야 한다 — API-08** |
| `raffle-entries.service.ts:225` | `CONFLICT` 💡 | 409 | 적절(동시 재시도) / 코드 미분화 |
| `raffle-entries.service.ts:286` (`assertOpen`, 추첨 완료) | `CONFLICT` 💡 | 409 | 적절 / 코드 미분화 |
| `raffle-entries.service.ts:294` (`assertOpen`, 시작 전) | `CONFLICT` 💡 | 409 | 적절 / 코드 미분화 |
| `raffle-entries.service.ts:302` (`assertOpen`, 마감 후) | `CONFLICT` 💡 | 409 | 적절 / 코드 미분화 |
| `raffle-entries.service.ts:334` (`assertSameRequest`) | `CONFLICT` 💡 | 409 | 적절(멱등키 재사용) / 코드 미분화 |
| `raffle-draw.service.ts:130` | `NOT_FOUND` | 404 | — 적절 |
| `raffle-draw.service.ts:142` | `INTERNAL_ERROR` | 500 | ⚠️ 발생 불가 상태에 대한 방어. **C-2** |
| `raffle-draw.service.ts:191` | `CONFLICT` 💡 | 409 | 적절(동시 추첨) / 코드 미분화 |
| `raffle-draw.service.ts:267` (`assertReadyToDraw`, 추첨 완료) | `CONFLICT` 💡 | 409 | 적절 / 코드 미분화 |
| `raffle-draw.service.ts:275` (`assertReadyToDraw`, 마감 전) | `CONFLICT` 💡 | 409 | 적절 / 코드 미분화 |

> **409/422 총평** — 베팅·수령·인출·이벤트 4개 도메인의 409/422 분기는 §2 를 **정확히** 지킨다. `codes.ts` 가 각 코드마다 분기 근거를 적어 두었고, `EVENT_CHAIN_REJECTED` 가 경로별로 422/409 를 갈라 쓰는 것까지 §2 해석에 맞다. **오분류는 한 건도 없다.** 문제는 상태 코드가 아니라 **응모 도메인의 코드 미분화**(API-08)와 `details` 모양(API-13)이다.
> **429 를 던지는 곳은 0곳이다.**

---

# F. 부록 3 — §1 설계 엔드포인트 ↔ 구현 현황 대조

| §1 유저 플로우 | §1 표의 이름 | 구현 | 상태 |
|---|---|---|---|
| 1.0 충전 | `POST /point-transactions/charges` | 동일 | ✅ |
| — (추가) | (표에 없음) | `GET /point-transactions/charges/{id}` | ⚠️ **API-02** — `/me` 밖 |
| 1.2 목록 | `GET /betting-events` | 동일 | ✅ |
| 1.3 상세 | `GET /betting-events/{id}` | 동일 | ✅ |
| 1.4 베팅 | `POST /bets/intents` · `POST /bets` | 동일 | ✅ (⟲ 정정 블록대로 최상위 리소스) |
| — (추가) | (표에 없음) | `GET /bets/quotes` (견적, `-319`) | ✅ 규칙 부합(복수형 명사·쿼리스트링). 표에 추가 필요 |
| 1.5 확정 | `POST /betting-events/{id}/settlement` | `POST /admin/betting-events/{id}/settlement` | ✅ `/admin` 조항 부합. **표는 `/admin` 누락** |
| 1.5 취소 | `POST /betting-events/{id}/cancellation` | `POST /admin/betting-events/{id}/cancellation` | ✅ 동상 |
| 1.7 수령 | `POST /claims/intents` · `POST /claims` | 동일 | ✅ |
| 1.8 인출 | `POST /point-transactions/withdrawals` | 동일 | ✅ |
| — (추가) | (⟲ 블록에만 언급) | `POST /point-transactions/withdrawals/intents` | ✅ bets·claims 와 같은 2단계 패턴. 표에 추가 필요 |
| — (추가) | (⟲ 블록에만 언급) | `GET /me/withdrawals` · `GET /me/withdrawals/{id}` | ✅ `/me` 조항 부합 |
| 2.3 응모 | `POST /raffle-events/{id}/entries` | 동일 | ✅ |
| 2.4 추첨 | `POST /raffle-events/{id}/draw` | `POST /admin/raffle-events/{id}/draw` | ⚠️ **API-04** — `/admin` 조항이 맞고 **표가 낡음** |
| 2.5 결과 | `GET /raffle-events/{id}/draw-result` | `GET /raffle-events/{id}/**result**` | ⚠️ **API-04** — 근거 없는 이름 변경. FE 소비처 없어 지금이 결정 시점 |
| — (추가) | (표에 없음) | `POST /admin/raffle-events` (이벤트 등록) | ✅ `/admin` 조항 부합. 표에 추가 필요 |
| 3.1 내 정보 | `GET /me` | 동일 | ✅ |
| 3.1 | `GET /me/point-transactions` | 동일 (`-205` 1단계) | ✅ |
| 3.1 | `GET /me/claims` | 동일 (+`?status=` 필터, `-205`) | ✅ |
| 3.1 | `GET /me/entries` | 동일 (`-205`) | ✅ **구현됐다** |
| — (⟲) | **`GET /me/bets` 는 만들지 않았다** | 없음 | ✅ **의도대로** — `GET /me/claims?status=` 가 두 축을 겸함 |
| — (추가) | (표에 없음) | `GET /me/mileage-grants` (`-205` 완료 기준 ③) | ✅ `/me` 조항 부합. 표에 추가 필요 |
| — (관리자) | `POST /admin/betting-events` (§1 예시) | 동일 | ✅ |
| — (관리자) | (표에 없음) | `GET /admin/betting-events` | ✅ |
| — (관리자) | (표에 없음) | `GET /admin/betting-events/pending` | ⚠️ **API-03** — 경로에 상태 |
| — (인증) | **규약 공백** | `POST /auth/log-in`·`/sign-up`·`/log-out`·`/wallet-nonce`, `GET /auth/session`·`/auth/availability` | ℹ️ **위반으로 세지 않음** (§1 이 공백을 명시). 팀 합의 대기 |
| — (health) | `GET /api/v1/health` (⟲: prefix 예외 없음) | 동일 | ✅ `setGlobalPrefix` 에 `exclude` 없음 확인 |

**§1 표에 추가해야 할 행 6개**: `GET /bets/quotes` · `POST /point-transactions/withdrawals/intents` · `GET /me/withdrawals(/{id})` · `POST /admin/raffle-events` · `GET /me/mileage-grants` · `GET /point-transactions/charges/{id}`(또는 `/me` 로 이전).
**§1 표에서 고쳐야 할 행 3개**: 1.5 확정·취소에 `/admin` 추가 · 2.4 추첨에 `/admin` 추가 · 2.5 `draw-result` → `result`.
