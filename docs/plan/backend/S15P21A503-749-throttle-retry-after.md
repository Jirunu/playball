# [BE] 429 응답에 제한이 풀릴 때까지 남은 시간 싣기

| | |
|---|---|
| **티켓** | [S15P21A503-749](https://ssafy.atlassian.net/browse/S15P21A503-749) · 작업 · `BE` · Medium · SP 1 · 4주차 스프린트 |
| **브랜치** | `feature/S15P21A503-749-throttle-retry-after` (base: `develop` @ `5446fd90`) |
| **담당** | 이예준 |
| **상위 에픽** | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) |
| **짝** | [750](https://ssafy.atlassian.net/browse/S15P21A503-750) `[FE] 카운트다운 표시` — 이 티켓이 **`blocks`** 한다 |

**완료 기준**

- 429 응답의 `error.details` 에 남은 초가 실린다
- 숫자가 실제 상한 주기와 맞는다 (댓글 작성은 분당 20회 · `blockDuration` 미설정이라 `ttl` 로 떨어져 최대 60초)
- 기존 `error.code` 는 `TOO_MANY_REQUESTS` 그대로다 — 화면 분기가 안 깨진다
- 단위 테스트로 값이 실리는 것을 못 박았다
- `api_convention` 의 오류 봉투 설명에 이 필드를 적었다

---

## 1. 왜 이 작업이 필요한가

댓글을 연달아 쓰다 상한에 걸리면 *"요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요."* 만 나간다. **"잠시" 가 얼마인지 알 수 없다.** 3초인지 1분인지 모른 채 계속 눌러 보게 되고, 누를 때마다 카운터가 다시 올라가는 구조라면 더 나빠진다.

화면이 카운트다운을 띄우려면 **남은 초**가 필요한데 서버가 안 준다.

## 2. 현재 상태

`AppThrottlerGuard` 가 거절 예외를 이 저장소 표준 봉투로 바꾸는데, **인자를 아예 안 받는다.**

```ts
protected throwThrottlingException(): Promise<void> {   // ← 인자 없음
  throw new AppException(ERROR_CODES.TOO_MANY_REQUESTS, HttpStatus.TOO_MANY_REQUESTS, '요청이 너무 잦습니다. …');
}
```

실제 시그니처는 `(context: ExecutionContext, detail: ThrottlerLimitDetail)` 이고, `detail` 안에 필요한 값이 **이미 들어 있다**(`@nestjs/throttler` 6.5.0 실물 확인).

| 필드 | 뜻 |
|---|---|
| `timeToBlockExpire` | **막힘이 풀릴 때까지 남은 초** — 라이브러리가 `Retry-After` 헤더에 싣는 값과 같다 |
| `timeToExpire` | 현재 창(window)이 끝날 때까지 남은 초 |
| `limit` · `ttl` · `totalHits` | 상한·주기·현재 횟수 |

### 🔴 왜 `Retry-After` 헤더를 쓰지 않나

라이브러리가 이미 헤더를 내보낸다(`throttler.guard.js:121`). 그런데 **브라우저가 못 읽는다** — 교차 출처 응답에서 JS 가 볼 수 있는 헤더는 `Access-Control-Expose-Headers` 에 적힌 것뿐이고, 이 저장소의 CORS 설정(`bootstrap.ts`)에 `Retry-After` 가 없다.

헤더를 노출하는 길도 있지만 **봉투에 싣는 쪽이 짧다.**

| | 헤더 노출 | **`details` 에 싣기** |
|---|---|---|
| CORS 설정 | 고쳐야 한다 | 그대로 |
| FE 배선 | `apiRequest` 가 헤더를 안 꺼낸다 — 새로 깔아야 한다 | **`ApiError.details` 가 이미 들고 온다** |
| 적용 범위 | 헤더는 이 가드가 내는 429 에만 | 같음 |

FE 는 [client.ts:203](../../../fe/src/app/api/client.ts#L203) 에서 봉투의 `details` 를 그대로 `ApiError` 에 옮긴다. **추가 배선이 0 이다.**

### `blockDuration` 이 없으면 `ttl` 로 떨어진다

`throttler.guard.js:84` — `blockDuration || ttl`. 이 저장소는 어디서도 `blockDuration` 을 주지 않으므로 **막힘 시간 = 그 경로의 `ttl`** 이다. 댓글 작성은 `THROTTLE_COMMENT_TTL_MS=60_000` 이라 최대 60초.

## 3. 무엇을 할 것인가

### 3-1. `be/src/common/guards/app-throttler.guard.ts`

시그니처를 제대로 받고 남은 초를 `details` 에 싣는다.

```ts
protected throwThrottlingException(
  _context: ExecutionContext,
  detail: ThrottlerLimitDetail,
): Promise<void> {
  throw new AppException(
    ERROR_CODES.TOO_MANY_REQUESTS,
    HttpStatus.TOO_MANY_REQUESTS,
    '요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.',
    { retryAfterSec: … },
  );
}
```

🔴 **객체로 싣는다** (`{ retryAfterSec }`), 숫자만 덜렁 넣지 않는다. `details` 는 전역 429 전부가 쓰게 되므로 나중에 다른 값을 더할 때 모양이 깨지면 되돌리기 번거롭다. 기존 선례(`VALIDATION_FAILED` 의 `{ field, reasons }[]`)도 코드마다 모양이 다른 구조다.

⚠️ **0 이하를 내보내지 않는다.** 저장소 구현상 `timeToBlockExpire` 가 0 이나 음수가 될 수 있는데, 화면이 그대로 세면 *"0초 남음"* 이 멈춰 보인다. **최소 1** 로 올린다.

### 3-2. `be/src/common/guards/app-throttler.guard.spec.ts` (신규)

이 가드에 **테스트가 하나도 없다.** 새로 만든다 — 이 티켓이 시그니처를 바꾸므로(인자 없음 → 인자 둘) 잘못 맞추면 라이브러리가 조용히 `undefined` 를 넘긴다.

| 케이스 | 무엇 |
|---|---|
| `details` 에 남은 초가 실린다 | `{ retryAfterSec: 37 }` |
| `code` 가 그대로다 | `TOO_MANY_REQUESTS` · 429 |
| 0 이하는 1 로 올린다 | `timeToBlockExpire: 0` → `retryAfterSec: 1` |

### 3-3. `docs/api_convention.md`

오류 봉투 절의 `TOO_MANY_REQUESTS` 설명에 이 필드를 적는다.

## 4. 함정과 대응

### 4-1. 🔴 이 가드는 **전역**이다

`app.module.ts` 에 전역 가드로 등록되어 있고 **가장 앞**이다. 즉 이 변경은 댓글뿐 아니라 **저장소의 모든 429** 에 적용된다.

위험은 낮다 — `details` 는 **추가**되는 필드이고 `code`·`message`·`status` 는 그대로다. 기존에 `details` 를 안 보던 화면은 영향이 없다. 그래도 범위가 넓다는 것은 결과 문서에 적는다.

### 4-2. ⚠️ 시그니처를 잘못 맞추면 **조용히 깨진다**

부모 클래스의 `throwThrottlingException` 을 오버라이드하는데, 인자 개수가 달라도 TypeScript 는 **더 적게 받는 것을 허용한다**(현재 코드가 그 상태다). 반대로 타입을 틀리게 적으면 컴파일이 막히지만, **런타임에 `detail` 이 `undefined` 로 오는 경우**는 타입만으로 못 잡는다.

그래서 단위 테스트가 가드를 **직접 호출**해 값이 실리는지 본다.

### 4-3. ⚠️ e2e 로는 검증되지 않는다

`.env.test` 가 `THROTTLE_DEFAULT_LIMIT=100000` 으로 상한을 꺼 둔다(그래야 e2e 175건이 429 로 안 깨진다 — `app.module.ts` 주석). **723 이 같은 이유로 레이트리밋 e2e 를 포기했다.** 단위 테스트 + 수동 확인으로 대신한다.

### 4-4. ⚠️ 시연 환경에서 `ThrottlerGuard` 는 **IP 로 센다**

이 티켓이 만드는 문제는 아니지만 관련이 있다. 같은 와이파이를 쓰는 여러 명이 한 덩어리로 합산되므로, **본인은 한 번도 안 눌렀는데 카운트다운이 뜨는** 상황이 나올 수 있다. 문구가 사용자를 탓하지 않는 지금 형태(*"요청이 너무 잦습니다"*)를 유지하는 이유이기도 하다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| `details` 에 남은 초가 실린다 | 단위 (가드 직접 호출) |
| 0 이하가 1 로 올라간다 | 단위 |
| `code`·`status` 가 안 바뀐다 | 단위 |
| **실물** | 로컬 dev 서버에 댓글을 상한(20회/분) 넘게 연속 POST → 429 응답 JSON 에 숫자가 오는지, 그 값이 줄어드는지 |
| 회귀 | `pnpm --filter be test` |
| 타입·린트 | `pnpm lint` · `pnpm typecheck` — MR 직전 각각 한 번 |

## 6. 하지 않을 것

- **화면 카운트다운** — [750](https://ssafy.atlassian.net/browse/S15P21A503-750) 이다
- **`Retry-After` 헤더 CORS 노출** — §2 대로 봉투로 간다. 둘 다 하면 같은 정보가 두 경로로 나가 어느 쪽이 정본인지 흐려진다
- **`blockDuration` 도입** — 지금은 `ttl` 로 떨어지는 동작이 의도대로다. 바꾸면 상한 설계를 다시 봐야 한다
- **상한값 조정** — 이 티켓은 *알려주는* 것까지다

## 7. 열린 질문

없다. `details` 모양(`{ retryAfterSec }`)은 착수 전에 확인받았다.
