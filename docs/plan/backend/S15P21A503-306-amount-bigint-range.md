# S15P21A503-306 — 충전 금액 BIGINT 범위 초과 시 500

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-306](https://ssafy.atlassian.net/browse/S15P21A503-306) |
| 제목 | [BE] 충전 금액 BIGINT 범위 초과 시 500 나는 문제 수정 |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — [DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG) |
| 브랜치 | `bugfix/S15P21A503-306-amount-bigint-range` |
| 담당 | 조은진 (BE) |
| 완료 기준 | **BIGINT 범위를 넘는 금액이 5xx 가 아니라 400 으로 거절되고, 이를 재현하는 테스트가 통과한다** |

> ⚠️ **`develop` 이 아니라 `feature/S15P21A503-277-pending-charge-query` 에서 땄다.**
> 범위에 포함된 문서 정정 대상(277 결과 문서)이 아직 develop 에 없어서다.
> **277 이 머지된 뒤에 MR 을 올린다.**

---

## 1. 왜 이 작업이 필요한가

`POST /point-transactions/charges` 에 20자리 금액을 보내면 **500 이 난다.** 재현했다.

```
amount: "99999999999999999999"
→ status: 500, code: INTERNAL_ERROR
→ PrismaClientKnownRequestError (insertCharge)
```

원인은 [S15P21A503-277](https://ssafy.atlassian.net/browse/S15P21A503-277)이 경로 파라미터
`id` 에서 고친 것과 **똑같은 구조**다 — 정규식이 *형식*만 보고 *범위*를 보지 않는다.

```ts
@Matches(/^[1-9][0-9]*$/)          // 통과 (앞자리 0 없는 양의 정수 맞다)
const amount = BigInt(request.amount);  // 성공 (JS BigInt 는 무제한)
await prisma.pointTransaction.create({ data: { amount } });  // ← BIGINT 초과, 던진다
```

**잘못된 입력이 5xx 가 되는 것이 문제다.** 400 이면 "금액이 너무 큽니다" 로 끝날 일인데,
`fe/src/app/api/client.ts` 가 `INTERNAL_ERROR` 를 공용 문구로 바꾸므로 사용자는 무엇을 고쳐야
할지 알 수 없고, 로그에는 원인이 적히지 않은 `INTERNAL_ERROR` 만 남는다.

### 심각도는 낮다 — 그래도 고치는 이유

정직하게 적어 둔다. **데이터가 깨지거나 정보가 새지 않는다** — INSERT 가 던지므로 줄이
생기지 않고, 예외 필터는 `INTERNAL_ERROR` 와 `requestId` 만 돌려준다(스택은 서버 로그에만).
**FE 에 5xx 재시도 로직도 없다**(`client.ts` 확인). 정상 화면 흐름으로는 도달하지 않고,
인증된 사용자가 임의 JSON 을 직접 보내야 나온다.

즉 급한 결함이 아니다. 그럼에도 고치는 이유는 **"잘못된 입력에는 4xx" 가 이 저장소의 오류
규약이고**(`api_convention`), 방어가 4줄이라 유지 비용이 사실상 없기 때문이다.
업무 상한(§5)이 정해지면 그쪽이 더 앞에서 걸러 준다.

## 2. 현재 상태

| 것 | 위치 | 상태 |
|---|---|---|
| `amount` 형식 검증 | `dto/create-charge.request.dto.ts` | `@Matches` 만 있다. **자릿수·범위 제한 없음** |
| `MAX_BIGINT_ID` 상수 | `point-transactions.service.ts` | 277 이 만들었다. `id` 가드가 쓴다 |
| `id` 범위 가드 | 같은 파일 `getCharge` 진입부 | 277 이 만들었다. **이 티켓이 따라갈 모양** |
| 커스텀 validator 선례 | — | **없다.** `registerDecorator` · `@Validate` 사용처가 저장소에 0건 |

## 3. 무엇을 할 것인가

### 3-1. 어디서 막을 것인가 — 서비스에서 막는다

두 자리가 후보였다.

| | 방식 | 판단 |
|---|---|---|
| **A. DTO 커스텀 validator** | `@IsBigIntRange()` 를 만들어 `common/validation/` 에 둔다 | ❌ 저장소에 커스텀 validator 선례가 없고, 필드 하나 때문에 **새 공용 폴더**가 생긴다. `minBet`·`maxBet` 재사용은 아직 오지 않은 요구다 |
| **B. 서비스 진입부 가드** | 277 의 `id` 가드와 같은 자리·같은 모양 | ✅ **채택.** 상수(`MAX_BIGINT_ID`)가 이미 그 파일에 있고, 같은 파일에 같은 종류의 가드가 나란히 놓인다 |

`class-validator` 로 정확히 막을 방법이 없다는 점도 근거다. `@MaxLength(19)` 는 20자리를
막지만 19자리 `9999999999999999999` 는 여전히 통과한다 — **자릿수와 범위는 다르다.**

### 3-2. `id` 와 달리 **400 이다**

277 의 `id` 가드는 404 였다. 여기는 400 이다. 같은 "범위 초과" 인데 응답이 다른 이유:

| | 의미 | 응답 |
|---|---|---|
| `id` 범위 초과 | 그 번호의 **줄이 존재할 수 없다** — 조회 실패와 결론이 같다 | 404 `NOT_FOUND` |
| `amount` 범위 초과 | **입력이 잘못됐다** — 담을 수 없는 값을 보냈다 | 400 `VALIDATION_FAILED` |

`details` 에 `{ field: 'amount' }` 를 실어 **다른 400 들과 봉투 모양을 맞춘다.** 전역
`ValidationPipe` 가 만드는 오류가 필드별 사유를 싣고 있어서, 여기만 다르면 화면이 두 가지
모양을 다뤄야 한다.

### 3-3. 파일 단위

| 파일 | 무엇 |
|---|---|
| `be/src/modules/point-transactions/point-transactions.service.ts` | ✏️ `createCharge` 진입부에 범위 가드. `MAX_BIGINT_ID` → `MAX_BIGINT` 로 이름 정리(둘이 같이 쓴다) |
| `be/src/modules/point-transactions/dto/create-charge.request.dto.ts` | ✏️ `amount` 설명에 상한 명시 (Swagger) |
| `be/test/point-charge.e2e-spec.ts` | ✏️ 재현 케이스 추가 (**이미 넣었고 지금 실패한다**) |
| `be/src/modules/point-transactions/point-transactions.service.spec.ts` | ✏️ 경계값 단위 테스트 |
| `docs/result/backend/S15P21A503-277-pending-charge-query.md` | ✏️ **§4-1 인덱서 실패 원인 정정** (아래) |

### 3-4. 곁다리 — 277 결과 문서의 틀린 진단 정정

277 결과 문서 §4-1 이 인덱서 테스트 2건 실패를 *"선행 결함, 별도 티켓 필요"* 로 적어 두었는데
**오진이었다.** 실제 원인은 커밋되지 않는 로컬 `be/.env` 의 `CHAIN_CONFIRMATIONS=0` 이
e2e 에 섞인 것이고, `5` 를 주면 18건 전부 통과한다. 소스는 정상이고 CI 영향도 없다.

277 브랜치에 얹지 않고 이 티켓에 넣는다 — 277 MR 이 이미 올라가 있어 설명을 다시 손대지
않기 위해서다(담당자 결정). **이 티켓에서 유일하게 범위 밖인 변경이므로 커밋을 분리한다.**

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 재현 | e2e — 20자리 금액이 500 이 난다 ✅ **확인함** |
| 2. 수정 후 400 | 같은 e2e 가 `VALIDATION_FAILED` 로 통과 |
| 3. 경계값 통과 | 단위 — `9223372036854775807` 은 정상 처리되고 민팅까지 간다 |
| 4. 경계 + 1 거절 | 단위 — `9223372036854775808` 은 400 |
| 5. 원장을 더럽히지 않는다 | 단위 — 거절 시 `create` 가 아예 안 불린다 |
| 6. 회귀 | `pnpm --filter be test:e2e -- --runTestsByPath test/point-charge.e2e-spec.ts` |
| 7. MR 직전 | `pnpm lint` · `pnpm typecheck` 각각 한 번 |

## 5. 하지 않을 것

- **`betting-events` 의 `minBet` · `maxBet` 을 고치지 않는다.** 같은 패턴이지만 다른 모듈·다른
  티켓이다. 티켓 설명에 확인 필요로 남겨 두었다.
- **금액 상한(비즈니스 규칙)을 정하지 않는다.** 이 티켓은 *컬럼에 담기지 않는 값*만 막는다.
  "1회 충전 최대 얼마" 는 174 결과 문서 §4-6 이 프론트와 합의하기로 한 별도 사안이다.
- **커스텀 validator 인프라를 만들지 않는다** (§3-1).
- **인출·베팅 경로를 손대지 않는다.**

## 6. 예상 커밋

1. `docs: [S15P21A503-277] 인덱서 테스트 실패 원인 정정` (§3-4, 범위 밖이라 분리)
2. `fix: [S15P21A503-306] 충전 금액 BIGINT 범위 초과 시 500 나는 문제 수정`
3. `docs: [S15P21A503-306] 계획서·결과 문서 추가`

## 7. 열린 질문

없다. 재현·원인·수정 위치가 모두 확정됐다.
