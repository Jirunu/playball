# S15P21A503-311 — 이벤트 생성 시 베팅 금액 범위 검증

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-311](https://ssafy.atlassian.net/browse/S15P21A503-311) — [BE] 이벤트 생성 시 베팅 금액 범위 검증 추가 |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) — [DEV] 1.1 관리자가 예측 주제를 생성할 수 있다. |
| 브랜치 | `feature/S15P21A503-311-bet-amount-range-validation` (`develop` @ `5fa24ae`) |
| 계획서 | [`docs/plan/backend/S15P21A503-311-bet-amount-range-validation.md`](../../plan/backend/S15P21A503-311-bet-amount-range-validation.md) |
| 결과 | **이벤트 생성 API 가 `BIGINT` 를 넘는 `minBet`·`maxBet` 을 400 으로 거절한다.** 코드 17줄, 테스트 40줄 |

> ⚠️ **티켓이 요구한 `1,000 ~ 1,000,000` 업무 범위는 넣지 않았다.** 그 전제가 사실이
> 아니었고, 담당자와 합의해 범위를 좁혔다. §5 에 이유와 남은 일이 있다.

---

## 0. 개념 정리

이 문서에 계속 나오는 네 가지다. 프로젝트를 처음 보는 사람을 위해 먼저 적는다.

| 용어 | 뜻 |
|---|---|
| **`BIGINT`** | PostgreSQL 의 8바이트 정수 컬럼. 최댓값이 `9223372036854775807` 이다. **넘는 값을 넣으면 INSERT 자체가 던진다** |
| **대기 줄** (`PendingEventMetadata`) | 이벤트를 온체인에 올리기 전에 제목·라벨 같은 **오프체인 메타데이터**를 미리 적어 두는 테이블. 나중에 체인 로그와 해시로 결합한다 |
| **인덱서** | 체인이 뿜은 로그(`EventCreated` 등)를 읽어 우리 DB 에 반영하는 백그라운드 루프. 로그 적재·핸들러 실행·**커서 갱신이 한 트랜잭션**이다 |
| **커서** | 인덱서가 "여기까지 읽었다" 를 적어 두는 블록 번호. 트랜잭션이 실패하면 커서도 되돌아가 **같은 블록을 무한히 다시 시도**하게 된다 |

## 1. 무엇이 문제였나 — 값이 DB 에 닿는 시점이 늦다

`POST /admin/betting-events` 의 `minBet`·`maxBet` 은 **형식만** 검사했다.

```ts
@Matches(/^[1-9][0-9]*$/)   // "앞자리 0 없는 양의 정수" — 자릿수 제한이 없다
minBet!: string;
```

`99999999999999999999`(20자리)는 이 정규식을 통과하고, JS `BigInt` 변환도 성공한다
(`BigInt` 는 자릿수 제한이 없다). 문제는 **그다음에 아무 일도 안 일어난다**는 것이다.

```
POST /admin/betting-events
  ├─ 1. PendingEventMetadata 저장   ← minBet/maxBet 컬럼이 없다. 여기선 안 터진다
  ├─ 2. 온체인 전송 (uint256)        ← 컨트랙트도 상한을 안 본다. 통과한다
  └─ 3. 202 응답                    ← 관리자는 성공했다고 본다
        ⋮  (체인이 EventCreated 를 뿜는다)
     4. 인덱서 → BettingEvent.minBet (BIGINT) 에 첫 기록  💥 여기서 터진다
```

즉 **잘못된 값이 API 를 통과한 뒤 백그라운드에서 터진다.** 그리고 그 자리는 하필
인덱서 트랜잭션 안이라, 실패하면 커서가 전진하지 못하고 **인덱서 전체가 그 블록에서
멈춘다.** 한 건의 잘못된 입력이 모든 이벤트·베팅 반영을 세운다.

> 이 저장소에는 같은 모양의 결함이 세 번 있었다 — 조회 `id`(-277), 충전 `amount`(-306),
> 베팅 `eventId`(-185). 전부 *"정규식이 형식만 보고 범위를 안 본다"* 였다. 그래서 공용
> 상수 [`be/src/common/bigint-range.ts`](../../../be/src/common/bigint-range.ts) 가 이미
> 있었고, 이번 건은 **그 상수를 네 번째로 가져다 쓰는 일**이 되었다.

## 2. 구조 — 무엇이 어디에 생겼나

새 파일도, 새 상수도, 새 폴더도 만들지 않았다. **전부 이미 있는 자리에 얹었다.**

```
be/
├── src/
│   ├── common/
│   │   └── bigint-range.ts                          ✏️ 사용처 표에 줄 추가 (주석만)
│   └── modules/betting-events/
│       ├── betting-events.service.ts                ✏️ assertConsistent() 에 가드 2건
│       ├── betting-events.service.spec.ts           ✏️ 단위 테스트 3건
│       └── dto/
│           └── create-betting-event.request.dto.ts  ✏️ Swagger 설명에 상한 명시
└── test/
    └── admin-create-event.e2e-spec.ts               ✏️ HTTP 경로 테스트 1건
```

| 파일 | 성격 | 줄 |
|---|---|---|
| `betting-events.service.ts` | **동작이 바뀐 유일한 파일** | +17 (주석 9 포함) |
| `bigint-range.ts` | 주석만. 실행 코드 변화 없음 | +12 |
| `create-betting-event.request.dto.ts` | Swagger 문구만 | +8 −2 |
| `betting-events.service.spec.ts` · `admin-create-event.e2e-spec.ts` | 테스트 | +40 |

검증이 들어간 자리를 그림으로 보면 이렇다.

```
createEvent(userId, request)
  ├─ BigInt(request.minBet) / BigInt(request.maxBet)
  ├─ assertConsistent({ startsAt, closesAt, minBet, maxBet })   ← ★ 여기에 얹었다
  │     · closesAt 이 미래인가              (원래 있던 것)
  │     · startsAt 이 closesAt 뒤인가       (원래 있던 것)
  │     · maxBet >= minBet 인가             (원래 있던 것)
  │     · minBet·maxBet <= MAX_BIGINT 인가   ← 이번에 추가
  ├─ savePending(...)          ← 검증에 걸리면 여기까지 오지 않는다
  └─ adminTx.createEvent(...)  ← 체인 전송도 없다 = 인덱서에 도달할 로그가 없다
```

**막는 지점이 `savePending` 보다 앞**이라는 것이 요점이다. 거절된 요청은 대기 줄에 흔적을
남기지 않고, 체인에도 나가지 않으므로 인덱서가 볼 로그 자체가 생기지 않는다.

## 3. 코드

### 3-1. `betting-events.service.ts` — 가드 본체

`assertConsistent` 는 원래부터 **위반을 모아서 한 번에 던지는** 함수다. 그 배열에 두 건을
더했다.

```ts
for (const field of ['minBet', 'maxBet'] as const) {
  if (values[field] > MAX_BIGINT) {
    details.push({
      field,
      reasons: [`${field} must not exceed ${MAX_BIGINT.toString()}`],
    });
  }
}
```

세 가지를 이렇게 정한 이유를 적는다.

**① 왜 `assertConsistent` 안인가 — `class-validator` 로는 못 한다.**
`minBet` 은 **문자열**이다(포인트 정밀도 때문에 `number` 를 안 쓴다). `@Max` 는 number 를
기대하므로 못 쓰고, 자릿수로도 정확히 못 막는다 — `@MaxLength(19)` 로 20자리를 걸러도
19자리 `9999999999999999999` 가 남는다. **자릿수와 범위는 다르다.** 그래서 값 비교를
서비스에서 한다. 마침 같은 함수가 이미 `maxBet >= minBet` 을 보고 있었다.

**② 왜 두 필드를 각각 보는가.**
`maxBet >= minBet` 이 위에서 검사되므로 `maxBet` 하나만 봐도 논리적으로는 다 막힌다.
그래도 둘 다 본다 — 20자리 `minBet` 을 보냈을 때 `maxBet` 만 지적하면 관리자가 엉뚱한 칸을
고치고 다시 보내게 된다. `details` 를 모아 던지는 기존 설계를 그대로 활용했다.

**③ 왜 import 가 안 늘었나.**
`betting-events.service.ts` 는 `MAX_BIGINT` 를 **이미 import 하고 있었다** — `getEvent` ·
`settleEvent` 의 `id` 가드(-277 계열)가 쓰고 있다. 같은 상수를 같은 파일에서 재사용했다.

주석에는 **"여기서 막지 않으면 어디서 터지는가"** 를 적었다. 이 가드는 눈앞의 500 을 막는
것이 아니라 백그라운드 정지를 막는 것이라, 근거가 코드에 안 보이면 나중에 "중복 검사" 로
오해되어 지워지기 쉽다.

### 3-2. `bigint-range.ts` — 사용처 표에 줄을 더했다

이 파일은 **자기 사용처를 스스로 기록하는 파일**이다. 기존 표가 사용처마다 응답 코드가
다른 이유(404 냐 400 이냐)를 설명하고 있어서, 네 번째 줄을 더하고 문단 하나를 붙였다.

| 사용처 | 응답 | 왜 |
|---|---|---|
| 충전 건 조회 `id` (-277) | 404 | *"그런 줄이 존재할 수 없다"* |
| 충전 `amount` (-306) | 400 | 담을 수 없는 값을 보낸 입력 오류 |
| 베팅 접수 `eventId` (-185) | 404 | `id` 와 같다 |
| **이벤트 생성 `minBet`·`maxBet` (-311)** | **400** | **입력 오류다. 다만 막는 이유가 다르다** |

앞의 셋은 *"쿼리가 던져서 500 이 나가는 것"* 을 막는다. 이번 것만 **500 이 아니라 인덱서
정지**를 막는다 — 요청 처리 중에는 DB 에 닿지도 않기 때문이다. 그 차이를 문단으로 적었다.

같은 파일에 이미 이런 문장이 있었다.

> **베팅 `amount` 에는 이 가드가 필요 없다 (-185)** — 경기별 상한 검사가 쿼리보다 먼저
> 돌고, `maxBet` **자체가 `BIGINT` 컬럼값**이라 그 검사를 통과한 금액은 자동으로 범위 안이다.

그 논리는 *"`maxBet` 이 `BIGINT` 안에 들어와 있다"* 를 전제한다. **이번 가드가 그 전제를
입구에서 보장한다**는 한 문장을 덧붙였다 — 두 결정이 서로 기대고 있다는 것이 코드에서
보이지 않으면 한쪽만 지워질 수 있다.

### 3-3. DTO — Swagger 설명만

동작은 그대로다. `@ApiProperty` 설명에 상한을 적어 API 문서를 보는 사람이 알 수 있게 했다.
문장 형태는 -306 이 충전 `amount` 에 붙인 것과 맞췄다.

```
최소 베팅액. 포인트 정밀도 보존을 위한 양의 정수 문자열이다.
다만 인덱서가 쓰는 컬럼이 BIGINT 라 9223372036854775807 을 넘으면 400 이다(S15P21A503-311).
```

## 4. 검증 결과

### 4-1. 추가한 테스트

| 테스트 | 무엇을 고정하는가 | 위치 |
|---|---|---|
| `최대가 BIGINT 상한 초과 이면 400 이고 어느 필드인지 알린다` | 상한 초과가 400 + `details.field === 'maxBet'` | 단위 |
| `두 금액이 모두 BIGINT 상한을 넘으면 둘 다 알린다` | `details` 가 **2건** — §3-1 ② 의 근거 | 단위 |
| `상한값 자체는 통과해 체인까지 간다` | **경계가 한 칸 어긋나지 않았다.** `MAX_BIGINT` 는 정상 처리되어 `adminTx` 까지 간다 | 단위 |
| `금액이 BIGINT 상한 초과 이면 400 이고 details 에 필드가 실린다` | HTTP 응답 봉투 + **대기 줄이 0건** | e2e |

앞의 셋은 기존 `it.each` 가 이미 `create`(대기 줄) 와 `adminTx`(체인 전송) 가 **불리지
않았는지**를 함께 단언한다. e2e 는 `pendingEventMetadata.count() === 0` 을 본다.
즉 §2 의 *"막는 지점이 `savePending` 보다 앞"* 이 테스트로 고정되어 있다.

### 4-2. 실제로 돌린 명령

```
pnpm --filter be test -- --runTestsByPath src/modules/betting-events/betting-events.service.spec.ts
  → Test Suites: 1 passed / Tests: 73 passed

pnpm --filter be test:e2e -- --runTestsByPath test/admin-create-event.e2e-spec.ts
  → Test Suites: 1 passed / Tests: 26 passed

pnpm lint       → be, packages/shared 모두 Done
pnpm typecheck  → be, fe, contracts, packages/shared 모두 Done
```

**기존 테스트는 한 줄도 고치지 않았다.** 생성 API 를 타는 테스트가 쓰는 값
(`minBet: '1000'` / `maxBet: '100000'`)과 경계 케이스(`{ maxBet: '999' }`)가 모두
`BIGINT` 상한과 무관해서다. (업무 하한 1,000 을 넣었다면 `maxBet: '999'` 케이스의 의도가
흐려져 손봐야 했다 — 범위를 좁혀서 생긴 이득이다.)

### 4-3. 돌리지 않은 것

- **전체 테스트 스위트**(`pnpm test`)를 돌리지 않았다. 변경이 한 함수에 갇혀 있고 그 함수를
  부르는 곳이 `createEvent` 하나뿐이라, 관련 스위트 두 개로 충분하다고 판단했다.
- **인덱서가 실제로 멈추는지 재현하지 않았다.** §1 의 진단은 코드 경로
  (`event-created.ts:121` 이 `BIGINT` 컬럼에 쓴다 · 인덱서가 한 트랜잭션이다)와 스키마
  (`PendingEventMetadata` 에 해당 컬럼이 없다)를 읽어 세운 것이다. 로컬 체인에 20자리
  `maxBet` 이벤트를 실제로 올려 커서가 멈추는 것까지는 보지 않았다.
- **브라우저에서 관리자 생성 폼을 눌러 보지 않았다.** FE 는 이 변경으로 깨지지 않는다 —
  폼이 이미 "1 이상의 정수" 만 받고 20자리를 넣는 것은 정상 조작이 아니다.

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 티켓 완료 기준을 어디까지 채웠나

완료 기준은 *"범위를 벗어난 `minBet`·`maxBet` 이 400 으로 거절되고, 이를 확인하는 테스트가
통과한다"* 였다. **"범위" 를 `BIGINT` 범위로 읽으면 충족했다.** 티켓이 의도한
`1,000 ~ 1,000,000` 으로 읽으면 **충족하지 않았다.**

넣지 않은 이유는 티켓의 전제가 사실이 아니어서다.

> 티켓: *"프론트에서 베팅 금액 범위를 1,000 ~ 1,000,000 P 로 정했으므로"*

그 값은 베팅이 아니라 **충전** 범위다
([`fe/src/features/point-charge/model/types.ts`](../../../fe/src/features/point-charge/model/types.ts)
의 `CHARGE_AMOUNT_MIN`·`MAX`). 게다가 그 파일 주석이 값에 근거가 없다는 것까지 적어 두었다 —
*"기획·백엔드에 정해진 제약이 없어 시연에 무리 없는 범위로 잡았다(-286 계획서 §7)"*.
베팅 쪽에는 그런 범위가 정해진 적이 없고, 관리자 생성 폼이 "1 이상의 정수" 만 보는 이유도
그것이다([-38 결과 문서](../frontend/S15P21A503-38-admin-event-create-form.md) 예시가
`minBet=100, maxBet=10000` 이다).

**없는 정책을 서버가 발명하지 않는다** — [-176](https://ssafy.atlassian.net/browse/S15P21A503-176)
이 컨트랙트에 대해 내린 것과 같은 판단이다. 담당자와 합의해 이번엔 기술적 상한만 넣었다.

### 5-2. 오타는 여전히 통과한다 — 받아들인 트레이드오프

`BIGINT` 상한은 `9223372036854775807` 이라, 관리자가 `maxBet` 에 0 을 몇 개 더 붙이는
**오타(`1000000000`)는 그대로 통과한다.** 그 이벤트는 온체인에 올라간 뒤 되돌릴 수 없다.

업무 상한이 있으면 막히지만, 없는 정책을 서버가 만들 이유는 되지 못한다고 판단했다.
오타 방어는 생성 폼의 확인 단계 몫이다(`AdminEventCreate` 에 입력 내용 확인 화면이 있다).
**의식적으로 남긴 구멍이다.**

### 5-3. 해야 할 일 — Jira 311 설명 정정

티켓 설명의 두 문장이 사실과 다르다. 담당자가 고쳐야 한다.

- *"프론트에서 베팅 금액 범위를 1,000 ~ 1,000,000 P 로 정했으므로"* → 충전 범위였다
- *"상수는 프론트가 자체 정의할 예정이다"* → 정의할 대상이 없다

### 5-4. 베팅 금액 업무 범위는 여전히 미정이다

정해지면 `assertConsistent` 에 두 줄을 더하는 별도 티켓이 된다. FE 는 그때 같은 값을 자기
폼에 넣으면 된다. **이 티켓은 그 결정을 내리지 않았다.**

### 5-5. 보고만 하고 고치지 않은 것

`details[].reasons` 의 문구가 한글/영문으로 갈려 있다. `assertConsistent` 는 영문
(`'maxBet must be greater than or equal to minBet'`), -306 의 충전 `amount` 가드는 한글
(`'amount 가 처리 가능한 범위를 넘었습니다.'`) 이다. 이번 변경은 **주변(영문)에 맞췄다.**
사용자에게 보이는 `message` 는 양쪽 다 한국어라 화면에는 영향이 없다
([-304](https://ssafy.atlassian.net/browse/S15P21A503-304) 가 `message` 규칙만 정했고
`reasons` 는 다루지 않았다). 통일은 별도 사안이라 손대지 않았다.
