# [S15P21A503-186] 배치 릴레이어 구현 — 결과 문서

| | |
|---|---|
| **티켓** | [S15P21A503-186](https://ssafy.atlassian.net/browse/S15P21A503-186) — `[BE] 배치 릴레이어 구현` |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다` |
| **브랜치** | `feature/S15P21A503-186-batch-relayer` |
| **담당** | 이예준 · SP 3 · 우선순위 High · 라벨 BE |

### 완료 기준 달성 여부

- [x] 대기 중인 서명(`bets WHERE status = 'QUEUED' AND batchId IS NULL`)을 모아 한 트랜잭션으로 제출한다
- [x] 건수 조건(`BATCH_SIZE`)과 경과 시간 조건(`MAX_WAIT_MS`)을 만족하면 묶음을 편성한다
- [x] 만료 임박 건(`deadline` 경과/임박)은 편성에서 제외하고 `REJECTED` 처리 및 포인트 잔액을 복구한다
- [x] 전송 실패한 묶음(`tx_batches.status = 'FAILED'`)의 정상 건을 새 묶음으로 재편성한다

---

## §1 무엇을 바꿨나

### 1-1. 체인 전송 포트 및 어댑터 신설 (`be/src/clients/chain/`)
* [`be/src/clients/chain/relayer-tx.port.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/relayer-tx.port.ts) [신설]:
  * 릴레이어가 `placeBetBatch` 트랜잭션을 전송하는 전용 포트 인터페이스 `RelayerTxPort` 및 에러 클래스 `RelayerTxError` 정의
  * `PlaceBetParam` 타입 (온체인 `uint256 eventId`, `bettor`, `optionIndex`, `amount`, `nonce`, `deadline`, `signature`)
* [`be/src/clients/chain/adapters/mock-relayer-tx.adapter.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/adapters/mock-relayer-tx.adapter.ts) [신설]:
  * 결정적 `txHash` 생성 및 `failNext()` 에러 시뮬레이션을 지원하는 목 어댑터
* [`be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts) [신설]:
  * `PredictionMarket.placeBetBatch(requests)` ABI 및 `ethers.Wallet(CHAIN_RELAYER_PRIVATE_KEY)` 기반 실체인 RPC 어댑터 및 에러 매핑
* [`be/src/clients/chain/relayer-tx.module.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/relayer-tx.module.ts) [신설]:
  * `CHAIN_ADAPTER` 설정에 따른 Mock/Rpc 동적 DI 배선

### 1-2. 릴레이어 코어 도메인 및 스케줄러 (`be/src/relayer/`)
* [`be/src/relayer/relayer.service.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/relayer/relayer.service.ts) [신설]:
  * **만료 처리:** `deadline <= now + 10s`인 대기 건에 대해 `status = 'REJECTED'`, `failReason = 'DEADLINE_EXPIRED'` 갱신 및 사용자 `pointBalance += amount` 환불
  * **배치 편성:** `대기 건수 >= BATCH_SIZE(20)` 또는 `경과 시간 >= MAX_WAIT_MS(5000ms)` 충족 시 `TxBatch`(`BUILDING` ➔ `SUBMITTED`) 생성 및 `bets.batchId` 조건부 바인딩
  * **실패 롤백:** 체인 전송 실패 시 `tx_batches.status = 'FAILED'` 기록 및 정상 대기 건들의 `batchId = NULL` 롤백을 통한 자동 재편성 지원
* [`be/src/relayer/relayer.scheduler.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/relayer/relayer.scheduler.ts) [신설]:
  * `NODE_ENV !== 'test'` 환경에서 `setInterval`로 주기적 틱 실행 및 `inFlight` 기반 Graceful Shutdown 지원
* [`be/src/relayer/relayer.module.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/relayer/relayer.module.ts) [신설]:
  * `PrismaModule` 및 `RelayerTxModule` 결합
* [`be/src/app.module.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/app.module.ts):
  * `RelayerModule` 전역 등록

### 1-3. 환경설정 스키마
* [`be/src/common/config/env.schema.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/common/config/env.schema.ts):
  * `RELAYER_POLL_MS` (기본값 3000), `RELAYER_BATCH_SIZE` (기본값 20), `RELAYER_MAX_WAIT_MS` (기본값 5000), `RELAYER_EXPIRY_MARGIN_SECONDS` (기본값 10) 추가

### 1-4. 테스트 스위트
* [`be/src/clients/chain/adapters/mock-relayer-tx.adapter.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/adapters/mock-relayer-tx.adapter.spec.ts) [신설] (2 passed)
* [`be/src/clients/chain/adapters/rpc-relayer-tx.adapter.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/adapters/rpc-relayer-tx.adapter.spec.ts) [신설] (5 passed)
* [`be/src/clients/chain/relayer-tx.module.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/relayer-tx.module.spec.ts) [신설] (2 passed)
* [`be/src/relayer/relayer.service.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/relayer/relayer.service.spec.ts) [신설] (5 passed)
* [`be/src/relayer/relayer.scheduler.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/relayer/relayer.scheduler.spec.ts) [신설] (3 passed)
* [`be/test/relayer.integration-spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/test/relayer.integration-spec.ts) [신설]: 실 DB(5443) 트랜잭션 검증 (4 passed)

---

## §2 검증 결과

### 2-1. 단위 및 통합 테스트
```bash
# 1. 릴레이어 클라이언트/서비스 단위 테스트
pnpm --filter be test src/clients/chain src/relayer
# PASS: 11 test suites, 115 passed, 115 total

# 2. 릴레이어 실 DB 통합 테스트
pnpm --filter be exec jest --config ./test/jest-e2e.json test/relayer.integration-spec.ts
# PASS: 1 test suite, 4 passed, 4 total

# 3. 전체 백엔드 단위 테스트
pnpm --filter be test
# PASS: 23 test suites, 371 passed, 371 total

# 4. 전체 백엔드 E2E / 통합 테스트
pnpm --filter be test:e2e
# PASS: 13 test suites, 203 passed, 219 total (10 skipped, 6 todo)
```

### 2-2. 정적 분석
```bash
pnpm lint && pnpm typecheck && pnpm depcruise
# ESLint: Done (0 errors, 0 warnings)
# TypeScript: Done (0 errors)
# Dependency-cruiser: Done (149 modules, 480 dependencies checked, 0 violations)
```

---

## §3 아키텍처 규칙 준수 확인

* **규칙 1 (도메인 규칙 중복 금지):** 거절 사유 코드는 `@app/shared`의 `DEADLINE_EXPIRED`를 그대로 사용.
* **규칙 2 (단일 기록자 경계, ADR-0006):**
  * `tx_batches`는 릴레이어가 단독 소유하여 생성·상태 변경(`BUILDING` ➔ `SUBMITTED` / `FAILED`)을 처리.
  * `bets`는 릴레이어가 배치 바인딩(`batchId`) 및 만료 건(`REJECTED`) 처리 구간에만 사용하며, 온체인 체결 결과는 인덱서(`-189`)가 로그를 보고 단독 기록함.
* **규칙 3 (모듈 경계):** `relayer/`는 `RELAYER_TX_PORT` DI 토큰만을 참조하고 어댑터 구현체에 직접 결합하지 않음 (`depcruise` 0 violations).
* **규칙 4 (단순성 및 안전성):** 불필요한 추상화 없이 직관적인 스케줄러와 원자적 트랜잭션으로 실패 복구 및 동시성을 제어함.

---

## §4 남은 작업 / 후속 티켓

* `S15P21A503-185`: `[BE] 베팅 접수 API와 잔액 선반영 차감 구현` (API에서 `status='QUEUED'` 적재)
* `S15P21A503-184`: `[Blockchain] PredictionMarket.placeBetBatch 구현` (스마트컨트랙트 온체인 배치 실행)
