# [S15P21A503-357] 충전 민팅의 비동기 전송 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-357](https://ssafy.atlassian.net/browse/S15P21A503-357) — `[BE] 충전 민팅의 비동기 전송 구현` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **브랜치** | `feature/S15P21A503-357-charge-mint-worker` |
| **담당** | 이정태 (BE) |
| **계획서** | [`docs/plan/backend/S15P21A503-357-charge-mint-worker.md`](../../plan/backend/S15P21A503-357-charge-mint-worker.md) |
| **정책 정본** | [`S15P21A503-354`](S15P21A503-354-soft-hard-balance-policy.md) §5-1 ②③ · §7-3 |
| **결과** | **민팅 전송이 요청 프로세스를 떠나 처리기로 옮겨졌고, 전송 식별자가 브로드캐스트보다 먼저 DB 에 들어간다.** 그래서 *"보냈는지 모르는"* 줄이 사라졌다 — `mintRawTx` 가 있으면 보냈을 수 있고, 없으면 확실히 안 갔다. 재전송은 새 트랜잭션이 아니라 **같은 서명본의 재브로드캐스트**다. |

---

## 완료 기준 대조

| # | 티켓이 요구한 것 | 상태 | 어디서 |
|---|---|---|---|
| 1 | **재시작**에도 유실·중복 민팅 방지 | ✅ | [§3-1](#3-1-mintrawtx-의-null-여부가-작업-상태다) · 검증 W1 |
| 2 | **중복 실행**에도 유실·중복 민팅 방지 | ✅ | [§3-3](#3-3-막힌-논스-뒤에-새-서명을-쌓지-않는다) · 검증 5·6 |
| 3 | **전송 직후 DB 실패**에도 유실·중복 민팅 방지 | ✅ | [§3-2](#3-2-순서가-설계다--영속화가-브로드캐스트보다-먼저다) · 검증 W2 |
| 4 | **결과 불명 시 신규 nonce 로 무조건 재민팅하지 않는다** | ✅ | [§3-4](#3-4-재전송은-같은-바이트다) · 검증 W3 |
| 5 | 호출 순서만으로 베팅 실행 순서를 보장하지 않는다 | ✅ | [§3-5](#3-5-순서-보장-장치를-만들지-않았다--이것도-완료-기준이다) |
| — | 영속화된 충전 작업을 **별도 처리기**가 읽어 기존 `AdminTxPort` 로 민팅 | ✅ | [§2](#2-구조--무엇이-어디에-생겼는가) |
| — | 전송 식별 정보 · 계정 nonce · 서명 트랜잭션의 영속화와 **재전송 방식 결정** | ✅ | [§1-3](#1-3-네-가지를-결정했다) |
| — | 358 담당에게 **식별 · 결과 조회 계약** 제공 | ✅ | [§5-2](#5-2-358-에-주는-것--계약이-이제-실제로-지켜진다) |
| — | **공용 `chain.port` 변경 상호 조율** | ✅ | 계획서 Q1 에서 승인받고 변경 |

---

## §0 개념 정리 — 네 단어

이 문서에 계속 나온다. 특히 **논스가 두 종류**인 것을 먼저 잡아야 한다.

| 용어 | 뜻 |
|---|---|
| **계정 논스 (account nonce)** | 한 지갑이 보낸 트랜잭션의 **순번**. 0, 1, 2… 로 이어진다. **N 이 채굴되지 않으면 N+1 도 채굴되지 않는다** |
| **EIP-712 비트맵 논스** | 서명 재사용을 막는 값. **순서가 없다.** 인출·베팅의 사용자 서명이 쓴다 |
| **`rawTx` (서명본)** | 서명이 끝나 직렬화된 트랜잭션 바이트. 이것이 곧 트랜잭션이고, **같은 바이트는 두 번 채굴될 수 없다** |
| **브로드캐스트** | 서명본을 노드에 전달하는 일. 서명과 **다른 단계**다 |

🔴 **두 논스를 섞으면 안 된다.** `point_transactions.nonce` 컬럼은 이미 **인출 전용 EIP-712 논스**다. 이 티켓이 계정 논스를 위해 **`mintNonce` 라는 별도 칸**을 만든 이유가 그것이다([§4-1](#4-1-schemaprisma--컬럼-둘)).

---

## §1 왜 이 작업이 필요했나

### 1-1. 이중 민팅이 나는 경로가 셋이었다

356 이 민팅 전송을 요청 경로 밖으로 뺐다. 그런데 두 가지가 남아 있었다.

1. 전송이 여전히 **요청을 처리한 프로세스의 떠 있는 프로미스**였다
2. 식별 정보(`chainId`·`txHash`)가 **브로드캐스트가 끝난 뒤에야** DB 에 적혔다

복구 루틴은 `PAID` + `txHash` NULL + 30분 경과인 줄을 집어 **`mint` 를 새로 불렀다.** 즉 *"해시가 안 적혀 있다"* 를 *"안 갔다"* 로 읽었다. 그런데 해시가 안 적히는 경로가 셋이었다.

| 창 | 무슨 일이 | 실제로는 | 30분 뒤 | 결과 |
|---|---|---|---|---|
| **W1** | 브로드캐스트 후 프로세스가 죽는다 | **갔다** | 신규 논스 재민팅 | 🔴 **이중 민팅** |
| **W2** | 해시 UPDATE 가 실패한다 (`recordSentTx` 가 실패를 삼켰다) | **갔다** | 같음 | 🔴 **이중 민팅** |
| **W3** | `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` | **모른다** | 같음 | 🔴 **이중 민팅 가능** |

완료 기준 1·2·3·4 가 정확히 이 셋을 가리킨다.

### 1-2. 셋 다 원인이 하나였다

**식별자를 브로드캐스트 *전에* 영속화하지 않았고, 재전송이 *새* 트랜잭션이었다.**

정책 §5-1 ③ 이 이미 처방을 적어 뒀다 — *"357 이 전송 식별정보(계정 nonce·서명된 트랜잭션)를 영속화하므로, 재전송이 필요하면 **같은 트랜잭션을 그대로 다시 브로드캐스트**한다."*

### 1-3. 네 가지를 결정했다

티켓 본문이 *"…의 영속화와 재전송 방식을 **결정**하여"* 라고 쓴 부분이다. 계획서에서 선택지를 제시해 승인받았다.

| # | 결정 | 대안 | 근거 |
|---|---|---|---|
| 1 | **서명 후 영속화 → 같은 `rawTx` 재브로드캐스트** | 같은 논스로 재서명 / 포트 안 바꾸고 체인 조회 | 정책 §5-1 ③ 이 정한 것이고, 358 의 `(chainId, txHash)` 계약(전송 **전에** 확정)을 유일하게 지킨다. 조회 방식은 W2 에서 식별자가 없어 완료 기준 3 을 못 채운다 |
| 2 | **`point_transactions` 에 컬럼 2개** | `charge_mint_jobs` 테이블 신설 | 상태 정본이 하나로 유지된다. 방향별 nullable 컬럼은 이미 그 표의 관례(`paymentId`·`softGranted`·`reservedHard`) |
| 3 | **기존 복구 루틴을 워커가 흡수** | 조건을 좁혀 병존 / 359 에 넘김 | 병존하면 둘이 **같은 후보 집합을 다퉈** 이 티켓이 막으려는 이중 민팅이 우리 코드 두 개 사이에서 난다 |
| 4 | **깨우기 신호(nudge)를 만들지 않는다** | 요청 경로가 워커를 깨운다 | 사용자는 이미 Soft 를 받고 응답을 받았다. 요청 경로가 워커를 건드리면 356 이 없앤 떠 있는 프로미스가 되살아난다 |

---

## §2 구조 — 무엇이 어디에 생겼는가

### 2-1. 파일 트리

```text
be/
├── prisma/
│   ├── schema.prisma                               (수정) mintNonce · mintRawTx
│   └── migrations/20260909043851_charge_mint_send_identity/   (신규) ADD COLUMN 둘
├── src/
│   ├── clients/chain/
│   │   ├── admin-tx.port.ts                        (수정) ★ SignedTx · signMint · broadcast / mint 제거
│   │   └── adapters/
│   │       ├── rpc-admin-tx.adapter.ts             (수정) ★ 논스 배정 · 서명 · 재브로드캐스트 흡수
│   │       ├── mock-admin-tx.adapter.ts            (수정) 서명·브로드캐스트 분리 모사
│   │       └── mock-admin-tx.adapter.spec.ts       (수정)
│   ├── common/config/
│   │   ├── env.schema.ts                           (수정) CHARGE_MINT_POLL_MS (구 RECOVERY_POLL_MS)
│   │   └── env.schema.spec.ts                      (수정)
│   └── modules/point-transactions/
│       ├── charge-mint.worker.ts                   (신규) ★★ 이 티켓의 본체
│       ├── charge-mint.worker.spec.ts              (신규) 18건
│       ├── charge-mint.scheduler.ts                (이름 변경 ← charge-recovery.scheduler.ts)
│       ├── charge-fail-reason.ts                   (신규) REFUND_REQUIRED · truncate 공용화
│       ├── point-transactions.service.ts           (수정) 전송 경로 **제거** (−416줄)
│       ├── point-transactions.service.spec.ts      (수정) 전송 스펙을 워커로 이전
│       ├── point-transactions.module.ts            (수정) 워커 등록
│       ├── withdrawals.service.ts                  (수정) 주석 상호 참조 1건
│       └── withdrawal-recovery.scheduler.ts        (수정) 주석 상호 참조 1건
├── test/
│   ├── charge-mint.integration-spec.ts             (이름 변경 + 재작성) 17건
│   ├── charge-soft-grant.e2e-spec.ts               (수정) 대기점 → worker.runOnce()
│   └── point-charge.e2e-spec.ts                    (수정) 같음
└── .env.example                                    (수정) 두 변수 설명 갱신
```

**충전 서비스가 416줄 줄었고 워커가 그만큼 생겼다.** 옮긴 것이 대부분이고, 새로 쓴 것은 서명·영속화·브로드캐스트의 순서와 차단 논리다.

### 2-2. 흐름이 어떻게 바뀌었나

```text
이전 (356)
  ┌─ 한 트랜잭션 ────────────────┐
  │ ① INSERT (PAID)              │
  │ ② grantSoft                  │
  └──────────────────────────────┘
  ③ 응답
  ④ startMint() — 떠 있는 프로미스
       adminTx.mint()      ← 서명 + 브로드캐스트가 한 덩어리
       recordSentTx()      ← 끝난 뒤에 chainId·txHash UPDATE (실패를 삼킨다)
     ⋯ 프로세스가 죽거나 UPDATE 가 실패하면 txHash NULL 로 남는다 ⋯
  ⑤ 30분 뒤 복구 루틴이 **신규 논스로 재민팅**

이후 (357)
  ┌─ 한 트랜잭션 ────────────────┐
  │ ① INSERT (PAID)              │  ← mintRawTx NULL = 아직 서명 안 함
  │ ② grantSoft                  │
  └──────────────────────────────┘
  ③ 응답 — **체인을 부르지 않는다. 떠 있는 프로미스가 없다**

  ⋯ 워커 (CHARGE_MINT_POLL_MS 주기) ⋯

  1차: mintRawTx 있음 + 임계 경과  → broadcast(같은 바이트)
  2차: mintRawTx NULL             → signMint → UPDATE(4칸) → broadcast
                                                 🔴 브로드캐스트 **전**
```

### 2-3. 작업 상태가 컬럼 하나로 표현된다

**상태 컬럼을 새로 만들지 않았다.** `mintRawTx` 의 NULL 여부가 곧 작업 상태다.

| `mintRawTx` | 뜻 | 어느 통과가 집는가 | 체인에 갔나 |
|---|---|---|---|
| **NULL** | 아직 서명 안 했다 | 2차 (최초 전송) | **확실히 안 갔다** |
| **값 있음** | 서명했다 | 1차 (재브로드캐스트) | 갔을 수 있다 |

그 표식은 **DB 에 커밋된 값**이라 프로세스 재시작을 견딘다. 356 의 인메모리 집합(`mintSends`)이 하던 일을 컬럼 하나가 대신한다.

---

## §3 코드 — 무엇을 왜 그렇게 썼는가

### 3-1. `mintRawTx` 의 NULL 여부가 작업 상태다

[`charge-mint.worker.ts`](../../../be/src/modules/point-transactions/charge-mint.worker.ts) 의 두 후보 조회가 그것이다.

```ts
// 1차 — 이미 서명된 줄
where: { direction: CHARGE, status: PAID, mintRawTx: { not: null }, updatedAt: { lte: threshold } }
orderBy: { mintNonce: 'asc' }

// 2차 — 아직 서명 안 한 줄
where: { direction: CHARGE, status: PAID, mintRawTx: null, txHash: null }
orderBy: { createdAt: 'asc' }
```

**W1(재시작)이 여기서 닫힌다.** 프로세스가 브로드캐스트 도중 죽어도 `mintRawTx` 가 DB 에 있으므로, 다음 부팅의 1차 통과가 **같은 바이트**로 이어받는다. 다시 서명하지 않는다.

#### 최초 전송에는 30분 임계를 적용하지 않는다

356 까지는 재전송 임계(`CHARGE_REMINT_AFTER_MINUTES`)가 유일한 전송 경로였다. 이제 **서명 여부가 상태를 가르므로** 방금 만들어진 줄도 즉시 후보다. 그러지 않으면 선지급 뒤 30분간 민팅이 나가지 않는다.

임계값의 뜻이 바뀌었다 — **재브로드캐스트 백오프 전용**이다([§4-3](#4-3-환경변수--하나를-이름부터-바꿨다)).

#### 2차 조회가 `txHash: null` 도 보는 이유 — 이관 경계 방어

이 티켓 이후로는 네 칸이 **한 UPDATE 로 함께** 들어가므로 *"해시는 있는데 서명본이 없는"* 줄은 만들어지지 않는다. 그런데 **356 이 만든 줄에는 그런 것이 있을 수 있다** — 그쪽은 브로드캐스트 **후에** `chainId`·`txHash` 만 적었고 `mintRawTx` 칸은 아직 없었다.

`mintRawTx` NULL 만 보면 그 줄이 *"아직 안 보냈다"* 로 읽혀 **신규 논스로 다시 민팅된다.** 해시가 있다는 것은 356 이 실제로 브로드캐스트했다는 뜻이라 **그것이 곧 이중 민팅이다.**

두 칸을 함께 보면 그 줄은 어느 통과에도 잡히지 않고 확정 판정(358)이나 359 의 판별에 맡겨진다 — **재민팅보다 보류가 맞다.** 스펙과 음성 시험이 이 조건을 지킨다.

### 3-2. 순서가 설계다 — 영속화가 브로드캐스트보다 먼저다

```ts
// ① 서명만. 해시·논스가 여기서 확정된다 (체인에는 아무것도 안 갔다)
signed = await this.adminTx.signMint(row.user.walletAddress, row.amount);

// ② 🔴 브로드캐스트 전에 저장한다. 실패하면 보내지 않고 그 틱을 끝낸다
if (!(await this.persistIdentity(row.id, signed))) {
  result.blocked = true;
  return;
}

// ③ 실패해도 식별자는 이미 DB 에 있다
await this.adminTx.broadcast(signed.rawTx);
```

**②가 ③보다 먼저인 것이 완료 기준 3(전송 직후 DB 실패) 그 자체다.** DB 가 실패할 수 있는 시점에는 체인에 아무것도 없고, 체인에 뭔가 있는 시점에는 식별자가 이미 DB 에 있다. **그래서 *"보냈는지 모르는"* 줄이 사라진다.**

#### `persistIdentity` 는 실패를 삼키지 않는다 — 356 과 반대다

356 의 `recordSentTx` 는 실패를 **삼켰다.** 그 시점에 민팅이 이미 나가 있어 삼키는 것 말고 할 수 있는 일이 없었기 때문이다(에러로 올리면 성사된 충전을 실패로 보고하게 된다).

순서가 바뀌어 **아직 안 나갔으므로** 이제는 삼켜서는 안 된다. 삼키고 브로드캐스트하면 식별자 없는 전송이 되어 이 티켓이 닫으려는 창이 그대로 열린다. 그래서 `boolean` 을 돌려주고, `false` 면 **브로드캐스트하지 않는다.**

#### 네 칸을 한 UPDATE 로 넣는다

`chainId` · `txHash` · `mintNonce` · `mintRawTx` 다. 갈라지면 *"해시는 있는데 서명본이 없는"* 줄이 생긴다 — 재브로드캐스트할 바이트가 없어 영원히 전송되지 않고, 확정 판정(358)은 `txHash` 로 짝을 찾으므로 **오지 않을 로그를 기다린다.**

### 3-3. 막힌 논스 뒤에 새 서명을 쌓지 않는다

**1차(재브로드캐스트)가 2차(신규 서명)보다 먼저**이고, 결과 불명이 하나라도 나오면 그 틱의 신규 서명을 멈춘다.

```ts
await this.rebroadcastSigned(now, result);
if (!result.blocked) await this.signAndSend(result);
```

#### 왜 그 순서여야 하나

**계정 논스는 순차 자원이다.** 관리자 지갑은 `createEvent` · `settle` · `cancel` 도 보낸다. 서명만 되고 브로드캐스트되지 않은 논스 N 이 남아 있는 상태에서 새 충전을 서명하면 **그것도 N 을 받는다** — 체인의 pending 논스가 아직 N 이기 때문이다. 그러면 채굴될 수 없는 서명본이 쌓인다.

1차가 먼저 N 을 뚫으면 pending 논스가 N+1 로 올라가 2차가 안전해진다.

#### 확실한 실패는 차단하지 않는다

| 실패 | 논스를 썼나 | 처리 |
|---|---|---|
| `REVERTED` · `INSUFFICIENT_GAS_FUNDS` | **안 썼다** (`estimateGas` 에서 터져 서명 전이다) | 그 줄만 `FAILED` 로 접고 **다음 줄을 계속** 처리 |
| `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` | 모른다 / 썼을 수 있다 | `blocked` — 그 틱을 끝낸다 |

⚠️ **감수하는 것**: 막힌 줄 하나가 그 틱의 신규 민팅 전부를 멈춘다. 그러나 **체인에서는 이미 그렇다** — 순차 논스가 그것을 강제한다. DB 가 그 사실을 반영하는 쪽이 채굴 불가능한 서명을 쌓는 쪽보다 낫다.

#### 중복 실행

`ChargeMintScheduler` 의 `isRunning` 이 틱 중복 진입을 막는다(356 의 장치 그대로). 그것을 넘어도 **후보 조건이 2차 방어**다 — 서명이 끝난 줄은 `mintRawTx` 가 채워져 최초 전송 후보에서 빠진다.

### 3-4. 재전송은 같은 바이트다

1차 통과는 `signMint` 를 **부르지 않는다.** `mintRawTx` 를 그대로 `broadcast` 에 넘긴다.

```ts
await this.adminTx.broadcast(row.mintRawTx);
```

**W3(결과 불명)이 여기서 닫힌다.** 같은 바이트는 같은 트랜잭션이라 두 번 채굴될 수 없다. 이미 채굴됐으면 노드가 거절하고, 안 갔으면 나간다.

#### 노드의 "이미 처리했다" 응답을 성공으로 흡수한다

[`rpc-admin-tx.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts) 의 `isAlreadyBroadcast` 다.

| 응답 | 뜻 |
|---|---|
| `already known` · `already exists` | 같은 트랜잭션이 이미 멤풀에 있다 |
| `nonce too low` (`NONCE_EXPIRED`) | 그 논스는 이미 채굴됐다 |

**오류로 올리면 호출자가 실제로 성사된 민팅을 실패로 뒤집는다.**

🔴 **문자열까지 보는 이유**: 노드 구현마다 분류가 다르다. Hardhat 은 `already known` 을 일반 서버 오류로 올리고, ethers 는 `nonce too low` 만 `NONCE_EXPIRED` 로 매핑한다. 코드만 보면 **Hardhat 에서 재브로드캐스트가 실패로 기록된다.**

### 3-5. 순서 보장 장치를 만들지 않았다 — 이것도 완료 기준이다

완료 기준 5 *"호출 순서만으로 베팅 실행 순서를 보장하지 않는다"* 는 **금지 조항**이다. 그래서 이행은 *"만들지 않는 것"* 이다.

2차 통과는 `createdAt` 오름차순으로 훑어 **먼저 결제한 사람부터 서명한다.** 그것은 공정함을 위한 정렬이고 **보장이 아니다** — 논스는 순차지만 채굴은 블록 단위이고, 베팅은 애초에 이 워커가 아니라 릴레이어의 배치 편성을 거친다. 정책 §4 도 같은 말을 한다(*"접수 순서는 애초에 온체인 반영 순서를 보장하지 않는다"*).

### 3-6. `signMint` — 논스 배정을 직접 한다

**`NonceManager.signTransaction()` 은 논스를 배정하지 않는다.** ethers 6.17.0 소스를 직접 읽어 확인했다 — 감싼 지갑에 그냥 위임하고, 논스를 배정하는 것은 `sendTransaction` 뿐이다.

```ts
const noncePromise = this.signer.getNonce('pending');
this.signer.increment();                    // 🔴 await 보다 먼저

const populated = await this.token.mint.populateTransaction(to, amount);
const request = await this.signer.populateTransaction({
  ...populated,
  nonce: await noncePromise,
});
const rawTx = await this.signer.signTransaction(request);
const signed = Transaction.from(rawTx);     // 해시는 서명된 RLP 의 keccak256
```

🔴 **`increment()` 를 `await` 보다 먼저 하는 것이 중요하다.** `sendTransaction` 이 그렇게 하는 이유가 있다 — 순번을 예약한 뒤에 기다리면 동시 호출이 서로 다른 논스를 받는다. 반대로 하면 관리자 지갑의 다른 전송(`createEvent`·`settle`·`cancel`)과 겹칠 때 **둘이 같은 논스를 받아** 하나가 다른 하나를 밀어낸다 — `NonceManager` 를 쓰는 이유 자체가 그것이다. **다른 사람 코드 경로를 깨뜨리지 않으려고 기존 불변식을 그대로 옮겼다.**

**확실한 실패가 서명 전에 드러난다**: `populateTransaction` 이 `estimateGas` 를 부르므로 `REVERTED` · `INSUFFICIENT_GAS_FUNDS` 는 서명 전에 터진다. 즉 그 둘은 체인에 아무것도 가지 않았음이 확실하고, 호출자가 Soft 를 회수해도 안전하다.

### 3-7. `mint()` 를 지웠다

`AdminTxPort` 에서 `mint(to, amount)` 를 제거하고 `signMint` · `broadcast` 로 나눴다. **호출자가 충전 경로 둘뿐이었고 이 티켓이 둘 다 대체한다** — `betting-events.service.ts` 는 `createEvent`·`settle`·`cancel` 만 쓴다. 남겨 두면 *"요청 경로에서 체인을 부를 수 있다"* 는 길이 열린 채로 남는다.

`SentTx` 와 `SignedTx` 를 **다른 타입으로 뒀다.** 칸이 겹치지만 **얻는 시점이 다르다** — `SentTx` 는 *"보냈다"* 의 결과이고 `SignedTx` 는 *"보내기 전"* 의 상태다. 합치면 *"이 값이 브로드캐스트된 트랜잭션의 것인가"* 를 타입이 말해 주지 못한다.

### 3-8. 충전 서비스가 체인 포트를 놓았다

```ts
constructor(
  private readonly prisma: PrismaService,
  private readonly config: ConfigService<Env, true>,
) {}
```

`ADMIN_TX_PORT` 주입이 사라졌다. 서비스가 그것을 들고 있으면 요청 경로에서 체인을 부르는 길이 다시 열리고, 그것이 356 이 없앤 *"응답 뒤에 떠 있는 프로미스"* 다. `startMint` · `whenMintSendsSettled` · `mintSends` · `recordSentTx` · `onSendFailure` · `recoverUnsentCharges` · `markRemintFailure` 를 모두 제거했다.

### 3-9. `charge-fail-reason.ts` — 접두사 규약을 공용화했다

`REFUND_REQUIRED:` 를 붙이는 곳이 **둘**이 됐다.

| 어디서 | 언제 |
|---|---|
| `point-transactions.service.ts` | 선지급 한도 초과 |
| `charge-mint.worker.ts` | 민팅 전송의 **확실한** 실패 |

두 파일이 각자 문자열을 들면 한쪽만 고쳐져 운영 질의(`fail_reason LIKE 'REFUND_REQUIRED:%'`)가 절반을 놓친다. `truncate` 도 함께 옮겼다.

⚠️ `withdrawals.service.ts` 에 `truncate` 사본이 **여전히 있다.** 이관 전부터 있던 중복이고 인출 경로는 이 티켓의 범위가 아니라 건드리지 않았다 — [§6-2](#6-2-보고만-하고-지우지-않은-것) 참고.

---

## §4 스키마 · 설정

### 4-1. `schema.prisma` — 컬럼 둘

```prisma
mintNonce Int?
mintRawTx String? @db.Text
```

마이그레이션은 **`ADD COLUMN` 둘뿐**이고 기존 데이터를 건드리지 않는다.

```sql
ALTER TABLE "point_transactions" ADD COLUMN "mintNonce" INTEGER,
ADD COLUMN "mintRawTx" TEXT;
```

**기존 `PAID` 줄은 두 칸이 NULL 로 들어간다.** 그래서 이관 직후 그 줄들은 **재브로드캐스트 후보가 아니라 최초 전송 후보**가 된다.

⚠️ **그것이 의도한 동작이다.** 그 줄들은 `txHash` 가 없어서(있으면 그건 356 이 성공적으로 보낸 줄이고 여전히 `PAID` 로 확정 대기 중일 수 있다) 이관 전 기준으로도 재민팅 대상이었다. 다만 **`txHash` 는 있고 `mintRawTx` 는 없는 줄**이 이관 경계에 남는다 — [§6-3](#6-3-남은-위험) 위험 1.

🔴 **`mintNonce` 는 기존 `nonce` 컬럼과 다른 것이다.** 그쪽은 인출의 EIP-712 비트맵 논스(`VarChar(78)`, 순서 없음)다. 재사용하면 재전송이 서명 재사용 판정에 걸린다.

**`mintRawTx` 에 `VarChar` 상한을 두지 않았다.** 민팅은 인자 둘짜리 호출이라 실제로는 200바이트 남짓이지만, 상한을 잘못 잡으면 INSERT 가 아니라 **UPDATE 가 터진다** — 그 시점에 브로드캐스트는 아직 안 했으므로 유실은 없지만 그 줄은 영원히 전송되지 않는다.

### 4-2. 왜 별도 테이블이 아닌가

| | 선택한 것 (컬럼 2개) | 대안 (`charge_mint_jobs`) |
|---|---|---|
| 상태 정본 | **하나** — 원장 줄 | **둘** — 원장과 작업을 맞춰야 한다 |
| 358 의 조회 | 그대로 (`chainId`·`txHash` 가 같은 줄에) | 조인 필요 |
| 방향별 nullable 관례 | 이미 그 패턴 (`paymentId`·`softGranted`·`reservedHard`) | 새 패턴 |

작업 큐가 충전 하나뿐인데 테이블을 만들면 상태 정본이 둘이 된다.

### 4-3. 환경변수 — 하나를 이름부터 바꿨다

| 변수 | 변화 | 뜻 |
|---|---|---|
| `CHARGE_MINT_POLL_MS` | **신규** (구 `CHARGE_RECOVERY_POLL_MS`, 기본값 60000 → **3000**) | 전송 처리기 폴링 주기. **이 주기가 곧 선지급과 민팅 전송 사이의 지연이다** |
| `CHARGE_REMINT_AFTER_MINUTES` | **뜻이 바뀜** (기본값 없음은 유지) | *"미전송 재민팅 임계"* → **재브로드캐스트 백오프** |

**이름을 바꾼 이유**: 워커가 복구 루틴을 흡수해 이제 그 주기가 **최초 전송까지** 지배한다. *"recovery"* 라는 이름이 거짓이 된다. 변수를 새로 추가하는 대신 이름을 바꿔 **하나로 유지했다** — 폴링 루프가 하나뿐인데 변수가 둘이면 어느 것이 무엇을 도는지 알 수 없다.

**기본값을 3000 으로 낮춘 이유**: 60초면 선지급 뒤 최대 1분간 민팅이 나가지 않는다. `MINT_FINALITY_POLL_MS` 와 같은 값으로 맞췄고, 후보 조회가 인덱스를 타는 가벼운 질의라 3초도 부담이 아니다.

**`CHARGE_REMINT_AFTER_MINUTES` 는 여전히 기본값이 없다.** 다만 **위험의 성질이 바뀌었다** — 이전에는 짧게 잡으면 신규 논스 재민팅으로 **이중 지급**이 났다. 지금은 같은 서명본을 다시 보내므로 두 번 채굴될 수 없고, 짧게 잡으면 *"정상 채굴 대기 중인 트랜잭션을 무의미하게 다시 보내 노드를 두드린다"* 로 끝난다. 그래도 환경마다 맞는 값이 다르고 틀려도 조용히 오작동하므로 기본값을 두지 않았다.

---

## §5 계약 · 인접 티켓

### 5-1. 356 이 남긴 두 구멍이 닫혔다

| 356 결과 문서가 남긴 것 | 이 티켓에서 |
|---|---|
| §5-3 위험 2 — *"응답 뒤에 시작한 전송은 프로세스 종료를 견디지 못한다. **종료 훅에 연결하지 않았다** — 워커와 그 수명 관리는 357 의 것"* | ✅ 전송이 스케줄러 틱 안에서만 일어나고 `onModuleDestroy` 가 그것을 기다린다. 강제 종료돼도 `mintRawTx` 가 남아 다음 부팅의 1차 통과가 이어받는다 |
| §5-2 — *"민팅 작업을 담는 별도 구조를 만들지 않았다 … **이 항목은 357 과 함께 완성된다**"* | ✅ `mintNonce`·`mintRawTx` 가 그 구조다. 티켓 356 본문의 *"비동기 민팅 작업을 하나의 DB 트랜잭션으로 기록한다"* 가 이제 채워졌다 — 원장 줄 자체가 작업 대기 줄이다 |

### 5-2. 358 에 주는 것 — 계약이 이제 실제로 지켜진다

354 §7-3 의 계약은 *"358 은 `(chainId, txHash)` 로 영수증을 조회해 판정한다. **357 이 전송 전에 그 값을 영속화한다**"* 였다.

**358 은 그것을 기다리지 않고 머지됐다.** 358 결과 문서가 *"`recordSentTx` 가 충전 줄에 `chainId` 와 `txHash` 를 적어 두므로(develop 에 이미 있다 — 357 을 기다릴 필요가 없었다)"* 라고 적었고, `txHash` 가 없는 줄은 FIFO 로 폴백했다.

| | 이전 | 이후 |
|---|---|---|
| `txHash` 가 적히는 시점 | 브로드캐스트 **후** | 브로드캐스트 **전** |
| 비는 경우 | W1 · W2 · W3 (세 창) | **없다** — 서명하면 반드시 적힌 뒤에 보낸다 |
| 358 의 FIFO 폴백 | 그 세 창에서 실제로 쓰였다 | **이관 이전 줄에만 남는다** |

**358 의 코드는 한 줄도 바꾸지 않았다.** 폴백 경로는 그대로 두는 것이 맞다 — 이관 이전 줄이 있다.

### 5-3. 359 에 넘기는 것

이 티켓은 *"같은 트랜잭션을 다시 보낸다"* 는 **수단**만 만들었다. *"언제 보류하고 언제 회수하나"* 는 359 다.

| 359 가 쓸 수 있는 것 | 무엇 |
|---|---|
| 재전송 수단 | `ChargeMintWorker` 의 1차 통과. 같은 바이트를 다시 보내는 것이라 **호출해도 이중 민팅이 아니다** |
| 판별 재료 | `mintRawTx` NULL 여부 = *"확실히 안 갔다 / 갔을 수 있다"*. `mintNonce` = 체인 조회 키 |
| 실패 표시 | `REFUND_REQUIRED:` (확실 실패) · `MINT_SEND_UNKNOWN:` (결과 불명) |
| 아직 없는 것 | `CHARGE_REMINT_MAX_ATTEMPTS` · 시도 횟수 컬럼. 읽는 코드가 359 에 있다 |

⚠️ **`REMINT_FAILED:` 접두사가 사라졌다.** 그 자리를 `MINT_SEND_UNKNOWN:` 이 대신한다 — 재전송이 더는 새 민팅이 아니라 *"실패한 재민팅"* 이라는 개념 자체가 없어졌다. **`REFUND_REQUIRED:` 는 그대로다**(운영 질의가 그것을 쓴다).

---

## §6 검증 결과

### 6-1. 실제로 돌린 것

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest` (단위) | ✅ **40 suite · 768건 전부 통과** |
| `pnpm --filter be exec jest --config test/jest-e2e.json` | ✅ **33 suite · 615건 통과** (3 suite · 29건 조건부 skip, 6 todo) |
| `pnpm --filter be exec jest --config test/jest-e2e.json --testPathPatterns charge-mint` | ✅ 신규 통합 스펙 **17건** (워커 단위 스펙은 **18건**) |
| `pnpm depcruise` | ✅ 위반 0 (264 모듈 · 1083 의존) |
| `pnpm lint` | ✅ 통과 (`be` · `@app/shared`) — 첫 실행에서 prettier 5건 + `require-await` 1건이 걸려 정리했다 |
| `pnpm typecheck` (루트) | ❌ `contracts` 의 `dotenv` 타입 해석 실패. **기존 환경 문제이고 `contracts` 는 한 줄도 건드리지 않았다**(`git status contracts` 가 비어 있다) |
| `pnpm --filter be --filter @app/shared --filter fe typecheck` | ✅ 셋 다 통과 |
| `prisma migrate dev` (로컬) · `prisma migrate deploy` (test DB) | ✅ `20260909043851_charge_mint_send_identity` 적용 |

### 6-2. 완료 기준별로 무엇이 그것을 지키는가

| # | 검증 | 어떻게 | 어디 |
|---|---|---|---|
| **W1** | **재시작** | `mintRawTx` 있고 미확정인 줄을 심고 새 워커 인스턴스로 틱 → **서명이 일어나지 않고** 같은 바이트로 브로드캐스트 1회 | 단위 + 통합 |
| **W2** | **전송 직후 DB 실패** | 식별자 UPDATE 를 실패시킴 → **브로드캐스트가 일어나지 않음**을 목의 호출 기록으로 확인 | 단위 |
| **W3** | **결과 불명** | `CHAIN_UNREACHABLE` → `PAID` 유지 · Soft 유지 · `mintRawTx` **불변** · 재시도가 같은 바이트 | 단위 + 통합 |
| 1 | 순서 | `signMint` → `update` → `broadcast` 를 목이 기록한 순서로 단정 | 단위 |
| 2 | 네 칸 한 UPDATE | `chainId`·`txHash`·`mintNonce`·`mintRawTx` 가 한 `update` 인자에 | 단위 |
| 3 | 저장 바이트 = 보낸 바이트 | 실 DB 의 `mintRawTx` 와 목이 받은 `broadcast` 인자 비교 | 통합 |
| 4 | 최초 전송에 임계 없음 | 방금 만든 `PAID` 줄이 즉시 후보인지 | 통합 |
| 5 | **다시 서명 안 함** | 보낸 뒤 두 번째 틱 → 서명 1회 · 브로드캐스트 1회 | 통합 |
| 6 | 후보 조건 | 최초 전송 조회의 `where` 가 `mintRawTx: null` 인지 | 단위 |
| **6-1** | **이관 경계 방어** | `txHash` 있고 `mintRawTx` 없는 줄(356 이 남긴 모양)에 **서명·브로드캐스트가 0회** | 단위 + 통합 |
| 7 | **차단 전파** | 1차가 결과 불명 → 2차의 `signMint` 가 **0회** | 단위 + 통합 |
| 8 | 확실 실패는 차단 안 함 | 서명 `REVERTED` → 그 줄만 접고 다음 줄 계속 (`signMint` 2회) | 단위 + 통합 |
| 9 | 확실 실패 회수 | `FAILED` + `REFUND_REQUIRED:` + `clawbackSoft` 실행 | 단위 + 통합 |
| 10 | 결과 불명은 회수 안 함 | 상태 불변 · `MINT_SEND_UNKNOWN:` · `$executeRaw` **미호출** | 단위 |
| 11 | `NONCE_CONFLICT` 도 `PAID` | `failed: 0` · 회수 없음 | 단위 |
| 12 | 백오프 | 실패 후 `updatedAt` 이 밀려 두 번째 틱이 안 집는지 | 통합 |
| 13 | 논스 순서 | 1차의 `orderBy` 가 `{ mintNonce: 'asc' }` | 단위 |
| 14 | 임계 계산 | 45분 설정 → `updatedAt.lte` 가 정확히 45분 전인지 | 단위 |
| 15 | 방향·상태 격리 | `WITHDRAW` · `COMPLETED` · `FAILED` · `REQUESTED` 줄을 안 집는지 | 통합 |
| 16 | 확정 대기 줄 보호 | 좌표(`logIndex`)까지 있는 줄을 **다시 서명하지 않는지** | 통합 |
| 17 | 잔액 불변 | 워커가 `availableForBet` 를 안 건드리는지 | 통합 |
| 18 | 요청 경로가 체인을 안 부름 | `createCharge` 의 호출 순서가 `['insert', 'grant']` — **`'mint'` 가 없다** | 단위 |
| 19 | 요청 경로가 식별자를 안 씀 | INSERT·UPDATE 인자에 네 칸이 없는지 | 단위 |
| 20 | 사유 절단 | 400자 revert 사유가 255자로 | 단위 |
| 21 | 서명 = 브로드캐스트 안 함 | 목의 `signMint` 후 `broadcasts` 가 빈지 | 어댑터 단위 |
| 22 | 채굴된 것 재브로드캐스트 흡수 | `markMined` 후 `NONCE_CONFLICT` 를 걸어도 resolve | 어댑터 단위 |
| 23 | 논스 공간 공유 | `cancel` → `signMint` 논스가 0, 1 로 이어지는지 | 어댑터 단위 |
| 24 | 선지급 회귀 | 356 의 e2e 14건이 그대로 통과 | e2e |
| 25 | 확정 판정 회귀 | 358 의 스펙이 그대로 통과 | e2e |

### 6-3. 음성 시험 — 가드가 실제로 잡는지 확인했다

설계를 되돌리는 버그를 주입해 **스펙이 실패하는지** 확인했다.

| 주입한 버그 | 결과 |
|---|---|
| **영속화보다 브로드캐스트를 먼저** (357 이 닫은 창을 되돌린다) | ✅ 잡음 — **3건 실패** (순서 · 저장 실패 시 미전송 · 두 통과 순서) |
| **재전송을 신규 논스 재서명으로** (357 전 동작) | ✅ 잡음 — **4건 실패** (같은 바이트 · 재시작 이어받기 · 차단 전파 2건) |
| **2차 조회에서 `txHash: null` 조건 제거** (이관 경계 방어를 되돌린다) | ✅ 잡음 — 단위 1건 + 통합 1건 실패 |

주입 후 원본을 복원하고(scratchpad 사본과 `diff` 로 동일함 확인) 단위·e2e 를 다시 돌려 전부 통과함을 확인했다.

---

## §7 아직 안 끝난 것 · 남은 위험

### 7-1. 실행하지 못한 검증

| 항목 | 왜 |
|---|---|
| **RPC 체인 통합 스펙 3개** (`rpc-chain` · `rpc-claim` · `rpc-withdrawal`, 29건) | 로컬 Hardhat 노드에 컨트랙트가 배포돼 있지 않아 `describe.skip` 으로 넘어간다(기존 규약). 이 티켓이 그 스펙을 고치지는 않았다 |
| **실제 노드에서의 `signMint` · `broadcast`** | `RpcAdminTxAdapter` 의 새 경로는 **목으로 검증되지 않는다.** ABI 셀렉터 스펙은 통과하지만 `populateTransaction` → `signTransaction` → `broadcastTransaction` 실동작은 실 노드가 필요하다 — [§7-3](#7-3-남은-위험) 위험 3 |
| **`isAlreadyBroadcast` 의 실제 노드 응답 문자열** | Hardhat·Amoy 가 실제로 무엇을 돌려주는지 실측하지 못했다. 문자열 3종 + `NONCE_EXPIRED` 로 넓게 잡았다 — 위험 4 |
| `pnpm typecheck` · `pnpm test` (루트) | `contracts` 가 `dotenv` 미설치로 실패한다. **기존 환경 문제**이고 `contracts` 는 건드리지 않았다 |

⚠️ 실행 환경의 Node 가 **v24.18.0** 이라 `engines`(`>=22 <23`)와 어긋나 pnpm 이 매번 경고한다. 기존 상태다.

### 7-2. 보고만 하고 지우지 않은 것

CLAUDE.md 2-3 (*"관련 없는 dead code 는 보고만 하고 지우지 않는다"*)에 따라 남겼다.

| 무엇 | 어디 |
|---|---|
| `truncate` 함수가 **두 곳에 중복**돼 있다 | [`withdrawals.service.ts:760`](../../../be/src/modules/point-transactions/withdrawals.service.ts) 에 사본이 있다. 충전 쪽은 `charge-fail-reason.ts` 로 모았지만 인출 경로는 이 티켓 범위가 아니다. **이관 전부터 있던 중복**이다 |

### 7-3. 남은 위험

| # | 위험 | 완화 | 잔여 |
|---|---|---|---|
| 1 | **서명은 됐는데 `persistIdentity` 가 실패하면 인메모리 논스에 구멍이 생긴다.** 다음 서명이 N+1 을 받아 체인에서 채굴되지 않는다 | 그 틱을 `blocked` 로 끝내고 `logger.error` 를 남긴다. DB 한 줄 UPDATE 가 실패하는 상황이면 이미 DB 장애다 | **프로세스 재시작이 필요하다.** 어댑터의 `reset()` 은 서명·브로드캐스트 **실패** 시에만 불린다 — 영속화 실패는 어댑터가 알 수 없다 |
| 2 | **사전 서명은 가스 가격을 고정한다.** 가스가 오르면 그 트랜잭션은 영원히 채굴되지 않고, 논스가 순차라 **후속 관리자 트랜잭션(베팅 이벤트 생성·정산 포함)까지 막힌다** | 로컬 Hardhat 에는 가스 경쟁이 없다. 1차 통과가 막힌 논스를 최우선으로 뚫는다 | 🔴 **실체인에서는 실재한다.** 처방은 *같은 논스로 더 높은 가스에 재서명*(이중 민팅이 아니다 — 같은 논스는 하나만 채굴된다)이고, **이 티켓은 그것을 구현하지 않았다.** 후속 체인 전환 작업의 몫 |
| 3 | **`isAlreadyBroadcast` 가 문자열 매칭에 의존한다.** 노드가 다른 문구를 쓰면 재브로드캐스트가 실패로 기록된다 | `NONCE_EXPIRED` 코드 + 문자열 3종으로 넓게 잡았다 | 놓치면 `MINT_SEND_UNKNOWN:` 이 붙고 `PAID` 로 남는다 — **이중 민팅은 아니고** 다음 틱이 다시 보낸다. 조용한 오작동이 아니라 로그에 남는다 |
| 4 | **막힌 줄 하나가 그 틱의 신규 민팅 전부를 멈춘다** | 체인에서는 이미 그렇다(순차 논스). `SOFT_PENDING_MAX_COUNT` 가 그 사이 Soft 확산을 막는다 | 체인이 오래 죽으면 신규 충전이 Soft 만 받고 민팅이 나가지 않는다. 판별·복구는 359 |
| 5 | **`RpcAdminTxAdapter` 의 새 경로가 목으로 검증되지 않는다** | 기존 `mapEthersError` · ABI 셀렉터 스펙은 그대로 통과한다 | 실 노드 검증은 위 §7-1. `signMint` 가 실 노드에서 깨지면 **충전 민팅 전체가 멈춘다**(Soft 는 지급되므로 사용자에게는 확정 지연으로 보인다) |
| 6 | **`mintRawTx` 는 서명된 트랜잭션 바이트다** — 관리자 지갑의 서명이 DB 에 저장된다 | 개인키가 아니라 **이미 확정된 한 트랜잭션의 서명**이다. 유출돼도 그 민팅을 남이 브로드캐스트할 수 있을 뿐이고, 그것은 우리가 하려던 일이다 | 원장 조회 API 는 이 칸을 내보내지 않는다(`LEDGER_SELECT` 에 없다). **새 조회를 만들 때 이 칸을 넣지 않아야 한다** |

### 7-4. FE · 다른 파트에 알릴 것

| 받는 쪽 | 무엇 |
|---|---|
| **이예준 (358 · 362)** | 358 의 코드는 안 바꿨다. `(chainId, txHash)` 가 **전송 전에** 채워지므로 FIFO 폴백은 이관 이전 줄에만 쓰인다. 충전 응답의 좌표가 `null` 인 것은 356 그대로 |
| **이예준 (360 · 361)** | `AdminTxPort.mint` 가 없어졌다. `RelayerTxPort` 는 **손대지 않았다** — 베팅·인출·수령 경로는 그대로다 |
| **인프라** | 배포 시 `CHARGE_RECOVERY_POLL_MS` 를 설정해 두었다면 **`CHARGE_MINT_POLL_MS` 로 바꿔야 한다.** 안 바꾸면 기본값 3000 이 쓰이고 옛 변수는 조용히 무시된다 |
| **마이그레이션** | `ADD COLUMN` 둘뿐이고 롤백은 `DROP COLUMN` 둘이다. **데이터 이관·수동 정리가 필요 없다** — 356 이 남긴 *"해시는 있고 서명본은 없는"* 줄은 워커가 아예 집지 않도록 조건으로 막았다(§3-1) |
