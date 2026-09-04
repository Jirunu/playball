# S15P21A503-306 — 충전 금액 BIGINT 범위 초과 시 500

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-306](https://ssafy.atlassian.net/browse/S15P21A503-306) |
| 제목 | [BE] 충전 금액 BIGINT 범위 초과 시 500 나는 문제 수정 |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — [DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG) |
| 브랜치 | `bugfix/S15P21A503-306-amount-bigint-range` |
| 계획서 | [`docs/plan/backend/S15P21A503-306-amount-bigint-range.md`](../../plan/backend/S15P21A503-306-amount-bigint-range.md) |
| 결과 | **20자리 금액이 500 → 400 이 됐다.** 코드 4줄 + 테스트 3개 |

> ⚠️ **`develop` 이 아니라 `feature/S15P21A503-277-pending-charge-query` 에서 딴 브랜치다.**
> 범위에 포함된 문서 정정 대상이 아직 develop 에 없어서다. **277 머지 후에 MR 을 올린다.**

---

## 0. 무슨 일이 있었나

`POST /api/v1/point-transactions/charges` 에 20자리 금액을 보내면 **서버가 500 을 냈다.**

```
amount: "99999999999999999999"
→ 500 INTERNAL_ERROR
→ PrismaClientKnownRequestError (insertCharge)
```

[S15P21A503-277](https://ssafy.atlassian.net/browse/S15P21A503-277) 리뷰 중 경로 파라미터
`id` 에서 같은 결함을 발견해 고쳤고, **같은 구조가 `amount` 에도 있다는 것을 그때 보고만 하고
넘겼다**(174 가 만든 코드라 범위 밖이었다). 이 티켓이 그것을 처리한다.

### 왜 5xx 가 문제인가

400 과 500 은 화면에서 **다른 사건**이다.

| | 화면이 하는 일 | 사용자가 보는 것 |
|---|---|---|
| 400 | 입력을 고쳐 달라고 안내 | "금액이 너무 큽니다" |
| **500** | **서버 장애로 판단 → 재시도** | "서버에 문제가 발생했습니다" |

입력이 잘못됐을 뿐인데 5xx 가 나가면 사용자는 서비스가 고장 났다고 읽고, 로그에는 원인을
알 수 없는 `INTERNAL_ERROR` 가 쌓인다.

## 1. 구조 — 무엇이 어디서 뚫렸나

```
POST /charges
  │
  ├─ ValidationPipe → create-charge.request.dto.ts
  │     @Matches(/^[1-9][0-9]*$/)      ← ✅ 통과. 형식은 멀쩡한 정수다
  │
  ├─ createCharge()
  │     BigInt(request.amount)          ← ✅ 성공. JS BigInt 는 자릿수 제한이 없다
  │     └─ insertCharge()
  │           prisma.create({ amount }) ← 💥 PostgreSQL BIGINT 범위 초과, 던진다
  │
  └─ AllExceptionsFilter → 500 INTERNAL_ERROR
```

**세 관문이 전부 통과시킨다.** 정규식은 *형식*을 보고, `BigInt` 는 *구문*을 보는데,
막아야 할 것은 *범위*다. 아무도 그것을 안 본다.

### 자릿수로는 못 막는다

`@MaxLength(19)` 로 20자리를 걸러도 19자리 `9999999999999999999` 가 남는다
(최댓값은 `9223372036854775807`). **자릿수와 범위는 다르고**, `class-validator` 에는 이
비교를 해 주는 규칙이 없다.

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. 서비스 진입부에서 막는다

```ts
const amount = BigInt(request.amount);

if (amount > MAX_BIGINT) {
  throw new AppException(
    ERROR_CODES.VALIDATION_FAILED,
    HttpStatus.BAD_REQUEST,
    '입력값이 올바르지 않습니다.',
    [{ field: 'amount', reasons: ['amount 가 처리 가능한 범위를 넘었습니다.'] }],
  );
}
```

**원장 줄을 만들기 전이다.** INSERT 까지 가면 그 자리에서 던지므로, 그 앞에서 끊어야 원장이
더러워지지 않는다.

DTO 에 커스텀 validator(`@IsBigIntRange()`)를 만드는 쪽도 검토했다가 접었다 — 저장소에
`registerDecorator` · `@Validate` 사용처가 **0건**이라 필드 하나 때문에 새 공용 폴더와
새 관례가 생긴다. 반면 `MAX_BIGINT` 상수와 같은 모양의 가드가 **이미 이 파일에 있다**
(277 의 `id` 가드). 같은 파일에 같은 종류의 검사가 나란히 놓이는 쪽을 골랐다.

### 2-2. `id` 는 404, `amount` 는 400 — 왜 다른가

같은 "BIGINT 범위 초과" 인데 응답이 다르다. **묻는 질문이 다르기 때문이다.**

| | 요청의 뜻 | 범위를 넘으면 | 응답 |
|---|---|---|---|
| `GET /charges/{id}` | "이 줄을 보여 달라" | 그런 줄이 **존재할 수 없다** — 일반 조회 실패와 결론이 같다 | 404 `NOT_FOUND` |
| `POST /charges` `amount` | "이 금액으로 충전해 달라" | **담을 수 없는 값을 보냈다** — 입력 오류다 | 400 `VALIDATION_FAILED` |

`id` 를 400 으로 하면 "없는 줄"과 "잘못된 줄"이 갈라져 남의 결제 존재 여부가 새어 나가고,
`amount` 를 404 로 하면 무엇을 못 찾았다는 건지 화면이 알 수 없다.

`details` 를 `[{ field, reasons }]` 모양으로 실어 **전역 `ValidationPipe` 가 만드는 400 과
봉투를 맞췄다.** 같은 엔드포인트의 400 이 두 가지 모양이면 화면이 둘 다 다뤄야 한다.

### 2-3. 상수 이름을 `MAX_BIGINT_ID` → `MAX_BIGINT` 로 바꿨다

277 이 만들 때는 `id` 전용이었다. 이제 `amount` 도 쓰므로 `_ID` 가 틀린 이름이 됐다.
주석에 두 사용처와 **응답 코드가 서로 다르다는 것**을 적어 뒀다.

### 2-4. Swagger 설명 수정

기존 문구가 *"상한을 두지 않았다"* 였는데 이제 상한이 하나 생겼다. **업무 상한(1회 최대
얼마)과 컬럼 상한은 다른 것**이므로 그 구분이 보이게 고쳤다.

> **업무 상한은 두지 않았다** — 프론트가 정한 값을 받으면 그때 맞춘다.
> 다만 원장 컬럼이 `BIGINT` 라 `9223372036854775807` 을 넘으면 400 이다(S15P21A503-306).

## 3. 검증 결과

```powershell
pnpm --filter be exec jest --runTestsByPath src/modules/point-transactions/point-transactions.service.spec.ts
# Tests: 29 passed, 29 total   (277 종료 시점 27 + 이 티켓 2)

pnpm --filter be test:e2e -- --runTestsByPath test/point-charge.e2e-spec.ts
# Tests: 31 passed, 31 total   (277 종료 시점 30 + 이 티켓 1)
```

### 3-1. 재현부터 했다

고치기 전에 **실패하는 테스트로 500 을 먼저 확인했다.** 티켓 설명에 *"코드 구조로 예측,
실행 확인은 아직 안 했다"* 라고 적어 두었던 부분이다.

```
expected 400 "Bad Request", got 500 "Internal Server Error"
  status: 500, code: 'INTERNAL_ERROR'
  PrismaClientKnownRequestError
```

### 3-2. 무엇을 어디서 확인했는가

| 확인할 것 | 어디 |
|---|---|
| 20자리 금액이 400 (`VALIDATION_FAILED`) | e2e — 기존 요청 검증 표에 한 줄 추가 |
| 거절 시 **원장 줄을 만들지 않는다** | 단위 — `create` 가 아예 안 불린다 |
| 거절 시 **민팅도 안 나간다** | 단위 — 순서상 당연하지만 뒤집히면 담보 없는 포인트가 된다 |
| 경계값 `9223372036854775807` 은 정상 처리 | 단위 — `PAID` + 그 금액으로 민팅까지 간다 |

경계값 테스트가 있어야 하는 이유: 한 칸 어긋나면 **실재 가능한 금액이 영영 거절된다.**
`>=` 로 잘못 쓰는 실수를 이 테스트가 잡는다.

## 4. 곁다리 — 277 결과 문서의 오진을 정정했다

277 결과 문서 §4-1 이 인덱서 통합 스펙 2건 실패를 *"선행 결함이므로 별도 티켓이 필요하다"*
라고 적어 두었는데 **오진이었다.**

실제 원인은 커밋되지 않는 로컬 `be/.env` 의 `CHAIN_CONFIRMATIONS=0` 이 e2e 실행에 섞인
것이다. 인덱서는 재구성 방어로 `safeHead = latest − CHAIN_CONFIRMATIONS` 만큼 뒤에서
따라가는데, 이 값이 `0` 이면 마진이 사라진다. 실패한 두 스펙이 정확히 그 마진을 검사하는
것들이었다.

```powershell
$env:CHAIN_CONFIRMATIONS="5"; pnpm --filter be test:e2e -- --runTestsByPath `
  test/indexer.integration-spec.ts test/indexer-invariants.integration-spec.ts
# Tests: 18 passed, 18 total
```

소스는 정상이고 CI 에는 로컬 `.env` 가 없으므로 영향이 없다. **별도 티켓을 만들지 않기로
했다**(담당자 판단). 문서에 틀린 진단을 남겨 두면 리뷰어가 없는 결함을 쫓게 되므로 정정만
했고, **범위 밖 변경이라 커밋을 분리했다.**

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. `betting-events` 의 `minBet` · `maxBet` 에 같은 결함이 있다

```ts
@Matches(/^[1-9][0-9]*$/)   // create-betting-event.request.dto.ts
minBet!: string;
maxBet!: string;
```

`amount` 와 **글자 그대로 같은 패턴**이고 `betting_events` 의 해당 컬럼도 `BIGINT` 다.
다른 모듈·다른 티켓이라 건드리지 않았다. **확인과 수정이 필요하다** — 티켓 설명에도 남겼다.

`users.pointBalance` · `mileageBalance` 처럼 사용자 입력이 직접 닿지 않는 `BIGINT` 컬럼은
같은 위험이 없다.

### 5-2. 업무 상한은 여전히 없다

이 티켓이 막은 것은 **컬럼에 담기지 않는 값**뿐이다. "1회 충전 최대 얼마" 는 정해지지
않았고, `9223372036854775807` 포인트 충전은 지금도 통과한다. 174 결과 문서 §4-6 이 프론트와
합의하기로 한 사안이고 그쪽에서 정해지면 DTO 검증에 한 줄 더하면 된다.

### 5-3. 같은 종류의 구멍이 더 있을 수 있다

정규식으로 형식만 보고 `BigInt` 로 바꿔 `BIGINT` 컬럼에 넣는 경로가 이 저장소에 더 있는지
전수 확인하지 않았다. 이 티켓은 재현된 한 건과 눈에 띈 한 건(§5-1)까지만 다뤘다.
