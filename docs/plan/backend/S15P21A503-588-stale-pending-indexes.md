# S15P21A503-588 · 장기 잔류 조회에 인덱스 추가

| | |
|---|---|
| **티켓** | [S15P21A503-588](https://ssafy.atlassian.net/browse/S15P21A503-588) |
| **제목** | [BE] 장기 잔류 조회에 인덱스 추가 |
| **브랜치** | `feature/S15P21A503-588-stale-pending-indexes` (base `develop` = `7f1a049`) |
| **담당** | 이예준 · SP 2 · Low · 레이블 `BE` |
| **상위 에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| **완료 기준** | 두 인덱스를 마이그레이션으로 추가하고, `migrate deploy` 후 `migrate diff --exit-code` 가 깨끗하다 |
| **출처** | 감사 DB-12 의 남은 절반 · S15P21A503-469 결과 문서 §6-1 |

---

## 1. 왜 이 작업이 필요한가

S15P21A503-469 가 장기 잔류 조회(`listStalePending`)를 한 쿼리로 바꿔 **가져오는 행 수**를
유계로 만들었다. 남은 절반은 **훑는 행 수**다.

```sql
SELECT p."metadataHash", … FROM "pending_event_metadata" p
 WHERE p."createdAt" < $1
   AND NOT EXISTS (SELECT 1 FROM "betting_events" b WHERE b."metadataHash" = p."metadataHash")
 ORDER BY p."createdAt" ASC
 LIMIT 101
```

인덱스가 붙을 자리가 둘이다.

| 자리 | 지금 | 없으면 |
|---|---|---|
| `pending_event_metadata.createdAt` | 없음 | `WHERE` + `ORDER BY` 를 받칠 것이 없어 표 전체를 읽고 정렬한다 |
| `betting_events.metadataHash` | 없음 | `NOT EXISTS` 가 **후보 한 줄마다** `betting_events` 를 훑는다 |

**두 번째가 더 나쁘다.** 바깥 루프가 유계여도 안쪽이 무계면 곱이 무계다.

`pending_event_metadata` 는 *"결합 후에도 이 줄은 남는다"* 가 설계라 **단조 증가**하고,
임계 시간을 넘긴 줄은 시간이 지나면 사실상 전체가 된다.

---

## 2. 현재 상태

### 2-1. 🔴 티켓 제목이 가리키는 두 인덱스 중 하나는 **이름이 헷갈리게 돼 있다**

티켓은 *"`pending_event_metadata.createdAt` 과 `betting_events.metadataHash` 에 인덱스가
없어"* 라고 적었다. 맞다. 다만 **`pending_event_metadata.metadataHash` 에는 이미 있다** —
`@unique` 다(`schema.prisma:230`). 두 표에 같은 이름의 컬럼이 있어서, *"metadataHash 에
인덱스가 없다"* 만 기억하면 **어느 쪽인지 틀리기 쉽다.** 없는 것은 `betting_events` 쪽이다.

### 2-2. 469 가 남긴 주석이 이 티켓으로 해소된다

```ts
// betting-events.service.ts:1416
 * ⚠️ **인덱스는 아직 없다** (`pending_event_metadata.createdAt`,
 * `betting_events.metadataHash`). 상한이 붙어 스캔량이 유계가 됐으므로 급하지 않다 —
 * 규모가 실제로 커질 때 판단한다 (감사 DB-12 의 남은 절반).
```

**이 문단이 곧 이 티켓이다.** 인덱스가 생기면 *"아직 없다"* 가 거짓이 되므로 함께 고친다.
S15P21A503-587 에서 다룬 것과 같은 종류의 낡은 참조를 **만들지 않기 위해** 지금 처리한다.

### 2-3. 인덱스 현황 확인

```prisma
model PendingEventMetadata {
  metadataHash String @unique @db.VarChar(66)   // ✅ 있다
  createdAt    DateTime @default(now())         // ❌ 없다
  // @@index 선언 자체가 하나도 없다
}

model BettingEvent {
  metadataHash String @db.VarChar(66)           // ❌ 없다
  @@unique([chainId, txHash, logIndex])
  @@index([status, closesAt]) @@index([createdAt]) @@index([startsAt])
}
```

---

## 3. 무엇을 할 것인가

```prisma
// PendingEventMetadata
@@index([createdAt])

// BettingEvent
@@index([metadataHash])
```

그리고 `betting-events.service.ts:1416` 의 *"⚠️ 인덱스는 아직 없다"* 문단을 실제 상태로 고친다.

---

## 4. 🔴 열린 질문 — `betting_events.metadataHash` 를 `@unique` 로 할까

469 의 주석이 이 선택지를 직접 언급한다.

> 관계를 만들려면 `betting_events.metadataHash` 에 `@unique` 를 거는 **마이그레이션**이
> 필요하다. 상한을 붙이는 것이 목적인 변경에 스키마를 바꾸지 않는다.

이번엔 어차피 마이그레이션을 한다. 그래서 다시 묻는다.

| | `@unique` | `@@index` (권고) |
|---|---|---|
| 얻는 것 | Prisma 관계를 만들 수 있어 `$queryRaw` 를 Prisma 쿼리로 되돌릴 수 있다 | `NOT EXISTS` 조회가 빨라진다 |
| 잃는 것 | 🔴 **중복이 생기면 인덱서가 멈춘다** | 관계는 못 만든다 (`$queryRaw` 유지) |

### 권고: `@@index` — `@unique` 는 위험하다

`betting_events` 를 쓰는 곳은 **인덱서의 `upsert` 이고, 그 키는 `chainEventId` 다**
(`event-created.ts:113`). `metadataHash` 는 검사 없이 복사된다. 컨트랙트는 해시 유일성을
강제하지 않으므로 **같은 해시를 가진 온체인 이벤트가 둘 생길 수 있다** — 예컨대 같은
생성 트랜잭션이 다른 논스로 두 번 브로드캐스트되면 `eventId` 는 다르고 `metadataHash` 는
같다.

그때 `@unique` 가 있으면 **인덱서 트랜잭션 안에서 제약 위반이 나고 틱 전체가 롤백된다.**
커서가 서면 이벤트 생성만이 아니라 **충전 확정·베팅 확정·정산·수령이 전부 멈춘다.**

이미 같은 판단이 스키마에 적혀 있다 — `point_transactions` 의 `@@unique([userId, nonce])`
주석(S15P21A503-446)이 *"인덱서가 영구히 멈춘다"* 를 그 이유로 든다. **거기서는 멈추는
쪽이 더 안전해서 UNIQUE 를 걸었지만**(같은 논스 두 줄은 이중 지급이다), 여기서는 중복
해시가 **데이터를 망가뜨리지 않는다** — 그냥 이벤트가 둘일 뿐이다. 멈출 이유가 없다.

관리자 API 경로는 `pending_event_metadata.metadataHash` 의 `@unique` 가 이미 막고 있고
(`P2002` → 409 `EVENT_METADATA_DUPLICATED`), 그것으로 충분하다.

---

## 5. 검증

완료 기준은 `migrate diff --exit-code` 까지지만, **S15P21A503-468 에서 감사의 정적 진단이
틀린 것을 확인했으므로 여기서도 잰다.** 방법은 468 과 같다.

| 단계 | 확인 방법 |
|---|---|
| ① 마이그레이션 | `pnpm migrate` → `migrate diff --from-config-datasource --to-schema` **exit 0** |
| ② 규모 실측 | `pending_event_metadata` · `betting_events` 에 각 수만 행을 넣고 `ANALYZE` → `EXPLAIN ANALYZE` |
| ③ 전/후 비교 | **같은 데이터**에서 트랜잭션 안 `DROP INDEX` → 측정 → `ROLLBACK` |
| ④ 주입 데이터 정리 | 측정 뒤 삭제하고 시드 상태 복원을 행 수로 확인 |
| ⑤ 회귀 | `pnpm --filter be test` (건수 불변) · `test:e2e` |
| ⑥ 린트·타입체크·경계 | MR 직전 1회 + `depcruise` |

### 🔴 주입 분포에 주의한다 — 468 에서 한 번 틀렸다

468 에서 **첫 측정을 버렸다.** 분포가 비현실적이어서 플래너가 엉뚱한 인덱스를 골랐다.
여기서 지켜야 할 것은 하나다.

> **결합된 줄과 잔류한 줄의 비율.** 잔류는 **실패 신호**라 정상적으로는 극소수다.
> 전부 잔류로 만들면 `NOT EXISTS` 가 아무것도 거르지 않아 인덱스가 의미 없어 보이고,
> 전부 결합으로 만들면 `LIMIT` 에 걸릴 것이 없어 조회가 끝까지 훑는 최악 경로가 된다.

**둘 다 잰다** — 정상(잔류 0.1%)과 최악(잔류 0건: 끝까지 훑고 빈손) 두 경우.

---

## 6. 하지 않을 것

- **`$queryRaw` 를 Prisma 쿼리로 되돌리는 것** — §4 의 결론대로 `@unique` 를 걸지 않으므로
  관계를 만들 수 없다. 되돌릴 이유도 없다: 469 가 그 형태를 고른 이유(필터를 SQL 로
  내려야 `LIMIT` 이 결과 기준으로 걸린다)는 그대로다
- **`pending_event_metadata` 의 다른 조회** — 이 티켓은 장기 잔류 조회 하나다
- **낡은 줄 정리(아카이빙)** — 표가 단조 증가하는 것은 **설계**다. 바꾸려면 별도 결정이다
- **인덱스 이름 직접 지정** — Prisma 기본 명명을 쓴다 (468 과 같음)

---

## 7. 열린 질문 정리

§4 의 `@unique` vs `@@index` 하나뿐이다. **권고는 `@@index`** 이고, 근거는 *"인덱서를
멈출 수 있는 제약을 이득 없이 늘리지 않는다"* 다.
