# [BE] 429 응답에 제한이 풀릴 때까지 남은 시간 싣기 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-749](https://ssafy.atlassian.net/browse/S15P21A503-749) |
| **브랜치** | `feature/S15P21A503-749-throttle-retry-after` (base: `develop` @ `5446fd90`) |
| **계획서** | [docs/plan/backend/S15P21A503-749-throttle-retry-after.md](../../plan/backend/S15P21A503-749-throttle-retry-after.md) |
| **결과** | 모든 429 응답이 `details: { retryAfterSec }` 를 싣는다. 파일 1개 수정 + 테스트 1개 신설. **DB·스키마·설정 변경 없음** |

---

## §0 개념 정리

| 말 | 뜻 |
|---|---|
| **레이트리밋 (throttle)** | 짧은 시간에 요청이 몰리면 막는 것. `@nestjs/throttler` 가 한다 |
| **429** | *Too Many Requests*. 다른 4xx 와 달리 **요청 자체는 올바르고 잠시 뒤에는 성공한다** |
| **`ttl` · `limit`** | *"`ttl` 동안 `limit` 번까지"*. 댓글 작성은 60초에 20회 |
| **`blockDuration`** | 막힌 뒤 풀릴 때까지의 시간. 이 저장소는 **어디서도 안 주므로 `ttl` 로 떨어진다** |
| **오류 봉투** | `{ success, error: { code, message, details, requestId } }`. `details` 는 코드마다 모양이 다른 부가 정보 자리다 |

## §1 무엇이 문제였나

상한에 걸리면 이 문구만 나갔다.

> 요청이 너무 잦습니다. **잠시 후** 다시 시도해 주세요.

**"잠시" 가 얼마인지 알 수 없다.** 3초인지 1분인지 모른 채 계속 눌러 보게 되고, 누를 때마다 카운터가 올라가는 구조라 더 나빠진다.

화면이 카운트다운을 띄우려면 남은 초가 필요한데, 서버는 그 값을 **이미 손에 쥐고 있으면서 버리고 있었다.**

```ts
protected throwThrottlingException(): Promise<void> {   // ← 인자 없음
```

부모(`ThrottlerGuard`)의 시그니처는 `(context, detail)` 이고 `detail.timeToBlockExpire` 가 정확히 그 값이다. **인자를 안 받도록 선언해서 통째로 버려지고 있었다.**

🔴 **이게 컴파일도 린트도 통과했다.** TypeScript 는 **더 적게 받는 오버라이드를 허용한다** — 부모보다 인자를 적게 선언하는 것은 타입상 안전하기 때문이다. 그래서 오류로 드러나지 않았다.

## §2 구조

```
be/src/common/guards/
├── app-throttler.guard.ts        ← ① 시그니처를 제대로 받고 details 에 싣는다
└── app-throttler.guard.spec.ts   ← ② 신설 (이 가드에 테스트가 하나도 없었다)

docs/api_convention.md            ← ③ 에러 코드 절에 봉투 모양 명시
```

### 응답이 어떻게 달라지는가

```json
{ "success": false,
  "error": { "code": "TOO_MANY_REQUESTS",
             "message": "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.",
             "details": { "retryAfterSec": 60 },   ← 이것이 생겼다
             "requestId": "…" } }
```

`code`·`message`·`status` 는 **하나도 안 바뀐다.** `details` 는 **추가**되는 필드라 기존에 안 보던 화면은 영향이 없다.

## §3 코드

### ① `app-throttler.guard.ts`

```ts
protected throwThrottlingException(
  _context: ExecutionContext,
  detail: ThrottlerLimitDetail,
): Promise<void> {
  throw new AppException(
    ERROR_CODES.TOO_MANY_REQUESTS,
    HttpStatus.TOO_MANY_REQUESTS,
    '요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.',
    { retryAfterSec: retryAfterSecOf(detail) },
  );
}
```

**객체로 싣는다** (`{ retryAfterSec }`), 숫자만 덜렁 넣지 않는다. `details` 는 이제 **전역 429 전부**가 쓰므로 나중에 값을 더할 때 모양이 깨지면 되돌리기 번거롭다. 기존 선례(`VALIDATION_FAILED` 의 `{ field, reasons }[]`)도 코드마다 다른 구조다.

값을 다듬는 함수를 따로 뺐다.

```ts
function retryAfterSecOf(detail: ThrottlerLimitDetail | undefined): number {
  const raw = detail?.timeToBlockExpire;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1;
  return Math.max(1, Math.ceil(raw));
}
```

세 가지를 여기서 막는다.

| | 왜 |
|---|---|
| **0 이하 → 1** | 화면이 0 을 그대로 세면 **"0초 남음" 에서 멈춰 보인다.** 최소 1 이면 카운트다운이 반드시 한 번은 줄어든다 |
| **소수 → 올림** | 3.2초 남았는데 3 을 주면 **0 이 됐을 때 아직 안 풀려 있다** |
| **`detail` 없음 → 1** | 부모가 안 넘기는 경로가 생겨도 `undefined` 를 읽다 터지지 않는다. **상한에 걸린 순간에 500 이 나는 것이 가장 나쁜 결과**다 |

### 🔴 `Retry-After` 헤더를 쓰지 않은 이유

라이브러리가 **헤더를 이미 내보내고 있다**(`throttler.guard.js:121`). 그런데 쓸 수 없다 — 교차 출처 응답에서 JS 가 읽을 수 있는 헤더는 `Access-Control-Expose-Headers` 에 적힌 것뿐이고, 이 저장소의 CORS 설정(`bootstrap.ts`)에 `Retry-After` 가 없다. **브라우저가 못 읽는다.**

노출시키는 길도 있지만 비교하면 봉투 쪽이 짧다.

| | 헤더 노출 | **`details` 에 싣기** |
|---|---|---|
| CORS 설정 | 고쳐야 한다 | 그대로 |
| FE 배선 | `apiRequest` 가 헤더를 안 꺼낸다 — 새로 깔아야 한다 | **`ApiError.details` 가 이미 옮겨 담는다** |

둘 다 하지 않는다 — 같은 정보가 두 경로로 나가면 어느 쪽이 정본인지 흐려진다.

### ② `app-throttler.guard.spec.ts` (신설)

이 가드에 **테스트가 하나도 없었다.** 시그니처가 조용히 어긋날 수 있는 자리라(§1) 가드를 **직접 호출**해 값이 실리는지 본다.

`Object.create(AppThrottlerGuard.prototype)` 로 인스턴스를 만든다 — 이 메서드는 `this` 를 안 쓰므로 스토리지·옵션 목을 잔뜩 만들 필요가 없다.

| 무엇을 보나 | 케이스 |
|---|---|
| 기존 계약이 안 깨졌나 | `AppException` 인가 · `code`/`status` 그대로인가 · 문구가 "다시 시도" 인가 |
| 남은 초가 실리나 | `37` → `{ retryAfterSec: 37 }` |
| 경계 | `0`·`-5` → `1` · `3.2` → `4` · `detail` 없음 → `1` |

## §4 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest src/common/guards` | ✅ **7 tests** (신설) |
| `pnpm --filter be test` | ✅ **73 suites / 1641 tests** |
| `pnpm lint` · `pnpm typecheck` | ✅ 각각 한 번 |

### 🔴 실물 확인 — 실제로 상한을 넘겨 봤다

로컬 dev 서버에 `user03` 으로 댓글을 연속 POST 했다.

```
[21 번째] 429 도달 — 응답 본문:
  {"code": "TOO_MANY_REQUESTS",
   "message": "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.",
   "details": {"retryAfterSec": 60},
   "requestId": "a0ca1d22-…"}
```

**21번째에서 걸렸다** — 상한이 20회/분이므로 정확하다.

값이 실제로 줄어드는지 8초 간격으로 다시 물어봤다.

```
t= 0s  status=429  retryAfterSec=34
t= 8s  status=429  retryAfterSec=26
t=16s  status=429  retryAfterSec=18
```

**8초에 정확히 8씩 줄어든다.** 화면은 이 값을 받아 1초마다 빼면 된다.

## §5 아직 안 끝난 것 / 남은 위험

### 화면은 아직 이 값을 안 쓴다

[750](https://ssafy.atlassian.net/browse/S15P21A503-750) 이 입력창 카운트다운을 만든다. 이 티켓이 750 을 `blocks` 한다 — 서버가 값을 줘야 FE 가 한 줄도 못 나간다.

### ⚠️ e2e 로는 검증되지 않는다

`.env.test` 가 `THROTTLE_DEFAULT_LIMIT=100000` 으로 상한을 꺼 둔다(그래야 e2e 전체가 429 로 안 깨진다 — `app.module.ts` 주석). **723 이 같은 이유로 레이트리밋 e2e 를 포기했다.** 단위 테스트 + §4 의 실물 확인으로 대신했다.

### ⚠️ 범위가 전역이다

이 가드는 `app.module.ts` 에 전역으로, 그것도 **가장 앞**에 등록되어 있다. 즉 이 변경은 댓글뿐 아니라 **저장소의 모든 429** 에 적용된다.

위험은 낮다고 봤다 — `details` 는 추가되는 필드이고 나머지는 그대로다. 다만 *"댓글 티켓인 줄 알았는데 전역이 바뀌었다"* 가 나중에 놀라움이 되지 않도록 여기 적어 둔다.

### ⚠️ `ThrottlerGuard` 는 사용자가 아니라 **IP 로 센다**

이 티켓이 만든 문제는 아니지만 카운트다운과 맞물린다. 같은 와이파이를 쓰는 여러 명이 한 덩어리로 합산되므로, 시연장에서 **본인은 한 번도 안 눌렀는데 "60초 남음" 이 뜨는** 상황이 나올 수 있다.

문구가 사용자를 탓하지 않는 지금 형태(*"요청이 너무 잦습니다"*)를 유지하는 이유이기도 하다. 750 에서도 *"당신이 너무 많이 썼습니다"* 류의 문구를 쓰지 않는 편이 좋다.

### dev DB 에 확인용 댓글이 쌓였다

§4 재현 과정에서 `user03` 이 댓글 20여 건을 남겼다(`레이트리밋 확인 1~20`, `x`). 시연 데이터가 아니므로 정리하는 편이 낫다.
