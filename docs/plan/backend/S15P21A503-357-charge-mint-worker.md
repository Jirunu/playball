# [S15P21A503-357] 충전 민팅의 비동기 전송 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-357](https://ssafy.atlassian.net/browse/S15P21A503-357) — `[BE] 충전 민팅의 비동기 전송 구현` |
| **브랜치** | `feature/S15P21A503-357-charge-mint-worker` |
| **티켓 담당** | **이정태 (BE)** ← ⚠️ 현재 작업자는 이예준이다. [Q0](#q0-이-티켓은-이정태의-것이다) |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **정책 정본** | [`S15P21A503-354`](../../result/backend/S15P21A503-354-soft-hard-balance-policy.md) — 읽어야 할 절은 **§5-1 ②③ · §7-3** |
| **선행 구현** | [`355`](../../result/backend/S15P21A503-355-soft-hard-balance-ledger.md) 원장 · [`356`](../../result/backend/S15P21A503-356-charge-soft-grant.md) 선지급 · [`358`](../../result/backend/S15P21A503-358-mint-finality-hard-balance.md) 확정 판정 — **셋 다 머지됨** |

### 티켓의 완료 기준

1. **재시작 · 중복 실행 · 전송 직후 DB 실패**에도 유실·중복 민팅을 방지한다
2. **결과 불명 시 신규 nonce 로 무조건 재민팅하지 않는다**
3. 호출 순서만으로 베팅 실행 순서를 보장하지 않는다

### 티켓 본문이 추가로 요구한 것

- 영속화된 충전 작업을 **별도 처리기**가 읽어 기존 `AdminTxPort` 로 민팅한다
- **전송 식별 정보 · 계정 nonce · 서명 트랜잭션의 영속화와 재전송 방식을 결정**한다
- 358 담당에게 **식별 · 결과 조회 계약**을 제공한다
- **공용 `chain.port` 변경은 상호 조율**한다

> ⛔ **승인이 필요한 결정이 넷 있다.** [Q0](#q0-이-티켓은-이정태의-것이다) 소유권 · [Q1](#q1-재전송-방식--이-티켓의-본체) 재전송 방식 · [Q2](#q2-작업을-어디에-담을까) 작업 표현 · [Q3](#q3-기존-30분-복구-루틴을-어떻게-할까) 기존 복구 루틴.
> **Q1 은 공용 포트 `admin-tx.port.ts` 의 모양이 달라지는 결정이고, Q0 은 이 티켓을 내가 해도 되는지의 문제다.**

---

## 1. 왜 이 작업이 필요한가

### 지금 이중 민팅이 나는 경로가 셋 있다

356 이 민팅 전송을 요청 경로 밖으로 뺐다. 그런데 전송은 여전히 **요청을 처리한 그 프로세스의 떠 있는 프로미스**이고, 식별 정보는 **브로드캐스트가 끝난 뒤에야** DB 에 적힌다.

[`point-transactions.service.ts:437`](../../../be/src/modules/point-transactions/point-transactions.service.ts) 의 `startMint` 가 그 순서다.

```ts
this.adminTx
  .mint(walletAddress, amount)      // ① 서명 + 브로드캐스트가 한 덩어리
  .then((sent) => this.recordSentTx(id, sent))  // ② 끝난 뒤에 chainId·txHash UPDATE
```

`recoverUnsentCharges` 는 `PAID` + **`txHash` NULL** + 30분 경과인 줄을 집어 **`adminTx.mint` 를 새로 부른다.** 즉 *"해시가 안 적혀 있다"* 를 *"안 갔다"* 로 읽는다. 그런데 해시가 안 적히는 경로가 셋이다.

| # | 창 | 무슨 일이 | 30분 뒤 | 결과 |
|---|---|---|---|---|
| **W1** | ①과 ② 사이에 **프로세스가 죽는다** | 브로드캐스트는 나갔다 | `txHash` NULL → **신규 nonce 재민팅** | 🔴 **이중 민팅** |
| **W2** | ②의 UPDATE 가 실패한다 | 나갔다. [`recordSentTx` 가 실패를 삼킨다](../../../be/src/modules/point-transactions/point-transactions.service.ts) | 같음 | 🔴 **이중 민팅** |
| **W3** | `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` | **갔는지 모른다** | 같음 | 🔴 **이중 민팅 가능** |

**완료 기준 1·2 가 정확히 이 셋을 가리킨다.** W2 는 *"전송 직후 DB 실패"*, W1 은 *"재시작"*, W3 은 *"결과 불명 시 신규 nonce 로 무조건 재민팅하지 않는다"* 다.

### 셋 다 원인이 하나다

**식별 정보를 브로드캐스트 *전에* 영속화하지 않았고, 재전송이 *새* 트랜잭션이다.**

브로드캐스트 전에 `(chainId, txHash, 계정 nonce)` 가 DB 에 있으면 W1·W2 는 *"이미 보냈다"* 로 읽히고, 재전송이 **같은 nonce** 를 쓰면 W3 에서 두 번 채굴될 수 없다. 정책 §5-1 ③ 이 이미 그 결론을 적어 뒀다.

> 🔴 **③에서 신규 nonce 로 재민팅하지 않는다.** 그 트랜잭션이 실제로 채굴됐을 수 있고, 다시 보내면 **이중 민팅**이 된다. 357 이 전송 식별정보(계정 nonce·서명된 트랜잭션)를 영속화하므로, 재전송이 필요하면 **같은 트랜잭션을 그대로 다시 브로드캐스트**한다.

### 356 이 남긴 두 구멍도 같은 자리다

356 결과 문서 §5-3 위험 2 · §5-2 가 명시적으로 넘긴 것이다.

| 356 이 남긴 것 | 이 티켓에서 |
|---|---|
| *"응답 뒤에 시작한 전송은 프로세스 종료를 견디지 못한다. **종료 훅에 연결하지 않았다** — 워커와 그 수명 관리는 357 의 것"* | 전송이 애초에 요청 프로세스의 프로미스가 아니게 된다 |
| *"민팅 작업을 담는 별도 구조를 만들지 않았다 … **이 항목은 357 과 함께 완성된다**"* | [Q2](#q2-작업을-어디에-담을까) 가 그 구조를 정한다 |

### 이 티켓이 358 에 주는 것 (이미 소비되고 있다)

354 §7-3 의 계약이다 — *"358 은 `(chainId, txHash)` 로 영수증을 조회해 판정한다. **357 이 전송 전에 그 값을 영속화한다**"*.

⚠️ **358 은 그것을 기다리지 않고 머지됐다.** 358 결과 문서 §가 *"`recordSentTx` 가 충전 줄에 `chainId` 와 `txHash` 를 적어 두므로(develop 에 이미 있다 — 357 을 기다릴 필요가 없었다)"* 라고 적었고, `txHash` 가 없는 줄은 FIFO 로 폴백한다. **즉 358 은 이미 동작하지만, `txHash` 가 비는 W1·W2·W3 에서 정확도가 떨어진 채로 돈다.** 이 티켓이 그 폴백 의존을 줄인다.

---

## 2. 현재 상태 — 코드로 확인한 것

### 2-1. 있는 것

| 있는 것 | 위치 | 이 티켓에서의 의미 |
|---|---|---|
| `AdminTxPort.mint(to, amount) → SentTx` | [`admin-tx.port.ts`](../../../be/src/clients/chain/admin-tx.port.ts) | **서명과 브로드캐스트가 분리되지 않는다.** `SentTx.nonce` 는 브로드캐스트 *후에* 온다 |
| `RpcAdminTxAdapter` — `NonceManager` 로 감싼 관리자 지갑 | [`rpc-admin-tx.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts) | `mint` · `createEvent` · `settle` · `cancel` 이 **같은 계정 · 같은 `NonceManager`** 를 쓴다 |
| `MockAdminTxAdapter` — 결정적 해시 · `failNext()` | [`mock-admin-tx.adapter.ts`](../../../be/src/clients/chain/adapters/mock-admin-tx.adapter.ts) | 이미 `seq` 를 nonce 로 돌려준다. 서명 모사를 붙일 자리가 있다 |
| `startMint` · `recordSentTx` · `onSendFailure` · `whenMintSendsSettled` | `point-transactions.service.ts` | 이 티켓이 **대체**한다 |
| `recoverUnsentCharges` · `markRemintFailure` | 같은 파일 | 신규 nonce 재민팅. [Q3](#q3-기존-30분-복구-루틴을-어떻게-할까) |
| `ChargeRecoveryScheduler` — 폴링 · `isRunning` 중복 진입 차단 · `onModuleDestroy` 대기 | [`charge-recovery.scheduler.ts`](../../../be/src/modules/point-transactions/charge-recovery.scheduler.ts) | **워커의 형태가 이미 있다.** 새로 만들 것이 아니라 이것을 쓴다 |
| `point_transactions` 의 `chainId` · `txHash` · `logIndex` · `@@unique` | [`schema.prisma:471`](../../../be/prisma/schema.prisma) | 전송 식별 정보 두 칸은 이미 있다 |
| `CHARGE_REMINT_AFTER_MINUTES`(기본값 없음) · `CHARGE_RECOVERY_POLL_MS`(60000) | `env.schema.ts` | 임계값·주기가 이미 있다 |

### 2-2. 없는 것

| 없는 것 | 왜 문제인가 |
|---|---|
| **계정 nonce 를 담을 칸** | `point_transactions.nonce` 는 **인출 전용 EIP-712 비트맵 논스**다(`VarChar(78)`, 순서 없음). 계정 nonce(`SentTx.nonce`, 순번)와 **다른 것**이고, `relayer-tx.port.ts` 주석이 그 구별을 명시한다. 재사용하면 안 된다 |
| **서명된 트랜잭션을 담을 칸** | 같은 바이트를 다시 브로드캐스트할 수 없다 |
| **서명만 하는 포트 메서드** | `mint()` 는 서명+브로드캐스트가 한 덩어리라 그 사이에 DB 를 끼울 수 없다 |
| **작업을 잡는 표식** | 두 프로세스(또는 워커 + 30분 복구)가 같은 줄을 동시에 집을 수 있다 |

### 2-3. ⚠️ 확인한 제약 — `NonceManager` 는 서명 시 nonce 를 배정하지 않는다

`node_modules/.pnpm/ethers@6.17.0/…/signer-noncemanager.js` 를 직접 읽어 확인했다.

```js
async sendTransaction(tx) {
  const noncePromise = this.getNonce("pending");
  this.increment();                       // ← 여기서만 순번이 는다
  tx = await this.signer.populateTransaction(tx);
  tx.nonce = await noncePromise;
  return await this.signer.sendTransaction(tx);
}
signTransaction(tx) {
  return this.signer.signTransaction(tx);  // ← 그냥 위임한다. nonce 를 안 채운다
}
```

**결과 두 가지.**

1. 사전 서명하려면 어댑터가 `getNonce('pending')` + `increment()` 를 **직접** 해야 한다. `sendTransaction` 이 하던 일을 옮겨 쓰는 것이다.
2. 🔴 **서명했는데 브로드캐스트되지 않은 nonce N 이 생기면, 체인에서 N+1 이후의 모든 관리자 트랜잭션이 막힌다.** 같은 계정이 `createEvent` · `settle` · `cancel` 도 보내므로 **베팅 이벤트 생성·정산이 함께 멈춘다** — 다른 사람 코드 경로다. 이것이 [Q1](#q1-재전송-방식--이-티켓의-본체) 의 대가다.

---

## 3. 무엇을 할 것인가 — Q1 에서 **A안**을 고른 경우

> Q1 의 답에 따라 이 절이 달라진다. 아래는 **A안(정책 §5-1 ③ 이 이미 적어 둔 방식)** 기준이다.

### 3-1. 흐름

```text
요청 경로 (변화: startMint 가 사라진다)
  ┌─ 한 트랜잭션 (356 그대로) ──────────┐
  │ ① INSERT point_transactions (PAID)  │
  │ ② grantSoft                         │
  └────────────────────────────────────┘
  ③ 즉시 응답 — 떠 있는 프로미스가 **없다**

워커 (ChargeMintWorker, 폴링)
  ④ 후보 조회: PAID · txHash NULL · rawTx NULL   ← 아직 서명 안 한 것
  ⑤ signMint(to, amount) → { chainId, txHash, nonce, rawTx }
  ⑥ UPDATE chainId · txHash · mintNonce · mintRawTx   ← 🔴 브로드캐스트 **전**
  ⑦ broadcast(rawTx)
        ⋯ 채굴 · 인덱서 · 확정 판정(358) ⋯

  ④' 재전송 후보: PAID · rawTx 있음 · 임계 경과   ← 이미 서명한 것
  ⑦' broadcast(같은 rawTx) — 채굴됐으면 노드가 거절하고, 안 갔으면 나간다
```

**⑥이 ⑦보다 먼저인 것이 완료 기준 1 이다.** DB 가 실패할 수 있는 시점에는 체인에 아무것도 없고, 체인에 뭔가 있는 시점에는 DB 에 식별자가 이미 있다.

### 3-2. 파일 단위

| # | 파일 | 무엇을 |
|---|---|---|
| 1 | `be/prisma/schema.prisma` | `point_transactions` 에 **`mintNonce Int?`** · **`mintRawTx String? @db.Text`** 추가. [Q2](#q2-작업을-어디에-담을까) |
| 2 | `be/prisma/migrations/…/migration.sql` | `pnpm migrate` 로 생성 (수동 편집 안 함) |
| 3 | **`be/src/clients/chain/admin-tx.port.ts`** | `SignedTx` 인터페이스 추가 · `signMint(to, amount)` · `broadcast(rawTx)` 추가. **`mint()` 는 지운다** — 호출자가 충전 경로 둘뿐이고 이 티켓이 둘 다 대체한다. ⚠️ **공용 파일** |
| 4 | `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts` | `populateTransaction` → nonce 배정 → `signTransaction` → `Transaction.from(raw).hash` 로 해시 확정. `broadcast` 는 `provider.broadcastTransaction`, **`already known` · `nonce too low` 는 성공으로 흡수** |
| 5 | `be/src/clients/chain/adapters/mock-admin-tx.adapter.ts` | 서명 모사 — 결정적 `rawTx` 문자열 · `broadcast` 기록. `failNext` 를 서명·브로드캐스트에 각각 걸 수 있게 |
| 6 | **`be/src/modules/point-transactions/charge-mint.worker.ts`** (신규) | 후보 조회 · 서명 · 영속화 · 브로드캐스트 · 재브로드캐스트. `runOnce(now)` 를 노출 (테스트 진입점) |
| 7 | `be/src/modules/point-transactions/charge-recovery.scheduler.ts` | 워커를 부르도록 바꾼다. `isRunning` · `onModuleDestroy` 는 그대로 |
| 8 | `be/src/modules/point-transactions/point-transactions.service.ts` | `startMint` · `whenMintSendsSettled` · `mintSends` 제거. `onSendFailure` 의 **확실 실패 회수 로직은 워커로 이동**(같은 판정, 새 위치). `recoverUnsentCharges` 는 [Q3](#q3-기존-30분-복구-루틴을-어떻게-할까) |
| 9 | `be/src/modules/point-transactions/point-transactions.module.ts` | 워커 등록 |
| 10 | `be/src/common/config/env.schema.ts` · `.env.example` · `.env.test` | `CHARGE_MINT_POLL_MS`(신규) — 최초 전송 주기. `CHARGE_REMINT_AFTER_MINUTES` 는 **재브로드캐스트 백오프**로 뜻이 바뀐다 |
| 11 | `be/src/modules/point-transactions/point-transactions.service.spec.ts` | `startMint` 관련 단위 스펙(11곳)을 워커 스펙으로 이전 |
| 12 | `be/src/modules/point-transactions/charge-mint.worker.spec.ts` (신규) | 아래 §4 의 케이스 |
| 13 | `be/test/charge-soft-grant.e2e-spec.ts` · `be/test/point-charge.e2e-spec.ts` | `whenMintSendsSettled()` 대기점 → `worker.runOnce()` 로 교체 (각 1곳) |
| 14 | `be/test/charge-recovery.integration-spec.ts` | 15곳. 신규 nonce 재민팅을 전제한 단정을 **같은 rawTx 재브로드캐스트**로 교정 |
| 15 | `be/src/clients/chain/adapters/{mock,rpc}-admin-tx.adapter.spec.ts` · `admin-tx.module.spec.ts` | 포트 변경에 맞춰 |
| 16 | `docs/result/backend/S15P21A503-354-…-policy.md` | 정책과 실제가 갈리면 정정 절 추가 (356 이 §10-8~10 에 한 방식) |

### 3-3. 결정 사항 셋 — 코드로 못을 박을 것

| 결정 | 내용 | 왜 |
|---|---|---|
| **최초 전송에 30분 임계를 적용하지 않는다** | 후보가 `rawTx` NULL 이면 즉시 서명·전송한다. 임계는 **재브로드캐스트에만** | 선지급 뒤 30분을 기다리면 Hard 전환이 그만큼 밀린다. 임계의 원래 목적은 *"안 갔는지 모르는 것을 기다리는"* 것이었고, 이제 그 판정을 `rawTx` 유무가 한다 |
| **깨우기 신호(nudge)를 만들지 않는다** | 순수 폴링만. 요청 경로는 워커를 부르지 않는다 | 사용자는 이미 응답을 받았고 Soft 도 받았다. 민팅이 한 주기 늦어도 **Hard 는 어차피 `CHAIN_CONFIRMATIONS` 만큼 뒤**다. 요청 경로가 워커를 건드리면 356 이 없앤 떠 있는 프로미스가 되살아난다 |
| **워커 동시성은 1 이다** | `isRunning` 재사용 + 후보를 한 번에 잡을 때 `sendingAt` 대신 **`rawTx` 유무**로 상태를 가른다 | 상태 칸을 새로 만들지 않는다. 서명이 곧 *"이 줄을 잡았다"* 는 표식이고, 그 표식은 DB 에 커밋된다 — 프로세스 재시작을 견딘다 |

---

## 4. 검증 — 단계 → 확인 방법

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 브로드캐스트 전에 식별자가 적힌다 | 목의 `broadcast` 를 수동 해제 프로미스로 세우고, **해제 전에** DB 에 `txHash` · `mintNonce` · `mintRawTx` 가 있는지 (단위) |
| 2 | **W2 — 전송 직후 DB 실패** | ⑥의 UPDATE 를 실패시킨다 → 브로드캐스트가 **일어나지 않았음**을 목의 호출 기록으로 확인. 다음 틱에 다시 서명하되 **민팅은 한 번만** (단위) |
| 3 | **W1 — 재시작** | `rawTx` 는 있고 `logIndex` 는 NULL 인 줄을 DB 에 심고 워커를 새로 띄운다 → **서명이 다시 일어나지 않고**, 같은 `rawTx` 로 브로드캐스트 한 번 (단위 + 통합) |
| 4 | **W3 — 결과 불명** | `broadcast` 가 `CHAIN_UNREACHABLE` → 상태 `PAID` 유지 · Soft 유지 · `mintNonce` **불변**. 임계 경과 후 재브로드캐스트가 **같은 rawTx** 인지 (단위) |
| 5 | **중복 실행** | `runOnce()` 를 동시에 두 번 → 민팅 브로드캐스트가 **정확히 한 번** (단위) |
| 6 | 이미 채굴된 tx 재브로드캐스트 | 목이 `already known` / `nonce too low` 를 던지게 하고 → **성공으로 흡수**되어 `failReason` 이 안 붙는지 (단위) |
| 7 | 확실 실패 회수 | 서명 단계 `REVERTED` · `INSUFFICIENT_GAS_FUNDS` → `FAILED` + `REFUND_REQUIRED:` + `clawbackSoft` (356 의 판정 그대로 · 단위) |
| 8 | 요청 경로에 프로미스가 없다 | `createCharge` 응답 후 `adminTx` 호출 기록이 **비어 있는지** (단위) |
| 9 | 선지급은 그대로 | 356 의 e2e 14건이 통과하는지 (`charge-soft-grant.e2e-spec.ts`) |
| 10 | 358 확정 판정이 그대로 | `txHash` 로 짚는 경로가 여전히 맞는지 — 358 의 스펙 재실행 |
| 11 | 음성 시험 | ⑥과 ⑦의 순서를 뒤집어 심고, 검증 1·2 가 **실제로 실패하는지** 확인 후 복원 |
| 12 | 마이그레이션 | `pnpm migrate` → `pnpm generate` 순서. 기존 `PAID` 줄에 두 칸이 NULL 로 들어가 **재전송 후보가 아니라 최초 전송 후보**가 되는지 |
| 13 | MR 직전 정적 검사 | `pnpm lint` · `pnpm typecheck` **각각 한 번** · `pnpm depcruise` |

---

## 5. 하지 않을 것

| 하지 않을 것 | 누구 것 |
|---|---|
| 장애 4종(미전송 · 결과 불명 · 확정 실패 · 재조직) 판별과 복구 스케줄러 | **359** — 이 티켓은 *"같은 트랜잭션을 다시 보낸다"* 는 **수단**만 만든다. *"언제 보류하고 언제 회수하나"* 는 359 |
| `FinalityPort` · Hard 전환 · 인덱서 | **358** (머지됨). 건드리지 않는다 |
| 베팅 접수 · 릴레이어 · 인출 | **360 · 361** (이예준). `RelayerTxPort` 는 손대지 않는다 |
| FE 의 죽은 502·422 분기 정리 | **362** |
| 가스 가격 재산정(replacement) · Amoy 실측 | **후속 체인 전환 작업.** 로컬 Hardhat 은 가스 경쟁이 없다 |
| `CHARGE_REMINT_MAX_ATTEMPTS` · 시도 횟수 컬럼 | **359** — 356 이 *"읽는 코드 없는 설정은 오해를 만든다"* 로 넘긴 것 |
| **완료 기준 3 을 코드로 강제하는 것** | *"호출 순서만으로 베팅 실행 순서를 보장하지 않는다"* 는 **금지 조항**이다. 순서 보장 장치를 만들지 않는 것이 곧 이행이고, 결과 문서에 그것을 적는다 |

---

## 6. 확정 사항 — 사용자 승인 완료

| # | 질문 | **확정** |
|---|---|---|
| **Q0** | 소유권 | **이정태가 진행한다** — 담당자 변경 없음. 커밋 identity 도 `sms3025` 그대로 |
| **Q1** | 재전송 방식 | **A. 서명 후 영속화 → 같은 rawTx 재브로드캐스트** (정책 §5-1 ③ 그대로) |
| **Q2** | 작업 표현 | **(가) `point_transactions` 에 컬럼 2개** (`mintNonce` · `mintRawTx`) |
| **Q3** | 기존 복구 루틴 | **(가) 워커가 흡수** — `recoverUnsentCharges` · `markRemintFailure` 를 워커로 이동 |

### Q1=A 를 고른 결과 추가로 정한 것 — nonce 순차 자원 보호

§2-3 의 2번 위험(서명됐지만 브로드캐스트 안 된 nonce 가 후속 관리자 트랜잭션을 막는다)에 대한 처방이다. **코드로 못을 박는다.**

```text
runOnce():
  ── 1차: 이미 서명된 줄을 같은 바이트로 다시 보낸다 ──
  후보: PAID · mintRawTx 있음 · updatedAt 임계 경과
  broadcast(mintRawTx) → 결과 불명이면 blocked = true

  ── 2차: 아직 서명 안 한 줄 ──
  🔴 blocked 면 여기서 멈춘다 — 막힌 nonce 뒤에 새 서명을 쌓지 않는다
  후보: PAID · mintRawTx NULL
  signMint → UPDATE(식별자 4칸) → broadcast
  결과 불명이면 blocked = true 로 그 틱을 끝낸다
```

**1차가 2차보다 먼저인 것이 핵심이다.** 재시작 직후 서명만 되고 안 나간 nonce N 이 있으면, 그것을 먼저 뚫어야 pending nonce 가 N+1 로 올라간다. 순서를 뒤집으면 새 충전도 nonce N 을 배정받아 **채굴될 수 없는 rawTx 가 쌓인다**(이중 민팅은 아니지만 영구 대기다).

**감수하는 것**: 막힌 줄 하나가 그 틱의 신규 민팅 전부를 멈춘다. 그러나 **체인에서는 이미 그렇다** — nonce 는 순차라 N 이 안 나가면 N+1 도 채굴되지 않는다. DB 가 그 사실을 반영하는 쪽이, 채굴 불가능한 서명을 쌓는 쪽보다 낫다.

---

## 7. 남은 열린 질문 — 없음 (기록용 원문)

### Q0. 이 티켓은 이정태의 것이다

| 사실 | |
|---|---|
| 티켓 담당자 | **이정태** |
| 티켓 본문 | *"이정태 담당: 충전 전송 워커 · AdminTxPort 전송 경로 · 전송 식별정보 영속화를 **소유**하며 356 이후 같은 충전 영역을 순차 통합한다"* |
| 354 §7-4 파일 경계 | `충전 서비스 · 전송 워커 · 충전 복구` → **이정태**. `be/prisma/**` 도 **이정태** |
| 원격 브랜치 | `feature/S15P21A503-357-*` 이 **없다** — 아직 착수 전으로 보인다 |
| 현재 작업자 | **이예준** (`teammate@example.invalid`) |

**이 티켓은 스키마 · 공용 포트 · 356 이 방금 쓴 파일을 전부 건드린다.** 359(이정태) 가 같은 파일을 순차로 이어받게 설계돼 있어서, 내가 지금 뜯으면 그쪽이 다시 뜯거나 충돌한다.

- **(가) 그대로 진행한다** — 이정태에게 알리고 담당자를 옮긴다
- **(나) Q1 의 결정만 문서로 내고 구현은 넘긴다** — 티켓이 *"결정하여"* 라고 쓴 부분만 채우고, 담당자가 구현
- **(다) 착수하지 않고 이정태에게 돌려준다**

### Q1. 재전송 방식 — 이 티켓의 본체

정책 §5-1 ③ 은 **A안**을 이미 적어 뒀다. 다만 §2-3 에서 확인한 대가가 문서에 없다.

| | **A. 서명 후 영속화 → 같은 rawTx 재브로드캐스트** | **B. 계정 nonce 만 영속화 → 같은 nonce 로 재서명** | **C. 포트를 안 바꾸고 체인 조회로 판정** |
|---|---|---|---|
| 영속화 | `chainId` · `txHash` · `mintNonce` · **`mintRawTx`** | `chainId` · `mintNonce` (txHash 는 전송 후) | 없음 (전송 시도 표식만) |
| 재전송 | 같은 바이트 | 같은 nonce 로 재서명 (가스 인상 가능) | 재민팅 안 함 — 체인을 조회해 판정 |
| 이중 민팅 | ❌ 불가 (같은 tx) | ❌ 불가 (**같은 nonce 는 하나만 채굴된다**) | ⚠️ W2 에서 **식별자가 없어 판정 불가** |
| 완료 기준 1 (전송 직후 DB 실패) | ✅ | ✅ | ❌ **못 채운다** |
| 358 의 `(chainId, txHash)` 계약 | ✅ 전송 전에 확정 | ⚠️ 재서명 시 **txHash 가 바뀐다** → FIFO 폴백 의존 | ❌ 여전히 빈다 |
| 가스 가격이 올라 안 채굴되면 | 🔴 **영구 미채굴** — 관리자 nonce 가 막힌다 | ✅ 같은 nonce 로 인상 재전송 | — |
| 공용 `admin-tx.port.ts` 변경 | **크다** (`signMint` + `broadcast`) | **크다** (같음) | 없음 |
| 관리자 nonce 순차 자원 위험 (§2-3) | 🔴 있다 | 🔴 있다 | 없다 |

**추천: A.** 정책이 이미 정한 것이고, 358 의 계약(`txHash` 를 전송 전에 확정)을 유일하게 지킨다. 로컬 Hardhat 에는 가스 경쟁이 없어 A 의 최대 약점이 이 프로젝트 범위에서는 드러나지 않는다.

**단, A 를 고르면 §2-3 의 2번 위험을 감수한다** — 서명됐지만 브로드캐스트되지 않은 nonce 가 생기면 **베팅 이벤트 생성·정산까지 막힌다.** 완화는 *"워커가 그 줄을 최우선으로 재브로드캐스트한다"* 뿐이고, 그것을 결과 문서의 남은 위험에 적는다.

> **B 를 고르면** 358 담당(이예준 = 나)과 *"txHash 가 바뀔 수 있다"* 를 합의해야 한다. 358 은 FIFO 폴백이 있어 깨지지는 않지만, 같은 금액 충전이 둘 떠 있을 때의 모호함이 354 §7-3 이 없애려던 것 그대로 남는다.

### Q2. 작업을 어디에 담을까

356 이 결정을 이 티켓에 넘겼다 (*"356 이 그 모양을 먼저 정하면 357 이 그것을 다시 뜯는다"*).

| | **(가) `point_transactions` 에 컬럼 2개 추가** | (나) `charge_mint_jobs` 테이블 신설 |
|---|---|---|
| 스키마 변경 | `mintNonce Int?` · `mintRawTx String? @db.Text` | 테이블 1개 + FK + 상태 컬럼 |
| 상태 정본 | 하나 (원장 줄) | **둘** — 원장과 작업을 맞춰야 한다 |
| 358 의 조회 | 그대로 (`chainId`·`txHash` 가 같은 줄에) | 조인 필요 |
| 방향별 nullable 컬럼 관례 | 이미 그 패턴 (`paymentId` · `softGranted` · `reservedHard`) | 새 패턴 |

**추천: (가).** CLAUDE.md 2-2·2-3 (최소 변경 · 한 번 쓰는 코드에 추상화 금지). 작업 큐가 충전 하나뿐인데 테이블을 만들면 상태 정본이 둘이 된다.

### Q3. 기존 30분 복구 루틴을 어떻게 할까

`recoverUnsentCharges` 와 새 워커는 **같은 후보 집합(`PAID` + `txHash` NULL)을 다툰다.** 둘을 함께 두면 이 티켓이 막으려는 이중 민팅이 우리 코드 두 개 사이에서 난다.

- **(가) 워커가 흡수한다 (추천)** — `recoverUnsentCharges` · `markRemintFailure` 를 워커로 옮겨 최초 전송·재브로드캐스트를 한 루프에서 처리한다. `charge-recovery.integration-spec.ts` 15곳을 고쳐야 한다
- **(나) 남겨 두고 조건을 좁힌다** — 복구는 `rawTx` 있는 줄만, 워커는 `rawTx` NULL 만. 파일은 덜 바뀌지만 **같은 일을 하는 코드가 두 곳**에 남는다
- **(다) 복구 루틴을 359 에 넘긴다** — 이 티켓은 워커만 만들고 기존 루틴을 끈다. 359 착수까지 **재전송 경로가 없다**

---

## 8. 구현 중 계획을 벗어난 것 — 사후 기록

결과 문서가 정본이다([`docs/result/backend/S15P21A503-357-charge-mint-worker.md`](../../result/backend/S15P21A503-357-charge-mint-worker.md)). 계획과 달라진 것만 여기 적는다.

| # | 계획 | 실제 | 왜 |
|---|---|---|---|
| 1 | `CHARGE_MINT_POLL_MS` 를 **신규 추가**하고 `CHARGE_RECOVERY_POLL_MS` 는 유지 | `CHARGE_RECOVERY_POLL_MS` **→ 이름 변경**(기본값 60000 → 3000) | 워커가 복구 루틴을 흡수해(Q3) 폴링 루프가 하나뿐인데 변수가 둘이면 어느 것이 무엇을 도는지 알 수 없다. *"recovery"* 라는 이름도 거짓이 된다. CLAUDE.md 2-2 (요청받지 않은 설정 옵션을 만들지 않는다) |
| 2 | `charge-recovery.scheduler.ts` 를 **수정** | `charge-mint.scheduler.ts` 로 **이름 변경** | 최초 전송까지 이 스케줄러가 지배하게 되어 옛 이름이 오해를 만든다 |
| 3 | (계획에 없음) 2차 후보 조건에 **`txHash: null` 추가** | 추가함 | 356 이 남긴 *"해시는 있고 서명본은 없는"* 줄을 `mintRawTx` NULL 만 보고 집으면 **신규 논스로 재민팅해 이중 민팅**이 된다. 결과 문서를 쓰면서 이 이관 경계 위험을 발견해 문서에 *"머지 전 DB 확인 필요"* 로 적었다가, 조건 한 줄로 아예 막는 쪽으로 바꿨다 |
| 4 | (계획에 없음) `charge-fail-reason.ts` 신설 | 추가함 | `REFUND_REQUIRED:` 접두사를 붙이는 곳이 서비스·워커 **둘**이 되어, 각자 문자열을 들면 한쪽만 고쳐져 운영 질의가 절반을 놓친다 |

**Q0~Q3 의 결정은 그대로 이행했다.** 위 넷은 그 결정의 세부이거나(1·2) 구현 중 발견한 위험을 막은 것(3·4)이다.

---

## 9. 착수 전 확인 체크리스트

- [x] **Q0** — 이정태가 진행한다. 담당자 변경 없음
- [x] **Q1** — **A**
- [x] **Q2** — **(가)**
- [x] **Q3** — **(가)**
- [x] **공용 `admin-tx.port.ts` 변경 승인** — Q1=A 가 그 변경을 포함한다. `mint()` 호출자는 충전 경로 둘뿐이고 이 티켓이 둘 다 대체하므로 다른 파트 코드는 영향받지 않는다 (`betting-events.service.ts` 는 `createEvent`·`settle`·`cancel` 만 쓴다)
