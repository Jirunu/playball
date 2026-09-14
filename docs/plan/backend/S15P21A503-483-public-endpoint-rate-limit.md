# S15P21A503-483 계획 — 공개 엔드포인트 레이트리밋 도입

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-483](https://ssafy.atlassian.net/browse/S15P21A503-483) |
| 제목 | [BE] 공개 엔드포인트 레이트리밋 도입 |
| 브랜치 | **아직 없음** — 합의 전이라 만들지 않았다 |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 3 · Medium (오늘 Low 에서 올렸다) |
| 상태 | **해야 할 일** — 아래 §6 을 팀이 정하기 전에는 옮기지 않는다 |

**완료 기준 (티켓 원문)**
> 도입 방식을 합의해 근거를 남기고, 공개 경로에 상한이 걸린다. 상한을 넘긴 요청이 429 로 거절되는지 확인한다.

> 🔴 티켓 자체가 *"착수 전 팀 합의가 선행돼야 한다"* 고 못 박고 있다. **이 문서는 그 합의를 위한 자료이고, 구현 계획이 아니다.** §6 이 정해지면 그때 이 문서를 구현 계획으로 고쳐 쓴다.

---

## 1. 왜 필요한가

### 1-1. 482 가 절반만 막았다

오늘 머지한 482 는 비밀번호 해싱을 비동기로 바꿨다. 그 결과는 이렇다.

| | |
|---|---|
| ✅ | 이벤트 루프가 안 막힌다 — **다른 엔드포인트가 응답한다** |
| ❌ | **해싱이 싸지지 않는다.** 1회 33ms 는 그대로이고, libuv 스레드풀(기본 4)이 포화되면 그 뒤는 큐에서 기다린다 |

**즉 482 는 *"서버가 죽은 것처럼 보이는 것"* 을 막았고, *"CPU 를 태우는 것"* 은 아직 아무도 안 막고 있다.** 이 티켓이 그 나머지다.

### 1-2. 저장소 전체에 레이트리밋이 0건이다

`package.json` 전수 검색 결과 `throttler`·`rate-limit` 계열 의존성이 **하나도 없다.** Host Nginx 설정에도 없다(§2-2).

### 1-3. 진짜 공개 경로 식별과 비싼 경로

코드베이스 전수 검사(`@Public()` 데코레이터 검색) 결과 실제 공개 경로는 다음과 같다.

| 경로 | 컨트롤러 | 인가 | 비용 축 및 성격 |
|---|---|---|---|
| `GET /health` | `HealthController` | `@Public()` | 낮음. 모니터링/LB 전용 (상한 제외 대상) |
| `GET /auth/availability` | `AuthController` | `@Public()` | 낮음 (DB 중복 확인) |
| `POST /auth/wallet-nonce` | `AuthController` | `@Public()` | 낮음 (HMAC 서명 챌린지) |
| **`POST /auth/sign-up`** | `AuthController` | `@Public()` | 🔴 **CPU** — scrypt 33ms + 트랜잭션 DB 쓰기 |
| **`POST /auth/log-in`** | `AuthController` | `@Public()` | 🔴 **CPU** — scrypt 33ms. **없는 계정도 해싱한다**(계정 열거 방어) |
| `GET /betting-events` · `:id` | `BettingEventsController` | 클래스 `@Public()` | 중간 (DB 목록/상세 조회) |

> ⚠️ **정정 사항**: 이전 초안에서 `BettingEventAiController`(`:id/ai-questions`, `:id/pregame-brief`)와 `BettingEventRelayController`(`:id/relay`)를 공개 경로로 분류했으나, 실제 코드 확인 결과 **해당 컨트롤러들은 `@ApiBearerAuth()` 가 적용된 로그인 필수(인증 요구) 경로**이다.  
> `BettingEventsController` 가 클래스 단위 `@Public()` 이어서 인증을 되살릴 수 없었기 때문에, **인증을 강제하기 위해 별도 컨트롤러로 분리한 것**이었다.  
> 다만 `POST :id/ai-questions` 는 외부 LLM API 비용이 발생하므로 인증 유저라 하더라도 상한(Throttling)을 두는 것이 안전하다.

---

## 2. 현재 상태 — 배포 구조 및 프록시 환경

### 2-1. 앞단에 Host Nginx 가 이미 있다

`infra/CI-CD.md` 기준:

```text
인터넷
  └─ Host Nginx (EC2 호스트, dev 8001 / prod 8000)
       ├─ /          → FE 컨테이너 (loopback 14001 / 14000)
       └─ /api/v1/   → BE 컨테이너 (loopback 13001 / 13000)
```

FE/BE 서비스는 loopback에만 노출되고 Host Nginx가 외부 요청을 프록시한다.

### 2-2. 🔴 Host Nginx 설정이 저장소 밖이다

저장소의 `nginx.conf` 는 `fe/nginx.conf`(SPA 정적 서빙용)뿐이다. Host Nginx 설정은 EC2 호스트에 직접 존재하며 버전 관리되지 않는다.

### 2-3. 🔴 `trust proxy` 가 설정돼 있지 않다 — 필수 해결 과제

`be/src/bootstrap.ts` 에 `trust proxy` 설정이 **없다.**
Express 는 이 설정이 없으면 `req.ip` 를 연결 직전 소켓(즉 Nginx 프록시 loopback 주소 `127.0.0.1`)으로 본다.

> ⚠️ **`trust proxy` 없이 IP 기반 레이트리밋을 넣으면 모든 사용자가 동일한 `127.0.0.1` 바구니에 들어간다.** 한 사용자가 로그인 10번을 실패하면 **전체 사용자가 429 로 차단**된다.
> 따라서 앱 단 레이트리밋을 적용하려면 `bootstrap.ts` 의 `app.set('trust proxy', 1)` 적용이 **절대적인 선행 조건**이다.

---

## 3. 선택지 비교 및 구체 구현 설계

### 3-1. 접근 방식 비교 요약

| 방식 | 장점 | 단점 | 판정 |
|---|---|---|---|
| **A. Host Nginx `limit_req`** | Node 도달 전 차단, 의존성 0 | 설정이 저장소 밖, e2e/CI 자동 검증 불가, 라우트 추가 시 누락 위험 | 보조 수단으로 적합 |
| **B. 앱 단 (`@nestjs/throttler`)** | 저장소 내부 관리, CI 자동 검증 가능, 경로별 차등 정책, 일관된 429 봉투 | 새 의존성, `trust proxy` 선행 필요 | 🟢 **최우선 권고** |
| **C. 계층 방어 (A + B)** | 가장 견고함 | 현 단계 리소스 대비 과도 | 추후 운영 단계 고려 |

---

### 3-2. 권고안(B) 구체 구현 아키텍처

#### ① 의존성 추가
NestJS 11 버전에 맞는 `@nestjs/throttler@^6.4.0` 도입.

#### ② `be/src/bootstrap.ts` — `trust proxy` 설정
```ts
// be/src/bootstrap.ts
export function configureApp(
  app: NestExpressApplication,
  config: ConfigService<Env, true>,
): void {
  // 프록시 뒤에서 실제 클라이언트 IP 식별 활성화 (X-Forwarded-For 첫 번째 홉 신뢰)
  app.set('trust proxy', 1);

  app.disable('x-powered-by');
  app.setGlobalPrefix('api/v1');
  // ...
```

#### ③ 커스텀 가드: `AppThrottlerGuard` (`be/src/common/guards/app-throttler.guard.ts`)
기본 `ThrottlerException` 대신 프로젝트 표준 `AppException`을 던져, 일관된 에러 응답 봉투(`ERROR_CODES.TOO_MANY_REQUESTS`)와 한국어 안내 메시지를 보장한다.

```ts
// be/src/common/guards/app-throttler.guard.ts
import { ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail } from '@nestjs/throttler';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/codes';

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected async throwThrottlingException(
    _context: ExecutionContext,
    _throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    throw new AppException(
      ERROR_CODES.TOO_MANY_REQUESTS,
      HttpStatus.TOO_MANY_REQUESTS,
      '요청 횟수를 초과했습니다. 잠시 후 다시 시도해 주세요.',
    );
  }
}
```

#### ④ `be/src/app.module.ts` — 모듈 및 전역 가드 배선
```ts
// be/src/app.module.ts
ThrottlerModule.forRootAsync({
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>) => [
    {
      name: 'default',
      ttl: config.get('THROTTLE_DEFAULT_TTL_MS', { infer: true }),
      limit: config.get('THROTTLE_DEFAULT_LIMIT', { infer: true }),
    },
    {
      name: 'auth',
      ttl: config.get('THROTTLE_AUTH_TTL_MS', { infer: true }),
      limit: config.get('THROTTLE_AUTH_LIMIT', { infer: true }),
    },
    {
      name: 'ai',
      ttl: config.get('THROTTLE_AI_TTL_MS', { infer: true }),
      limit: config.get('THROTTLE_AI_LIMIT', { infer: true }),
    },
  ],
}),

// providers: AppThrottlerGuard 를 JwtAuthGuard 보다 앞에 등록하여,
// 인증 및 무거운 작업 전에 레이트리밋을 먼저 평가
providers: [
  { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
  { provide: APP_FILTER, useClass: AllExceptionsFilter },
  { provide: APP_GUARD, useClass: AppThrottlerGuard },
  { provide: APP_GUARD, useClass: JwtAuthGuard },
]
```

#### ⑤ 컨트롤러 적용 데코레이터
- **`AuthController`**:
  ```ts
  @Throttle({ auth: { limit: 10, ttl: 60_000 } })
  @Post('log-in')
  ```
- **`HealthController`**:
  ```ts
  @SkipThrottle()
  @Get('health')
  ```
- **`BettingEventAiController`**:
  ```ts
  @Throttle({ ai: { limit: 5, ttl: 60_000 } })
  @Post(':id/ai-questions')
  ```

---

### 3-3. `env.schema.ts` 설정 키

```ts
    /** 기본 Throttler 허용 횟수 (분당) */
    THROTTLE_DEFAULT_LIMIT: z.coerce.number().int().min(1).default(120),
    /** 기본 Throttler TTL (ms) */
    THROTTLE_DEFAULT_TTL_MS: z.coerce.number().int().min(1000).default(60_000),
    /** 인증 경로(로그인/가입) 허용 횟수 (분당) */
    THROTTLE_AUTH_LIMIT: z.coerce.number().int().min(1).default(10),
    /** 인증 경로 Throttler TTL (ms) */
    THROTTLE_AUTH_TTL_MS: z.coerce.number().int().min(1000).default(60_000),
    /** AI 질의 허용 횟수 (분당) */
    THROTTLE_AI_LIMIT: z.coerce.number().int().min(1).default(5),
    /** AI Throttler TTL (ms) */
    THROTTLE_AI_TTL_MS: z.coerce.number().int().min(1000).default(60_000),
```

---

### 3-4. 변경 대상 파일 목록

| 구분 | 파일 경로 | 역할 |
|---|---|---|
| `NEW` | `be/src/common/guards/app-throttler.guard.ts` | 표준 AppException 기반 커스텀 ThrottlerGuard |
| `NEW` | `be/test/rate-limit.e2e-spec.ts` | 429 응답 및 `/health` 예외 검증 E2E 테스트 |
| `MODIFY` | `be/package.json` | `@nestjs/throttler` 의존성 추가 |
| `MODIFY` | `be/src/bootstrap.ts` | `app.set('trust proxy', 1)` 추가 |
| `MODIFY` | `be/src/app.module.ts` | `ThrottlerModule` 비동기 설정 및 전역 가드 등록 |
| `MODIFY` | `be/src/common/config/env.schema.ts` | Throttler 설정 Zod 스키마 추가 |
| `MODIFY` | `be/src/modules/auth/auth.controller.ts` | 로그인/가입 경로에 `@Throttle({ auth: ... })` 적용 |
| `MODIFY` | `be/src/common/health/health.controller.ts` | 헬스체크에 `@SkipThrottle()` 적용 |
| `MODIFY` | `be/src/modules/betting-events/betting-event-ai.controller.ts` | AI 질문 경로에 `@Throttle({ ai: ... })` 적용 |

---

### 3-5. 커밋 계획

```bash
git add \
  be/package.json \
  pnpm-lock.yaml \
  be/src/bootstrap.ts \
  be/src/common/config/env.schema.ts \
  be/src/common/guards/app-throttler.guard.ts \
  be/src/app.module.ts \
  be/src/modules/auth/auth.controller.ts \
  be/src/common/health/health.controller.ts \
  be/src/modules/betting-events/betting-event-ai.controller.ts \
  be/test/rate-limit.e2e-spec.ts \
  docs/plan/backend/S15P21A503-483-public-endpoint-rate-limit.md \
  docs/result/backend/S15P21A503-483-public-endpoint-rate-limit.md

git commit -m "feat: [S15P21A503-483] 공개 엔드포인트 레이트리밋 도입 및 trust proxy 설정"
```

---

## 4. 검증 계획

### 4-1. 검증 단계

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 결함을 먼저 드러낸다 | 동일 IP로 로그인 15회 연속 요청 시 429 없이 전부 통과함을 확인 (실패하는 테스트) |
| 2 | 완료 기준 (429 차단) | 10회 초과 시 11회차 요청에서 HTTP 429 및 `ERROR_CODES.TOO_MANY_REQUESTS` 응답 확인 |
| 3 | `/health` 면제 검증 | 인증 경로가 429로 막힌 상태에서도 `GET /health` 는 즉시 200 OK 반환 확인 |
| 4 | IP 격리 검증 | `X-Forwarded-For` 헤더를 다르게 보냈을 때 다른 클라이언트로 인식되어 카운터가 독립적인지 확인 (`trust proxy` 검증) |
| 5 | 정적 검사 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

### 4-2. E2E 테스트 스케치 (`be/test/rate-limit.e2e-spec.ts`)

```ts
it('로그인 10회 초과 시 11회차 요청은 429 TOO_MANY_REQUESTS 로 거절된다', async () => {
  const clientIp = '203.0.113.195';

  // 10회 요청 소비
  for (let i = 0; i < 10; i++) {
    await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .set('X-Forwarded-For', clientIp)
      .send({ loginId: 'testuser', password: 'wrongpassword' });
  }

  // 11회차 요청은 429 차단
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/log-in')
    .set('X-Forwarded-For', clientIp)
    .send({ loginId: 'testuser', password: 'wrongpassword' });

  expect(res.status).toBe(429);
  expect(res.body.success).toBe(false);
  expect(res.body.error.code).toBe('TOO_MANY_REQUESTS');
  expect(res.body.error.message).toContain('요청 횟수를 초과');
});

it('로그인 상한에 도달한 IP라도 /health 는 정상 응답한다', async () => {
  const clientIp = '203.0.113.195';

  const healthRes = await request(app.getHttpServer())
    .get('/api/v1/health')
    .set('X-Forwarded-For', clientIp);

  expect(healthRes.status).toBe(200);
});
```

---

## 5. 하지 않을 것

- **Host Nginx 설정을 임의로 수정하지 않는다.** 인프라 담당자의 영역이다.
- **분산 Redis 저장소를 당장 도입하지 않는다.** 현재 서버는 단일 인스턴스이며, NestJS 기본 메모리 스토리지만으로도 요구사항(DoS 및 스팸 완화)을 충분히 충족한다.
- **모든 내부 API에 과도한 상한을 걸지 않는다.** 인증 유저의 정상적인 웹 UI 동작에 방해가 되지 않도록 공개/비싼 경로 위주로 선별 적용한다.

---

## 6. 팀 합의 및 확인 필요 사항

1. **Host Nginx의 `X-Forwarded-For` 헤더 전달 여부 확인**:
   인프라 담당자에게 Host Nginx에 `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` 가 올바르게 설정되어 있는지 확인한다.
2. **시연 및 심사 환경 대비**:
   발표장이나 시연 중 동일 와이파이(동일 공인 IP)로 여러 평가자가 동시 접속할 경우 429가 발생하지 않도록, 데모 환경에서는 `.env`의 `THROTTLE_AUTH_LIMIT`을 충분히 넉넉한 값으로 설정할 수 있도록 안내한다.
3. **FE 429 처리**:
   프론트엔드에서 429 (`TOO_MANY_REQUESTS`) 수신 시 토스트 알림으로 "잠시 후 다시 시도해 주세요" 문구를 노출하도록 협의한다.

---

> ⛔ 팀 합의 확인 후 구현 작업을 진행한다.

