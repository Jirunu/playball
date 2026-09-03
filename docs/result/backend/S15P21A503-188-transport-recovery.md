# [S15P21A503-188] 운송 복구 루틴과 만료 처리 구현 — 결과 문서

| | |
|---|---|
| **티켓** | [S15P21A503-188](https://ssafy.atlassian.net/browse/S15P21A503-188) — `[BE] 운송 복구 루틴과 만료 처리 구현` |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다` |
| **브랜치** | `feature/S15P21A503-188-transport-recovery` |
| **담당** | 이예준 · SP 3 · 우선순위 High · 라벨 BE |

---

## 1. 구현 내용 요약

### 1-1. 서버 부팅 시 미완료 배치 해체 및 대기열 복구 (`recoverBuildingBatchesOnBoot`)
* **목적:** 릴레이어 서버 크래시/재부팅 시 `BUILDING` 상태로 멈춘(stuck) 배치를 해체하고 묶여 있던 베팅들을 대기열로 복원.
* **구현:**
  * `RelayerService.recoverBuildingBatchesOnBoot()`: `status = 'BUILDING'` 배치를 일괄 `FAILED (SERVER_REBOOT_RECOVERED)`로 변경하고, 연결된 `QUEUED` 베팅들의 `batchId`를 `null`로 단일 DB 트랜잭션(`$transaction`)으로 원자적 복구.
  * `RelayerScheduler.onModuleInit()`: 주기적 타이머 가동 전에 부팅 복구를 1회 동기적으로 완료하여 첫 번째 틱 전에 깨끗한 대기열 상태 보장.

### 1-2. 장기 미채굴 `SUBMITTED` 트랜잭션 점검 및 멤풀 드롭 복구 (`recoverStaleSubmittedBatches`)
* **목적:** 체인 멤풀에서 가스비 급등/노드 재부팅 등으로 유실되었거나 revert된 배치를 감지하여 대기열로 복구.
* **구현:**
  * `RelayerTxPort`에 `getTransactionReceipt(txHash)` 메소드 추가.
  * `RpcRelayerTxAdapter`: `provider.getTransactionReceipt(txHash)` 호출을 통해 정규화된 영수증 `{ blockNumber, status }` 반환.
  * `MockRelayerTxAdapter`: 모의 영수증 반환 및 `setReceipt(txHash, receipt)` 헬퍼 구현.
  * `RelayerService.recoverStaleSubmittedBatches(now, timeoutMs)`:
    * `submittedAt <= now - 180s`인 `SUBMITTED` 배치 조회.
    * 영수증이 `null`인 경우: `FAILED (TX_DROPPED_FROM_MEMPOOL)` 처리 및 베팅 `batchId = null` 복구.
    * 영수증 `status === 0` (Revert)인 경우: `FAILED (ONCHAIN_TX_REVERTED)` 처리 및 베팅 `batchId = null` 복구.
    * 영수증 `status === 1` (정상 채굴)인 경우: 인덱서 처리를 위해 보존.
    * RPC 통신 오류 발생 시: 배치를 섣불리 실패 처리하지 않고 보존하여 다음 틱에 안전하게 재시도.
    * `txHash`가 없는 기형 데이터: `FAILED (MISSING_TX_HASH)`로 즉시 방어 복구.

### 1-3. 릴레이어 5단계 통합 파이프라인 완성
```text
[1. expireStaleBets(now)] ➔ [2. closeExpiredEvents(now)] ➔ [3. drainClosedEventsBatches(now)] ➔ [4. recoverStaleSubmittedBatches(now)] ➔ [5. planAndSubmitBatch(now)]
```

---

## 2. 검증 결과

### 2-1. 단위 테스트 (`be/src/relayer/relayer.service.spec.ts` 외)
* **총 383개 단위 테스트 ALL PASS (100% 통과):**
  * `MockRelayerTxAdapter`: `getTransactionReceipt` 및 `setReceipt` 주입 검증.
  * `RpcRelayerTxAdapter`: ABI 무결성 및 에러 매핑 검증.
  * `RelayerScheduler`: `NODE_ENV!=test` 시 부팅 복구 1회 선행 호출 및 타이머 기동 검증.
  * `RelayerService`:
    * 부팅 시 `BUILDING` 배치 해체 및 베팅 대기열 복귀 검증.
    * 멤풀 드롭(`null` 영수증) 시 `FAILED (TX_DROPPED_FROM_MEMPOOL)` 및 대기열 복귀 검증.
    * 온체인 Revert 시 `FAILED (ONCHAIN_TX_REVERTED)` 및 대기열 복귀 검증.
    * 정상 채굴 시 보존 검증.
    * RPC 오류 시 배치 보존 검증.
    * `txHash` 누락 배치 방어 검증.

### 2-2. E2E 및 실 DB 통합 테스트 (`be/test/relayer.integration-spec.ts`)
* **총 207개 E2E 테스트 ALL PASS (PostgreSQL 포트 5443 실 DB 검증):**
  * 실제 DB 상에서 `BUILDING` 배치 생성 후 `recoverBuildingBatchesOnBoot()` 호출 ➔ 배치 `FAILED` 및 베팅 `batchId = null` 확인.
  * 3분 전 `SUBMITTED` 배치 생성 후 멤풀 드롭 시뮬레이션 ➔ `recoverStaleSubmittedBatches()`로 배치 실패 및 대기열 복구 후, `processBatches()`를 통해 새 배치(`SUBMITTED`)로 즉시 재편성·전송되는 전체 라이프사이클 관통 검증 완료.

### 2-3. 정적 분석 및 컨벤션 검사
* `pnpm --filter be lint`: 0 errors
* `pnpm --filter be typecheck`: 0 errors
* `pnpm --filter be depcruise`: 0 violations (149 modules cruised)

---

## 3. 변경 파일 목록

| 파일 | 변경 구분 | 내용 |
|---|---|---|
| `be/src/clients/chain/relayer-tx.port.ts` | 수정 | `ChainTxReceipt` 인터페이스 및 `getTransactionReceipt` 메소드 정의 |
| `be/src/clients/chain/adapters/mock-relayer-tx.adapter.ts` | 수정 | `MockRelayerTxAdapter` 영수증 조회 및 `setReceipt` 모의 도구 구현 |
| `be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts` | 수정 | `RpcRelayerTxAdapter` 실제 RPC 영수증 조회 구현 |
| `be/src/relayer/relayer.service.ts` | 수정 | `recoverBuildingBatchesOnBoot`, `recoverStaleSubmittedBatches`, `failBatchAndRestoreBets` 파이프라인 구현 |
| `be/src/relayer/relayer.scheduler.ts` | 수정 | `onModuleInit` 시 부팅 복구 선행 실행 연결 |
| `be/src/clients/chain/adapters/mock-relayer-tx.adapter.spec.ts` | 수정 | 영수증 조회 단위 테스트 추가 |
| `be/src/relayer/relayer.service.spec.ts` | 수정 | 부팅 복구 및 멤풀 드롭 복구 단위 테스트 5종 추가 |
| `be/src/relayer/relayer.scheduler.spec.ts` | 수정 | 스케줄러 부팅 복구 호출 단위 테스트 추가 |
| `be/test/relayer.integration-spec.ts` | 수정 | 실 DB 기반 부팅 복구 및 멤풀 드롭 복구 통합 테스트 추가 |
| `docs/plan/backend/S15P21A503-188-transport-recovery.md` | 신규 | 구현 계획서 |
| `docs/result/backend/S15P21A503-188-transport-recovery.md` | 신규 | 결과 문서 |
