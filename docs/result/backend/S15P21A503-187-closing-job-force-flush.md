# [S15P21A503-187] 베팅 마감 잡과 잔여 건 강제 제출 구현 — 결과 문서

| | |
|---|---|
| **티켓** | [S15P21A503-187](https://ssafy.atlassian.net/browse/S15P21A503-187) — `[BE] 베팅 마감 잡과 잔여 건 강제 제출 구현` |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다` |
| **브랜치** | `feature/S15P21A503-187-closing-job-force-flush` |
| **계획서** | [`docs/plan/backend/S15P21A503-187-closing-job-force-flush.md`](../../plan/backend/S15P21A503-187-closing-job-force-flush.md) |
| **담당** | 이예준 · SP 3 · 우선순위 High · 라벨 BE |

### 한 줄 결과 요약
화면 마감 시각(`closesAt - CLOSE_MARGIN_SECONDS`)에 도달한 `OPEN` 이벤트의 `CLOSED` 자동 상태 전이와, 마감된 이벤트의 대기 베팅 건을 편성 조건(건수/시간) 무시하고 0건이 될 때까지 즉시 연속 제출하는 강제 드레인 플러시(`drainClosedEventsBatches`) 파이프라인을 구현하고 단위/통합 테스트를 통과했습니다.

---

## §0 개념 정리

1. **화면 마감 완충 구간 (Close Margin):**
   * 온체인 마감 시각(`closesAt`) 직전에 접수된 베팅이 릴레이어 배치 묶음 및 채굴 시간 지연으로 인해 체인에서 거절되는 현상을 방지하기 위한 완충 시간입니다.
   * 공식: $\text{화면 마감 시각} = \text{closesAt} - \text{CLOSE\_MARGIN\_SECONDS}$
   * 환경변수 `CLOSE_MARGIN_SECONDS`: 로컬 15초, Sepolia 테스트넷 60초.

2. **강제 드레인 플러시 (Drain Force Flush):**
   * 평상시 릴레이어는 `BATCH_SIZE`(20건) 도달 또는 `MAX_WAIT_MS`(5초) 경과 시에만 가스비 절감을 위해 배치를 편성합니다.
   * 이벤트가 `CLOSED`로 전이되면, **1건만 남아있거나 방금 막 들어온 건이어도** 조건을 무시하고 즉시 온체인으로 날려야 하며, 잔여 건이 20건을 초과하더라도 단일 틱 내에서 `while` 루프로 0건이 될 때까지 연속 제출하여 큐를 완전히 비워냅니다.

---

## §1 구조 (파이프라인)

`RelayerService.processBatches(now)` 1회 수행 시 4단계 파이프라인으로 실행됩니다:

```text
┌────────────────────────────────────────────────────────────────────────┐
│ RelayerService.processBatches(now)                                     │
└──────────────────┬─────────────────────────────────────────────────────┘
                   │
                   ▼
  [1. expireStaleBets(now)]
     - deadline <= now + 10s 대기 건을 REJECTED 로 바꾸고 포인트 복구
                   │
                   ▼
  [2. closeExpiredEvents(now)]
     - closesAt <= now + 15s 인 OPEN 이벤트를 CLOSED 로 전이 및 로깅
                   │
                   ▼
  [3. drainClosedEventsBatches(now)]
     - CLOSED 이벤트에 속한 QUEUED 대기 건을 0건이 될 때까지
       batchSize(20건) 단위로 즉시 연속 TxBatch 생성 및 온체인 전송 (Force Flush)
     - 실패 시 FAILED 기록 및 정상 건 롤백 후 루프 안전 탈출
                   │
                   ▼
  [4. planAndSubmitBatch(now)]
     - 남은 일반 OPEN 이벤트 대기 건에 대해 20건 or 5초 조건 충족 시 일반 배치 전송
```

---

## §2 코드 변경 내역

### 2-1. `RelayerService` (`be/src/relayer/relayer.service.ts`)
* `closeMarginSeconds`: `CLOSE_MARGIN_SECONDS` 환경변수(15초) 주입.
* `closeExpiredEvents(now: Date)`:
  * `betting_events` 테이블의 `@@index([status, closesAt])` 인덱스를 활용하여 `status = 'OPEN' AND closesAt <= closingThreshold` 이벤트를 `CLOSED`로 일괄 갱신.
* `drainClosedEventsBatches()`:
  * `where: { status: 'QUEUED', batchId: null, event: { status: 'CLOSED' } }` 조건으로 마감 이벤트 대기 건만 격리 조회.
  * `MAX_DRAIN_ITERATIONS = 50` 안전 상한 가드 내에서 `while` 루프로 전송.
* `buildAndSubmitBatch(bets)`:
  * 배치 생성(`BUILDING`) ➔ 온체인 전송 ➔ 성공(`SUBMITTED`) / 실패(`FAILED` 및 `batchId = null` 복구) 로직을 공통화하여 마감 플러시와 일반 배치 양쪽에서 안전하게 재사용.
* `ProcessBatchResult`:
  * `closedEventCount`, `forcedBatchCount`, `forcedItemCount` 필드 확장.

### 2-2. 단위 테스트 (`be/src/relayer/relayer.service.spec.ts`)
* 만료 처리, 화면 마감 전이, 0초 1건 즉시 강제 제출, 3건 분할 연속 드레인, 강제 플러시 전송 실패 롤백, 일반 OPEN 이벤트 조건부 편성 등 총 7개 테스트 케이스 완비.

### 2-3. 실 DB 통합 테스트 (`be/test/relayer.integration-spec.ts`)
* 실제 PostgreSQL DB(5443)에서 화면 마감 시점 전이 및 마감 이벤트 대기 건 0초 강제 제출 end-to-end 검증 6개 케이스 통과.

---

## §3 검증 결과

| 검증 명령 | 결과 | 상세 |
|---|---|---|
| `pnpm --filter be test` | **통과 (PASS)** | 23개 테스트 스위트, 373개 단위 테스트 전체 성공 |
| `pnpm --filter be test:e2e` | **통과 (PASS)** | 13개 테스트 스위트, 205개 E2E/통합 테스트 전체 성공 |
| `pnpm --filter be lint` | **통과 (0 errors)** | ESLint 린트 규칙 100% 준수 |
| `pnpm --filter be typecheck` | **통과 (0 errors)** | TypeScript 컴파일 타입 오류 0건 |
| `pnpm --filter be depcruise` | **통과 (0 violations)** | 149개 모듈 경계 검사 100% 준수 |

---

## §4 남은 위험 및 향후 계획

* **남은 위험:** 없음 (전송 실패 시 자동 롤백 및 다음 틱 재시도, 무한 루프 가드 50회 제한 내장).
* **후속 티켓 연계:**
  * `[S15P21A503-185]`(사용자 베팅 접수 API): 마감 전 베팅 접수 시 `OPEN` 이벤트 상태 및 `closesAt - margin` 검증 수행.
  * `[S15P21A503-188]`(운송 계층 트랜잭션 복구 잡): 릴레이어 프로세스 비정상 종료 시 stuck된 `BUILDING` 배치 복구.
