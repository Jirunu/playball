# [S15P21A503-423] tx_batches 의 도달 불가 상태값 정리 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-423](https://ssafy.atlassian.net/browse/S15P21A503-423) — `[BE] tx_batches 의 도달 불가 상태값 정리` |
| **브랜치** | `chore/S15P21A503-423-txbatch-status-cleanup` (기준 `0e8b7c8`) |
| **담당** | 이예준 · SP 2 · 우선순위 Low · 레이블 `BE` |
| **에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **관련** | [368](https://ssafy.atlassian.net/browse/S15P21A503-368) Amoy 검증에서 실제로 겪었다 (도달 불가 상태를 대기하는 루프 발생) |

### 완료 기준

방향을 결정해 문서에 근거를 남기고, **선언과 구현이 일치한다.** 미사용으로 남기는 컬럼이 있으면 그 이유를 스키마 주석에 명시한다.

---

## 1. 무엇이 어긋나 있나

`packages/shared/src/statuses.ts:91-103` 이 전이를 다음과 같이 선언하고 있다:

```ts
/**
 * 배치 운송. 릴레이어 내부 상태이고 화면에 나가지 않는다.
 *
 * 전이: BUILDING → SUBMITTED → MINED → CONFIRMED, 어느 단계에서든 → FAILED
 */
export const TX_BATCH_STATUSES = [
  'BUILDING', 'SUBMITTED', 'MINED', 'CONFIRMED', 'FAILED',
] as const;
```

**그러나 `MINED` 와 `CONFIRMED` 를 쓰는 코드는 시스템 전체에 단 한 줄도 없다.**  
현재 백엔드 코드베이스에서 `tx_batches.status` 를 쓰는 곳은 릴레이어 내부의 딱 **4곳**뿐이다:

| 위치 | 쓰는 값 | 역할 |
|---|---|---|
| `relayer.service.ts:550` (`create`) | `BUILDING` | 새 배치 편성 시작 |
| `relayer.service.ts:586` (`update`) | **`SUBMITTED`** | 트랜잭션 브로드캐스트 성공 (성공 경로의 종착) |
| `relayer.service.ts:144` (`updateMany`) | `FAILED` | 서버 기동 시 미완료 `BUILDING` 배치 해체 |
| `relayer.service.ts:258` (`failBatchAndRestoreBets`) | `FAILED` | 180초 이상 stale한 배치 실패 복구 |

> 📌 **상태 전이 추적**: `recoverStaleSubmittedBatches`(180행)는 180초 넘게 `SUBMITTED` 인 배치의 영수증을 조회하는데, **영수증이 `null`(멤풀 유실)이거나 `status === 0`(revert)일 때만** `FAILED`로 변경한다. **성공 영수증(`status === 1`)에 대해서는 아무런 상태 변경도 하지 않는다.**

### 1-1. 그래서 성공 경로의 종착 상태는 `SUBMITTED` 다

이 선언과 구현의 불일치가 368 티켓 검증 당시 개발자를 붙잡았다.  
배치는 온체인에서 이미 성공했고 개별 베팅 건(`bets`)도 `CONFIRMED`로 정상 확정되었는데, `tx_batches.status`만 여전히 `SUBMITTED`에 머물러 있었다. 선언 주석에 적힌 `CONFIRMED` 전이를 철석같이 믿고 **절대 도달할 수 없는 조건을 기다리며 무한 대기 루프를 돌리는 사고**가 발생했다.

### 1-2. 컬럼 셋도 영구히 NULL 이다

`schema.prisma`의 `TxBatch` 모델에 선언된 3개 컬럼은 **스키마 정의 외에는 읽거나 쓰는 곳이 전무**하다:

```prisma
model TxBatch {
  …
  blockNumber BigInt?              // 쓰는 곳 없음 (영구 NULL)
  submittedAt DateTime? …          // 586행이 채운다
  minedAt     DateTime? …          // 쓰는 곳 없음 (영구 NULL)
  confirmedAt DateTime? …          // 쓰는 곳 없음 (영구 NULL)
```

### 1-3. 실제 DB 실측 결과: 도달 불가 값은 0건이다

실제 가동 중인 로컬 및 테스트넷 DB 컨테이너에서 `tx_batches` 데이터를 전수 확인했다:

```powershell
# app (로컬 개발 DB): 0 rows
# app_test (테스트 DB): 0 rows
# app_amoy (Amoy 테스트넷 DB): SUBMITTED 2건 (368 실증 배치)
docker exec infra-db-1 psql -U dev -d app_amoy -c "SELECT status, count(*) FROM tx_batches GROUP BY status;"
```

| DB | `BUILDING` | `SUBMITTED` | `FAILED` | `MINED` | `CONFIRMED` |
|---|---|---|---|---|---|
| `app` | 0 | 0 | 0 | **0** | **0** |
| `app_test` | 0 | 0 | 0 | **0** | **0** |
| `app_amoy` | 0 | 2 | 0 | **0** | **0** |

`MINED`와 `CONFIRMED`를 가진 행은 **어느 DB에도 단 1건도 존재하지 않는다.**  
또한 `status` 컬럼은 단순 `VarChar(20)`이며 CHECK 제약이 없으므로, 선언 목록에서 두 값을 제거해도 DB 마이그레이션이나 기존 데이터 손상이 일체 발생하지 않는다.

---

## 2. 🔴 함정 — 목록을 줄이면 TypeScript 컴파일 오류가 난다

`TX_BATCH_STATUSES` 의 소비자는 재수출(`index.ts`)과 `statuses.spec.ts` 뿐인데, 그 스펙에 다음과 같은 단정이 있다:

```ts
// packages/shared/src/statuses.spec.ts:83-89
it('베팅 건에 운송 중간 상태가 없다', () => {
  for (const transport of TX_BATCH_STATUSES) {
    if (transport === 'CONFIRMED' || transport === 'FAILED') continue;
    expect(BET_STATUSES).not.toContain(transport);
  }
});
```

`CONFIRMED`를 `TX_BATCH_STATUSES` 목록에서 빼면, `transport` 타입(`'BUILDING' | 'SUBMITTED' | 'FAILED'`)에 `'CONFIRMED'`가 존재하지 않게 되어 TypeScript가 **"두 타입이 겹치지 않는 무의미한 비교"**라며 컴파일 에러를 낸다.

그 단정의 본래 의도는 *"운송 중간 상태(`BUILDING`·`SUBMITTED`)가 개별 베팅 건의 상태(`bets`)로 새어 나가지 않는다"*는 것이다. 과거에 `CONFIRMED`를 건너뛰었던 유일한 이유는 그 단어가 양쪽 목록에 우연히 겹쳐 있었기 때문이었다.  
따라서 목록에서 `CONFIRMED`를 빼면서 해당 단정의 불필요한 예외를 정리하면 의도가 한층 더 명확해진다.

---

## 3. 방향 후보 및 아키텍처 평가

### A. 선언을 구현에 맞춘다 (권고)

`MINED` · `CONFIRMED` 를 목록에서 빼고, 전이 주석을 사실대로 고친다.  
컬럼 셋(`blockNumber`, `minedAt`, `confirmedAt`)은 유지하되 **왜 NULL로 비어 있는지 이유를 스키마 주석에 명시**한다.

| 항목 | 내용 |
|---|---|
| **변경 범위** | `packages/shared/src/statuses.ts`, `statuses.spec.ts`, `be/prisma/schema.prisma` 주석 |
| **동작 변경** | **0줄 (런타임 동작 변경 없음)** |
| **장점** | 선언을 믿고 도달 불가 조건을 기다리는 개발 사고(368의 참사)를 원천 차단 |
| **아키텍처 부합성** | **완벽히 부합.** 온체인 확정 신호의 정본은 `bets.status === 'CONFIRMED'`이며, 이를 기록하는 단일 주체는 `indexer`다. |

### B. 구현을 선언에 맞춘다 (비권고)

릴레이어가 성공 영수증을 주기적으로 폴링하여 `MINED`를 채우고, 확정 깊이를 넘기면 `CONFIRMED`를 쓰도록 백엔드 로직을 확장한다.

| 항목 | 내용 |
|---|---|
| **단점** | 릴레이어가 매 폴링 틱마다 이미 성공한 배치의 영수증까지 지속적으로 RPC 조회해야 함 (불필요한 가스/RPC 비용 및 부하) |
| 🔴 **아키텍처 마찰** | **저장소 불변식 "규칙 2 — 온체인 유래 데이터 쓰기는 `indexer/` 안에서만 일어난다"에 정면 위배.**<br>영수증에서 읽은 채굴 여부와 블록 번호는 명백한 온체인 데이터다. 릴레이어가 이를 다루기 시작하면 **"확정 판정 책임이 인덱서와 릴레이어 두 곳으로 분산"**되어, 둘의 판정이 미묘하게 어긋날 때 정본이 무엇인지 파악할 수 없게 된다. |

### C. A + 미사용 컬럼 셋 삭제 (비권고)

`schema.prisma`에서 `blockNumber`, `minedAt`, `confirmedAt` 컬럼 자체를 DROP 하는 마이그레이션을 실행한다.

| 항목 | 내용 |
|---|---|
| **단점** | DB 마이그레이션이 필요하며, 나중에 배치 단위 영수증 추적이 필요해지면 다시 DDL을 실행해야 함 |
| **티켓 전제 불일치** | 티켓 완료 기준이 *"미사용으로 남기는 컬럼이 있으면 그 이유를 스키마 주석에 적는다"* 로 명시되어 있어, 컬럼 보존을 전제하고 있음. 컬럼들이 nullable이므로 보존에 따른 성능/스토리지 비용이 없음 |

**결론: A 채택.**  
아키텍처 불변식을 지키고, 런타임 리스크 없이 선언과 구현의 괴리를 완벽히 해소한다.

---

## 4. 무엇을 할 것인가 — 상세 변경 명세 (A 기준)

### 4-1. `packages/shared/src/statuses.ts`

`MINED`와 `CONFIRMED`를 제거하고, 성공 경로의 종착 상태가 `SUBMITTED`임을 주석에 명시한다.

```diff
 /**
  * 배치 운송. 릴레이어 내부 상태이고 화면에 나가지 않는다.
  *
- * 전이: BUILDING → SUBMITTED → MINED → CONFIRMED, 어느 단계에서든 → FAILED
- * FAILED 배치의 정상 건은 새 배치로 재편성된다(원장 줄의 batchId 갱신).
+ * 전이: BUILDING → SUBMITTED, 실패 시 → FAILED
+ *
+ * ⚠️ 성공 경로의 종착 상태는 SUBMITTED 다 (S15P21A503-423).
+ *    릴레이어는 트랜잭션 브로드캐스트(SUBMITTED)까지만 담당하고 이후 온체인 상태를 직접 추적하지 않는다.
+ *    실제 온체인 확정 신호의 정본은 인덱서가 기록하는 개별 베팅 건의 bets.status === 'CONFIRMED' 다.
+ *    FAILED 배치의 정상 건은 새 배치로 재편성된다(원장 줄의 batchId 갱신).
  */
 export const TX_BATCH_STATUSES = [
   'BUILDING',
   'SUBMITTED',
-  'MINED',
-  'CONFIRMED',
   'FAILED',
 ] as const;
 export type TxBatchStatus = (typeof TX_BATCH_STATUSES)[number];
```

### 4-2. `packages/shared/src/statuses.spec.ts`

불필요한 예외 비교를 제거하고, `BET_STATUSES`와 완벽히 대칭되는 **3종 단정 테스트**를 추가한다 (Q2 권고).

```diff
-  it('베팅 건에 운송 중간 상태가 없다', () => {
-    // 편성·제출·채굴은 tx_batches 의 상태다. bets 는 batchId 조인으로 파생한다.
-    for (const transport of TX_BATCH_STATUSES) {
-      if (transport === 'CONFIRMED' || transport === 'FAILED') continue;
-      expect(BET_STATUSES).not.toContain(transport);
-    }
-  });
+  it('베팅 건에 운송 상태(BUILDING·SUBMITTED)가 없다', () => {
+    // 편성·제출은 tx_batches 전용 상태다. bets 는 batchId 조인으로 파생한다.
+    for (const transport of TX_BATCH_STATUSES) {
+      if (transport === 'FAILED') continue;
+      expect(BET_STATUSES).not.toContain(transport);
+    }
+  });
+});
+
+describe('tx_batches 상태는 릴레이어가 실제로 다루는 3종뿐이다', () => {
+  it('BUILDING · SUBMITTED · FAILED 셋이다', () => {
+    // 도달 불가 상태(MINED, CONFIRMED) 방어 — 성공 경로 종착은 SUBMITTED 다 (S15P21A503-423).
+    expect(TX_BATCH_STATUSES).toEqual(['BUILDING', 'SUBMITTED', 'FAILED']);
+  });
 });
```

### 4-3. `be/prisma/schema.prisma`

`blockNumber`, `minedAt`, `confirmedAt`에 미사용 이유와 보존 목적을 명확히 주석으로 남긴다.

```diff
 model TxBatch {
   id          BigInt    @id @default(autoincrement())
   status      String    @db.VarChar(20)
   chainId     Int
   // NULL = 미제출
   txHash      String?   @unique @db.VarChar(66)
-  blockNumber BigInt?
+  // ⚠️ 아래 3개 컬럼은 릴레이어가 성공 경로를 SUBMITTED 에서 종료하므로 현재 영구 NULL 로 유지된다.
+  //    (실제 온체인 확정 신호는 indexer 가 bets.status = CONFIRMED 로 기록함 — S15P21A503-423)
+  //    향후 배치 단위 영수증 추적이 필요해질 경우를 대비해 스키마는 보존한다.
+  blockNumber BigInt?
   // 제출 확정분 스냅샷 (시뮬레이션 제외 반영 후)
   itemCount   Int       @default(0)
   submittedAt DateTime? @db.Timestamptz(3)
   minedAt     DateTime? @db.Timestamptz(3)
   confirmedAt DateTime? @db.Timestamptz(3)
   failReason  String?   @db.VarChar(255)
```

---

## 5. 검증 계획

| # | 단계 | 확인 방법 | 기대 결과 |
|---|---|---|---|
| **1** | shared 단위 테스트 & 타입체크 | `pnpm --filter @app/shared test`<br>`pnpm --filter @app/shared typecheck` | 3종 단정 테스트 통과, 컴파일 에러 0건 |
| **2** | 전체 회귀 검증 | `pnpm test` | 백엔드 단위/통합/e2e 테스트(685건 이상) 100% 통과 유지 |
| **3** | DB 데이터 무결성 재확인 | `SELECT status, count(*) FROM tx_batches GROUP BY status;` | `app_amoy`의 `SUBMITTED` 2건 외 비정상 데이터 없음 |
| **4** | 코드 품질 및 모듈 경계 | `pnpm lint`<br>`pnpm typecheck`<br>`pnpm depcruise` | 정적 분석 통과 |

---

## 6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| `MINED`·`CONFIRMED` 전이 로직 구현 (B) | 인덱서의 고유 책임(온체인 상태 기록)을 릴레이어로 분산시켜 아키텍처 규칙 2를 위배함 |
| 미사용 컬럼 셋 삭제 마이그레이션 (C) | 티켓 완료 기준에서 컬럼 보존 및 주석 명시를 요구함. nullable 컬럼이라 운영 비용 없음 |
| `SUBMITTED` 명칭 변경 | 의미가 명확하며("체인에 제출됨"), 변경 시 기존 DB 데이터 마이그레이션과 불필요한 코드 변경 유발 |
| `bets.CONFIRMED` 처리 로직 변경 | 인덱서가 완벽하게 정상 동작 중임 (368 실물 검증 완료) |

---

## 7. 열린 질문 및 권고안

### Q1. 방향 선택: A · B · C 중 무엇인가
- **권고: A 채택.**
- 동작을 바꾸지 않고 선언과 구현의 불일치를 해소한다. 규칙 2(온체인 유래 데이터는 인덱서 전담)와의 조화를 유지한다.

### Q2. `statuses.spec.ts`에 3종 단정 테스트를 추가할까
- **권고: B안 채택 (`toEqual(['BUILDING', 'SUBMITTED', 'FAILED'])` 단정 추가).**
- `BET_STATUSES`에 이미 `expect(BET_STATUSES).toEqual(['QUEUED', 'CONFIRMED', 'REJECTED']);`가 모범 선례로 존재한다.
- 향후 다른 작업자가 구현 없이 선언에 임의로 상태값을 다시 추가하는 실수를 방지하는 확실한 회귀 방지선이 된다.

---

> ⛔ **여기서 멈춘다.** Q1·Q2 승인을 받은 후 코드 작업을 시작한다.