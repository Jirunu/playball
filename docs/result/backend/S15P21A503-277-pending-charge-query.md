# S15P21A503-277 — 확정되지 않은 충전 건 조회

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-277](https://ssafy.atlassian.net/browse/S15P21A503-277) |
| 제목 | [BE] 확정되지 않은 충전 건 조회 |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — [DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG) |
| 브랜치 | `feature/S15P21A503-277-pending-charge-query` (develop `ffb262a` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-277-pending-charge-query.md`](../../plan/backend/S15P21A503-277-pending-charge-query.md) |
| 결과 | **`GET /api/v1/point-transactions/charges/{id}` 하나가 생겼다.** 스키마 변경 없음, 마이그레이션 없음 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

| 말 | 뜻 |
|---|---|
| **원장** | `point_transactions` 테이블. 충전·인출 한 건이 한 줄이다 |
| **인덱서** | 체인이 남긴 로그를 주기적으로 읽어 DB 에 반영하는 백그라운드 작업 |
| **민팅 확정** | 인덱서가 `Transfer(from=0x0)` 로그를 읽어 원장 줄을 `COMPLETED` 로 바꾸고 잔액을 올리는 일 (S15P21A503-175) |
| **`PAID`** | 결제는 끝났고 **민팅 확정을 기다리는** 상태. 화면에는 *처리 중*으로 나간다 |

### 0-1. 왜 조회가 따로 필요한가

충전 API([S15P21A503-174](https://ssafy.atlassian.net/browse/S15P21A503-174))는 **결말을 모른
채 응답한다.** 민팅을 보내고 즉시 201 을 주므로 `status` 가 늘 `PAID` 다. 확정은 인덱서가
로그를 읽을 때 일어나고 그 시점을 API 는 모른다.

```
POST charges → 201 { status: "PAID" }   ← 이 시점에 포인트는 0 그대로다
     ⋯ 채굴 ⋯ 인덱서 tick ⋯
원장 COMPLETED + 잔액 증가              ← 여기서야 는다
```

**화면이 그 사이를 알아낼 수단이 없었다.** 같은 `paymentId` 로 다시 부르면 UNIQUE 에 걸려
409 다. 이 티켓이 그 수단을 만든다.

### 0-2. 목록이 아니라 단건인 이유

계획 단계에서 "확정되지 않은 건 **목록**" 으로 갔다가 접었다. 미확정 목록에는 정의상
`COMPLETED` 도 `FAILED` 도 들어가지 않는다.

```
t=0    목록: [내 충전 건]   → "처리 중"
t=30s  목록: []             → 완료? 실패? 구분 불가
```

민팅이 실패해도 줄이 똑같이 사라지므로 **실패한 결제에 완료 화면이 뜬다.**
[S15P21A503-288](https://ssafy.atlassian.net/browse/S15P21A503-288)의 완료 기준이
*"`COMPLETED` 는 갱신된 잔액과 함께, `FAILED` 는 실패로 표시된다"* 라서 목록형으로는 그
기준을 **구조적으로** 충족할 수 없다. `POST charges` 가 이미 `id` 를 주므로 그 줄만 다시
읽는 것이 곧은 길이다.

경과 시간 필터(`staleMinutes`)도 같은 이유로 넣지 않았다. 방금 결제한 건은 경과 시간이 0초라
임계값을 두면 **정작 확인해야 할 건이 그동안 안 보인다.**

## 1. 구조 — 무엇이 어디에 생겼는가

```
be/src/modules/point-transactions/
├── dto/
│   ├── charge-detail.response.dto.ts   🆕 응답 7필드
│   ├── charge-id.param.dto.ts          🆕 경로 파라미터 검증
│   ├── create-charge.request.dto.ts
│   └── create-charge.response.dto.ts
├── point-transactions.controller.ts    ✏️ @Get('charges/:id')
├── point-transactions.service.ts       ✏️ getCharge()
├── point-transactions.module.ts        (변경 없음)
└── point-transactions.service.spec.ts  ✏️ 단위 6개

be/test/point-charge.e2e-spec.ts        ✏️ e2e 7개 + 타인 계정 픽스처
```

`point-transactions.module.ts` 는 손대지 않았다. 컨트롤러도 서비스도 이미 등록돼 있다.

### 1-1. 요청과 응답

```
GET /api/v1/point-transactions/charges/42
Authorization: Bearer <token>
```

```jsonc
{
  "success": true,
  "data": {
    "id": "42",
    "status": "PAID",              // REQUESTED | PAID | COMPLETED | FAILED
    "amount": "10000",
    "createdAt": "2026-09-04T08:41:12.482Z",
    "chainId": 31337,
    "txHash": "0xaaaa…",           // null 일 수 있다 — §2-3
    "failReason": null
  }
}
```

| 코드 | 언제 |
|---|---|
| 200 | 조회 성공 |
| 400 | `id` 가 앞자리 0 없는 양의 정수가 아니다 (`VALIDATION_FAILED`) |
| 401 | 토큰이 없거나 만료됐다 |
| 404 | 그런 줄이 없다 **또는 남의 줄이다** (`NOT_FOUND`) — §2-2 |

**`CreateChargeResponseDto` 에 `createdAt` 하나만 더한 모양**이다. 화면이 신청 응답과 폴링
응답을 같은 렌더러로 처리할 수 있게 필드 이름과 타입을 맞췄다.

### 1-2. 화면이 이 응답으로 하는 일

| `status` | 화면 (S15P21A503-288) | 폴링 |
|---|---|---|
| `PAID` | 처리 중 유지 | 계속 |
| `COMPLETED` | 충전 완료 + `GET /me` 로 잔액 재조회 | 멈춤 |
| `FAILED` | 실패 + `failReason` | 멈춤 |

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. 조회 한 번으로 끝낸다

```ts
const row = await this.prisma.pointTransaction.findFirst({
  where: { id, userId: BigInt(user.userId), direction: CHARGE },
  select: { id, status, amount, createdAt, chainId, txHash, failReason },
});
if (row === null) throw new AppException(ERROR_CODES.NOT_FOUND, 404, '충전 건을 찾을 수 없습니다.');
```

`findUnique` 로 읽고 나서 소유자를 검사하는 쪽이 자연스러워 보이지만 그렇게 하지 않았다.
그러면 **"없는 줄"과 "남의 줄"이 분기로 갈라지고**, 그 차이가 곧 응답의 차이가 된다(§2-2).
`where` 에 함께 넣으면 서비스는 *왜* 없는지를 알지 못하므로 응답이 갈라질 수가 없다.

`direction` 도 같은 자리에서 좁힌다. 인출 줄(-199)은 상태 집합이 달라(`BURNED` 가 있고
`PAID` 가 없다) 충전 응답으로 내보내면 화면이 모르는 값을 받는다.

### 2-2. 남의 건은 403 이 아니라 404 다

`id` 는 연속된 정수라 남의 번호를 찍어 보기 쉽다. 403 을 주면 *"그 번호의 결제가 존재한다"*
를 알려주는 셈이고, 번호를 훑으면 **남의 결제 존재 여부와 대략의 결제 건수**가 드러난다.
없는 줄과 구분되지 않는 404 로 통일했다.

### 2-3. `txHash` 가 `null` 이어도 그대로 내보낸다

174 가 서비스 주석에 남긴 경고를 그대로 지켰다. `null` 이 되는 경로가 셋이다.

| 경로 | 실제로 체인에 나갔나 |
|---|---|
| `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` 로 전송 실패 | **모른다** |
| 전송은 됐는데 해시 기록 UPDATE 가 실패 (삼킴) | 나갔다 |
| `REVERTED` 인데 `FAILED` 갱신까지 실패 | 안 나갔다 |

즉 **`null` 은 "안 보냈다" 가 아니라 "보냈는지 모른다"** 다. 숨기거나 빈 문자열로 바꾸면
복구가 필요한 줄과 정상 대기 줄을 구분할 수 없게 된다.
[S15P21A503-289](https://ssafy.atlassian.net/browse/S15P21A503-289)도 *"확정 전 건은
`txHash` 가 없을 수 있다(NULL 이 정상)"* 라고 요구한다. **화면은 이 값이 없다고 실패로 읽으면
안 된다.**

### 2-4. `status` 는 저장값 그대로 — 조회 시점 판정을 하지 않는다

이벤트 목록(`GET /admin/betting-events`)은 `status` 가 파생값이다(화면 마감이 지난 `OPEN` 을
`CLOSED` 로 바꿔 준다). 여기서는 그러지 않았다. 289 완료 기준이 *"상태가 원장의 값과
일치한다"* 이고, 원장이 곧 정본이라 조회가 다른 말을 하면 안 된다.

### 2-5. 경로 파라미터 검증 — 이 저장소의 첫 사례

`@Param` 을 쓰는 라우트가 저장소에 하나도 없어서 방식을 여기서 정했다.

```ts
@Matches(/^[1-9]\d*$/, { message: 'id 는 앞자리 0 이 없는 양의 정수여야 합니다.' })
id!: string;
```

- **`ParseIntPipe` 를 쓰지 않는다.** `point_transactions.id` 는 `BIGINT` 라 `number` 로 받으면
  정밀도를 잃는다. 응답에서 `id` 를 문자열로 내보내는 것과 같은 이유다.
- **형식 검사를 파이프 단계에서 끝낸다.** `BigInt('abc')` 는 `SyntaxError` 를 던지는데 그것이
  서비스까지 흘러가면 **잘못된 입력이 500 으로 나간다.** 전역 `ValidationPipe` 가 여기서 걸러
  `VALIDATION_FAILED` 400 을 만든다.
- 앞자리 0(`007`)과 `0` 도 막는다. 시퀀스가 1부터라 `0` 은 존재할 수 없고, 같은 줄을 가리키는
  표기가 여럿이면 로그 대조가 어려워진다.

#### 🔴 정규식만으로는 부족하다 — `BIGINT` 범위를 따로 막는다

정규식은 **형식**만 본다. `99999999999999999999`(20자리)는 형식이 멀쩡해서 통과하고
`BigInt` 변환도 성공하는데, 그대로 조회에 넣으면 **PostgreSQL `BIGINT` 범위를 벗어나
드라이버가 던지고 500 이 나간다.** 잘못된 입력에 5xx 를 주면 화면이 무엇을 고쳐야 할지 알
수 없고(`fe/src/app/api/client.ts` 는 `INTERNAL_ERROR` 를 공용 문구로 바꾼다), 로그에는
원인이 적히지 않은 `INTERNAL_ERROR` 만 남는다.

```ts
const MAX_BIGINT = 9223372036854775807n;
if (id > MAX_BIGINT) throw new AppException(ERROR_CODES.NOT_FOUND, 404, …);
```

**400 이 아니라 404 다.** 형식은 정수라 "잘못 썼다" 가 아니고, 컬럼에 담기지 않는 값이라
**가리킬 수 있는 줄이 아예 없다** — 아래 조회와 결론이 같으므로 응답도 같아야 한다.

경계값(`9223372036854775807`)은 통과시켜 조회까지 간다. 한 칸 어긋나면 실재할 수 있는 줄이
영영 404 가 되므로 단위 테스트로 양쪽을 고정했다.

인출(-199)·베팅 등 뒤에 올 단건 조회가 같은 문제를 만난다. 그때 이 방식을 그대로 쓰면 된다.
**정규식과 범위 검사가 한 쌍이라는 것까지 같이 가져가야 한다.**

### 2-6. Swagger 에 폴링 안내를 적었다

주기와 상한은 FE 가 정하지만 **판단 근거는 BE 만 안다.** `@ApiOperation` 설명에 넣었다.

> 확정 반영은 인덱서 주기(`INDEXER_POLL_MS`, 기본 3000ms)에 묶여 있어 그보다 빨리 물어봐도
> 더 일찍 알 수 없다 — **2~3초 간격을 권한다.** 민팅 전송이 실제로 나가지 않은 경우 `PAID`
> 가 풀리지 않으므로 **호출 상한을 두어야 한다.** 상한에 닿아도 실패로 단정하지 말고
> "처리 지연" 으로 표시한다.

SSE·WebSocket 은 도입하지 않았다. 저장소에 게이트웨이가 없고(`@Sse`·`@WebSocketGateway` 0건),
대기 시간이 보통 몇 초인 화면 하나 때문에 인증 연동·인프라 설정을 들이는 것은 과하다.

## 3. 검증 결과

```powershell
pnpm --filter be exec jest --runTestsByPath src/modules/point-transactions/point-transactions.service.spec.ts
# Tests: 25 passed, 25 total   (기존 19 + 이 티켓 6)

pnpm --filter be test:e2e -- --runTestsByPath test/point-charge.e2e-spec.ts
# Tests: 29 passed, 29 total   (기존 22 + 이 티켓 7)

pnpm lint       # Done
pnpm typecheck  # Done (be · fe · contracts · shared 전부)
```

### 3-1. 무엇을 어디서 확인했는가

| 확인할 것 | 어디 |
|---|---|
| 소유자·방향을 `where` 로 좁혀 한 번에 찾는가 | 단위 — `findFirst` 인자 검사 |
| 세 상태를 저장값 그대로 돌려주는가 | 단위 — `PAID` · `COMPLETED` · `FAILED` |
| BigInt → 문자열, 시각 → ISO 8601 | 단위 |
| 🔴 **`txHash: null` 이 그대로 나오는가** | 단위 |
| 짝이 없으면 404 | 단위 |
| 토큰 없으면 401 | e2e |
| 잘못된 `id` 5종이 400 | e2e — `abc` `0` `-1` `007` `1.5` |
| 🔴 **int64 초과 id 가 500 이 아니라 404** | e2e(20자리) + 단위(조회를 아예 안 부르는지, 경계값은 통과하는지) |
| **신청 응답과 조회 응답이 같은 값** | e2e |
| 거절 건이 `FAILED` + 사유 | e2e |
| 없는 id 404 / **남의 건도 404** | e2e — 타인 계정을 실제로 만들어 확인 |
| 인출 줄은 충전 경로로 안 읽힘 | e2e — `direction=WITHDRAW` 줄 생성 후 조회 |
| 🔴 **민팅 확정이 이 응답에 나타나는가** | e2e — `handleTransfer` 를 직접 돌려 `PAID` → `COMPLETED` 전이를 확인 |

마지막 항목이 이 티켓의 핵심이다. 화면이 "충전 완료"를 말하는 근거가 그 전이 하나라서,
**응답이 실제로 바뀌는지를 인덱서 핸들러와 맞대 보지 않으면 확인한 것이 없다.**

### 3-2. 실행하지 못한 검증

- **실 체인 수동 검증을 하지 않았다.** 읽기 전용이고 체인을 부르지 않는다. 174 가 이미 실
  체인에서 `PAID → COMPLETED` 전이를 확인했고, 이 API 는 그 결과를 읽을 뿐이다.
- **동시 폴링 부하를 재지 않았다.** PK 단건 조회라 부하 자체는 무시할 수준이지만, 상한 없는
  폴링이 쌓였을 때의 총량은 FE 구현이 나온 뒤에 볼 일이다.

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. ℹ️ 전체 테스트의 인덱서 2건 실패는 **로컬 환경 문제였다**

`pnpm test` 를 돌리면 인덱서 통합 스펙 2건이 실패한다.

```
FAIL test/indexer.integration-spec.ts        ● 확정 블록 수만큼 뒤에서 따라간다
FAIL test/indexer-invariants.integration-spec.ts  ● 확정 머리를 넘지 않는다
```

처음에는 선행 결함으로 보고 별도 티켓이 필요하다고 적었으나, **원인을 규명해 보니 저장소
결함이 아니었다.** 커밋되지 않는 로컬 `be/.env` 의 `CHAIN_CONFIRMATIONS=0` 이 e2e 실행에
섞여 들어간 것이다.

인덱서는 재구성 방어로 `safeHead = latest − CHAIN_CONFIRMATIONS` 만큼 뒤에서 따라가는데
(`indexer.service.ts:91`), 이 값이 `0` 이면 마진이 사라진다. 두 스펙이 정확히 그 마진을
검사하는 것들이라 함께 깨진다.

| 스펙이 기대한 것 | `CONFIRMATIONS=0` 일 때 |
|---|---|
| 커서가 `safeHead`(=21−5=16)에서 멈춘다 | 최신 블록 `21` 까지 간다 |
| 높이 4(<5)면 아무것도 처리하지 않는다 | `safeHead=4` 라 처리해 버린다 |

```powershell
$env:CHAIN_CONFIRMATIONS="5"; pnpm --filter be test:e2e -- --runTestsByPath `
  test/indexer.integration-spec.ts test/indexer-invariants.integration-spec.ts
# Tests: 18 passed, 18 total
```

**소스는 정상이고 CI 에는 로컬 `.env` 가 없으므로 영향이 없다.** 다만 `.env.test` 가
`CHAIN_CONFIRMATIONS` 를 명시하지 않아 **개발자 각자의 로컬 설정에 따라 테스트 결과가
달라진다** — 내 기계에서는 빨갛고 CI 에서는 초록인 상태가 이렇게 생긴다. 테스트 설정
영역이라 이 티켓에서 건드리지 않았고, 별도 티켓도 만들지 않기로 했다(담당자 판단).

### 4-2. 🔴 ETH 교환으로 전환되면 **조회 키가 바뀐다**

174 결과 문서 §4-7 이 전환 설계를 정리해 두었는데, 그중 한 조항이 이 API 를 직접 흔든다 —
*"입금은 FE 가 컨트랙트를 직접 부르고, **원장 줄은 인덱서가 만든다.** 이 엔드포인트를 거치지
않는다."*

```
지금:      POST /charges → 201 { id: "42" } → FE 가 id 로 폴링       ✅
ETH 전환:  FE 가 deposit() 직접 호출 → FE 가 아는 것은 자기 tx 해시뿐
           원장 줄(id)은 인덱서가 나중에 만든다 → **FE 가 폴링할 id 를 모른다**  ❌
```

즉 전환 후에는 조회 키가 `id` 가 아니라 **`txHash`** 여야 한다. 지금 대비 설계를 넣지 않은
이유는 §4-7 이 *"전환은 추가가 아니라 교체"* 라고 못 박았기 때문이다 — 병행 기간이 없으므로
미리 두 가지 키를 지원할 이유가 없다. **전환 담당자가 `GET /charges/{id}` 를 그대로 옮기려다
막히는 지점이라 여기 적어 둔다.**

### 4-3. `PAID` 잔류 자체는 이 티켓이 고치지 않는다

민팅 전송이 실제로 안 나간 줄은 인덱서가 손대지 않아 **`PAID` 로 영구히 남는다.** 이 API 는
그것을 `PAID` 로 정직하게 보여줄 뿐이고, 되살리는 것은
[S15P21A503-303](https://ssafy.atlassian.net/browse/S15P21A503-303)(재민팅 복구 루틴)이다.

⚠️ **303 담당자에게 전달해야 하는 것** — 303 본문이 *"판별 조회는 277 이 따로 만든다"* 라고
적고 있는데, 277 은 **단건 조회로 좁혀졌다.** 303 은 서버 배치이므로 API 가 아니라
`status = 'PAID'` + 경과 시간으로 **DB 를 직접 조회**해야 한다. 그때도 `txHash IS NOT NULL`
로 좁히면 안 된다(§2-3).

### 4-4. 티켓 본문과 구현 범위가 조금 다르다

티켓 본문이 *"이벤트 생성의 장기 잔류 조회와 같은 판정"* 이라고 적어 두어 목록형으로
읽힌다. 실제 구현은 §0-2 의 이유로 단건 조회다. 완료 기준(*"`처리 중` 으로 오래 남은 건이
트랜잭션 해시와 함께 조회된다"*)은 충족한다 — 오래 남은 건도 `PAID` + `txHash` 로 그대로
조회되고, 경과 시간은 `createdAt` 으로 화면이 잰다. **티켓 본문에 범위 결정을 한 줄
덧붙이는 것을 제안한다.**

### 4-5. ⚠️ `amount` 에 같은 결함이 남아 있다 — 이 티켓 밖

`create-charge.request.dto.ts` 의 `amount` 도 `@Matches(/^[1-9][0-9]*$/)` 뿐이고 상한이
없다(*"상한을 두지 않았다 — 프론트가 정한 값을 받으면 그때 맞춘다"*). `id` 와 **같은 구조의
문제**라 20자리 금액을 보내면 INSERT 가 `BIGINT` 범위에서 터질 것으로 보인다.

S15P21A503-174 가 만든 코드이고 이 티켓의 범위 밖이라 **보고만 하고 건드리지 않았다.**
174 결과 문서 §4-6 이 *"금액 상한이 없다"* 를 이미 남겨 두었으므로 그 후속에서 상한을 정할 때
`BIGINT` 범위도 함께 막는 것이 맞다. `betting-events` 의 `minBet` · `maxBet` 도 확인이 필요하다.

### 4-6. 관리자용 잔류 건 조회는 만들지 않았다

운영자가 *전체 사용자*의 `PAID` 잔류 건을 훑는 화면은 이 에픽(1.0 충전)의 범위가 아니다.
필요해지면 이벤트 쪽 `GET /admin/betting-events/pending` 과 같은 모양으로 별도 티켓이다.
