# S15P21A503-311 — 이벤트 생성 시 베팅 금액 범위 검증

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-311](https://ssafy.atlassian.net/browse/S15P21A503-311) |
| 제목 | [BE] 이벤트 생성 시 베팅 금액 범위 검증 추가 |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) — [DEV] 1.1 관리자가 예측 주제를 생성할 수 있다. |
| 브랜치 | `feature/S15P21A503-311-bet-amount-range-validation` (`develop` @ `5fa24ae` 기준) |
| 담당 | 조은진 (BE) |
| 완료 기준 | **범위를 벗어난 `minBet`·`maxBet` 이 400 으로 거절되고, 이를 확인하는 테스트가 통과한다** |

> ⚠️ **티켓 설명의 전제 하나가 사실과 다르다.** §1-1 에 정리했다. 그 결과 이 계획서는
> 업무 상한(1,000 ~ 1,000,000)을 **넣지 않는 쪽**으로 정해졌다.

---

## 1. 왜 이 작업이 필요한가

`POST /admin/betting-events` 의 `minBet`·`maxBet` 은 **형식만 본다.**

```ts
@Matches(/^[1-9][0-9]*$/, { message: 'minBet must be a positive integer string' })
minBet!: string;
```

정규식이 통과시키는 것은 "앞자리 0 이 없는 양의 정수"뿐이다. 서비스의 `assertConsistent` 가
추가로 보는 것은 `maxBet >= minBet` 하나뿐이라 **`99999999999999999999` 가 그대로 통과한다.**

### 1-1. 먼저 — 티켓 설명의 "프론트에서 정했다"는 사실이 아니다

티켓은 *"프론트에서 베팅 금액 범위를 1,000 ~ 1,000,000 P 로 정했으므로 서버가 그 범위를
강제한다"* 고 적었다. 확인해 보니 그 값은 **베팅이 아니라 충전 범위**다.

[`fe/src/features/point-charge/model/types.ts`](../../../fe/src/features/point-charge/model/types.ts)

```ts
export const CHARGE_AMOUNT_MIN = '1000'
export const CHARGE_AMOUNT_MAX = '1000000'
```

같은 파일 주석이 **그 값에 근거가 없다는 것까지 적어 두었다** — *"기획·백엔드에 정해진
제약이 없어 시연에 무리 없는 범위로 잡았다(S15P21A503-286 계획서 §7)"*.

베팅 쪽에는 그런 범위가 애초에 없다.

| 화면 | 검사 | 근거 |
|---|---|---|
| 관리자 이벤트 생성 `AdminEventCreate.tsx` | "1 이상의 정수" + `min <= max` | [S15P21A503-38 결과 문서](../../result/frontend/S15P21A503-38-admin-event-create-form.md) — 예시가 `minBet=100, maxBet=10000` 이다 |
| 사용자 베팅 `betAmount.ts` | **서버가 준 그 경기의** `minBet`~`maxBet` | 고정 상수 없음. 경기마다 다르다 |

즉 프론트가 "1 이상"만 보는 이유는 **베팅 금액 범위가 정해진 적이 없어서**다.
→ **없는 정책을 서버가 발명하지 않는다.** 업무 상·하한은 넣지 않는다 (§3-1).

### 1-2. 진짜 막아야 하는 것 — 인덱서 정지

`minBet`·`maxBet` 은 대기 줄(`PendingEventMetadata`)에 **컬럼 자체가 없다**
(`be/prisma/schema.prisma:158`). 값이 DB 에 처음 닿는 곳은 **인덱서**다.

```
POST /admin/betting-events
  → PendingEventMetadata 저장      ← minBet/maxBet 컬럼 없음. 여기선 안 터진다
  → 온체인 전송 (uint256, 오버플로 없음)
  → 인덱서 event-created.ts:121   ← BettingEvent.minBet/maxBet (BIGINT) 에 처음 쓴다 💥
```

인덱서는 이벤트 적재·핸들러·커서 갱신이 **한 트랜잭션**이라, 그 자리에서 실패하면 커서가
전진하지 못하고 **조용히 멈춘다.** API 는 200 을 이미 돌려준 뒤다.

**즉 이 티켓이 고쳐야 하는 것은 `BIGINT` 상한 하나다.** 하한은 필요 없다 —
`@Matches(/^[1-9][0-9]*$/)` 가 이미 1 이상을 보장한다.

### 1-3. 이미 있는 가드를 그대로 쓴다

같은 구조를 277·306·185 가 세 번 고쳤고, 그 판단이
[`be/src/common/bigint-range.ts`](../../../be/src/common/bigint-range.ts) 주석에 남아 있다.
이 티켓은 **그 표에 줄을 하나 더하는 일**이다. 새 상수도, 새 파일도 만들지 않는다.

그 주석의 다음 문단이 이번 판단의 근거이기도 하다.

> **베팅 `amount` 에는 이 가드가 필요 없다 (S15P21A503-185)** — 경기별 상한 검사
> (`amount <= betting_events.maxBet`)가 쿼리보다 먼저 돌고, `maxBet` 자체가 `BIGINT`
> 컬럼값이라 그 검사를 통과한 금액은 자동으로 이 범위 안이다.

그 논리가 성립하려면 `betting_events.maxBet` 이 **`BIGINT` 안에 들어와 있기만 하면 된다.**
1,000,000 일 필요가 없다. 이 티켓이 그 전제를 입구에서 보장한다.

### 1-4. 컨트랙트는 건드리지 않는다

컨트랙트는 `minAmount > 0` 과 `maxAmount >= minAmount` 만 보고 상한을 두지 않는다.
[S15P21A503-176](https://ssafy.atlassian.net/browse/S15P21A503-176) 이 **"없는 정책을
컨트랙트가 발명하지 않는다"** 로 결정했다. `BIGINT` 는 우리 DB 의 제약이지 프로토콜
불변식이 아니므로, 이번에도 컨트랙트는 그대로 둔다.

## 2. 현재 상태

| 것 | 위치 | 상태 |
|---|---|---|
| `minBet`·`maxBet` 형식 검증 | `dto/create-betting-event.request.dto.ts` | `@Matches(/^[1-9][0-9]*$/)` 만. **상한 없음** |
| 필드 간 정합성 검증 | `betting-events.service.ts` `assertConsistent()` | `closesAt` 미래 · `startsAt > closesAt` · `maxBet >= minBet` 3건 |
| 400 응답 봉투 | 같은 함수 | `VALIDATION_FAILED` + `details: [{ field, reasons }]` — **이미 필드별 사유를 싣는다** |
| `MAX_BIGINT` 상수 | `common/bigint-range.ts` | 있다. **이 파일이 이미 line 22 에서 import 하고 있다** (`getEvent`·`settleEvent` 의 `id` 가드용) |
| 인덱서 기록 | `indexer/handlers/event-created.ts:121` | `args.minBet`·`args.maxBet` 을 BIGINT 컬럼에 그대로 쓴다. **가드 없음** |

## 3. 무엇을 할 것인가

### 3-1. 업무 상·하한을 넣지 않는다

| | 방식 | 판단 |
|---|---|---|
| A. 업무 범위 `1,000 ~ 1,000,000` 강제 | DTO 상수 + `assertConsistent` | ❌ **근거가 없다** (§1-1). 충전 화면 값을 베팅에 옮겨 적은 것이고, 그 값조차 "근거 없음"으로 주석에 적혀 있다 |
| **B. `BIGINT` 상한만** | `assertConsistent` 에 `MAX_BIGINT` 비교 | ✅ **채택.** 실제 고장(인덱서 정지)을 정확히 막고, 277·306·185 와 같은 모양이다 |

기획이 범위를 정하면 그때 `assertConsistent` 에 두 줄 더 넣으면 된다. **지금 넣으면 없는
정책이 서버에 굳는다.**

> 트레이드오프를 적어 둔다. `BIGINT` 상한은 `9223372036854775807` 이라, 관리자가 `maxBet` 에
> 0 을 몇 개 더 붙이는 **오타(`1000000000`)는 통과한다.** 그 이벤트는 온체인에 올라간 뒤
> 되돌릴 수 없다. 업무 상한이 있으면 막히지만, 오타 방어는 원래 생성 폼의 확인 단계 몫이고
> (`AdminEventCreate` 에 입력 내용 확인 화면이 있다) 없는 정책을 서버가 만들 이유는 되지
> 못한다고 판단했다. **담당자와 합의된 결정이다.**

### 3-2. 어디서 막을 것인가 — `assertConsistent` 안에서

이미 `maxBet >= minBet` 을 보고 있는 그 함수다. 같은 필드·같은 응답 봉투·같은 `details`
배열에 얹힌다. 새 층이 생기지 않고, 파일이 `MAX_BIGINT` 를 **이미 import 하고 있어서**
import 조차 늘지 않는다.

`class-validator` 로는 못 한다 — 값이 **문자열**이라 `@Max` 가 못 쓰고, 자릿수 검사
(`@MaxLength(19)`)로는 19자리 `9999999999999999999` 가 남는다. **자릿수와 범위는 다르다.**

### 3-3. 두 필드를 각각 본다

`maxBet >= minBet` 이 이미 검사되므로 `maxBet` 만 봐도 논리적으로는 막힌다. 그래도 두 필드를
각각 비교한다 — 20자리 `minBet` 을 보냈을 때 `minBet` 을 지적해야 관리자가 고칠 칸을 안다.
`assertConsistent` 는 이미 `details` 를 **모아서** 던지게 만들어져 있고, 그 설계를 그대로 쓴다.

### 3-4. 파일 단위

| 파일 | 무엇 |
|---|---|
| `be/src/modules/betting-events/betting-events.service.ts` | ✏️ `assertConsistent` 에 `MAX_BIGINT` 비교 2건 |
| `be/src/modules/betting-events/dto/create-betting-event.request.dto.ts` | ✏️ `@ApiProperty` 설명에 상한 명시 (306 이 `amount` 에 한 것과 같은 문장 형태) |
| `be/src/common/bigint-range.ts` | ✏️ 주석의 **사용처 표에 줄 추가.** 그 파일이 사용처를 스스로 기록하는 파일이다 |
| `be/src/modules/betting-events/betting-events.service.spec.ts` | ✏️ 경계값 단위 테스트 |
| `be/test/admin-create-event.e2e-spec.ts` | ✏️ 20자리 값이 400 인지 확인하는 케이스 |

**기존 테스트는 고치지 않는다.** 생성 API 를 타는 테스트는 `minBet: '1000'` / `maxBet: '100000'`
이고, 경계 케이스 `{ maxBet: '999' }` 도 `BIGINT` 상한과 무관하게 그대로 동작한다.
(업무 하한 1,000 을 넣었다면 이 케이스의 의도가 흐려졌을 것이다 — 넣지 않아서 생긴 이득이다.)

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. `maxBet` 상한 초과 거절 | 단위 — `maxBet: (MAX_BIGINT + 1n)` → 400 `VALIDATION_FAILED`, `details` 에 `maxBet` |
| 2. `minBet` 상한 초과 거절 | 단위 — `minBet`·`maxBet` 둘 다 20자리 → `details` 에 **두 필드 모두** |
| 3. 경계값은 통과한다 | 단위 — `maxBet: MAX_BIGINT` → 체인 전송까지 간다 |
| 4. 거절 시 대기 줄을 더럽히지 않는다 | 단위 — `savePending`·`adminTx.createEvent` 가 아예 안 불린다 |
| 5. 인덱서까지 가지 않는다 | 4 와 같은 근거 — 전송이 없으면 체인 이벤트도 없다 |
| 6. HTTP 경로 회귀 | `pnpm --filter be test:e2e -- --runTestsByPath test/admin-create-event.e2e-spec.ts` |
| 7. 단위 회귀 | `pnpm --filter be test -- --runTestsByPath src/modules/betting-events/betting-events.service.spec.ts` |
| 8. MR 직전 | `pnpm lint` · `pnpm typecheck` 각각 한 번 |

## 5. 하지 않을 것

- **업무 상·하한(1,000 ~ 1,000,000)을 넣지 않는다** (§3-1). 근거가 없다.
- **컨트랙트를 건드리지 않는다** (§1-4).
- **FE 를 고치지 않는다.** 이 변경으로 FE 가 깨지는 지점이 없다 — 폼이 이미 "1 이상의
  정수"만 받고, 20자리를 넣는 것은 정상 조작이 아니다.
- **인덱서에 방어를 넣지 않는다.** 입구에서 막으면 도달하지 않는다. 인덱서까지 이중으로
  막는 것은 요청받지 않은 범위이고, 넣는다면 별도 티켓이다.
- **이미 만들어진 이벤트를 소급 검사하지 않는다.** 온체인 값이라 되돌릴 수 없다.
- **`reasons` 문구의 한글/영문 혼용을 정리하지 않는다.** `assertConsistent` 는 영문,
  306 의 `amount` 가드는 한글이다. 이번 변경은 **주변(영문)에 맞추고**, 통일은 별도 사안으로
  결과 문서에 보고만 한다.

## 6. 예상 커밋

1. `feat: [S15P21A503-311] 이벤트 생성 시 베팅 금액 BIGINT 상한 검증 추가`
2. `docs: [S15P21A503-311] 계획서·결과 문서 추가`

## 7. 열린 질문 · 남은 일

### 7-1. Jira 311 설명을 정정해야 한다

*"프론트에서 베팅 금액 범위를 1,000 ~ 1,000,000 P 로 정했으므로"* 와
*"상수는 프론트가 자체 정의할 예정이다"* 두 문장이 사실과 다르다 (§1-1).
**담당자가 직접 고칠지, 코멘트로 남길지 정해야 한다.** 이 계획서는 정정된 전제로 쓰였다.

### 7-2. 베팅 금액 업무 범위는 여전히 미정이다

이 티켓이 그것을 정하지 않는다. 정해지면 `assertConsistent` 에 두 줄을 더하는 별도 티켓이
된다. FE 는 그때 같은 값을 자기 폼에 넣으면 된다.
