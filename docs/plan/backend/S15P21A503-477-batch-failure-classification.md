# [S15P21A503-477] 배치 실패 시 실패 종류를 보고 되돌리기 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-477](https://ssafy.atlassian.net/browse/S15P21A503-477) — `[BE] 배치 실패 시 실패 종류를 보고 되돌리도록 변경` |
| **브랜치** | `fix/S15P21A503-477-batch-failure-classification` (기준 `16a82e3`) |
| **담당** | 이예준 · SP 2 · 우선순위 High · 레이블 `BE` |
| **에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| **선행** | [442](https://ssafy.atlassian.net/browse/S15P21A503-442) `UNKNOWN` 도입 — **머지 완료** |
| **감사** | `RLY-02` (🔴, 근본 원인 A + C) — `RLY-17` 의 운반책 |

### 완료 기준 (티켓 원문)

> 배치 실패 처리가 `failure` 를 보고 갈라진다 — 확정 실패는 되돌리고, `UNKNOWN` 은 되돌리지 않는다.
> 목 어댑터로 각 failure 를 주입해 되돌림 여부가 갈리는지 확인한다.

---

## §1. 왜 이 작업인가 — 442 가 만든 값을 아무도 안 본다

442 가 `UNKNOWN` 을 만들었지만 **배치 릴레이어는 `failure` 를 읽지 않는다.**

```ts
// relayer.service.ts:604-607
} catch (error) {
  const detail = error instanceof Error ? error.message : String(error);
  await this.failBatchAndRestoreBets(batch.id, detail);   // ← 종류를 안 본다
```

충전·인출·이벤트 생성 셋은 허용목록으로 갈라지는데(442 §2-1) **배치만 무조건 되돌린다.**

---

## §2. 🔴 "되돌린다" 가 무엇을 하는지가 핵심이다

`failBatchAndRestoreBets`(`:253-276`)는 **잔액을 되돌리지 않는다.** 이름과 달리 하는 일은 둘이다.

```ts
await tx.txBatch.update({ ... status: 'FAILED', failReason ... });
await tx.bet.updateMany({
  where: { batchId, status: 'QUEUED' },
  data: { batchId: null },          // ← 편성 해제 = 다음 틱에 새 배치로 재전송
});
```

**베팅이 대기열로 돌아가 같은 서명·같은 논스로 새 트랜잭션에 실린다.**

### 2-1. 그래서 위험한 것

전송이 실제로는 나갔는데 `UNKNOWN` 이었다면 이렇게 된다.

```
tx1 (실제로 멤풀에 있음)  ── 나중에 채굴 ──▶ BetPlaced(nonce=N)
       │
       └─ 브로드캐스트 응답 실패 → 지금은 무조건 되돌림 → batchId=null
                                          │
                                          ▼
tx2 (같은 서명·같은 논스로 재전송) ──▶ 컨트랙트 논스 비트맵이 거절 ──▶ BetRejected(nonce=N)
```

인덱서가 **같은 논스에 `BetPlaced` 와 `BetRejected` 를 둘 다** 받는다. 도착 순서에 따라
확정된 베팅이 `REJECTED` 로 뒤집힐 수 있고, `REJECTED` 는 예약을 해제한다 —
**토큰은 온체인에서 이미 움직였는데 예약만 풀린다.** 그것이 불변식 I7 이 깨지는 자리다.

> 컨트랙트 논스 비트맵이 **이중 베팅 자체는 막는다.** 이 티켓이 막는 것은 이중 베팅이 아니라
> **"확정된 건이 거절로 뒤집히는 것"** 이다.

### 2-2. 어느 사유가 안전한가

| 사유 | 체인에 갔나 | 되돌려도 되나 |
|---|---|---|
| `REVERTED` | ❌ 배치 tx 가 되돌아갔다 — 논스가 소비되지 않았다 | ✅ 안전 |
| `INSUFFICIENT_GAS_FUNDS` | ❌ 릴레이어 지갑에 가스가 없어 나가지 못했다 | ✅ 안전 |
| `CHAIN_UNREACHABLE` | ❓ 노드에 닿지 못했다 — 대개 안 갔지만 확실하지 않다 | ❌ |
| `NONCE_CONFLICT` | ❓ 그 논스로는 안 갔지만 교체 tx 가 있을 수 있다 | ❌ |
| `UNKNOWN` | ❓ **모른다** (442) | ❌ |

**앞 둘이 정확히 `RESTORE_ON`·`FAIL_LEDGER_ON`·`DISCARD_PENDING_ON` 과 같다.**
저장소가 이미 세 곳에서 같은 판단을 하고 있으므로 네 번째도 같은 목록을 쓴다.

---

## §3. 무엇을 할 것인가

### 3-1. `relayer.service.ts` — 허용목록으로 가른다

```ts
/**
 * 배치를 되돌려도 안전한 실패 — **체인에 아무것도 가지 않았음이 확실한** 경우만.
 * `withdrawals.service.ts` 의 `RESTORE_ON` 과 같은 판단이다.
 */
const UNBIND_ON: ReadonlySet<RelayerTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);
```

```ts
// buildAndSubmitBatch (:604-618) catch 블록 수정
} catch (error) {
  const detail = error instanceof Error ? error.message : String(error);
  const failure = error instanceof RelayerTxError ? error.failure : null;
  const safe = failure !== null && UNBIND_ON.has(failure);

  if (safe) {
    await this.failBatchAndRestoreBets(batch.id, detail);
    this.logger.error(
      `배치 전송 확정 실패 (재편성 대기열 복귀): batchId=${batch.id}, failure=${failure}, error=${detail}`,
    );
  } else {
    await this.holdBatch(batch.id, detail);
    this.logger.warn(
      `배치 전송 결과 불확실 (재전송 방지 보류): batchId=${batch.id}, failure=${failure ?? 'NON_RELAYER_ERROR'}, error=${detail}`,
    );
  }

  return {
    batchId: batch.id,
    success: false,
    itemCount: 0,
  };
}
```

> 🔴 **`failure` 가 아닌 오류(`null`)도 되돌리지 않는다.** 릴레이어 오류가 아니면 어디서
> 터졌는지 모른다 — 모르는 것은 안전한 쪽으로 보낸다. 지금은 그것도 되돌리고 있다.

### 3-2. 되돌리지 않을 때 배치를 어디에 두나 — `holdBatch` 구현

**`batchId` 를 풀지 않는다** — 그래야 재전송이 일어나지 않는다.
배치 상태는 `SUBMITTED` 로 두되 `txHash` 는 `null` 이다.

```ts
/**
 * 전송 결과가 불확실한 배치를 보류 상태(SUBMITTED, txHash=null)로 유지한다.
 *
 * 🔴 **베팅의 batchId 를 해제하지 않는다.** 베팅이 대기열로 돌아가 재전송되는 것(RLY-17)을 막는다.
 * 배치를 BUILDING 이 아닌 SUBMITTED 로 올리는 이유는 부팅 시 recoverBuildingBatchesOnBoot 가
 * 배치를 강제 해체해 버리는 위험을 막기 위함이다.
 */
private async holdBatch(
  batchId: bigint,
  failReason: string,
): Promise<void> {
  await this.prisma.txBatch.update({
    where: { id: batchId },
    data: {
      status: 'SUBMITTED',
      txHash: null,
      failReason: failReason.slice(0, 255),
      submittedAt: new Date(),
    },
  });
}
```

이유: 그것이 사실이다. *"보냈을 수 있고 결과를 모른다"* 가 `SUBMITTED` 의 뜻이다
([423](https://ssafy.atlassian.net/browse/S15P21A503-423)이 `SUBMITTED` 를 성공 경로의 종착으로
확정하면서 *"체인에 보냈다 까지만 뜻한다"* 로 정의했다).

### 3-3. 🔴 `recoverStaleSubmittedBatches` 보완

지금 그 루틴은 `txHash` 가 없는 `SUBMITTED` 를 **비정상 데이터로 보고 즉시 되돌린다.**

```ts
// relayer.service.ts:205-210 기존 코드
if (!batch.txHash) {
  // txHash 가 없는 비정상 데이터는 즉시 FAILED 처리 및 복구
  await this.failBatchAndRestoreBets(batch.id, 'MISSING_TX_HASH');
  recoveredCount++;
  continue;
}
```

이 줄을 그대로 두면 180초 뒤에 **§3-1 이 막은 재전송이 그대로 일어난다.**
`MISSING_TX_HASH` 를 *"보냈는지 모르는 배치"* 로 다시 읽어야 한다.

```ts
// 변경 후: 되돌리지 않고 경고만 남긴 뒤 skip
if (!batch.txHash) {
  this.logger.warn(
    `전송 결과 불확실(txHash 부재) 장기 SUBMITTED 배치 보류: batchId=${batch.id}`,
  );
  continue;
}
```

**이 티켓에서는 되돌리지 않고 경고만 남긴다.** 논스로 판별하는 것이 정답인데
그건 [443](https://ssafy.atlassian.net/browse/S15P21A503-443)(`isNonceUsed` 에 `blockTag`)이 선행이다 — §4-1.

### 3-4. 변경 대상 파일 및 커밋 계획 (codex-work-rule 준수)

| 파일 | 구분 | 작업 내용 |
|---|---|---|
| `be/src/relayer/relayer.service.ts` | **MODIFY** | `UNBIND_ON` 상수 정의, `buildAndSubmitBatch` 에러 분기(`UNBIND_ON`), `holdBatch` 메서드 추가, `recoverStaleSubmittedBatches` 의 `!batch.txHash` 되돌림 방지 |
| `be/src/relayer/relayer.service.spec.ts` | **MODIFY** | 전송 실패 시 역방향 잠금 단정 정정(`SUBMITTED` 보류 검증), `REVERTED` 시 `FAILED` 복구 단정 신설 |
| `be/test/relayer.integration-spec.ts` | **MODIFY** | 337행 테스트 역방향 잠금 정정(`CHAIN_UNREACHABLE` 은 보류, `REVERTED` 는 대기열 복구 분리) |
| `docs/plan/backend/S15P21A503-477-batch-failure-classification.md` | **NEW** | 본 계획서 |
| `docs/result/backend/S15P21A503-477-batch-failure-classification.md` | **NEW** | 결과 문서 |

- **커밋 메시지 계획**:
  ```text
  fix: [S15P21A503-477] 체인 배치 실패 시 확정 실패만 편성 해제하고 불확실 실패는 보류
  ```
- **`git add` 대상 파일 목록**:
  ```text
  be/src/relayer/relayer.service.ts
  be/src/relayer/relayer.service.spec.ts
  be/test/relayer.integration-spec.ts
  docs/plan/backend/S15P21A503-477-batch-failure-classification.md
  docs/result/backend/S15P21A503-477-batch-failure-classification.md
  ```

---

## §4. 🔴 함정과 대응

### 4-1. 이 티켓은 "안전하게 멈춘다" 까지다

`UNKNOWN` 배치를 되돌리지 않으면 그 건들은 **`QUEUED` · `batchId≠null` 로 남는다.**
그 상태를 걷어 가는 경로가 지금 없다 — 그것이 감사 `RLY-16` 이고
[450](https://ssafy.atlassian.net/browse/S15P21A503-450)이 맡는다.

즉 이 티켓 뒤의 상태는 이렇다.

| | 전 | 후 |
|---|---|---|
| 결과 모르는 배치 | 재전송 → **확정이 거절로 뒤집힐 수 있음** | 멈춤 → **예약이 묶인 채 남음** |

**나빠지지 않는다** — 묶인 예약은 사람이 풀 수 있고, 뒤집힌 확정은 되돌릴 수 없다.
다만 **완결이 아니다.** 결과 문서에 다음 세 티켓의 역할을 명시한다.

```
477 (이 티켓) 위험한 재전송을 멈춘다
450           멈춘 건을 걷어 갈 경로를 만든다
443 → 451     멤풀을 보고 "갔는지" 를 실제로 판정한다   ← RLY-17 의 창을 닫는다
```

### 4-2. `expireStaleBets` 가 이 건들을 집지 않는다

`where: { status: 'QUEUED', batchId: null }` 이라 **`batchId` 가 있으면 만료도 안 된다.**
그래서 4-1 의 "묶인 채 남음" 이 사용자에게는 *"베팅이 대기 중에서 안 움직인다"* 로 보인다.

이 티켓에서 만료 조건을 넓히지 않는다 — 만료는 예약을 해제하므로, 갔는지 모르는 건에
그것을 하면 지금 막으려는 문제(RLY-17)를 그대로 만든다.

### 4-3. `drainClosedEventsBatches` 도 같은 경로를 탄다

강제 플러시가 실패하면 `buildAndSubmitBatch` 의 같은 `catch` 로 온다(`:429-436`).
마감 직전이라 재전송할 시간이 없는데도 지금은 되돌린다. 이 변경이 그쪽도 함께 고친다 —
**의도한 부수 효과**이므로 결과 문서에 적는다.

### 4-4. 역방향 잠금 테스트 2곳 정정 — **뒤집는 것이 완료 조건**

1. **`relayer.service.spec.ts:496-522`**:
   - 기존: `new Error('RPC_TIMEOUT')` 실패 시 배치 `FAILED`, 베팅 `batchId: null` 로 편성 해제 단정.
   - 변경: 비-`RelayerTxError`는 불확실 실패이므로 배치가 `SUBMITTED` 로 보류되고 `mockBetUpdateMany` 로 `batchId` 가 풀리지 않음을 단정.
   - 신규 추가: `mockTxAdapter.placeBetBatch` 가 `RelayerTxError('REVERTED')` 던질 때만 `FAILED` 및 `batchId: null` 복구 단정.
2. **`be/test/relayer.integration-spec.ts:337-395`**:
   - 기존: `mockRelayerTx.failNext('CHAIN_UNREACHABLE')` 주입 시 배치 `FAILED`, 베팅 `batchId: null` 로 복구 단정.
   - 변경: `CHAIN_UNREACHABLE` 은 불확실 실패이므로 배치가 `SUBMITTED`(txHash=null) 로 보류되고, 베팅 `batchId` 가 유지되어야 함을 단정.
   - 신규 추가: `mockRelayerTx.failNext('REVERTED')` 주입 시 배치 `FAILED` 및 베팅 `batchId: null` 복구 단정.

---

## §5. 검증

| # | 단계 | 검증 명령 | 기대 결과 |
|---|---|---|---|
| **1** | 단위 테스트: 불확실 실패 보류 | `pnpm --filter be test be/src/relayer/relayer.service.spec.ts` | `UNKNOWN`·`CHAIN_UNREACHABLE`·일반 `Error` 시 배치 `SUBMITTED`, 베팅 `batchId` 유지 통과 |
| **2** | 단위 테스트: 확정 실패 복구 | 상동 | `REVERTED`·`INSUFFICIENT_GAS_FUNDS` 시 배치 `FAILED`, 베팅 `batchId: null` 통과 |
| **3** | 통합 테스트: 역방향 잠금 정정 | `pnpm --filter be test be/test/relayer.integration-spec.ts` | `CHAIN_UNREACHABLE` 보류 및 `REVERTED` 복구 테스트 통과 |
| **4** | **재전송 억제 검증** | 단위/통합 테스트에서 불확실 실패 후 2번째 틱 실행 | `placeBetBatch` 가 추가 호출되지 않고 대기 유지 |
| **5** | 장기 SUBMITTED 복구 가드 | 단위 테스트에서 `txHash` 없는 SUBMITTED 배치에 대해 `recoverStaleSubmittedBatches` 실행 | `failBatchAndRestoreBets` 가 불리지 않고 경고 로그 후 skip |
| **6** | 전체 백엔드 회귀 | `pnpm test` | 전체 단위 및 통합 테스트 통과 |
| **7** | 모듈 경계 검사 | `pnpm depcruise` | violations 0 |
| **8** | 정적 검사 (MR 직전 1회) | `pnpm lint` · `pnpm typecheck` | 오류 0 |

**4번과 5번이 이 티켓의 핵심이다.** "되돌리지 않는다" 는 상태가 아니라 **재전송이 일어나지 않는다**는 결과로 확인한다.

---

## §6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| **멈춘 건을 걷어 가는 회수기** | [450](https://ssafy.atlassian.net/browse/S15P21A503-450) — §4-1 |
| **논스로 "갔는지" 판정** | [443](https://ssafy.atlassian.net/browse/S15P21A503-443) → [451](https://ssafy.atlassian.net/browse/S15P21A503-451). `isNonceUsed` 가 아직 `latest` 고정이라 멤풀 tx 를 "안 갔다" 로 답한다 |
| **`expireStaleBets` 를 `batchId≠null` 까지 넓히기** | 만료는 예약을 해제한다 — 갔는지 모르는 건에 하면 RLY-17 을 그대로 만든다 (§4-2) |
| **새 `tx_batches` 상태값 추가** | 423 이 *"값을 늘리려면 그 값을 쓰는 코드를 함께 넣어라"* 고 못 박았다. `SUBMITTED` + `txHash=null` 로 표현 가능하다 (§3-2) |
| **잔액·예약 되돌리기** | `failBatchAndRestoreBets` 는 원래 잔액을 건드리지 않는다. 이름만 그렇다 |

---

## §7. 열린 질문 및 확정된 결정

### Q1. 되돌리지 않을 때 배치를 어떤 상태로 둘까

- **결정: A안 (`SUBMITTED` + `txHash=null`).**
  B안(`BUILDING` 유지)은 서버 재기동 시 `recoverBuildingBatchesOnBoot`가 배치를 해체하여 재전송을 유발하므로 위험하다.
  C안(새 상태값 추가)은 423 설계 원칙에 반한다.
  `SUBMITTED` + `txHash=null`은 423이 정의한 "체인에 보냈을 수 있으나 결과는 모른다"는 도메인 의미와 완벽히 부합한다.

### Q2. `MISSING_TX_HASH` 를 이 티켓에서 어디까지 고칠까

- **결정: A안 (되돌리지 않고 경고만 남기며 skip).**
  B안(논스로 판정)은 [443](https://ssafy.atlassian.net/browse/S15P21A503-443) 선행이 필요하며, 현재의 `latest` 조회로는 멤풀 트랜잭션을 "안 갔다"고 오판하여 재전송을 유발한다.
  비록 복구 목록(take 20)에 한시적으로 남더라도, 위험한 재전송을 차단하는 것이 최우선이다. 이는 [450](https://ssafy.atlassian.net/browse/S15P21A503-450)에서 완전히 회수된다.

### Q3. 허용목록 이름을 무엇으로 할까

- **결정: `UNBIND_ON`.**
  이 목록이 정하는 것은 "잔액 되돌림"이 아니라 베팅의 "배치 편성 해제(Unbind)"다.
  `withdrawals.service.ts`의 `RESTORE_ON`과 명확히 구분하여 코드의 의미를 정확하게 표현한다.

---

> ⛔ **여기서 멈춘다.** 계획서 확인 후 사용자 허락을 받아 코드 작업을 시작한다.
