# S15P21A503-609 · 수령·인출 온체인 전송을 큐 방식으로 전환

| | |
|---|---|
| **티켓** | [S15P21A503-609](https://ssafy.atlassian.net/browse/S15P21A503-609) |
| **제목** | [BE] 수령·인출 온체인 전송을 큐 방식으로 전환 |
| **브랜치** | `feature/S15P21A503-609-claim-withdraw-queue` (base `develop` = `785aac36`) |
| **담당** | 이예준 · **SP 5** · Medium · `BE` · 에픽 [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| **링크** | `relates to` [608](https://ssafy.atlassian.net/browse/S15P21A503-608) |
| **완료 기준** | ① 전송을 기다리지 않고 접수 응답 ② 워커가 배출하고 속도를 설정으로 조절 ③ 실패 시 상태·복구가 충전 민팅과 같은 방식 ④ 사용자가 진행 상태를 조회할 수 있다 |

---

## 1. 전제 확인 — 티켓이 맞다

두 경로 모두 **요청 핸들러 안에서** 전송한다.

```ts
// claims.service.ts:220        sent = await this.relayerTx.claimFor({ … });
// withdrawals.service.ts:267   sent = await this.relayerTx.withdrawFor({ … });
```

둘 다 응답에 **그 전송의 `txHash`** 를 싣는다. 동시 사용자 수만큼 전송이 한꺼번에 나가고,
백오프를 넣으면 그 대기가 그대로 HTTP 응답 지연이 된다.

---

## 2. 🔴 그런데 충전 민팅과 **구조가 다르다** — 저장소가 이미 적어 뒀다

```ts
// withdrawals.service.ts:375-379
// 충전(`charge-mint.worker.ts`)은 **민팅을 재전송**해서 푼다 — 백엔드가 직접 서명하므로
// 언제든 다시 보낼 수 있다. **인출은 재전송할 수 없다.**
// 사용자 서명의 `deadline` 이 10분이라, 임계값을 넘길 무렵엔 이미 만료돼 있다.
// 다시 하려면 사용자가 새로 서명해야 한다.
```

| | 충전 민팅 | **수령·인출** |
|---|---|---|
| 누가 서명하나 | **백엔드** | **사용자**(EIP-712) |
| 다시 보낼 수 있나 | ✅ 언제든 | ❌ **못 한다** |
| 시한 | 없다 | 🔴 **서명 `deadline` 10분** |

🔴 **티켓이 말한 *"충전 민팅과 같은 방식"* 은 큐의 *모양*까지만 같다.** 배출 정책은 같을
수 없다 — 충전은 늦어지면 다시 보내면 되지만, 여기서는 **10분을 넘기면 그 요청이 죽는다.**

### 그래서 큐가 반드시 만족해야 하는 것

```
접수 ──(배출 대기)──> 전송          전체가 서명 deadline(10분) 안이어야 한다
```

배출이 밀려 마감을 넘기면 **사용자가 다시 서명해야 하고**, 그 사실을 상태로 알려야 한다.
지금은 요청 안에서 즉시 보내므로 이 위험이 아예 없다 — **이 티켓이 새로 들이는 위험이다.**

⚠️ 10분은 넉넉하다(워커 주기가 초 단위다). 위험이 큰 게 아니라 **없던 실패 모드가
생긴다**는 뜻이고, 그것을 상태와 문구로 다뤄야 한다.

---

## 3. 🔴 수령과 인출의 비용이 전혀 다르다

### 인출 — 큐 행이 **이미 있다**

```prisma
// schema.prisma — model PointTransaction
signature  String?
nonce      String?   @db.VarChar(78)   // WITHDRAW 전용
deadline   DateTime? @db.Timestamptz(3)
status     String    @db.VarChar(30)
```

`reserveAndInsert` 가 전송 **전에** `REQUESTED` 행을 만들고 서명·논스·마감을 이미 저장한다.
**큐에 필요한 것이 전부 갖춰져 있다.**

게다가 `recoverStrandedWithdrawals` 가 이미 **`REQUESTED` + `txHash` NULL + 오래된 것**을
훑는다 — 워커의 후보 질의와 같은 모양이다.

➡️ **마이그레이션 없이, 전송 호출을 요청에서 워커로 옮기는 일**에 가깝다.

### 수령 — 저장할 자리가 **없다**

```prisma
// model Bet — 수령 관련 전부
payoutAmount BigInt?
claimedAt    DateTime? @db.Timestamptz(3)
claimTxHash  String?   @db.VarChar(66)
```

**서명·논스·마감을 적을 칸이 없다.** 지금은 요청 안에서 즉시 쓰고 버리기 때문이다. 큐로
바꾸면 그 셋을 영속화해야 하고, *"접수됨 / 전송됨 / 만료됨"* 을 나타낼 상태도 필요하다.

➡️ **마이그레이션 + 새 상태 모델**이 든다. `bets` 에 칸을 더할지 별도 큐 테이블을 둘지도
판단이 필요하다.

---

## 4. 🔴 응답 규약과 FE 연동 — 실측 결과 확인 완료

| | 지금 | 큐 전환 후 | FE 연동 상태 실측 결과 |
|---|---|---|---|
| **인출** | `{ id, status, amount, chainId, txHash }` | `txHash: null` (접수 시점) | ✅ **FE 수정 전혀 필요 없음.** `fe/src/features/point-withdrawal` 실측 결과 `WithdrawalReceipt.txHash` 는 이미 `string \| null` 로 nullable 이며, 화면(`WithdrawConfirmPage.tsx`)은 접수 후 `id` 로 단건 조회(`GET .../withdrawals/{id}`)를 3초마다 폴링함 |
| **수령** | `{ chainId, txHash, nonce }` | `txHash` 부재 시 에러 | ❌ **FE 파서 깨짐.** `fe/src/features/claims/api/claimsApi.ts:119` 의 `parseClaimTxReceipt` 가 `typeof value.txHash !== 'string'` 을 엄격 검사하고 있어 FE 수정 필수 |

✅ **인출은 프론트엔드와 백엔드 모두 API 규약 변경이나 DTO 수정 없이 즉시 큐 전환이 가능하다.**
`CreateWithdrawalResponseDto` 에서도 `txHash` 는 이미 `nullable: true` (`string | null`)로 선언되어 있다.

---

## 5. 현재 상태 정리

```
수령   claims.controller → claims.service:220  relayerTx.claimFor  → bets.claimTxHash
       행: Bet 테이블에 수령용 서명·논스·마감 컬럼 없음 (마이그레이션 필수)
       FE: parseClaimTxReceipt 가 txHash 필수 문자열 요구 (FE 수정 필수)
인출   withdrawals.controller → withdrawals.service:267  relayerTx.withdrawFor
       행: point_transactions(REQUESTED, signature·nonce·deadline 보관 완료)
       복구: withdrawal-recovery.scheduler → recoverStrandedWithdrawals
       FE: 이미 txHash: null 허용 및 id 기반 폴링 구현 완료 (호환 100%)
참조   charge-mint.worker.ts  BATCH_SIZE=20 · CHARGE_REMINT_* env · charge-mint.scheduler
```

---

## 6. 무엇을 할 것인가 — 인출 큐 전환 집중

### 6-1. 변경 대상 파일

| 파일 | 성격 | 변경 내용 |
|---|---|---|
| `be/src/modules/point-transactions/withdrawals.service.ts` | 수정 | `createWithdrawal` 에서 릴레이어 온체인 전송 제거 — 접수(`REQUESTED`, `txHash: null`)까지만 수행 |
| `be/src/modules/point-transactions/withdrawal-send.worker.ts` | 신규 | `REQUESTED` + `txHash: null` + `deadline > now` 건을 배치 크기만큼 배출, 마감 지난 건(`deadline <= now`)은 전송 없이 예약 해제 및 `FAILED` 처리 |
| `be/src/modules/point-transactions/withdrawal-send.scheduler.ts` | 신규 | 설정 주기(`WITHDRAWAL_SEND_POLL_MS`)마다 워커 틱 실행 (`charge-mint.scheduler` 모양) |
| `be/src/modules/point-transactions/point-transactions.module.ts` | 수정 | 신규 워커 및 스케줄러 등록 |
| `be/src/common/config/env.schema.ts` | 수정 | `WITHDRAWAL_SEND_POLL_MS`(기본 3000ms), `WITHDRAWAL_SEND_BATCH_SIZE`(기본 20) 추가 |
| `be/src/modules/point-transactions/withdrawals.service.spec.ts` | 수정 | 접수 시 체인 전송을 기다리지 않고 `txHash: null` 로 반환됨을 단정 |
| `be/src/modules/point-transactions/withdrawal-send.worker.spec.ts` | 신규 | 정상 배출(`txHash` 기록), 마감 초과 건 예약 해제 및 `FAILED` 마감, 조건부 원자적 갱신 실측 |
| `be/src/modules/point-transactions/withdrawal-send.scheduler.spec.ts` | 신규 | 가짜 타이머로 폴링 주기 및 모듈 종료 대기 검증 |

---

### 6-2. 수령(Claim)은 별도 티켓으로 분리

- **수령**: `Bet` 테이블에 수령용 서명·논스·마감 컬럼이 없어 DB 마이그레이션이 필수이고, FE 파서(`parseClaimTxReceipt`)가 `txHash` 필수 문자열을 요구하므로 FE와의 규약 합의 및 동시 배포가 필요하다.
- **인출**: DB 컬럼 완비, FE 호환 100%. 이 티켓(609)에서 인출을 온전히 끝내고 수령은 분리한다 (§8 Q1).

---

### 6-3. 배출 워커의 핵심 불변식

1. **마감 유효 건만 전송**:
   - `where: { direction: 'WITHDRAW', status: 'REQUESTED', txHash: null, deadline: { gt: now } }`
   - 릴레이어를 통해 `withdrawFor` 전송 후 `txHash` 기록.
2. **마감 초과 건 즉시 구제 (없던 실패 모드 해소)**:
   - `where: { direction: 'WITHDRAW', status: 'REQUESTED', txHash: null, deadline: { lte: now } }`
   - 체인으로 보내지 않고 `restoreWithdrawalReservation` 을 호출해 **잠겨 있던 가용 인출액을 즉시 복구**하고 `status: 'FAILED', failReason: '서명 마감 만료'` 로 정리.
3. **복구 루틴(`recoverStrandedWithdrawals`)과의 경합 차단**:
   - 워커는 `deadline > now`(서명 직후 ~ 10분 이내) 건을 처리.
   - 복구 루틴은 `updatedAt` 이 **30분** 전보다 오래된 건만 조회한다
     (`WITHDRAW_RECOVER_AFTER_MINUTES` 기본값 실측 — 계획서가 15분으로 적었으나 30분이다).
     서명 마감이 10분이므로 **워커의 처리 창(≤10분)과 복구 창(≥30분)이 겹치지 않는다.**
     정정으로 안전 여유가 오히려 커졌다.
   - 두 경로 모두 조건부 갱신(`where: { id, status: 'REQUESTED', txHash: null }`)을 사용하여 동시 처리 시에도 한쪽만 성공하도록 원자성을 보장한다.

---

## 7. 검증

| 단계 | 확인 방법 | 대상 파일 |
|---|---|---|
| ① 🔴 **응답이 전송을 안 기다린다** | 릴레이어 목을 느리게(예: 3초) 만들어도 `createWithdrawal` 응답 시간이 즉시 반환되는지 | `withdrawals.service.spec.ts` |
| ② 🔴 **워커가 실제로 배출한다** | 접수 후 워커 1틱 → 릴레이어가 불리고 `txHash` 가 채워지는지 | `withdrawal-send.worker.spec.ts` |
| ③ 🔴 **마감 지난 줄을 안 보낸다** | `deadline` 과거인 줄을 심고 워커 1틱 → 전송 0회 · 예약 해제 · `status: FAILED` 확인 | `withdrawal-send.worker.spec.ts` |
| ④ 배출 속도 | env(`WITHDRAWAL_SEND_BATCH_SIZE`)를 바꾸면 한 틱 처리량이 제한되는지 | `withdrawal-send.worker.spec.ts` |
| ⑤ 🔴 **예약·잔액 불변식** | 인출 접수 → 배출 → 소각 확정 전 구간에서 `hardReserved` 불변식 유지 (`expectInvariantsForAllUsers`) | 통합 스펙 |
| ⑥ 🔴 **복구 경로와의 무경합** | 워커 배출 중 복구 루틴이 돌아도 조건부 갱신으로 이중 처리되지 않는지 | 통합 스펙 |
| ⑦ 회귀 | 단위·통합 전체 초록 | 전체 |
| ⑧ 린트·타입체크·경계 | MR 직전 1회 + `depcruise` | 전체 |

---

## 8. 🔴 열린 질문 — 확정된 결론

### Q1. 티켓을 쪼갤 것인가
👉 **인출을 이 티켓에서 완료하고, 수령은 별도 티켓으로 분리한다 (결정).**
- 인출: DB 마이그레이션 0건, FE 호환 100%. SP 3 규모로 즉시 안정적 완료 가능.
- 수령: `Bet` 테이블 스키마 변경 + FE 파서 수정 필수. SP 3 규모 별도 티켓이 맞다.

### Q2. 응답에서 `txHash` 가 사라지는 것을 FE 와 어떻게 맞출 것인가
👉 **FE 수정이 전혀 필요 없다 (실측 확인 완료).**
- `fe/src/features/point-withdrawal` 실측 결과 `WithdrawalReceipt` 는 이미 `txHash: string | null` 이다.
- FE 화면(`WithdrawConfirmPage.tsx`)은 접수 후 반환된 `id` 로 단건 조회(`GET .../withdrawals/{id}`)를 폴링하므로 즉시 호환된다.

### Q3. 마감이 지난 접수를 사용자에게 어떻게 보일 것인가
👉 **기존 `FAILED` 상태를 재사용하고 `failReason: '서명 마감 만료'` 로 기록한다 (결정).**
- `@app/shared` 의 상태 목록을 건드리지 않아 FE 빌드나 타입 오염이 없다.
- FE 단건 조회 응답에 `status: FAILED` 와 `failReason` 이 노출되어 사용자가 실패 사유를 명확히 인지하고 재시도할 수 있다.

---

## 9. 커밋 계획

`claude-work-rule` §7 에 따라 사용자 허락을 받은 후 커밋을 수행한다.

- **커밋 메시지**: `feat: [S15P21A503-609] 포인트 인출 온체인 전송을 큐 방식으로 전환`
- **`git add` 대상 파일 목록**:
  - `be/src/common/config/env.schema.ts`
  - `be/src/modules/point-transactions/point-transactions.module.ts`
  - `be/src/modules/point-transactions/withdrawals.service.ts`
  - `be/src/modules/point-transactions/withdrawals.service.spec.ts`
  - `be/src/modules/point-transactions/withdrawal-send.worker.ts`
  - `be/src/modules/point-transactions/withdrawal-send.worker.spec.ts`
  - `be/src/modules/point-transactions/withdrawal-send.scheduler.ts`
  - `be/src/modules/point-transactions/withdrawal-send.scheduler.spec.ts`
  - `docs/plan/backend/S15P21A503-609-claim-withdraw-queue.md`
