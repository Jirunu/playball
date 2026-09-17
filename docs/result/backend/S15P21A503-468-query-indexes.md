# S15P21A503-468 결과 · 릴레이어·복구·응모 조회에 인덱스 추가

| | |
|---|---|
| **티켓** | [S15P21A503-468](https://ssafy.atlassian.net/browse/S15P21A503-468) |
| **브랜치** | `feature/S15P21A503-468-query-indexes` (base `develop` = `de1accd`) |
| **계획서** | [`docs/plan/backend/S15P21A503-468-query-indexes.md`](../../plan/backend/S15P21A503-468-query-indexes.md) |
| **한 줄 결과** | 인덱스 4개를 넣고 20만 행에서 실측했다. **셋은 9~204배 빨라졌고**, 넷째는 **감사가 지목한 질의가 아니라 다른 질의에서** 값을 했다 — 감사 DB-02 의 진단이 틀렸다 |

---

## §0 개념 정리

**인덱스는 "있으면 빨라지는 것" 이 아니다.** PostgreSQL 의 플래너가 통계를 보고 *쓸지 말지*
고른다. 그래서 이 문서에는 세 가지가 따로 적혀 있다.

| 말 | 뜻 |
|---|---|
| **인덱스가 있다** | 스키마에 선언돼 있다. 그것만으로는 아무것도 증명하지 않는다 |
| **플래너가 고른다** | `EXPLAIN` 의 계획에 그 인덱스 이름이 나온다 |
| **빨라진다** | `Execution Time` 이 줄어든다. **위 둘이 참인데 이것이 거짓일 수 있다** |

이 티켓의 완료 기준이 *"`EXPLAIN ANALYZE` 로 플래너가 실제로 인덱스를 타는지 확인"* 인 이유가
이것이다. 감사는 파일만 읽은 **정적 대조**였다.

---

## §1 구조 — 무엇이 어디에 생겼는가

```
be/prisma/
├── schema.prisma                                  인덱스 4개 선언 + 주석 3블록
└── migrations/20260915084053_add_query_indexes/
    └── migration.sql                              CREATE INDEX ×4
```

```sql
CREATE INDEX "bets_status_batchId_createdAt_idx"                  ON "bets"("status","batchId","createdAt");
CREATE INDEX "point_transactions_direction_status_updatedAt_idx"  ON "point_transactions"("direction","status","updatedAt");
CREATE INDEX "point_transactions_direction_status_createdAt_idx"  ON "point_transactions"("direction","status","createdAt");
CREATE INDEX "raffle_entries_userId_createdAt_idx"                ON "raffle_entries"("userId","createdAt");
```

**코드는 한 줄도 바꾸지 않았다.** 질의는 그대로이고 플래너가 쓸 수 있는 길만 늘렸다.

---

## §2 감사 처방이 낡아 있던 세 군데

감사(`docs/result/backend/raw/DB-prisma-data-layer.md`)는 정적 대조였고, 그 뒤 449·451·453·469
가 같은 질의들을 고쳤다.

### 2-1. DB-06 의 *"스캔 3종"* 은 실제로 5종이고, 하나는 사라졌다

| 감사가 적은 것 | 실제 |
|---|---|
| `point-transactions.service.ts:513` | **그 자리에 없다.** 충전 경로가 `charge-mint.worker.ts` 와 `charge-recovery.service.ts` 로 갈라졌다 |
| `mint-finality.service.ts` 는 `createdAt asc` | 🔴 **`updatedAt asc` 다** — S15P21A503-453 이 *"고정 FIFO 가 아니라 백오프 순서"* 로 바꿨다 |

`point_transactions` 폴링 스캔의 현재 전수는 다섯이고, **전부 `(direction, status)` 동등
조건으로 시작한다.** 정렬만 셋으로 갈린다.

| # | 위치 | orderBy | 덮는 인덱스 |
|---|---|---|---|
| 1 | `charge-mint.worker.ts:199` | `mintNonce asc` | 접두사만 |
| 2 | `charge-mint.worker.ts:265` | `createdAt asc` | `…_createdAt_idx` |
| 3 | `charge-recovery.service.ts:167` | `createdAt asc` | `…_createdAt_idx` |
| 4 | `withdrawals.service.ts:407` | `updatedAt asc` | `…_updatedAt_idx` |
| 5 | `mint-finality.service.ts:97` | `updatedAt asc` | `…_updatedAt_idx` |

결과적으로 **감사가 제안한 인덱스 둘은 모양이 맞았다.** 다만 근거가 달라졌다 — `createdAt`
인덱스가 받치는 것은 감사가 말한 *"최종 확정 스캔"* 이 아니라 #2·#3 이다.

### 2-2. 🔴 DB-02 의 진단이 틀렸다 — `bets` 순차 스캔은 일어나지 않는다

감사의 결론은 이랬다.

> 선두 컬럼이 `eventId` 인데 질의는 `eventId` 를 주지 않는다. … **결과는 `bets` 순차 스캔 +
> 정렬이고, 이것이 릴레이어 틱마다 돈다.**

**실측에서 순차 스캔은 한 번도 나오지 않았다.** 편성 질의의 `event: { status }` 조건을
플래너가 **이벤트를 먼저 훑고 그 `id` 로 기존 인덱스를 타는 중첩 루프**로 푼다.

```
->  Seq Scan on betting_events e            (rows=6)
->  Bitmap Index Scan on "bets_eventId_status_batchId_idx"
      Index Cond: (("eventId" = e.id) AND (status = 'QUEUED') AND ("batchId" IS NULL))
```

즉 **`eventId` 를 질의가 주지 않아도 조인이 공급한다.** 감사가 놓친 것이 이 한 수다.

### 2-3. 그래서 스키마 주석도 틀리지 않았다

감사는 `schema.prisma` 의 주석까지 결함으로 잡았다.

> 스키마 주석(`:392`)은 *"대기열 조회: eventId + status=QUEUED + batchId IS NULL"* 이라
> 적었지만 **실제 대기열 조회는 `eventId` 로 좁히지 않는다.** 주석이 코드보다 낡았다.

**실측 `Index Cond` 가 그 주석 그대로다.** 계획서에서는 이 주석을 고칠 예정이었는데,
측정 결과 **고칠 것이 아니라 근거를 붙여 지킬 것**이었다. 원문을 되살리고 그 아래에
실측 사실을 적었다.

---

## §3 실측 — 20만 행에서

### 3-1. 방법: 세 단계로 나눈 이유

계획서 §4-2 에 적은 대로 함정이 있다. **행이 적으면 플래너가 인덱스를 무시하는 것이
정상**이고, `enable_seqscan=off` 로 강제해 얻은 `Index Scan` 은 *"쓸 수 있다"* 만 증명한다.
그래서 **규모를 만들어 플래너가 스스로 고르는지**를 봤다.

| 표 | 주입 | 후보 행 비율 |
|---|---|---|
| `bets` | 200,000 (이벤트 200개에 분산) | `QUEUED`+미편성 2,000 (1%) |
| `point_transactions` | 200,000 | 질의별 200건 (0.1%) |
| `raffle_entries` | 200,000 (사용자 5명) | `userId=2` 가 40,006 |
| `betting_events` | 200 (OPEN 101 · CLOSED 51 · SETTLED 52) | — |

전/후는 **같은 데이터**에서 쟀다 — 트랜잭션 안에서 인덱스 넷을 `DROP` 하고 측정한 뒤
`ROLLBACK` 했다. 롤백 후 인덱스 4개 생존을 `pg_indexes` 로 확인했다.

### 🔴 3-2. 첫 측정은 버렸다 — 주입 분포가 비현실적이었다

처음 넣은 데이터로는 플래너가 엉뚱한 인덱스를 골랐고, 원인은 **내 시드가 현실과 달랐기**
때문이었다.

| 무엇이 틀렸나 | 그래서 생긴 일 |
|---|---|
| 베팅 20만을 **이벤트 하나에** 몰아넣음 | 조인이 이벤트 1개로 좁혀져 기존 인덱스가 과도하게 유리해짐 |
| 확정된 원장 줄에 **체인 좌표를 안 넣음** | `(chainId,txHash,logIndex)` UNIQUE 가 167행만 가리켜, 플래너가 그 인덱스를 고름 |

실제로는 확정된 줄에 체인 좌표가 **전부 채워져 있다.** 분포를 고치고 다시 쟀다.
**이 문단을 남기는 이유는, 고치지 않았다면 "인덱스가 안 먹는다" 는 틀린 결론을 문서에
적었을 것이기 때문이다.**

### 3-3. 결과

| 질의 | 전 | 후 | 배수 | 플래너가 고른 것 |
|---|---|---|---|---|
| Q1 대기열 편성 OPEN | 1.224 ms | 1.426 ms | **차이 없음** | 새 인덱스(그러나 이득 없음) |
| Q2 대기열 편성 CLOSED | 0.630 ms | 0.676 ms | **차이 없음** | 기존 `eventId…` 인덱스 |
| Q3 민팅 미전송 | 10.237 ms | 1.089 ms | **9.4×** | `…_direction_status_createdAt_idx` |
| Q4 충전 좌표 복구 | 9.275 ms | 0.420 ms | **22×** | `…_direction_status_createdAt_idx` |
| Q5 인출 미전송 복구 | 9.331 ms | 0.060 ms | **155×** | `…_direction_status_updatedAt_idx` |
| Q6 민팅 최종 확정 | 10.521 ms | 0.072 ms | **146×** | `…_direction_status_updatedAt_idx` |
| Q7 내 응모 내역 목록 | 11.813 ms | 0.058 ms | **204×** | `raffle_entries_userId_createdAt_idx` |
| Q8 내 응모 내역 count | 3.203 ms | 4.307 ms | **0.74× (느려짐)** | 새 인덱스 |
| Q9 만료 판정 | 1.806 ms | 0.683 ms | **2.6×** | `bets_status_batchId_createdAt_idx` |

전(前)에 `Parallel Seq Scan` 이 나온 것은 Q3·Q4·Q5·Q6·Q7 다섯이다. **그 다섯이 이 티켓의
실제 성과다.**

### 🔴 3-4. `bets` 인덱스는 감사가 지목한 질의에서 값을 하지 않았다

Q1·Q2 는 **차이가 없다.** 조건을 바꿔 가며 네 번 더 확인했다.

| 상황 | 결과 |
|---|---|
| OPEN 경기 5개 | 0.308 ms — 기존 인덱스 중첩 루프 |
| OPEN 경기 30개 | 0.536 ms — 기존 인덱스 |
| OPEN 경기 200개 | 1.529 ms — 여기서 처음 새 인덱스로 전환 |
| **체인 정체**(OPEN 5개에 대기 5,000건) | **계획·비용이 완전히 동일**(cost 886.59). 새 인덱스를 쓰지 않는다 |

KBO 는 하루 5경기다. **동시에 `OPEN` 인 이벤트는 한 자릿수**이므로, 이 인덱스는 편성
질의에서 **사실상 영영 선택되지 않는다.**

### ✅ 3-5. 그런데 다른 질의가 이 인덱스를 필요로 했다

계획서 §6 ① 에서 *"`expireStaleBets` 용 인덱스는 따로 두지 않는다"* 로 결정했는데,
**실측이 그 질의를 이 인덱스의 유일한 수혜자로 지목했다.**

```sql
-- relayer.service.ts:745 — 이벤트 조인이 없다
WHERE status='QUEUED' AND "batchId" IS NULL AND deadline <= now() ORDER BY deadline ASC LIMIT 20
```

**조인이 없으니 `eventId` 를 공급받지 못한다.** 그래서 기존 인덱스로는 전체 인덱스 스캔이다.

```
전: Bitmap Index Scan on "bets_eventId_status_batchId_idx"  (rows=12195)   cost 8735  1.806 ms
후: Index Scan using "bets_status_batchId_createdAt_idx"    (rows=200)     cost 3605  0.683 ms
```

결론이 뒤집힌 것이 아니라 **근거가 바뀌었다.** 계획서 §6 ① 은 *"별도 `deadline` 인덱스를
두지 않는다"* 였고 그 판단은 유지된다 — 세 번째 칸이 `createdAt` 인 이 인덱스로 충분하다.
바뀐 것은 *"이 인덱스는 대기열 편성용"* 이라는 이름표뿐이다. 스키마 주석에 그렇게 적었다.

### 3-6. Q8 이 느려진 것

`count(*)` 는 전에 `raffle_entries_raffleEventId_userId_idx` 로 **Index Only Scan** 을
하고 있었다 — 그 인덱스가 `userId` 를 둘째 칸에 갖고 있어 전체 스캔이지만 커버링이었다.
새 인덱스로 바뀌며 3.2 ms → 4.3 ms 가 됐다.

**같은 호출에서 목록 쪽이 11.8 ms → 0.058 ms 로 줄었으므로 합계는 크게 이득이다**
(15.0 ms → 4.4 ms). 1.1 ms 의 손해를 감추지 않고 적는다.

---

## §4 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① | 마이그레이션 생성·적용 | ✅ `20260915084053_add_query_indexes` — `CREATE INDEX` 4개 |
| ② | 스키마·DB 정합 | ✅ `prisma migrate diff --from-config-datasource --to-schema` → **`No difference detected` · exit 0** |
| ③ | 마이그레이션 상태 | ✅ `22 migrations found` · **`Database schema is up to date!`** |
| ④ | 플래너 실측 | ✅ §3-3 표 (전/후 9개 질의, 같은 데이터에서 `DROP` → 측정 → `ROLLBACK`) |
| ⑤ | 회귀 (단위) | ✅ **64 suites / 1,291 tests passed** — `develop` 기준선과 동일 |
| ⑥ | 회귀 (e2e) | 아래 §6 참조 |
| ⑦ | 린트·타입체크·경계 | 아래 §6 참조 |
| ⑧ | 측정 데이터 정리 | ✅ 주입 60만 행 전부 삭제 후 `VACUUM ANALYZE` — 시드 상태(`raffle_entries` 12 · `betting_events` 4)로 복원 확인 |

### 로컬 DB 를 초기화했다

작업 중 `prisma migrate dev` 가 거부됐다 — S15P21A503-445 의 마이그레이션
(`20260914000000_balance_integrity_constraints`)이 **적용된 뒤에 수정돼** 체크섬이 어긋나
있었다. 내 변경과 무관한 기존 드리프트다.

`psql` 로 **전 테이블 0행**임을 확인하고 사용자 동의를 받아 `migrate reset` 했다.
⚠️ **다른 사람의 로컬에도 같은 드리프트가 있을 수 있다** — `migrate dev` 가 막히면 같은
이유다.

---

## §5 남은 위험

- 🔴 **로컬 플래너 선택이 운영에서 같다는 보장은 없다.** 통계·설정·버전이 다르면 달라진다.
  여기서 증명한 것은 *"이 환경에서, 이 분포로, 20만 행일 때"* 까지다.
- 🔴 **주입 분포는 내가 지어낸 것이다.** §3-2 가 보여주듯 **분포가 결론을 바꾼다.** 실제
  운영 데이터의 모양이 내 가정과 다르면 결과도 다르다. 그래서 분포를 표로 적어 뒀다 —
  반박하려면 그 표를 보면 된다.
- **쓰기 비용은 재지 않았다.** 인덱스 4개가 늘었으므로 `INSERT`/`UPDATE` 가 그만큼 느려진다.
  후보가 전체의 0.1~1% 인 조회를 9~204배 줄이는 대가로는 타당하다고 판단했지만, **그 판단의
  근거는 추론이지 실측이 아니다.**
- ⚠️ **`bets` 인덱스는 편성 질의에 이득이 없다** (§3-4). 지금 이 인덱스를 정당화하는 것은
  `expireStaleBets` **하나뿐**이다. 그 루틴이 없어지면 이 인덱스도 함께 지워야 한다.
- **`charge-mint.worker.ts:199` 의 `mintNonce` 정렬은 여전히 인덱스가 안 받친다.** 접두사로
  후보가 극소수로 줄어 정렬 대상이 작으므로 두지 않았다. 재지는 않았다.

---

## §6 부록 — `EXPLAIN ANALYZE` 원문

계획서 §6 ② 의 결정대로 **요약은 §3-3, 원문은 전부 여기** 둔다. 요약만 남기면 *"정말
쟀나"* 를 검증할 수 없고, 원문만 붙이면 아무도 안 읽는다.

<details>
<summary>Q1 대기열 편성 (OPEN) — 전 / 후</summary>

```text
[전]
 Limit  (cost=3953.56..3953.69 rows=50 width=1003) (actual time=1.161..1.169 rows=50 loops=1)
   ->  Sort  (cost=3953.56..3955.70 rows=855 width=1003) (actual time=1.160..1.166 rows=50 loops=1)
         Sort Key: b."createdAt"
         Sort Method: top-N heapsort  Memory: 46kB
               ->  Seq Scan on betting_events e  (rows=101)
               ->  Index Scan using "bets_eventId_status_batchId_idx" on bets b  (loops=101)
 Execution Time: 1.224 ms

[후]
 Limit  (cost=3073.25..3073.37 rows=50 width=1003) (actual time=1.349..1.358 rows=50 loops=1)
   ->  Sort  Sort Key: b."createdAt"  Sort Method: top-N heapsort  Memory: 37kB
               ->  Index Scan using "bets_status_batchId_createdAt_idx" on bets b  (rows=2000)
                     ->  Seq Scan on betting_events e  (rows=101)
 Execution Time: 1.426 ms
```
</details>

<details>
<summary>Q3·Q4·Q5·Q6 원장 폴링 스캔 — 전 / 후</summary>

```text
[전] 넷 다 같은 모양이다 — Parallel Seq Scan on point_transactions
 Q3  ->  Parallel Seq Scan (cost=0.00..6127.00)  Execution Time: 10.237 ms
 Q4  ->  Parallel Seq Scan (cost=0.00..6752.00)  Execution Time:  9.275 ms
 Q5  ->  Parallel Seq Scan (cost=0.00..6543.67)  Execution Time:  9.331 ms
 Q6  ->  Parallel Seq Scan (cost=0.00..6335.33)  Execution Time: 10.521 ms

[후]
 Q3  ->  Bitmap Index Scan on "point_transactions_direction_status_createdAt_idx"  1.089 ms
 Q4  ->  Bitmap Index Scan on "point_transactions_direction_status_createdAt_idx"  0.420 ms
 Q5  ->  Index Scan using  "point_transactions_direction_status_updatedAt_idx"     0.060 ms
 Q6  ->  Index Scan using  "point_transactions_direction_status_updatedAt_idx"     0.072 ms
```
</details>

<details>
<summary>Q7·Q8 내 응모 내역 — 전 / 후</summary>

```text
[전 Q7]
 ->  Parallel Seq Scan on raffle_entries  (cost=0.00..4328.68 rows=23354) (rows=20003 loops=2)
     Sort Key: "createdAt" DESC   Sort Method: top-N heapsort
 Execution Time: 11.813 ms

[후 Q7]
 ->  Index Scan Backward using "raffle_entries_userId_createdAt_idx"  (actual rows=20)
 Execution Time: 0.058 ms

[전 Q8]  Index Only Scan using "raffle_entries_raffleEventId_userId_idx"  (rows=40006)  3.203 ms
[후 Q8]  Index Only Scan using "raffle_entries_userId_createdAt_idx"      (rows=40006)  4.307 ms
```
</details>

<details>
<summary>Q9 만료 판정 (`expireStaleBets`) — 이 인덱스를 정당화한 유일한 질의</summary>

```text
[전]
 ->  Bitmap Heap Scan on bets  (cost=3692.42..8735.97 rows=3) (actual rows=200)
       ->  Bitmap Index Scan on "bets_eventId_status_batchId_idx"  (actual rows=12195)
 Execution Time: 1.806 ms

[후]
 ->  Index Scan using "bets_status_batchId_createdAt_idx" on bets  (cost=0.42..3604.75) (actual rows=200)
 Execution Time: 0.683 ms
```
</details>

<details>
<summary>체인 정체 시나리오 — 새 인덱스가 쓰이지 않음을 보인 측정</summary>

```text
[인덱스 있음]                         [인덱스 없음]
 Limit  (cost=886.59..886.71)          Limit  (cost=886.59..886.71)
   ->  Nested Loop (cost=4.88..879.58)   ->  Nested Loop (cost=4.88..879.58)
         ->  Seq Scan on betting_events        ->  Seq Scan on betting_events
         ->  Bitmap Index Scan on              ->  Bitmap Index Scan on
             "bets_eventId_status_batchId_idx"     "bets_eventId_status_batchId_idx"
 Execution Time: 3.700 ms              Execution Time: 3.241 ms

→ 계획도 비용도 완전히 동일하다. 새 인덱스는 선택되지 않는다.
```
</details>
