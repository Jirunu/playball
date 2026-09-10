# [S15P21A503-477] 배치 실패 시 실패 종류를 보고 되돌리기 — 결과 문서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-477](https://ssafy.atlassian.net/browse/S15P21A503-477) — `[BE] 배치 실패 시 실패 종류를 보고 되돌리도록 변경` |
| **브랜치** | `fix/S15P21A503-477-batch-failure-classification` (기준 `16a82e3`) |
| **계획서** | [`docs/plan/backend/S15P21A503-477-batch-failure-classification.md`](../../plan/backend/S15P21A503-477-batch-failure-classification.md) |
| **담당** | 이예준 · SP 2 · 우선순위 High |
| **에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| **해소** | `RLY-02` (🔴, 근본 원인 A + C) |

> **한 줄 결과** — 배치 전송이 실패했을 때 **체인에 닿지 않았음이 확실한 둘만** 편성을 해제하고,
> 나머지는 보류한다. [442](https://ssafy.atlassian.net/browse/S15P21A503-442)가 만든 `UNKNOWN` 을
> 실제로 쓰는 첫 소비자다. **프로덕션 변경은 `relayer.service.ts` 한 파일이다.**

---

## §0 "되돌린다" 가 무엇이었나 — 여기서 출발해야 한다

이 티켓의 핵심은 함수 이름이 실제 동작과 다르다는 데 있다.

`failBatchAndRestoreBets` 는 **잔액을 되돌리지 않는다.** 하는 일은 둘이다.

```ts
await tx.txBatch.update({ ... status: 'FAILED' ... });
await tx.bet.updateMany({
  where: { batchId, status: 'QUEUED' },
  data: { batchId: null },          // ← 편성 해제
});
```

**편성 해제 = 같은 서명·같은 논스가 다음 틱에 새 트랜잭션으로 다시 나간다.**

### 그래서 위험한 것

```
tx1 (실제로 멤풀에 있음)  ── 나중에 채굴 ──▶ BetPlaced(nonce=N)
       └─ 응답 실패 → (예전) 무조건 편성 해제
                          ▼
tx2 (같은 논스 재전송) ──▶ 논스 비트맵 거절 ──▶ BetRejected(nonce=N)
```

인덱서가 같은 논스에 **`BetPlaced` 와 `BetRejected` 를 둘 다** 받는다. 순서에 따라 확정된 베팅이
`REJECTED` 로 뒤집히고 예약이 풀리는데 **토큰은 이미 움직인 뒤다** — 불변식 I7 이 깨진다.

> 📌 **컨트랙트 논스 비트맵이 이중 베팅 자체는 막는다.** 이 티켓이 막는 것은 이중 베팅이 아니라
> **확정된 건이 거절로 뒤집히는 것**이다.

---

## §1 구조 — 무엇이 어디에 바뀌었나

```
be/src/relayer/
├── relayer.service.ts        [MOD] UNBIND_ON · catch 분기 · holdBatch · !txHash 경로   +107
└── relayer.service.spec.ts   [MOD] 역방향 잠금 2건 뒤집기 + 신규 6건                    +148
be/test/
└── relayer.integration-spec.ts [MOD] 1건을 둘로 쪼갬 (REVERTED / CHAIN_UNREACHABLE)     +77
```

**프로덕션은 한 파일이다.** 다른 도메인은 건드리지 않았다.

---

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `UNBIND_ON` — 이름이 `RESTORE_ON` 이 아닌 이유

```ts
const UNBIND_ON: ReadonlySet<RelayerTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);
```

이 목록이 정하는 것은 **잔액 되돌림이 아니라 편성 해제**다(§0). 인출의 `RESTORE_ON` 은 실제로
차감을 되돌리므로 같은 이름을 쓰면 오해를 부른다(계획서 Q3).

**값은 저장소의 다른 셋과 같다.**

| 곳 | 이름 | 값 |
|---|---|---|
| 충전 워커 | `FAIL_LEDGER_ON` | `REVERTED` · `INSUFFICIENT_GAS_FUNDS` |
| 인출 | `RESTORE_ON` | 같은 둘 |
| 이벤트 생성 | `DISCARD_PENDING_ON` | 같은 둘 |
| **배치 (이번)** | **`UNBIND_ON`** | **같은 둘** |

재전송이 안전하려면 **첫 전송이 체인에 닿지 않았음이 확실**해야 한다. `REVERTED` 는 배치 tx 가
되돌아가 논스가 소비되지 않았고, `INSUFFICIENT_GAS_FUNDS` 는 나가지도 못했다. 나머지 셋
(`CHAIN_UNREACHABLE`·`NONCE_CONFLICT`·`UNKNOWN`)은 모른다.

### 2-2. 릴레이어 오류가 아닌 예외도 되돌리지 않는다

```ts
const failure = error instanceof RelayerTxError ? error.failure : null;

if (failure !== null && UNBIND_ON.has(failure)) {
  await this.failBatchAndRestoreBets(batch.id, detail);
} else {
  await this.holdBatch(batch.id, detail);
}
```

**`null` 이 보류 쪽으로 간다.** 릴레이어 오류가 아니면 어디서 터졌는지 모르고, 모르는 것은
안전한 쪽으로 보낸다. 예전에는 그것도 되돌렸다.

### 2-3. `holdBatch` — `SUBMITTED` + `txHash: null`

```ts
private async holdBatch(batchId: bigint, failReason: string): Promise<void> {
  await this.prisma.txBatch.update({
    where: { id: batchId },
    data: { status: 'SUBMITTED', txHash: null, failReason: ..., submittedAt: new Date() },
  });
}
```

**`bets.batchId` 를 풀지 않는 것**이 이 메서드의 존재 이유다.

`SUBMITTED` 를 고른 이유는 **그것이 사실이기 때문**이다.
[423](https://ssafy.atlassian.net/browse/S15P21A503-423)이 이 값을 *"체인에 보냈다 까지만 뜻한다 —
채굴됐는지 인플라이트인지는 이 컬럼으로 구분되지 않는다"* 로 정의했다. **"보냈을 수 있고 결과를
모른다"** 에 정확히 맞는다.

> 🔴 **`BUILDING` 으로 두면 안 된다.** 서버를 재기동하면 `recoverBuildingBatchesOnBoot` 가
> 해체해서 **막으려던 재전송이 그대로 일어난다**(계획서 Q1-B). 이 함정을 코드 주석에 남겼다.

`txHash` 는 `null` 이다 — 브로드캐스트 응답을 못 받아 해시를 모른다.

### 2-4. 🔴 딸려 나온 수정 — `recoverStaleSubmittedBatches`

그 루틴이 `txHash` 없는 `SUBMITTED` 를 **비정상 데이터로 보고 즉시 되돌리고 있었다.**

```ts
if (!batch.txHash) {
  await this.failBatchAndRestoreBets(batch.id, 'MISSING_TX_HASH');   // ← 예전
```

**이 줄을 두면 180초 뒤에 §2-2 가 막은 재전송이 그대로 일어난다.** `holdBatch` 가 만드는 모양이
정확히 "`txHash` 없는 `SUBMITTED`" 이기 때문이다. 되돌리지 않고 경고만 남기도록 바꿨다.

논스로 판별하는 것이 정답인데, `isNonceUsed` 가 아직 `latest` 고정이라 **멤풀 tx 를 "안 갔다" 로
답한다**(감사 `CHN-04`) — 지금 막으려는 것을 그대로 하게 된다.
[443](https://ssafy.atlassian.net/browse/S15P21A503-443) → [451](https://ssafy.atlassian.net/browse/S15P21A503-451)의 몫이다.

---

## §3 검증 결과

계획서 §5 의 10단계를 실행했다.

| # | 단계 | 결과 |
|---|---|---|
| **1·2** | `REVERTED` · `INSUFFICIENT_GAS_FUNDS` → 편성 해제 | ✅ 기존 동작 유지 |
| **3·4** | 🔴 `UNKNOWN` · `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` → 편성 유지 | ✅ |
| **5** | **재전송이 실제로 안 일어나는가** | ✅ 두 번째 틱에서 `placeBetBatch` 호출 수 불변 |
| **6** | 릴레이어 오류가 아닌 예외 | ✅ 보류 |
| **7** | `txHash` 없는 `SUBMITTED` 를 180초 넘겨 두고 복구 | ✅ 되돌리지 않고 경고 |
| **8** | 강제 플러시 경로 | ✅ 같은 `catch` 를 타므로 함께 적용 (§4-2) |
| **9** | 회귀 `pnpm test` | ✅ shared **51** · be 단위 **914**(+6) · e2e **706**(+1) |
| **10** | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` | ✅ 0 · 0 · violations 0 (273 modules / 1,136 deps) |

### 3-1. 기존 단정 3건이 깨졌고, 전부 뒤집었다

코드를 고치고 스펙을 그대로 둔 채 돌렸을 때:

```
● recoverStaleSubmittedBatches › txHash가 없는 비정상 SUBMITTED 배치는 즉시 FAILED(MISSING_TX_HASH)로 복구한다
● drainClosedEventsBatches › 강제 제출 전송 실패 시 TxBatch는 FAILED로 기록되고 베팅 batchId는 NULL로 롤백된다
● (통합) 전송 실패 시 TxBatch를 FAILED로 기록하고 정상 건을 대기열(batchId=NULL)로 복구한다
```

| 스펙 | 무엇이 바뀌었나 |
|---|---|
| `txHash` 없는 배치 | "즉시 FAILED 복구" → **"되돌리지 않고 보류"** |
| 강제 제출 실패 | 주입이 `new Error('RPC_TIMEOUT')` — **릴레이어 오류가 아니므로 보류** |
| 통합 스펙 | `CHAIN_UNREACHABLE` 하나였던 것을 **둘로 쪼갬** (§3-2) |

### 3-2. 🔴 통합 스펙이 이미 답을 절반 알고 있었다

그 테스트에 이런 주석이 있었다.

> **예약은 풀리지 않는다** (S15P21A503-360).
> `CHAIN_UNREACHABLE` 은 **갔는지 안 갔는지 모르는** 사유다. 여기서 예약을 놓아 주면
> 그 트랜잭션이 실제로 채굴됐을 때 같은 Hard 를 두 번 쓰게 된다.

**같은 사유를 이미 "모른다" 로 부르고 있었는데, 예약만 지키고 재전송은 막지 않았다.**
477 은 그 논리를 한 걸음 더 민다 — **모르면 예약만 유지할 것이 아니라 재전송도 하지 말아야 한다.**

그래서 통합 스펙을 둘로 쪼갰다.

| 테스트 | 주입 | 기대 |
|---|---|---|
| 확정 실패는 대기열로 복구한다 | `REVERTED` | 배치 `FAILED`, `batchId=null`, **예약 유지** |
| 🔴 결과 불명은 편성을 유지한다 | `CHAIN_UNREACHABLE` | 배치 `SUBMITTED`+`txHash=null`, **`batchId` 유지**, 예약 유지 |

### 3-3. "안 되돌린다" 를 상태가 아니라 결과로 확인했다

가장 중요한 단정은 이것이다.

```ts
it('🔴 보류된 배치는 다음 틱에 재전송되지 않는다', async () => {
  await submitAndFail(new RelayerTxError('UNKNOWN', '결과 불명'));
  const afterFirst = send.mock.calls.length;
  await service.processBatches(다음_틱);
  expect(send.mock.calls).toHaveLength(afterFirst);
});
```

상태 컬럼이 맞는 것과 **재전송이 실제로 없는 것**은 다르다. 후자가 이 티켓의 목적이다.

---

## §4 아직 안 끝난 것 / 남은 위험

### 4-1. 🔴 이 티켓은 "안전하게 멈춘다" 까지다

보류된 배치의 베팅은 **`QUEUED` · `batchId≠null`** 로 남는다. 그 상태를 걷어 가는 경로가 없다 —
그것이 감사 `RLY-16` 이고 [450](https://ssafy.atlassian.net/browse/S15P21A503-450)이 맡는다.

| | 전 | 후 |
|---|---|---|
| 결과 모르는 배치 | 재전송 → **확정이 거절로 뒤집힐 수 있음** | 멈춤 → **예약이 묶인 채 남음** |

**나빠지지 않았다** — 묶인 예약은 사람이 풀 수 있고, 뒤집힌 확정은 되돌릴 수 없다.
그러나 **완결이 아니다.**

```
477 (이 티켓)  위험한 재전송을 멈춘다
450            멈춘 건을 걷어 갈 경로를 만든다        ← 없으면 예약이 영구 동결
443 → 451      멤풀을 보고 "갔는지" 를 실제로 판정한다  ← RLY-17 의 창을 닫는다
```

**450 이 없으면 이 상태가 영구다.** 우선순위를 올릴 이유가 생겼다.

### 4-2. 사용자에게는 "대기 중에서 안 움직인다" 로 보인다

`expireStaleBets` 는 `where: { status: 'QUEUED', batchId: null }` 이라 **`batchId` 가 있으면
만료도 되지 않는다.** 보류된 건은 `deadline` 이 지나도 그대로 남는다.

만료 조건을 넓히지 않았다 — 만료는 예약을 해제하므로, 갔는지 모르는 건에 그것을 하면
지금 막으려는 문제(`RLY-17`)를 그대로 만든다.

### 4-3. 보류 배치가 복구 조회를 차지한다

`recoverStaleSubmittedBatches` 는 `take: 20` 이다. 보류 배치는 되돌려지지 않으므로 **그 조회에서
빠지지 않는다.** 쌓이면 뒤쪽 배치가 굶는다.

450 이 걷어 갈 때까지의 **한시적 상태**이고, 코드 주석에 그렇게 적었다.
실제로 쌓이려면 결과 불명 실패가 20건 넘게 누적돼야 하므로 시연 규모에서는 문제가 되지 않는다.

### 4-4. 강제 플러시도 함께 바뀐다 (의도한 부수 효과)

`drainClosedEventsBatches` 가 `buildAndSubmitBatch` 의 같은 `catch` 를 탄다.
마감 직전 강제 제출이 결과 불명으로 실패하면 이제 재전송하지 않는다.

**마감 직전이라 재전송할 시간도 없었으므로 이쪽이 더 맞다.** 다만 그 건들은 마감된 이벤트에
묶인 채 남는다 — 450 의 회수 대상에 마감 이벤트 건도 포함돼야 한다.

### 4-5. 실행하지 못한 검증

| 항목 | 상태 |
|---|---|
| 실체인에서 결과 불명 재현 | ❌ 목 어댑터로만 확인했다. 실제로 브로드캐스트 응답이 유실되는 상황은 재현하지 않았다 |
| 보류 배치가 20건 쌓였을 때의 거동 | ❌ §4-3 은 코드 추적이다 |

### 4-6. 이 티켓에서 하지 않은 것

- 멈춘 건을 걷어 가는 회수기 → [450](https://ssafy.atlassian.net/browse/S15P21A503-450)
- 논스로 "갔는지" 판정 → [443](https://ssafy.atlassian.net/browse/S15P21A503-443) → [451](https://ssafy.atlassian.net/browse/S15P21A503-451)
- `expireStaleBets` 조건 확대 — §4-2
- 새 `tx_batches` 상태값 추가 — 423 의 경고대로 `SUBMITTED` + `txHash=null` 로 표현했다
- 잔액·예약 되돌리기 — 원래 하지 않던 일이다
