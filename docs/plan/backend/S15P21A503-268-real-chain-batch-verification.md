# [S15P21A503-268] 배치 제출·거절 실제 체인 검증 — 계획서 (보강판)

| | |
|---|---|
| **티켓** | [S15P21A503-268](https://ssafy.atlassian.net/browse/S15P21A503-268) — `[BE] 배치 제출·거절 실제 체인 검증` |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다.` |
| **브랜치** | `test/S15P21A503-268-real-chain-batch-verification` (`develop` 기준) |
| **담당** | 이예준 · SP 3 · 우선순위 Medium · 라벨 BE |

---

## 1. 배경 및 목적

### 1-1. 왜 이 작업이 필요한가
* 이전 티켓 `S15P21A503-160` (실제 체인 어댑터 전환 검증) 당시, `PredictionMarket.sol`의 `placeBetBatch`가 미구현 상태(`S15P21A503-184` 미착수)였고 릴레이어(`S15P21A503-186` 미착수)도 없어 배치 제출 및 거절 로그 검증을 물리적으로 수행할 수 없었습니다.
* 따라서 `160`에서는 읽기·민팅·이벤트 생성 검증만 완결하고, 배치 제출·거절 실체인 검증을 `S15P21A503-268`로 분리했습니다.
* **현재 시점 현황:**
  * `S15P21A503-184` (PredictionMarket 배치 베팅 컨트랙트 함수 `placeBetBatch`)가 머지 완료되었습니다.
  * `S15P21A503-186` (배치 릴레이어) 및 `S15P21A503-189` (인덱서 확정·거절 핸들러)가 완료되어 있습니다.
  * `packages/shared/src/eip712.ts`에 `BET_EIP712_TYPES`와 `buildEip712Domain`이 완비되어 있습니다.
* 이제 실제 로컬 체인 노드에서 릴레이어가 `placeBetBatch`를 실행했을 때:
  1. 실제 온체인 `BetPlaced`와 `BetRejected` 로그가 동일 트랜잭션에서 발생하고,
  2. 컨트랙트의 거절 사유 번호(`uint8 reason`)가 `@app/shared`의 `REJECT_REASONS` 정의와 정확히 일치하며,
  3. 백엔드 인덱서가 `CONFIRMED`(좌표 4종 기록) 및 `REJECTED`(`failReason` 기록 + 포인트 잔액 복구)로 정확히 프로젝션하는지,
  4. 목 어댑터(`MockChainAdapter` + `rejectedScenario`) 실행 결과와 프로젝션 내용이 100% 일치하는지 최종 검증해야 합니다.

### 1-2. 완료 기준 (티켓 명시)
1. 실제 체인에 배치를 제출하고 `BetPlaced` 로그로 `bets`가 `CONFIRMED` + 체인 좌표 4종(`chainId`, `txHash`, `logIndex`, `blockNumber`)이 기록된다.
2. 거절 로그(`BetRejected`)로 `bets`가 `REJECTED` + `failReason`이 되고 사전 차감되었던 유저 잔액이 복구된다.
3. 한 배치 안에서 통과 건과 거절 건이 동시에 갈리는 것을 실제 온체인 로그로 확인한다.
4. 컨트랙트가 방출한 거절 사유 번호가 `@app/shared`의 `REJECT_REASONS`와 일치한다 (`rejectReasonFromNumber` 매핑 검증).
5. 좌표·id를 제외한 비즈니스 프로젝션 결과가 목 어댑터 결과와 내용상 일치한다.

---

## 2. 심층 분석 및 보강 사항 (문제점 사전 해결)

### 2-1. 릴레이어 권한(`NotRelayer`) 및 서명자 분리
* `PredictionMarket.sol`의 `placeBetBatch`는 `msg.sender != _relayer`일 경우 즉시 `revert NotRelayer()`를 발생시킵니다 (유일한 revert).
* 로컬 배포(`deploy-local.ts`) 시 Hardhat Account #1이 릴레이어로 등록됩니다.
* 따라서 `rpc-chain.integration-spec.ts`에 `CHAIN_E2E_RELAYER_PRIVATE_KEY` 환경변수를 추가하여 릴레이어 전용 지갑으로 `placeBetBatch`를 전송해야 합니다.
* 저장소 규칙 준수: 하드코딩된 개인키 문자열을 코드에 남기지 않고 환경변수로 주입받습니다.

### 2-2. 유저 EIP-712 서명 및 주소 격리
* 테스트 유저 A(통과)와 B(거절)는 `Wallet.createRandom().connect(provider)`를 사용하여 생성합니다.
* 장점:
  1. 테스트 실행마다 독립적인 신규 지갑 주소가 생성되므로 기존 논스나 잔액과 충돌하지 않음.
  2. 코드 내에 개인키를 하드코딩하지 않고도 ethers의 `wallet.signTypedData(domain, BET_EIP712_TYPES, payload)`를 안전하게 호출 가능.
* 통과/거절 조건 제어:
  * User A: `token.mint(userA.address, 10_000n)`으로 온체인 토큰을 사전 발행 -> 금액 및 잔액 검사 통과.
  * User B: 토큰 미발행(잔액 0n) -> 컨트랙트 `_checkBet`의 잔액 검사(`balanceOf < amount`)에서 `RejectReason.INSUFFICIENT_BALANCE`(7) 발생.

### 2-3. 논스(Nonce) 및 타임스탬프 불변식 준수
* 컨트랙트 `_checkBet` 및 `placeBetBatch` 검증 순서:
  1. 서명 검증 -> 2. `deadline` 만료 검증 -> 3. 논스 중복 검증 -> 4. `closesAt` 마감 검증 -> 5. 중복 베팅 검증 -> 6. 베팅 금액 범위 -> 7. 잔액 검증.
* 잔액 부족(`INSUFFICIENT_BALANCE`)에 정상 도달하기 위해:
  * `closesAt`은 현재 블록 시각 기준 1시간 뒤(`now + 3600n`)로 설정 (마감 미도달).
  * `deadline`은 현재 블록 시각 기준 30분 뒤(`now + 1800n`)로 설정 (만료 미도달).
  * `amount`는 `minBet`(100n) ~ `maxBet`(1,000n) 사이인 `300n`, `700n`으로 설정 (범위 정상).
  * `nonce`는 10진수 문자열(`2001`, `2002`)과 BigInt(`2001n`, `2002n`)로 EIP-712 페이로드, 온체인 구조체, DB 행에 일치시킴.

### 2-4. DB 외래키 제약조건 및 정리 순서 (CleanUp)
* `cleanUp()` 함수 실행 시 외래키 참조 관계를 반드시 지켜야 합니다:
  * `Bet` 행이 `User` 및 `BettingEvent`를 참조하므로, `prisma.bet.deleteMany`를 `user` 및 `bettingEvent` 삭제보다 반드시 먼저 수행해야 함.
  * User A, B의 loginId(`e2e-rpc-bettor-a`, `e2e-rpc-bettor-b`)를 전용으로 분리하여 다른 테스트 데이터 오염 방지.

---

## 3. 변경 대상 파일 및 구체적 구현 내용

### 3-1. `be/test/rpc-chain.integration-spec.ts`

1. **상수 및 ABI 확장:**
   ```typescript
   const RELAYER_KEY = process.env.CHAIN_E2E_RELAYER_PRIVATE_KEY ?? '';
   const READY_BATCH = READY && RELAYER_KEY !== '';

   // MARKET_ABI 에 placeBetBatch 및 이벤트 추가
   const MARKET_ABI = [
     'function createEvent(bytes32 metadataHash, uint64 closesAt, uint8 optionCount, uint256 minAmount, uint256 maxAmount) external returns (uint256)',
     'function placeBetBatch(tuple(uint256 eventId, address bettor, uint8 optionIndex, uint256 amount, uint256 nonce, uint64 deadline, bytes signature)[] requests) external',
     'event EventCreated(uint256 indexed eventId, bytes32 metadataHash, uint64 closesAt, uint8 optionCount, uint256 minBet, uint256 maxBet)',
     'event BetPlaced(uint256 indexed eventId, address indexed bettor, uint8 optionIndex, uint256 amount, uint256 nonce)',
     'event BetRejected(address indexed bettor, uint256 nonce, uint8 reason)',
   ];
   ```

2. **EIP-712 서명 도우미 함수:**
   * `@app/shared`의 `buildEip712Domain`, `BET_EIP712_TYPES` 활용:
   ```typescript
   async function signBetRequest(
     marketAddress: string,
     signer: Wallet,
     payload: {
       eventId: bigint;
       bettor: string;
       optionIndex: number;
       amount: bigint;
       nonce: bigint;
       deadline: bigint;
     },
   ) {
     const domain = buildEip712Domain(CHAIN_ID, marketAddress);
     const signature = await signer.signTypedData(
       domain,
       BET_EIP712_TYPES,
       {
         eventId: payload.eventId.toString(),
         bettor: payload.bettor,
         optionIndex: payload.optionIndex,
         amount: payload.amount.toString(),
         nonce: payload.nonce.toString(),
         deadline: Number(payload.deadline),
       },
     );
     return { ...payload, signature };
   }
   ```

3. **`describe('배치 베팅 제출 및 거절 실체인 검증 (S15P21A503-268)')` 테스트 블록 구현:**
   * **[검증 1: 온체인 배치 분기 확인]**
     * User A (토큰 10,000 보유, 베팅 300) + User B (토큰 0 보유, 베팅 700) 배치 전송.
     * 1건의 트랜잭션 영수증에 `BetPlaced`와 `BetRejected`가 각각 포함됨을 확인.
     * `BetRejected`의 `reason` 필드가 7(`INSUFFICIENT_BALANCE`)임을 온체인 이벤트 로그에서 직접 검증.
   * **[검증 2: 인덱서 프로젝션 및 잔액 복구 확인]**
     * `indexer.tick()` 실행 후:
     * User A의 베팅: `status === 'CONFIRMED'`, `chainId`, `txHash`, `logIndex`, `blockNumber` 기록 확인.
     * User B의 베팅: `status === 'REJECTED'`, `failReason === 'INSUFFICIENT_BALANCE'`.
     * User B의 DB 잔액: 접수 시 차감되었던 700이 온체인 거절 처리 후 700으로 복구(`increment`)되었는지 확인.
   * **[검증 3: 목 어댑터(MockChainAdapter)와의 스냅샷 일치 확인]**
     * 동일 시나리오(`rejectedScenario`)를 목 어댑터로 실행한 프로젝션 스냅샷과 실체인 실행 결과의 비즈니스 데이터가 100% 일치(`toEqual`)함을 단정.

---

## 4. 검증 절차

```text
1. [단위 테스트 무손상] → pnpm --filter be test (420 tests pass)
2. [전체 E2E 테스트]   → pnpm --filter be test:e2e (217 tests pass)
3. [로컬 노드 및 배포] → 터미널 1: pnpm chain:node
                       터미널 2: pnpm chain:deploy:local
4. [실체인 통합 검증]   → $env:CHAIN_E2E_* 설정 후 jest test/rpc-chain 실행하여 신규 테스트 통과 확인
5. [정적 분석 검증]     → pnpm --filter be lint, typecheck, depcruise (0 violations)
```

---

## 5. 하지 않을 것 (범위 제한)
* `PredictionMarket.sol` 코드 변경 (컨트랙트 파트 구현 완료).
* `.env.test` 파일에 개인키 하드코딩 저장 금지.
* 화면 또는 API 컨트롤러 코드 수정 (인덱서-체인 통합 검증 스펙에 한정).
