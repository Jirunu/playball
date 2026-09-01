# [S15P21A503-232] 에러 응답 requestId 생성과 로그 연동 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-232](https://ssafy.atlassian.net/browse/S15P21A503-232) — `[BE] 에러 응답 requestId 생성과 로그 연동` |
| **브랜치** | `feature/S15P21A503-232-request-id` |
| **계획서** | [`docs/plan/backend/S15P21A503-232-request-id.md`](../../plan/backend/S15P21A503-232-request-id.md) |
| **담당** | 이예준 · SP 3 → **1** |

**한 줄 결과** — 모든 에러 응답에 `requestId` 를 싣고 같은 값을 서버 로그에 남겼다.
**계획서가 설계한 미들웨어는 구현 중에 불필요한 것으로 드러나 지웠다** — 실제 변경은
필터 한 파일이다.

---

## §0. 무엇이 문제였나

`-230` 이 4xx 도 로그에 남기도록 고쳐서 **400 이 왜 났는지는** 남는다.

```ts
this.logger.warn({ status, code, details });
```

**그런데 그 로그가 어느 요청의 것인지 알 방법이 없었다.** 사용자가 "오류가 났어요" 라고
하면 같은 시각의 여러 줄 중 무엇이 그 사람 것인지 고를 수 없다.

프론트는 이미 기다리고 있었다 — `fe/src/app/types.ts` 의 `ApiFailure` 가
`error.requestId?` 를 optional 로 두고 있다.

---

## §1. 구조 — 무엇이 바뀌었나

```text
be/src/common/filters/all-exceptions.filter.ts   수정  id 생성 + 응답 + 로그
be/src/common/swagger/envelope.ts                수정  ApiErrorBody 에 필드
be/test/app.e2e-spec.ts                          수정  requestId 단언 7건 + 기존 2건 조정
be/test/auth-login.e2e-spec.ts                   수정  보안 단언 하나 손질 (§3-2)
```

**신규 파일이 없다.** 계획서는 `request-id.middleware.ts` 를 만들 예정이었다.

---

## §2. 코드 — 계획을 두 번 줄였다

### 2-1. 1차 축소 — `AsyncLocalStorage` 를 쓰지 않았다

티켓 본문이 *"AsyncLocalStorage 도입 여부 판단이 여기 들어간다. 이 티켓에서 가장 불확실한
부분이다"* 라고 적어 두었다. **측정으로 답이 나왔다.**

`new Logger(` 를 쓰는 파일 7개를 전수 확인한 결과, **요청 컨텍스트에서 로그를 쓰는 곳이
`all-exceptions.filter.ts` 하나뿐**이었다. 나머지 여섯은 인덱서 폴러 · replay CLI ·
부팅 로그로 애초에 요청 안이 아니다.

ALS 의 값은 "여러 로그 지점이 같은 id 를 자동으로 물고 간다" 는 것이다. **물고 갈 지점이
하나면 값이 없다.** 게다가 커스텀 `LoggerService` + `app.useLogger()` 가 딸려 와서
로그 포맷이 전역으로 바뀐다 — 다른 파트까지 영향을 받는다.

### 2-2. 2차 축소 — 미들웨어도 불필요했다

계획서 §3-2 는 이 구조를 설계했다.

```
미들웨어가 req.requestId 를 붙임  →  필터가 읽어서 응답·로그에 사용
```

만들고 나서 **미들웨어 등록을 지워 보니 테스트가 하나도 깨지지 않았다.**

```
app.use(requestIdMiddleware) 주석 처리  →  18 passed, 0 failed
```

이유는 필터에 넣어 둔 폴백(`req.requestId ?? randomUUID()`) 때문이었다. 그 폴백은 Nest 내장
body-parser 가 먼저 던지는 경우(깨진 JSON)를 위한 것이었는데, **결과적으로 미들웨어 전체를
대체하고 있었다.**

그래서 뒤집었다 — **필터가 직접 만든다.**

```ts
const requestId = randomUUID();
```

| | 미들웨어 방식 | 채택한 방식 |
|---|---|---|
| 파일 | 신규 1개 + 배선 | 없음 |
| body-parser 이전 예외 | 폴백이 필요 | **구멍이 없다** |
| 완료 기준 충족 | ✅ | ✅ |
| 검증 가능 | ❌ 지워도 안 깨진다 | ✅ 지우면 7건 깨진다 |

**쓰는 곳이 하나면 만드는 곳도 하나여야 한다**(CLAUDE.md 2-2). 두 번째 소비자가 생기면
그때 미들웨어로 올리면 되고, 그 판단 근거를 필터 주석에 남겼다.

### 2-3. 5xx 로그에서 스택을 잃지 않았다

`-230` 은 `this.logger.error(exception)` 로 예외를 메시지 자리에 넘겼다. 거기에는
`requestId` 를 실을 자리가 없다.

```ts
this.logger.error(
  { requestId, status, code },
  exception instanceof Error ? exception.stack : undefined,
);
```

Nest `Logger.error(message, stack?)` 의 2번째 인자로 스택을 넘기면 **한 항목**에 id 와
스택이 함께 남는다. 두 번 호출하면 id 가 한 줄에만 붙어 나머지를 못 찾는다.

### 2-4. 성공 응답 봉투는 넓히지 않았다

완료 기준이 에러 응답이고, `ResponseInterceptor` 를 건드리면 **전 엔드포인트 응답 모양이
바뀐다.** `X-Request-Id` 응답 헤더도 넣지 않았다 — 읽을 클라이언트 코드가 아직 없다.

이 결정이 검증에서 값을 했다 — 다른 스펙에 남아 있던 성공 응답 `toEqual` 네 곳이 **하나도
깨지지 않았다.**

---

## §3. 검증 결과

### 3-1. 양쪽 방향으로 일부러 깨뜨렸다

**설정을 넣었는데 원래도 통과했을 테스트면 초록불만 하나 는 것이다.**

| 심은 위반 | 결과 |
|---|---|
| 미들웨어 등록 제거 | **0건 실패** → 미들웨어가 불필요하다는 증거 (§2-2) |
| 응답에서 `requestId` 제거 | ✅ **7건 실패** |
| 로그에서 `requestId` 제거 | ✅ **1건 실패** (완료 기준 단언) |

첫 줄이 이 티켓에서 가장 값이 있었다 — 그것 때문에 파일 하나와 배선을 지웠다.

### 3-2. 남의 보안 테스트를 깨뜨렸고, 성질을 지켜서 고쳤다

`auth-login.e2e-spec.ts`(`-170` 이 머지한 스펙)가 깨졌다.

```ts
it('없는 아이디와 틀린 비밀번호의 응답이 같다', ...)
  expect(missing.body).toEqual(wrong.body);
```

**이 테스트가 지키는 것은 사용자 열거(user enumeration) 방지다** — 응답만 보고 아이디
존재 여부를 알 수 없어야 한다. `requestId` 는 요청마다 달라야 하므로 두 봉투가 **설계상**
달라진다.

`toEqual` 을 느슨하게 푸는 대신 **의도를 그대로 두고 비교 대상을 좁혔다.**

```ts
const distinguishable = (response) => {
  const { code, message } = asError(response).error;
  return { code, message };
};
expect(distinguishable(missing)).toEqual(distinguishable(wrong));
// 두 id 가 실제로 다른지도 확인한다 — 같으면 재사용되고 있다는 뜻이다
expect(asError(missing).error.requestId).not.toBe(asError(wrong).error.requestId);
```

**매 요청 달라지는 값은 아이디 존재 여부의 단서가 되지 않는다.** 그리고 단언을 하나
**추가**했다 — id 가 재사용되지 않는지까지 본다.

### 3-3. 새로 추가한 단언 7건

| | |
|---|---|
| 4xx 응답에 실린다 | UUID 모양 |
| **5xx 응답에도 실린다** | 메시지를 가리므로 단서가 이것뿐이다 |
| 프레임워크 404 에도 실린다 | `AppException` 이 아닌 폴백 경로 |
| 요청마다 새로 생긴다 | 2건이 서로 다름 |
| **동시 5건이 섞이지 않는다** | 전부 UUID, 중복 0 |
| **순차 20건이 겹치지 않는다** | 규모를 보는 쪽 (§3-5) |
| **응답과 로그의 값이 같다** | 완료 기준 그 자체 |
| 성공 응답 모양 불변 | 봉투를 넓히지 않았음 |

### 3-4. 전체

```powershell
pnpm --filter be test        # 185 passed (10 suites)
pnpm --filter be test:e2e    # 82 passed · 8 todo (5 suites) · 로컬 3회 연속 동일
pnpm --filter @app/shared test  # 50 passed
pnpm depcruise               # no violations (109 modules / 297 deps)
pnpm lint · pnpm typecheck   # 통과
```

작업 전에 팀 요청으로 **DB 마이그레이션을 적용했다** — `pnpm migrate` → `pnpm generate`,
그리고 테스트 DB(5443)에 `migrate deploy`. 테스트 DB 는 `erd_v43` 까지 두 개 밀려 있었다.


### 3-5. 로컬은 통과하는데 CI 에서만 깨졌다 — supertest 가 서버를 닫고 있었다

MR 을 올린 뒤 CI 에서 두 건이 깨졌다. **둘 다 내 테스트의 결함이었고, 운영 코드는
아니었다.** 하나씩 원인이 달랐다.

**(1) 로그 단언이 남의 요청을 집고 있었다.**

```ts
const logged = warn.mock.calls[0][0];   // ← 앞 테스트의 요청이 아직 처리 중이면 그것을 집는다
```

느린 CI 컨테이너에서는 앞 테스트의 응답이 끝난 뒤에도 필터의 로그가 남을 수 있다.
`calls[0]` 을 집는 대신 **전체 호출에서 찾는 방식**으로 바꿨다.

```ts
const loggedIds = warn.mock.calls.map((call) => (call[0] as { requestId?: string }).requestId);
expect(loggedIds).toContain(requestIdOf(res.body));
```

같은 이유로 스파이 복원을 테스트 본문에서 `afterEach` 로 옮겼다 — 본문에 두면
**실패한 테스트가 스파이를 남겨** 다음 테스트를 오염시킨다.

**(2) 동시 요청에서 `ECONNRESET` 이 났다.**

동시 개수를 20 → 5 로 줄여도 계속 났다. 개수 문제가 아니었다. supertest 소스에 답이 있었다.

```js
if (!addr) this._server = app.listen(0);          // serverAddress()
if (server && server._handle) server.close(...)   // end()
```

**supertest 는 서버가 안 열려 있으면 자기가 열고, 응답을 받으면 닫는다.** 순차 요청이면
무해하다 — 다음 요청이 다시 연다. 그런데 동시에 띄우면 **먼저 끝난 하나가, 나머지가 아직
쓰고 있는 같은 서버를 닫아 버린다.** 로컬(윈도우)에서는 60건을 동시에 띄워도 전부 먼저
끝나 버려서 드러나지 않았고, 느린 CI 컨테이너에서만 났다.

`beforeAll` 에서 서버를 한 번 열어 두는 것으로 고쳤다. `addr` 이 있으면 supertest 가
`_server` 를 잡지 않으므로 닫지도 않는다.

```ts
await new Promise<void>((resolve) => {
  app.getHttpServer().listen(0, resolve);
});
```

> **로컬에서 재현하지 못했다.** 60건 동시로 올려 봐도 로컬은 통과한다. 그래서 이 진단은
> 재현이 아니라 **supertest 소스를 읽어서** 확정했다. 확정 근거는 위 두 줄이다.

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. "동시 요청" 단언이 증명하는 것과 못 하는 것

동시 5건 · 순차 20건이 전부 다르면 **id 가 공유되지 않는다**는 것은 증명된다. "각 응답이 자기 요청의 id 를
받았다" 는 것까지는 직접 증명하지 못한다.

다만 채택한 구조에서는 **구조적으로 어긋날 수 없다** — `randomUUID()` 가 `catch()` 안의
지역 상수이고 공유 저장소가 없다. 미들웨어 방식(요청 객체에 붙이는 것)보다도 공유 면적이
작다.

### 4-2. 남은 위험

| 위험 | 내용 |
|---|---|
| **성공 요청은 추적할 수 없다** | id 가 에러 시점에 생기므로 성공 응답에는 없다. 성공했는데 결과가 이상한 경우를 추적하려면 그때 헤더나 봉투 확장을 결정해야 한다 |
| **로그 한 줄이 전부다** | 요청의 "처리 과정" 이 아니라 "실패한 사실" 만 남는다. 요청 경로에 로그 지점이 늘면 ALS 가 필요해지고, 그때 필터의 한 줄을 미들웨어로 올린다 |
| **로그 형식을 단언하는 테스트** | `Logger.prototype.warn` 을 스파이해 첫 인자의 `requestId` 를 본다. 로그 형식이 바뀌면 깨진다. 다만 "응답과 로그가 같은 값" 이 완료 기준 자체라 다른 방법이 없다 |

### 4-3. 실행하지 못한 검증

**실제 운영 로그에서 검색해 보지 않았다.** e2e 는 `Logger` 를 스파이해 인자를 확인하는
방식이라, 콘솔에 실제로 출력된 문자열에서 `grep` 이 되는지는 확인하지 않았다. Nest 기본
`ConsoleLogger` 가 객체를 JSON 으로 직렬화해 출력하므로 문제없다고 보지만, 확인한 것은
아니다.

**CI 에서만 나던 `ECONNRESET` 을 로컬에서 재현하지 못했다**(§3-5). 고친 근거는 재현이
아니라 supertest 소스이며, **CI 가 초록불이 되는 것으로만 확인된다.**

### 4-4. SP 를 3 에서 1 로 내렸다

원래 3 을 잡은 이유가 `AsyncLocalStorage` 판단이었다. 그것이 "쓰지 않는다" 로 정리되고
미들웨어까지 빠지면서 실제 작업은 필터 한 파일 + 문서 한 줄 + 테스트였다.
**번다운을 정직하게 유지하려고 내렸다.**
