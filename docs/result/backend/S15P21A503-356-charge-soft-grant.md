# [S15P21A503-356] 검증 완료 충전의 포인트 선지급 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-356](https://ssafy.atlassian.net/browse/S15P21A503-356) — `[BE] 검증 완료 충전의 포인트 선지급 구현` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **브랜치** | `feature/S15P21A503-356-charge-soft-grant` |
| **담당** | 이정태 (BE) |
| **계획서** | [`docs/plan/backend/S15P21A503-356-charge-soft-grant.md`](../../plan/backend/S15P21A503-356-charge-soft-grant.md) |
| **정책 정본** | [`S15P21A503-354`](S15P21A503-354-soft-hard-balance-policy.md) §5-2 · §5-3 · §7-1 · §7-2 |
| **결과** | **충전이 결제 검증 직후 포인트를 지급하고, 체인을 기다리지 않고 응답한다.** 355 가 만들어 둔 `grantSoft` 에 첫 프로덕션 호출자가 붙었고, 가용 베팅액과 가용 인출액이 처음으로 **다른 값**이 됐다. 그 둘을 화면이 구별할 `GET /api/v1/me/balance` 를 함께 만들었다. |

---

## 완료 기준 대조

| # | 티켓이 요구한 것 | 상태 | 어디서 |
|---|---|---|---|
| 1 | **체인 응답 대기 없이** 선반영 결과를 반환 | ✅ | [§2-2](#2-2-민팅-전송이-요청-경로-밖으로-나갔다) · 검증 2·3 |
| 2 | **재요청 · 동시 요청 · DB 실패**에 중복 지급 없음 | ✅ | [§2-1](#2-1-원장-줄과-soft-지급을-한-트랜잭션으로-묶었다) · 검증 4~7 |
| 3 | **검증 거절 시 Soft 를 지급하지 않는다** | ✅ | [§2-1](#2-1-원장-줄과-soft-지급을-한-트랜잭션으로-묶었다) · 검증 8 |
| — | 충전 원장 · Soft 증가 · **비동기 민팅 작업을 하나의 DB 트랜잭션으로** | ⚠️ **부분** | 원장 줄 + Soft 는 한 트랜잭션. **민팅 작업 큐는 기존 `PAID` + `txHash` NULL 상태를 그대로 쓴다** — 별도 작업 테이블은 357 이다([§4-2](#4-2-완료-기준-중-못-채운-것)) |
| — | **모킹 PG 와 실제 결제의 신뢰 범위 구분** | ✅ | [§3](#3-모킹-pg-와-실제-결제의-신뢰-범위) |
| — | 354 계약: `GET /me/balance` · `pointBalance` 의미 유지 · 한도 초과 시 실패 기록 | ✅ | [§2-3](#2-3-잔액-전용-엔드포인트) · [§2-4](#2-4-한도-초과는-롤백이-아니라-실패-기록이다) |

---

## §0 개념 정리 — 다섯 단어

| 용어 | 뜻 | 쓸 수 있는 곳 |
|---|---|---|
| **Soft Balance** | 결제 검증은 끝났지만 체인 최종 확정 전인 포인트 | 베팅 **접수·예약**만 |
| **Hard Balance** | 체인 최종 확정을 확인한 포인트. 체인 `balanceOf` 의 DB 투영 | 베팅 **온체인 전송** · **인출** |
| **선지급 (grant)** | 결제 검증 직후 Soft 를 늘리는 일. **이 티켓이 만든 것** | — |
| **가용 베팅액** | `(soft − softReserved) + (hard − hardReserved)` | 베팅 접수 판정 |
| **가용 인출액** | `hard − hardReserved` | 인출 접수 판정 |

🔴 **이 티켓 전까지 두 가용액은 같은 수였다.** 355 결과 문서 §1-5 가 그것을 명시한다 —
*"선지급의 호출자는 356 이므로 이 MR 이후에도 `softBalance` 는 항상 0"*. Soft 가 0 이면

```text
가용 베팅액 = (0 − 0) + (hard − hardReserved) = hard − hardReserved = 가용 인출액
```

**이 티켓이 그 붕괴를 풀었다.** 그래서 잔액을 말하는 API 가 하나 더 필요해졌다.

---

## §1 구조 — 무엇이 어디에 생겼는가

### 1-1. 파일 트리

```text
be/
├── .env.example                                    (수정) 한도 2종 설명
├── .env.test                                       (수정) 한도 2종 고정 — e2e 가 전제한다
├── src/
│   ├── balance/ledger.ts                           (수정) grantSoft 건수 집계에서 자기 줄 제외
│   ├── common/config/env.schema.ts                 (수정) SOFT_BALANCE_MAX_PER_USER · SOFT_PENDING_MAX_COUNT
│   ├── modules/point-transactions/
│   │   ├── point-transactions.service.ts           (수정) ★ 이 티켓의 본체
│   │   ├── point-transactions.controller.ts        (수정) Swagger — 422·502 제거, 선지급 설명
│   │   └── dto/create-charge.{request,response}.dto.ts  (수정) 체인 좌표가 항상 null
│   └── modules/users/
│       ├── users.controller.ts                     (수정) GET /me/balance
│       ├── users.service.ts                        (수정) getMyBalance — 같은 파생 공유
│       └── dto/my-balance.response.dto.ts          (신규) 열 필드
├── test/
│   ├── charge-soft-grant.e2e-spec.ts               (신규) 선지급 · 한도 · 동시성 · 잔액 조회 14건
│   └── point-charge.e2e-spec.ts                    (수정) 거짓이 된 단정 교정
packages/shared/src/mock-payment.ts                 (수정) SUCCESS 의 결말 표 갱신
docs/api_convention.md                              (수정) §6-4 "잔액은 하나다" → 둘이다
docs/result/backend/S15P21A503-354-…-policy.md      (수정) §10-8 ~ §10-10 정정 추가
```

### 1-2. 충전 흐름이 어떻게 바뀌었나

```text
이전
  ① INSERT point_transactions (PAID)
  ② await adminTx.mint(...)        ← 체인 왕복을 기다린다
  ③ UPDATE chainId · txHash
  ④ 응답 (txHash 포함)             ← 잔액은 한 칸도 늘지 않았다
        ⋯ 채굴 · 인덱서 · 확정 판정 ⋯
  ⑤ COMPLETED + Hard 증가

이후
  ┌─ 한 트랜잭션 ───────────────────────────────┐
  │ ① INSERT point_transactions (PAID)          │
  │ ② grantSoft — soft += · softGranted = ·     │
  │    한도 판정                                 │
  │    초과 → FAILED + REFUND_REQUIRED:         │
  └────────────────────────────────────────────┘
  ③ 응답 — 체인을 기다리지 않는다. 좌표는 null
        ⋯ (응답 뒤) 민팅 전송 → UPDATE chainId · txHash ⋯
        ⋯ 채굴 · 인덱서가 로그를 충전 줄에 연결 ⋯
  ④ 확정 판정 통과 → COMPLETED + Soft → Hard 전환 (358 이 이미 함)
```

### 1-3. 잔액을 말하는 곳이 어디인가 — 셋을 구별한다

| 엔드포인트 | 잔액 | 왜 그 모양인가 |
|---|---|---|
| `POST /point-transactions/charges` | **없다** | 정본이 둘이면 갈라진다. 좌표도 없다 — 아직 안 보냈다 |
| `GET /me` | `pointBalance` 하나 | FE 호환. 뜻은 **가용 베팅액**(의미 불변) |
| **`GET /me/balance`** | 열 필드 | 폴링 대상. 두 가용액을 갈라 말하는 유일한 곳 |

### 1-4. 티켓 경계 — 이 티켓이 하지 않은 것

| 하지 않은 것 | 누구 것 |
|---|---|
| 민팅 전송 **워커** · 서명 트랜잭션·nonce 영속화 | **357** |
| 스케줄러가 나중에 발견하는 4종 장애 판별·복구 | **359** |
| 베팅 접수의 Hard 우선 예약 · 릴레이어 | **360** |
| 인출의 Hard 예약 | **361** |
| FE 화면 · 폴링 | **362** |

---

## §2 코드 — 파일별로 무엇을 왜 그렇게 썼는가

### 2-1. 원장 줄과 Soft 지급을 **한 트랜잭션**으로 묶었다

[`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) 의 `grantOnPaid` 가 그 트랜잭션이다.

```ts
return this.prisma.$transaction(async (tx) => {
  const charge = await this.insertCharge(tx, { ...status: PAID });
  const granted = await grantSoft(tx, BigInt(userId), charge.id, amount, limits);
  if (granted.ok) return charge;
  // 한도 초과 — 되감지 않고 같은 트랜잭션에서 FAILED 로 바꾼다
  return tx.pointTransaction.update({ ... });
});
```

**왜 한 트랜잭션인가**: 갈라지면 두 가지 중 하나가 된다 — 원장 줄은 있는데 Soft 가 없거나(사용자가 돈을 냈는데 포인트가 없다), Soft 는 있는데 출처 줄이 없다(불변식 I3 `softBalance = Σ softGranted` 위반). 두 번째가 더 나쁘다. **출처 없는 Soft 는 확정도 회수도 할 수 없어 영구히 남는다.**

`insertCharge` 가 `Prisma.TransactionClient` 를 받도록 바꿨다. 결제 거절 경로는 줄 하나뿐이라 트랜잭션이 필요 없어 `PrismaService` 를 그대로 넘긴다 — 같은 함수가 두 경우를 다 처리한다.

**중복 판정은 여전히 DB UNIQUE 가 한다.** `paymentId` 충돌은 `create` 가 P2002 로 던지고, 트랜잭션이 되감기며 `AppException`(409)이 그대로 밖으로 나간다. **Soft 도 함께 되감기므로 재요청이 두 번 지급될 길이 없다.**

### 2-2. 민팅 전송이 요청 경로 **밖으로** 나갔다

```ts
private startMint(id: bigint, walletAddress: string, amount: bigint): void {
  const sending = this.adminTx
    .mint(walletAddress, amount)
    .then((sent) => this.recordSentTx(id, sent))
    .catch((cause: unknown) => this.onSendFailure(id, cause))
    .finally(() => this.mintSends.delete(sending));

  this.mintSends.add(sending);
}
```

**완료 기준 ①이 이것이다.** 기다리면 실제 체인에서 사용자가 `블록시간 × CHAIN_CONFIRMATIONS` 만큼 응답을 못 받는다 — 선지급의 목적 자체가 사라진다.

**떠 있는 프로미스를 방치하지 않는다.** `mintSends` 에 모아 두고 `whenMintSendsSettled()` 가 기다릴 수 있게 했다. [`charge-recovery.scheduler.ts`](../../../be/src/modules/point-transactions/charge-recovery.scheduler.ts) 가 `inFlight` 로 하는 것과 같은 장치다. 첫 목적은 **테스트 대기점**이다 — 폴링으로 기다리면 목이 즉시 응답하는 환경에서도 지연이 붙고 느린 환경에서는 간헐 실패가 된다.

#### 그 대가 — 응답에서 체인 좌표가 사라졌다

| | 이전 | 이후 |
|---|---|---|
| 충전 응답의 `chainId`·`txHash` | 전송된 해시 | **항상 `null`** |
| 전송 실패 응답 | 422 `CHARGE_CHAIN_REJECTED` · 502 `CHAIN_SEND_FAILED` | **없다** — 실패는 원장에만 남는다 |
| 해시를 아는 경로 | 충전 응답 또는 단건 조회 | **단건 조회 하나** |

DTO 는 이미 두 필드를 `nullable` 로 선언하고 있어 타입은 깨지지 않는다. **FE 에는 죽은 분기가 생긴다** — [§4-3](#4-3-남은-위험) 위험 1.

#### 프로세스가 그 사이에 죽으면

`PAID` + `txHash` NULL 로 남고, `recoverUnsentCharges` 가 `CHARGE_REMINT_AFTER_MINUTES`(30분) 뒤에 집어 재전송한다. **이 창을 닫는 것이 357 의 워커다.**

### 2-3. 잔액 전용 엔드포인트

[`users.service.ts`](../../../be/src/modules/users/users.service.ts) 의 `getMyBalance` 가 네 칸과 미확정 건수를 함께 읽어 열 필드를 만든다.

```jsonc
{
  "pointBalance": "1700",         // = availableForBet (기존 이름, 의미 불변)
  "softBalance": "1000",  "hardBalance": "1000",
  "softReserved": "300",  "hardReserved": "0",
  "availableForBet": "1700",
  "availableForWithdraw": "1000", // 🔴 Soft 를 포함하지 않는다
  "softLimit": "100000",
  "softPendingCount": 1, "softPendingLimit": 5
}
```

- **정본이 하나다.** `pointBalance` 는 `GET /me` 와 **같은 `availableForBet` 파생**이다. 계산을 두 벌 쓰지 않는다 — e2e 가 두 응답의 값이 같은지 직접 비교한다
- **`users` 모듈에 뒀다.** 네 칸이 `users` 테이블에 있고 `@Controller('me')` 가 거기 있으며 파생 계산도 이미 그 파일에 있었다. 컨트롤러 하나짜리 모듈을 새로 만들지 않았다
- **미확정 건수는 그때그때 센다.** `users` 에 캐시 칸을 두면 갱신 지점이 하나 더 늘고, 그 칸이 조용히 어긋난다
- **한도를 함께 준다.** 결제는 이미 승인된 뒤 API 가 호출되므로 서버 거절은 곧 **환불이 필요한 실패**다. 화면이 미리 알면 결제를 시작하지 않는다 — 1차 방어

### 2-4. 한도 초과는 롤백이 아니라 **실패 기록**이다

```text
REFUND_REQUIRED: SOFT_LIMIT_EXCEEDED 선지급 한도를 초과했습니다.
```

**되감으면 원장 줄까지 사라진다.** 그러면 결제는 승인됐는데 아무 기록이 없고, 사용자가 같은 `paymentId` 로 다시 보내면 그 사이 확정이 진행됐다면 이번엔 통과한다 — **같은 결제로 두 번 지급될 길이 열린다.**

응답은 **201 + `status: FAILED`** 다. 결제 거절 경로와 같은 모양이다 — 4xx 로 돌려주면 화면이 에러 봉투에서 `id` 를 꺼내야 하고, *"결제는 됐는데 요청이 실패했다"* 라는 모순된 화면이 된다.

#### 접두사 방향을 정책 문서와 다르게 잡았다

정책 §5-1 은 `REFUND_REQUIRED:` 접두사, §5-3 은 `'SOFT_LIMIT_EXCEEDED: … REFUND_REQUIRED'` 접미사로 **서로 다르게** 적혀 있다. 정본은 §5-2 의 운영 질의다.

```sql
WHERE fail_reason LIKE 'REFUND_REQUIRED:%'
```

접두사가 아니면 그 줄은 **영원히 발견되지 않는다.** 그래서 접두사로 고정하고 사유를 뒤에 붙였다. 354 문서 §10-8 에 기록했다.

### 2-5. 확실 실패에서 Soft 를 회수한다 — 이 티켓이 만든 구멍을 이 티켓이 막는다

`onSendFailure` 가 `toSendError` 를 대체한다. 판정 기준(`FAIL_LEDGER_ON`)은 그대로다.

| 전송 실패 사유 | 원장 | Soft |
|---|---|---|
| `REVERTED` · `INSUFFICIENT_GAS_FUNDS` (서명 **전**에 터진다 — 안 갔다) | `FAILED` + `REFUND_REQUIRED:` | **회수** |
| `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` (갔는지 **모른다**) | `PAID` 유지 | **유지** |

**회수하지 않으면 `FAILED` 인데 Soft 가 남는다.** 불변식 I3 이 깨지고, 사용자는 결제도 실패했는데 베팅 가능액이 부풀어 있다 — 그 Soft 로 접수된 베팅은 확정될 Hard 가 없어 만료된다. `clawbackSoft` 한 번이 회수와 LIFO 예약 해제를 함께 한다.

🔴 **반대쪽(둘째 행)에서 걷으면 안 된다.** 늦게 성공한 충전이 잔액 없이 확정된다 — 정책 §5-1 ③ *"타임아웃은 실패의 증거가 아니다"*.

상태 전이와 회수를 **한 트랜잭션**에 넣었다. 갈라지면 둘 중 하나만 남는다. 트랜잭션이 실패하면 삼키고 `PAID` 로 남긴다 — 떠 있는 프로미스가 던지면 프로세스가 죽고, 남은 상태는 복구 루틴이 다시 집을 수 있는 모양이다.

### 2-6. 원장 모듈 한 줄 — 건수 집계에서 자기 줄을 뺐다

[`ledger.ts`](../../../be/src/balance/ledger.ts) 의 `grantSoft` 는 `PAID` 충전 줄 수를 센다. 그런데 이 티켓은 줄을 `PAID` 로 넣은 **다음** 같은 트랜잭션에서 그 함수를 부른다(`softGranted` 를 적을 `chargeId` 가 필요하다). 자기 자신이 세어져 **`SOFT_PENDING_MAX_COUNT = 5` 의 실제 허용치가 4건**이었다.

```sql
AND "id" <> ${chargeId}) < ${limits.pendingMax}
```

판정이 *"나 말고 미확정이 상한보다 적은가"* 가 되어, 이 건이 `PAID` 가 된 뒤의 총 미확정 건수가 정확히 상한 이하다. **호출 순서와 무관해지는 것이 `<=` 로 고치는 쪽보다 나은 이유다** — 줄을 아직 `PAID` 로 넣지 않은 호출자에게도 같은 뜻이 된다. 355 의 통합 스펙 2건은 그대로 통과한다(그 스펙은 `pendingMax` 를 1·100 으로 둬서 두 해석이 같은 결과를 낸다).

### 2-7. 환경변수 둘 — 기본값을 뒀다

| 변수 | 기본값 | 뜻 |
|---|---|---|
| `SOFT_BALANCE_MAX_PER_USER` | `100000` | 사용자 한 명의 Soft 총액 상한 |
| `SOFT_PENDING_MAX_COUNT` | `5` | 사용자 한 명의 미확정(`PAID`) 충전 건수 상한 |

**상한은 장애 시 손실의 상한이다.** 체인이 죽어 있는 동안 Soft 는 계속 쌓이는데, 상한이 없으면 확정 실패 시 회수할 금액이 무한이고 그 사이 그 Soft 로 접수된 베팅이 전부 죽는다. 둘째 값은 정책 §5-4 의 *"장기 지연 시 신규 선지급 중단"* 도 겸한다 — 전역 스위치를 따로 두지 않았다.

**기본값을 둔 이유**: 틀려도 조용한 오작동이 아니라 명시적 거절(`FAILED` + 사유)로 드러난다. `CHARGE_REMINT_AFTER_MINUTES` 가 기본값을 두지 않은 것은 그쪽이 이중 지급으로 이어지기 때문이고, 이 값은 그렇지 않다.

⚠️ **`.env.test` 에 두 값을 명시적으로 적었다.** 적지 않으면 스키마 기본값이 오는 것이 아니라 **로컬 `be/.env` 의 값이 새어 들어온다**(ConfigModule 의 병합 순서). `CHAIN_CONFIRMATIONS` 가 같은 함정이었고 그 파일의 주석이 이미 경고하고 있다.

**`CHARGE_REMINT_MAX_ATTEMPTS` 는 넣지 않았다.** 355 가 환경변수 3종을 356 에 넘겼지만, 그 값을 읽는 코드가 이 티켓에 없고 시도 횟수를 담을 컬럼도 없다 — 359 의 것이다. 읽는 코드 없는 설정은 *"이미 동작한다"* 는 오해를 만든다.

---

## §3 모킹 PG 와 실제 결제의 신뢰 범위

티켓이 요구한 항목이고, 정책 §5-2 가 356 에 문서화를 넘긴 것이다. 코드에도 같은 내용을 `createCharge` 의 주석으로 남겼다.

### 지금 이 API 가 검증하는 것

| 검증하는 것 | 어디서 |
|---|---|
| 인증 | 전역 가드(`JwtAuthGuard`) — `@Public()` 을 붙이지 않은 것이 곧 인증이다 |
| 지갑 소유권 | 요청 본문에 지갑이 **없다.** 가입 때 서명으로 바인딩된 주소를 가드가 DB 에서 읽어 실어 준다 |
| 금액 형식·범위 | DTO 의 정수 문자열 검사 + `MAX_BIGINT` 가드(400) |
| 중복 결제 | `paymentId` UNIQUE → 409 |
| 누적 Soft 한도 | `grantSoft` 의 조건부 갱신 (총액 · 미확정 건수) |
| **결제 자체** | ❌ **없다** |

### 없는 것이 핵심이다

**서버는 결제를 검증하지 않는다.** `paymentResult` 를 PG 에 되물어 확인할 방법이 없다 — 모킹이라 PG 가 없고, **클라이언트가 말하는 것이 곧 결과다.** 즉 `SUCCESS` 를 보내면 포인트가 지급된다. 이 프로토타입이 감수하는 범위이고, 막는 것은 *같은 결제가 두 번 처리되는 것*뿐이다.

**선지급이 이 사실의 무게를 바꿨다.** 이전에는 민팅 확정까지 가야 잔액이 늘어서 체인 왕복이 사실상 지연 장치 역할을 했지만, 이제는 **요청 하나로 즉시 베팅 가능한 포인트가 생긴다.**

### 실제 PG 를 붙이면 무엇이 달라지나

| # | 달라지는 것 |
|---|---|
| ⓐ | `paymentResult` 를 **받지 않는다.** 서버가 PG 에 결제 조회를 걸어 금액·통화·상태를 확인하고, **그 응답이 `PAID` 의 근거**가 된다. 선지급 판정을 그 뒤로 옮긴다 |
| ⓑ | 승인과 API 호출 사이가 벌어져 **`REQUESTED` 중간 상태**가 생긴다. 지금은 모킹이라 그 상태가 흐름에 없다 |
| ⓒ | `REFUND_REQUIRED:` 가 *"사람이 처리할 대상"* 에서 **자동 환불 호출 지점**으로 바뀐다. 그때까지 환불은 **상태만 기록하고 실행하지 않는다**(정책 §5-2) — 모킹 PG 에는 환불을 요청할 상대가 없다 |

운영이 처리할 대상을 찾는 질의는 하나다.

```sql
SELECT id, user_id, amount, fail_reason, updated_at
FROM point_transactions
WHERE direction = 'CHARGE' AND status = 'FAILED'
  AND fail_reason LIKE 'REFUND_REQUIRED:%'
ORDER BY updated_at;
```

---

## §4 검증 결과

### 4-1. 실제로 돌린 것

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest` (단위) | ✅ **39 suite · 750건 전부 통과** |
| `pnpm --filter be exec jest --config test/jest-e2e.json` | ✅ **33 suite · 592건 통과** (3 suite · 29건 조건부 skip, 6 todo) |
| `pnpm depcruise` | ✅ 위반 0 (261 모듈 · 1069 의존) |
| `pnpm lint` | ✅ 통과 (`be` · `@app/shared`) — 첫 실행에서 prettier 11건이 걸려 `--fix` 로 정리했다 |
| `pnpm typecheck` (루트) | ❌ `contracts` 의 `dotenv` 타입 해석 실패. **기존 환경 문제이고 `contracts` 는 한 줄도 건드리지 않았다** |
| `pnpm --filter be --filter @app/shared --filter fe typecheck` | ✅ 셋 다 통과 |
| `prisma migrate deploy` (test DB) | ✅ 358 의 `drop_unused_charge_block_hash` 까지 적용 |

⚠️ **작업 중 `pnpm generate` 가 필요했다.** 생성 클라이언트가 358 이 제거한 `point_transactions.blockHash` 를 여전히 알고 있어서 `grantSoft` 의 `update` 가 런타임에 *"컬럼이 없다"* 로 깨졌다. 스키마를 안 건드려도 **develop 을 당긴 뒤에는 재생성이 필요하다.**

### 4-2. 완료 기준별로 무엇이 그것을 지키는가

| # | 검증 | 어떻게 |
|---|---|---|
| 1 | 선지급 | 충전 201 직후 `softBalance = amount` · `hardBalance = 0` · `softGranted = amount` (e2e 2건) |
| 2 | **체인 응답 대기 없음** | 어댑터 `mint` 를 수동 해제 프로미스로 세우고, **전송이 끝나기 전에 응답이 돌아오는지** 확인 (단위) |
| 3 | 전송 순서 | `insert → grant → mint` (단위) |
| 4 | **한 트랜잭션** | INSERT 와 `grantSoft` 가 실행될 때 트랜잭션 콜백 안이었는지 관찰 (단위) |
| 5 | 재요청 | 같은 `paymentId` 두 번 → 409 · 줄 하나 · **Soft 도 한 번만** (e2e) |
| 6 | 동시 요청 | 다른 `paymentId` 로 동시 2건 → Soft 합이 정확히 두 건 합 (e2e) |
| 7 | 동시 한도 | 총액 상한의 절반+1 을 동시 2건 → **정확히 한 건만 지급**, 총액이 상한 이하 (e2e) |
| 8 | **검증 거절** | `REJECTED` → Soft 0 · `PAID` 줄 없음 · 민팅 호출 없음 (e2e) |
| 9 | 한도 총액 | `SOFT_MAX + 1` → `FAILED` + `REFUND_REQUIRED: SOFT_LIMIT_EXCEEDED` · Soft 0 (e2e) |
| 10 | 한도 건수 | **5건까지 지급되고 6번째가 거절**되는지 — off-by-one 을 잡는 케이스 (e2e) |
| 11 | 되감지 않음 | 거절된 줄이 `FAILED` + `softGranted = 0` 으로 **남아 있다** (e2e) |
| 12 | 확실 실패 회수 | `REVERTED` → `FAILED` + `REFUND_REQUIRED:` + 회수 문장 실행 (단위) |
| 13 | 결과 불명 유지 | `CHAIN_UNREACHABLE` → 상태 변경 없음 · **회수도 없음** (단위) |
| 14 | `GET /me/balance` | 열 필드 · 금액은 문자열 · 건수는 숫자 · 401 (e2e + 단위) |
| 15 | **두 가용액이 갈라진다** | Soft 만 있는 사용자의 `availableForWithdraw = "0"` (e2e + 단위) |
| 16 | 정본 하나 | `GET /me` 의 `pointBalance` 와 `GET /me/balance` 의 값이 같다 (e2e + 단위) |
| 17 | 예약 방향 | 예약이 **빠지는** 값인지 (`1000` 중 `300` 예약 → 가용 `700`, 1300 이 아니다) (e2e) |
| 18 | Soft→Hard 전환 | 확정 판정 통과 후 `soft 0 / hard AMOUNT` · `softGranted = 0` — **총액 불변(I6)** (e2e) |

### 4-3. 음성 시험 — 가드가 실제로 잡는지 확인했다

테스트를 새로 쓸 때는 **그것이 실패할 수 있는지**를 함께 봤다.

| 주입한 버그 | 결과 |
|---|---|
| `grantSoft` 호출 제거 (지급된 것처럼 통과) | ✅ 잡음 — `charge-soft-grant` e2e **11건 실패** |
| `$transaction` 제거 (같은 클라이언트로 순차 실행) | ✅ 잡음 — *"원장 줄과 선지급이 같은 트랜잭션 안에서 일어난다"* 1건 실패 |
| `clawbackSoft` 호출 제거 | ✅ 잡음 — 확실 실패 2건(`REVERTED` · `INSUFFICIENT_GAS_FUNDS`) 실패 |

주입 후 원본을 복원하고 단위·e2e 를 다시 돌려 전부 통과함을 확인했다.

---

## §5 아직 안 끝난 것 · 남은 위험

### 5-1. 실행하지 못한 검증

| 항목 | 왜 |
|---|---|
| **RPC 체인 통합 스펙 3개** (`rpc-chain` · `rpc-claim` · `rpc-withdrawal`, 29건) | 로컬 Hardhat 노드에 컨트랙트가 배포돼 있지 않아 `describe.skip` 으로 넘어간다(기존 규약). 이 티켓이 그 스펙을 고치지는 않았다 |
| `pnpm typecheck` · `pnpm test` (루트) | `contracts` 가 `dotenv` 미설치로 실패한다. **기존 환경 문제**이고 `contracts` 는 건드리지 않았다 |
| 실제 체인에서의 응답 지연 실측 | 선지급의 효과(응답이 블록 시간과 무관해짐)를 로컬 mock 으로만 확인했다. 실측은 363 |

⚠️ 실행 환경의 Node 가 **v24.18.0** 이라 `engines`(`>=22 <23`)와 어긋나 pnpm 이 매번 경고한다. 기존 상태다.

### 5-2. 완료 기준 중 못 채운 것

**티켓 본문의 *"비동기 민팅 작업을 하나의 DB 트랜잭션으로 기록한다"* 를 절반만 채웠다.**

원장 줄과 Soft 증가는 한 트랜잭션이다. 그러나 **민팅 작업을 담는 별도 구조를 만들지 않았다** — 전송 대기 상태는 기존의 `PAID` + `txHash` NULL 이고, 그것이 이미 `recoverUnsentCharges` 의 입력 계약이다.

| | 선택한 것 | 대안 |
|---|---|---|
| 작업 표현 | 기존 `PAID` + `txHash` NULL 을 그대로 쓴다 | 전송 작업 테이블을 새로 만든다 |
| 근거 | 357 이 *"전송 식별 정보·계정 nonce·서명 트랜잭션의 영속화와 재전송 방식을 **결정**한다"* 를 자기 완료 기준으로 갖는다. 356 이 그 모양을 먼저 정하면 357 이 그것을 다시 뜯는다 | — |

**즉 이 항목은 357 과 함께 완성된다.** 지금 상태로도 민팅은 즉시 나가고(전송 시작이 응답 뒤로만 옮겨졌다) 유실 시 복구 경로가 있다.

### 5-3. 남은 위험

| # | 위험 | 완화 | 잔여 |
|---|---|---|---|
| 1 | **FE 에 죽은 분기가 생긴다.** 충전 API 가 더는 502·422 를 내지 않으므로 [`ChargeConfirmPage.tsx:40`](../../../fe/src/features/point-charge/components/ChargeConfirmPage.tsx) 의 `UNCERTAIN` 분기와 [`mockChargeAdapter.ts`](../../../fe/src/features/point-charge/adapters/mockChargeAdapter.ts) 의 502 목이 발생하지 않는 경로가 된다 | 타입은 깨지지 않는다(DTO 가 이미 `nullable`). 354 §10-10 에 기록해 362 담당이 읽게 했다 | **FE 파일은 건드리지 않았다.** 정리는 362(이예준)의 몫이고, 그때까지 화면은 동작하지만 도달하지 않는 코드를 안고 있다 |
| 2 | **응답 뒤에 시작한 전송은 프로세스 종료를 견디지 못한다.** 그 사이 죽으면 `PAID` + `txHash` NULL 로 남는다 | 복구 루틴이 30분 뒤 재전송한다. `whenMintSendsSettled` 로 진행 중인 전송을 알 수는 있다 | **종료 훅에 연결하지 않았다** — 워커와 그 수명 관리는 357 의 것이다 |
| 3 | **미확정 건수 상한은 동시 요청에 정확하지 않다.** READ COMMITTED 에서 동시 트랜잭션 둘은 서로의 새 `PAID` 줄을 보지 못해 각자 통과할 수 있다 | **총액 상한은 정확하다** — `users` 행 잠금 뒤 조건이 재평가되므로 금액 기준 손실 상한은 지켜진다(검증 7이 실측) | 건수가 상한을 1~2건 넘길 수 있다. 손실은 총액 상한이 잡으므로 실질 피해가 없다고 판단했다 |
| 4 | **서버가 결제를 검증하지 않는다**(§3) | 모킹 PG 의 전제이고 `paymentId` UNIQUE 가 중복만 막는다 | **선지급이 이 위험의 무게를 키웠다** — 요청 하나로 즉시 베팅 가능한 포인트가 생긴다. 실제 PG 전환 시 ⓐ가 필수다 |
| 5 | `$executeRaw` 는 타입 검사 밖이다 (355 의 위험 1) | 이 티켓이 더한 조건(`id <> chargeId`)도 그 문장 안이다. e2e 가 실 DB 로 덮는다 | 컬럼명을 바꾸면 런타임에 깨진다 |

### 5-4. 후속 티켓에 넘기는 것

| 티켓 | 넘기는 것 |
|---|---|
| **357** | 요청 경로에서 떼어낸 전송. 교체 지점은 `startMint` 하나다. 대기 줄의 모양은 `PAID` + `txHash` NULL — `recoverUnsentCharges` 의 입력과 같다. **`CHARGE_REMINT_MAX_ATTEMPTS` 는 아직 없다** |
| **359** | `REFUND_REQUIRED:` 접두사 규칙과 그 운영 질의(§3). 요청 중 확실해진 실패 하나는 356 이 처리했으므로, 359 는 스케줄러가 나중에 발견하는 4종만 다루면 된다 |
| **360 · 361** | 두 가용액이 실제로 갈라진 상태. 접수 판정에 `availableForBet`, 인출 판정에 `availableForWithdraw` 를 쓴다 |
| **362** | `GET /api/v1/me/balance` 열 필드(354 §7-2 계약 그대로) · 충전 응답의 좌표가 `null` 이라는 사실 · **502·422 분기 정리**(위험 1) |
| **363** | 대표 시나리오의 첫 단계 *"Soft 1000 선지급"* 을 만드는 API 와 그 e2e. [`charge-soft-grant.e2e-spec.ts`](../../../be/test/charge-soft-grant.e2e-spec.ts) 의 동시성 케이스를 재사용할 수 있다 |

### 5-5. 정책 문서와 달랐던 점

| 항목 | 문서 | 실제 | 기록 |
|---|---|---|---|
| `failReason` 접두사 방향 | §5-1 과 §5-3 이 서로 다르다 | `REFUND_REQUIRED:` **접두사** + 사유 | 354 §10-8 |
| 건수 상한 집계 | *"미확정 충전 건수"* (자기 줄 포함 여부 미정) | 자기 줄 **제외** | 354 §10-9 |
| 충전 응답의 체인 좌표 | 규정 없음 | **항상 `null`** · 502·422 소멸 | 354 §10-10 |
| 환경변수 3종 | *"356 이 추가한다"* | **둘만** 추가. 세 번째는 읽는 코드가 359 에 있다 | §2-7 |
