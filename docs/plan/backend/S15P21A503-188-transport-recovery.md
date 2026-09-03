# [S15P21A503-188] 운송 복구 루틴과 만료 처리 구현 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-188](https://ssafy.atlassian.net/browse/S15P21A503-188) — `[BE] 운송 복구 루틴과 만료 처리 구현` |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다` |
| **브랜치** | `feature/S15P21A503-188-transport-recovery` |
| **담당** | 이예준 · SP 3 · 우선순위 High · 라벨 BE |

### 완료 기준
- [ ] 서버 부팅 시(`onModuleInit`) 스케줄러 틱 시작 전에 미완료 `BUILDING` 상태 배치를 해체(`FAILED`)하고 베팅들을 안전하게 대기열(`batchId = NULL`)로 복구한다
- [ ] 영수증 없이 일정 시간(기본 3분) 경과한 장기 `SUBMITTED` 배치를 주기적으로 체인 영수증(`getTransactionReceipt`)으로 재검사하여, 멤풀 드롭(`null`) 또는 revert 시 배치를 `FAILED` 처리하고 베팅들을 대기열로 복구한다
- [ ] RPC 일시 장애(`RPC_ERROR`) 시에는 배치를 섣불리 실패 처리하지 않고 유지하여 다음 틱에 안전하게 재시도한다
- [ ] 데드라인(`deadline`)이 만료된 베팅 건은 무효 처리(`status = 'REJECTED'`, `failReason = 'DEADLINE_EXPIRED'`)하고 선반영 차감했던 포인트 잔액을 유실 없이 복구한다
- [ ] 프로세스 재시작 및 트랜잭션 유실 상황을 가정한 단위 및 실 DB 통합 테스트를 작성하고 통과한다

---

## §1 왜 이 작업이 필요한가 (배경 및 불변식)

### 1-1. 프로세스 재시작(Crash/Reboot) 시 배치 고착 (Stuck Building Batches)
릴레이어가 `TxBatch`를 생성하고 상태를 `BUILDING`으로 만든 뒤, 온체인 브로드캐스트 직전에 서버가 SIGKILL, OOM 또는 배포로 인해 재시작되면:
* `TxBatch`는 `BUILDING` 상태로 영원히 멈추고,
* 해당 배치에 묶인 베팅들은 `batchId`가 걸려 있어 다음 릴레이어 스캔 대상(`batchId IS NULL`)에서 영구 제외(Stuck)됩니다.
따라서 **서버 부팅 시점(`onModuleInit`)에 스케줄러 루프가 시작되기 전, 미완료 `BUILDING` 배치를 즉시 해체하고 베팅들을 다시 대기열로 돌려놓는 복구 루틴**이 필수적입니다.

### 1-2. 체인 멤풀 유실 및 장기 `SUBMITTED` 트랜잭션 점검
가스비 급등, 네트워크 포크 또는 릴레이어 논스 재사용 등으로 인해 트랜잭션이 온체인에 브로드캐스트되었으나 채굴되지 않고 멤풀에서 드롭된 경우:
* 배치가 영원히 `SUBMITTED` 상태로 남아있게 됩니다.
* 주기적으로 체인 RPC에 영수증(`getTransactionReceipt`)을 질의하여, 멤풀에서 유실되었거나 revert된 배치를 `FAILED` 처리하고 정상 베팅 건들을 대기열로 복원해야 합니다.
* 이때 **RPC 노드의 일시적 단절 에러(`RPC_ERROR`)**와 **노드가 정상 응답했으나 영수증이 없는 상태(`null`)**를 명확히 구분하여, 일시 장애 시 섣부른 실패 처리를 방지합니다.

### 1-3. 재전송 안전성과 온체인 비트맵 논스 불변식 (Re-submission Safety)
* 멤풀 유실로 판단하여 이전 트랜잭션(T1)의 베팅들을 롤백하고 새 트랜잭션(T2)으로 재전송했는데, 나중에 T1과 T2가 둘 다 채굴되는 상황이 발생하더라도:
  * 스마트컨트랙트(`PredictionMarket.sol`)의 **비트맵 논스 검증(`isNonceUsed`)**에 의해 먼저 채굴된 트랜잭션의 베팅만 정상 처리(`BetPlaced`)되고, 뒤늦게 채굴된 트랜잭션은 `BetRejected(NonceAlreadyUsed)` 로그가 발생합니다.
  * 인덱서는 이미 `CONFIRMED`된 베팅에 대해 중복으로 오는 `BetRejected`를 무시(멱등성)하므로, **이중 베팅이나 포인트 이중 차감이 100% 원천 방지**됩니다.

### 1-4. 단일 기록자 원칙과 만료 처리 (ADR-0006)
* 온체인 채굴된 건: **인덱서**가 `BetPlaced` / `BetRejected` 로그를 보고 `CONFIRMED` / `REJECTED` 기록.
* 체인에 도달하지 못하고 만료된 건: **릴레이어/복구 루틴**이 `deadline <= now + margin`을 확인하고 `REJECTED` + 잔액 복구.
* 두 집합은 상호 배타적이므로 데이터 정합성과 단일 기록자 원칙이 완벽하게 유지됩니다.

---

## §2 현재 상태

* `[S15P21A503-186]` & `[S15P21A503-187]` 완료:
  * 릴레이어 기본 루프(`processBatches`), 화면 마감 잡(`closeExpiredEvents`), 잔여 건 강제 드레인 플러시(`drainClosedEventsBatches`), 만료 처리(`expireStaleBets`) 구현 완료.
* 현재 없는 것:
  * 서버 부팅 시 `BUILDING` 상태 배치 자동 해체 및 대기열 복구 루틴 (`recoverBuildingBatchesOnBoot`).
  * `RelayerTxPort`의 영수증 조회 인터페이스 (`getTransactionReceipt`).
  * 장기 미채굴 `SUBMITTED` 배치의 영수증 기반 주기적 점검 및 멤풀 드롭 복구 루틴 (`recoverStaleSubmittedBatches`).

---

## §3 무엇을 할 것인가 (상세 설계)

### 3-1. `RelayerTxPort` 및 어댑터 확장
* `be/src/clients/chain/relayer-tx.port.ts`:
  ```typescript
  export interface ChainTxReceipt {
    blockNumber: bigint;
    status: number; // 1: 성공, 0: Revert
  }

  export interface RelayerTxPort {
    placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx>;
    getTransactionReceipt(txHash: string): Promise<ChainTxReceipt | null>;
  }
  ```
* `MockRelayerTxAdapter`: 영수증 모의 조회 및 `setReceipt(txHash, receipt)` 헬퍼 구현.
* `RpcRelayerTxAdapter`: `this.provider.getTransactionReceipt(txHash)` 호출 및 정규화된 `ChainTxReceipt` 반환.

### 3-2. `RelayerService` 복구 파이프라인 신설 및 확장 (`be/src/relayer/relayer.service.ts`)

#### A. 부팅 시 복구 (`recoverBuildingBatchesOnBoot(): Promise<number>`)
* `tx_batches`에서 `status = 'BUILDING'`인 배치를 조회.
* 해당 배치를 `status = 'FAILED'`, `failReason = 'SERVER_REBOOT_RECOVERED'`로 일괄 갱신.
* 해당 배치의 `QUEUED` 베팅들을 `batchId = NULL`로 원복.
* `RelayerScheduler.onModuleInit()`에서 타이머 기동 전에 1회 동기적으로 완료.

#### B. 장기 미채굴 `SUBMITTED` 배치 점검 (`recoverStaleSubmittedBatches(now: Date): Promise<number>`)
* `submittedAt <= now - submittedTimeoutMs` (기본 3분, 180,000ms)인 `SUBMITTED` 배치 조회.
* 각 배치에 대해 `getTransactionReceipt(batch.txHash)` 호출:
  * **영수증 없음 (`null`):** 멤풀에서 드롭된 것으로 간주 ➔ `TxBatch.status = 'FAILED'`, `failReason = 'TX_DROPPED_FROM_MEMPOOL'`, 베팅들 `batchId = NULL` 복구.
  * **영수증 실패 (`status === 0`):** `TxBatch.status = 'FAILED'`, `failReason = 'ONCHAIN_TX_REVERTED'`, 베팅들 `batchId = NULL` 복구.
  * **영수증 성공 (`status === 1`):** 인덱서가 블록을 읽어 처리할 수 있도록 유지.
  * **RPC 조회 에러 발생 시:** 트랜잭션 상태 미확인이므로 배치를 유지하고 로그 기록 후 다음 틱에 재시도.

#### C. `processBatches(now: Date)` 5단계 통합 파이프라인
```text
[1. expireStaleBets(now)]
   │ 만료 임박(deadline <= now + 10s) 대기 건 REJECTED 처리 및 포인트 환불
   ▼
[2. closeExpiredEvents(now)]
   │ closesAt <= now + 15s 인 OPEN 이벤트를 CLOSED 로 전이
   ▼
[3. drainClosedEventsBatches(now)]
   │ CLOSED 이벤트에 속한 대기 건을 0건이 될 때까지 즉시 연속 전송 (Force Flush)
   ▼
[4. recoverStaleSubmittedBatches(now)]
   │ 3분 이상 지난 SUBMITTED 배치를 체인 영수증으로 검사하여 멤풀 드롭 시 복구
   ▼
[5. planAndSubmitBatch(now)]
   │ 일반 OPEN 이벤트 대기 건에 대해 20건 or 5초 조건 충족 시 일반 배치 전송
```

### 3-3. 반환 인터페이스 확장
```typescript
export interface ProcessBatchResult {
  expiredCount: number;
  closedEventCount: number;
  forcedBatchCount: number;
  forcedItemCount: number;
  recoveredBuildingCount: number;
  recoveredSubmittedCount: number;
  submittedBatchId: bigint | null;
  submittedItemCount: number;
  failedBatchId: bigint | null;
}
```

---

## §4 검증 계획

### 4-1. 단위 테스트 (`be/src/relayer/relayer.service.spec.ts`)
1. **부팅 시 `BUILDING` 배치 복구 검증:**
   * `BUILDING` 상태의 배치가 있을 때, 부팅 복구 실행 시 `FAILED` (`SERVER_REBOOT_RECOVERED`)로 변경되고 묶여 있던 베팅의 `batchId`가 `null`로 복구되는지 검증.
2. **장기 `SUBMITTED` 배치 멤풀 드롭 복구 검증:**
   * 3분 이상 지난 `SUBMITTED` 배치의 영수증이 `null`일 때, `FAILED` (`TX_DROPPED_FROM_MEMPOOL`) 처리되고 베팅이 대기열로 복귀하는지 검증.
3. **장기 `SUBMITTED` 배치 Revert 복구 검증:**
   * 영수증의 `status === 0`일 때, `FAILED` (`ONCHAIN_TX_REVERTED`) 처리 및 베팅 대기열 복귀 검증.
4. **정상 채굴된 장기 `SUBMITTED` 배치 보존 검증:**
   * 영수증의 `status === 1`일 때, `FAILED`로 변경되지 않고 인덱서 처리를 위해 유지되는지 검증.
5. **RPC 오류 시 배치 보존 검증:**
   * 영수증 조회 시 RPC 오류가 발생하면 배치를 실패 처리하지 않고 상태를 유지하는지 검증.
6. **복구 후 만료 건 환불 검증:**
   * 복구된 베팅 중 이미 `deadline`이 지난 건이 `expireStaleBets`에 의해 `REJECTED` 처리되고 잔액이 정확히 복구되는지 검증.

### 4-2. 실 DB 통합 테스트 (`be/test/relayer.integration-spec.ts`)
* 실제 PostgreSQL DB(5443) 환경에서:
  1. `BUILDING` 배치를 인위적으로 생성하고 `relayerService.recoverBuildingBatchesOnBoot()` 실행 ➔ DB에서 배치 `FAILED` 및 베팅 `batchId = null` 확인.
  2. 3분 전 `SUBMITTED` 배치를 생성하고 mock 영수증 `null` 설정 후 `processBatches` 실행 ➔ 배치 `FAILED` 및 베팅 복구 확인.

### 4-3. 정적 분석
* `pnpm lint`, `pnpm typecheck`, `pnpm depcruise` 0 violations 통과.

---

## §5 하지 않을 것 (범위 제한)

* **인덱서의 정상 채굴 이벤트 처리 (`CONFIRMED` / `REJECTED`):** 인덱서 핸들러(`bet.ts`)의 소관이므로 변경하지 않습니다.
* **가스비 재산정 RBF (Replace-By-Fee):** 복잡성을 피하기 위해 멤풀 드롭 시 기존 배치를 실패 처리하고 새 논스로 재편성하는 단순하고 안전한 방식을 적용합니다.
