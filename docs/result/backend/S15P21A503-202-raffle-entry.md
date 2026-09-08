# [S15P21A503-202] 응모 투입 API 구현 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-202](https://ssafy.atlassian.net/browse/S15P21A503-202) — `[BE] 응모 투입 API 구현` |
| **구현 스토리** | `implements` [S15P21A503-145](https://ssafy.atlassian.net/browse/S15P21A503-145) `Slice 2.3.1` · [S15P21A503-146](https://ssafy.atlassian.net/browse/S15P21A503-146) `Slice 2.3.2` |
| **브랜치** | `feature/S15P21A503-202-raffle-entry` |
| **계획서** | [S15P21A503-202-raffle-entry.md](../../plan/backend/S15P21A503-202-raffle-entry.md) |
| **결과** | `POST /raffle-events/:id/entries` 신설. 마일리지가 실제로 줄어드는 첫 경로라 **이중 차감과 경합**을 막는 데 설계가 집중됐다. |

---

## 0. 개념 정리

### 이 API 가 지켜야 하는 두 가지

**① 이중 차감 금지.** 화면이 요청을 보냈는데 응답을 못 받으면(네트워크 끊김) 재시도한다. 서버가 그것을 **새 투입**으로 처리하면 사용자 마일리지가 두 번 빠진다.

**② 경합에서 잔액이 음수가 되지 않기.** 같은 사용자가 동시에 두 번 보내면, 잔액을 읽고 → 비교하고 → 쓰는 사이에 다른 요청이 끼어들어 **둘 다 통과**할 수 있다.

### 멱등키(`requestId`)가 ①을 푼다

클라이언트가 UUID 를 만들어 보내고, **재시도할 때 같은 값을 다시 보낸다.** 서버는 그 값으로 앞선 투입을 알아본다.

```
1차 요청 ─────► [차감 + 적립]  ──╳ 응답 유실
재시도(같은 키) ─► [앞선 결과 그대로 반환]   ← 차감 없음
```

### 조건부 UPDATE 가 ②를 푼다

판정과 차감을 **한 문장**으로 만들면 DB 가 행을 잠가 직렬화한다.

```sql
UPDATE users SET mileageBalance = mileageBalance - :cost
WHERE id = :userId AND mileageBalance >= :cost      -- 조건이 여기 있다
```

갱신된 행이 0개면 잔액이 모자랐던 것이다.

---

## 1. 무엇이 어디에 생겼나 (구조)

```
be/src/modules/raffle-events/
├── raffle-entries.controller.ts         [NEW]    POST /raffle-events/:id/entries
├── raffle-entries.service.ts            [NEW]    createEntry()
├── raffle-entries.service.spec.ts       [NEW]    단위 14건
├── raffle-events.module.ts              [MODIFY] 컨트롤러·서비스 등록
└── dto/
    ├── create-raffle-entry.request.dto.ts   [NEW] requestId(UUID) · quantity
    └── create-raffle-entry.response.dto.ts  [NEW]

be/test/raffle-entry.e2e-spec.ts         [NEW]    e2e 16건
```

**서비스를 나눴다.** `raffle-events.service.ts` 는 이미 등록·목록·상세 3개를 갖고 있고, 투입은 성격이 다르다(쓰기·트랜잭션·잔액). 한 파일에 얹으면 400줄을 넘긴다.

**컨트롤러가 셋이 됐고 인가 요구가 각자 다르다.**

| 컨트롤러 | 인가 |
|---|---|
| `AdminRaffleEventsController` | `AdminGuard` |
| `RaffleEventsController` | `@OptionalAuth()` |
| `RaffleEntriesController` | **기본값(인증 필수)** — 데코레이터를 안 붙이는 것이 곧 인증 요구다 |

### 요청·응답

```
POST /api/v1/raffle-events/12/entries      Authorization: Bearer <USER>
{ "requestId": "f47ac10b-...", "quantity": 3 }
                                        ↓ 201
{ "success": true,
  "data": { "id": "31", "raffleEventId": "12", "quantity": 3,
            "spentMileage": "300",
            "myMileageBalance": "700",     ← 차감 직후 최신 잔액
            "myEntries": 5,                ← 이 이벤트 누적
            "createdAt": "..." } }
```

---

## 2. 파일별로 무엇을 왜 (코드)

### 2-1. 처리 순서가 곧 설계다

```
① 이벤트 조회        없으면 404
② 시각 판정          opensAt <= now < closesAt 아니면 409
③ 멱등 선조회        requestId 로 찾는다 ← 차감보다 앞
④ $transaction
     a. 조건부 차감   count === 0 → 422
     b. 엔트리 INSERT P2002 → 409
⑤ 잔액·누적 읽어 응답
```

**③이 ④보다 앞에 있는 것이 핵심이다.** 순서를 뒤집으면 이런 일이 난다.

> 사용자가 잔액을 전부 써서 투입에 성공했다 → 응답이 유실됐다 → 화면이 재시도한다
> → 차감이 먼저 돌면 **잔액이 0이라 422 가 터진다.** 실제로는 이미 성공한 요청인데.

단위·e2e 양쪽에 이 상황을 재현하는 검사를 뒀다(`잔액이 0 이어도 재시도가 성공한다`).

### 2-2. 멱등 재생에는 **검증**이 붙는다

같은 키로 **다른 내용**이 오면 재시도가 아니다.

```ts
const same =
  entry.userId === userId &&
  entry.raffleEventId === eventId &&
  entry.quantity === quantity;

if (!same) throw <409 CONFLICT>;
```

남의 `requestId` 를 주워 쓰면 그 사람의 투입 기록이 응답으로 새어 나가고, 같은 키로 수량을 바꿔 보내면 **적게 차감하고 많이 넣는** 길이 열린다. 셋을 다 대조해야 막힌다.

### 2-3. 조건부 차감 — `where` 에 조건이 있다

```ts
const deducted = await tx.user.updateMany({
  where: { id: userId, mileageBalance: { gte: cost } },
  data: { mileageBalance: { decrement: cost } },
});
if (deducted.count === 0) throw <422 잔액 부족>;
```

`findUnique` 로 읽고 `if (balance < cost)` 로 비교한 뒤 `update` 하면, 동시 요청 둘이 **같은 잔액을 읽어 둘 다 통과**한다. 단위 스펙이 `where` 에 `gte` 가 실제로 실리는지를 잠근다.

`updateMany` 는 갱신 행 수만 주므로 잔액은 뒤에서 다시 읽는다.

### 2-4. 시각 판정에 `status` 를 쓰지 않는다

```ts
if (event.status === DRAWN)               → 409  (추첨 끝남)
if (now < event.opensAt)                  → 409  (시작 전)
if (now >= event.closesAt)                → 409  (마감)
```

마감 잡을 두지 않기로 해서 **`CLOSED` 는 저장되지 않는 파생 전용 값**이다. `status === 'CLOSED'` 로 판정하면 **영원히 거짓**이라 마감된 이벤트에 투입이 들어간다.

`DRAWN` 은 다르다 — 실제로 저장되는 값이라 상태로 본다.

### 2-5. 에러 코드를 새로 만들지 않았다

| 상황 | 코드 | 근거 |
|---|---|---|
| 이벤트 없음 | `NOT_FOUND` 404 | |
| 시작 전·마감·추첨 완료·멱등키 충돌 | `CONFLICT` 409 | api_convention: *"리소스 상태 때문이면 409"* |
| 마일리지 부족 | `UNPROCESSABLE_ENTITY` 422 | `codes.ts` 가 이 코드를 *"잔액 부족"* 으로 직접 예시했다 |

api_convention §4 의 *"아무도 던지지 않는 코드를 미리 넣지 않는다"* 를 따랐다.

### 2-6. 응답에 잔액을 담는다 — 충전과 반대다

충전은 *"응답에 잔액이 없다 — 민팅 확정 로그가 도착해야 는다"* 인데, **투입은 완료 기준 1 이 즉시 확정**이라 응답 시점에 잔액이 정해져 있다. 담지 않으면 화면이 `GET /me` 를 한 번 더 부른다.

---

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` | **28 suites / 503 통과** (신규 14) |
| `pnpm --filter be test:e2e` | **20 suites / 315 통과, 실패 0** (신규 16) |
| `pnpm --filter be lint` · `typecheck` | 통과 |
| `pnpm --filter be depcruise` | 183 모듈 / **위반 0** |

### 무엇을 나눠서 보는가

**단위 14건** — Prisma 목. *무엇을 어떤 순서로 부르는가*를 본다. 특히 `updateMany` 의 `where` 에 `gte` 가 실리는지, 멱등 선조회가 차감 앞에 서는지. **호출 순서라서 실 DB 로는 오히려 보기 어렵다.**

**e2e 16건** — 목이 볼 수 없는 것.

- **잔액이 실제로 줄어드는가** (`800n` 을 DB 에서 직접 읽어 단언)
- **트랜잭션이 되감기는가** — 422 가 난 뒤 잔액도 엔트리도 그대로인지
- **재시도가 이중 차감을 안 하는가** — 잔액 `700n` 유지 + 엔트리 줄 1개
- **`-201` 집계가 따라 오르는가** — 두 줄(2·3)을 넣고 `totalEntries === 5` 를 확인한다. **줄 수를 셌다면 2 가 나온다**

---

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 🟢 [해결됨] 마일리지 차감 내역 원장 부재 → [S15P21A503-312](https://ssafy.atlassian.net/browse/S15P21A503-312) · [ADR-0008](../../adr/0008-raffle-mileage-deduction.md)

별도 차감 원장이나 스냅샷 컬럼을 신설하지 않고, **`raffle_events.entryPrice` 를 생성 후 절대 수정 불가(Immutable)한 불변값으로 확정**하여 역산(`quantity × entryPrice`) 무결성을 영구 보장하기로 결정했다([ADR-0008](../../adr/0008-raffle-mileage-deduction.md)). 향후 이벤트 수정 API 가 추가되더라도 `entryPrice` 는 수정 대상에서 원천 배제된다.

### 4-2. 투입 취소·환불 경로가 없다 → [S15P21A503-313](https://ssafy.atlassian.net/browse/S15P21A503-313)

이벤트가 취소되거나 잘못 넣었을 때 되돌릴 방법이 없다. 완료 기준에 없어 만들지 않았다. **`-203` 추첨 전에 이벤트를 취소해야 하는 상황이 생기면 그때 필요해진다.**

### 4-3. 동시성을 e2e 로 재현하지 않았다

조건부 `updateMany` 가 DB 수준에서 직렬화를 보장하므로 잔액이 음수가 될 수 없다. 다만 **실제 동시 요청 테스트는 붙이지 않았다** — 타이밍에 의존해 불안정해지기 쉽다. 단위가 *"조건 없이 차감하지 않는다"* 를 잠그고 나머지는 DB 보장에 맡겼다.

### 4-4. 루트 `pnpm typecheck` 는 여전히 실패한다 — 이 티켓과 무관

`develop` 의 `fe/src/features/betting-events/api/publicBettingEventsApi.ts:83` TS2322. `caa3d75`(`S15P21A503-298`)가 넣은 선재 오류다. 이 브랜치는 `fe/` 를 건드리지 않았고 **BE 워크스페이스는 lint·typecheck 모두 통과한다.**

### 4-5. 수동 검증을 하지 않았다

Swagger 로 직접 호출해 보지는 않았다. e2e 가 같은 앱을 세워 검사하므로 계약 수준은 확인됐다.
