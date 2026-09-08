# [S15P21A503-199] 포인트 인출 API와 소각 확정 처리 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-199](https://ssafy.atlassian.net/browse/S15P21A503-199) — `[BE] 포인트 인출 API와 소각 확정 처리 구현` |
| **상위 에픽** | [S15P21A503-97](https://ssafy.atlassian.net/browse/S15P21A503-97) `[DEV] 1.8 사용자는 포인트를 인출한다. (모킹)` |
| **브랜치** | `feature/S15P21A503-199-point-withdrawal-api` (develop `fdbd793` 기준) |
| **계획서** | [S15P21A503-199-point-withdrawal-api.md](../../plan/backend/S15P21A503-199-point-withdrawal-api.md) |

> **한 줄 결과** — 사용자가 서명한 인출을 접수 즉시 차감하고 온체인 `withdrawFor` 로 개별 전송하며, 온체인 `Withdrawn` 로그로 지급 완료를 확정한다. **마이그레이션 없이** 엔드포인트 4개와 핸들러 1개를 더했다. 이로써 **충전 → 베팅 → 정산 → 수령 → 인출**로 돈의 순환이 닫혔다.

완료 기준 6개를 모두 채웠다. 범위 밖으로 남긴 것은 §5에 적었다.

---

## §0 개념 정리 — 이 문서에 계속 나오는 것들

| 말 | 뜻 |
|---|---|
| **표시 잔액** | `users.pointBalance`. 화면에 보여주는 값이고, **원본은 체인의 `balanceOf`** 다 |
| **원장 줄** | `point_transactions` 의 한 행. `direction` 이 `CHARGE`(충전) / `WITHDRAW`(인출)로 갈린다 |
| **논스(nonce)** | 서명 재사용을 막는 임의의 큰 정수. 순서가 없고, 컨트랙트가 비트맵으로 "이미 썼나"만 본다. **트랜잭션 순번(계정 논스)과 다른 것이다** |
| **릴레이어** | 사용자 대신 트랜잭션을 보내고 가스를 대납하는 서비스 지갑. 인출은 이 지갑으로만 보낼 수 있다 |
| **프로젝션 / 핸들러** | 온체인 로그를 읽어 우리 DB 를 갱신하는 코드. `indexer/handlers/` 에 있다 |
| **멱등성** | 같은 로그가 두 번 들어와도 결과가 한 번 처리한 것과 같은 성질. 인덱서 재시작·`replay` 때문에 **필수다** |

### 인출이 충전과 반대인 지점

이 티켓의 거의 모든 판단이 여기서 나온다.

```
충전:  결제(오프체인)  →  mint(온체인)   →  확정에서 잔액 ↑     체인이 돈을 만든다
인출:  접수에서 잔액 ↓  →  burn(온체인)  →  확정은 상태만 전환   체인이 돈을 없앤다
```

---

## §1 구조 — 무엇이 어디에 생겼나

### 1-1. 파일

```
be/src/
├── modules/point-transactions/               ← 기존 모듈. 새 폴더를 만들지 않았다
│   ├── withdrawals.service.ts          [신규]        발급·접수·차감·복구·조회
│   ├── withdrawals.service.spec.ts     [신규]        단위 테스트 24개
│   ├── withdrawal-recovery.scheduler.ts [신규]       미전송 인출 복구 폴링
│   ├── withdraw-signature.ts           [신규]        EIP-712 조립 · 서명자 복원
│   ├── withdrawals.controller.ts       [신규]        POST .../withdrawals[/intents]
│   ├── my-withdrawals.controller.ts    [신규]        GET /me/withdrawals[/{id}]
│   ├── point-transactions.module.ts    [수정]        RelayerTxModule + 컨트롤러 2 · 서비스 1
│   └── dto/                            [신규 7개]
│
├── indexer/handlers/
│   ├── withdraw.ts                     [신규]        handleWithdrawn
│   ├── withdraw.spec.ts                [신규]        단위 테스트 7개
│   ├── args.ts                         [수정]        parseWithdrawn
│   ├── index.ts                        [수정]        HANDLERS 에 Withdrawn 등록
│   └── transfer.ts                     [수정]        소각 분기를 "여기서 안 한다" 주석으로
│
├── clients/chain/
│   ├── relayer-tx.port.ts              [수정]        WithdrawParam + withdrawFor()
│   ├── chain.port.ts                   [수정]        isNonceUsed() — 복구 판별용
│   └── adapters/{rpc,mock}-{relayer-tx,chain}.adapter.ts  [수정]
│
├── common/config/env.schema.ts         [수정]        WITHDRAW_RECOVER_* 2종 (기본값 있음)
├── common/errors/codes.ts              [수정]        WITHDRAW_* 3종
└── modules/claims/claims.service.spec.ts [수정]      포트가 넓어져 테스트 더블 보강

be/test/
├── withdrawal.e2e-spec.ts              [신규]        e2e 18개 (실 DB)
└── rpc-withdrawal.integration-spec.ts  [신규]        실 체인 통합 8개 (opt-in)
```

**마이그레이션이 없다.** 새 환경변수 둘은 **기본값이 있어** 팀원 로컬 `.env` 를 고치지 않아도 부팅된다(§2-8).

 `point_transactions` 에 `signature`·`nonce`·`deadline` 칸이 이미 있었다 — ERD 가 *"WITHDRAW(burn) 한정"* 이라고 주석까지 달아 비워 둔 자리다.

**FE 는 건드리지 않았다.** 인출 화면이 아직 없다.

### 1-2. 엔드포인트

| | 경로 | 코드 | 하는 일 |
|---|---|---|---|
| 서명 발급 | `POST /api/v1/point-transactions/withdrawals/intents` | 200 | EIP-712 문서를 만들어 준다. **아무것도 저장하지 않는다** |
| 접수 + 전송 | `POST /api/v1/point-transactions/withdrawals` | 201 | 서명 검증 → 차감 + 원장 줄 → 개별 전송 |
| 내역 목록 | `GET /api/v1/me/withdrawals` | 200 | 신청 최신순 페이지 |
| 단건 (폴링) | `GET /api/v1/me/withdrawals/{id}` | 200 | 확정 여부를 지켜보는 자리 |

### 1-3. 전체 흐름

```
① POST .../withdrawals/intents  { amount }
     ├ 금액 범위 검사 · 잔액 빠른 실패        ← 헛서명 방지. 저장 없음, 잔액 그대로
     └ 200  EIP-712 Withdraw 문서
                    ↓  지갑 eth_signTypedData_v4
② POST .../withdrawals  { amount, nonce, deadline, signature }
     ├ deadline 만료 검사                     → 400
     ├ 서명자 == 바인딩 지갑                  → 400 SIGNATURE_INVALID
     ├ [한 트랜잭션] 조건부 차감 + 원장 줄 INSERT(REQUESTED)
     │      차감 0건 → 422, 롤백(줄도 안 남는다)
     ├ relayerTx.withdrawFor(...)             ← 배치 아님. 개별 전송
     │      실패 → §2-3 표대로 복구 또는 유지
     ├ UPDATE chainId · txHash                ← 실패를 삼킨다
     └ 201  { id, status: REQUESTED, amount, chainId, txHash }
                    ⋯ 채굴 ⋯
③ 인덱서: Withdrawn(user, amount, nonce)
     ├ 논스로 원장 줄을 정확히 짚어 COMPLETED + 온체인 좌표 4종
     └ 🔴 잔액은 건드리지 않는다 (②에서 이미 깎았다)
④ GET /me/withdrawals[/{id}]

⑤ (주기 폴링) 전송 성패가 불명한 채 오래 남은 줄
     ├ 컨트랙트에 isNonceUsed 조회
     ├ 안 쓰였다 → 차감 되돌리고 FAILED
     └ 쓰였다   → 손대지 않는다 (인덱서가 밀린 것)
```

### 1-4. 상태 전이

| 원장 `status` | 언제 | 표시 잔액 | 쓰는 주체 |
|---|---|---|---|
| `REQUESTED` | 접수 성공 | **차감됨** | API |
| `COMPLETED` | `Withdrawn` 로그 도착 | 그대로 | 인덱서 |
| `FAILED` | 전송이 확실히 실패 | **복구됨** | API |
| `REQUESTED` 잔류 | 전송 성패 불명 | 차감된 채 | 복구 루틴이 판별해 `FAILED` 또는 유지 (§2-8) |

`BURNED` 는 저장하지 않는다 — §2-4.

---

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 확정 근거로 `Withdrawn` 을 골랐다 (`indexer/handlers/withdraw.ts`)

`withdrawFor` 한 번이 로그를 **둘** 남긴다.

```
withdrawFor()
  ├── burnFrom()  →  Transfer(account → 0x0, amount)     PointToken (ERC-20 표준 의무)
  └── emit           Withdrawn(account, amount, nonce)   PredictionMarket (우리 도메인)
```

둘 다 이미 인덱서 감시 대상이었고 `Transfer` 는 **이미 핸들러가 받고 있었다.** 양쪽에서 처리하면 같은 인출이 두 번 반영된다.

| | `Withdrawn` | `Transfer(→0x0)` |
|---|---|---|
| 원장 줄을 찾는 열쇠 | **`nonce`** — 요청 하나를 정확히 가리킨다 | `(user, amount)` — FIFO 추측 |
| 같은 금액 인출 2건이 동시에 떠 있으면 | 구분된다 | **구분 못 한다** |

민팅 확정이 금액 FIFO 매칭을 쓴 것은 **다른 열쇠가 없어서**였다(충전에는 서명이 없어 논스도 없다). 인출에는 논스가 있다.

이건 새 규칙이 아니라 **이미 서 있던 규칙의 적용**이다 — `transfer.ts` 는 원래부터 *"마켓 ↔ 사용자 간 전송은 개별 도메인 핸들러가 처리하므로 통과"* 였다. 도메인 이벤트가 있으면 그쪽이 임자고, 없을 때만(= 민팅) `Transfer` 가 임자다.

그래서 `transfer.ts` 의 빈 스텁(`// 소각(인출 확정) 처리 진입점`)은 **채우지 않고 이유를 적은 주석으로 바꿨다.** 그대로 두면 다음 사람이 선의로 채워 넣어 잔액이 두 번 깎인다.

### 2-2. 🔴 확정 핸들러가 잔액을 건드리지 않는다

이 티켓에서 가장 넣기 쉬운 버그다. 충전 확정(`confirmMint`)은 그 자리에서 `increment` 하므로, 구조를 뒤집어 `decrement` 를 쓰고 싶어진다. 그러면 **접수 + 확정으로 두 번 깎인다.**

```ts
// withdraw.ts — 판단과 쓰기가 한 문장이다. 잔액 문장이 아예 없다.
const marked = await tx.pointTransaction.updateMany({
  where: { userId: user.id, direction: WITHDRAW, nonce: args.nonce, status: REQUESTED },
  data: { status: COMPLETED, chainId, txHash, logIndex, blockNumber },
});
if (marked.count === 0) return;          // 이미 반영됨 → 멱등
```

`status = REQUESTED` 조건이 **멱등 자물쇠**다. 읽고 → 판단하고 → 쓰면 재시작·`replay` 때 그 사이에 두 번째 처리가 끼어든다. 수령 핸들러가 `claimedAt IS NULL` 로 같은 일을 한다.

`amount` 를 조건에 넣지 않았다. 짝은 논스 하나로 정해지고, 금액까지 걸면 값이 어긋났을 때 **조용히 0건이 되어** 불일치 경고가 영영 안 찍힌다. 대신 반영 뒤에 대조해 어긋나면 `logger.error` 만 남기고 진행한다 — 체인에서 이미 태운 것을 되돌릴 수는 없다.

### 2-3. 실패 복구는 "안 갔음이 확실할 때"만 (`withdrawals.service.ts`)

완료 기준 ⑤(*"실패 시 차감을 복구한다"*)를 무조건 적용하면 **이미 소각된 포인트를 되돌려주는** 사고가 난다.

| 릴레이어 실패 | 체인에 갔나 | 차감 | 원장 | 응답 |
|---|---|---|---|---|
| `REVERTED` | ❌ 확실히 안 감 (`estimateGas` 단계에서 던진다) | **복구** | `FAILED` | 409 `WITHDRAW_CHAIN_REJECTED` |
| `INSUFFICIENT_GAS_FUNDS` | ❌ 확실히 안 감 (서명 전) | **복구** | `FAILED` | 502 `CHAIN_SEND_FAILED` |
| `NONCE_CONFLICT` | ⚠️ **모름** | 유지 | `REQUESTED` 잔류 | 502 `CHAIN_SEND_FAILED` |
| `CHAIN_UNREACHABLE` | ⚠️ **모름** | 유지 | `REQUESTED` 잔류 | 502 `CHAIN_SEND_FAILED` |

아래 둘에서 복구하면, 실제로 소각이 성사됐을 때 **체인에는 없는 포인트가 DB 에 되살아난다.** 그 포인트로 베팅하면 컨트랙트가 거절하고, 그때는 원인을 추적할 수 없다. 충전의 `FAIL_LEDGER_ON` 과 같은 분류다.

복구는 **상태 전환과 잔액 증액을 한 트랜잭션**으로 묶었다. 갈라지면 *"잔액은 돌아왔는데 줄은 `REQUESTED`"* 가 되어 나중에 어느 쪽이 사실인지 판별할 수 없다. 복구가 실패해도 던지지 않는다 — 원래 알리려던 전송 실패를 덮으면 사용자가 원인을 못 본다.

### 2-4. `BURNED` 를 저장하지 않는다

`WITHDRAW_STATUSES` 는 `REQUESTED → BURNED → COMPLETED` 를 선언하지만, **`BURNED` 는 이번에 한 번도 저장되지 않는다.**

`BURNED` 는 *"체인은 태웠는데 아직 돈은 안 줬다"* 라는 **대기실**이다. 실서비스라면 필수다 — 소각은 블록 하나면 끝나지만 송금은 은행 영업일을 기다린다. **그런데 이 빌드에는 그 대기실에서 기다릴 대상이 없다.** `users` 에 계좌 칸이 없고 송금 동작도 없어, `BURNED → COMPLETED` 를 밀어 줄 주체가 아무도 없다. 그 상태를 거치게 만들면 관측할 수 없는 상태를 위해 쓰기가 한 번 더 늘 뿐이다.

> **대가**: `api_convention` §6-3 만 읽은 사람은 `BURNED` 를 볼 수 있다고 오해한다. **나중 비용**: 실제 지급이 붙으면 핸들러 마지막 줄의 `COMPLETED` 를 `BURNED` 로 바꾸고 지급 확인 단계가 `COMPLETED` 를 쓴다 — 한 파일 + FE 상태 하나다. 그 자리를 코드 주석으로 남겨 뒀다.

담당자 확인을 거쳐 A안으로 확정했다(계획서 §7-1).

### 2-5. 금액이 서명 안에 있다 (`withdraw-signature.ts`)

```
Claim   (eventId, bettor,  nonce, deadline)          ← 금액 없음
Withdraw(account, amount,  nonce, deadline)          ← 금액 있음
```

수령의 지급액은 컨트랙트가 풀에서 계산하므로 사용자가 서명할 값이 아니었다. 인출액은 **사용자가 정하는 값**이라 서명 대상이다. 빼면 릴레이어(= 우리 백엔드)가 금액을 고쳐 제출해 **남의 잔액을 통째로 태울 수 있다.**

그래서 접수 API 는 요청의 `amount` 를 그대로 서명 검증에 넣고 **같은 값을 체인에 보낸다.** 한 곳에서만 읽어 둘이 갈라질 수 없게 했다. 테스트가 이것을 직접 찌른다 — 5000 에 서명하고 9999 로 바꿔 보내면 400 이고, **잔액은 건드려지지도 않는다**(서명 검증이 차감보다 먼저다).

논스 처리도 다르다. 수령은 이벤트당 한 번이라 컨트랙트가 `_claimed` 표식을 따로 들지만, 인출에는 그 상한이 없다 — 잔액이 남으면 몇 번이든 빼는 것이 정상이다. 재사용을 막는 것이 **논스 하나뿐**이라 인출마다 새로 발급한다.

### 2-6. 모듈 배치 — 새 모듈을 만들지 않았다

`point-transactions` 모듈에 파일을 더했다. 원장 테이블이 하나라 방향별로 모듈을 쪼개면 같은 테이블을 둘이 나눠 갖게 된다.

다만 서비스는 나눴다 — 충전은 관리자 지갑으로 민팅(`AdminTxPort`), 인출은 릴레이어 지갑으로 소각(`RelayerTxPort`)이라 주입 대상도 실패 처리 규칙도 다르고, 기존 파일이 이미 450줄이었다. 그 결과 이 모듈이 두 지갑을 다 들게 됐고, 그 사실을 모듈 주석에 적었다.

컨트롤러는 둘로 나눴다 — 쓰기는 `/point-transactions/withdrawals`, 읽기는 `/me/withdrawals`. `api_convention` §1 의 *"내 것 조회는 `/me` 하위로 통일"* 을 따랐고, 수령이 `/me/claims` 에 목록·단건을 함께 둔 것과 같은 배치다.

### 2-7. 소유권을 404 로 감춘다

`GET /me/withdrawals/{id}` 는 남의 줄에 **403 이 아니라 404** 를 준다. `id` 가 연속된 정수라 403 은 *"그 번호의 인출이 존재한다"* 를 알려주는 셈이고, 남의 인출 유무와 대략의 빈도를 훑을 수 있다. 조건을 분기하지 않고 `where` 에 `userId` 와 `direction` 을 함께 넣어 **그 구분이 애초에 생기지 않게** 했다 — 충전 단건과 같은 규칙이고, 충전 줄의 `id` 를 넣어도 같은 404 다.

---

### 2-8. 미전송 인출을 판별해 되돌린다 (`recoverStrandedWithdrawals`)

§2-3에서 *"갔는지 모르는 실패는 차감을 유지한다"* 로 끝내면 **차감된 채 영영 멈춘 줄**이 남고, 사용자가 스스로 풀 수 없다. 완료 기준 ⑤가 그것 없이는 반쪽이라 같은 티켓에서 닫았다.

**충전 복구(`recoverUnsentCharges`)와 방법이 다르다.**

| | 충전 | 인출 |
|---|---|---|
| 복구 방법 | 민팅 **재전송** | 차감 **되돌리기** |
| 왜 | 백엔드가 서명하니 언제든 다시 보낸다 | 사용자 서명의 `deadline`(10분)이 **이미 만료됐다** |
| 판별 근거 | *"얼마나 오래 기다렸나"* — 추측 | **`isNonceUsed` 조회 — 사실** |

논스는 `withdrawFor` 가 성공했을 때만 소비된다(실패하면 트랜잭션 전체가 되돌아가 비트도 함께 풀린다). 그래서 컨트랙트에 한 번 물어보면 판정이 끝난다.

```
논스 미사용  → 확실히 안 나갔다 → 차감 되돌리고 FAILED          (restored)
논스 사용됨  → 소각이 성사됐다  → 🔴 손대지 않는다              (pendingOnChain)
조회 실패    → 판별 못 했다     → 아무것도 안 바꾸고 다음 틱에    (—)
```

가운데가 핵심이다. 논스가 쓰였는데 원장이 `REQUESTED` 라는 건 **인덱서가 밀렸다는 뜻**이지 인출이 실패한 게 아니다. 되돌리면 이미 태운 포인트가 되살아난다. 그런 줄을 `pendingOnChain` 으로 세어 스케줄러 로그에 남기므로, 숫자가 계속 잡히면 인덱서 리플레이가 필요하다는 신호가 된다.

후보 조건은 `REQUESTED` + **`txHash` NULL** + `updatedAt` 임계값 경과다. 🔴 `txHash` 가 있는 줄은 전송이 성공한 것이라 후보에서 뺀다. `createdAt` 이 아니라 `updatedAt` 을 보는 것도 충전과 같은 이유 — 고정값이면 한 번 임계를 넘긴 줄이 매 틱 영원히 후보가 된다.

`isNonceUsed` 는 **쓰기 포트가 아니라 조회 포트(`ChainPort`)** 에 넣었다. 가스가 들지 않는 `view` 호출이고, 릴레이어 지갑도 필요 없다.

환경변수 `WITHDRAW_RECOVER_AFTER_MINUTES` 에는 **기본값 30을 줬다.** 충전 쪽(`CHARGE_REMINT_AFTER_MINUTES`)이 일부러 기본값을 뺀 것은 그 값이 유일한 판단 근거라 틀리면 곧장 이중 지급이 나기 때문인데, 인출은 논스 조회가 판정을 확정하므로 이 값은 *채굴 대기 중인 건을 건드리지 않기 위한 여유*일 뿐이다. 기본값이 없으면 팀원 로컬 `.env` 가 전부 부팅에 실패한다.

## §3 검증 결과

전부 실제로 실행했다.

| 명령 | 결과 |
|---|---|
| `pnpm exec jest` (be 단위) | ✅ **35 suites / 666 tests 통과** |
| `pnpm exec jest --config ./test/jest-e2e.json` | ✅ **28 suites / 477 tests 통과** (실 체인 opt-in 스펙은 환경변수가 없으면 skip) |
| `... test/rpc-withdrawal` **(실제 하드햇 체인)** | ✅ **8 tests 통과** — §3-1 |
| `pnpm typecheck` | ✅ 통과 |
| `pnpm lint` | ✅ 통과 |
| `pnpm depcruise` | ✅ `no dependency violations found (234 modules, 931 dependencies cruised)` |

이번에 더한 테스트는 **61개**(단위 31 + e2e 22 + 실 체인 통합 8)다. 완료 기준별로 어디서 보는지는 이렇다.

| 완료 기준 | 어디서 보나 |
|---|---|
| ① 서명 발급 | `withdrawals.service.spec.ts` — 문서 모양, `EIP712Domain` 포함, 발급이 잔액·원장을 안 건드림 |
| ② 조건부 차감 | e2e — 실제 컬럼이 줄어든다. 잔액과 **정확히 같은 금액은 통과 / 1 큰 금액은 422 + 롤백**(줄도 안 남는다) |
| ③ 개별 전송 | 목 릴레이어 기록이 `{ method: 'withdrawFor', requests: [1건] }` — **배치가 아님을 값으로 확인** |
| ④ 소각 확정 | e2e — `REQUESTED → COMPLETED` + 온체인 좌표 4종 기록 |
| ⑤ 실패 복구 | 4가지 실패 사유 전부(복구되는 둘 / 유지되는 둘) + **미전송 복구 루틴** — 논스 미사용은 실 DB 잔액이 제자리로, 논스 사용은 손대지 않음 |
| ⑥ 내역 조회 | e2e — 페이지네이션 규약, 충전 줄이 안 섞임, 남의 줄·충전 줄 `id`·범위 초과 `id` 모두 404 |

**특히 눌러 본 것들**

- 🔴 **이중 차감**: 접수 후 잔액이 `BALANCE − AMOUNT`, `Withdrawn` 반영 후에도 `BALANCE − AMOUNT` 그대로
- **멱등성**: 같은 `Withdrawn` 을 두 번 밀어 넣어도 잔액·상태 변화 없음
- **이중 반영**: 소각 `Transfer` 를 앞뒤로 흘려도 원장·잔액이 안 바뀜
- **금액 위조**: 서명한 금액과 다른 금액으로 접수 → 400, **잔액 미변경**
- **폴링 전이**: 접수 직후 `REQUESTED` → 로그 도착 후 `COMPLETED` 가 단건 API 로 보임

### 3-1. 실제 체인 검증 (`test/rpc-withdrawal.integration-spec.ts`)

나머지 테스트는 전부 `CHAIN_ADAPTER=mock` 위에서 돈다. 목 어댑터는 **넘긴 값을 기록만** 하므로 ABI 인코딩이 실제 컨트랙트와 맞는지는 아무도 확인하지 않는다 — 수령이 [-196](https://ssafy.atlassian.net/browse/S15P21A503-196) 에서 이 구간에서만 드러나는 버그(논스 매니저 어긋남)를 실제로 겪었다.

그래서 로컬 하드햇 체인(`31337`)에 붙여 **7개를 실제로 돌렸다.**

| 무엇을 확인했나 | 결과 |
|---|---|
| `withdrawFor` **ABI 인코딩**이 컨트랙트와 맞는가 | ✅ 성사되고 온체인 `balanceOf` 가 그만큼 감소 |
| 우리 EIP-712 `Withdraw` 문서를 컨트랙트가 **같은 서명으로 인정**하는가 | ✅ (타입 문자열이 한 글자만 달라도 전부 거부된다) |
| 🔴 **금액 위조가 막히는가** — 서명은 5,000, 전송은 50,000 | ✅ revert. **잔액 불변 + 논스도 안 소비됨** |
| 한 트랜잭션이 `Withdrawn` 과 소각 `Transfer` 를 **둘 다** 남기는가 | ✅ 둘 다 존재. `nonce` 는 `Withdrawn` 에만 있음 |
| 실제 로그를 `parseWithdrawn` 이 읽어내는가 | ✅ `user`·`amount`·정규형 `nonce` 일치 |
| 같은 서명 재제출 | ✅ `RelayerTxError('REVERTED')`, 두 번 안 깎임 |
| 만료 서명 · 잔액 초과 | ✅ 둘 다 `REVERTED` 로 분류 |
| **되돌림 뒤에도 다음 전송이 사는가** | ✅ (-196 이 실 체인에서만 발견한 회귀) |

`rpc-claim.integration-spec.ts` 와 같은 **opt-in** 규약이다 — `CHAIN_E2E_*` 환경변수가 없으면 `describe.skip` 으로 넘어가므로 체인이 없는 사람의 `pnpm test` 를 깨지 않는다(확인함: 환경변수 없이 실행 시 7개 skip). 개인키는 저장소에 넣지 않고 실행 시에만 받는다.

---

## §4 API 요약 (프론트가 볼 것)

```
① POST /api/v1/point-transactions/withdrawals/intents
   { "amount": "5000" }
   → 200 { primaryType, domain, types, message: { account, amount, nonce, deadline } }
      · 그대로 eth_signTypedData_v4 에 넘긴다 (채워 넣을 값 없음)
      · 이 시점에 잔액은 그대로다

② POST /api/v1/point-transactions/withdrawals
   { "amount", "nonce", "deadline", "signature" }      ← ①이 준 값을 그대로. 셋 다 서명 대상
   → 201 { id, status: "REQUESTED", amount, chainId, txHash }
      · 이 시점에 잔액은 이미 줄었다

③ GET /api/v1/me/withdrawals/{id}   ← ②의 id 로 3초 간격 폴링, 60초 상한
   → 200 { id, status, amount, createdAt, chainId, txHash, failReason }
      · COMPLETED 로 바뀌면 폴링을 멈추고 GET /api/v1/me 로 잔액을 다시 읽는다
      · 상한에 닿아도 실패로 단정하지 않는다 ("처리 지연" 안내)

④ GET /api/v1/me/withdrawals?page=1&size=20
   → 200 { items[], page, size, totalElements, totalPages }
```

**잔액은 어느 응답에도 없다.** 정본은 `GET /api/v1/me` 하나다 — 두 곳이 말하면 인덱서가 원장과 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다.

**주의**: `amount`·`nonce`·`deadline` 중 하나라도 고쳐 보내면 서명이 깨져 400 이다. 논스는 **인출마다 새로 발급**받아야 한다.

---

## §5 아직 안 끝난 것 / 남은 위험

### 5-1. ~~`REQUESTED` 잔류 줄을 걷어 갈 루틴이 없다~~ → **해소됨**

`recoverStrandedWithdrawals` + `WithdrawalRecoveryScheduler` 로 이 티켓에서 함께 닫았다(§2-8).

**다만 인덱서가 밀려 생긴 잔류는 이 루틴이 풀지 않는다.** 논스가 이미 소비된 줄은 손대지 않고 `pendingOnChain` 으로 세기만 한다 — 소각은 성사됐으므로 잔액을 되돌리면 안 되고, 해결은 인덱서 리플레이의 몫이다. 스케줄러 로그의 그 숫자가 계속 잡히면 리플레이가 필요하다는 신호다.

**복구된 건은 사용자가 다시 서명해야 한다.** 서명 `deadline` 이 10분이라 복구 시점엔 만료돼 있어 재전송할 수 없다. 화면은 `FAILED` 로 바뀐 줄을 보고 재시도를 안내하면 된다.

### 5-2. ~~실 체인 통합 테스트가 없다~~ → **해소됨**

`test/rpc-withdrawal.integration-spec.ts` 를 더해 로컬 하드햇 체인에서 7개를 실제로 돌렸다(§3-1). 다만 **CI 는 이 스펙을 돌리지 않는다** — opt-in 이라 환경변수가 없으면 skip 된다. 컨트랙트가 바뀌면 담당자가 로컬에서 직접 돌려야 한다는 뜻이고, 이는 `rpc-claim`·`rpc-chain` 스펙과 같은 조건이다.

### 5-3. `BURNED` 가 선언만 되고 저장되지 않는다

§2-4 의 의도된 결과다. `api_convention` §6-3 은 *"`BURNED` 는 `WITHDRAW` 에만 나온다"* 라고 적혀 있어, 문서만 읽으면 그 상태를 볼 수 있다고 오해할 수 있다. **문서 갱신이 필요하다** — 이번 MR 범위에 넣지 않았고, 실제 지급이 붙을 때 함께 정리하는 편이 낫다고 봤다.

### 5-4. 인출 한도가 없다

최소·최대 금액, 1일 한도, 수수료가 없다. 컨트랙트가 막는 것은 `amount == 0` 과 잔액 초과뿐이다. 티켓에 없어 넣지 않았다 — 정책이 정해지면 `WITHDRAW_AMOUNT_INVALID` 자리에 붙이면 된다.

### 5-5. 논스 UNIQUE 를 걸지 않았다

`bets` 에는 `@@unique([walletAddress, nonce])` 가 있지만 `point_transactions` 에는 안 걸었다(마이그레이션 회피). 같은 서명을 두 번 접수하면 ① 두 번째도 차감되고 ② 체인이 `NonceAlreadyUsed` 로 되돌리고 ③ `REVERTED` 라 **차감이 복구된다.** 자가 복구되지만 **그 사이 잠깐 이중 차감된 잔액이 화면에 보일 수 있다.** 실사용에서 문제가 되면 UNIQUE 를 추가한다.
