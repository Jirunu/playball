# [S15P21A503-352] 잔액·예약 원장 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `BAL-01~13` |
| **감사 대상** | `be/src/balance/ledger.ts` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

# 잔액·예약 원장(`be/src/balance/ledger.ts`) 전수 감사 (develop 6b17096)

정본 4종(ADR-0009 · -354 정책 · -355 · -358) + `be/src` 전수 grep + `be/test/balance-ledger.integration-spec.ts`(617줄) + 마이그레이션 SQL 대조. `ledger.ts`는 `27504c2` 한 커밋으로 들어왔고 이후 수정 없음.

## A. 발견 사항

### [BAL-01] 🔴 `consumeReservation('BET')`이 `reservedSoft`를 사용자 집계에서 빼지 않고 베팅 행에서만 지운다 — I4 영구 붕괴
- 위치: `be/src/balance/ledger.ts:432-444`
- 문제: Soft에 걸친 베팅(`reservedSoft > 0`)이 온체인 확정되면 raw 문장이 **Hard 두 칸만** 줄이고 `users.softReserved`는 손대지 않는데, 바로 다음 Prisma update가 **베팅 행의 `reservedSoft`를 0으로 지운다.** 그 순간부터 `users.softReserved`는 어떤 베팅 행에도 대응하지 않는 잉여값으로 **영원히 남는다.** I4(`softReserved = Σ 미결 bets.reservedSoft`) 붕괴 → 가용 베팅액이 조용히 감소.
- **자가 회복도 막힌다**: `clawbackSoft`는 `softReserved > softBalance`를 지우려고 `reservedSoft > 0`인 QUEUED 베팅을 찾는데 잉여분에 대응하는 베팅이 없어 `if (!victim) break;`(`:293`)로 **조용히 포기** → I1도 회복 안 됨.
- 도달 경로: 릴레이어는 `reservedSoft: 0`만 싣지만(`relayer.service.ts:405,471`) 그 필터는 코드 주석·-355 문서가 명시하듯 *"컨트랙트 방어를 대체하는 것이 아니라 가스를 아끼는 최적화"*. 정책 §3-4가 **사용자의 컨트랙트 직접 호출을 차단 불가능한 실재 한계**로 못 박았고, 그 경우 `handleBetConfirmed`가 `status === QUEUED`인 Soft 베팅을 그대로 확정(`bet.ts:162-180`). **확정 핸들러에도 원장에도 `reservedSoft > 0` 경고가 없다.**
- 근거:
```ts
// ledger.ts:432-444
if (kind === 'BET') {
  await tx.$executeRaw`
    UPDATE "users" u
       SET "hardBalance"  = u."hardBalance"  - b."reservedHard",
           "hardReserved" = u."hardReserved" - b."reservedHard"
      FROM "bets" b WHERE b."id" = ${id} AND u."id" = b."userId"`;
  await tx.bet.update({ where: { id }, data: { reservedSoft: 0n, reservedHard: 0n } });
```
비교: `releaseReservation`은 같은 자리에서 두 칸 모두 줄인다(`:488-494`) — `SET "hardReserved" = ..., "softReserved" = u."softReserved" - b."reservedSoft"`.
- 영향: `users.softReserved`, `availableForBet`(= `GET /me`·베팅 접수 응답의 `pointBalance`), `clawbackSoft`, I1·I4·I8·I9.
- 수정: BET 분기 raw에 `"softReserved" = u."softReserved" - b."reservedSoft"` 추가(잔액을 줄일지는 별도 판단 — Soft는 체인에 없어 `softBalance`를 줄이면 I3 붕괴). 이 상황 자체를 `logger.error`로 남기는 것이 §3-4의 "대사 경고". 최소안: `indexer/handlers/bet.ts`에서 확정 전 `reservedSoft > 0` 경고.
- 확인: 코드로 확인(문장 부재). 도달 경로는 정책 §3-4 시나리오 근거 **추정**(온체인 직접 호출 미재현).

### [BAL-02] 🟠 `grantSoft`가 멱등이 아닌데 계약 문서에 경고가 없다 — 두 번 부르면 I3 영구 붕괴
- 위치: `ledger.ts:142-173`
- `softBalance += amount`는 누적, `softGranted = amount`는 **덮어쓰기**. 재시도·재시작으로 같은 `chargeId`에 두 번 → soft 2배, softGranted 1배 → I3 붕괴. 잉여 Soft는 `clawbackSoft`가 `softGranted`만큼만 회수하므로 **영원히 회수 안 됨** → 결제 안 한 금액으로 베팅 가능.
- `confirmToHard`는 같은 성질을 갖고 그 사실을 명시(`:201-202` "⚠️ 이 함수 자체는 멱등이 아니다 … 중복 방지는 호출자의 상태 전이가 맡는다"). **`grantSoft`엔 그 문장이 없다** → 356 담당자가 조건부 상태 전이 없이 부를 수 있다. -354 §7-1 계약표도 멱등 요구를 해제·재배정에만 붙였다.
- 현재 호출자 없음(`grep grantSoft(` → `ledger.ts` + 통합 스펙뿐). 미착수 티켓 356.
- 수정: JSDoc에 비멱등 경고 + `AND "softGranted" = 0` 성격 가드. 문서는 -354 §7-1 표에 멱등 여부 열.

### [BAL-03] 🟠 `confirmToHard`·`clawbackSoft`의 raw가 `chargeId`↔`userId` 소유 관계를 검사하지 않고 갱신 행 수도 안 본다
- 위치: `ledger.ts:215-226`, `:261-271`
- `WHERE c."id" = ${chargeId} AND u."id" = ${userId}` — **`c."userId" = u."id"`가 없다.** 짝이 안 맞는 쌍을 넘기면 **남의 충전 `softGranted`만큼 이 사용자 Soft가 깎이거나 는다.** `$executeRaw` 반환 행 수도 미검사 → 0건이어도 다음 줄이 `softGranted = 0`을 써버려 **잔액 미반영 + 추적값 소멸** → I3 붕괴.
- 같은 파일의 `consumeReservation`·`releaseReservation`은 정확히 이를 피해 `u."id" = b."userId"`로 **사용자를 행에서 유도**(`:447-453`). **두 그룹 방식이 갈린다.**
- 현재 유일 호출자 `mint-finality.service.ts:229`는 같은 행에서 `row.userId, row.id`를 꺼내 도달 안 함. **359(충전 실패 회수)가 `clawbackSoft`를 붙일 때 노출.**
- 수정: 두 문장에 `AND c."userId" = u."id"` + 반환 0이면 알림(현 시그니처 `Promise<void>`라 계약 변경 수반).

### [BAL-04] 🟠 `expireStaleBets`의 조건부 재검사에 `deadline`이 빠져 방금 재활용된 베팅을 `DEADLINE_EXPIRED`로 죽일 수 있다
- 위치: `be/src/relayer/relayer.service.ts:288-312`
- 후보 선정은 `deadline: { lte: expiryThreshold }`인데 쓰기 `where`는 `{ id, status:'QUEUED', batchId: null }`뿐. 선정(트랜잭션 밖)과 건별 트랜잭션 사이에 ① 온체인 거절로 REJECTED ② `insertOrRecycleBet`로 **먼 미래 deadline을 달고 다시 QUEUED** 가 되면 조건부 갱신이 통과해 **갓 접수된 베팅이 만료 거절**. 사용자는 201 받은 직후 베팅이 사라진 것을 본다.
- 잔액은 안 어긋남(같은 트랜잭션의 `releaseReservation`이 새 예약을 정확히 되돌림). 깨지는 건 접수 결과 정합성. **재활용(-315) 전에는 없던 창.**
- 수정: `where`에 `deadline: { lte: expiryThreshold }` 한 줄 추가.
- 확인: 파일로 확인, 레이스 미재현(**추정** — 세 단계가 겹쳐야 해 빈도 낮음).

### [BAL-05] 🟡 `claim.ts`가 `hardBalance`를 직접 쓴다 — ADR-0009 · 정책 §3-4 "네 칸을 쓰는 코드는 공용 모듈 하나뿐" 위반
- 위치: `be/src/indexer/handlers/claim.ts:142-145`
- ADR-0009 §결과: *"잔액 갱신 지점이 열한 곳으로 늘고 **전부 공용 모듈을 경유해야 한다.** 하나라도 직접 컬럼을 건드리면 불변식이 깨지고, 그 위반은 조용하다."* 정책 §3-4 검증 절차는 *"전수 검색 결과가 공용 모듈 + 마이그레이션 + 테스트뿐인가"* — 지금 그 검색이 `claim.ts:144`를 잡는다. **원장에 Hard 증액 함수가 없다.**
- 동작 자체는 옳다(뒤에 `rebalanceReservations` 호출). 문제는 ① 검증 절차가 실패 상태로 남고 ② `.dependency-cruiser.cjs`의 `balance-must-stay-leaf`는 `from: '^src/balance/'` **한 방향만** 봐서 구조적 탐지 불가 ③ Hard 증액 지점이 늘면 패턴 복제.
- -355 결과 문서 §2-2는 이 직접 쓰기를 의도된 것으로 기록 → **ADR/§3-4와 그 문서 사이 정본 충돌.**
- 수정: `ledger.ts`에 `creditHard(tx, userId, amount)` 추가 후 `claim.ts`가 호출. 문서만 맞추려면 ADR-0009 또는 -354 §3-4에 예외 명시 — **둘 중 하나는 골라야 한다.**

### [BAL-06] 🟡 거절 행 재활용이 `bets` 예약 두 칸을 원장 밖에서 0으로 덮는다 — 주석의 근거가 READ COMMITTED에서 성립하지 않는다
- 위치: `be/src/modules/bets/bets.service.ts:573-580`
- 이 쓰기는 **사용자 집계를 함께 줄이지 않는다.** 그 시점 베팅 행 예약이 0이 아니면 `users.*Reserved`가 부풀어 영구 잔류(BAL-01과 같은 모양).
- **실제 위험 전수 확인**: REJECTED로 만드는 코드는 셋뿐(`indexer/handlers/bet.ts:232`, `relayer.service.ts:308`, `ledger.ts:297`) — **셋 다 같은 트랜잭션에서 `releaseReservation` 호출.** 따라서 커밋된 상태에 "REJECTED인데 예약 남은 행"은 존재 불가. 주석이 든 근거(*"해제와 재활용이 경쟁하면 예약이 남은 행을 덮어쓸 수 있다"*)도 성립 안 함: READ COMMITTED에서 선조회가 REJECTED를 봤다면 해제도 이미 커밋됐고, QUEUED를 봤다면 `create` 분기로 가서 P2002.
- 즉 **무해하지만 유일하게 하는 일이 다른 결함(예약 남은 REJECTED 행)을 조용히 삼키는 것.** 그런 행이 생기면 알람 대신 집계 부풀림이 된다.
- 수정: 두 줄을 지우고 주석을 실제 성질로 교체하는 쪽이 **최소 변경이면서 결함을 가리지 않는다.**
- 확인: 파일로 확인(세 경로 전수). 격리 수준은 기본 READ COMMITTED 기준 **추정**(`isolationLevel` 미지정 확인).

### [BAL-07] 🟡 `reserveForBet`은 두 번 부르면 이중 예약, 베팅 행이 없으면 예약을 걸어 놓고 "잔액 부족"으로 답한다
- 위치: `ledger.ts:346-374`
- ① **비멱등**: `moved`는 집계를 `+=`로 누적, `tagged`는 베팅 행에 `SET`(덮어쓰기). 같은 `betId` 두 번 → 집계 2배·행 1배 → I4·I5 영구 붕괴. `reserveForWithdraw`도 같다(`:407-410`). **원장 상단 문서는 해제의 멱등만 말하고 생성의 비멱등은 어디에도 없다.**
- ② **부분 성공을 실패로 보고**: PostgreSQL은 데이터 변경 CTE를 결과 소비 여부와 무관하게 실행. `betId`가 없거나 남의 것이면 `tagged` 0건 → 최종 SELECT 빈 결과 → `INSUFFICIENT_BALANCE` 반환하는데 **`moved`의 집계 증가는 이미 일어난 뒤**. 지금은 `bets.service.ts:466-472`가 곧바로 예외를 던져 롤백되므로 무해하나 **이 안전성이 함수가 아니라 호출자의 롤백에 의존**하고 계약 문서에 그 전제가 없다. 덤으로 잘못된 오류 코드(422).
- ③ `tagged`가 `WHERE b."id" = ${betId}`뿐, `b."userId"` 미검사(BAL-03과 같은 종류).
- 수정: `tagged`에 `AND b."userId" = ${userId}` + JSDoc에 "멱등 아님, 실패 시 호출자가 롤백해야 함" 명시(`reserveForWithdraw`도).
- 확인: 파일로 확인. CTE 의미론은 PostgreSQL 규약 기준 **추정**(실 DB 미재현). Prisma 대화형 트랜잭션은 자동 재시도 안 함(확인).

### [BAL-08] 🟡 `reserveForBet`에 가용 Hard 음수 방어가 없다 — 정책 §10-4가 예고한 상태에서 예약이 음수
- 위치: `ledger.ts:348-351`
- `LEAST(${amount}, "hardBalance" - "hardReserved")`에 하한 클램프 없음. 정책 §10-4가 *"`hardBalance`가 음수가 되는 경우의 처방이 없다"*로 인정한 상태(깊은 재조직 후 `hard = −1000`)에서 `h < 0`, `s = amount − h > amount`. `moved`의 유일한 가드는 `l.s <= l.avail_soft`라 **Hard 쪽은 무조건 통과** → `hardReserved`가 **감소**하며 베팅 행에 음수 `reservedHard` 박힘 → I2 위반이 표면상 가려지고 이후 재배정이 그 음수를 사용.
- 수정: `GREATEST(0, LEAST(...))` — 한 글자 수준, 정상 경로 무변화.

### [BAL-09] 🟡 `grantSoft`의 미확정 건수 상한이 **자기 자신을 포함해 센다** — 실효 상한이 1 작다
- 위치: `ledger.ts:154-157`
- 충전 행은 `point-transactions.service.ts:247`에서 **PAID로 먼저 생성된 뒤** 민팅이 나간다. 356이 그 뒤 `grantSoft`를 부르면 `COUNT(*)`에 자기 자신 포함 → `count < pendingMax`이므로 **허용 PAID 건수는 `pendingMax − 1`**. 정책 §5-3은 `SOFT_PENDING_MAX_COUNT`를 "미확정 충전 건수 상한"으로 정의 → 5를 넣으면 5건이 허용돼야 한다.
- 통합 스펙은 이 경계를 **구분 못 함**(`pendingMax: 1`에 PAID 2건이라 어느 해석에서도 거절, `:598-606`).
- 수정: 서브쿼리에 `AND "id" <> ${chargeId}`를 넣거나 계약을 "행 생성 전에 부른다"로 못 박거나 — **해석이 둘이라 고르지 않고 남긴다.** 어느 쪽이든 `pendingMax: 2` + PAID 2건 테스트 필요.

### [BAL-10] 🟡 `rebalanceReservations`는 read-modify-write인데 "호출자가 `users` 행 잠금을 쥐고 있어야 한다"는 전제가 문서에 없다
- 위치: `ledger.ts:551-601`
- **이 함수만 판정과 갱신이 한 문장이 아니다.** `findUniqueOrThrow`로 세 칸을 읽고(잠금 없음) → `movable` 계산 → 베팅별 update → `user.update`로 집계 이동. 두 트랜잭션이 겹치면 같은 `movable`을 계산해 **합쳐서 가용 Hard 초과** → I2 위반.
- 지금은 우연히 안전 — 전 호출자가 부르기 **전에** `users` 행을 갱신해 잠금을 쥔다: `confirmToHard`(raw UPDATE users), `releaseReservation`(raw UPDATE users), `claim.ts:140`(`tx.user.update`). 그러나 -354 §7-1은 부르는 쪽을 *"가용 Hard가 느는 모든 지점"*으로만 규정했고 JSDoc(`:522-549`)도 잠금 전제를 말하지 않는다. **356/359가 잠금 없이 부르면 그날 깨진다.** 원장 상단이 "판정과 갱신이 한 문장이어야 한다"를 설계 원칙으로 선언한 것과도 어긋남.
- 수정: `SELECT ... FOR UPDATE`로 바꾸거나 **최소한 JSDoc에 잠금 전제 명시**(후자가 최소 변경).

### [BAL-11] 🔵 `confirmToHard`의 `@param amount` 계약과 유일한 호출자가 어긋난다
- `ledger.ts:207`("체인 로그가 말한 민팅액. **원장 줄의 amount가 아니라 실제 이동한 값**") ↔ `mint-finality.service.ts:229`(`row.amount`).
- 실제로는 `transfer.ts:180-190`이 해시 매칭 시 금액 불일치면 연결 안 하고 FIFO는 `amount: args.value`로 매칭 → **두 값이 같음이 보장.** 동작은 옳고 문서가 어긋남. 그 보장이 어디서 오는지가 원장에 없어 매칭 조건이 느슨해지면 I6이 조용히 깨진다.

### [BAL-12] 🔵 불변식 테스트의 네 구멍
통합 스펙은 매우 촘촘(`expectInvariants`가 매 시나리오 끝에서 I1~I5·I8·I9 전수 검사). 그러나:
1. **둘 다 통과해야 하는 동시 예약**이 없다(현재는 8000+8000 vs 10000로 하나만 통과) → `FOR UPDATE`+EPQ가 **lost update 없이 두 예약을 정확히 누적하는지** 미확인. -355 §4-5가 "정책 A에 B를 더했다"고 기록한 장치의 핵심 성질.
2. **`reservedSoft > 0`인 베팅의 `consumeReservation`** 없음(BAL-01이 여기서 잡혔을 것).
3. **예약 생성 2회**(멱등 반대편) 없음 — `describe('멱등')`은 해제·소비·재배정만.
4. **`pendingMax` 경계** 구분 불가(BAL-09).

### [BAL-13] 🔵 I1·I2를 지키는 DB 제약 없음 — 마이그레이션 자기검증은 1회성
- `migrations/20260908070142_soft_hard_balance/migration.sql:96-146`이 이관 시점에 I1·I2·I4·I5를 검사하고 어긋나면 `RAISE EXCEPTION`(품질 높음). 그러나 **런타임 제약은 남지 않는다** — ADR-0009가 인정한 "그 위반은 조용하다"가 유지.
- 트레이드오프 실재: `CHECK ("hardReserved" BETWEEN 0 AND "hardBalance")`를 넣으면 정책 §10-4의 **재조직 후 음수 hardBalance**에서 인덱서 트랜잭션이 통째로 실패. → **권고가 아니라 선택지로 남김.** (a) CHECK 즉시 실패 (b) 363 대사에서 주기 스캔+경고 — **(b)가 정책 §2-1 취지에 더 가깝다.**

## B. 확인했으나 문제 없음 (핵심)
| 대상 | 결과 |
|---|---|
| `$executeRaw` 컬럼명 | 8개 문장 전부 스키마 일치. `@map` 없어 DB도 camelCase(`schema.prisma:95-101,342-343,442-445` 대조) |
| SQL 인젝션 | 전부 태그드 템플릿. 문자열 연결·`$executeRawUnsafe` 없음 |
| BigInt 바인딩 | 금액은 `bigint`로, 반환은 `::text` 후 `BigInt(...)`(`:369,379-380`). number 좁힘 없음 |
| raw 격리 | `grep executeRaw\|queryRaw be/src` → `ledger.ts` 8곳 + `health.controller.ts:34`(SELECT 1)뿐 |
| leaf 규칙 | import는 `@app/shared`·`type {Prisma}`뿐(`:72-73`). ConfigService 안 받음. **전 8함수가 `tx`를 첫 인자로 받고 자기 트랜잭션 안 엶** |
| 호출부 트랜잭션 | 9곳 전수 — 전부 `$transaction` 안이거나 틱 단위 `tx` 전달. **전역 prisma 호출 없음** |
| **예약 해제가 전부 재배정으로 끝나는가**(ADR 경고) | ✅ 전수 통과. `releaseReservation`이 항상 `rebalanceReservations` 호출(`:518`), 해제 호출자 4곳(`bet.ts:245`·`relayer.service.ts:320`·`withdrawals.service.ts:629`·`ledger.ts:299`) 전부 경유. 증가 지점 2곳도 호출. **§3-2 트리거 표 누락 없음** |
| 재배정 정렬 | `orderBy: {deadline:'asc'}`(`:567`) — §3-2 "가장 먼저 죽을 베팅부터"와 릴레이어 만료 판정이 같은 값. 회수의 `createdAt desc`(`:288`)와 다른 것도 각주대로 의도. 동률 시 PK 타이브레이크 없어 **완전 결정적은 아님** |
| Soft→Hard 합 보존(I6) | `soft -= c.softGranted`와 `hard += amount`가 **한 문장**. `softGranted` 증가 전용 경로 없음. `mint-finality.service.ts:219-231`의 조건부 갱신이 중복 반영 차단 |
| 해제 멱등 | SQL 수준 확인 — 두 번째는 이미 0인 값을 빼 무변화. 통합 스펙 검증(`:468-487`) |
| `clawbackSoft` 대상 조건 | `status: QUEUED, reservedSoft: {gt: 0n}`(`:287`) — 정책 §3-3 요구 그대로. 릴레이어의 `reservedSoft: 0`과 배타적이라 전송 중 건 미취소 |
| 거절 3경로 원자성 | 셋 다 같은 트랜잭션에서 해제(전수 grep) |
| `pointBalance` 잔재 | `be/src`에 옛 **컬럼** 참조 0건. 남은 건 전부 **API 응답 필드명**(`my-profile.response.dto.ts:59`, `create-bet.response.dto.ts:83`)이고 값은 `availableForBet(user)`로 계산(`users.service.ts:70`, `bets.service.ts:481`) — ADR "그 필드는 지금도 가용 베팅액"과 일치 |
| 마이그레이션 순서 | ① 추가 → ② 백필 → ③ 자기검증 → ④ `pointBalance` DROP. `hardBalance := pointBalance + 미결예약` 공식이 §6-2와 일치. `rollback.sql`도 있음 |

## C. 다른 영역에 넘길 의심점
1. **인출 복구가 COMPLETED를 FAILED로 덮을 수 있다** — `withdrawals.service.ts:620-628`의 `restore()`가 **상태 조건 없이** `status: FAILED`. 후보 선정(`:396-412`) 뒤 `handleWithdrawn`이 COMPLETED로 넘겨도 복구가 덮는다. 잔액은 무해(예약 이미 0)하나 상태가 사실과 반대. → 인출 담당
2. **`handleWithdrawn`이 `marked.count === 0`이면 `consumeReservation` 없이 반환**(`withdraw.ts:105-116`). 복구가 먼저 FAILED+해제한 뒤 소각 로그가 오면 **`hardBalance`가 영원히 차감 안 됨** → I7 영구 위반. `isNonceUsed` 무오탐 전제에 전적 의존. → 인출·대사(363)
3. **`GET /api/v1/me/balance` 부재**(`users.service.ts:69` 주석이 356 배정). 정책 §10-3이 *"인출 가능액을 함께 안 보여주면 화면이 사용자를 오해시킨다"*를 🔴로 표시. → 356·362
4. **정책 §10의 정정 6건이 "이정태 확인 대기 중"** — 특히 §10-2(전환 지점이 `transfer.ts`가 아니라 별도 스케줄러)는 코드가 이미 그렇게 됐는데 §2-2 본문 첫 행은 옛 서술. 정본과 코드가 갈림. → -354 소유자
5. **`hardBalance` 음수 처방 부재**(§10-4). BAL-08은 2차 전파만 막음. 근본은 363 대사·되돌림.

## D. 잔액 6칸을 건드리는 코드 전수표 (쓰기만)
**users 4칸**: `ledger.ts` — `:151`(grantSoft soft+), `:217-218`(confirmToHard soft− hard+), `:263`(clawbackSoft soft−), `:357-358`(reserveForBet hardRes+ softRes+), `:400`(reserveForWithdraw hardRes+), `:435-436`(consumeReservation BET hard− hardRes−), `:449-450`(WITHDRAW 동), `:490-491`(releaseReservation BET hardRes− softRes−), `:508`(WITHDRAW hardRes−), `:594-595`(rebalance softRes− hardRes+) / **🔴 `indexer/handlers/claim.ts:144` hardBalance += (직접 접근 — BAL-05)** / 마이그레이션 백필(허용)
**bets 2칸**: `ledger.ts:364`(reserveForBet 덮어쓰기), `:441-442`(consumeReservation := 0 — **BAL-01**), `:496-497`(release := 0), `:580-583`(rebalance ±) / **🔴 `modules/bets/bets.service.ts:579-580` := 0 (직접 접근 — BAL-06)** / 백필
**point_transactions 2칸**: `ledger.ts:169`(softGranted := — BAL-02), `:225`(:=0), `:270`(:=0), `:409`(reservedHard :=), `:456`(:=0), `:514`(:=0) / 백필
**결론**: 직접 접근 2곳. 정책 §3-4 검증 절차 *"전수 검색 결과가 공용 모듈 + 마이그레이션 + 테스트뿐인가"* → **현재 통과 못 함.**

## E. 불변식 대조표
| 불변식 | 지키는 문장 | 깨질 경로 | 테스트 |
|---|---|---|---|
| **I1** `0 ≤ softReserved ≤ softBalance` | `reserveForBet`의 `l.s <= l.avail_soft`(`:360`) 상한; 하한은 해제가 정확히 `b.reservedSoft`만 빼서 유지 | **BAL-01**(집계 미감소로 상한 붕괴 + `!victim break`로 회복 실패) | ✅ `expectInvariants:230-233` — BAL-01 시나리오 없음 |
| **I2** `0 ≤ hardReserved ≤ hardBalance` | `reserveForWithdraw`의 `AND hardReserved + amount <= hardBalance`(`:402`); `reserveForBet`은 `LEAST`만(**WHERE 가드 없음**) | **BAL-08**(음수 hard) · **BAL-10**(동시 재배정) | ✅ 상하한 검사. 동시 재배정·음수 케이스 없음 |
| **I3** `softBalance = Σ softGranted` | grant(+/set)·confirm(−/0)·clawback(−/0)이 쌍으로 | **BAL-02**(2회) · **BAL-03**(불일치 시 잔액 그대로인데 softGranted만 0) | ✅ `:236` |
| **I4** `softReserved = Σ 미결 bets.reservedSoft` | `reserveForBet`의 moved+tagged 한 문장; 해제의 `softReserved -=` + 행 0화 한 트랜잭션 | 🔴 **BAL-01 직접 붕괴** · BAL-06 · BAL-07 | ✅ `:239` — **깨는 경로 실행 케이스 없음** |
| **I5** `hardReserved = Σ 미결 bets + Σ 미결 WITHDRAW` | 위 + 인출 3함수 | BAL-07 · BAL-10 | ✅ `:240-243` + 경합 케이스(`:443-465`) |
| **I6** 민팅 확정이 `soft+hard` 불변 | `confirmToHard` 단일 문장 — **`softGranted == amount`일 때만 보존**(그 등식은 `transfer.ts:180-190` 매칭이 보장) | **BAL-11**(계약 불일치 → 매칭 느슨해지면 붕괴) | ⚠️ `expectInvariants`는 **안 봄**(두 시점 비교 필요). §8-1 시나리오(`:266-334`)가 대신 |
| **I7** `hardBalance = balanceOf` | 원장 밖 | C-2 · **BAL-01** | ❌ 없음(체인 필요) |
| **I8** 가용액 ≥ 0 | I1·I2의 따름정리 | I1·I2 깨지는 모든 경로 | ✅ `:246-247` |
| **I9** `softReserved > 0 → hardReserved = hardBalance` | 재배정 호출 3곳(`:518`·`:228`·`claim.ts:149`) — **해제 경로 전수 통과** | **BAL-01**(잉여 softReserved는 재배정으로 흡수 안 됨 → I9 영구 거짓) | ✅ `:251-253` |

## F. 예약 생애 타임라인 (`soft/hard/softRes/hardRes` + `bet(soft/hard)`)
```
① 결제 검증 (grantSoft) — 호출자 없음(356 미착수). 🔵 오늘 프로덕션은 이 단계를 건너뛴다
   → 접수는 항상 전액 Hard 예약이 된다
   soft +A ; point_transactions.softGranted := A

② 베팅 접수 (reserveForBet)  [한 트랜잭션]
   재활용이면 bet.reservedSoft/Hard := 0 (← BAL-06)
   h = LEAST(amount, hard − hardRes) ; s = amount − h   (Hard 가드 없음 ← BAL-08)
   가드: s ≤ soft − softRes
   softRes +s ; hardRes +h ; bet(s/h)      SELECT…FOR UPDATE로 배정까지 직렬화

③-a 배치 전송 — reservedSoft = 0인 건만. 6칸 무변화, batchId만
③-b 민팅 확정 (confirmToHard) [한 트랜잭션] — PAID→COMPLETED 조건부 통과 후에만
   soft −G ; hard +A   (G == A를 transfer.ts가 보장) ; softGranted := 0 → rebalance
③-c 재배정 — X = min(softRes, hard − hardRes), deadline 오름차순
   softRes −X ; hardRes +X ; bet(−δ/+δ)    잔액 두 칸 불변

④-확정 (consumeReservation)
   hard −b.reservedHard ; hardRes −b.reservedHard ; bet(0/0)
   🔴 softRes는 안 줄고 bet.reservedSoft만 0 ← BAL-01
④-거절/만료/회수 → releaseReservation (셋 다 같은 트랜잭션)
   softRes −b.reservedSoft ; hardRes −b.reservedHard ; bet(0/0)
   잔액 불변 — "환불"이 아니라 "해제". 끝에서 반드시 rebalance ← ADR 경고 지점, 전수 통과

⑤ 재활용(-315) — REJECTED 행을 제자리에서 QUEUED로. bet 예약 := 0 (집계는 안 줌 ← BAL-06)
   ④에서 이미 0이라 오늘은 무해. 곧바로 ②가 새 값을 채움
   ⚠️ 이 사이에 만료 스케줄러 조건부 갱신이 끼면 갓 접수된 베팅이 죽는다 ← BAL-04

[인출] 접수: hardRes +amount, ptx.reservedHard := amount (Soft 미사용)
       확정: hard −, hardRes −, ptx := 0     실패·복구: hardRes −, ptx := 0, 재배정
```
