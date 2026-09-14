# [S15P21A503-186] 배치 릴레이어 구현 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-186](https://ssafy.atlassian.net/browse/S15P21A503-186) — `[BE] 배치 릴레이어 구현` |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다` |
| **브랜치** | `feature/S15P21A503-186-batch-relayer` |
| **담당** | 이예준 · SP 3 · 우선순위 High · 라벨 BE |

**완료 기준 (티켓 원문)**
* 대기 중인 서명(`bets WHERE status = 'QUEUED' AND batchId IS NULL`)을 모아 한 트랜잭션으로 제출한다
* 건수 조건(`BATCH_SIZE`)과 경과 시간 조건(`MAX_WAIT_MS`)을 만족하면 묶음을 편성한다
* 만료 임박 건(`deadline` 경과/임박)은 편성에서 제외하고 `REJECTED` 처리 및 포인트 잔액을 복구한다
* 전송 실패한 묶음(`tx_batches.status = 'FAILED'`)의 정상 건을 새 묶음으로 재편성한다

---

## §1 왜 이 작업이 필요한가

### 1-1. 배경 — 가스비 대납 및 배치 온체인 제출

사용자는 가스비(ETH) 없이 EIP-712 서명만으로 베팅에 참여한다.
백엔드 릴레이어는 사용자들의 서명 요청을 수집하여 하나의 온체인 배치 트랜잭션(`placeBetBatch`)으로
가스비를 대납하며 제출한다.

### 1-2. 아키텍처 원칙 ([ADR-0006](file:///c:/Users/SSAFY/ssafy/S15P21A503/docs/adr/0006-chain-write-paths.md))

1. **키와 논스 분리:**
   * 관리자 전송(`AdminTxPort`)은 `CHAIN_ADMIN_PRIVATE_KEY`를 사용하고,
   * 릴레이어 전송(`RelayerTxPort`)은 `CHAIN_RELAYER_PRIVATE_KEY`를 독립적으로 사용한다.
   * 키가 분리되어 있어 관리자 작업과 사용자 베팅 배치가 서로의 온체인 논스를 간섭하지 않는다.
2. **DB 소유권과 단일 기록자 경계:**
   * 릴레이어의 전용 소유 테이블은 `tx_batches`(운송 계층)이다.
   * `bets` 테이블은 릴레이어가 **배치 편성(`batchId` 부여)** 및 **만료 건 거절(`deadline` 초과 시 `REJECTED` + 잔액 복구)** 구간에만 쓴다.
   * 실제 온체인 체결 확정(`CONFIRMED`) 및 체결 거절(`BetRejected`)은 인덱서(`-189`)가 로그를 보고 기록한다.

---

## §2 현재 상태 — 무엇이 있고 무엇을 만들어야 하나

| 구성 요소 | 현재 상태 | 이 티켓에서의 작업 |
|---|---|---|
| `tx_batches` & `bets` 스키마 | `schema.prisma` 및 DB 마이그레이션 기구축 | 그대로 사용 (소유권 준수) |
| 거절 사유 코드 | `@app/shared`의 `REJECT_REASONS` (`DEADLINE_EXPIRED`) 기정의 | 만료 시 `failReason`으로 `DEADLINE_EXPIRED` 사용 |
| 체인 전송 포트 / 어댑터 | 없음 (`AdminTxPort`만 존재) | **`RelayerTxPort` · `MockRelayerTxAdapter` · `RpcRelayerTxAdapter` 신설** |
| 릴레이어 비즈니스 로직 | 없음 | **`RelayerService` 구현 (편성, 만료 처리, 실패 재편성)** |
| 릴레이어 스케줄러 | 없음 (`IndexerScheduler`만 존재) | **`RelayerScheduler` 구현 (`NODE_ENV !== 'test'` 주기적 실행)** |
| 환경설정 스키마 | `CHAIN_RELAYER_PRIVATE_KEY` 존재 | `RELAYER_POLL_MS` 등 기본값 설정 추가 |

---

## §3 무엇을 할 것인가 — 파일 단위

### 3-1. 체인 전송 포트 및 어댑터 계층 (`be/src/clients/chain/`)
* **`relayer-tx.port.ts`** [신설]:
  * 인터페이스 `RelayerTxPort`:
    ```typescript
    export interface PlaceBetParam {
      eventId: bigint; // 온체인 uint256 eventId (BettingEvent.chainEventId)
      bettor: string;  // 0x40자 hex 주소
      optionIndex: number;
      amount: bigint;
      nonce: string;   // 10진수 문자열 uint256
      deadline: Date;  // 온체인에서는 uint64 unix seconds 변환
      signature: string;
    }
    export interface RelayerTxPort {
      placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx>;
    }
    ```
  * 에러 클래스 `RelayerTxError` (`RelayerTxFailure`: `'REVERTED' | 'INSUFFICIENT_GAS_FUNDS' | 'CHAIN_UNREACHABLE' | 'NONCE_CONFLICT'`)
* **`adapters/mock-relayer-tx.adapter.ts`** [신설]:
  * 결정적 호출 기록 및 `failNext()`를 지원하는 목 어댑터
* **`adapters/rpc-relayer-tx.adapter.ts`** [신설]:
  * `ethers.Wallet(CHAIN_RELAYER_PRIVATE_KEY)` + `PredictionMarket.placeBetBatch(requests)` 호출 및 에러 매핑
* **`relayer-tx.module.ts`** [신설]:
  * `CHAIN_ADAPTER` 설정에 따라 Mock/Rpc 어댑터 DI 제공

### 3-2. 릴레이어 코어 도메인 (`be/src/relayer/`)
* **`relayer.service.ts`** [신설]:
  * `processBatches()` 핵심 파이프라인:
    1. **1단계 (만료 건 처리):**
       * `deadline <= now + SAFETY_MARGIN(10s)`인 대기 건(`status='QUEUED', batchId IS NULL`)을 조회
       * 단일 트랜잭션으로:
         * `UPDATE bets SET status = 'REJECTED', failReason = 'DEADLINE_EXPIRED' WHERE id = ...`
         * `UPDATE users SET pointBalance = pointBalance + amount WHERE id = userId`
    2. **2단계 (배치 대상 조회 & 편성 조건 검사):**
       * `SELECT bets + event(chainEventId) WHERE status = 'QUEUED' AND batchId IS NULL ORDER BY createdAt ASC LIMIT BATCH_SIZE`
       * 편성 조건:
         * `대기 건수 >= BATCH_SIZE(20)` OR
         * `가장 오래된 건 경과 시간 >= MAX_WAIT_MS(5000ms)` (최소 1건 이상 존재 시)
       * 만족하지 않으면 조기 반환
    3. **3단계 (배치 생성 및 DB 바인딩):**
       * 단일 트랜잭션으로:
         * `TxBatch.create({ status: 'BUILDING', itemCount: bets.length, chainId })`
         * `UPDATE bets SET batchId = batch.id WHERE id IN (selectedIds) AND batchId IS NULL AND status = 'QUEUED'` (조건부 업데이트로 동시성 방어)
    4. **4단계 (체인 전송 및 사후 처리):**
       * `relayerTxPort.placeBetBatch(params)` 전송
       * 성공 시: `TxBatch.update({ status: 'SUBMITTED', txHash: sent.txHash, submittedAt: now })`
       * 실패 시:
         * `TxBatch.update({ status: 'FAILED', failReason: error.message })`
         * **실패 배치의 정상 건 재편성 롤백**: `UPDATE bets SET batchId = NULL WHERE batchId = batch.id AND status = 'QUEUED'` (다음 틱에 즉시 재편성)
* **`relayer.scheduler.ts`** [신설]:
  * `NODE_ENV !== 'test'` 환경에서 `setInterval`로 `safeTick()` 실행 (`IndexerScheduler`와 동일한 in-flight 방어 및 Graceful shutdown 지원)
* **`relayer.module.ts`** [신설]:
  * `RelayerService`, `RelayerScheduler`, `PrismaService`, `RelayerTxModule` 결합

### 3-3. 환경설정 및 App 모듈 연동
* **`be/src/common/config/env.schema.ts`**:
  * `RELAYER_POLL_MS` (기본값 3000ms), `RELAYER_BATCH_SIZE` (기본값 20), `RELAYER_MAX_WAIT_MS` (기본값 5000ms) 추가
* **`be/src/app.module.ts`**:
  * `RelayerModule` 임포트 추가

---

## §4 검증 계획

| # | 대상 | 검증 내용 | 확인 방법 |
|---|---|---|---|
| 1 | 어댑터 단위 테스트 | `mock-relayer-tx.adapter.spec.ts`, `rpc-relayer-tx.adapter.spec.ts` (에러 매핑, 서명 파라미터 변환, 호출 기록) | `pnpm --filter be test src/clients/chain/` |
| 2 | 릴레이어 서비스 단위 테스트 | `relayer.service.spec.ts` (건수/시간 조건, 만료 건 DEADLINE_EXPIRED 처리 및 잔액 복구, 전송 실패 시 batchId 롤백) | `pnpm --filter be test src/relayer/` |
| 3 | 릴레이어 스케줄러 단위 테스트 | `relayer.scheduler.spec.ts` (주기적 tick, 테스트 환경 비활성화, graceful shutdown) | `pnpm --filter be test src/relayer/` |
| 4 | 릴레이어 통합 테스트 | `be/test/relayer.integration-spec.ts` (실제 DB 트랜잭션 하에서 묶음 생성, DB 바인딩, 만료 처리, 실패 재편성) | `pnpm --filter be test:e2e` |
| 5 | 전체 회귀 테스트 | 기존 단위 테스트(354건) + E2E(199건) 전수 통과 확인 | `pnpm --filter be test` & `pnpm --filter be test:e2e` |
| 6 | 정적 분석 | 린트, 타입체크, 의존성 경계 검증 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 0 violations |

---

## §5 하지 않을 것

* `PredictionMarket.sol` 컨트랙트를 직접 수정하지 않는다 (`-184` 티켓 범위).
* `POST /api/v1/bets` 베팅 접수 컨트롤러를 구현하지 않는다 (`-185` 티켓 범위).
* 인덱서의 `BetPlaced`/`BetRejected` 핸들러 로직을 변경하지 않는다 (`-189`에서 이미 완성됨).

---

## §6 열린 질문

* **Q1.** 배치 편성 조건의 기본값으로 **최대 20건 (`RELAYER_BATCH_SIZE`)**, **최대 대기 5초 (`RELAYER_MAX_WAIT_MS`)**, **폴링 3초 (`RELAYER_POLL_MS`)**, **만료 임박 마진 10초 (`RELAYER_EXPIRY_MARGIN_SECONDS`)**를 설정하는 것이 적절할까요?

> **⛔ 여기서 멈춘다.** 사용자 승인을 받은 후 코드 작업을 시작한다.
