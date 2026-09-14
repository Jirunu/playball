# S15P21A503-450 — 편성된 채 멈춘 QUEUED 베팅 회수기 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-450](https://ssafy.atlassian.net/browse/S15P21A503-450) |
| 제목 | `[BE] 편성된 채 멈춘 QUEUED 베팅 회수기 추가` |
| 브랜치 | `bugfix/S15P21A503-450-stranded-bet-recovery` (base `develop` = `76ddcb8`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| SP | 3 |
| 선행 | [448](https://ssafy.atlassian.net/browse/S15P21A503-448) **완료** (`blocks` 해제) · 443·451·449·477·423 완료 |
| 해소 대상 | `RLY-16` 🔴 |

**완료 기준 (티켓 원문)**

> 배치가 종결된 `QUEUED` 건을 찾아 재편성 대상으로 되돌리거나 만료 처리하는 루틴이 릴레이어 틱에 들어간다. 종결 배치에 `QUEUED` 건을 심어 두고 한 틱 돌렸을 때 `batchId` 가 풀리거나 예약이 해제되는지 통합 테스트로 확인한다.

---

## 0. 이 티켓은 앞의 여섯과 방향이 반대다

| | 지금까지 (423·477·443·451·449·448) | 이 티켓 |
|---|---|---|
| 하는 일 | **잘못된 판단을 막는다** | **막아 둔 결과 쌓인 것을 치운다** |
| 실패했을 때 | 아무 일도 안 일어난다(보수적으로 남는다) | **451 이 닫은 자금 누수 창을 다시 연다** |

451 은 시간 상한 강제 만료를 **일부러 넣지 않았다.** 이 티켓은 그것을 넣는 티켓이 아니다 — **회수 조건을 무엇으로 잡을지가 전부**다. 잘못 잡으면 유령 tx 가 착지한 건의 예약을 풀어 `hardBalance` 와 체인이 어긋난다(불변식 I7).

---

## 1. 왜 이 작업이 필요한가

### 1-1. `batchId ≠ null` 인 `QUEUED` 베팅을 회수하는 경로가 **없다**

감사 `RLY-16` 🔴. `batchId` 를 `null` 로 되돌리는 코드는 저장소에 셋뿐이다.

| 코드 | 조건 |
|---|---|
| `failBatchAndRestoreBets` (`relayer.service.ts:408`) | 그 배치가 `FAILED` 로 갈 때 |
| `recoverBuildingBatchesOnBoot` (`:218`) | 부팅 시 `BUILDING` 배치 |
| 재활용 (`bets.service.ts`) | **`status = REJECTED`** 인 행만 |

**`QUEUED` 인 채 배치에 묶인 베팅을 자동으로 걷어 가는 경로가 하나도 없다.**

### 1-2. 그것이 새 모델에서 자금 동결이다

옛 모델은 접수 시 이미 차감했으므로 이 상황이 안 보였다. 지금은 `users.hardReserved` 가 **영구히 높게 남아 가용 베팅액과 가용 인출액이 동시에 줄어든다.**

그리고 **불변식 I4·I5 는 여전히 성립한다** — 사용자 집계와 행별 예약이 함께 남아 있어서다. 그래서 **[462]** 대사 잡이 생겨도 **I4/I5 로는 안 잡힌다.** `hardBalance` 도 정확하므로 **I7 로도 안 잡힌다.** 어느 불변식도 위반하지 않으면서 사용자 돈이 잠긴다.

### 1-3. 앞의 여섯 티켓이 이 티켓에 넘긴 짐이 넷이다

| 출처 | 남긴 것 | 지금 상태 |
|---|---|---|
| `RLY-16` 원본 | `QUEUED` + `batchId ≠ null` 동결 | 회수 경로 없음 |
| **477** | `SUBMITTED` + `txHash = null` **보류 배치** | *"갔는지 판별하려면 논스를 물어야 하는데"* 라며 미룸 |
| **451** | **보류(held) 베팅** — 논스는 체인에 있는데 인덱서가 안 끝냄 | 자가 치유되지만 인덱서 장애 시 영구 |
| **449 · 448** | 그 보류들이 `deadline asc` / `submittedAt asc` **앞줄을 차지하는 굶주림** | 구조적 해소 미완 |

**넷의 공통 질문이 하나다** — *"이 서명이 체인에 닿았는가?"* 443 이 그 도구를 만들고 451 이 만료 판정에 넣었다. 이 티켓은 **같은 도구를 회수 판정에 넣는다.**

### 1-4. 448 이 만든 것 — 정확한 신호

448 이 성공 영수증에 `tx_batches.blockNumber` 를 기록하게 했다. 그래서 이제 **"이 배치의 tx 는 채굴됐다"** 를 DB 만 보고 알 수 있다.

배치가 채굴됐는데 그 안의 베팅이 아직 `QUEUED` 라면, **그 베팅의 운명은 체인에서 이미 결정됐고 인덱서가 그 로그를 못 붙였다는 뜻이다.** 448 이 이 티켓을 막고 있던 이유가 이것이다.

---

## 2. 현재 상태 — 어떤 모양으로 멈추는가

`QUEUED` + `batchId ≠ null` 로 남을 수 있는 배치 모양을 전수로 정리했다.

| # | 배치 모양 | 어떻게 생기는가 | 지금 |
|---|---|---|---|
| A | `SUBMITTED` · `blockNumber ≠ null` | 448 이 채굴 확인 → 인덱서가 로그를 못 붙임(`bet.ts` 의 `none`/`ambiguous`/불일치 `return`) | 영구 동결. 448 필터로 복구 스캔에서도 빠졌다 |
| B | `SUBMITTED` · `txHash = null` | **477 의 `holdBatch`** — 전송 결과를 모를 때 | 영구 후보(굶주림 원인) + 그 안의 베팅 영구 동결 |
| C | `SUBMITTED` · `txHash ≠ null` · `blockNumber = null` | 영수증 조회가 계속 실패 | 일시적. 체인이 돌아오면 448·복구가 처리 |
| D | `FAILED` | `failBatchAndRestoreBets` 가 같은 트랜잭션에서 `batchId` 를 풀어 준다 | **정상적으로는 안 남는다** (방어용) |
| E | `BUILDING` | 부팅 복구가 해체 | 부팅 때만. 러닝 중엔 `buildAndSubmitBatch` 가 즉시 넘긴다 |

**A·B 가 실제 표적이다.** C 는 기다리면 되고, D·E 는 기존 경로가 있다.

### 2-1. 판정 도구는 이미 있다

```ts
// 451 이 만료 판정에 넣은 것과 같은 호출
const reachedChain = await this.chain.isNonceUsed(
  this.marketAddress, bet.walletAddress, bet.nonce, 'pending',
);
```

컨트랙트의 `_tryUseNonce`(`sol:737`)가 `_checkBet` **보다 먼저** 돌아 **성사·거절 어느 쪽이든 논스가 소비된다.** 그래서 `true` = *"이 서명이 체인에 닿았다"* 로 읽을 수 있다.

### 2-2. `failReason` 으로 "사람을 부르는" 선례가 있다

`be/src/modules/point-transactions/charge-fail-reason.ts` 가 접두사 카탈로그와 *"누가 조치하는가"* 표를 갖고 있다.

| 원장 상태 | 접두사 | 조치 |
|---|---|---|
| `PAID` | `MINT_SEND_UNKNOWN:` · `MINT_UNCONFIRMED:` | 없다 (자동 재시도 중) |
| `PAID` | `MINT_DELAY_MANUAL_REVIEW:` · `RECONCILE_*` | **사람** |

> 🔴 *"Soft 를 회수하지 않는다. 지연은 실패의 증거가 아니다 … 상한의 역할은 노드를 무의미하게 두드리는 것을 멈추고 **사람을 부르는 것**이지 잔액 판단이 아니다."*

**이 티켓이 필요한 것과 정확히 같은 모양이다** — 자동으로 못 푸는 건을 스캔에서 빼고 사람에게 넘긴다. `holdBatch`(477)도 `SUBMITTED` 상태에 `failReason` 을 쓰고 있어 **같은 파일 안에 선례가 있다.**

---

## 3. 무엇을 할 것인가

### 3-1. 판정 규칙 — 단 하나다

```
후보: bets.status = QUEUED AND batchId IS NOT NULL AND 그 배치가 오래됨
  │
  └─ isNonceUsed(pending) ?
       ├─ false → **체인에 안 닿았다.** batchId 를 풀어 준다
       │           → 다음 틱의 만료(451·449) 또는 편성(planAndSubmit)이 알아서 처리
       │
       ├─ true  → **닿았다.** 결과는 체인에 있고 인덱서가 못 붙였다.
       │           예약을 절대 놓지 않는다. failReason 표식을 달아 스캔에서 빼고
       │           사람을 부른다
       │
       └─ 조회 실패 → 아무것도 하지 않는다. 다음 틱에 다시 본다
```

**`false` 일 때 만료까지 하지 않고 `batchId` 만 푸는 이유**: 만료는 이미 451·449 가 정확하게 한다(체인에 다시 묻고, 상한·정렬·가드까지 갖췄다). 여기서 다시 구현하면 판정 로직이 두 곳으로 갈라진다. **이 루틴은 "묶인 것을 대기열로 돌려놓는" 일만 한다.**

deadline 이 이미 지난 건이면 다음 틱의 만료가 즉시 거절 처리하고, 안 지났으면 편성이 다시 싣는다. **둘 다 옳은 결과다.**

### 3-2. `recoverStrandedBets` — 틱의 새 단계

`processBatches` 에 **5번으로** 넣는다 (기존 편성 앞).

```
1. expireStaleBets(now)              만료 (451·449)
2. closeExpiredEvents(now)
3. drainClosedEventsBatches(now)
4. recoverStaleSubmittedBatches(now) 배치 영수증 점검 (448)
5. recoverStrandedBets(now)          ⬅ 신규. 묶인 베팅 회수
6. planAndSubmitBatch(now)           편성
```

**4번 다음, 6번 앞이 맞는 자리다.** 4번이 배치를 종결시킨 직후를 보고, 풀어 준 건을 6번이 같은 틱에 다시 실을 수 있다.

> ⚠️ 1번(만료)보다 뒤에 둔다. 회수가 푼 건은 **다음 틱**의 만료가 본다. 같은 틱에 풀고 바로 만료시키면 *"방금 체인에 안 닿았음을 확인했는데 또 확인"* 이 되어 RPC 를 두 번 쓴다.

### 3-3. 후보 조회

```ts
const strandedThreshold = new Date(now.getTime() - STRANDED_AFTER_MS);

const stranded = await this.prisma.bet.findMany({
  where: {
    status: 'QUEUED',
    batchId: { not: null },
    // 방금 편성된 건은 건드리지 않는다. 인덱서에게 시간을 준다.
    batch: { submittedAt: { lte: strandedThreshold } },
    // 자동으로 못 푼다고 판정한 건은 다시 보지 않는다 (§3-5).
    failReason: null,
  },
  orderBy: { id: 'asc' },
  take: STRANDED_SCAN_LIMIT,
  select: {
    id: true, userId: true, amount: true, batchId: true,
    walletAddress: true, nonce: true,
  },
});
```

- **`take` 와 `orderBy` 를 처음부터 넣는다.** 449·448 에서 배운 것이다 — 건당 RPC 왕복이 들고 정렬 없는 `take` 는 뒤쪽을 굶긴다
- **`select` 로 `signature` 를 뺀다.** 449 와 같은 이유
- `batch: { submittedAt }` 관계 필터를 쓴다. `BUILDING` 배치는 `submittedAt` 이 `null` 이라 **자동으로 제외된다** — 부팅 복구의 영역이다

### 3-4. 상수 둘

```ts
/**
 * 편성된 채 멈춘 베팅을 회수 후보로 볼 때까지 기다리는 시간 (S15P21A503-450).
 *
 * 인덱서가 로그를 붙일 시간을 준다. 이보다 짧으면 **정상 처리 중인 건을 회수 후보로**
 * 잡아 RPC 를 낭비하고, 길면 그만큼 예약이 잠긴 채 남는다.
 *
 * `recoverStaleSubmittedBatches` 의 180초보다 길게 잡는다 — 그쪽이 먼저 배치를
 * 종결시킨 뒤 이쪽이 남은 베팅을 보는 순서여야 한다.
 */
const STRANDED_AFTER_MS = 600_000;   // 10분

/** 한 틱에 회수 판정할 최대 건수. 근거는 EXPIRE_SCAN_LIMIT 와 같다 (건당 RPC 왕복). */
const STRANDED_SCAN_LIMIT = 20;
```

**env 로 빼지 않는다** — 요청받지 않은 설정 옵션을 만들지 않는다(CLAUDE §2-2). `EXPIRE_SCAN_LIMIT`·`RECEIPT_SCAN_LIMIT` 과 같은 자리·같은 모양이다.

### 3-5. `true` 인 건에 표식을 단다 — 스캔을 유계로 만드는 부분

```ts
/**
 * 자동으로 풀 수 없어 사람을 불러야 하는 베팅 (S15P21A503-450).
 *
 * 논스는 체인에 소비됐는데 인덱서가 그 로그를 베팅 행에 붙이지 못한 상태다. 여기서
 * **예약을 놓으면 안 된다** — 그 트랜잭션이 수용됐다면 토큰은 이미 움직였고, 놓는 순간
 * `hardBalance` 와 체인이 어긋난다(불변식 I7, 감사 RLY-17).
 *
 * 그래서 상태는 `QUEUED` 그대로 두고 이 접두사만 붙인다. 하는 일은 둘이다 —
 * ① 회수 스캔에서 빼서 **뒤쪽 건이 굶지 않게** 한다 ② 운영이 찾을 수 있게 한다.
 *
 * 충전의 `MINT_DELAY_MANUAL_REVIEW:` 와 같은 관용구다
 * (`charge-fail-reason.ts` — *"자동 재시도를 멈추고 사람을 부르는 지점"*).
 */
const STRANDED_MANUAL_REVIEW = 'STRANDED_MANUAL_REVIEW:';
```

표식은 `${STRANDED_MANUAL_REVIEW}batch=${batchId}` 형태로 쓴다. 그 배치를 보면 원인을 좇을 수 있다.

> 🔴 **상태는 `QUEUED` 그대로다.** `REJECTED` 로 바꾸면 재활용(-315) 대상이 되어 같은 행이 새 베팅으로 되살아나고, 뒤늦게 도착한 인덱서 로그가 **엉뚱한 베팅을 확정**시킨다.

### 3-6. 477 의 보류 배치를 종결시킨다

배치 안의 **모든** `QUEUED` 베팅이 *"체인에 안 닿았다"* 로 판정되면, 그 배치의 tx 는 나간 적이 없다. **477 이 미룬 판단이 이제 가능하다.**

```ts
// 배치의 QUEUED 건이 전부 풀렸고 그 배치가 아직 SUBMITTED 면 종결시킨다.
// 477 이 "갔는지 판별하려면 논스를 물어야 하는데" 라며 미룬 자리다 — 이제 물었다.
```

이것이 **448 §6-1 의 굶주림을 실제로 없앤다** — 보류 배치가 `FAILED` 로 가면 448 의 복구 스캔 후보에서 사라진다.

**한 건이라도 `true` 면 종결시키지 않는다.** 그 배치의 tx 는 나갔다.

### 3-7. `ProcessBatchResult` 에 둘

```ts
/** 편성이 풀려 대기열로 돌아간 건수 (S15P21A503-450). */
strandedUnboundCount: number;
/** 논스가 체인에 있어 사람에게 넘긴 건수 (S15P21A503-450). */
strandedManualReviewCount: number;
```

451 의 `pendingOnChainCount` 와 같은 성격이다. 실사용은 함수 안의 요약 `logger.warn` 이고 필드는 스펙이 단정할 표면이다(423 규칙).

### 3-8. 파일 목록 및 커밋 계획

| 파일 | 구분 | 변경 내용 |
|---|---|---|
| `be/src/relayer/relayer.service.ts` | MODIFY | `STRANDED_AFTER_MS`, `STRANDED_SCAN_LIMIT`, `STRANDED_MANUAL_REVIEW` 모듈 상수 정의 · `recoverStrandedBets` 신규 구현 · `processBatches` 5번 단계 추가 · `ProcessBatchResult` 2필드 추가 · 477 주석 정정 |
| `be/src/relayer/relayer.service.spec.ts` | MODIFY | 기존 단위 테스트 `mockBetFindMany` 4회 호출 시프트 갱신(3건) · 신규 단위 테스트 추가 (논스 미소비 시 batchId 해제, 논스 소비 시 예약 유지 및 표식, 보류 배치 종결 등) |
| `be/test/relayer.integration-spec.ts` | MODIFY | 실 DB 통합 테스트 추가: 채굴 확인 배치 내 잔류 QUEUED 건의 batchId 해제 및 예약 유지 확인, 논스 소비 건의 failReason 표식 및 예약 유지 확인 |
| `docs/plan/backend/S15P21A503-450-stranded-bet-recovery.md` | NEW | 작업 계획서 (본 문서) |
| `docs/result/backend/S15P21A503-450-stranded-bet-recovery.md` | NEW | 작업 결과 문서 |

**DB 스키마 변경 없음. 마이그레이션 없음. API 계약 변경 없음.**

#### 커밋 계획 (Commit Plan)

- **`git add` 대상 파일 목록**:
  ```bash
  git add be/src/relayer/relayer.service.ts
  git add be/src/relayer/relayer.service.spec.ts
  git add be/test/relayer.integration-spec.ts
  git add docs/plan/backend/S15P21A503-450-stranded-bet-recovery.md
  git add docs/result/backend/S15P21A503-450-stranded-bet-recovery.md
  ```
- **커밋 메시지**:
  ```text
  fix: [S15P21A503-450] 편성된 채 멈춘 QUEUED 베팅 회수기 추가
  ```

---

## 4. 검증

| # | 단계 | 확인 방법 | 실행 명령어 / 기대 결과 |
|---|---|---|---|
| 1 | 🔴 체인에 안 닿은 건은 `batchId` 가 풀린다 | 단위: `isNonceUsed` false → `bet.updateMany` 가 `batchId: null` · 예약 미해제(`$executeRaw` 미호출) | `pnpm --filter be test -- src/relayer/relayer.service.spec.ts`<br>`batchId: null` 단정 PASS |
| 2 | 🔴 체인에 닿은 건은 **예약을 놓지 않는다** | 단위: true → `batchId` 유지 · `$executeRaw` 미호출 · `failReason` 표식만 | `failReason: expect.stringContaining('STRANDED_MANUAL_REVIEW:')` PASS |
| 3 | 표식이 붙은 건은 다시 조회되지 않는다 | 단위: 후보 조회 `where.failReason === null` | `findMany` 인자 검증 통과 |
| 4 | 조회 실패는 아무것도 바꾸지 않는다 | 단위: 던지면 두 카운터 0 · 쓰기 없음 · `logger.error` | 예외 격리 PASS |
| 5 | 건별 격리 | 단위: 2건 중 1건 실패 → 나머지 1건은 처리 | 잔여 건 정상 처리 PASS |
| 6 | 방금 편성된 건은 후보가 아니다 | 단위: `where.batch.submittedAt.lte` 가 `now − 10분` | 조건 검증 PASS |
| 7 | 상한·정렬·투영 | 단위: `take: 20` · `orderBy: { id: 'asc' }` · `select` 에 `signature` 없음 | `select` 투영 검증 PASS |
| 8 | 🔴 보류 배치가 종결된다 | 단위: 그 배치의 QUEUED 가 전부 풀리면 `txBatch.update` 가 `FAILED` | `txBatch.update({ where: { id }, data: { status: 'FAILED' } })` |
| 9 | 한 건이라도 닿았으면 배치를 종결시키지 않는다 | 단위: true 1건 섞으면 `txBatch.update` 미호출 | 배치 유지 PASS |
| 10 | 틱 순서 | 단위: `processBatches` 안에서 배치 복구(4) 뒤, 편성(6) 앞 | 순서 검증 PASS |
| 11 | 🔴 **실 DB 통합** (완료 기준) | 채굴 확인된 배치(`blockNumber` 있음)에 `QUEUED` 건을 심고 틱 1회 → `batchId` 가 풀리고 **예약은 유지**, 다음 틱 만료가 거절 처리 | `pnpm --filter be test:e2e -- test/relayer.integration-spec.ts`<br>`batchId` 해제 및 예약 유지 확인 |
| 12 | 🔴 **실 DB 통합** — 닿은 건 | 논스를 심어 두고 틱 1회 → `batchId` 유지 · `hardReserved` 유지 · `failReason` 표식 | 실 DB 표식 갱신 확인 |
| 13 | **변이 1** | `isNonceUsed` 결과 분기를 뒤집기 → 1·2가 깨지는가 | 변이 확인 |
| 14 | **변이 2** | `failReason: null` 필터 제거 → 3번만 | 변이 확인 |
| 15 | **변이 3** | 배치 종결 조건을 "하나라도 풀렸으면" 으로 → 9번만 | 변이 확인 |
| 16 | 회귀 | 단위 + e2e 전체 회귀 확인 | `pnpm test` (또는 `pnpm --filter be test` + `pnpm --filter be test:e2e`) |
| 17 | 정적 | 린트 · 타입체크 · 의존성 경계 검사 각 1회 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` PASS |

### 역방향 잠금 (3건 — `mockBetFindMany` 4회 호출 시프트)

`processBatches` 에 `recoverStrandedBets` 가 추가되면, 1회 틱 안에서 `mockBetFindMany` 호출이 기존 3회(`expireStaleBets` → `drainClosedEventsBatches` → `planAndSubmitBatch`)에서 **4회**(중간에 `recoverStrandedBets` 삽입)로 늘어난다.

이로 인해 기존 단위 테스트 3건의 mock 체이닝이 밀려 깨지므로 갱신이 필요하다:
1. **`whereOf(2)` 인덱스 시프트** (`relayer.service.spec.ts:715`):
   - `보류된 건이 다시 편성되지 않도록 두 편성 조회가 만료 임박 건을 제외한다` 에서 1번(드레인)과 2번(편성)을 단정하고 있음.
   - `recoverStrandedBets` 가 2번을 차지하므로, 편성은 `whereOf(3)` 으로 변경하고 `mockBetFindMany` 체이닝에 mock 1회를 추가한다.
2. **편성 대기 단정 목 가로채기** (`relayer.service.spec.ts:1006`):
   - `OPEN 이벤트의 대기 건수가 1건이고 2초만 경과한 경우 배치가 편성되지 않고 대기한다` 에서 3번째 mock(`[singleBet]`)을 `recoverStrandedBets` 가 가로채 편성 단계가 빈 배열을 받음.
   - `mockBetFindMany` 체이닝 3번째 자리에 `.mockResolvedValueOnce([]) // for recoverStrandedBets` 를 삽입한다.
3. **편성 즉시 전송 단정 목 가로채기** (`relayer.service.spec.ts:1048`):
   - `OPEN 이벤트의 대기 건수가 batchSize(2건)에 도달하면 즉시 배치를 생성하여 전송한다` 에서 3번째 mock(`bets`)을 `recoverStrandedBets` 가 가로채 배치가 생성되지 않음(`submittedBatchId` 가 null 로 실패).
   - `mockBetFindMany` 체이닝 3번째 자리에 `.mockResolvedValueOnce([]) // for recoverStrandedBets` 를 삽입한다.

**실행하지 못할 검증**: 실체인. 443·451·448 과 같은 이유(로컬 체인에 컨트랙트 없음, `CHAIN_E2E` 스킵). 목 어댑터로 대신한다.

---

## 5. 하지 않을 것

- ❌ **회수 시 만료까지 처리** — 만료는 451·449 가 정확하게 한다. 판정을 두 곳으로 갈라놓지 않는다(§3-1)
- ❌ **시간이 오래 지났다는 이유만으로 예약 해제** — **451 이 닫은 창을 다시 여는 일이다.** 지연은 실패의 증거가 아니다
- ❌ **`STRANDED_MANUAL_REVIEW` 건의 자동 해소** — 인덱서가 로그를 못 붙인 것이 원인이고, 그건 **[476]**(replay 잔액 재구축)·**[460]**(인덱서 대사 경고)의 영역이다
- ❌ **베팅 `failReason` 접두사 카탈로그 파일 신설** — 충전에는 `charge-fail-reason.ts` 가 있지만 베팅 쪽은 **[458]** `SOFT_CLAWBACK 을 공용 거절 사유 카탈로그에 추가` 가 그 자리다. 여기서 만들면 458 과 충돌한다. **상수 하나만 두고 458 이 합치도록 결과 문서에 적는다**
- ❌ **경보·메트릭** — **[457]**(health 노출)·**[460]**
- ❌ **인덱서가 로그를 못 붙이는 원인 수정**(`bet.ts` 의 `none`/`ambiguous`) — 별개 결함
- ❌ **`bets.batchId` 인덱스** — **[468]**

---

## 6. 함정과 대응

### 함정 1 — 🔴 `true` 를 만나면 **아무것도 되돌리지 않는다**

이 티켓에서 틀리면 가장 크게 다치는 지점이다.

논스가 소비됐다는 것은 *"성사됐다"* 가 아니라 *"닿았다"* 다. 성사(`BetPlaced`)면 토큰이 움직였고, 거절(`BetRejected`)이면 안 움직였다. **어느 쪽인지 여기서는 알 수 없다.**

| 오판 | 결과 |
|---|---|
| 안 닿은 걸 "닿았다" 로 | 그 건이 표식과 함께 남는다. **사람이 본다.** 되돌릴 수 있다 |
| 닿은 걸 "안 닿았다" 로 → `batchId` 풀기 | 같은 서명이 재편성돼 **다시 나간다.** 첫 tx 가 성사됐으면 인덱서가 같은 논스에 `BetPlaced` 와 `BetRejected` 를 둘 다 받는다 — 477 이 막은 그 사고다 |

**비대칭이 명확하다.** `true` 쪽으로 기운다 — 451·477·442 와 같은 방향이다.

### 함정 2 — 🔴 `REJECTED` 로 바꾸면 재활용이 그 행을 되살린다

표식만 붙이고 `status` 는 `QUEUED` 로 둔다. `REJECTED` 로 바꾸면 재활용(-315)이 **같은 행 id 를** 새 베팅으로 되살리고(`deadline` 도 새 값으로 덮는다), 뒤늦게 도착한 인덱서 로그가 `findBet(bettor, nonce)` 로 그 행을 찾아 **엉뚱한 베팅을 확정**시킨다.

### 함정 3 — 🟠 `failReason: null` 필터가 **정상 거절 사유와 겹치지 않는가**

`bets.failReason` 은 원래 **거절 사유**를 담는다(`REJECT_REASONS` 코드 · `DEADLINE_EXPIRED` · `SOFT_CLAWBACK`). 그런데 그것들은 전부 `status = REJECTED` 일 때 쓰인다.

**전수 확인했다 — `QUEUED` 행의 `failReason` 은 항상 `null` 이다.**

| 쓰는 곳 | 그때의 `status` |
|---|---|
| `ledger.ts:305` `clawbackSoft` — `'SOFT_CLAWBACK'` | `REJECTED` |
| `indexer/handlers/bet.ts:235` `handleBetRejected` — 온체인 사유 코드 | `REJECTED` |
| `relayer.service.ts` 만료 — `'DEADLINE_EXPIRED'` | `REJECTED` |
| `bets.service.ts:573` 재활용 — **`failReason: null` 로 덮는다** | `QUEUED` |

마지막 줄이 결정적이다 — 재활용이 행을 `QUEUED` 로 되살릴 때 `failReason` 을 **명시적으로 비운다.** 그래서 `failReason: null` 이 곧 *"아직 아무 판정도 안 받은 대기 건"* 이다.

`holdBatch`(477)가 `failReason` 을 쓰는 것은 `tx_batches` 쪽이라 무관하다.

> **그래서 필터를 `failReason: null` 로 쓴다** (§7-Q2 결론). `startsWith` 판정은 필요 없다.

### 함정 4 — `batch: { submittedAt: { lte } }` 관계 필터의 부작용

- `BUILDING` 배치는 `submittedAt` 이 `null` → **자동 제외**. 부팅 복구의 영역이라 옳다
- `FAILED` 배치는 정상적으로는 `batchId` 가 이미 풀려 있어 후보에 안 온다. 와도 `isNonceUsed` 판정을 거치므로 안전하다
- 관계 필터는 JOIN 이다. `bets.batchId` 에 인덱스가 있어(`@@index([batchId])`) 큰 문제는 아니지만 `tx_batches.submittedAt` 은 인덱스 밖이다 → **[468]**

### 함정 5 — 회수와 만료가 같은 건을 두 번 보게 되는가

회수가 `batchId` 를 풀면 그 건은 **다음 틱**의 만료 후보가 된다(만료는 틱 1번, 회수는 5번). 만료가 다시 `isNonceUsed` 를 묻는다 — **RPC 가 한 번 더 든다.**

**그대로 둔다.** 두 판정 사이에 시간이 흘렀으므로 다시 묻는 것이 오히려 정확하고, 판정 결과를 들고 다니려면 상태를 어딘가 저장해야 한다(451 계획서 Q1 과 같은 판단). 회수가 실제로 도는 것은 예외 상황이라 비용도 작다.

### 함정 6 — 트랜잭션 경계

`batchId` 를 푸는 것은 **잔액을 건드리지 않는다.** 예약은 그대로 유지된다(477 이 확인한 것). 그래서 `releaseReservation` 을 부르지 않고, 트랜잭션도 필요 없다 — `updateMany` 하나다.

**조건부 갱신 가드를 넣는다** — `where: { id, status: 'QUEUED', batchId: <그 배치> }`. 449 에서 배운 것이다. 조회와 갱신 사이에 인덱서가 그 건을 확정했으면 `count: 0` 이 되고 아무 일도 안 일어난다.

> 🔴 **`batchId` 를 조건에 넣는 것이 중요하다.** 그 사이 다른 배치에 실렸으면 풀어 주면 안 된다.

### 함정 7 — 배치 종결 판단을 어디서 하는가

*"이 배치의 QUEUED 건이 전부 풀렸는가"* 를 알려면 그 배치의 남은 `QUEUED` 건수를 세야 한다. 후보 조회가 `take: 20` 이므로 **한 배치의 건이 두 틱에 걸쳐 나뉠 수 있다** — 그러면 첫 틱에 "전부 풀렸다" 고 오판할 수 있다.

**대응**: 배치 종결은 **DB 에 다시 물어서** 판단한다(`bet.count({ where: { batchId, status: 'QUEUED' } })`). 메모리의 후보 목록으로 세지 않는다. 0 이면 종결, 아니면 다음 틱.

### 함정 8 — `RELAYER_BATCH_SIZE=20` 인 스펙에서 상한이 겹친다

단위 스펙은 `RELAYER_BATCH_SIZE: 2`, 상수는 20 이다. 겹치지 않는다. 통합 스펙도 `RELAYER_BATCH_SIZE: '2'` 다.

---

## 7. 설계 결정 사항

### D1. 회수 조건은 "배치 10분 경과 + 온체인 논스 판정"으로 확정

- **결정**: 배치가 제출된 지 10분 경과(`STRANDED_AFTER_MS = 600_000`)한 잔류 `QUEUED` 건을 대상으로 체인 논스 사용 여부(`isNonceUsed(..., 'pending')`)를 확인한다.
  - `false` (체인 미도달): `batchId: null` 로 대기열에 안전 복구.
  - `true` (체인 도달): 절대 예약을 풀지 않고(자금 누수 방지), `STRANDED_MANUAL_REVIEW:` 표식을 달아 회수 스캔에서 제외 후 수동 검토로 인계.
- **근거**: 배치 상태 열거 방식(B안)은 상태 추가 시 누락 위험이 있고, 시간만으로 무조건 푸는 방식(C안)은 451이 닫은 자금 누수 창(불변식 I7 위반)을 다시 열게 되므로, 유일한 진실 공급원인 온체인 논스 판정(A안)으로 통일한다.

### D2. `failReason: null` 단순 조건 채택 확정

- **결정**: 후보 조회 조건으로 `failReason: null` 을 그대로 사용한다.
- **근거**: 코드베이스 전수 조사 결과 `QUEUED` 상태인 행의 `failReason` 은 항상 `null` 이다(재활용 시에도 `failReason: null` 로 명시적 초기화됨을 확인, §6-함정3). 따라서 복잡한 `startsWith` 검사 없이 단순 `null` 비교로 충분하다.

### D3. `STRANDED_AFTER_MS = 600_000` (10분) 확정

- **결정**: 지연 임계치는 10분(600,000ms)으로 고정한다.
- **근거**: 장기 미채굴 배치 복구(`recoverStaleSubmittedBatches`)의 180초(3분)보다 넉넉하게 길어, 배치가 먼저 온체인 영수증 확인(448) 또는 멤풀 유실 처리된 이후에 잔여 베팅을 회수하는 파이프라인 처리 순서가 자연스럽게 보장된다.

### D4. 표식 `STRANDED_MANUAL_REVIEW:` 모듈 상수 정의 확정

- **결정**: `STRANDED_MANUAL_REVIEW = 'STRANDED_MANUAL_REVIEW:'` 상수를 `relayer.service.ts` 모듈 상수로 정의한다.
- **근거**: 공용 거절 사유 카탈로그 정리는 후속 티켓인 **[S15P21A503-458]** 의 책임이므로 본 티켓에서 공용 카탈로그 파일을 임의로 신설하지 않는다. 결과 문서에 명시하여 458이 카탈로그로 흡수하도록 인계한다.

### D5. `ProcessBatchResult` 통계 필드 2개 추가 확정

- **결정**: `ProcessBatchResult` 인터페이스에 `strandedUnboundCount: number` 와 `strandedManualReviewCount: number` 를 추가한다.
- **근거**: 대기열로 풀려난 정상 건수와 자금 보호를 위해 보류·사람에게 인계한 건수를 분리 관측하기 위함이며, 단위/통합 테스트에서 회수기 거동을 결정론적으로 검증할 표면을 제공한다 (423 규칙 준수).

---

## 8. 이 티켓이 남기는 것

```
423 ✅  SUBMITTED 를 종착으로 확정
477 ✅  결과 모르는 배치를 되돌리지 않게 했다        → 보류 배치를 이 티켓이 종결시킨다
443 ✅  멤풀을 볼 수 있게 만들었다                   → 이 티켓이 세 번째 소비자다
451 ✅  만료 전에 체인에 묻는다                      → 보류 베팅을 이 티켓이 걷는다
449 ✅  만료 조회에 상한·정렬·투영
448 ✅  성공 배치를 복구 후보에서 제외 (blockNumber) → 이 티켓의 판정 근거
450 ⬅   묶인 베팅을 걷고, 못 걷는 건은 사람에게 넘긴다
─────────────────────────────────────────────────────
460     인덱서가 로그를 못 붙인 사실을 경보로
462     I7 대사
476     replay 의 잔액 재구축 — STRANDED_MANUAL_REVIEW 건의 근본 해소
458     베팅 failReason 카탈로그 — 이 티켓의 표식을 합친다
468     bets.batchId · tx_batches.submittedAt 인덱스
```

450 이 끝나면 **`RLY-16`·`RLY-01`·`RLY-17` 이 함께 닫힌다.** 남는 것은 *"인덱서가 멈추면 사람이 봐야 하는 줄이 쌓인다"* 이고, 그것은 **자금 손실이 아니라 운영 부담**이다 — 그리고 이제 **찾을 수 있다.**
