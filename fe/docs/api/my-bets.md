# [FE→BE 요청] 내 베팅 목록 — `me/claims` 에 상태 필터 열기

> 작성: 임지영 (FE) · 2026-09-07 · 대상 티켓 [S15P21A503-335](https://ssafy.atlassian.net/browse/S15P21A503-335) `[FE] 내 참가 내역 화면 구현`
> 받는 쪽: 조은진 (BE) · 관련 BE 티켓 [S15P21A503-196](https://ssafy.atlassian.net/browse/S15P21A503-196) `정산 수령 API`

---

## ✅ 반영 완료 — 이 문서는 닫혔습니다 (2026-09-08)

[S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205) 가 **요청을 전부
반영**했습니다. 프론트는 [S15P21A503-399](https://ssafy.atlassian.net/browse/S15P21A503-399)
에서 파서를 맞췄습니다.

| 요청한 것 | 결과 |
|---|---|
| `status` 필터 개방 | ✅ `QUEUED`·`CONFIRMED`·`REJECTED`, 미지정이면 전체 |
| `betStatus` | ✅ |
| `createdAt` | ✅ |
| `betTxHash` (수령 tx 와 별개) | ✅ |
| `rejectReason` | ✅ |

요청하지 않았는데 함께 온 것: **`chainId`**(줄마다 다른 체인의 탐색기 링크를 만들 수 있다) ·
**`isHit`**(프론트가 `payoutAmount === '0'` 으로 유추하던 적중 판정) · 페이지 수준
`hitRate`·`settledBets`·`hitBets`.

⚠️ **아래 본문은 요청 당시 기록이라 그대로 둡니다.** 지금 열려 있는 요청은 두 건이며 각각
다른 문서에 있습니다 — 정산 근거 3종은 [`my-bets-settlement-pool.md`](./my-bets-settlement-pool.md),
마일리지는 [`my-bets-mileage.md`](./my-bets-mileage.md).

---

## 0. 한 줄 요청

**새 엔드포인트를 만들지 말고, 이미 있는 `GET /api/v1/me/claims` 의 `CONFIRMED` 고정 필터를
열어 주세요.** `QUEUED`·`REJECTED` 베팅이 목록에 안 나와서 참가 내역 화면을 만들 수 없습니다.

## 1. 지금 무엇이 막혀 있나

`-335` 의 완료 조건은 **"이벤트별 선택지·금액·참가 시각·처리 상태를 표시한다"** 입니다.
`me/claims` 로 채울 수 있는 것과 없는 것을 코드에서 확인했습니다.

| `-335` 가 필요한 것 | `me/claims` 현재 | 비고 |
|---|---|---|
| 경기·선택지·금액 | ✅ `eventTitle` · `optionLabel` · `amount` | 그대로 씁니다 |
| **처리 상태** (`QUEUED`/`CONFIRMED`/`REJECTED`) | ❌ **`CONFIRMED` 만 조회됨** | `claims.service.ts:247` `where = { userId, status: CONFIRMED }` |
| **참가 시각** | ❌ 필드 없음 | `orderBy: { createdAt: 'desc' }` 로 정렬은 하는데 응답에 없습니다 |
| **베팅 트랜잭션 식별자** | ⚠️ `claimTxHash` 는 **수령** tx | 베팅이 기록된 tx 가 아닙니다 |

**사용자에게 어떻게 보이나**: 베팅을 걸고 접수됨을 본 사용자가 내역 화면에 가면
**자기 베팅이 없습니다.** 확정될 때까지(수 초~수십 초) 안 보이고, 거절된 건은 **영원히**
안 보입니다. 포인트는 빠졌다 돌아오는데 그 사이 기록이 어디에도 없습니다.

## 2. 요청 — 이게 가장 작은 변경입니다

### 2-1. 쿼리 파라미터

```http
GET /api/v1/me/claims?page=1&size=20&status=QUEUED
```

- `status` — `QUEUED` · `CONFIRMED` · `REJECTED` 중 하나. **미지정이면 전체**
- 기존 호출(`status` 없음)은 지금과 **동작이 달라집니다**(전체가 옴). 그게 곤란하면
  `status=CONFIRMED` 를 기본값으로 두고 `status=ALL` 을 받는 형태도 괜찮습니다 —
  **어느 쪽이든 FE 는 명시적으로 실어 보내겠습니다.**

### 2-2. 응답 필드 (앞의 셋은 필수, 뒤의 둘은 있으면)

| 필드 | 타입 | 왜 필요한가 |
|---|---|---|
| `betStatus` | `'QUEUED' \| 'CONFIRMED' \| 'REJECTED'` | 화면이 상태 배지를 그리는 기준. `eventStatus` 와 다른 축입니다 |
| `createdAt` | ISO 8601 | 완료 조건의 "참가 시각". 이미 정렬 키로 쓰고 있습니다 |
| `betTxHash` | `string \| null` | 확정 건의 탐색기 링크. `claimTxHash` 와 다릅니다 |
| (있으면) `rejectReason` | `string \| null` | 거절 사유. `@app/shared` 의 `REJECT_REASONS`·`REJECT_REASON_MESSAGES` 를 쓰면 FE 가 문구를 만들 수 있습니다 |
| (있으면) `chainId` | `number \| null` | 탐색기 링크를 만들 체인. 없으면 FE 가 `VITE_CHAIN_ID` 로 가정하는데, 개발 중 체인을 오간 기록이 섞이면 **링크가 틀린 탐색기를 가리킵니다**(충전 내역은 그 문제로 줄마다 `chainId` 를 받습니다) |

### 2-3. 코드에서 손댈 곳 (제가 읽은 기준)

```ts
// be/src/modules/claims/claims.service.ts:247
const where = { userId: BigInt(user.userId), status: CONFIRMED }
//                                           ↑ 여기를 query.status 로

// 같은 파일 69행 CLAIM_SELECT 에 추가
status: true, createdAt: true, txHash: true,   // 컬럼명은 BE 판단에 맡깁니다
```

새 모듈·새 컨트롤러·새 서비스가 필요 없다고 봤습니다. **제가 잘못 읽었다면 알려주세요.**

## 3. 이름에 대한 의견 (BE 판단 우선)

`me/claims` 라는 경로에 `QUEUED` 베팅이 들어오면 이름과 내용이 어긋납니다 —
`claim` 은 수령이고 대기 중 베팅은 수령할 것이 없습니다.

두 가지 중 어느 쪽이든 FE 는 맞추겠습니다.

1. **`me/claims` 를 그대로 쓰고 필터만 연다** — 변경이 가장 작습니다. 이미 BE 주석이
   *"범위는 내 `CONFIRMED` 베팅 전부"* 라고 적어 두었으니 그 범위를 넓히는 셈입니다
2. **`GET /api/v1/me/bets` 를 새로 낸다** — 이름이 정직해집니다. `me/claims` 는 수령
   전용으로 남고, 참가 내역은 이쪽을 씁니다. 대신 조회 로직이 두 곳이 됩니다

`api_convention` 의 리소스 이름 규칙으로는 2번이 맞아 보이지만, **오늘 안에 필요한 것은
1번이면 충분합니다.**

## 4. 그동안 FE 는 목업으로 갑니다

**BE 를 기다리지 않고 `-335` 화면을 목업 어댑터로 먼저 만듭니다.** `-320`(이벤트 상세)이
쓴 방식과 같습니다 — 계약을 가정해 화면을 세우고, 확정되면 **파서만** 고칩니다.

FE 가 가정하는 모양 (§2 그대로):

```jsonc
{
  "items": [
    {
      "eventId": "12",
      "eventTitle": "9/5 두산 vs LG",
      "eventStatus": "OPEN",
      "optionIndex": 0,
      "optionLabel": "두산 베어스 승",
      "amount": "3000",
      "betStatus": "QUEUED",           // ← 요청 필드
      "createdAt": "2026-09-07T12:34:56.000Z",  // ← 요청 필드
      "betTxHash": null,               // ← 요청 필드
      "rejectReason": null,            // ← 있으면
      "chainId": null,                // ← 있으면
      "winningOptionIndex": null,
      "settledAt": null,
      "payoutAmount": null,
      "totalPool": null,
      "winnerPool": null,
      "rake": null,
      "claimStatus": "PENDING_SETTLEMENT",
      "claimedAt": null,
      "claimTxHash": null
    }
  ],
  "page": 1, "size": 20, "totalElements": 1, "totalPages": 1
}
```

- **필드 이름이 다르면 그대로 알려주세요** — 파서 한 곳만 고칩니다. 이름 협의로 시간을
  쓰기보다 BE 가 정한 이름을 따르겠습니다.
- `claimStatus` 는 BE DTO 의 `PENDING_SETTLEMENT` · `CLAIMABLE` · `CLAIMING` · `CLAIMED` ·
  `NOTHING_TO_CLAIM` 값을 그대로 씁니다. 정산 API가 적용되기 전까지 참가 대기·거절 행에는
  `null` 을 허용합니다.
- 목업으로 만든 화면은 `VITE_BETS_ADAPTER=mock` 에서만 돕니다. `http` 로 전환하는 시점은
  이 API 가 나온 뒤입니다.

## 4-1. 정산 어댑터 확장 (S15P21A503-343)

FE는 응답의 `payoutAmount`를 정수 문자열로 유지하고, `claimStatus`를
`payoutAmount`와 다시 계산하지 않습니다. 응답 타입에서 화면 타입으로 옮길 때만 다음
`settlementType`을 파생합니다.

| 화면 정산 종류 | 판단 근거 |
|---|---|
| `UNSETTLED` | `payoutAmount === null` 또는 `claimStatus === PENDING_SETTLEMENT` |
| `PAYOUT` | 정산 완료이고 수령액이 양수 |
| `NO_WINNER` | `SETTLED` 이벤트에서 `winningOptionIndex === NO_WINNER_OPTION_INDEX` |
| `NO_PAYOUT` | 정산 완료했지만 수령액이 `"0"`인 일반 미적중 |
| `CANCELLED_REFUND` | 이벤트 상태가 `CANCELLED`이고 원금 환불액이 내려옴 |

목업은 일반 배당·적중자 0명 미지급·취소 환불·미정산을 각각 한 건 이상 제공한다. 배당
공식이나 환불액을 프론트에서 계산하지 않는다.

🔴 **`NO_WINNER` 는 `null` 이 아니라 예약 번호로 판정한다** (S15P21A503-659). 무승부 응답의
`winningOptionIndex` 는 `@app/shared` 의 `NO_WINNER_OPTION_INDEX`(`255`)다 — 인덱서가 온체인
로그의 값을 번역 없이 저장하고 응답도 그 값을 그대로 싣는다. `null` 이 오는 자리는
**정산 전과 취소** 둘뿐이고, 표에서 그 위 두 줄이 먼저 걸러낸다.

⚠️ 무승부 응답은 **`isHit: false`** 다. 서버가 `optionIndex === 255` 로 비교해 참가자 전원이
불일치가 되기 때문이며, "틀렸다" 가 아니라 "비교 대상이 없다" 는 뜻이다. 그래서 `NO_WINNER`
판정은 반드시 `isHit` 분기보다 **위**에 있어야 한다 — 아래로 내려가면 무승부가 `NO_PAYOUT`
으로 떨어진다.

## 4-2. 정산 산정 근거 표시 (S15P21A503-344)

정산이 끝난 응답에는 컨트랙트 정산 로그의 `totalPool`·`winnerPool`·`rake`를 정수 문자열로
실을 수 있다. 세 필드가 없는 기존 응답은 `null`로 매핑하며, FE가 `payoutAmount`에서 역산하지
않는다. 화면은 `rake`를 `수수료 (5%)`로 표시하고, 실제 금액은 서버가 내려준 값만 사용한다.

## 5. 우선순위 · 급한 정도

**급하지 않습니다.** 오늘(2026-09-07) 1.4 의 다른 티켓
(`-330`·`-331`·`-332`·`-333`·`-334`)은 전부 머지됐고 베팅은 끝에서 끝까지 동작합니다.
이 API 가 막고 있는 것은 **참가 내역 화면 하나**이고, 그것도 목업으로 화면은 세워 둡니다.

다만 **시연 전에는 필요합니다** — 지금은 사용자가 베팅한 뒤 자기 기록을 확인할 곳이
`접수 번호` 한 줄뿐입니다.
