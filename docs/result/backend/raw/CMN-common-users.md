# [S15P21A503-352] 공통 인프라·users — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `CMN-01~18` |
| **감사 대상** | `be/src/common/ · modules/users/ · bootstrap.ts` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

감사 완료. 기준선을 `develop` HEAD `0e8b7c8` 로 맞춰 재확인했다(작업 트리 == `0e8b7c8`, 단 `packages/shared/src/statuses.ts` 는 **미커밋 변경**이 얹혀 있다 — S15P21A503-423 이 `TX_BATCH_STATUSES` 에서 `MINED`·`CONFIRMED` 를 제거하는 중. 내가 읽은 것은 그 변경본이다).

---

# A. 발견 사항

## CMN-01 🟠 `/users/:userId` 소유권 검사가 **컨트롤러마다 손으로 붙이는 opt-in** 이다

**위치** `be/src/common/auth/self-only.guard.ts:47` · `be/src/app.module.ts:57-63` · 적용처 5곳(`users.controller.ts:40`, `my-claims.controller.ts:35`, `my-point-transactions.controller.ts:42`, `my-withdrawals.controller.ts:41`, `my-raffle-entries.controller.ts:38`)

**문제** 지금 5개 컨트롤러 전부에 `@UseGuards(SelfOnlyGuard)` 가 붙어 있어 **현재는 구멍이 없다**. 문제는 강제 수단이 없다는 것이다. 여섯 번째 `@Controller('users/:userId/...')` 를 만들면서 데코레이터 한 줄을 빠뜨리면 전역 `JwtAuthGuard` 만 남고 — 그것은 *"로그인했는가"* 만 보지 *"이 `userId` 가 너인가"* 는 보지 않는다. 서비스가 `@CurrentUser()` 를 쓰는 한 남의 데이터가 새지는 않지만, 경로 값을 쓰는 순간(컨트롤러 주석 34행이 스스로 경고하는 그 순간) BOLA 다. `api_convention.md:108` 이 *"그것을 빠뜨리는 것이 실무에서 가장 흔한 API 취약점"(OWASP API1)* 이라고 적어 놓고, 막는 장치는 사람의 기억뿐이다. `.dependency-cruiser.cjs` 도 데코레이터 누락은 못 본다.

**근거**
```ts
// app.module.ts — 전역은 인증 하나뿐이다
{ provide: APP_GUARD, useClass: JwtAuthGuard },
```
```ts
// self-only.guard.ts:59 — 경로에 :userId 가 없으면 "잘못 붙였다" 로 던진다
if (pathUserId === undefined) { throw new Error('SelfOnlyGuard 는 …'); }
```

**영향 범위** `/api/v1/users/{userId}/**` 전체. 지금은 무해, 다음 티켓에서 유해.

**수정 방향** 가드를 `APP_GUARD` 로 올리고 위 59행을 뒤집는다 — `params.userId` 가 **없으면 통과**(그 경로는 대상이 없다), **있으면 검사**. 그러면 "붙이는 것"이 아니라 "빼는 것"이 명시적 행위가 되어 기본값이 안전해진다. 예외가 필요해지는 날(관리자 열람)에 `@AllowOtherUsers()` 같은 opt-out 을 만들면 되고, 그 데코레이터가 리뷰에서 눈에 띈다. 컨트롤러 5곳의 `@UseGuards` 는 제거한다.

**확인 수준** 파일로 확인 (전역/컨트롤러 가드 실행 순서는 NestJS 문서 근거의 코드 추적)

---

## CMN-02 🟠 5xx 에서 `details` 가 **응답에는 실리고 로그에는 안 실린다** — 정확히 반대다

**위치** `be/src/common/filters/all-exceptions.filter.ts:65-80`

**문제** 두 갈래다.

ⓐ **로그 쪽**: 체인 전송 실패는 `CHAIN_SEND_FAILED` + 502 + `details: { failure }` 로 던지는데(`betting-events.service.ts:1013-1018`, `claims.service.ts:615-620`, `withdrawals.service.ts:563-569`, `589-595`), 필터의 5xx 분기는 `{ requestId, status, code }` 와 스택만 찍고 **`details` 를 버린다.** 그래서 운영 로그에는 `CHAIN_SEND_FAILED` 만 남고 `CHAIN_UNREACHABLE` / `INSUFFICIENT_GAS_FUNDS` / `NONCE_CONFLICT` 중 무엇이었는지가 사라진다. 릴레이어 가스가 마른 것과 RPC 가 죽은 것을 **로그만으로 구분할 수 없다.** 대응이 정반대인 두 사고인데.

ⓑ **응답 쪽**: 반대로 `message` 와 `details` 는 상태 코드와 무관하게 응답에 실린다. `AppException` 이면 502·500 이라도 나간다. 이는 `common/swagger/envelope.ts:25` 이 문서로 약속한 *"5xx 는 내부 정보를 흘리지 않으려고 비워서 보낸다"* 와 다르다. 지금 실리는 값이 정적 한국어 문구와 `{failure: 'CHAIN_UNREACHABLE'}` 뿐이라 당장 유출은 아니지만, **필터가 지키는 규칙이 "5xx 면 가린다" 가 아니라 "`AppException` 이면 그대로 낸다" 라는 것**이 문서와 어긋난 채 남아 있다.

**근거**
```ts
if (status >= 500) {
  this.logger.error({ requestId, status, code },          // ← details 없음
    exception instanceof Error ? exception.stack : undefined);
} else {
  this.logger.warn({ requestId, status, code, details }); // ← 4xx 에만 있다
}
res.status(status).json({ success: false, error: { code, message, details, requestId } });
```

**영향 범위** 체인 관련 502 전부(이벤트 생성·확정·취소 / 수령 / 인출), 그리고 향후 모든 5xx `AppException`.

**수정 방향** 로그 쪽은 `logger.error({ requestId, status, code, details }, stack)` 로 `details` 를 넣는다(한 단어). 응답 쪽은 문서를 코드에 맞추거나(`AppException` 의 `message`/`details` 는 던진 쪽이 노출을 의도한 값이다 — 이쪽이 맞다고 본다), 정 가리려면 `status >= 500 && !(exception instanceof AppException)` 조건을 명시한다. **문서만 고치는 쪽을 권한다** — 지금 5xx `AppException` 의 문구는 전부 정적 한국어이고(`grep` 으로 6곳 전수 확인), 그것을 지우면 프론트가 502 를 구분할 근거가 사라진다.

**확인 수준** 파일로 확인

---

## CMN-03 🟠 `mapEthersError` 의 `default: REVERTED` 가 **필터를 통해 4xx 본문에 ethers 원문을 싣는다** (PT-05 정밀 검사 결과)

**위치** `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts:82-105` (+ `rpc-relayer-tx.adapter.ts:80-103`) → `be/src/common/filters/all-exceptions.filter.ts:65,80`

**문제** 필터 자체는 결백하다 — `details` 를 만드는 것은 필터가 아니라 세 개의 `toChainError` 고, **그 셋은 설계상 `detail`(ethers 원문)을 `REVERTED` 분기에만 싣는다.** 5xx 분기는 `{ failure }` 만 싣는다. 즉 *"체인이 읽고 거절한 것만 원문을 준다"* 는 규칙이 코드에 있다.

그 규칙을 무력화하는 것이 `default: REVERTED` 다. `code` 가 인식되지 않는 모든 예외(코드 필드가 없는 `TypeError`, `AggregateError`, ethers 의 `UNKNOWN_ERROR`·`BAD_DATA`·`OFFCHAIN_FAULT` 등)가 `REVERTED` 로 분류되고, 그 순간 `detail = error.reason ?? error.shortMessage ?? error.message` 가 **4xx(422/409) 응답 본문의 `error.details.detail` 로 사용자에게 그대로 나간다.** 인프라 문자열(`getaddrinfo ENOTFOUND <RPC 호스트>` — `.env.example:170` 이 이 개발망에서 실제로 난다고 적어 둔 문구다, `connect ECONNREFUSED 127.0.0.1:8545`)이 여기 담길 수 있다.

**근거**
```ts
// rpc-admin-tx.adapter.ts
const detail = pick(error,'reason') ?? pick(error,'shortMessage') ?? pick(error,'message');
switch (code) { … default: return new AdminTxError('REVERTED', detail); }
```
```ts
// betting-events.service.ts:1005-1011 — REVERTED 만 detail 을 싣는다 (의도된 설계)
if (cause.failure === 'REVERTED') {
  return new AppException(ERROR_CODES.EVENT_CHAIN_REJECTED, rejectedStatus,
    rejectedMessage, { failure: cause.failure, detail: cause.detail });
}
```

**영향 범위** `POST /betting-events`(422) · 확정·취소(409) · `POST …/claims`(409) · `POST …/withdrawals`(409). 관리자 경로 셋 + 일반 사용자 경로 둘.

**수정 방향** 근본 수정은 어댑터 쪽이다(다른 에이전트 담당) — `default` 를 `UNKNOWN` 으로 빼고 `CALL_EXCEPTION`·`UNPREDICTABLE_GAS_LIMIT` 만 `REVERTED` 로 매핑. **common 쪽에서 할 수 있는 방어**는 `detail` 을 원문 그대로 싣지 않는 것이다 — revert 사유는 `REJECT_REASONS`(`packages/shared/src/reject-reasons.ts`) 로 사상하고, 사상되지 않는 문자열은 로그에만 남긴 뒤 응답에서는 생략한다. 그러면 어댑터가 오분류해도 유출 경로가 닫힌다.

**확인 수준** 분류 경로와 응답 경로는 **파일로 확인**. "실제로 어떤 ethers 코드가 `default` 로 떨어지는가" 는 ethers 내부 동작이라 **추정**.

---

## CMN-04 🟠 `INDEXER_START_BLOCK` 오설정이 **에러도 로그도 없이 인덱서를 멈추는데** 스키마가 잡지 않는다

**위치** `be/src/common/config/env.schema.ts:61`

**문제** 스키마 주석(52-59행)이 위험을 두 방향으로 상세히 적어 놓고, **검증은 `min(1).default(1)` 하나뿐이다.** 퍼블릭 체인에서 기본값 1 로 뜨면 500블록씩 94,217틱(약 78시간)을 돌고 그 전에 공개 RPC 가 차단한다 — 그동안 베팅 확정·정산·충전 확정이 전부 멈추는데 예외가 나지 않아 헬스체크도 초록이다. 이 스키마의 다른 값들(`CLOSE_MARGIN_SECONDS`, `CHARGE_REMINT_AFTER_MINUTES`)은 *"틀려도 조용히 오작동한다"* 는 **바로 그 이유로** 기본값을 없앴는데, 같은 성질의 이 값만 기본값이 있다.

**근거** `env.schema.ts:52-59` 주석 전문(🔴 두 개) · `INDEXER_START_BLOCK: z.coerce.number().int().min(1).default(1)`

**영향 범위** Amoy·Sepolia 전환 시 전 도메인 정지. 로컬은 무해.

**수정 방향** 교차 검증을 하나 더 건다 — 로컬 체인이 아닌데 값이 기본값 그대로면 부팅을 막는다.
```ts
.refine((e) => !(e.CHAIN_ADAPTER === 'rpc' && e.CHAIN_ID !== 31337 && e.INDEXER_START_BLOCK === 1), {
  message: '퍼블릭 체인에서는 INDEXER_START_BLOCK 을 배포 블록으로 지정해야 합니다 (contracts/deployments/<chainId>.json 의 deploymentBlock)',
})
```
반대 방향(로컬인데 값이 큼)은 이미 `planAddresses` 가 경고를 낸다고 주석이 말하므로 그대로 둔다.

**확인 수준** 파일로 확인 (78시간 수치는 주석 인용)

---

## CMN-05 🟠 `CLOSE_MARGIN_SECONDS > RELAYER_EXPIRY_MARGIN_SECONDS` 암묵 불변식이 검증되지 않는다

**위치** `be/src/common/config/env.schema.ts:76, 151-157`

**문제** 두 값이 뒤집히면 **마감 직전 베팅이 통째로 죽는다.**

- 접수 상한: `assertOpen` 이 `now < closesAt − CLOSE_MARGIN` 까지만 받는다 (`bets.service.ts:748-751`)
- `deadline` 하한: `assertDeadline` 이 `deadline > now + EXPIRY_MARGIN` 을 요구 (`bets.service.ts:847`)
- `deadline` 상한: `deadline <= closesAt` (같은 줄)

마지막으로 접수 가능한 순간(`now = closesAt − CLOSE_MARGIN`)에 `deadline` 이 존재하려면 `EXPIRY_MARGIN < CLOSE_MARGIN` 이어야 한다. 아니면 그 구간의 모든 요청이 400 `VALIDATION_FAILED` 이고, 통과한 건도 릴레이어의 `expireStaleBets`(`relayer.service.ts:284-295`)가 강제 플러시(`drainClosedEventsBatches`) 직전에 먼저 거둬 간다 — **강제 제출 경로가 한 번도 밟히지 않는다.** `.env.example:100` 과 `:208-210` 이 두 값을 *"Amoy 실측이 필요"* 라며 나란히 비워 두고 있어, 각자 정해질 확률이 높다.

**근거** `.env.example` 기본 조합은 15 > 10 으로 안전. Amoy 절은 둘 다 빈 값(`# CLOSE_MARGIN_SECONDS=` / `# RELAYER_EXPIRY_MARGIN_SECONDS=`).

**영향 범위** 마감 직전 베팅. 시연 당일 가장 눈에 띄는 구간.

**수정 방향**
```ts
.refine((e) => e.RELAYER_EXPIRY_MARGIN_SECONDS < e.CLOSE_MARGIN_SECONDS, {
  message: 'RELAYER_EXPIRY_MARGIN_SECONDS 는 CLOSE_MARGIN_SECONDS 보다 작아야 합니다 — 같거나 크면 마감 직전 베팅이 전부 거절된다',
})
```

**확인 수준** 코드 추적 (세 조건 모두 파일로 확인, 조합 결론은 추론)

---

## CMN-06 🟡 `AI_ADAPTER='http'` 인데 `AI_BASE_URL` 을 요구하지 않는다 — 유일한 조건부 필수 누락

**위치** `be/src/common/config/env.schema.ts:165-167, 170-217`

**문제** `CHAIN_ADAPTER='rpc'` 는 RPC URL·주소 2개·키 2개를 전부 `.refine` 으로 강제하는데, 같은 모양의 `AI_ADAPTER='http'` 는 `AI_BASE_URL` 을 요구하지 않는다. `docs/ARCHITECTURE.md:301` 은 *"`http` 일 때 필요"* 라고 적고 있다 — 문서만 있고 검증이 없다. 지금은 **읽는 코드가 아예 없어**(`config.get('AI_...')` 0건, `clients/README.md:20` 이 "자리만 있다" 고 확인) 잠재 결함이다.

**수정 방향** AI 어댑터를 배선하는 티켓에서 `.refine((e) => e.AI_ADAPTER !== 'http' || !!e.AI_BASE_URL)` 을 함께 넣는다. **지금 넣지 않는 쪽을 권한다** — 쓰이지 않는 검증을 먼저 만들지 않는다(S15P21A503-420 이 `KBO_SCRAPER_BASE_URL` 에 대해 내린 것과 같은 판단).

**확인 수준** 파일로 확인

---

## CMN-07 🟡 `SOFT_BALANCE_MAX_PER_USER` 가 JS `number` 인데 `BIGINT` 컬럼과 비교된다 (상한 없음)

**위치** `be/src/common/config/env.schema.ts:128` · `be/src/modules/point-transactions/point-transactions.service.ts:304` · `be/src/modules/users/users.service.ts:164-166`

**문제** `z.coerce.number().int().min(1)` 에 `.max()` 가 없다. 읽는 쪽은 `BigInt()` 로 바꿔 `BIGINT` 컬럼과 비교하는데(`softGrantLimits`), 2^53 을 넘는 값을 넣으면 **`Number` 단계에서 조용히 반올림된 뒤** bigint 가 된다. 한도 검사가 설정한 값과 다른 값으로 돈다. `users.service.ts` 는 그 반올림된 값을 `softLimit` 으로 화면에도 내려준다.

**수정 방향** `.max(Number.MAX_SAFE_INTEGER)` 를 붙이거나, 금액이므로 `z.string().regex(/^[1-9]\d*$/)` 로 받아 소비처에서 `BigInt` 로 바꾼다. 전자가 최소 변경이다.

**확인 수준** 파일로 확인

---

## CMN-08 🟡 중첩 DTO 검증 실패가 `reasons: []` 로 나가 화면이 원인을 모른다

**위치** `be/src/bootstrap.ts:38-47`

**문제** `exceptionFactory` 가 `errors` 의 1단계만 훑고 `e.children` 을 재귀하지 않는다. `create-raffle-event.request.dto.ts:117` 의 `@ValidateNested() prize` 안이 틀리면 class-validator 는 `{ property: 'prize', constraints: undefined, children: [...] }` 를 주므로, 응답은 `details: [{ field: 'prize', reasons: [] }]` — **어느 필드가 왜 틀렸는지가 통째로 사라진다.** `envelope.ts:33` 이 이 칸을 *"VALIDATION_FAILED 에서 어느 필드가 왜 틀렸는지 알린다"* 로 약속하고 있는데 중첩에서만 그 약속이 깨진다.

**근거**
```ts
errors.map((e) => ({ field: e.property, reasons: Object.values(e.constraints ?? {}) }))
```

**영향 범위** 현재 `@ValidateNested` 는 `create-raffle-event.request.dto.ts` 한 곳(관리자 응모 이벤트 등록). 배열 중첩이 늘면 확대된다.

**수정 방향** 평탄화 재귀로 바꾸고 경로를 점 표기로 잇는다.
```ts
const flatten = (errs: ValidationError[], prefix = ''): unknown[] =>
  errs.flatMap((e) => {
    const field = prefix ? `${prefix}.${e.property}` : e.property;
    const own = e.constraints ? [{ field, reasons: Object.values(e.constraints) }] : [];
    return [...own, ...flatten(e.children ?? [], field)];
  });
```

**확인 수준** 파일로 확인

---

## CMN-09 🟡 `requestId` 가 예외 순간에만 태어나 **같은 요청의 다른 로그와 이어지지 않는다**

**위치** `be/src/common/filters/all-exceptions.filter.ts:47`

**문제** `randomUUID()` 를 필터 안에서 만든다. 그래서 그 값은 **딱 한 줄의 로그**와 응답 하나를 잇는다. 같은 요청 처리 중 서비스·어댑터·릴레이어가 남긴 로그(예: `withdrawals.service.ts` 의 복구 경고, `bets.service.ts` 의 재활용 로그)에는 그 id 가 없어 묶을 방법이 없다. 게다가 필터 로그에 **HTTP 메서드·경로·userId 가 없다** — `requestId` 로 찾아낸 한 줄에서 알 수 있는 것은 상태 코드와 에러 코드뿐이다. `envelope.ts:42` 는 이 값을 *"문의가 들어오면 이 값으로 서버 로그를 찾는다"* 로 약속한다.

**추가로** 던진 값이 `Error` 가 아니면(문자열 reject 등) `exception.stack` 이 `undefined` 라 **5xx 로그에 실패 원인이 한 글자도 남지 않는다.**

**수정 방향** 두 단계로 나눌 수 있다. 최소: 필터 로그에 `method`·`originalUrl`·`user?.userId` 를 추가하고, 5xx 에서 스택이 없으면 `String(exception)` 을 함께 남긴다. 제대로: `AsyncLocalStorage` 미들웨어로 요청 시작 시 id 를 만들어 컨텍스트에 넣고 필터가 그것을 읽는다 — 다만 지금 규모에서는 최소안으로 충분하다고 본다.

**확인 수준** 파일로 확인

---

## CMN-10 🟡 `.dependency-cruiser.cjs` 는 **잔액 컬럼 위반을 원리적으로 못 잡는다.** 잡을 수단은 depcruise 가 아니다

**위치** `be/.dependency-cruiser.cjs:19-29` · 위반 2곳 `be/src/indexer/handlers/claim.ts:142-145`, `be/src/modules/bets/bets.service.ts:574-580`

**문제** 설정 파일 자신이 22-23행에서 이유를 적어 놓았다 — *"컬럼 사용 자체는 import 가 아니라서 여기서 못 본다."* depcruise 는 **모듈 그래프만** 본다. `tx.user.update({ data: { hardBalance: { increment } } })` 는 어떤 모듈도 import 하지 않으므로 규칙이 볼 대상 자체가 없다. `balance-must-stay-leaf` 는 *"ledger 가 남을 부르지 않는다"* 는 **반대 방향**만 지킨다. 즉 이 규칙은 애초에 이 위반을 잡으려고 만든 것이 아니고, 고쳐서 잡게 만들 수도 없다.

**추가로** 두 위반이 **서로 다른 컬럼 집합**이라는 점이 놓치기 쉽다.
- `claim.ts:142-145` → `users.hardBalance` (잔액 네 칸)
- `bets.service.ts:574-580` → `bets.reservedSoft` / `bets.reservedHard` (건별 예약 분할)

`softBalance|hardBalance|softReserved|hardReserved` 만 grep 하면 **두 번째가 안 걸린다**(내가 실제로 그렇게 놓칠 뻔했다). 규칙을 만들 때 두 집합을 모두 넣어야 한다.

**수정 방향** ESLint `no-restricted-syntax` 가 맞는 도구다 — AST 를 보므로 객체 리터럴의 속성 이름을 잡을 수 있다.
```js
// eslint.config: be/src/balance/** 를 제외한 파일에 적용
{ selector: "Property[key.name=/^(softBalance|hardBalance|softReserved|hardReserved|reservedSoft|reservedHard)$/]",
  message: "잔액·예약 칸은 balance/ledger.ts 만 쓴다 (ADR-0009)" }
```
`BALANCE_SELECT` 로 읽기만 하는 곳(`users.service.ts:62,124`)은 spread 라 `Property` 로 안 잡히므로 오탐이 없다. 완전 자동화가 부담이면 CI 에 grep 게이트 한 줄(위 6개 이름, `src/balance/` 제외)이라도 둔다. **depcruise 규칙을 늘려서 해결하려 하지 마라 — 도구가 다르다.**

**확인 수준** 파일로 확인 (ESLint selector 는 미검증 제안 — **추정**)

---

## CMN-11 🟡 `relayer.service.ts` 가 `@app/shared` 를 전혀 쓰지 않고 상태 리터럴 20개를 직접 적는다

**위치** `be/src/relayer/relayer.service.ts` (전수는 §E)

**문제** 프로덕션 리터럴 위반 22건 중 20건이 이 파일 하나다. `statuses.ts:1-2` 가 *"'CONFIRMD' 같은 오타를 막는 곳은 이 파일뿐"* 이라고 선언한 그 보호를 이 파일만 통째로 포기하고 있다. 실제로 이 파일은 `TX_BATCH_STATUSES` 의 **유일한 소비자**다 — 지금 진행 중인 미커밋 변경(S15P21A503-423)이 그 목록에서 `MINED`·`CONFIRMED` 를 지우는데, 리터럴을 쓰는 이 파일은 그 변경에 **컴파일러가 아무 반응을 하지 않는다.** 목록을 지운 근거(*"쓰는 코드 없이 선언만 있었다"*)를 확인할 방법이 타입이 아니라 grep 뿐이었던 이유가 이것이다.

**수정 방향** `import { BET_STATUSES, BETTING_EVENT_STATUSES, TX_BATCH_STATUSES } from '@app/shared'` 후 `settle.ts:16-18` 과 같은 파일 상단 상수 방식(`const SUBMITTED = TX_BATCH_STATUSES[1];`)을 그대로 따른다. 저장소에 이미 정착한 패턴이다.

**확인 수준** 파일로 확인

---

## CMN-12 🟡 `users.role` 값이 공유 상수 없이 3곳에 흩어져 있다

**위치** `be/src/common/auth/admin.guard.ts:14` (`const ADMIN_ROLE = 'ADMIN'`) · `be/src/modules/users/dto/my-profile.response.dto.ts:33` (`enum: ['USER','ADMIN']`) · `be/src/modules/auth/dto/auth-user.dto.ts:32` (같음)

**문제** DTO 의 Swagger `enum` 은 예외 없이 `@app/shared` 상수를 쓰는데(전수 확인: 24개 중 22개가 상수 참조), **역할만 두 DTO 가 배열 리터럴을 직접 적는다.** `packages/shared/src/statuses.ts` 에 `USER_ROLES` 가 없기 때문이다. 게다가 인가 판정(`admin.guard.ts`)이 쓰는 문자열은 그 배열과 아무 연결도 없다 — 오타가 나면 **가드가 조용히 아무도 통과시키지 않는다**(403 이 나가므로 fail-closed 라 사고는 아니지만 원인 추적이 어렵다).

**수정 방향** `statuses.ts` 에 `export const USER_ROLES = ['USER','ADMIN'] as const;` 를 추가하고 세 곳이 참조한다. 파일 머리말의 *"ERD 가 VarChar 로 저장하는 값"* 규정에 정확히 부합한다(`users.role` 이 그렇다).

**확인 수준** 파일로 확인

---

## CMN-13 🟡 `common/README.md` 의 자기 규칙을 `common/errors/codes.ts` 와 `bigint-range.ts` 가 위반한다

**위치** `be/src/common/README.md:5` vs `be/src/common/errors/codes.ts:42-189`, `be/src/common/bigint-range.ts:21-49`

**문제** README 는 *"도메인 지식이 들어오면 안 되는 자리다. 특정 기능 이름이 여기 등장하면 잘못된 것"* 이라고 못 박는다. 그런데 `codes.ts` 는 베팅·정산·수령·충전·인출 도메인 코드 25개와 티켓 번호가 박힌 서술을, `bigint-range.ts` 는 *"베팅 접수 `eventId` 는 404, 충전 `amount` 는 400"* 같은 도메인 표를 담고 있다.

**판단**: 코드 쪽이 옳다. `no-cross-module-import` 가 모듈 간 직접 import 를 error 로 막으므로 공용 카탈로그를 둘 자리가 `common` 밖에 없다 — `bigint-range.ts:51-56` 이 그 논거를 이미 적어 두었다. **README 가 낡았다.** (CLAUDE.md §3 *"문서와 실제 설정이 다르면 코드를 먼저 믿고 차이를 보고한다"*)

**수정 방향** README 를 *"도메인 로직은 오지 않는다. 도메인이 공유하는 **상수·카탈로그**는 온다 — 모듈 간 import 가 금지돼 있어 여기가 유일한 자리다"* 로 갱신.

**확인 수준** 파일로 확인

---

## CMN-14 🟡 `CORS_ORIGIN` 이 단일 오리진 문자열이고 `z.url()` 이 뒤 슬래시를 통과시킨다

**위치** `be/src/common/config/env.schema.ts:13` · `be/src/bootstrap.ts:52-55`

**문제** 두 가지. ⓐ `z.string().url()` 은 `http://example.com/` 을 통과시키는데, 브라우저의 `Origin` 헤더에는 뒤 슬래시가 없다. express-cors 는 문자열 동등 비교라 **헤더가 붙지 않고 요청이 조용히 막힌다** — 서버 로그에는 아무 흔적이 없다. ⓑ 값이 하나뿐이라 운영 도메인 + 프리뷰 배포를 동시에 허용할 수 없다. 기본값이 `http://localhost:5173` 이므로 **운영에서 설정을 빠뜨리면 부팅은 성공하고 브라우저만 전부 막힌다.**

**수정 방향** `.transform((v) => v.replace(/\/$/, ''))` 로 슬래시를 깎고, 다중 오리진이 필요해지면 그때 쉼표 분리 + 배열로 넓힌다. 미리 만들지 않는다.

**확인 수준** 슬래시 문제는 코드 추적(cors 미들웨어 동작), 나머지는 파일로 확인

---

## CMN-15 🔵 `AI_TIMEOUT_MS`·`CHAIN_ID` 만 하한이 없다

**위치** `be/src/common/config/env.schema.ts:16, 167`

다른 `*_MS` 는 전부 `.min(500)` 또는 `.min(1000)` 인데 `AI_TIMEOUT_MS` 는 `z.coerce.number().int().default(3000)` 로 0·음수를 통과시킨다. `CHAIN_ID` 도 `.min(1)` 이 없다. 둘 다 현재 소비처가 없거나(AI) 실질 피해가 없다. `.min(1)` 두 줄.

---

## CMN-16 🔵 `enableCors({ credentials: true })` 인데 저장소에 쿠키가 없다

**위치** `be/src/bootstrap.ts:52-55`

인증은 `Authorization: Bearer` 하나뿐이다(`jwt-auth.guard.ts:21`, `cookie` 검색 0건). `credentials: true` 는 불필요한 표면이다. 지금 `origin` 이 와일드카드가 아니라 실질 위험은 없으므로 **보고만 한다.**

---

## CMN-17 🔵 `ResponseInterceptor` 가 응답을 두 번 직렬화한다

**위치** `be/src/common/interceptors/response.interceptor.ts:19-27`

`JSON.parse(JSON.stringify(x))` 로 만든 객체를 Express 가 다시 `JSON.stringify` 한다. 목록 응답마다 문자열 한 벌이 여분으로 만들어진다. 정확성 문제는 없다(§B 참조). 최소 단위 문자열 계약상 BigInt 변환은 필요하므로, 정 아끼려면 `JSON.stringify` 결과를 `res.type('json').send()` 로 직접 보내는 방법이 있으나 **인터셉터가 응답 객체를 직접 만지게 되어 복잡도가 는다. 지금 규모에서는 그대로 두는 쪽을 권한다.**

---

## CMN-18 🔵 `self-only.guard.ts` 주석이 *"userId 파라미터 DTO 를 두지 않는다"* 라고 하는데 두 개 있다

**위치** `be/src/common/auth/self-only.guard.ts:35-36` vs `be/src/modules/claims/dto/claim-event-id.param.dto.ts:27`, `be/src/modules/point-transactions/dto/withdrawal-id.param.dto.ts`

주석은 *"두면 정규식이 두 벌이 되고 그중 파이프 쪽은 영원히 실행되지 않는 죽은 규칙이 된다"* 고 한다. 실제로는 `forbidNonWhitelisted: true` 때문에 **선언할 수밖에 없었고**(DTO 자신이 12-18행에 그 사정을 적어 놓았다), `USER_ID_PATTERN` 을 import 해서 정규식 두 벌은 피했다. 주석만 낡았다. 다만 같은 DTO 의 `eventId` 는 `/^[1-9]\d*$/` 를 다시 적고 있어 실제로 같은 정규식이 두 벌이다.

---

# B. 확인했으나 문제 없음

| 항목 | 근거 |
|---|---|
| **`ResponseInterceptor` 의 BigInt 직렬화 — 중첩·배열·null·최상위** | `JSON.stringify` 의 replacer 는 **모든 깊이의 모든 키에 재귀 호출**된다. 배열 원소도 인덱스를 키로 받는다. 최상위 값도 키 `""` 로 한 번 호출되므로 `serialize(1n)` → `"1"`. `null` 은 `null` 로 보존. `undefined` 는 최상위만 `null` 로 치환하고(19행) 중첩은 키가 사라진다 — DTO 필드가 전부 필수라 무해. **정확하다.** 다만 `Map`·`Set` 안의 BigInt 는 `{}` 로 뭉개진다(replacer 가 도달하지 못한다) — 저장소에 그런 응답이 없어 문제 아님. |
| **`Date` 는 어떻게 나가는가** | `JSON.stringify` 는 replacer 호출 **전에** `toJSON()` 을 적용하므로 `Date` → ISO 8601 문자열. 게다가 응답 DTO 에 `Date` 타입 필드가 **0건**이고(전수 검색) 서비스가 전부 `.toISOString()` 으로 미리 바꾼다. 이중 안전. |
| **`AllExceptionsFilter` 에 DB 오류 문구가 새는 경로** | `PrismaClientKnownRequestError` 는 `HttpException` 이 아니므로 → 500 + `code: INTERNAL_ERROR` + `message: undefined` + `details: undefined`. **응답에 DB 문구가 실릴 경로가 없다.** 스택은 로그에만 간다. |
| **프레임워크 예외의 영문 문구 차단** | `message` 를 `AppException` 일 때만 채우므로 `Cannot GET /foo`, `Unexpected token in JSON` 등이 클라이언트에 나가지 않는다. `STATUS_FALLBACK_CODE` 가 401/403/404/429 등에 코드를 부여해 프론트가 분기할 수 있다. |
| **`users.service.ts` 가 `findUniqueOrThrow` 인가 → 500 인가** | **아니다.** 두 조회 모두 `findUnique` + `null` 검사 후 `AppException(UNAUTHORIZED, 401)` (`users.service.ts:52-73`, `122-139`). 스펙도 고정한다(`users.service.spec.ts:160` *"유저가 사라졌으면 404 가 아니라 401 이다"*, `:263`). 404 를 쓰지 않는 판단도 옳다 — 토큰은 유효한데 계정이 사라진 상태다. |
| **`BigInt(userId)` 폭발 가능성** | 세 메서드 모두 **세션 값**(`@CurrentUser().userId`)을 넘긴다. 그 값은 `AuthService.authenticate` 가 DB 행에서 만든 것이라 항상 십진수다. 경로 값은 인가에만 쓰이고 서비스에 닿지 않는다(컨트롤러 34-35행이 명시). `USER_ID_PATTERN` 이 임의 자릿수를 허용하지만, 세션 id 와 문자열 동등 비교라 초과값은 403 에서 끝난다. |
| **`SelfOnlyGuard` 우회 경로** | ⓐ `@Public()` 조합 → 전역 가드가 `request.user` 를 안 채움 → `undefined !== '42'` → **403 (fail-closed)**. ⓑ `@OptionalAuth()` + 무토큰 → 같음, 403. ⓒ 관리자 예외 없음(`role` 을 보지 않는다, 스펙 107행). ⓓ 타입 강제 변환 없음 — `params.userId` 는 언제나 문자열이고 `===` 비교. ⓔ 없는 id 도 **403**(404 아님) — 연속 정수 훑기로 가입 여부를 알아낼 수 없다. ⓕ 형식 오류가 소유권보다 **먼저** 판정돼 400 (스펙 74행이 고정). 5개 컨트롤러 전부에 붙어 있다. **현재 코드에 우회 경로 없음.** 구조적 위험만 CMN-01. |
| **`api_convention.md` §1 과 `/users/:userId` 전환의 충돌** | **충돌 없다. 규약이 이미 갱신됐다.** `docs/api_convention.md:99` 이 *"'내 것' 조회는 `/users/{userId}` 하위로 통일"* 로 본문이 바뀌었고, 103-123행에 `⟲ 원문 정정` 절이 뒤집은 이유(타인·관리자 열람 확장), 잃는 것(OWASP API1 위험), 갚는 방법(`SelfOnlyGuard`), 가드 순서 근거, `/me` 호환 경로를 남기지 않은 이유까지 적혀 있다. 322행은 `GET /users/{userId}/balance` 를 표에 올려 두었다. |
| **`GET .../balance` 의 `availableForWithdraw` 부재** | **이미 해결돼 있다.** `my-balance.response.dto.ts:98` 이 노출하고 `users.service.ts:159` 가 `availableForWithdraw(balance)` 로 채운다. 스펙 `users.service.spec.ts:208` 이 *"가용 인출액에 Soft 가 포함되지 않는다"* 를 고정. `pointBalance` 두 이름 병기도 호환 목적이 문서화돼 있고 같은 `availableForBet` 파생을 쓴다(`:157-158`) — 갈라질 수 없다. |
| **`my-balance` 10칸의 과다 노출 여부** | **과하지 않다고 판단한다.** ⓐ 네 칸(`soft/hardBalance`, `soft/hardReserved`)은 **그 사용자 본인의 잔액**이고, 파생 둘만 주면 *"1700 있는데 왜 1000 만 인출되지"* 를 화면이 설명할 수 없다(DTO 12-27행의 논거). ⓑ `softLimit`·`softPendingLimit` 은 전역 정책값이라 "내부"로 보일 수 있으나, 알려주지 않으면 **결제가 승인된 뒤 서버가 거절해 사람이 환불해야 하는 줄**이 남는다(정책 §5-3). 알려서 생기는 위험(사용자가 임계를 정확히 앎)이 감추어 생기는 위험(환불 사고)보다 작다. ⓒ `SelfOnlyGuard` 로 본인만 읽는다. ⓓ 폴링 대상을 프로필과 분리해 이메일·전화번호를 반복 노출하지 않게 한 것은 오히려 개인정보 노출을 **줄인** 변경이다. |
| **`.env.example` ↔ `env.schema.ts` 키 대조** | 스키마 33키 전부가 `.env.example` 에 있다(주석 처리 포함). 초과 2건은 모두 사유가 명시돼 있다 — `SHADOW_DATABASE_URL`(Prisma CLI 가 `prisma.config.ts` 에서 직접 읽음, 9-11행), `KBO_SCRAPER_BASE_URL`(읽는 코드 없음, 218-221행). 기본값 불일치 1건(`CHAIN_CONFIRMATIONS` 스키마 5 / 예시 0)은 로컬 hardhat 이 트랜잭션 있을 때만 블록을 만들어 `safeHead` 가 음수가 되기 때문이며 19-26행이 이유와 전환 시 주의를 적고 있다. **누락·미설명 초과 없음.** 상세는 §D. |
| **`PrismaService` 의 연결·종료** | `onModuleInit → $connect`, `onModuleDestroy → $disconnect`, `main.ts:45` 의 `enableShutdownHooks()` 로 SIGTERM 에서 종료 훅이 돈다. `PrismaModule` 이 `providers`/`exports` 만 두고 각 도메인 모듈이 명시적으로 import 하므로 Nest 모듈 캐싱으로 인스턴스는 하나다. **누수 경로 없음.** |
| **`@app/shared` 상수 정합 (BE 소비 관점)** | ⓐ `CHARGE_STATUSES`·`WITHDRAW_STATUSES` 가 `POINT_TRANSACTION_STATUSES` 의 부분집합이고 `PointTransactionState` 가 `CHARGE+BURNED` 같은 불가능 조합을 타입으로 막는다 — 정합. ⓑ `buildEip712Domain` 의 `verifyingContract` 가 `CHAIN_MARKET_ADDRESS`(스키마상 optional) 를 받는데, 세 소비처 전부 `buildBetDomain`/`buildClaimDomain`/`buildWithdrawDomain` 래퍼에서 `?? MOCK_VERIFYING_CONTRACT` 로 폴백한다(`bet-signature.ts:77-82`) — mock 모드에서 `undefined` 도메인이 만들어지지 않는다. ⓒ `withdrawals.service.ts:151` 이 논스 조회 주소를 `this.domain.verifyingContract` 에서 가져와 서명 도메인과 갈라질 수 없게 했다. ⓓ `issueNonce` 는 uint64 난수 + 컨트랙트 비트맵이 최종 방어선이라는 설계가 `eip712.ts:155-158` 의 *"인출마다 새 논스"* 요구와 일관. |
| **DTO Swagger `enum` 의 상수 사용** | 24개 중 22개가 `@app/shared` 상수를 참조한다. 나머지 2개는 역할(`['USER','ADMIN']`)이고 shared 에 상수 자체가 없다 → CMN-12. |
| **`.dependency-cruiser.cjs` 의 4개 규칙 ↔ 실제 import** | `no-cross-module-import` 의 `$1` 치환 함정(`\\1` 로 쓰면 항상 통과)이 8-9행에 주석으로 고정돼 있다. `modules-cannot-touch-indexer`·`ports-only-no-adapter-import`·`balance-must-stay-leaf` 위반 import 는 검색으로 발견되지 않았다. |

---

# C. 다른 영역에 넘길 의심점

| # | 대상 | 내용 |
|---|---|---|
| C-1 | **인프라 / BE 공통** | **레이트리밋이 저장소 전체에 0건이다** (`throttler`·`helmet`·`compression` 의존성 없음, `package.json` 확인). 붙일 자리는 `common` 에 이미 마련돼 있다 — `ERROR_CODES.TOO_MANY_REQUESTS` 와 `STATUS_FALLBACK_CODE[429]` 가 정의돼 있는데 **429 를 낼 코드가 없다.** 가장 급한 표면은 `POST /auth/login`(`scryptSync` 가 요청당 이벤트 루프를 블로킹 — CPU 소진형 DoS 가 성립한다)과 `POST .../charges`. `@nestjs/throttler` 를 `APP_GUARD` 로 올리면 전역 적용 + `@SkipThrottle()` 로 예외를 두는 형태가 되고, 예외 코드가 이미 있어 필터 변경이 불필요하다. **다만 새 의존성이라 CLAUDE.md §3 대로 도입 전 합의가 필요하다.** |
| C-2 | **인증(auth) 모듈** | `scryptSync` 블로킹(`password.ts:34,81`). `scrypt` 콜백판 + `promisify` 로 바꾸면 스레드풀로 나간다. 다만 libuv 스레드풀 기본 4개라 C-1 과 함께 다뤄야 실효가 있다. |
| C-3 | **인증(auth) 모듈** | `JwtAuthGuard` 가 **모든 요청마다** `authService.authenticate()` → DB 조회를 한다(`tokenVersion` 검증 때문). `PrismaPg` 의 커넥션 풀은 pg 기본값(max 10)이고 `DATABASE_URL` 의 `connection_limit` 파라미터는 드라이버 어댑터에서 **무시된다**. C-1 부재와 겹치면 풀 고갈이 먼저 온다. 풀 크기를 `PrismaPg({ connectionString, max })` 로 명시하는 것은 `common/prisma` 소관이지만 적정값 판단은 인프라 몫이다. |
| C-4 | **인프라 / 배포** | 프로세스 로컬 가드가 5개다 — `indexer.service.ts:55`, `mint-finality.scheduler.ts:35`, `charge-mint.scheduler.ts:42`, `withdrawal-recovery.scheduler.ts:41`, `relayer.service.ts:39`. **다중 인스턴스로 띄우면 전부 무력해진다.** 인덱서 커서는 트랜잭션 + upsert 라 최악에도 중복 처리에 그치지만, **릴레이어는 두 인스턴스가 같은 `QUEUED` 건을 각자 배치에 담아 이중 제출할 수 있고**(`relayer.service.ts:549-561` 의 배치 편성이 `batchId IS NULL` 조회 → create → update 라 원자적이지 않다), 충전 워커는 같은 서명본을 두 번 브로드캐스트한다(357 이후로는 같은 서명본이라 이중 민팅은 아니지만 노드를 두드린다). **BE 는 반드시 단일 인스턴스로 배포하거나**, 스케줄러를 별도 프로세스로 분리하고 DB advisory lock 을 걸어야 한다. 지금 이 전제가 어디에도 문서화돼 있지 않다. |
| C-5 | **BE / 각 도메인** | `$transaction` 15곳 중 옵션을 준 것은 인덱서(`{timeout: 60s}`)와 replay 둘뿐이다. 나머지는 Prisma 기본 `timeout: 5s`. `raffle-draw.service.ts:179`(후보 전수 순회 + 당첨자 확정)와 `relayer.service.ts:301`(건별 루프)이 규모에 따라 5초를 넘길 수 있다. 격리 수준도 전부 DB 기본(Read Committed)이고, 동시성 방어를 조건부 갱신 한 문장에 의존하는 설계라 이는 의도된 것으로 보인다. |
| C-6 | **블록체인 / clients** | CMN-03 의 근본 수정(`mapEthersError` 의 `default` 분기)은 어댑터 소관이다. `common` 에서 할 수 있는 것은 `detail` 노출 차단뿐. |
| C-7 | **BE / relayer·indexer** | `TX_BATCH_STATUSES` 미커밋 변경(S15P21A503-423)이 머지되면 `relayer.service.ts` 의 리터럴 20개가 여전히 컴파일을 통과한다(CMN-11). 그 티켓 안에서 상수화를 함께 하는 것이 자연스럽다. |

---

# D. 부록 — env 변수 전수표 (스키마 ↔ `.env.example` ↔ 실제 사용처)

`✓설정` = 값이 살아 있음 / `✓주석` = 주석으로만 존재 / `—` = 없음

| 변수 | 스키마 규칙 | 기본값 | `.env.example` | 실제 사용처 | 비고 |
|---|---|---|---|---|---|
| `NODE_ENV` | enum 3 | development | ✓주석(6) | `app.module.ts:51`, 스케줄러 4곳 | |
| `PORT` | int 1-65535 | 3000 | ✓설정(1) | `main.ts:47` | |
| `CORS_ORIGIN` | url | localhost:5173 | ✓설정(2) | `bootstrap.ts:53` | **CMN-14** |
| `DATABASE_URL` | url · 필수 | — | ✓설정(8) | `prisma.service.ts:25` | |
| `CHAIN_ADAPTER` | enum · **필수** | — | ✓설정(16) | chain/admin-tx/relayer-tx/finality 모듈 | refine 4개의 기준 |
| `CHAIN_ID` | int | 31337 | ✓설정(17) | 8곳 | **CMN-15**(min 없음) |
| `CHAIN_RPC_URL` | url? | — | ✓주석(42) | 4개 모듈 | rpc 시 필수 ✓ |
| `CHAIN_MARKET_ADDRESS` | 0x+40hex? | — | ✓주석(55) | chain/admin-tx/relayer-tx, bets·claims·withdrawals | rpc 시 필수 ✓ · 중복 refine ✓ |
| `CHAIN_POINT_TOKEN_ADDRESS` | 0x+40hex? | — | ✓주석(56) | chain, admin-tx | 동상 |
| `CHAIN_ADMIN_PRIVATE_KEY` | 0x+64hex? | — | ✓주석(63) | admin-tx.module:37 | rpc 시 필수 ✓ · 릴레이어키와 분리 ✓ |
| `CHAIN_RELAYER_PRIVATE_KEY` | 0x+64hex? | — | ✓주석(69) | relayer-tx.module:31 | 동상 |
| `CHAIN_CONFIRMATIONS` | int ≥0 | 5 | ✓설정(26, **0**) | indexer, finality | 불일치 **의도적**(19-26행 설명) |
| `INDEXER_POLL_MS` | int ≥500 | 3000 | ✓주석(29) | indexer.scheduler:40 | |
| `INDEXER_BATCH_BLOCKS` | int ≥1 | 500 | ✓주석(32) | indexer.service:70 | |
| `INDEXER_START_BLOCK` | int ≥1 | 1 | ✓주석(38) | indexer.service:72 | **CMN-04** · 교차검증 0 |
| `MINT_FINALITY_POLL_MS` | int ≥500 | 3000 | ✓주석(148) | mint-finality.scheduler:48 | |
| `RELAYER_POLL_MS` | int ≥500 | 3000 | ✓주석(93) | relayer.scheduler:45 | |
| `RELAYER_BATCH_SIZE` | int 1-100 | 20 | ✓주석(96) | relayer.service:52 | |
| `RELAYER_MAX_WAIT_MS` | int ≥500 | 5000 | ✓주석(98) | relayer.service:53 | |
| `RELAYER_EXPIRY_MARGIN_SECONDS` | int ≥0 | 10 | ✓주석(101) | relayer.service:54, bets.service:123 | **CMN-05** |
| `CHARGE_REMINT_AFTER_MINUTES` | int ≥1 · **필수** | 없음(의도) | ✓설정(114) | charge-mint.worker:187 | 기본값 없는 이유 문서화 ✓ |
| `CHARGE_MINT_POLL_MS` | int ≥1000 | 3000 | ✓주석(131) | charge-mint.scheduler:63 | 신규 · 교차검증 0 |
| `SOFT_BALANCE_MAX_PER_USER` | int ≥1 | 100000 | ✓주석(139) | point-transactions:304, users:164 | 신규 · **CMN-07** |
| `SOFT_PENDING_MAX_COUNT` | int ≥1 | 5 | ✓주석(142) | point-transactions:306, users:168 | 신규 |
| `WITHDRAW_RECOVER_AFTER_MINUTES` | int ≥1 | 30 | ✓주석(120) | withdrawals.service:392 | |
| `WITHDRAW_RECOVERY_POLL_MS` | int ≥1000 | 60000 | ✓주석(122) | withdrawal-recovery.scheduler:60 | |
| `CLOSE_MARGIN_SECONDS` | int ≥0 · **필수** | 없음(의도) | ✓설정(86) | bets:120, betting-events:133, relayer:58 | **CMN-05** |
| `WALLET_CHALLENGE_SECRET` | ≥32자 · **필수** | — | ✓설정(159, 빈값) | auth.service:128,144 | JWT_SECRET 과 분리 refine ✓ |
| `JWT_SECRET` | ≥32자 · **필수** | — | ✓설정(160, 빈값) | auth.module:27 | 동상 |
| `AI_ADAPTER` | enum · **필수** | — | ✓설정(212) | **없음** | **CMN-06** · 소비 코드 0건 |
| `AI_BASE_URL` | url? | — | ✓주석(216) | **없음** | 조건부 필수 누락 |
| `AI_TIMEOUT_MS` | int | 3000 | ✓주석(214) | **없음** | **CMN-15** |
| `NOTI_ADAPTER` | enum 1 | console | ✓설정(222) | **없음** | 값이 하나뿐 |
| `SHADOW_DATABASE_URL` | **스키마 밖** | — | ✓설정(12) | `prisma.config.ts` | 사유 명시 ✓ |
| `KBO_SCRAPER_BASE_URL` | **스키마 밖** | — | ✓주석(221) | **없음** | 사유 명시 ✓(218-220) |

**추가로**: `.env.test` 는 필수 6키(`DATABASE_URL`·`CHAIN_ADAPTER`·`AI_ADAPTER`·`CLOSE_MARGIN_SECONDS`·`CHARGE_REMINT_AFTER_MINUTES`·시크릿 2개)를 모두 갖고 있고 `ignoreEnvFile` 로 `be/.env` 를 차단하므로(S15P21A503-424) 나머지는 스키마 기본값이 온다. **일관.**

---

# E. 부록 — 상수 리터럴 위반 전수표

## E-1. 프로덕션 코드 위반 (총 22건)

| 파일 | 줄 | 리터럴 | 써야 할 상수 |
|---|---|---|---|
| `be/src/relayer/relayer.service.ts` | 132, 147, 552 | `'BUILDING'` | `TX_BATCH_STATUSES[0]` |
| | 188, 589 | `'SUBMITTED'` | `TX_BATCH_STATUSES[1]` |
| | 150, 261 | `'FAILED'` | `TX_BATCH_STATUSES[2]` |
| | 158, 269, 291, 305, 401, 459, 561 | `'QUEUED'` | `BET_STATUSES[0]` |
| | 309 | `'REJECTED'` | `BET_STATUSES[2]` |
| | 345, 363, 473 | `'OPEN'` | `BETTING_EVENT_STATUSES[0]` |
| | 366, 407 | `'CLOSED'` | `BETTING_EVENT_STATUSES[1]` |
| `be/src/indexer/handlers/mileage.ts` | 41 | `'CONFIRMED'` | `BET_STATUSES[1]` |
| `be/src/modules/raffle-events/raffle-events.service.ts` | 288 | `'DRAWN'` | `RAFFLE_EVENT_STATUSES[2]` |

**relayer 20 / indexer 1 / raffle 1.** `relayer.service.ts` 는 `@app/shared` import 가 **0건**이다(CMN-11).

## E-2. 리터럴이지만 **위반 아님** (다른 값 집합)

| 파일 | 줄 | 리터럴 | 왜 아닌가 |
|---|---|---|---|
| `be/src/balance/ledger.ts` | 81 | `'BET' \| 'WITHDRAW'` | `ReservationKind` — 예약 종류지 상태가 아니다. DB 저장값 아님 |
| `be/src/indexer/handlers/withdraw.ts` | 126 | `'WITHDRAW'` | 위 `ReservationKind` 인자 |
| `be/src/modules/point-transactions/withdrawals.service.ts` | 630 | `'WITHDRAW'` | 동상 |
| `be/src/modules/point-transactions/charge-mint.worker.ts` | 80, 217, 276, 297, 433 | `'CONFIRMED'` | `FailureOutcome = 'CONFIRMED'\|'UNKNOWN'` — **전송 실패 판정 결과**이지 `BET_STATUSES` 가 아니다. 이름이 겹쳐 오독하기 쉽다 |

## E-3. 역할 리터럴 — 공유 상수 자체가 없다 (CMN-12)

| 파일 | 줄 | 리터럴 |
|---|---|---|
| `be/src/common/auth/admin.guard.ts` | 14 | `const ADMIN_ROLE = 'ADMIN'` |
| `be/src/modules/users/dto/my-profile.response.dto.ts` | 33 | `enum: ['USER','ADMIN']` |
| `be/src/modules/auth/dto/auth-user.dto.ts` | 32 | `enum: ['USER','ADMIN']` |

## E-4. DTO 리터럴 **타입** (경미)

`be/src/modules/raffle-events/dto/draw-raffle-event.response.dto.ts:52` · `raffle-event-result.response.dto.ts:96` — `status!: 'DRAWN'`. 값을 좁히는 의도는 옳으나 `typeof RAFFLE_EVENT_STATUSES[2]` 가 더 낫다.

## E-5. 허용 범위 (지시대로 분리 계수)

| 종류 | 건수 | 판단 |
|---|---|---|
| `*.spec.ts` 안의 상태 리터럴 | **141건** | **허용.** 스펙은 값을 *고정*하는 것이 목적이라 상수를 쓰면 상수가 바뀔 때 테스트도 함께 조용히 따라가 회귀를 못 잡는다. 다만 `settle.spec.ts:4`, `bet.spec.ts:2` 처럼 상수를 import 하는 스펙도 있어 **저장소 안에서 방침이 갈려 있다** — 통일 여부는 팀 합의 사항으로 남긴다 |
| Swagger `example: '...'` | **15건** | **허용.** 예시 값이지 판정에 쓰이지 않는다. 같은 데코레이터의 `enum:` 은 22/24 가 상수 참조 |

---

## 실행하지 못한 검증

1. **린트·타입체크·테스트·빌드를 실행하지 않았다** (읽기 전용 지시). 따라서 내가 제안한 수정안(§CMN-01·04·05·07·08·10·12)은 **컴파일·통과 여부가 검증되지 않았다.** 특히 CMN-10 의 ESLint `no-restricted-syntax` selector 는 실제 AST 에 대해 돌려 보지 않은 **추정**이다.
2. **런타임 관측을 하지 않았다.** CMN-03 의 "ethers 가 실제로 어떤 코드 없는 예외를 던지는가", CMN-14 의 "뒤 슬래시가 실제로 CORS 를 막는가", CMN-05 의 "마감 직전 베팅이 실제로 전부 거절되는가" 는 모두 코드 추적 기반 결론이고 재현 실험은 없다.
3. **`be/src/generated/` 를 제외했다**(지시). Prisma 스키마(`be/prisma/schema.prisma`)의 컬럼 정의는 직접 열지 않았으므로, `users` 잔액 네 칸과 `bets` 예약 두 칸의 정확한 타입·제약은 코드 사용처에서 역추론한 것이다.
4. **`packages/shared` 의 fe·contracts 소비 관점을 보지 않았다**(BE 소비 관점만 지시받음). `TX_BATCH_STATUSES` 축소(미커밋)가 fe 에 미치는 영향은 확인하지 않았다.
5. **미커밋 변경 위에서 감사했다.** `packages/shared/src/statuses.ts`·`statuses.spec.ts` 는 작업 트리 상태(S15P21A503-423 진행 중)를 읽었다. `develop` 커밋 상태에서는 `TX_BATCH_STATUSES` 에 `MINED`·`CONFIRMED` 가 더 있다.
6. **`docs/adr/ADR-0009`·`docs/result/backend/S15P21A503-354-…` 원문을 열지 않았다.** ADR-0009 관련 서술은 코드 주석과 코디네이터가 준 사실에 의존한다.
