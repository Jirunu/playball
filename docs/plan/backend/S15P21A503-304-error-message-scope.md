# [S15P21A503-304] 에러 응답 message 노출 범위를 AppException 으로 한정 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-304](https://ssafy.atlassian.net/browse/S15P21A503-304) — `[BE] 에러 응답 message 노출 범위를 AppException 으로 한정` |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **관련 티켓** | `relates to` [S15P21A503-230](https://ssafy.atlassian.net/browse/S15P21A503-230) `[BE] HTTP 에러 응답 계약 정비` |
| **브랜치** | `bugfix/S15P21A503-304-error-message-scope` (`origin/develop` 기준) |
| **담당** | 이예준 |
| **우선순위** | Medium |
| **스토리 포인트** | 1 |

---

## 완료 기준 (티켓 명시)

1. 프레임워크가 던진 4xx 응답에 `message` 가 실리지 않는다 (`code` 로만 온다)
2. `AppException` 의 문구는 그대로 나간다
3. 일반 `Error` 의 5xx 마스킹이 유지된다 (내부 메시지·접속 문자열 비노출)
4. `app.e2e-spec.ts` 의 옛 계약 단언이 새 계약으로 교체된다
5. `pnpm test` / `test:e2e` 전부 통과
6. `docs/api_convention.md` 의 5xx message 서술이 실제 동작과 일치한다
7. `all-exceptions.filter.ts` 의 낡은 주석 2곳이 정정된다

---

## 1. 왜 이 작업이 필요한가 (배경)

FE·BE 계약 전수 대조 중에 발견한 문제다.

`AllExceptionsFilter` 는 4xx 일 때 `HttpException.message` 를 조건 없이 내보내고 있었다.
`AppException` 이 실은 문구는 직접 쓴 한국어라 문제가 없지만, **NestJS 가 스스로 만든 예외는
영문 그대로 나간다.** 라우트 오타로 404 가 나면 사용자 화면에 `"Cannot GET /api/v1/xxx"` 가
그대로 표시된다.

같은 원인으로 프론트가 준비해 둔 코드→문구 표가 죽어 있었다.
`fe/src/app/api/client.ts` 의 `ApiError` 는 `message ?? ERROR_MESSAGES[code] ?? FALLBACK`
순서로 문구를 고르는데, 서버가 4xx `message` 를 **항상** 채우므로 첫 번째에서 끝난다.
표에 있는 9개 코드는 전부 4xx 용이라 단 한 번도 쓰이지 않는다.

즉 한 가지 원인이 두 가지 증상을 만든다 — **영문 문구가 새고, 한국어 폴백은 못 쓴다.**

> 코드 변경 자체는 이미 반영돼 있다(작업 브랜치의 미커밋 변경). 이 계획서는 그 변경을
> 확정하고 **테스트·주석·컨벤션 문서를 실제 동작에 맞추는** 나머지 절반을 다룬다.

---

## 2. 현재 상태

### 2-1. 필터 (`be/src/common/filters/all-exceptions.filter.ts`) — 변경 적용됨

```diff
 const message =
-  status >= 500
-    ? undefined
-    : exception instanceof HttpException
-      ? exception.message
-      : undefined;
+  exception instanceof AppException ? exception.message : undefined;
```

`HttpException` import 는 `getStatus()` 에서 계속 쓰이므로 미사용이 되지 않는다.

### 2-2. 깨진 테스트 1건 — `be/test/app.e2e-spec.ts:160`

```
● 응답 계약 (e2e) › 실패 응답 › 4xx 는 메시지를 그대로 전달한다
  - "message": "제목은 필수입니다"
```

`/boom/client` 가 던지는 것은 `new HttpException('제목은 필수입니다', 400)` 로
**`AppException` 이 아니다.** 즉 이 테스트는 **이번 변경이 의도적으로 폐기한 계약**을
지키고 있다. 코드를 되돌릴 것이 아니라 테스트를 새 계약으로 뒤집어야 한다.

두 번째 단언(`Object.keys(...)` 가 `['code','message','requestId']`)도 같이 깨진다 —
첫 단언에서 멈춰 아직 드러나지 않았을 뿐이다.

### 2-3. 낡은 주석 2곳 — 같은 파일

| 위치 | 현재 문구 | 문제 |
|---|---|---|
| 파일 상단 `@description` | `... 5xx 서버 에러를 마스킹한다` | 판정 기준이 status 가 아니게 됐다 |
| `message` 선언 위 (59행) | `// 5xx 의 내부 메시지는 클라이언트에 흘리지 않는다` | 코드가 더는 status 를 보지 않는다 |

### 2-4. 컨벤션 문서 2곳 — `docs/api_convention.md`

| 행 | 문구 |
|---|---|
| 102 | `5xx 에서는 내부 메시지가 새지 않도록 undefined 로 나간다.` |
| 155 | `**5xx 는 코드·메시지를 고정값으로 마스킹**하고 상세는 서버 로그로만 남긴다.` |

155행의 *"상세는 서버 로그로만"* 은 **이번 변경 이전부터 사실이 아니었다.**
`details` 는 status 가드 없이 `AppException` 의 것을 그대로 내보내고 있고,
`CHAIN_SEND_FAILED`(502)가 `{ failure }` 를 싣는다. 기존 오류이므로 함께 정정한다.

### 2-5. 테스트 현황 (변경 적용 상태에서 실측)

```
pnpm --filter be test       → 25 suites / 420 tests 전부 통과
pnpm --filter be test:e2e   → 242 통과 / 1 실패 (위 2-2)
```

---

## 3. 무엇을 할 것인가 (변경 상세)

### 3-1. `be/test/app.e2e-spec.ts` — 옛 계약 단언 교체

`'4xx 는 메시지를 그대로 전달한다'` 를 아래로 바꾼다. 이름도 새 계약을 말하도록 고친다.

```ts
it('프레임워크가 던진 4xx 는 문구를 내보내지 않는다', async () => {
  // 화면 문구는 code 로 고른다 — 프레임워크 영문("Cannot GET ...")이 사용자에게
  // 새는 것을 막는다. 의도적으로 실은 문구는 아래 'AppException' describe 가 본다.
  const res = await request(app.getHttpServer())
    .get('/api/v1/boom/client')
    .expect(400);

  expect(res.body).toMatchObject({
    success: false,
    error: { code: 'INVALID_REQUEST' },
  });
  expect(Object.keys((res.body as { error: object }).error).sort()).toEqual([
    'code',
    'requestId',
  ]);
});
```

`AppException` 문구가 살아 있다는 반대편은 같은 파일 196행
`'AppException 의 코드가 응답에 그대로 실린다'` 가 이미 덮으므로 **테스트를 새로 만들지 않는다.**

### 3-2. `be/src/common/filters/all-exceptions.filter.ts` — 주석 2곳 정정

실제 불변식(`AppException 이 실은 문구만 내보낸다`)을 적고, 왜 그런지(프레임워크 영문 차단)를
한 줄 남긴다. 코드는 건드리지 않는다.

### 3-3. `docs/api_convention.md` — 102행 · 155행 정정

- 102행: 판정 기준을 status 가 아니라 **예외 종류**로 서술
- 155행: 5xx 마스킹의 실제 범위를 적고, `details` 가 나간다는 사실을 반영

---

## 4. 검증 계획

```text
1. [깨진 테스트 회복] → app.e2e-spec.ts 19건 전부 통과
   - 검증 명령: pnpm --filter be test:e2e app.e2e-spec
2. [E2E 전체 회귀]   → 262건 중 실패 0
   - 검증 명령: pnpm --filter be test:e2e
3. [단위 전체 회귀]   → 420건 전부 통과
   - 검증 명령: pnpm --filter be test
4. [정적 분석]       → MR 직전 각각 한 번만
   - 검증 명령: pnpm lint / pnpm typecheck
```

---

## 5. 하지 않을 것 (범위 제한)

- **`STATUS_FALLBACK_CODE` 표를 건드리지 않는다.** 404→`NOT_FOUND` 등 매핑은 그대로 맞고,
  이번 변경이 그 표를 비로소 쓸모 있게 만든다.
- **`details` 의 5xx 노출을 이 티켓에서 바꾸지 않는다.** 기존 동작이고, 바꾸면
  `CHAIN_SEND_FAILED` 의 `failure` 를 보고 있는 쪽에 영향이 간다. 문서에 사실만 적는다.
- **FE 를 건드리지 않는다.** `client.ts` 의 표는 수정 없이 그대로 살아난다.
- **로깅(`logger.warn` / `logger.error`) 분기를 건드리지 않는다.** 그쪽은 계속 status 기준이며
  그게 맞다 — 서버 로그에는 내부 문구가 남아야 한다.

---

## 6. 열린 질문 — **착수 전 확인 필요**

**5xx `AppException` 의 문구를 내보낼 것인가?**

`status >= 500` 가드가 사라지면서 5xx `AppException` 의 문구도 함께 나가게 됐다.
저장소 전체에서 해당하는 것은 하나뿐이다.

| 위치 | 상태 | 문구 | 이전 | 이후 |
|---|---|---|---|---|
| `betting-events.service.ts:362` `CHAIN_SEND_FAILED` | 502 | `'체인에 요청을 보내지 못했습니다.'` | `undefined` | 문구 나감 |

**A. 유지 (권장)** — 직접 쓴 안전한 한국어이고, 화면이 폴백 대신 제대로 된 안내를 받는다.
`details` 가 이미 5xx 에서 나가고 있어 앞뒤도 맞는다. 문서 2곳을 새 규칙으로 고친다.

**B. 되돌리기** — `status < 500 &&` 를 다시 붙인다. 문서는 그대로 두면 된다.
대신 `CHAIN_SEND_FAILED` 는 화면에서 일반 폴백 문구로만 보인다.

> **A 를 권한다.** 다만 `docs/api_convention.md` 의 5xx 규약을 바꾸는 결정이라
> 조용히 고르지 않고 여기서 확인받는다. B 를 고르면 3-3 의 문서 작업이 사라지고
> 필터 코드가 한 줄 늘어난다.
