# [S15P21A503-356] 검증 완료 충전의 포인트 선지급 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-356](https://ssafy.atlassian.net/browse/S15P21A503-356) — `[BE] 검증 완료 충전의 포인트 선지급 구현` |
| **브랜치** | `feature/S15P21A503-356-charge-soft-grant` |
| **담당** | 이정태 (BE) |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **정책 정본** | [`S15P21A503-354`](../../result/backend/S15P21A503-354-soft-hard-balance-policy.md) — 이 티켓이 읽어야 할 절은 **§5-2 · §5-3 · §7-1 · §7-2** |
| **선행 구현** | [`S15P21A503-355`](../../result/backend/S15P21A503-355-soft-hard-balance-ledger.md) 원장 모듈 (머지됨) · [`S15P21A503-358`](../../result/backend/S15P21A503-358-mint-finality-hard-balance.md) 확정 판정 (머지됨) |

### 티켓의 완료 기준

1. **체인 응답을 기다리지 않고** 선반영 결과를 반환한다
2. **재요청 · 동시 요청 · DB 실패에 중복 지급이 없다**
3. **검증 거절 시 Soft 를 지급하지 않는다**

### 티켓 본문이 추가로 요구한 것

- 충전 원장 · Soft 증가 · 비동기 민팅 작업을 **하나의 DB 트랜잭션**으로 기록한다
- **모킹 PG 와 실제 결제의 신뢰 범위를 구분**한다 (문서화 대상 — 정책 §5-2 가 356 에 넘긴 항목)
- 354 계약 이행: `GET /api/v1/me/balance` 전용 엔드포인트 · `GET /me` 의 `pointBalance` 의미 유지 · Soft 총액·미확정 건수 상한 초과 시 **지급하지 않고 실패로 기록**

> ⛔ **승인이 필요한 결정이 세 개 있다.** [Q1](#q1-비동기-민팅의-범위--가장-중요) · [Q2](#q2-미확정-건수-상한의-off-by-one) · [Q3](#q3-환경변수-3종-중-몇-개를-지금-추가할까). 특히 Q1 은 응답 필드의 의미가 달라지는 결정이다.

---

## 1. 왜 이 작업이 필요한가

### 지금은 결제가 끝나도 사용자에게 아무것도 생기지 않는다

`POST /api/v1/point-transactions/charges` 는 결제 검증 → 원장 줄(`PAID`) → 민팅 전송까지 하고 응답하지만, **잔액은 한 칸도 늘지 않는다.** 잔액이 느는 시점은 인덱서가 민팅 로그를 보고 최종 확정 판정까지 통과시킨 뒤(358)다. 로컬 Hardhat 은 즉시 채굴이라 체감이 없지만, 실제 체인에서는 `블록시간 × CHAIN_CONFIRMATIONS` 만큼 **사용자가 돈을 낸 뒤 빈 화면을 본다.**

355 가 그 공백을 메울 칸(`softBalance`)과 함수(`grantSoft`)를 만들어 두었다. **그런데 호출자가 없다.** 355 결과 문서 §4-3 위험 5 가 그것을 명시한다 — *"`grantSoft` · `clawbackSoft` 에 프로덕션 호출자가 없다."* 이 티켓이 그 호출자다.

### Soft 를 지급해도 인출이 열리지 않는 것이 이 설계의 핵심이다

결제 성공만으로 **Hard** 를 늘리면 민팅 실패 시 DB 잔액이 체인 `balanceOf` 를 앞질러, 사용자에게 보이는 포인트로 베팅하면 컨트랙트가 되돌린다. Soft 는 **베팅 접수·예약에만** 쓰이고 인출·온체인 전송에는 쓰이지 않으므로(정책 §0) 그 문제가 생기지 않는다.

### 두 값이 갈라지기 시작하는 지점이 바로 여기다

355 결과 문서 §1-5 가 *"이 MR 이후에도 `softBalance` 는 항상 0"* 이라고 적었다. 그래서 지금까지 가용 베팅액과 가용 인출액이 **같은 수로 붕괴**해 있었다. 이 티켓이 Soft 를 0 이 아니게 만드는 순간 둘이 갈라지고, **화면이 그 둘을 구별할 방법이 필요해진다** — 그것이 `GET /me/balance` 이고 362(FE)가 소비한다.

### 이 티켓이 다른 티켓에 주는 것

| 받는 쪽 | 무엇을 |
|---|---|
| **357** (이정태, 다음 내 티켓) | 요청 경로에서 떼어낸 민팅 전송. 대기 줄의 모양(`PAID` + `txHash` NULL)이 워커의 입력이다 |
| **359** (이정태) | 한도 초과·확실 실패로 `FAILED` + `REFUND_REQUIRED:` 가 된 줄. 나머지 4종 분류(정책 §5-1 ②③④⑤)는 359 의 몫 |
| **362** (이예준, FE) | `GET /api/v1/me/balance` 열 개 필드 (354 §7-2 계약 그대로) |
| **363** (이예준, 통합 검증) | 대표 시나리오의 첫 단계 — *"Soft 1000 선지급"* 을 실제로 만드는 API |

---

## 2. 현재 상태 — 코드로 확인한 것

### 2-1. 있는 것

| 있는 것 | 위치 | 이 티켓에서의 의미 |
|---|---|---|
| `grantSoft(tx, userId, chargeId, amount, limits)` | [`balance/ledger.ts`](../../../be/src/balance/ledger.ts) | **호출자만 붙이면 된다.** 한도 판정까지 한 문장 안에 있다 |
| `clawbackSoft(tx, userId, chargeId)` | 같은 파일 | 확실 실패 경로에서 부른다 ([§4-3](#4-3-확실-실패-경로에-soft-회수를-붙인다)) |
| `availableForBet` · `availableForWithdraw` · `BALANCE_SELECT` | 같은 파일 | `GET /me/balance` 가 그대로 쓴다. 계산을 새로 쓰지 않는다 |
| 충전 API 3종 | [`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) | `createCharge` · `getCharge` · `recoverUnsentCharges` |
| `paymentId` UNIQUE → 409 | 같은 파일 `insertCharge` | **완료 기준 2 의 "재요청" 은 이미 충족돼 있다** |
| `amount > MAX_BIGINT` → 400 | 같은 파일 | 금액 범위 검증 (S15P21A503-306) |
| `FAIL_LEDGER_ON` 분류 | 같은 파일 | 전송 실패 중 `FAILED` 로 확정할 둘(`REVERTED` · `INSUFFICIENT_GAS_FUNDS`) |
| `GET /me` 의 `pointBalance` | [`users.service.ts`](../../../be/src/modules/users/users.service.ts) | 이미 `availableForBet` 파생이다. **주석이 이미 "`/me/balance` 는 356 이 붙인다" 고 적어 두었다** |
| `@Controller('me')` | [`users.controller.ts`](../../../be/src/modules/users/users.controller.ts) | `GET /me/balance` 가 들어갈 자리 |
| 확정 판정 스케줄러 | [`mint-finality.service.ts`](../../../be/src/indexer/mint-finality.service.ts) | `PAID` + 좌표 3칸이 채워진 줄을 집어 `confirmToHard` 를 부른다 (358) |
| 미전송 충전 복구 | 같은 서비스의 `recoverUnsentCharges` + [`charge-recovery.scheduler.ts`](../../../be/src/modules/point-transactions/charge-recovery.scheduler.ts) | `PAID` + `txHash` NULL + `CHARGE_REMINT_AFTER_MINUTES` 경과 건을 재전송 |
| 충전 e2e 30건 | [`point-charge.e2e-spec.ts`](../../../be/test/point-charge.e2e-spec.ts) | **일부가 이 티켓 때문에 거짓이 된다** ([§2-3](#2-3-이-티켓-때문에-거짓이-되는-단정)) |

### 2-2. 없는 것

| 없는 것 | 결과 |
|---|---|
| `grantSoft` 의 프로덕션 호출자 | `softBalance` 가 항상 0 이고 선반영이 존재하지 않는다 |
| 한도 환경변수 (`SOFT_BALANCE_MAX_PER_USER` · `SOFT_PENDING_MAX_COUNT`) | 한도값의 출처가 없다. `grantSoft` 는 값을 **호출자에게 받는다** |
| `GET /api/v1/me/balance` | 화면이 가용 베팅액과 가용 인출액을 구별할 수 없다 |
| 요청 경로의 비동기화 | `createCharge` 가 `await this.adminTx.mint(...)` 로 **체인 왕복을 기다린다** |
| 확실 실패 시 Soft 회수 | (지금은 Soft 가 없어서 문제가 없다. 이 티켓이 Soft 를 만들면 생기는 구멍) |

### 2-3. 이 티켓 때문에 거짓이 되는 단정

| 위치 | 지금 단정하는 것 | 왜 거짓이 되나 |
|---|---|---|
| [`point-charge.e2e-spec.ts:282`](../../../be/test/point-charge.e2e-spec.ts) *"결제 성공만으로는 잔액이 늘지 않는다"* | `hardBalance == 0` 확인 | Hard 는 여전히 0 이지만 **Soft 가 늘고 `pointBalance` 응답이 커진다.** 단정을 "Hard 는 안 늘고 Soft 가 는다" 로 바꾼다 |
| 같은 파일 `:246` *"트랜잭션 해시를 원장에 남긴다"* | 응답 `txHash` 가 `0x…64` | Q1-(a) 를 고르면 **응답 시점에는 아직 없다.** DB 에 곧 남는 것은 그대로다 |
| [`api_convention.md` §6-4](../../api_convention.md) *"베팅 접수 즉시 차감(선반영)하므로 인출 가능액이 `pointBalance` 와 같다"* | — | Soft 가 생기는 순간 두 값이 갈라진다. **355 결과 문서 §4-4 가 이 문단 수정을 356 에 넘겼다** |
| [`create-charge.response.dto.ts`](../../../be/src/modules/point-transactions/dto/create-charge.response.dto.ts) *"⚠️ 선지급(356)이 들어오면 이 문단이 바뀐다"* | — | 그 문단을 지금 바꾼다 |
| [`mock-payment.ts`](../../../packages/shared/src/mock-payment.ts) 의 표 *"`SUCCESS` → 민팅 전송"* | — | 전송 시점이 요청 경로 밖으로 나간다 |

---

## 3. 무엇을 할 것인가 — 흐름부터

### 3-1. 바뀌는 순서

```text
지금
  ① INSERT point_transactions (PAID)
  ② await adminTx.mint(지갑, 금액)        ← 체인 왕복을 기다린다
  ③ UPDATE chainId · txHash
  ④ 응답 (txHash 포함)
        ⋯ 채굴 · 인덱서 · 확정 판정 ⋯
  ⑤ COMPLETED + Hard 증가

이후
  ┌─ 한 트랜잭션 ─────────────────────────┐
  │ ① INSERT point_transactions (PAID)     │
  │ ② grantSoft — Soft 증가 · 한도 판정     │
  │    한도 초과면 → FAILED + REFUND_REQUIRED
  └───────────────────────────────────────┘
  ③ 응답 — **체인을 기다리지 않는다**
        ⋯ 민팅 전송 (Q1) ⋯
  ④ UPDATE chainId · txHash
        ⋯ 채굴 · 인덱서 · 확정 판정 ⋯
  ⑤ COMPLETED + Soft → Hard 전환 (358 이 이미 함)
```

**①과 ②가 한 트랜잭션인 것이 완료 기준 2 의 "DB 실패에 중복 지급이 없다" 다.** 둘이 갈라지면 원장 줄은 있는데 Soft 가 없거나(사용자 손해), Soft 는 있는데 원장 줄이 없어(정본 없는 잔액) I3 가 깨진다.

### 3-2. 한도 초과는 **롤백하지 않는다**

한도 초과 시 트랜잭션을 되감으면 원장 줄까지 사라진다. 그러면 **결제는 승인됐는데 아무 기록이 없고**, 사용자가 같은 `paymentId` 로 다시 보내면 이번엔 통과할 수도 있다(그 사이 확정이 진행됐다면). 정책 §5-3 이 정한 처방은 롤백이 아니다.

```text
grantSoft 가 ok:false →  같은 트랜잭션 안에서
                         status = FAILED
                         failReason = '<사유>: 선지급 한도를 초과했습니다. REFUND_REQUIRED'
                         민팅을 보내지 않는다
                         응답은 201 + status FAILED   (결제 거절 경로와 같은 모양)
```

**왜 201 인가**: 결제는 이미 승인된 뒤 API 가 호출된다. 4xx 로 돌려주면 화면이 에러 봉투에서 `id` 를 꺼내야 하고, "결제는 됐는데 요청이 실패했다" 라는 모순된 화면이 된다. 기존 결제 거절(`REJECTED`) 경로가 이미 201 + `FAILED` 다 — 같은 모양을 유지한다.

**`REFUND_REQUIRED:` 접두사가 아니라 접미사인 이유**: 정책 §5-2 의 운영 질의는 `fail_reason LIKE 'REFUND_REQUIRED:%'` 다. 그런데 어느 한도가 걸렸는지도 남아야 한다. **접두사 규칙을 지키고 사유를 뒤에 붙인다** — `REFUND_REQUIRED: SOFT_LIMIT_EXCEEDED 선지급 한도를 초과했습니다.` 형태. (기존 `REMINT_FAILED: …` 와 같은 관용구다.)

### 3-3. `GET /api/v1/me/balance`

354 §7-2 의 응답 본문을 그대로 낸다. 열 개 필드, 금액은 전부 문자열, 건수만 숫자.

```jsonc
{
  "pointBalance": "1700",          // = availableForBet. 기존 필드명 유지
  "softBalance": "1000",
  "hardBalance": "1000",
  "softReserved": "300",
  "hardReserved": "0",
  "availableForBet": "1700",
  "availableForWithdraw": "1000",
  "softLimit": "100000",
  "softPendingCount": 1,
  "softPendingLimit": 5
}
```

- **전용 엔드포인트인 이유는 폴링이다.** 확정을 기다리는 동안 화면이 잔액을 주기적으로 다시 읽는데, `GET /me` 는 이메일·전화번호·주소를 함께 실어 보낸다 — **개인정보를 몇 초마다 다시 내보내게 된다**
- **정본은 하나다.** `GET /me` 와 `GET /me/balance` 는 같은 서비스 메서드를 호출해 같은 수를 만든다. `pointBalance` 계산을 두 벌 쓰지 않는다
- `softPendingCount` 는 그 사용자의 `CHARGE` + `PAID` 줄 수다. 한도 안내용이고, FE 가 결제 자체를 시작하지 않게 하는 **1차 방어**다(정책 §5-3)
- **`users` 모듈에 둔다.** 네 칸이 `users` 테이블에 있고 `@Controller('me')` 가 거기 있으며 `availableForBet` 파생도 이미 그 파일에 있다. 새 모듈을 만들지 않는다

---

## 4. 무엇을 할 것인가 — 파일 단위

### 4-1. 새로 만드는 것

| 파일 | 내용 |
|---|---|
| `be/src/modules/users/dto/my-balance.response.dto.ts` | `GET /me/balance` 응답 DTO (열 필드). 각 필드에 *"어디에 쓸 수 있는 돈인지"* 를 적는다 |
| `be/test/charge-soft-grant.e2e-spec.ts` | 선지급 · 한도 초과 · 동시 요청 · `GET /me/balance` 종단 검증 |

### 4-2. 고치는 것

| 파일 | 무엇을 |
|---|---|
| [`common/config/env.schema.ts`](../../../be/src/common/config/env.schema.ts) | `SOFT_BALANCE_MAX_PER_USER` · `SOFT_PENDING_MAX_COUNT` 추가 ([Q3](#q3-환경변수-3종-중-몇-개를-지금-추가할까)) |
| `be/.env.example` · `be/test/setup-env.ts` | 위 두 값 |
| [`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) | `createCharge` 를 트랜잭션으로 묶고 `grantSoft` 호출 · 한도 초과 처리 · 민팅 전송 비동기화(Q1) · 확실 실패에 `clawbackSoft` |
| [`dto/create-charge.response.dto.ts`](../../../be/src/modules/point-transactions/dto/create-charge.response.dto.ts) | *"잔액이 없다"* 문단을 선반영 기준으로 고친다. Q1-(a) 면 `chainId`·`txHash` 설명도 |
| [`users.service.ts`](../../../be/src/modules/users/users.service.ts) | `getMyBalance` 추가 · `getMyProfile` 이 같은 파생을 공유하게 정리 · `ConfigService` 주입 |
| [`users.controller.ts`](../../../be/src/modules/users/users.controller.ts) | `@Get('balance')` |
| `be/src/modules/users/users.module.ts` | 필요 시 `ConfigModule` (전역이면 불필요 — 확인 후 결정) |
| [`balance/ledger.ts`](../../../be/src/balance/ledger.ts) | `grantSoft` 의 건수 조건 한 줄 ([Q2](#q2-미확정-건수-상한의-off-by-one)) |
| [`point-transactions.service.spec.ts`](../../../be/src/modules/point-transactions/point-transactions.service.spec.ts) | 트랜잭션·`grantSoft`·비동기 전송에 맞춰 목 조정 |
| [`users.service.spec.ts`](../../../be/src/modules/users/users.service.spec.ts) | `getMyBalance` 단위 스펙 |
| [`point-charge.e2e-spec.ts`](../../../be/test/point-charge.e2e-spec.ts) | §2-3 의 거짓이 된 단정 수정 |
| [`my-profile.e2e-spec.ts`](../../../be/test/my-profile.e2e-spec.ts) | `pointBalance` 가 Soft 를 포함하는지 (필요 시) |
| [`docs/api_convention.md`](../../api_convention.md) §6-4 | *"잔액은 하나다"* → 두 값이 갈라진다. `GET /me/balance` 를 정본으로 적는다 |
| [`packages/shared/src/mock-payment.ts`](../../../packages/shared/src/mock-payment.ts) | 표의 *"민팅 전송"* 시점 · 선지급 한 줄 |

### 4-3. 확실 실패 경로에 Soft 회수를 붙인다

**이건 이 티켓이 만드는 구멍을 이 티켓이 막는 것이다.** 지금 `toSendError` 는 `REVERTED` · `INSUFFICIENT_GAS_FUNDS` 에서 원장 줄을 `FAILED` 로 확정한다. Soft 를 지급하기 시작하면, 그 자리에서 회수하지 않으면 **`FAILED` 인데 Soft 가 남아** 있는 줄이 생긴다 — I3(`softBalance = Σ softGranted`)가 깨지고, 사용자는 결제도 실패했는데 베팅 가능액이 부풀어 있다.

정책 §5-1 ①의 처방이 그것이다 — *"Soft 회수 · LIFO 해제 · `FAILED` + `REFUND_REQUIRED:`"*. `clawbackSoft` 한 번이 회수와 LIFO 해제를 함께 한다.

> **359 의 영역을 침범하지 않는다.** 359 는 **스케줄러가 나중에 발견하는** 4종(미전송 · 결과 불명 · 확정 실패 · 재조직)을 다룬다. 이 티켓이 붙이는 것은 **요청 처리 중 그 자리에서 확실해진 실패** 하나뿐이고, 그 지점은 이미 이 파일에 있다.

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 선지급 | 충전 201 직후 `softBalance == amount` · `softGranted == amount` · `hardBalance == 0` (e2e) |
| 2 | 체인 응답 대기 없음 (완료 기준 1) | 어댑터 `mint` 를 지연시켜도 응답이 먼저 돌아온다 — 목에 지연을 주고 응답 시각을 잰다 (단위 스펙) |
| 3 | 재요청 (완료 기준 2) | 같은 `paymentId` 두 번 → 409, 줄 하나, **Soft 도 한 번만** (e2e) |
| 4 | 동시 요청 (완료 기준 2) | 다른 `paymentId` 로 동시 2건 → Soft 합이 정확히 두 건 합. 한도 근처에서 동시 2건 → 총액 상한을 넘지 않는다 (e2e) |
| 5 | DB 실패 (완료 기준 2) | `grantSoft` 가 던지도록 목을 세우면 원장 줄이 남지 않는다 (트랜잭션 롤백, 단위 스펙) |
| 6 | 검증 거절 (완료 기준 3) | `REJECTED` → Soft 0 · `PAID` 줄 없음 · 민팅 호출 없음 (e2e, 기존 케이스 확장) |
| 7 | 한도 초과 | 총액·건수 각각 → `FAILED` + `REFUND_REQUIRED:` · Soft 0 · **민팅 호출 없음** (e2e) |
| 8 | 확실 실패 회수 | `mint` 가 `REVERTED` → `FAILED` + Soft 0 + 예약 해제 (단위 스펙 + 실 DB) |
| 9 | `GET /me/balance` | 열 필드 · 전부 문자열(건수 제외) · 401 · `GET /me` 의 `pointBalance` 와 **같은 수** (e2e) |
| 10 | 가용 인출액이 Soft 를 포함하지 않는다 | Soft 만 있는 사용자의 `availableForWithdraw == "0"`, 인출 접수 422 (e2e) |
| 11 | 회계 불변식 | 각 시나리오 끝에 I1~I5 · I9 검사 — [`balance-ledger.integration-spec.ts`](../../../be/test/balance-ledger.integration-spec.ts) 의 헬퍼 재사용 |
| 12 | 회귀 | `npx jest` (단위) · `npx jest --config test/jest-e2e.json` (e2e) 전부 |
| 13 | 경계 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** · `pnpm depcruise` |

**음성 시험(가드가 실제로 잡는지)**: ① `grantSoft` 호출을 지우면 1·9 가 실패하는가 ② 트랜잭션을 벗기면 5 가 실패하는가 ③ `clawbackSoft` 를 지우면 8 이 실패하는가.

---

## 6. 하지 않을 것

| 하지 않는 것 | 누구 것인가 |
|---|---|
| 민팅 전송 **워커** · 서명 트랜잭션·계정 nonce 영속화 · 재전송 정책 | **357**. 이 티켓은 요청 경로에서 전송을 떼어내는 데까지만 한다 |
| 미전송 · 결과 불명 · 확정 실패 · 재조직의 **스케줄러 판별과 복구** | **359**. `CHARGE_REMINT_MAX_ATTEMPTS` 도 그쪽이다 |
| 베팅 접수의 Hard 우선 예약 · 릴레이어 · 베팅 인덱서 | **360** (이예준) |
| 인출의 Hard 예약 (`withdrawals.service.ts`) | **361** (이예준). 이 티켓은 인출 파일을 **읽기만** 한다 |
| FE 화면 · 잔액 표시 · 폴링 | **362** (이예준) |
| 통합 시나리오 · 재조직 · 지연 실측 | **363** (이예준) |
| 실제 PG 연동 · 자동 환불 실행 | 범위 밖. 모킹 PG 에는 환불을 요청할 상대가 없다 — **상태만 남긴다**(정책 §5-2) |
| `users.pointBalance` 나 스키마 변경 | 355 가 끝냈다. 이 티켓은 스키마를 건드리지 않는다 |
| Soft 총액의 전역 스위치 | 정책 §5-4 가 사용자별 상한으로 대체하기로 확정했다 |

---

## 7. 열린 질문

> ✅ **2026-09-09 확정** — Q1 = **(a) 커밋 후 전송, 기다리지 않음** · Q2 = **(A) 카운트에서 자기 줄 제외** · Q3 = **두 개만 · 기본값 있음**.
> Q4 는 권고대로 **BE 에만 둔다** (공유 패키지에 올리지 않는다). 각 항목의 근거는 아래 그대로 남긴다.

### Q1. 비동기 민팅의 범위 — **가장 중요**

완료 기준 1(*"체인 응답 대기 없이 선반영 결과를 반환"*)은 지금의 `await this.adminTx.mint(...)` 와 정면으로 어긋난다. 그런데 **전송 워커는 357 이다.** 그 사이를 어떻게 둘까.

| | 방식 | 민팅 지연 | 응답 `txHash` | 위험 |
|---|---|---|---|---|
| **(a) 권고** | 트랜잭션 커밋 후 전송을 **기다리지 않고** 시작한다. 성공하면 `recordSentTx` 가 해시를 남기고, 확실 실패면 `FAILED` + `clawbackSoft` | 없음 (지금과 같다) | **항상 `null`** → 화면은 `GET /charges/:id` 로 읽는다 | 프로세스가 그 사이 죽으면 `PAID` + `txHash` NULL 로 남고, 복구 루틴이 `CHARGE_REMINT_AFTER_MINUTES`(30분) 후 집는다. **357 이 이 창을 닫는다** |
| (b) | 전송을 요청 경로에서 **완전히** 제거하고 대기 줄만 남긴다 | **최대 30분** (복구 루틴 임계값) | 항상 `null` | 357 머지 전까지 충전이 사실상 멈춘다. 로컬 시연 불가 |
| (c) | 현행 동기 전송 유지 + `grantSoft` 만 얹는다 | 없음 | 지금처럼 채워진다 | **완료 기준 1 을 못 채운다.** 실제 체인에서 응답이 블록 시간만큼 늦다 |

**(a) 를 권고한다.** 완료 기준 1 을 채우면서 민팅 지연을 만들지 않고, 357 이 교체할 지점이 한 곳(전송 시작)으로 좁다. 대가는 **응답에서 `txHash` 가 사라지는 것**이고, 이건 FE 계약 변화라 362 담당(이예준)과 확인이 필요하다 — DTO 는 이미 `nullable` 로 선언돼 있고 *"해시 기록에 실패하면 `null` 일 수 있다"* 고 적혀 있어 타입은 깨지지 않는다.

> (a) 를 고르면 `point-charge.e2e-spec.ts` 의 *"트랜잭션 해시를 원장에 남긴다"* 케이스는 **응답이 아니라 DB 를 폴링해** 확인하는 형태로 바뀐다.

### Q2. 미확정 건수 상한의 off-by-one

`grantSoft` 는 `PAID` 충전 줄 수를 세어 `count < pendingMax` 를 본다. 그런데 이 티켓은 **줄을 `PAID` 로 넣은 다음** 같은 트랜잭션에서 `grantSoft` 를 부르므로 **자기 자신이 세어진다.** `SOFT_PENDING_MAX_COUNT=5` 로 두면 실제 허용치는 **4건**이다.

| | 방식 | 영향 |
|---|---|---|
| **(A) 권고** | `grantSoft` 의 카운트에서 자기 줄을 제외한다 — `AND "id" <> ${chargeId}` | 함수 계약이 **호출 순서와 무관**해진다. 355 통합 스펙 2건은 그대로 통과한다 (그 스펙은 `pendingMax` 를 1·100 으로 두어 두 해석이 같은 결과를 낸다) |
| (B) | 조건을 `<= ${pendingMax}` 로 바꾼다 | 한 글자. 다만 *"자기를 포함해 상한 이하"* 라는 읽기가 필요하고, 줄이 아직 `PAID` 가 아닌 호출자에게는 다시 어긋난다 |
| (C) | 356 이 `pendingMax: 설정값 + 1` 을 넘긴다 | 코드에 함정을 남긴다. 다음 사람이 반드시 걸린다 |

**(A) 를 권고한다.** [`ledger.ts`](../../../be/src/balance/ledger.ts) 는 355(같은 담당)의 파일이므로 파트 경계 문제는 없지만, **정책 §7-1 의 함수 계약을 건드리는 변경**이라 확인을 받는다.

### Q3. 환경변수 3종 중 몇 개를 지금 추가할까

355 결과 문서 §4-4 는 *"환경변수 3종(354 §5-3)을 356 이 추가한다"* 로 넘겼다. 그런데 세 번째(`CHARGE_REMINT_MAX_ATTEMPTS`)를 **읽는 코드가 이 티켓에 없다** — 재전송 시도 횟수 상한은 359 의 복구 루틴이 쓰고, 시도 횟수를 담을 컬럼도 아직 없다.

- **(권고) 두 개만 추가한다** — `SOFT_BALANCE_MAX_PER_USER` · `SOFT_PENDING_MAX_COUNT`. 읽는 코드 없는 설정은 *"이미 동작한다"* 는 오해를 만든다(CLAUDE.md 2-2)
- (대안) 세 개 다 추가하고 세 번째에 *"359 가 읽는다"* 주석을 단다

로컬 제안값은 정책 §5-3 그대로 `100000` · `5` 다. **기본값을 둘까 필수로 할까**도 함께 결정한다 — 권고는 **기본값을 두는 것**이다. 틀려도 조용한 오작동이 아니라 명시적 거절(`FAILED` + 사유)로 드러나기 때문이다. (`CHARGE_REMINT_AFTER_MINUTES` 가 기본값을 두지 않은 이유는 그쪽이 이중 지급으로 이어지기 때문이다.)

### Q4. `GET /me/balance` 의 필드를 `@app/shared` 에 올릴까

FE 가 소비하므로 응답 타입을 공유 패키지로 올릴 수 있다. 다만 **지금 저장소의 관례는 응답 DTO 를 공유하지 않는 것**이다 — `@app/shared` 는 상태 유니온·EIP-712·해시 같은 *"양쪽이 같은 값을 계산해야 하는 것"* 만 담고, 응답 DTO 는 BE 에만 있다(`api_convention.md` §9). **관례대로 BE 에만 두는 것을 권고**하고, 필요하면 362 가 FE 쪽 타입을 자기 파일에 적는다.

---

## 8. 정책 문서와 다르게 갈 가능성

| 항목 | 정책 문서 | 이 계획 |
|---|---|---|
| `failReason` 접두사 | §5-1 은 `REFUND_REQUIRED:`, §5-3 은 `SOFT_LIMIT_EXCEEDED: … REFUND_REQUIRED` | **접두사를 `REFUND_REQUIRED:` 로 통일**하고 사유를 뒤에 붙인다. §5-2 의 운영 질의(`LIKE 'REFUND_REQUIRED:%'`)가 정본이므로 그쪽을 따른다 |
| 건수 상한의 판정 기준 | §5-3 *"미확정 충전 건수 상한"* | Q2-(A) 를 고르면 *"이 건을 포함해 상한 이하"* 로 명확해진다 |

둘 다 정책의 **의도**는 그대로다. 확정되면 354 문서 §10(정정 사항)에 한 줄 남긴다.
