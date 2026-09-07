# [S15P21A503-313] 응모 투입 취소 시 마일리지 환불 경로 검토 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-313](https://ssafy.atlassian.net/browse/S15P21A503-313) — `[BE] 응모 투입 취소 시 마일리지 환불 경로 검토` |
| **계획서** | [S15P21A503-313-entry-refund-decision.md](../../plan/backend/S15P21A503-313-entry-refund-decision.md) |
| **브랜치** | `docs/S15P21A503-313-entry-refund-decision` |
| **관련** | [S15P21A503-202](https://ssafy.atlassian.net/browse/S15P21A503-202) (응모 투입 API) · [S15P21A503-312](https://ssafy.atlassian.net/browse/S15P21A503-312) (마일리지 원장 결정) |

**한 줄 결과** — 사용자 자가 취소도 운영자 이벤트 취소도 **만들지 않는다.** 사고는 DB 를 직접 고쳐 수습하며, 그 절차와 함정을 §3 에 적었다. **코드 변경 0줄, 마이그레이션 0건.**

---

## §0 개념 정리 — 이 문서를 읽기 전에

### 0-1. 마일리지와 포인트는 다른 화폐다

이 프로젝트에는 잔액이 둘 있고, **되돌리는 난이도가 근본적으로 다르다.** 이 문서의 결론 전부가 이 차이 위에 서 있다.

| | 포인트 (PNT) | **마일리지 (MLG)** |
|---|---|---|
| 무엇에 쓰나 | 경기 결과 예측(베팅) | **응모 이벤트 참여** |
| 어떻게 얻나 | 결제 → 온체인 민팅 | 베팅 정산 시 베팅액의 10% |
| **정본이 어디** | **체인의 `balanceOf`** | **DB `users.mileageBalance`** |
| 되돌리려면 | 소각 트랜잭션 + 가스 + 인덱서 확정 | **UPDATE 한 문장** |
| 실패 모드 | 전송 실패 · 논스 경합 · 이중 지급 | 없음 |

**마일리지는 체인에 대응물이 아예 없다.** `mileage_grants` 테이블 주석이 *"DB 원본 (오프체인)"* 이라고 못 박아 두었다.

### 0-2. 응모 이벤트의 흐름

```
관리자가 이벤트 생성 (title · opensAt · closesAt · entryPrice · 상품)
        │
        ▼
사용자가 투입:  mileageBalance −= quantity × entryPrice   ← 이 문서가 다루는 지점
        │        raffle_entries 에 한 줄 INSERT
        ▼
closesAt 경과 (마감 — 저장하지 않고 조회 시점에 판정한다)
        │
        ▼
관리자가 추첨 실행 → 당첨자 확정, 이벤트 status = DRAWN
```

### 0-3. 용어

| 말 | 뜻 |
|---|---|
| **엔트리** | 응모권. `raffle_entries` 한 줄이 "누가 언제 몇 장 샀나"이고, 추첨 가중치가 된다 |
| **멱등키** (`requestId`) | 클라이언트가 발급하는 UUID. 네트워크 재시도가 같은 키로 오면 이중 차감 대신 앞선 결과를 돌려준다 |
| **`entryPrice`** | 엔트리 1장당 마일리지. **생성 후 영원히 수정 불가**(ADR-0008) |

---

## §1 결정 — 완료 기준 ①

### 1-1. 두 결정

| 질문 | 답 | 정한 주체 |
|---|---|---|
| 사용자 스스로 투입을 취소할 수 있는가 | **아니오** | ERD 작성 시점의 스키마 결정 |
| 운영자가 이벤트를 접고 전원 환불하는가 | **아니오** | 팀 논의 (2026-09-07) |

### 1-2. 사용자 자가 취소 — 이미 결정돼 있었다

티켓 설명은 *"완료 기준에 없어서 만들지 않았다"* 고 적었지만, 실제로는 **스키마가 명시적으로 배제한 결정**이었다. [`be/prisma/schema.prisma:499-500`](../../../be/prisma/schema.prisma#L499-L500):

```prisma
// UNIQUE(raffleEventId, userId) 가 없는 것이 의도 — 같은 이벤트 복수 회 투입 허용.
// 회수 불가 = 취소 컬럼 부재.
model RaffleEntry {
```

*"회수 불가 = 취소 컬럼 부재"* — 누락이 아니라 결정이다. `raffle_entries` 에는 상태 컬럼이 없어서 **"취소됨"을 표현할 자리 자체가 없다.**

이 결정을 유지하는 근거를 덧붙이면:

- 만들려면 **상태 컬럼 + 마이그레이션**이 강제된다. 행을 지우는 방식은 쓸 수 없다(§3-2 의 함정)
- FE 백로그에 취소 화면이 없다
- 응모권을 샀다가 무르는 행위가 추첨 도메인에서 자연스럽지 않다

> ⚠️ 이 스키마 주석은 `model RaffleEntry` 에 붙은 **데이터 모델 주석**이라 *"엔트리 한 줄을 무를 수 있는가"* 까지만 답한다. 운영자 전원 환불은 엔트리를 그대로 두고 이벤트 상태와 잔액만 되돌리는 형태가 가능하므로 이 주석이 막지 않았다 — 그래서 별도 판단이 필요했고, 팀이 정했다.

### 1-3. 운영자 이벤트 취소 — 팀이 만들지 않기로 정했다

코드 상태도 그 결정과 일치한다.

- [`packages/shared/src/statuses.ts:112`](../../../packages/shared/src/statuses.ts#L112) — `RAFFLE_EVENT_STATUSES = ['OPEN', 'CLOSED', 'DRAWN']`. **`CANCELED` 가 없다.** 게다가 `CLOSED` 는 저장되지 않는 파생값이라 실제 저장되는 상태는 `OPEN` / `DRAWN` 둘뿐이다
- [`admin-raffle-events.controller.ts`](../../../be/src/modules/raffle-events/admin-raffle-events.controller.ts) — 관리자 API 는 `POST /` (생성)와 `POST /:id/draw` (추첨) 둘뿐이다

만들었다면 shared 상수 · 스키마 · 마이그레이션 · API 가 함께 움직였을 것이다. 만들지 않으므로 전부 그대로다.

### 1-4. 왜 안 만들어도 되는가 — 되돌리는 비용이 구조적으로 낮다

§0-1 의 표가 근거다. **마일리지는 DB 한 줄이 정본**이라 사고가 나도 UPDATE 한 문장이면 끝난다. 포인트였다면 소각 트랜잭션을 보내고 채굴을 기다리고 인덱서 확정까지 봐야 했을 것이다 — [S15P21A503-303](https://ssafy.atlassian.net/browse/S15P21A503-303)이 다룬 그 세계다.

그리고 환불액은 언제 계산해도 정확하다. `-312`가 `entryPrice` 를 불변으로 못 박았으므로(ADR-0008) `quantity × entryPrice` 로 역산할 수 있다.

### 1-5. `mileageBalance` 의 기록자는 계속 둘이다

| 방향 | 주체 | 멱등 장치 |
|---|---|---|
| 적립 (+) | [`indexer/handlers/mileage.ts`](../../../be/src/indexer/handlers/mileage.ts) — 정산 확정 시 베팅액 10% | `mileage_grants.betId` UNIQUE |
| 차감 (−) | [`raffle-entries.service.ts`](../../../be/src/modules/raffle-events/raffle-entries.service.ts) — 조건부 원자 감소 | `raffle_entries.requestId` UNIQUE |

환불 API 를 만들지 않으므로 **세 번째 기록자가 생기지 않는다.** ADR-0006(*"DB 의 단일 기록자는 행의 생애 구간당 하나"*)과 충돌하지 않는다. 사람이 손으로 하는 UPDATE 는 API 가 아니라 사고 대응이다.

---

## §2 완료 기준 ② — 해당 없음

*"필요하면 구현 범위를 별도 티켓으로 쪼갠다"* — **둘 다 만들지 않기로 했으므로 쪼갤 구현이 없다.** 새 티켓을 만들지 않았다.

관리자 응모 API 에 수정·삭제가 없다는 공백(§1-3)도 티켓으로 만들지 않았다. **운영자가 이벤트를 취소하지 못하게 한다는 팀 결정과 같은 방향**이기 때문이다. 그 공백은 §5-3 에 위험으로 기록한다.

---

## §3 수습 절차 — 완료 기준 ③

### 3-1. 어떤 사고가 수습 가능한가

| 사고 | 시점 | 수습 | 절차 |
|---|---|---|---|
| 사용자가 수량을 잘못 넣었다 | 추첨 전 | 가능 | 3-3 |
| 이벤트를 잘못 만들었다 (응모 0건) | 추첨 전 | 가능 | 3-4 |
| 이벤트를 잘못 만들었다 (응모 있음) | 추첨 전 | 가능 | 3-3 → 3-4 |
| 무엇이든 | **추첨 후 (`status = 'DRAWN'`)** | ❌ **불가** | — |

**추첨 후가 절대 경계다.** 당첨자 명단이 이미 그 엔트리를 가중치로 삼아 산출됐다. 엔트리를 지우면 `raffle_events.randomValue` · `formula` 로 남긴 감사 로그를 재현할 수 없게 되고, 추첨이 조작 가능한 것이 된다. **되돌리지 말고 사고를 사고대로 두고 설명한다.**

### 3-2. 🔴 먼저 알아야 할 함정 — 엔트리를 지우면 멱등키가 풀린다

취소 컬럼이 없으니 손으로 되돌릴 때 가장 자연스러운 동작은 `raffle_entries` 행 삭제인데, **`requestId` UNIQUE 도 같이 사라진다.**

```
투입(requestId=R)  → 엔트리 생성, 마일리지 −cost
수습              → 행 삭제, 마일리지 +cost, R 이 UNIQUE 에서 사라짐
클라이언트 재시도(같은 R) → 선조회가 못 찾는다 → 새 엔트리 + 재차감
```

[`raffle-entries.service.ts:84-92`](../../../be/src/modules/raffle-events/raffle-entries.service.ts#L84-L92)가 *"차감보다 먼저 멱등키를 본다"* 를 설계의 핵심으로 삼았는데, 삭제는 그 보장을 조용히 무너뜨린다. 네트워크 재시도가 늦게 도착하는 것만으로 재현된다.

→ **그 사용자의 클라이언트가 같은 요청을 재시도할 여지가 없을 때만** 지운다. 시연 중이라면 해당 화면을 닫게 하고 나서 한다.

### 3-3. 엔트리 한 건 되돌리기

**금액을 손으로 계산하지 않는다.** `raffle_events` 를 조인해 `entryPrice` 를 읽게 하면 오타로 잘못된 금액을 넣을 여지가 없다.

```sql
BEGIN;

-- ① 되돌릴 대상과 상태를 눈으로 확인한다. status 가 DRAWN 이면 여기서 멈춘다.
SELECT e.id, e."userId", e.quantity, ev.status, ev.title,
       e.quantity * ev."entryPrice" AS refund
  FROM raffle_entries e
  JOIN raffle_events ev ON ev.id = e."raffleEventId"
 WHERE e.id = :entryId;

-- ② 마일리지를 되돌린다 (entryPrice 는 불변이라 역산이 정확하다 — ADR-0008)
UPDATE users u
   SET "mileageBalance" = u."mileageBalance" + (e.quantity * ev."entryPrice")
  FROM raffle_entries e
  JOIN raffle_events ev ON ev.id = e."raffleEventId"
 WHERE e.id = :entryId AND u.id = e."userId";

-- ③ 엔트리를 지운다 (3-2 의 함정을 읽고 나서 실행한다)
DELETE FROM raffle_entries WHERE id = :entryId;

COMMIT;
```

### 3-4. 이벤트 통째 정리

FK 가 걸려 있어 **자식부터 지운다.** 순서가 틀리면 제약 위반으로 실패한다.

```sql
BEGIN;

-- ① 추첨 여부를 확인한다. DRAWN 이면 중단한다.
SELECT id, title, status FROM raffle_events WHERE id = :eventId;

-- ② 응모가 있으면 전원 마일리지를 먼저 되돌린다.
--    사용자별로 SUM 을 낸 뒤 더한다 — 이유는 아래 ⚠️ 를 반드시 읽는다.
UPDATE users u
   SET "mileageBalance" = u."mileageBalance" + s.refund
  FROM (
    SELECT e."userId", SUM(e.quantity * ev."entryPrice") AS refund
      FROM raffle_entries e
      JOIN raffle_events ev ON ev.id = e."raffleEventId"
     WHERE e."raffleEventId" = :eventId
     GROUP BY e."userId"
  ) s
 WHERE u.id = s."userId";

-- ③ 자식 → 부모 순서로 삭제
DELETE FROM raffle_winners WHERE "raffleEventId" = :eventId;
DELETE FROM raffle_entries WHERE "raffleEventId" = :eventId;
DELETE FROM raffle_prizes  WHERE "raffleEventId" = :eventId;
DELETE FROM raffle_events  WHERE id = :eventId;

COMMIT;
```

> ⚠️ **`GROUP BY` 없이 `raffle_entries` 를 그냥 조인하면 환불이 모자란다.** 같은 이벤트에 복수 투입이 허용되므로(`UNIQUE(raffleEventId, userId)` 가 없다) 한 사용자에게 엔트리가 여러 줄일 수 있는데, PostgreSQL 의 `UPDATE … FROM` 은 **대상 행을 한 번만 갱신하고 나머지 소스 행을 버린다.**
>
> 실측(§4-1): 3장 + 2장 = 500 을 차감한 사용자에게 조인 형태를 쓰면 `500 → 800` 으로 **300 만 돌아온다.** 에러도 경고도 없이 200 이 사라진다. 위 집계 형태는 `500 → 1000` 으로 정확히 복구한다.

### 3-5. 공통 주의

- **반드시 `BEGIN` … `COMMIT` 으로 감싼다.** 잔액 복구와 삭제가 따로 커밋되면 중간 상태가 남는다
- **감사 추적이 남지 않는다.** 누가 왜 고쳤는지는 사람이 따로 적어야 한다
- 대상 DB 를 확인한다. 개발은 5442, 테스트는 5443이다

---

## §4 검증 결과

### 4-1. 수습 SQL 을 실제 DB 에서 돌렸다

`db-test`(5443)에 `BEGIN … ROLLBACK` 으로 실행해 **데이터를 남기지 않고** 확인했다. 문서에 적기만 하고 돌려 보지 않은 SQL 은 사고 당일에 처음 실행되기 때문이다.

| 확인 항목 | 픽스처 | 결과 |
|---|---|---|
| 컬럼명 (`users."mileageBalance"` 등 camelCase 인용부호) | — | ✅ |
| 3-3 단건 환불 — 조인 역산이 맞는가 | 1,000 MLG · 3장 투입 | ✅ 700 → **1000** (원상 복구) |
| 3-4 FK 삭제 순서 | 같음 | ✅ winners → entries → prizes → events 로 제약 위반 없음 |
| 트랜잭션 롤백 | — | ✅ 테스트 DB 에 잔여물 없음 |

### 4-1-1. 🔴 검증 중에 문서의 결함을 잡았다 — 복수 투입 환불

3-4 ②를 처음에는 `raffle_entries` 를 그냥 조인하는 형태로 썼는데, **복수 투입 사용자에게 실행해 보니 금액이 모자랐다.**

| 픽스처: 1,000 MLG 사용자가 3장 + 2장 투입 (총 500 차감, 잔액 500) | 실행 후 잔액 |
|---|---|
| 조인 형태 (`… FROM raffle_entries e JOIN … WHERE u.id = e."userId"`) | **800** ❌ — 300 만 환불, 200 증발 |
| 집계 형태 (`… FROM (SELECT … SUM … GROUP BY "userId") s`) | **1000** ✅ |

PostgreSQL 의 `UPDATE … FROM` 은 대상 행이 여러 소스 행과 매칭되면 **한 번만 갱신하고 나머지를 버린다.** 에러도 경고도 없다. `raffle_entries` 는 `UNIQUE(raffleEventId, userId)` 를 일부러 두지 않아 복수 투입이 허용되므로 이 상황은 예외가 아니라 정상 케이스다.

문서를 집계 형태로 고쳤고, 왜 그래야 하는지를 §3-4 에 실측값과 함께 적었다. **이것이 SQL 을 실제로 돌려 본 이유다.**

### 4-2. 인용 확인

§1 의 파일·행 인용(`schema.prisma:499-500`, `statuses.ts:112`, `raffle-entries.service.ts:84-92`)을 실제 파일에서 재확인했다.

### 4-3. 기존 결정과의 정합성

- **ADR-0008**(`entryPrice` 불변) — 위배 없음. 오히려 §3 의 역산이 이 불변성에 기대고 있다
- **ADR-0006**(DB 단일 기록자) — 위배 없음. 환불 API 를 만들지 않아 `mileageBalance` 기록자가 둘로 유지된다(§1-5)

### 4-4. 실행하지 않은 검증

`pnpm lint` · `pnpm typecheck` 는 **실행 대상이 아니다.** 이 티켓의 변경은 문서 두 개뿐이고 애플리케이션 코드·스키마·마이그레이션이 0줄이다. `-312`가 같은 판단을 했다.

---

## §5 남은 위험

### 5-1. 수습이 전부 수동이라 감사 추적이 없다

시연 중 사고가 나면 사람이 DB 를 직접 만져야 하고, 그 순간의 실수는 아무 기록 없이 잔액을 바꾼다. `mileage_grants`(적립)에는 이력이 남지만 **차감과 수동 복구에는 남지 않는다** — `-312`가 원장을 두지 않기로 한 결정의 대가다.

### 5-2. 추첨 이후 사고는 수습 자체가 불가능하다

§3-1 의 경계다. 되돌릴 방법이 없으므로 **추첨 실행 전에 이벤트와 응모 상태를 한 번 확인하는 것**이 유일한 예방책이다.

### 5-3. 관리자 운영 API 공백은 이 티켓이 닫지 않는다

관리자 응모 API 에 이벤트 **수정·삭제가 없다**(§1-3). 잘못 만든 이벤트를 정리할 정상 경로가 없어서 §3-4 의 수동 SQL 이 유일한 수단이다. 팀 결정과 같은 방향이라 티켓을 만들지 않았고, **그래서 이 공백이 기록된 곳은 이 문서뿐이다.** 나중에 관리자 운영 기능이 논의되면 여기서 출발하면 된다.

### 5-4. 이 결정은 프로토타입 전제 위에 있다

실사용자가 있는 서비스라면 "환불 요청을 받을 창구가 없다"가 그 자체로 문제다. 지금은 시연 범위이고 마일리지가 결제 재화가 아니라 참여 보상이라 성립하는 판단이다.
