# [S15P21A503-268] 배치 제출·거절 실제 체인 검증 — 결과 문서

| | |
|---|---|
| **티켓** | [S15P21A503-268](https://ssafy.atlassian.net/browse/S15P21A503-268) — `[BE] 배치 제출·거절 실제 체인 검증` |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다.` |
| **브랜치** | `test/S15P21A503-268-real-chain-batch-verification` |
| **담당** | 이예준 |
| **완료일** | 2026-09-03 |

---

## 1. 한 줄 요약
로컬 체인(Hardhat 31337) 노드 및 릴레이어 환경에서 `PredictionMarket.placeBetBatch`를 실행하여, 단일 트랜잭션 내 `BetPlaced`와 `BetRejected`의 온체인 방출, 거절 사유 번호(7: `INSUFFICIENT_BALANCE`) 대조, 인덱서의 `CONFIRMED`/`REJECTED` 프로젝션 및 잔액 복구, 그리고 목 어댑터(`MockChainAdapter`) 결과와의 100% 일치를 검증 완료했습니다.

---

## 2. 주요 변경 사항

### 2-1. `be/test/rpc-chain.integration-spec.ts`
* **릴레이어 환경변수 및 ABI 확장:**
  * `CHAIN_E2E_RELAYER_PRIVATE_KEY` 환경변수 추가 (미제공 시 배치 베팅 블록 안전 스킵).
  * `MARKET_ABI`에 `placeBetBatch` 함수 및 `BetPlaced`, `BetRejected` 이벤트 정의 추가.
  * `TypedMarketContract`에 `placeBetBatch` 타입 정의.
* **EIP-712 서명 및 런타임 지갑 격리:**
  * `@app/shared`의 `buildEip712Domain`, `BET_EIP712_TYPES` 활용.
  * `Wallet.createRandom().connect(provider)`로 동적 지갑을 생성하여 코드에 개인키를 하드코딩하지 않고 안전하게 EIP-712 서명 생성 및 논스/잔액 간섭 방지.
* **배치 제출 및 분기 시나리오 구성:**
  * User A: 토큰 사전 충전(10,000 PNT), 300 PNT 베팅 (정상 통과).
  * User B: 토큰 미충전(0 PNT), 700 PNT 베팅 (`INSUFFICIENT_BALANCE` 거절 유도).
  * 릴레이어 지갑으로 `market.placeBetBatch([reqA, reqB])` 1건 제출.
* **실체인 온체인 로그 및 인덱서 프로젝션 단정:**
  * 동일 트랜잭션 영수증에서 `BetPlaced`와 `BetRejected` 동시 방출 검증.
  * `BetRejected`의 사유 번호(`uint8 = 7`)가 `@app/shared`의 `rejectReasonFromNumber(7) === 'INSUFFICIENT_BALANCE'`와 일치함을 단정.
  * 인덱서 `tick()` 후 User A의 베팅이 `CONFIRMED` 및 체인 좌표 4종(`chainId`, `txHash`, `logIndex`, `blockNumber`) 기록 확인.
  * User B의 베팅이 `REJECTED` 및 `failReason === 'INSUFFICIENT_BALANCE'` 기록 확인.
  * User B의 사전 차감되었던 잔액(0 PNT)이 거절 처리 후 700 PNT로 복구(`increment`)되었음을 단정.
* **목 어댑터(MockChainAdapter)와의 프로젝션 스냅샷 일치 단정:**
  * 동일 시나리오를 `MockChainAdapter`로 재생성 및 인덱싱하여, 좌표를 제외한 비즈니스 프로젝션 데이터(상태, 선택지, 베팅액, 거절사유, 복구 잔액)가 실체인 결과와 100% 동일(`toEqual`)함을 증명.
* **FK 제약조건을 고려한 `cleanUp()` 강화:**
  * `bettingOption` 및 `bettingEvent` 삭제 시 `chainEventId`뿐 아니라 테스트 유저(`creator`) 기준 삭제 조건을 포함하여 외래키 충돌을 원천 차단.

---

## 3. 완료 기준 대조표

| # | 계획서 완료 기준 | 달성 여부 | 검증 근거 |
|---|---|:---:|---|
| 1 | 실제 체인에 배치를 제출하고 `BetPlaced` 로그로 `bets`가 `CONFIRMED` + 체인 좌표 4종이 된다 | **달성** | `test/rpc-chain.integration-spec.ts`: User A 베팅의 `status === 'CONFIRMED'`, `chainId === 31337`, `txHash === receipt.hash`, `logIndex`, `blockNumber` 단정 통과 |
| 2 | 거절 로그로 `bets`가 `REJECTED` + `failReason`이 되고 깎인 잔액이 복구된다 | **달성** | User B 베팅의 `status === 'REJECTED'`, `failReason === 'INSUFFICIENT_BALANCE'`, `user.pointBalance === 700n` (0에서 700으로 복구) 단정 통과 |
| 3 | 한 배치에서 통과 건과 거절 건이 갈리는 것을 실제 로그로 확인한다 | **달성** | 단일 트랜잭션 `batchReceipt.logs`에서 `BetPlaced`와 `BetRejected`가 같은 트랜잭션 해시 내에서 순차 방출됨을 확인 |
| 4 | 컨트랙트가 방출한 거절 사유 번호가 `@app/shared`의 `REJECT_REASONS`와 일치한다 | **달성** | `expect(Number(rejectedLog.args[2])).toBe(7)` 및 `expect(rejectReasonFromNumber(7)).toBe('INSUFFICIENT_BALANCE')` 단정 통과 |
| 5 | 좌표를 제외한 결과가 목 어댑터 결과와 일치한다 | **달성** | `expect(mockSnapshot).toEqual(realBatchSnapshot)` 단정 통과 |

---

## 4. 검증 결과

### 4-1. 실체인 통합 테스트
```powershell
$env:CHAIN_E2E_RPC_URL="http://127.0.0.1:8545"
$env:CHAIN_E2E_CHAIN_ID="31337"
$env:CHAIN_E2E_MARKET_ADDRESS="0x4C2F7092C2aE51D986bEFEe378e50BD4dB99C901"
$env:CHAIN_E2E_POINT_TOKEN_ADDRESS="0x367761085BF3C12e5DA2Df99AC6E1a824612b8fb"
$env:CHAIN_E2E_ADMIN_PRIVATE_KEY="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
$env:CHAIN_E2E_RELAYER_PRIVATE_KEY="0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
pnpm --filter be exec jest --config ./test/jest-e2e.json test/rpc-chain.integration-spec.ts
```
* **결과:**
  * `PASS test/rpc-chain.integration-spec.ts (13 passed, 13 total, 0 failed)`
  * 기존 검증 10건 + 신규 배치 베팅 검증 3건 전체 통과.
  * 멱등성 및 cleanup 재실행 통과.

### 4-2. CI 환경 호환성 검증 (환경변수 미제공 시 opt-in 스킵)
```bash
pnpm --filter be exec jest --config ./test/jest-e2e.json test/rpc-chain.integration-spec.ts
```
* **결과:**
  * `1 skipped, 13 skipped, 13 total` (정상 통과 및 스킵 안내 로그 출력).

### 4-3. 전체 백엔드 단위 및 E2E 회귀 검증
* `pnpm --filter be test`: **25 passed, 420 passed, 420 total**
* `pnpm --filter be test:e2e`: **15 passed, 1 skipped, 236 passed, 6 todo, 0 failed**

### 4-4. 정적 분석 및 컨벤션 검증
* `pnpm --filter be lint`: **0 errors, 0 warnings**
* `pnpm --filter be typecheck`: **0 errors (tsc --noEmit 성공)**
* `pnpm --filter be depcruise`: **0 violations (155 modules cruised)**

---

## 5. 남은 작업 및 특이사항
* 본 티켓을 통해 `placeBetBatch`에 대한 온체인 실체인 검증이 100% 완료되었습니다.
* 정산/취소(`settle`, `cancel`) 및 수령(`claimFor`, `withdrawFor`)의 실체인 검증은 해당 컨트랙트 구현이 완료되는 후속 스프린트 티켓에서 순차 진행될 예정입니다.
