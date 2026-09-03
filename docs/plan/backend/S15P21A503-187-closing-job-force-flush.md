# [S15P21A503-187] 베팅 마감 잡과 잔여 건 강제 제출 구현 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-187](https://ssafy.atlassian.net/browse/S15P21A503-187) — `[BE] 베팅 마감 잡과 잔여 건 강제 제출 구현` |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다` |
| **브랜치** | `feature/S15P21A503-187-closing-job-force-flush` |
| **담당** | 이예준 · SP 3 · 우선순위 High · 라벨 BE |

### 완료 기준
- [ ] 화면 마감 시각(`closesAt - CLOSE_MARGIN_SECONDS`)에 도달한 `OPEN` 이벤트를 `CLOSED` 상태로 안전하고 멱등하게 전이한다
- [ ] 마감된 이벤트(`CLOSED`)에 속한 미제출 대기 건(`status = 'QUEUED' AND batchId IS NULL`)을 편성 조건(건수 상한/대기 시간)을 무시하고 즉시 강제 배치 편성(`TxBatch`)하여 온체인으로 전송한다
- [ ] 마감 잔여 건이 `batchSize`(20건)를 초과하는 경우(예: 45건), 다음 틱을 기다리지 않고 `while` 루프로 잔여 건이 0이 될 때까지 연속 즉시 제출(Drain Force Flush)한다
- [ ] 강제 제출 트랜잭션이 실패할 경우 정상 건을 `batchId = NULL`로 롤백하여 다음 틱에 자동 재시도되도록 보장한다
- [ ] 배치가 체인에 도착하는 시점(블록 채굴)이 온체인 마감(`closesAt`) 이전이므로 정상 수용됨을 단위 및 실 DB 통합 테스트로 증명한다

---

## §1 왜 이 작업이 필요한가 (배경 및 불변식)

### 1-1. 화면 마감과 온체인 마감의 완충 구간 (Close Margin)
스마트컨트랙트(`PredictionMarket.sol`)는 `block.timestamp >= closesAt` 시점에 트랜잭션 수용을 거부합니다.
사용자가 마감 직전(예: 마감 1초 전)에 베팅을 접수하면, 릴레이어가 배치를 모으고 체인에 트랜잭션을 브로드캐스트하여 블록이 채굴되는 동안(수 초~수십 초) 온체인 마감 시각을 넘겨버려 베팅이 대량 거절되는 사고가 발생할 수 있습니다.

이를 방지하기 위해 **화면 마감 시각 = `closesAt - CLOSE_MARGIN_SECONDS`** 공식을 적용합니다:
$$\text{now} \ge \text{closesAt} - \text{CLOSE\_MARGIN\_SECONDS} \iff \text{closesAt} \le \text{now} + \text{CLOSE\_MARGIN\_SECONDS} \times 1000$$
화면 마감 시점부터 온체인 마감 시점까지 최소 15초(로컬)/60초(테스트넷)의 가스비 대납 및 블록 채굴 완충 시간을 확보합니다.

### 1-2. 조건 무시 즉시 강제 제출 (Force Flush)과 연속 드레인 (Drain Flush)
* **일반 릴레이어 (-186):** 가스비 절감을 위해 `BATCH_SIZE`(20건)에 도달하거나 `MAX_WAIT_MS`(5초)가 경과해야 배치를 묶습니다.
* **마감 이벤트 잔여 건 (-187):** 이벤트가 `CLOSED`로 전이되는 순간, **1건만 대기 중이어도** 또는 **방금 막 접수된 건이어도** 일반 대기 조건을 완전히 무시하고 즉시 배치를 생성하여 온체인으로 전송해야 합니다.
* **연속 드레인 (Drain):** 마감된 이벤트의 대기 건이 45건 쌓여 있을 때, 틱 주기(3초)마다 1배치씩 보내면 총 9초가 소요되어 완충 시간(15초)의 대부분을 소모합니다. 따라서 마감 이벤트 대기 건이 남아있는 한 **단일 틱 내에서 `while` 루프로 20건씩 즉시 연속 생성·전송**하여 큐를 완전히 비워냅니다.

---

## §2 현재 상태

* `[S15P21A503-186]` 완료:
  * `RelayerService` & `RelayerScheduler`: 대기 중인 베팅을 모아 `TxBatch`를 생성하고 `placeBetBatch`로 전송하는 기본 루프 및 만료 처리/실패 롤백 구현 완료.
  * `CLOSE_MARGIN_SECONDS` 환경변수(로컬 15, Sepolia 60) 스키마 등록 완료.
* 현재 없는 것:
  * `OPEN` ➔ `CLOSED` 이벤트 상태 자동 전이 로직 (`closeExpiredEvents`).
  * 마감된 이벤트(`CLOSED`)의 잔여 대기 건에 대한 조건 무시 즉시 강제 플러시 및 다건 연속 드레인(`drainClosedEventsBatches`) 로직.

---

## §3 무엇을 할 것인가 (상세 설계)

### 3-1. `RelayerService` 4단계 파이프라인 설계 (`be/src/relayer/relayer.service.ts`)

`processBatches(now: Date)` 1회 수행 시 아래 4단계를 순서대로 원자적·순차적으로 실행합니다:

```text
[1. expireStaleBets(now)]
   │ 만료 임박(deadline <= now + 10s) 대기 건 REJECTED 처리 및 포인트 환불
   ▼
[2. closeExpiredEvents(now)]
   │ closesAt <= now + CLOSE_MARGIN_SECONDS 인 OPEN 이벤트를 CLOSED 로 전이
   ▼
[3. drainClosedEventsBatches(now)]
   │ CLOSED 이벤트에 속한 대기 건(QUEUED)을 0건이 될 때까지 batchSize(20건) 단위로 즉시 연속 전송
   ▼
[4. planAndSubmitBatch(now)]
   │ 일반 OPEN 이벤트 대기 건에 대해 건수(20건) or 대기시간(5초) 충족 시 일반 배치 전송
```

#### A. `closeExpiredEvents(now: Date): Promise<number>`
* 화면 마감 임계치 계산: `closingThreshold = new Date(now.getTime() + this.closeMarginSeconds * 1000)`
* `betting_events` 테이블에서 `status = 'OPEN' AND closesAt <= closingThreshold` 조건의 이벤트들을 일괄 `status = 'CLOSED'`로 갱신 (`updateMany`).
* `@@index([status, closesAt])` 인덱스를 활용하여 `O(log N)` 속도로 조회.
* 마감 처리된 이벤트 개수 로깅 및 반환.

#### B. `drainClosedEventsBatches(now: Date): Promise<DrainResult>`
* 마감된 이벤트(`CLOSED`)에 속한 `status = 'QUEUED' AND batchId IS NULL` 베팅을 조회 (`take: this.batchSize`, `where: { event: { status: 'CLOSED' } }`).
* 대기 건이 존재하는 동안 `while` 루프 반복 (`MAX_DRAIN_ITERATIONS = 50` 안전 상한 가드):
  1. `TxBatch` 생성 (`status = 'BUILDING'`) 및 해당 베팅들의 `batchId` 원자적 바인딩.
  2. `relayerTx.placeBetBatch(requests)` 온체인 트랜잭션 전송.
  3. 성공 시 `TxBatch.status = 'SUBMITTED'`, 실패 시 `TxBatch.status = 'FAILED'` 및 정상 건 `batchId = NULL` 롤백.
  4. 실패 시 무한 루프 방지를 위해 드레인을 중단(`break`)하고 다음 틱에 재시도하도록 안전 탈출.
  5. 성공 시 다음 20건을 계속 조회하여 잔여 건이 0건이 될 때까지 연속 처리.

#### C. `planAndSubmitBatch(now: Date): Promise<ProcessBatchResult>`
* `drainClosedEventsBatches` 완료 후 남은 일반 `OPEN` 이벤트 대기 건(`where: { event: { status: 'OPEN' } }`)들에 대해 기존의 `isFull` or `isTimeElapsed` 조건을 검사하여 평상시 가스비 최적화 배치를 편성.

### 3-2. 반환 인터페이스 확장
```typescript
export interface ProcessBatchResult {
  expiredCount: number;
  closedEventCount: number;
  forcedBatchCount: number;
  forcedItemCount: number;
  submittedBatchId: bigint | null;
  submittedItemCount: number;
  failedBatchId: bigint | null;
}
```

---

## §4 검증 계획

### 4-1. 단위 테스트 (`be/src/relayer/relayer.service.spec.ts`)
1. **마감 시점 전이 검증:**
   * `closesAt`이 `now + 10s` (마진 15s 이내)인 `OPEN` 이벤트를 `CLOSED`로 전이하는지 검증.
   * `closesAt`이 `now + 20s` (마진 15s 초과)인 `OPEN` 이벤트는 그대로 `OPEN`을 유지하는지 검증.
2. **0초 경과 1건 강제 플러시 검증:**
   * `CLOSED` 이벤트에 속한 베팅이 1건이고 방금 막 생성(`createdAt = now`)되었어도, 즉시 배치를 편성하여 전송하는지 검증.
3. **대량 잔여 건 분할 드레인(Drain) 검증:**
   * `CLOSED` 이벤트에 속한 베팅이 45건일 때, 20건 / 20건 / 5건으로 총 3개의 배치가 단일 틱 내에서 연속 전송되는지 검증.
4. **일반 OPEN 이벤트 대기 보존 검증:**
   * `OPEN` 이벤트의 대기 건이 1건이고 2초만 경과한 경우, 강제 플러시되지 않고 대기열을 유지하는지 검증.
5. **강제 플러시 실패 롤백 및 재시도 검증:**
   * 강제 플러시 도중 체인 전송 에러 발생 시 `TxBatch`가 `FAILED`로 기록되고 베팅들의 `batchId`가 `NULL`로 복구되는지 검증.

### 4-2. 실 DB 통합 테스트 (`be/test/closing-force-flush.integration-spec.ts` & `be/test/relayer.integration-spec.ts`)
* 실제 PostgreSQL DB(5443) 환경에서:
  1. `OPEN` 상태인 이벤트 A의 `closesAt`을 `now + 10초`로 생성.
  2. 이벤트 A에 3건의 베팅을 `QUEUED`로 생성.
  3. `relayerService.processBatches(now)` 실행.
  4. 이벤트 A가 `CLOSED`로 전이되었는지 DB 조회 검증.
  5. 3건의 베팅이 `SUBMITTED` 상태의 `TxBatch`로 묶이고 `batchId`가 바인딩되었는지 검증.

### 4-3. 정적 분석
* `pnpm lint`, `pnpm typecheck`, `pnpm depcruise` 0 violations 통과.

---

## §5 하지 않을 것 (범위 제한)

* **정산(`SETTLED`) 및 취소(`CANCELLED`) 처리:** 관리자 정산/취소 트랜잭션 및 체인 인덱서(`-189`)의 영역이므로 마감 잡에서는 다루지 않습니다.
* **베팅 접수 API (`-185`):** 사용자 요청 접수 엔드포인트는 `-185` 티켓에서 구현하며, 마감 잡은 DB의 이벤트 및 대기열 상태만을 기반으로 동작합니다.
