# S15P21A503-483 결과 — 공개 엔드포인트 레이트리밋 도입

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-483](https://ssafy.atlassian.net/browse/S15P21A503-483) |
| 브랜치 | `feature/S15P21A503-483-public-endpoint-rate-limit` (base `develop` = `5ab82d1`) |
| 계획서 | [`docs/plan/backend/S15P21A503-483-public-endpoint-rate-limit.md`](../../plan/backend/S15P21A503-483-public-endpoint-rate-limit.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 해소 | 감사 §10-3 위험 5 |

**한 줄 결과**
> 482 가 막지 못한 나머지 절반이다. 그리고 **상한보다 `trust proxy` 한 줄이 먼저**였다 — 그게 없으면 상한이 전 사용자를 한 바구니에 넣는다.

---

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| **레이트리밋** | 같은 클라이언트가 일정 시간에 보낼 수 있는 요청 수를 제한하는 것. |
| **`trust proxy`** | Express 가 `X-Forwarded-For` 헤더를 믿고 진짜 클라이언트 IP 를 읽게 하는 설정. |
| **묶음(throttler)** | `@nestjs/throttler` 의 상한 정의 단위. 이름을 붙여 여럿 둘 수 있다 — **그게 함정이었다**(§3-1). |

---

## 1. 왜 필요했나

### 1-1. 482 가 절반만 막았다

482 는 해싱을 비동기로 바꿔 **이벤트 루프가 멈추는 것**을 막았다. 그러나 scrypt 1회 33ms 라는 비용은 그대로이고, libuv 스레드풀(기본 4)이 포화되면 그 뒤는 큐에서 기다린다.

**즉 *"서버가 죽은 것처럼 보이는 것"* 은 막았고 *"CPU 를 태우는 것"* 은 아무도 안 막고 있었다.**

### 1-2. 없는 계정으로도 33ms 를 태울 수 있었다

`auth.service.ts` 는 계정이 없어도 더미 해시를 검증한다(계정 열거 방어). 의도된 설계지만, **공격자가 유효한 계정을 알 필요조차 없다**는 뜻이다.

### 1-3. 비용 축이 둘이다

| 경로 | 축 |
|---|---|
| `log-in` · `sign-up` | **CPU** — scrypt 33ms |
| `ai-questions` | **외부 LLM API 요금** — 느려지는 것이 아니라 청구서가 커진다 |

---

## 2. 구조

```text
요청
 └─ AppThrottlerGuard        ← 🔴 인증보다 앞. 상한을 넘기면 여기서 끝난다
      └─ JwtAuthGuard
           └─ 핸들러 (scrypt 33ms · LLM 호출 …)
```

```text
be/src/
├── bootstrap.ts                        ← 🔴 trust proxy
├── app.module.ts                       ← ThrottlerModule(묶음 하나) + 가드 순서
├── common/
│   ├── guards/app-throttler.guard.ts   ← 신규: 429 를 표준 봉투로
│   ├── config/env.schema.ts            ← THROTTLE_ENV + readThrottleEnv()
│   └── health/health.controller.ts     ← @SkipThrottle()
└── modules/
    ├── auth/auth.controller.ts         ← @Throttle(AUTH_THROTTLE)  (log-in · sign-up)
    └── betting-events/betting-event-ai.controller.ts ← @Throttle(AI_THROTTLE)

be/test/rate-limit.e2e-spec.ts          ← 신규 (+5)
be/.env.example · be/.env.test          ← 키 6종
```

---

## 3. 🔴 계획서 설계를 두 번 고쳐야 했다

### 3-1. 이름 붙인 묶음은 **모든 라우트에 전부 적용된다**

계획서 §3-2 는 묶음 셋(`default`·`auth`·`ai`)을 루트에 등록하고 라우트에서 이름으로 고르는 설계였다. 그대로 구현했더니 **e2e 175건이 429 로 깨졌다.**

```
● 응모 이벤트 목록·상세 조회 › 기본 페이지 정보를 돌려준다
    expected 200 "OK", got 429 "Too Many Requests"
```

`@nestjs/throttler` 는 루트에 등록된 묶음을 **전부** 모든 라우트에 적용한다. 여럿을 두는 것은 *"3초에 3회 **그리고** 1분에 100회"* 처럼 **여러 창을 겹쳐 걸 때** 쓰는 기능이다. 경로별로 **다른** 상한을 주는 수단이 아니다.

그래서 `auth`(10회/분)가 사실상 전역 상한이 됐다.

**고친 방향**: 루트에는 묶음을 **하나만** 두고, 경로별 상한은 **그 묶음을 라우트에서 덮어쓰는 것**으로 표현한다.

```ts
// app.module.ts — 묶음 하나
useFactory: (config) => [{ ttl: …DEFAULT_TTL_MS, limit: …DEFAULT_LIMIT }]

// auth.controller.ts — 그 묶음을 덮어쓴다
@Throttle({ default: { limit: AUTH_LIMIT, ttl: AUTH_TTL } })
```

> 이 사실을 **전체 스위트를 돌려서** 알았다. 신규 스펙 5건만 봤다면 전부 통과해서 넘어갔을 것이다 — 새 기능이 **기존 테스트를 어떻게 건드리는지**가 여기서 드러났다.

### 3-2. 데코레이터는 `ConfigService` 를 못 쓴다

`@Throttle` 은 **클래스 정의 시점**(모듈 import)에 평가된다. Nest 의 DI 는 그보다 나중이라 `ConfigService` 가 없다.

값을 상수로 박으면 시연 때 올릴 수 없고(계획서가 환경변수를 요구한 이유), 따로 적으면 기본값이 두 벌이 된다. 그래서 **같은 zod 정의를 공유하는 `readThrottleEnv()`** 를 뒀다.

```ts
const THROTTLE_ENV = { THROTTLE_AUTH_LIMIT: z.coerce.number()…, … } as const;

export const envSchema = z.object({ …, ...THROTTLE_ENV });
export function readThrottleEnv() { return z.object(THROTTLE_ENV).parse(process.env); }
```

부팅 검증(`envSchema`)과 데코레이터(`readThrottleEnv`)가 **같은 규칙·같은 기본값**을 쓴다.

---

## 4. 코드

### 4-1. 🔴 `trust proxy` — 상한보다 이 줄이 먼저다

```ts
app.set('trust proxy', 1);
```

BE 는 loopback 에만 바인딩되고 Host Nginx 가 `/api/v1/` 을 프록시한다(`infra/CI-CD.md`). 이 설정이 없으면 Express 는 `req.ip` 를 **연결 상대**로 보므로 **모든 요청의 IP 가 프록시 주소 하나**다.

> **그 상태로 상한을 걸면 한 사람이 채운 순간 전원이 429 다.** 막으려던 것보다 나쁜 장애다.

`1` 은 *"바로 앞 홉 하나만 믿는다"* 는 뜻이다. 더 믿으면 클라이언트가 `X-Forwarded-For` 를 지어내 상한을 우회한다.

### 4-2. 가드 순서 — 레이트리밋이 인증보다 앞

```ts
{ provide: APP_GUARD, useClass: AppThrottlerGuard },
{ provide: APP_GUARD, useClass: JwtAuthGuard },
```

뒤에 두면 상한을 넘긴 요청도 토큰 검증을 먼저 거치고, 로그인 경로에서는 그 뒤의 scrypt(33ms)까지 돈다 — **막으려던 비용을 그대로 쓰고 나서 막는 셈**이다.

⚠️ 대가가 하나 있다: 가드가 인증보다 앞이라 `req.user` 가 아직 없어 **인증 경로도 IP 로 센다**(§6-2).

### 4-3. 429 를 표준 봉투로

기본 `ThrottlerException` 은 `{ statusCode, message }` 를 던진다. 이 저장소의 계약은 `{ success, error: { code, message, requestId } }` 이고 FE 는 **`error.code` 로 분기한다.** 그대로 두면 이 경로만 모양이 달라 화면이 *"알 수 없는 오류"* 로 떨어진다.

문구는 *"요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요."* — **429 는 다른 4xx 와 달리 요청 자체가 올바르고 잠시 뒤에는 성공한다.** 사용자를 탓하는 문구를 쓰면 안 된다.

> `TOO_MANY_REQUESTS` 코드와 `AllExceptionsFilter` 의 429 매핑은 **이미 있었다.** 새로 만든 줄 알고 중복 선언했다가 컴파일 오류로 알아챘다.

---

## 5. 검증 결과

### 5-1. 결함을 먼저 재현했다

```
● 🔴 로그인 상한을 넘기면 429 로 거절된다
    Expected: 429   Received: 401
```

15회를 던져도 전부 401 — 상한이 없었다.

### 5-2. 변이 실측 3건

| # | 되돌린 것 | 결과 |
|---|---|---|
| A | `app.set('trust proxy', 1)` 제거 | e2e **1 failed / 5** — *"IP 가 다르면 카운터가 독립"* 만. 나머지 4건은 통과 — **모두가 한 바구니여도 상한 자체는 걸리기 때문이다.** 이 단정이 없으면 그 장애를 못 잡는다 |
| B | `@SkipThrottle()` 제거 | 단위 **1 failed / 9** |
| C | `@Throttle(AUTH_THROTTLE)` 제거 | e2e **4 failed / 5** |

### 5-3. 🔴 변이 B 가 처음엔 **아무것도 죽이지 않았다**

`@SkipThrottle()` 을 지웠는데 e2e 5건이 전부 통과했다.

원인: throttler 의 카운터가 **라우트별**이라 `/health` 는 자기 버킷을 쓴다. 다른 경로가 상한에 걸려도 health 는 어차피 통과하므로, *"상한에 걸린 IP 라도 health 는 열려 있다"* 는 **데코레이터가 없어도 참**이었다.

→ 데코레이터가 **붙어 있다는 사실 자체**를 단위 스펙에서 메타데이터로 단정하도록 바꿨다. 그 뒤 변이 B 가 정확히 잡힌다.

> ⚠️ 그 과정에서 한 번 더 걸렸다 — `THROTTLER_SKIP` 상수를 import 해 키를 만들었더니 런타임에 `undefined` 라 키가 `"undefineddefault"` 가 됐다. **조용히 빗나가는 것이 아니라 늘 실패해서** 알아챘고, 문자열로 박고 근거를 주석에 남겼다.

### 5-4. 482 의 테스트를 함께 고쳐야 했다

`auth-concurrency.e2e-spec.ts`(482)가 **같은 IP 로 로그인 20건**을 던진다. 483 이 들어오자 11번째부터 429 로 끊겨 **해싱까지 도달하지 못했고**, 그러면 그 파일이 재려던 *"동시 해싱 중 응답성"* 을 측정하지 못한다.

요청마다 다른 `X-Forwarded-For` 를 주도록 고쳤다. **실제로도 동시 로그인 20건은 서로 다른 사용자**라 시나리오에 더 가깝다.

### 5-5. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **58 passed** |
| `be` 단위 | **1170 passed** (60 suites) — +1 |
| `be` e2e·통합 | **777 passed** · 29 skipped · 6 todo — +5 |

### 5-6. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | **0** — `unbound-method` 1건을 고쳤다(§6-4) |
| `pnpm typecheck` | **0** |
| `pnpm depcruise` | **violations 0** (328 modules / 1,353 deps) |

`pnpm test` 가 이제 정상 완주한다 — Node 문제는 §6-5.

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. Nginx 의 `X-Forwarded-For` — dev 는 해소, **prod 는 릴리스 전 게이트**

`trust proxy` 는 **짝이 맞아야** 동작한다. Host Nginx 에 이 줄이 있어야 한다.

```nginx
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
```

이 문서를 처음 쓸 때는 *"저장소 밖(EC2 호스트)이라 확인할 수 없다"* 가 결론이었다. **S15P21A503-569 가 Host Nginx 설정을 저장소로 옮기면서 확인 가능해졌고**, 두 환경의 답이 갈렸다.

| 환경 | 배포 브랜치 | 호스트 상태 |
|---|---|---|
| dev (8001) | `develop` | ✅ **헤더 있음** — 569 가 반영·검증 완료(`check-drift.sh` → `OK`) |
| prod (8000) | `master` | 🔴 **헤더 없음** — 저장소([`infra/nginx/pred-block-prod.conf`](../../../infra/nginx/pred-block-prod.conf))에만 있다 |

**그래서 이 티켓을 `develop` 에 머지하는 것은 안전하다** — prod 는 `master` 에서 배포되기 때문이다([`infra/CI-CD.md`](../../../infra/CI-CD.md) 배포 대상 표).

🔴 **다만 prod 릴리스 전에 반드시 호스트에 반영해야 한다.** 안 하면 모든 요청의 IP 가 프록시 주소 하나로 수렴해 **로그인 10회/분을 전원이 공유**한다 — 11번째부터 전원 429 다.

```bash
sudo cp infra/nginx/pred-block-prod.conf /etc/nginx/sites-enabled/pred-block-prod
sudo nginx -t && sudo systemctl reload nginx   # restart 금지 — dev(8001)까지 끊긴다
bash infra/nginx/check-drift.sh                # OK 인지 확인
```

> S15P21A503-535 런북이 헤더를 뺀 것은 **당시에는 옳았다** — `be/src` 에 `req.ip`·`trust proxy` 가 0 건이었다. 대신 *"백엔드가 클라이언트 IP 를 쓰게 되면 둘을 함께 넣는다"* 는 조건을 남겼고, **이 티켓이 그 조건을 만들었다.** 569 는 535 의 결정을 뒤집은 것이 아니라 그 단서를 이행한 것이다.

### 6-2. 🟡 인증 경로도 IP 로 센다

가드가 인증보다 앞이라 `req.user` 가 없다. `ai-questions` 처럼 로그인이 필요한 경로도 **IP 기준**이라, 같은 회선을 쓰는 사람들이 한도를 나눠 쓴다.

사용자 기준으로 세려면 가드 순서를 뒤집어야 하는데, 그러면 §4-2 의 이점(비싼 일 전에 끊기)을 잃는다. **지금은 IP 로 두고, 필요해지면 별도 티켓에서 `getTracker` 재정의로 푼다.**

### 6-3. 🔴 시연 전에 값을 올릴지 검토해야 한다

같은 와이파이를 쓰면 여러 명이 **한 공인 IP** 로 묶인다. 발표·심사 당일에 상한이 걸리는 것이 가장 나쁜 결과다.

값이 전부 환경변수라 배포 환경의 env 파일만 바꾸면 된다. `.env.example` 에 그 경고를 적어 뒀다.

**얼마나 빠듯한지 계산해 둔다.** 화면이 3초 간격으로 도는 폴링이 둘 있다(수령 확정·인출 확정) — 하나가 **분당 20회**다. 같은 와이파이면 공인 IP 하나로 묶이므로 **세 사람이 동시에 폴링하면 그것만으로 60회/분**이고, 기본 상한 120 의 절반이 폴링에 먹힌다. 일반 조회가 그 위에 얹힌다.

⚠️ **e2e 는 이 값을 검증하지 않는다.** `.env.test` 가 `THROTTLE_DEFAULT_LIMIT=100000` 이라 (한 스위트가 같은 IP 로 수백 건을 던지므로 그래야 한다) **운영 기본값 120 은 테스트로 밟아 본 값이 아니다.**

### 6-3-1. ⚠️ AUTH·AI 상한은 `be/.env` **파일**로 바뀌지 않는다

`@Throttle` 데코레이터가 쓰는 {@link readThrottleEnv} 는 `process.env` 를 직접 읽는데, 그 파일을 `process.env` 에 넣는 `ConfigModule.forRoot()` 가 **그보다 나중에 돈다.** `app.module.ts` 가 맨 위에서 도메인 모듈을 import 하므로 컨트롤러의 데코레이터가 먼저 평가되기 때문이다.

실측으로 확인했다 — 평가 순서는 `readThrottleEnv` ×2(auth · AI) → `ConfigModule.forRoot` 였다.

| 값 | 읽는 경로 | `be/.env` 파일 |
|---|---|---|
| `THROTTLE_DEFAULT_*` | `ThrottlerModule.forRootAsync` → `ConfigService` | ✅ 먹는다 |
| `THROTTLE_AUTH_*` · `THROTTLE_AI_*` | `readThrottleEnv` (`@Throttle`) | ❌ **무시된다** |

**배포에는 영향이 없다.** dev·prod 는 Compose 가 `/etc/pred-block/*.env` 를 **컨테이너 환경변수**로 넣으므로 진짜 `process.env` 이고, 테스트도 jest `setupFiles` 가 모듈 import 보다 먼저 돈다. 어긋나는 것은 로컬 `pnpm dev` 하나뿐이라 고치지 않고 **`env.schema.ts` 와 `.env.example` 에 적어 두었다** — 데코레이터가 DI 보다 먼저 평가되는 것은 우회할 수 없고, 우회하려고 부트스트랩에 dotenv 를 하나 더 얹으면 설정 출처가 두 곳이 된다(S15P21A503-424 가 없앤 문제다).

> 시연 당일 값을 올릴 자리는 `/etc/pred-block/prod.env` 이고, **그쪽은 정상 동작한다.**

### 6-4. 🔵 FE 에 429 처리를 알려야 한다

새 응답이다. 화면은 *"잠시 후 다시 시도"* 안내를 띄워야 하고, **재시도 버튼이 즉시 같은 요청을 다시 보내면 계속 429** 다.

| 항목 | 값 |
|---|---|
| 코드 | `TOO_MANY_REQUESTS` |
| 상태 | 429 |
| 문구 | 요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요. |

`Retry-After` 헤더는 넣지 않았다 — throttler 가 `X-RateLimit-*` 계열을 붙이지만 FE 와 계약하지 않았다. 필요하면 별도로 맞춘다.

### 6-5. 🔵 단일 인스턴스 전제다

저장소가 메모리라 인스턴스가 여러 개면 실효 상한이 N배가 된다. 지금은 단일 인스턴스라 해당 없고, 스케일 아웃 시 Redis 저장소로 바꾸면 된다.

### 6-6. 참고 — 같은 축의 나머지

```
482 ✅  해싱이 이벤트 루프를 막지 않는다
483 ✅  공개 경로에 상한이 걸린다            ← 여기
469     무제한 조회·미검증 입력에 상한        (같은 축의 나머지)
```
