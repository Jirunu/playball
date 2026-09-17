# S15P21A503-468 · 릴레이어·복구·응모 조회에 인덱스 추가

| | |
|---|---|
| **티켓** | [S15P21A503-468](https://ssafy.atlassian.net/browse/S15P21A503-468) |
| **제목** | [BE] 릴레이어·복구·응모 조회에 인덱스 추가 |
| **브랜치** | `feature/S15P21A503-468-query-indexes` (base `develop` = `de1accd`) |
| **담당** | 이예준 · SP 3 · Low · 레이블 `BE` |
| **상위 에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| **완료 기준** | 세 조회에 대응하는 인덱스 마이그레이션이 적용된다. 감사는 정적 대조였으므로 **`EXPLAIN ANALYZE` 로 플래너가 실제로 인덱스를 타는지 확인**하고 결과를 문서에 남긴다 |
| **출처** | 감사 DB-02 · DB-06 · DB-10 (`docs/result/backend/raw/DB-prisma-data-layer.md`) |

---

## 1. 왜 이 작업이 필요한가

문제의 조회들은 **사용자 요청이 아니라 스케줄러**가 돌린다. 릴레이어·복구 루틴은 폴링이라
**아무도 안 쓰는 새벽에도 같은 빈도로** 돈다. 지금은 데이터가 적어 드러나지 않지만,
대상 테이블 둘(`point_transactions` · `raffle_entries`)은 **줄어들지 않는 설계**다.

- `point_transactions` 는 원장이라 append-only 다
- `raffle_entries` 는 *"같은 이벤트 복수 투입 허용"*(`schema.prisma:579`)이라 표 중 가장 빨리 큰다

**후보 행은 전체의 극소수**다 — 인덱스 효율이 가장 좋은 형태인데 하나도 없다.

---

## 2. 현재 상태 — 🔴 감사 처방이 세 군데 낡았다

감사(`DB-prisma-data-layer.md`)는 **정적 대조**였고, 그 뒤 449·451·453·469 가 같은 질의들을
고쳤다. **처방을 그대로 옮기면 틀린 인덱스를 만든다.** 코드를 다시 읽고 표를 새로 만들었다.

### 2-1. DB-06 이 말한 *"스캔 3종"* 은 실제로 **5종**이고, 그중 하나는 사라졌다

| 감사가 적은 것 | 실제 |
|---|---|
| `point-transactions.service.ts:513` (CHARGE/PAID/txHash NULL → `updatedAt asc`) | **그 자리에 없다.** 충전 경로가 `charge-mint.worker.ts` 와 `charge-recovery.service.ts` 로 갈라졌다 |
| `mint-finality.service.ts:85` → **`createdAt asc`** | 🔴 **`updatedAt asc` 다** — S15P21A503-453 이 *"고정 FIFO 가 아니라 백오프 순서"* 로 바꿨다 |

`point_transactions` 를 훑는 폴링 스캔의 **현재 전수**는 이렇다.

| # | 위치 | where (앞자리 동등 조건) | orderBy |
|---|---|---|---|
| 1 | `charge-mint.worker.ts:199` | `direction=CHARGE, status=PAID`, mintRawTx NOT NULL, updatedAt≤t, mintAttempts<n | **`mintNonce asc`** |
| 2 | `charge-mint.worker.ts:265` | `direction=CHARGE, status=PAID`, mintRawTx NULL, txHash NULL | `createdAt asc` |
| 3 | `charge-recovery.service.ts:167` | `direction=CHARGE, status=PAID`, chainId, txHash NOT NULL, logIndex NULL, updatedAt≤t | `createdAt asc` |
| 4 | `withdrawals.service.ts:407` | `direction=WITHDRAW, status=REQUESTED`, txHash NULL, updatedAt≤t | `updatedAt asc` |
| 5 | `mint-finality.service.ts:97` | `direction=CHARGE, status=PAID`, chainId, txHash NOT NULL, logIndex NOT NULL | `updatedAt asc` |

**다섯 전부 `(direction, status)` 동등 조건으로 시작한다.** 정렬만 셋으로 갈린다.

결과적으로 **감사가 제안한 인덱스 둘은 모양이 맞다** — 다만 근거가 달라졌다. `createdAt`
인덱스는 감사가 말한 *"최종 확정 스캔"* 이 아니라 **#2·#3** 을 받치고, `updatedAt` 인덱스가
**#4·#5** 를 받친다. #1 의 `mintNonce` 정렬은 어느 쪽도 못 받치지만, `(direction, status)`
접두사만으로도 훑는 범위가 극소수로 줄어 이득의 대부분을 가져간다.

### 2-2. DB-02 의 대기열 질의에 조건이 하나 늘었다

감사가 인용한 형태는 이랬다.

```ts
where: { status: 'QUEUED', batchId: null, reservedSoft: 0, event: { status: 'OPEN' } },
orderBy: { createdAt: 'asc' }, take: this.batchSize,
```

지금은 `deadline: { gt: expiryThreshold }` 가 더 있다(S15P21A503-451). 같은 모양의 질의가
**둘**이다 — `relayer.service.ts:1003`(OPEN)과 `:931`(CLOSED, `drainClosedEventsBatches`).

`bets` 의 인덱스는 여전히 셋이고 **선두 컬럼이 `eventId` 라 이 질의가 쓸 수 없다.**

```prisma
@@index([eventId, status, batchId])   // :489
@@index([userId, createdAt])          // :490
@@index([batchId])                    // :491
```

### 2-3. 스키마 주석이 코드보다 낡았다 (감사 DB-02 가 지적)

```prisma
// 대기열 조회: eventId + status=QUEUED + batchId IS NULL
@@index([eventId, status, batchId])
```

**실제 대기열 조회는 `eventId` 로 좁히지 않는다.** 이 주석 때문에 *"대기열용 인덱스가 이미
있다"* 고 읽힌다 — 인덱스가 없는 것보다 **있다고 착각하는 쪽이 더 오래 안 고쳐진다.**

### 2-4. DB-10 은 그대로다

`raffle-entries.service.ts:86` 의 *"내 응모 내역"* 은 `where: { userId }` 로만 조회하고
`findMany` + `count` 를 함께 돈다. `RaffleEntry` 인덱스는 `@@index([raffleEventId, userId])`
뿐이라 **선두 컬럼이 안 맞아 둘 다 전체 스캔**이다.

---

## 3. 무엇을 할 것인가

### 3-1. 인덱스 넷

```prisma
// Bet (schema.prisma:489 근처)
@@index([status, batchId, createdAt])      // 대기열 편성 2종 (:1003 · :931)

// PointTransaction (:622 근처)
@@index([direction, status, updatedAt])    // 스캔 #4 · #5
@@index([direction, status, createdAt])    // 스캔 #2 · #3

// RaffleEntry (:766 근처)
@@index([userId, createdAt])               // 내 응모 내역 (findMany + count)
```

`@@index([userId, createdAt])` 는 **다른 "내 …" 목록들과 같은 모양**이다
(`bets:490` · `point_transactions:622` · `mileage_grants`). 일관성이 곧 다음 사람의 예측
가능성이다.

### 3-2. 낡은 주석 한 줄 정정

`schema.prisma:488` 의 *"대기열 조회: …"* 를 실제 용도(**이벤트별 베팅 조회**)로 고치고,
새 인덱스 쪽에 대기열 용도를 적는다.

### 3-3. 마이그레이션

`pnpm migrate` 로 생성한다. 이름은 `add_query_indexes` 계열.

---

## 4. 검증

### 🔴 4-1. 선행 조건 — Docker 가 떠 있어야 한다

```
$ docker ps
failed to connect to the docker API … the daemon is running?
```

**지금 Docker 데몬이 내려가 있다.** `EXPLAIN ANALYZE` 는 완료 기준이므로 우회할 수
없다 — **Docker Desktop 을 켜 주셔야 합니다.** 그 뒤는 제가 `pnpm infra:up` 부터 합니다.

### 🔴 4-2. 방법 — "쓸 수 있다" 와 "쓴다" 를 혼동하지 않는다

이 검증에는 함정이 있다. **행이 적으면 PostgreSQL 이 인덱스를 무시하는 것이 정상이다.**
수백 행짜리 표는 순차 스캔이 실제로 더 싸다. 시드 상태에서 `EXPLAIN` 을 찍고 `Seq Scan`
이 나오는 것을 보고 *"인덱스가 안 먹는다"* 고 판단하면 틀리고, 반대로 `enable_seqscan=off`
로 강제해 `Index Scan` 이 나온 것을 보고 *"인덱스를 탄다"* 고 적으면 **아무것도 증명하지
못한 채 초록불**이다. 그건 594·465 에서 피한 것과 같은 종류의 헛된 통과다.

그래서 **셋 다 기록한다.**

| 단계 | 하는 일 | 무엇을 말해 주나 |
|---|---|---|
| ① 시드 상태 그대로 | 6개 질의에 `EXPLAIN ANALYZE` | 지금 규모에서는 `Seq Scan` 이 정상 — **그 사실 자체를 기록**한다 |
| ② `SET enable_seqscan = off` | 같은 질의 | **인덱스가 이 질의에 쓰일 수 있는 모양인가.** 여기서도 안 쓰이면 인덱스 설계가 틀린 것이다 |
| ③ 대량 주입 후 원복 | 각 표에 수만 행을 넣고 `ANALYZE` → 다시 `EXPLAIN ANALYZE` | **플래너가 스스로 인덱스를 고르는가.** 이것이 진짜 답이다 |

③ 의 주입 데이터는 **측정 뒤 지운다.** 로컬 DB 이고 임시 데이터를 남기지 않는다.

### 4-3. 측정 대상 6개 질의

`relayer.service.ts:1003` · `:931` · `charge-mint.worker.ts:265` ·
`charge-recovery.service.ts:167` · `withdrawals.service.ts:407` ·
`mint-finality.service.ts:97` · `raffle-entries.service.ts:86`
(Prisma 가 만든 SQL 을 그대로 쓰지 않고 **같은 조건의 SQL 을 손으로 써서** 잰다 —
Prisma 의 relation 조건은 서브쿼리로 풀리므로 그 모양까지 포함해 적는다.)

### 4-4. 나머지

| 단계 | 확인 방법 |
|---|---|
| 마이그레이션 정합 | `pnpm migrate` 후 `prisma migrate diff --exit-code` 가 깨끗 |
| 회귀 | `pnpm --filter be test` — 인덱스 추가는 동작을 안 바꾸므로 **건수가 그대로여야 한다** |
| e2e | `pnpm --filter be test:e2e` — DB 가 뜬 김에 돌린다. 인덱스가 UNIQUE 가 아니므로 깨질 이유가 없지만, 마이그레이션을 건드렸으니 확인한다 |
| 린트·타입체크·경계 | MR 직전 1회 + `depcruise` |

---

## 5. 하지 않을 것

- **DB-03 · DB-11 등 다른 감사 항목** — 코드 변경이고 각자 티켓이 있다
- **`point_transactions` 의 `mintNonce` 정렬용 인덱스** — 스캔 #1 하나만 쓰고, `(direction,
  status)` 접두사로 이미 범위가 극소수로 줄어든다. 표를 무겁게 할 값이 아니다
- **`bets` 의 `deadline` 정렬용 인덱스** — §6 ① 에서 따로 묻는다
- **인덱스 이름 직접 지정** — Prisma 기본 명명(`bets_status_batchId_createdAt_idx`)을 쓴다.
  이름을 손으로 붙이면 `migrate diff` 가 스키마와 DB 를 대조할 때 어긋날 여지가 생긴다

---

## 6. 열린 질문

### ① `expireStaleBets`(`relayer.service.ts:745`)용 인덱스를 따로 둘까

그 질의는 `status=QUEUED, batchId IS NULL, deadline ≤ t` 를 `deadline asc` 로 정렬한다.
제안한 `[status, batchId, createdAt]` 은 **앞 두 칸은 받치지만 정렬은 못 받친다.**

| | 별도 인덱스를 둔다 | 두지 않는다 (권고) |
|---|---|---|
| 얻는 것 | `deadline` 정렬까지 인덱스가 받친다 | — |
| 잃는 것 | `bets` 에 인덱스 4개 — **접수·확정마다 쓰기 증폭** | 작은 집합을 메모리 정렬 |

**권고: 두지 않는다.** `(status, batchId)` 접두사가 이미 *"대기 중이고 편성 안 된 베팅"*
이라는 **극소수 집합**으로 좁히고, `expireStaleBets` 가 정렬할 대상이 바로 그 집합이다.
수십~수백 행 정렬은 무시할 비용이다. `bets` 는 이 저장소에서 가장 자주 쓰이는 표라
인덱스 하나의 쓰기 비용이 가장 비싸다.

다만 ③ 의 대량 측정에서 이 질의가 눈에 띄게 느리면 **그때 판단을 뒤집고 결과 문서에
근거를 적겠다.** 지금 정하는 것은 기본값이다.

### ② 측정을 어디까지 문서에 넣을까

`EXPLAIN ANALYZE` 원문은 질의당 10~20줄이고 6~7개면 100줄을 넘는다.

**권고: 결과 문서 본문에는 요약표(질의 · 전 · 후 · 플래너 선택)를 넣고, 원문은 접은 절에
전부 붙인다.** 요약만 남기면 *"정말 쟀나"* 를 검증할 수 없고, 원문만 붙이면 아무도 안 읽는다.

---

## 7. 이 작업의 한계 — 미리 적어 둔다

**로컬 PostgreSQL 에서 잰 플래너 선택이 운영에서 같으리라는 보장은 없다.** 통계·설정·버전이
다르면 달라진다. 여기서 증명할 수 있는 것은 *"인덱스가 이 질의에 쓰일 수 있는 모양이고,
행이 충분할 때 이 환경의 플래너는 그것을 고른다"* 까지다. 결과 문서에 그 한계를 적는다.
