# [S15P21A503-304] 에러 응답 message 노출 범위를 AppException 으로 한정 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-304](https://ssafy.atlassian.net/browse/S15P21A503-304) — `[BE] 에러 응답 message 노출 범위를 AppException 으로 한정` |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **관련 티켓** | `relates to` [S15P21A503-230](https://ssafy.atlassian.net/browse/S15P21A503-230) `[BE] HTTP 에러 응답 계약 정비` |
| **브랜치** | `bugfix/S15P21A503-304-error-message-scope` |
| **계획서** | [S15P21A503-304-error-message-scope.md](../../plan/backend/S15P21A503-304-error-message-scope.md) |
| **MR** | [!198](https://lab.ssafy.com/s15-blockchain-pred-sub1/S15P21A503/-/merge_requests/198) → `develop` |
| **결과** | 에러 응답의 `message` 판정 기준을 **상태 코드 → 예외 종류**로 바꿨다. 프레임워크 영문 문구가 사용자 화면에 새지 않고, 프론트의 한국어 폴백 표가 살아났다. |

---

## 0. 개념 정리

이 문서에 계속 나오는 세 가지부터 잡는다.

**응답 봉투** — 이 서버의 모든 실패 응답은 같은 모양이다.

```
{ success: false, error: { code, message?, details?, requestId } }
```

`message` 가 optional 인 것이 이 티켓의 주제다. **언제 채우고 언제 비우는가**를 정한다.

**두 종류의 예외**

| | 던지는 쪽 | 문구 | 예시 |
|---|---|---|---|
| `AppException` | 우리 코드 | 직접 쓴 한국어 | `'이미 사용 중인 아이디입니다.'` |
| 그 외 (`HttpException` · `Error`) | NestJS·라이브러리 | 영문 또는 내부 정보 | `'Cannot GET /api/v1/xxx'` |

`AppException` 은 `HttpException` 을 상속한다. 즉 **`instanceof HttpException` 으로는 둘을
구분할 수 없다** — 이것이 문제의 출발점이었다.

**프론트의 문구 선택** — `fe/src/app/api/client.ts` 의 `ApiError` 는 이 순서로 고른다.

```
서버가 준 message  →  코드별 한국어 표(ERROR_MESSAGES)  →  일반 폴백
```

서버가 `message` 를 항상 채우면 두 번째 칸은 영원히 도달하지 않는다.

---

## 1. 무엇이 어디에 바뀌었나 (구조)

```
be/src/common/filters/all-exceptions.filter.ts   판정 기준 변경 + 주석 2곳
be/test/app.e2e-spec.ts                          옛 계약 단언 1건 교체
docs/api_convention.md                           §3 봉투 · §4 에러 코드 서술 정정
```

동작이 바뀐 지점은 **한 곳**이다. 나머지 둘은 그 한 곳을 따라간 것이다.

### 바뀐 계약

| 던진 것 | 상태 | 이전 `message` | 이후 `message` |
|---|---|---|---|
| `AppException` | 4xx | 문구 | 문구 *(그대로)* |
| `AppException` | 5xx (`CHAIN_SEND_FAILED` 502) | `undefined` | **문구** ← 바뀜 |
| `HttpException` (프레임워크 404 등) | 4xx | 영문 문구 | **`undefined`** ← 바뀜 |
| 일반 `Error` | 500 | `undefined` | `undefined` *(그대로)* |

5xx `AppException` 을 내보내기로 한 것은 계획서 §6 의 열린 질문이었고, **A(유지)로 확정**했다.
근거는 세 가지다.

1. 직접 쓴 안전한 한국어라 내부 정보가 없다
2. `details` 는 원래부터 5xx 에서 나가고 있었다 — `message` 만 막던 쪽이 오히려 앞뒤가 안 맞았다
3. 마스킹의 대상은 **예상하지 못한 오류**이지, 골라서 실은 값이 아니다

---

## 2. 파일별 변경 (코드)

### 2-1. `be/src/common/filters/all-exceptions.filter.ts`

```diff
 const message =
-  status >= 500
-    ? undefined
-    : exception instanceof HttpException
-      ? exception.message
-      : undefined;
+  exception instanceof AppException ? exception.message : undefined;
```

세 갈래 삼항이 한 줄이 됐다. **`AppException` 인가**만 보면 되기 때문이다 —
5xx 마스킹은 별도 가드 없이 따라온다. 일반 `Error` 는 `AppException` 이 아니므로
자동으로 걸러진다.

`HttpException` import 는 남는다. 바로 위에서 상태 코드를 뽑는 데 계속 쓴다.

```ts
const status =
  exception instanceof HttpException
    ? exception.getStatus()
    : HttpStatus.INTERNAL_SERVER_ERROR;
```

주석 2곳을 실제 불변식으로 고쳤다. 이전 주석(`5xx 의 내부 메시지는 흘리지 않는다`)은
코드가 더는 상태를 보지 않으므로 읽는 사람을 잘못 이끈다.

**로깅 분기는 건드리지 않았다.** `logger.error` / `logger.warn` 은 계속 `status >= 500`
기준이며 그게 맞다 — 서버 로그에는 내부 문구가 남아야 한다.

### 2-2. `be/test/app.e2e-spec.ts`

`'4xx 는 메시지를 그대로 전달한다'` → `'프레임워크가 던진 4xx 는 문구를 내보내지 않는다'`.

이 테스트는 **이번 변경이 의도적으로 폐기한 계약**을 지키고 있었다. 테스트가 쓰는
`/boom/client` 는 `new HttpException('제목은 필수입니다', 400)` 을 던진다 —
`AppException` 이 아니다. 문구가 한국어라 그동안 문제로 보이지 않았을 뿐,
실제 프레임워크 예외는 영문이다.

```ts
expect(res.body).toMatchObject({
  success: false,
  error: { code: 'INVALID_REQUEST' },
});
expect(Object.keys((res.body as { error: object }).error).sort()).toEqual([
  'code',
  'requestId',
]);
```

두 번째 단언이 중요하다. `message` 키가 **아예 없다**는 것까지 본다 —
`undefined` 는 `JSON.stringify` 에서 키째로 빠지기 때문이다.

**반대편 테스트는 새로 만들지 않았다.** `AppException` 의 문구가 살아 있다는 것은
같은 파일의 `'AppException 의 코드가 응답에 그대로 실린다'`(`/boom/domain`, 409)가
이미 단언한다. 같은 성질을 두 번 검사할 이유가 없다.

### 2-3. `docs/api_convention.md`

두 곳을 고쳤다.

**§3 응답 봉투** — 판정 기준을 상태가 아니라 예외 종류로 서술하고, 프론트가 `code` 로
자기 문구를 고른다는 흐름을 적었다.

**§4 에러 코드** — 원래 문장은 이랬다.

> **5xx 는 코드·메시지를 고정값으로 마스킹**하고 상세는 서버 로그로만 남긴다.

*"상세는 서버 로그로만"* 은 **이번 변경 이전부터 사실이 아니었다.** `details` 는
상태 가드 없이 `AppException` 의 것을 그대로 내보내고, `CHAIN_SEND_FAILED` 가
`{ failure }` 를 싣는다. 기존 오류라 함께 정정했다.

---

## 3. 검증 결과

실제로 돌린 명령과 결과다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test:e2e` | **17 suites / 260 passed, 실패 0** (13 skipped · 6 todo) |
| `pnpm --filter be test` | **26 suites / 445 passed** |
| `pnpm lint` | `be` · `@app/shared` 통과 |
| `pnpm typecheck` | `be` · `fe` · `contracts` · `@app/shared` 통과 |

변경 전 상태도 실측해 두었다 — 착수 시점에 `test:e2e` 는 `app.e2e-spec.ts` 1건이
실패하고 있었고(242 passed / 1 failed), 그 1건이 2-2 에서 교체한 테스트다.

### 검증 중 만난 환경 문제

E2E 8개 스위트가 컴파일 단계에서 죽었다.

```
TypeError: Cannot read properties of undefined (reading '1')
  at point-transactions.service.ts:29  → MOCK_PAYMENT_RESULTS[1]
```

**이 티켓과 무관한 로컬 환경 문제다.** `packages/shared` 는 `dist/` 를 진입점으로
쓰는데(`package.json` 의 `main`·`exports`), 상위 커밋이 추가한 `mock-payment.ts` 가
로컬 `dist` 에 없었다 — 산출물이 하루 전 빌드본이었다.

`pnpm --filter @app/shared build` 로 해소했다. **커밋 대상이 아니다**(`dist/` 는 산출물).
`develop` 을 최신으로 당긴 뒤 BE 테스트를 돌리는 사람은 같은 것을 만난다.

---

## 4. 아직 안 끝난 것 / 남은 위험

**완료 기준 7개는 전부 채웠다.** 아래는 범위 밖으로 남긴 것들이다.

### 4-1. 5xx `AppException` 문구를 단언하는 테스트가 없다

`CHAIN_SEND_FAILED`(502)의 문구가 나가는 것은 이번에 새로 생긴 동작인데,
`admin-create-event.e2e-spec.ts` 는 그 경로에서 `message` 를 단언하지 않는다.
회귀를 잡을 그물이 없다는 뜻이다. 별도 티켓으로 단언을 붙이는 편이 좋다.

### 4-2. 프론트에서 눈으로 확인하지 않았다

이 변경의 목적 절반은 FE 의 `ERROR_MESSAGES` 표를 살리는 것인데,
**브라우저에서 실제로 한국어가 뜨는지는 보지 않았다.** BE 응답 계약 수준까지만 검증했다.
FE 는 이 티켓에서 한 줄도 건드리지 않았으므로 코드 위험은 없지만,
"404 에서 한국어가 뜬다"는 수동 확인은 남아 있다.

### 4-3. `details` 의 5xx 노출은 그대로 뒀다

`CHAIN_SEND_FAILED` 가 `{ failure: 'INSUFFICIENT_GAS_FUNDS' }` 같은 값을 클라이언트로
내보낸다. 운영 상태를 조금 드러내는 값이라 판단이 갈릴 수 있으나,
**이번 변경 이전부터 있던 동작**이라 문서에 사실만 적고 동작은 건드리지 않았다.
바꾸려면 이 값을 보고 있는 쪽(FE·운영)의 합의가 먼저다.

### 4-4. 프레임워크 4xx 의 문구가 이제 서버 로그에만 남는다

`Cannot GET /api/v1/xxx` 가 응답에서 사라졌다. 개발 중 라우트 오타를 디버깅할 때
브라우저만 보면 `NOT_FOUND` 코드만 보인다. `requestId` 로 서버 로그를 찾으면 되지만
한 단계 늘었다 — 의도한 트레이드오프다.
