# [S15P21A503-202] 응모 투입 API 구현 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-202](https://ssafy.atlassian.net/browse/S15P21A503-202) — `[BE] 응모 투입 API 구현` |
| **구현 스토리** | `implements` [S15P21A503-145](https://ssafy.atlassian.net/browse/S15P21A503-145) `Slice 2.3.1` · [S15P21A503-146](https://ssafy.atlassian.net/browse/S15P21A503-146) `Slice 2.3.2` |
| **선행** | [S15P21A503-200](https://ssafy.atlassian.net/browse/S15P21A503-200) 등록 · [S15P21A503-201](https://ssafy.atlassian.net/browse/S15P21A503-201) 조회 (둘 다 머지됨) |
| **후속** | `blocks` [S15P21A503-203](https://ssafy.atlassian.net/browse/S15P21A503-203) 추첨 |
| **브랜치** | `feature/S15P21A503-202-raffle-entry` (`origin/develop` 기준) |
| **담당** | 이예준 · **우선순위** Medium · **SP** 3 |

---

## 완료 기준 (티켓 명시)

1. 투입과 차감을 **단일 트랜잭션**으로 즉시 확정한다
2. 같은 이벤트에 **복수 회** 투입할 수 있다
3. 요청 식별자(`raffle_entries.requestId`)로 **재시도 이중 차감**을 막는다
4. 시작 전과 마감 후 투입을 **시각 판정**으로 차단한다 (마감 잡에 의존하지 않는다)

---

## 1. 왜 이 작업이 필요한가 (배경)

응모 도메인에서 **사용자가 실제로 무언가를 하는 첫 기능**이다. 지금까지는 관리자가 만들고(`-200`) 누구나 보는 것(`-201`)뿐이었다.

`blocks -203` 이다 — 엔트리가 없으면 뽑을 대상이 없다.

**마일리지가 실제로 줄어드는 첫 경로**라 정확성 요구가 앞선 둘과 다르다. 이중 차감이나 경합으로 잔액이 틀어지면 사용자 자산 문제가 된다.

---

## 2. 현재 상태

### 2-1. 스키마 — 의도가 주석에 적혀 있다

```prisma
// UNIQUE(raffleEventId, userId) 가 없는 것이 의도 — 같은 이벤트 복수 회 투입 허용.
model RaffleEntry {
  id            BigInt @id @default(autoincrement())
  // 클라이언트 발급 멱등키(UUID). 네트워크 재시도 시 이중 차감 방지.
  requestId     String @unique @db.VarChar(36)
  raffleEventId BigInt
  userId        BigInt
  // 이번 투입 엔트리 수. INSERT + mileageBalance 차감 = 단일 트랜잭션.
  quantity      Int
}
```

완료 기준 1·2·3 이 전부 스키마 주석에 이미 적혀 있다. **설계는 정해져 있고 구현만 남았다.**

### 2-2. 프론트도 이 경로를 전제하고 있다

`fe/src/app/api/client.ts` 주석:

> 멱등 키 헤더는 두지 않는다. … **응모 투입만 예외이며, 그것도 헤더가 아니라 요청 바디의 `requestId` 로 보낸다.**

### 2-3. 따라야 할 선례 — 충전(`paymentId`)

[point-transactions.service.ts](../../../be/src/modules/point-transactions/point-transactions.service.ts) 가 `paymentId` UNIQUE 로 같은 문제를 푼다. 중복이면 `P2002` 를 잡아 **409 `CHARGE_PAYMENT_DUPLICATED`** 로 거절한다.

다만 성격이 다르다 — 아래 Q1.

### 2-4. 조회 API 가 이미 있다

`-201` 이 붙어 있어 **투입 결과를 API 로 즉시 확인할 수 있다.** `-201` 을 앞당긴 이유가 여기서 값을 한다.

---

## 3. 무엇을 할 것인가 (변경 상세)

### 3-0. 파일 구조

```text
be/src/modules/raffle-events/
├── raffle-entries.controller.ts            [NEW]    POST /raffle-events/:id/entries
├── raffle-entries.service.ts               [NEW]    createEntry()
├── raffle-entries.service.spec.ts          [NEW]
├── raffle-events.module.ts                 [MODIFY] 컨트롤러·서비스 등록
└── dto/
    ├── create-raffle-entry.request.dto.ts      [NEW] requestId · quantity
    └── create-raffle-entry.response.dto.ts     [NEW]

be/test/raffle-entry.e2e-spec.ts            [NEW]
```

**서비스를 나눈다.** `raffle-events.service.ts` 는 이미 등록·목록·상세로 3개 공개 메서드를 갖고 있고, 투입은 성격이 다르다(쓰기·트랜잭션·잔액). 한 파일에 더 얹으면 300줄을 넘긴다.

### 3-1. 엔드포인트

```
POST /api/v1/raffle-events/:id/entries      인증 필수 (데코레이터 없음 = 기본 잠금)
{ "requestId": "<UUID>", "quantity": 3 }
```

경로를 하위 리소스로 둔다 — api_convention §1 이 동사 URL 을 금지한다.

**`@OptionalAuth()` 를 붙이지 않는다.** 투입은 로그인이 필수라 기본값(인증 필수)이 그대로 맞다.

### 3-2. 요청 DTO

| 필드 | 검증 | 근거 |
|---|---|---|
| `requestId` | `@IsUUID()` | 컬럼이 `VarChar(36)` 이고 주석이 UUID 라고 못 박았다 |
| `quantity` | `@IsInt()` `@Min(1)` | 0 이나 음수 투입은 뜻이 없다 |

경로 `:id` 는 `-201` 의 `RaffleEventIdParamDto` 를 그대로 쓴다.

### 3-3. 처리 순서

```text
① 이벤트 조회            없으면 404 NOT_FOUND
② 시각 판정              opensAt <= now < closesAt 아니면 409 CONFLICT (DRAWN 도 409)
③ 멱등 선조회 (Pre-check) requestId 로 raffle_entries 조회
                         존재하면:
                           - userId, raffleEventId, quantity 일치 → 기존 결과 멱등 반환 (추가 차감 없음)
                           - 타인 소유이거나 파라미터 불일치 → 409 CONFLICT (도용 및 키 재사용 방지)
④ cost 계산              cost = entryPrice × BigInt(quantity)  (BigInt 명시적 변환)
⑤ $transaction
     a. 조건부 차감       updateMany(where: { id: userId, mileageBalance: { gte: cost } })
                          count === 0 이면 422 UNPROCESSABLE_ENTITY (잔액 부족)
     b. 차감 후 잔액 조회 tx.user.findUnique({ where: { id: userId }, select: { mileageBalance: true } })
     c. 엔트리 INSERT     raffleEntry.create(...)
                          (동시 경합으로 P2002 발생 시 멱등 검증 재시도 또는 409)
     d. 누적 엔트리 집계   tx.raffleEntry.aggregate({ where: { raffleEventId, userId }, _sum: { quantity: true } })
⑥ 갱신된 잔액 및 누적 수량과 함께 응답 (201 Created)
```

**③ 선조회(Pre-check)가 필수적인 이유**:
트랜잭션 내에서 `updateMany` 차감을 먼저 실행하면, **이미 이전 요청으로 투입을 완료해 잔액이 0이 된 정상 사용자가 네트워크 타임아웃 등으로 재시도할 때 422 잔액 부족 에러가 먼저 터지는 버그**가 생긴다. 따라서 차감 전에 `requestId` 존재 여부를 확인하여 차감 없이 멱등 성공 처리한다. 또한 타인의 `requestId` 도용이나 파라미터 변조(`quantity` 변경 등)를 검증하여 `409 CONFLICT` 로 차단한다.

**⑤-a 조건부 차감**: 잔액을 읽고 비교한 뒤 쓰면 동시 요청 둘이 같은 잔액을 읽어 **둘 다 통과한다.** `updateMany` 에 `gte` 조건을 걸면 판정과 차감이 **한 문장**이 되어 DB 가 직렬화한다.

```ts
const deducted = await tx.user.updateMany({
  where: { id: userId, mileageBalance: { gte: cost } },
  data: { mileageBalance: { decrement: cost } },
});
if (deducted.count === 0) {
  throw new AppException(
    ERROR_CODES.UNPROCESSABLE_ENTITY,
    HttpStatus.UNPROCESSABLE_ENTITY,
    '마일리지가 부족합니다.',
  );
}
```

`updateMany` 는 갱신된 행 개수(`count`)만 반환하므로, 차감 직후 ⑤-b 에서 `tx.user.findUnique` 로 최신 `mileageBalance` 를 읽고, ⑤-d 에서 `aggregate` 로 `myEntries` 를 조회한다.

### 3-4. 시각 판정 — 상태값을 보지 않는다

```ts
if (now < row.opensAt)  → 409 (아직 시작 전)
if (now >= row.closesAt) → 409 (마감됨)
```

`status` 를 보면 안 된다. 마감 잡을 두지 않기로 해서 **`CLOSED` 는 저장되지 않는 파생 전용 값**이다(`-201`·`-203` 티켓에 반영됨). `status === 'CLOSED'` 로 판정하면 영원히 거짓이다.

`DRAWN` 이벤트에는 투입할 수 없다 — 이미 뽑았다. 이것도 409 다.

### 3-5. 에러 코드 — 새로 만들지 않는다

| 상황 | 코드 | 상태 | 근거 |
|---|---|---|---|
| 이벤트 없음 | `NOT_FOUND` | 404 | |
| 시작 전 · 마감 후 · 추첨 완료 | `CONFLICT` | 409 | api_convention: *"리소스 상태 때문이면 409"* |
| 동일 `requestId` 타인 도용 또는 파라미터 변조 | `CONFLICT` | 409 | 멱등 키 재사용/충돌 방지 |
| 마일리지 부족 | `UNPROCESSABLE_ENTITY` | 422 | `codes.ts` 가 이 코드를 *"비즈니스 도메인 규칙 위반(**잔액 부족**, 허용 범위 초과 등)"* 으로 정의했다 |

api_convention §4 가 *"아무도 던지지 않는 코드를 미리 넣지 않는다"* 고 하고, 공통 코드로 전부 표현되므로 **도메인 코드를 새로 만들지 않는다.**

### 3-6. 응답 — 갱신된 잔액을 담는다 (201 Created)

`POST /api/v1/raffle-events/:id/entries` 는 리소스 생성이므로 기본 응답 상태 코드는 **`201 Created`** 다 (`docs/api_convention.md` §2).

`id`(문자열) · `raffleEventId`(문자열) · `quantity`(number) · `spentMileage`(문자열) · `myMileageBalance`(차감 후 최신값, 문자열) · `myEntries`(이 이벤트 누적, number) · `createdAt`

**충전과 반대로 잔액을 담는다.** 충전은 *"응답에 잔액이 없다 — 민팅 확정 로그가 도착해야 는다"* 인데, 투입은 완료 기준 1 이 **즉시 확정**이라 응답 시점에 잔액이 확정돼 있다. 담지 않으면 화면이 `GET /me` 를 한 번 더 불러야 한다.

---

## 4. 검증 계획

```text
1. [단위] 시각 판정 · 조건부 차감 호출 모양 · 코드 매핑 ·
         멱등 선조회 (동일 요청 시 잔액 차감 없이 기존 결과 반환 · 타인 키 도용/파라미터 변조 시 409)
   - 검증 명령: pnpm --filter be test -- raffle-entries.service.spec.ts
2. [e2e] 투입 성공(201)과 잔액 차감 · 복수 회 투입 · 같은 requestId 재시도 시 중복 차감 없음
         시작 전/마감 후/추첨 완료 409 · 잔액 부족 422 · 비로그인 401
         **투입 후 GET /raffle-events 의 집계가 늘어나는지** (-201 과의 접합)
   - 검증 명령: pnpm --filter be test:e2e raffle-entry
3. [회귀] pnpm --filter be test && pnpm --filter be test:e2e
4. [경계] pnpm --filter be depcruise
5. [정적] MR 직전 각각 한 번만 — pnpm --filter be lint / typecheck
```

> ⚠️ 루트 `pnpm typecheck` 는 `develop` 의 FE 선재 오류(`caa3d75`)로 여전히 실패한다. BE 워크스페이스로 검증한다.

---

## 5. 하지 않을 것 (범위 제한)

- **투입 취소·환불** — 티켓에 없다
- **추첨** — `-203`
- **엔트리 목록 조회** — 누가 얼마나 넣었는지 보여주는 화면은 완료 기준에 없다. 집계는 `-201` 이 이미 준다
- **마감 잡** — 확정적으로 제외됐다. 시각 판정은 요청 시점에 한다
- **`point_transactions` 원장 기록** — 마일리지는 포인트와 다른 재화이고 그 원장은 포인트 전용이다. 마일리지 이동 내역 테이블은 `mileage_grants`(적립 전용)뿐이라 **차감 내역은 남지 않는다** → 6-2
- **새 도메인 에러 코드** — 공통 코드로 충분하다
- **마이그레이션** — 스키마를 건드리지 않는다

---

## 6. 설계 결정 사항 (확정)

### D1. 멱등 재생(B안) 채택 및 보안·정합성 보강

완료 기준 3(*"재시도 이중 차감을 막는다"*)을 멱등키의 표준 규격인 **"동일 키 재시도 시 성공 응답(기존 결과) 반환"** 으로 확정한다.

단, 단순 롤백 재처리가 아닌 다음 보안·정합성 장치를 둔다:
- **선조회(Pre-check)**: 잔액이 0인 상태에서 재시도할 때 `updateMany` 잔액 부족 422가 먼저 터지는 문제를 막기 위해 트랜잭션 전 `findUnique` 로 중복 여부를 먼저 확인한다.
- **소유자 검증**: 기존 엔트리의 `userId` 가 현재 사용자와 다르면 타인 키 도용이므로 `409 CONFLICT` 로 거절한다 (타인 투입 정보 유출 차단).
- **파라미터 일치 검증**: 동일 `requestId` 라도 `raffleEventId` 나 `quantity` 가 다르면 `409 CONFLICT` 로 거절한다.

### D2. 마일리지 부족은 공통 `UNPROCESSABLE_ENTITY`(422) 확정

`be/src/common/errors/codes.ts` 에 이미 `UNPROCESSABLE_ENTITY` 의 대표 정의로 *"잔액 부족"* 이 명시되어 있고, `docs/api_convention.md` §4 원칙(불필요한 도메인 에러 코드 남발 금지)에 따라 신규 도메인 코드(`RAFFLE_INSUFFICIENT_MILEAGE`) 없이 공통 코드로 처리한다.

---

## 7. 남은 위험

### 7-1. 마일리지 차감 내역이 아무 데도 안 남는다

`users.mileageBalance` 가 줄어들 뿐, **"언제 얼마를 왜 썼는지" 기록이 없다.** `mileage_grants` 는 적립 전용이고 `point_transactions` 는 포인트 전용이다.

엔트리 줄(`raffle_entries`)로 역산은 가능하다(`quantity × 그 시점 entryPrice`). 다만 `entryPrice` 가 나중에 바뀌면 역산이 틀어진다 — 지금은 수정 API 가 없어 안전하지만 **구조적으로 취약하다.** 이 티켓 범위 밖이라 기록만 남긴다.

### 7-2. 동시 투입은 DB 가 직렬화한다

3-3 의 조건부 `updateMany` 가 같은 행을 잠그므로 경합이 나도 잔액이 음수가 되지 않는다. 다만 **e2e 로 동시성을 재현하지는 않는다** — 실 DB 동시 요청 테스트는 불안정하기 쉽다. 단위로 "조건 없이 차감하지 않는다" 를 잠그고, 실제 직렬화는 DB 보장에 맡긴다.
