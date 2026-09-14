# S15P21A503-480 계획 — 소유권 검사를 기본 적용으로 전환

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-480](https://ssafy.atlassian.net/browse/S15P21A503-480) |
| 제목 | [BE] 사용자 소유권 검사를 기본 적용으로 전환 |
| 브랜치 | `feature/S15P21A503-480-ownership-guard-default` (base `develop` = `19bd88c`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 2 · Medium |
| 해소 | `CMN-01` (감사 §6-3) |

**완료 기준 (티켓 원문)**
> 경로에 `userId` 가 있으면 소유권 검사가 기본으로 걸리고, 예외를 두려면 명시해야 한다. 검사를 붙이지 않은 새 라우트를 만들어 남의 `userId` 로 접근하면 403 인지 확인한다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 방향이 인증과 반대다

인증은 **기본 잠금(Secure by Default / Default Deny)**이다. `JwtAuthGuard` 가 전역이고, 열려면 `@Public()` 을 명시해야 한다.

```ts
// public.decorator.ts — "기본 잠금(Default Deny)이므로 비로그인 접근이 허용되어야 하는 라우트에 명시적으로 부여한다"
```

**반면 인가는 반대였다.** `SelfOnlyGuard` 를 컨트롤러마다 `@UseGuards` 로 손으로 일일이 붙여야 했다.

| 컨트롤러 | 프리픽스 |
|---|---|
| `users.controller.ts` | `users/:userId` |
| `my-claims.controller.ts` | `users/:userId/claims` |
| `my-point-transactions.controller.ts` | `users/:userId/point-transactions` |
| `my-withdrawals.controller.ts` | `users/:userId/withdrawals` |
| `my-raffle-entries.controller.ts` | `users/:userId/entries` |

**지금은 다섯 곳 전부 붙어 있어 구멍이 없다.** 문제는 앞으로 추가될 여섯 번째 라우트다.

### 1-2. 빠뜨려도 아무 일도 일어나지 않는다 (BOLA 위험)

`@UseGuards(SelfOnlyGuard)` 한 줄을 개발자가 실수로 안 쓰면 **컴파일도 정상이고, 단위 테스트도 통과하고, 200 OK 가 나간다.** 남의 `userId` 로 남의 자원을 읽는 BOLA(Broken Object Level Authorization / IDOR)가 발생하지만, 시스템이 이를 경고해주지 않는다.

기존 e2e(`user-scoped-paths.e2e-spec.ts`) 주석에서도 그 위험을 이미 지적하고 있다.

> 1. **가드가 아홉 경로에 실제로 걸려 있는가** — `self-only.guard.spec.ts` 는 가드 자체만 본다. **`@UseGuards` 를 한 컨트롤러에서 빠뜨려도 유닛은 전부 통과한다**

그 스펙은 **오늘 존재하는 경로**를 표로 돌아 막고 있다. 즉 방어가 *"새 경로를 추가할 때 테스트 표에도 줄을 더하는 것을 잊지 않는다"* 라는 사람의 기억력에 의존한다 — 잊는 것이 정확히 이 티켓이 막으려는 사고다.

---

## 2. 조사한 것 — 함정과 대응

### 2-1. 🔴 지금 가드는 `:userId` 가 없으면 **던진다** — 전역화하면 앱 전체가 죽는다

```ts
// be/src/common/auth/self-only.guard.ts (현재)
if (pathUserId === undefined) {
  throw new Error(
    'SelfOnlyGuard 는 경로에 :userId 가 있는 라우트에서만 쓸 수 있습니다. …',
  );
}
```

수동 부착 시절에는 옳았다 — *"붙일 곳을 잘못 골랐다"* 를 개발 실수로 잡아 준다. 그러나 **전역 가드가 되면 `:userId` 가 없는 모든 라우트(로그인, 회원가입, 경기 목록, 헬스체크 등)가 부팅 직후 이 예외를 맞고 500 에러로 터진다.**

→ 전역에서는 **`pathUserId === undefined` 일 때 조용히 통과(`return true`)**해야 한다.
*"가드를 엉뚱한 곳에 붙였다"* 는 실수를 잡지 못하게 되지만, **잃어도 되는 이유는 이제 컨트롤러에 가드를 붙이는 행위 자체가 사라지기 때문**이다.

### 2-2. 🔴 가드 순서 — 인증이 먼저 돌아야 `request.user` 가 있다

`SelfOnlyGuard` 는 `request.user.userId` 와 경로의 `pathUserId` 를 대조한다. `JwtAuthGuard` 보다 먼저 돌면 `request.user` 가 `undefined` 라 **모든 요청이 403** 이 된다.

전역 가드는 **등록 순서대로** 실행된다. `app.module.ts` 의 `APP_GUARD` 배열에서 반드시 `JwtAuthGuard` **뒤에** 등록한다.

### 2-3. 🔴 `request.params` 가 전역 가드에서 채워져 있는가

NestJS + Express 환경에서 전역 가드가 실행되는 시점은 라우팅 매칭이 완료된 후(`router.handle` 내부)이므로 `request.params` 가 이미 파싱되어 채워져 있다.
수동 부착 가드와 전역 가드 모두 동일한 `context.switchToHttp().getRequest().params` 를 본다.
이 가정이 맞는지 4장 1단계에서 선행 실측으로 확실하게 검증한다.

### 2-4. `@Public()` 인데 `:userId` 인 라우트는 어떻게 되나

지금은 없다(다섯 컨트롤러 모두 `@Public()`·`@OptionalAuth()` 없음).
만약 향후 만들어진다면 `request.user` 가 없어 403 이 된다.

**그대로 두는 것이 맞다.** 비로그인 공개 엔드포인트인데 경로에 특정 유저의 `userId` 를 받는 라우트야말로 소유권 침해의 위험이 크다. 만약 유저의 공개 프로필처럼 예외가 필요하다면 `@AllowOtherUsers()` 데코레이터를 명시하면 된다 — 그것이 *"기본 잠금, 예외는 명시"* 다.

### 2-5. 예외 데코레이터가 필요한가 — 오늘 쓸 곳이 없다

`CLAUDE.md` 2-2 가 *"요청받지 않은 유연성을 만들지 않는다"* 고 하지만, **완료 기준이 명시적으로 요구한다** — *"예외를 두려면 명시해야 한다"*. 그리고 예외 수단이 없으면 미래의 정당한 라우트(관리자의 타인 조회, 공개 프로필 등)가 **가드를 통째로 무력화하거나 우회하는 것 말고 방법이 없어진다.**

→ 데코레이터를 만들되 **오늘 프로덕션 코드에서는 아무도 쓰지 않는다.** 그 사실을 문서와 주석에 남긴다.

### 2-6. 기존 e2e 표가 회귀를 잡아 준다

`user-scoped-paths.e2e-spec.ts` 가 아홉 경로 × 여섯 케이스를 돌고 있다. **전역화 후 컨트롤러 5곳에서 `@UseGuards` 를 떼어내도 기존 동작이 100% 동일하다는 것을 그 표가 증명한다.**

---

## 3. 무엇을 할 것인가

### 3-1. `SelfOnlyGuard` — 전역 가드로 변경

`Reflector` 를 주입받아 예외 데코레이터 메타데이터를 확인하고, `:userId` 가 없으면 `return true` 로 조용히 통과시킨다.

#### `be/src/common/auth/self-only.guard.ts` (Before / After)

```ts
// [Before]
@Injectable()
export class SelfOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<...>();
    const pathUserId = request.params?.userId;

    if (pathUserId === undefined) {
      throw new Error('SelfOnlyGuard 는 경로에 :userId 가 있는 라우트에서만 쓸 수 있습니다...');
    }
    // ... 형식 검사 및 소유권 검사
  }
}

// [After]
@Injectable()
export class SelfOnlyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      user?: AuthenticatedUser;
      params?: Record<string, string | undefined>;
    }>();

    const pathUserId = request.params?.userId;

    // ① 경로에 :userId 가 없으면 이 가드의 검사 대상이 아니다 (전역 가드 통과)
    if (pathUserId === undefined) {
      return true;
    }

    // ② 명시적 예외 허용 (@AllowOtherUsers) 확인
    const allowsOtherUsers = this.reflector.getAllAndOverride<boolean | undefined>(
      ALLOW_OTHER_USERS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (allowsOtherUsers === true) {
      return true;
    }

    // ③ 형식 검사 (400 VALIDATION_FAILED)
    if (!USER_ID_PATTERN.test(pathUserId)) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'userId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
      );
    }

    // ④ 소유권 검사 (403 FORBIDDEN)
    if (request.user?.userId !== pathUserId) {
      throw new AppException(
        ERROR_CODES.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        '본인의 정보만 조회할 수 있습니다.',
      );
    }

    return true;
  }
}
```

### 3-2. `allow-other-users.decorator.ts` — 명시적 예외 데코레이터 신설

`be/src/common/auth/allow-other-users.decorator.ts` 를 신설한다.

```ts
import { SetMetadata } from '@nestjs/common';

export const ALLOW_OTHER_USERS_KEY = 'allowOtherUsers';

/**
 * 경로에 `:userId` 가 포함되어 있더라도 본인 일치 검사(`SelfOnlyGuard`)를 건너뛰도록 허용한다.
 *
 * 기본 정책이 **Secure by Default(소유권 검사 기본 적용)** 이므로,
 * 타인의 자원을 조회해야 하는 정당한 엔드포인트(예: 관리자 조회, 사용자 공개 프로필 등)에만
 * 명시적으로 부여한다.
 *
 * ⚠️ **현재 프로덕션 엔드포인트 중 이 데코레이터를 사용하는 곳은 없다 (사용처 0).**
 */
export const AllowOtherUsers = () => SetMetadata(ALLOW_OTHER_USERS_KEY, true);
```

### 3-3. `app.module.ts` — 전역 가드 등록

`be/src/app.module.ts` 의 providers 에 `SelfOnlyGuard` 를 등록한다. 반드시 `JwtAuthGuard` 뒤에 위치한다.

```ts
  providers: [
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // 기본 비공개(Secure by Default) 정책:
    // 모든 엔드포인트에 인증이 기본 적용되며, 미인증 접근 허용 시 @Public() 데코레이터를 명시합니다.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // 소유권 검사 기본 적용 (S15P21A503-480):
    // 경로에 :userId 가 포함된 모든 엔드포인트는 본인 세션과 일치해야 하며,
    // 예외가 필요한 경우 @AllowOtherUsers() 를 명시합니다.
    { provide: APP_GUARD, useClass: SelfOnlyGuard },
  ],
```

### 3-4. 컨트롤러 5곳에서 `@UseGuards(SelfOnlyGuard)` 제거 및 주석 갱신

다음 5개 파일에서 `@UseGuards(SelfOnlyGuard)` 와 import 문을 제거하고, 주석을 *"전역 SelfOnlyGuard 가 자동으로 검사한다"* 로 갱신한다:
1. `be/src/modules/users/users.controller.ts`
2. `be/src/modules/claims/my-claims.controller.ts`
3. `be/src/modules/point-transactions/my-point-transactions.controller.ts`
4. `be/src/modules/point-transactions/my-withdrawals.controller.ts`
5. `be/src/modules/raffle-events/my-raffle-entries.controller.ts`

### 3-5. 테스트 보강

#### A. 단위 테스트 — `be/src/common/auth/self-only.guard.spec.ts`
- `new SelfOnlyGuard(new Reflector())` 형태로 생성자 변경 반영.
- 기존 `describe('붙일 곳을 잘못 고르면 개발 실수로 던진다')` 블록을 **`describe('경로에 :userId 가 없으면 통과한다 (전역 가드)')`** 로 변경:
  - `:userId` 가 없을 때 `true` 반환 단언.
  - `@AllowOtherUsers()` 메타데이터가 있으면 타인 ID 라도 `true` 반환 단언.

#### B. E2E 테스트 — `be/test/user-scoped-paths.e2e-spec.ts`
완료 기준 검증을 위해, 스펙 파일 내부에 **가드를 붙이지 않은 프로브 컨트롤러(UnprotectedProbeController)** 를 선언하여 테스트 모듈에 탑재한다.

```ts
// be/test/user-scoped-paths.e2e-spec.ts 에 추가할 프로브 컨트롤러 및 테스트

@Controller('users/:userId/probe-default-guard')
class ProbeDefaultGuardController {
  @Get('test')
  getTest() {
    return { ok: true };
  }

  @Get('allowed-other')
  @AllowOtherUsers()
  getAllowedOther() {
    return { ok: true };
  }
}

// 테스트 케이스:
describe('가드를 수동 부착하지 않은 새 라우트도 전역 소유권 검사가 걸린다 (완료 기준)', () => {
  it('본인 ID 로 접근하면 200 이다', async () => {
    await get(url(memberId, '/probe-default-guard/test'), token).expect(200);
  });

  it('가드를 붙이지 않았어도 남의 userId 로 접근하면 기본 403 이다 (BOLA 차단)', async () => {
    const response = await get(url(otherId, '/probe-default-guard/test'), token).expect(403);
    expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
  });

  it('형식이 틀린 ID 로 접근하면 파이프 전에 가드가 400 을 낸다', async () => {
    const response = await get(url('abc', '/probe-default-guard/test'), token).expect(400);
    expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('@AllowOtherUsers() 가 명시된 라우트는 타인의 userId 여도 200 이다', async () => {
    await get(url(otherId, '/probe-default-guard/allowed-other'), token).expect(200);
  });
});
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 🔴 **선행 실측** | 전역 가드 등록 후 `request.params.userId` 가 실제로 전달되는지 로깅 또는 단위 테스트로 확인 (2-3) |
| 2 | **재현 (Red)** | 전역 가드 등록 **전에** 3-5 의 프로브 컨트롤러를 얹고 타인 `userId` 로 호출 → **200 OK 가 반환되어 BOLA 위험 재현** |
| 3 | **적용 (Green)** | 3-1 ~ 3-4 적용 후 프로브 컨트롤러 타인 호출이 **403 FORBIDDEN** 으로 차단됨을 확인 |
| 4 | **회귀 검증** | `pnpm --filter be test:e2e test/user-scoped-paths.e2e-spec.ts` 실행 → 기존 9개 경로 매트릭스 전체 통과 (2-6) |
| 5 | **변이 A (순서 검증)** | 전역 등록 순서를 `JwtAuthGuard` **앞**으로 바꾼다 → 모든 요청이 403 으로 실패하는지 확인 후 원복 (2-2) |
| 6 | **변이 B (부재 검증)** | `pathUserId === undefined` 시 `throw` 하도록 되돌린다 → `:userId` 없는 일반 엔드포인트(`/api/v1/auth/...`, `/health`)가 깨지는지 확인 후 원복 |
| 7 | 전체 스위트 | `pnpm test` (전체 유닛 및 e2e 회귀 확인) |
| 8 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` **각 1회** 실행 |

---

## 5. 하지 않을 것

- **`:userId` 외의 다른 파라미터 이름(예: `:id`)을 소유권 검사 대상으로 추측해 넓히지 않는다.** 현재 사용자 범주 엔드포인트는 모두 `:userId` 로 통일되어 있다.
- **관리자 우회(Bypass) 정책을 임의로 넣지 않는다.** 관리자도 타인의 개인 데이터는 열람할 수 없다는 기존 불변식을 철저히 유지한다.
- **`@Public()` 라우트를 가드에서 특별 취급하지 않는다.** 비로그인 엔드포인트에 `:userId` 가 있으면 기본 차단되며, 필요시 `@AllowOtherUsers()` 를 쓴다.
- **`SelfOnlyGuard` 의 형식 검사(400) → 소유권(403) 순서를 뒤집지 않는다.**
- **프로덕션 코드에 테스트용 프로브 컨트롤러나 라우트를 남기지 않는다.** (오직 e2e 스펙 내부에서만 정의).

---

## 6. 열린 질문 및 확정 사항

### Q1. 예외 데코레이터 이름
- **결정: `@AllowOtherUsers()` 채택.**
- **근거**: `@Public()` 이 "무엇이 허용되는가"를 선언하듯, 이 데코레이터도 기능적 허용 대상("타인 유저 접근 허용")을 명확히 설명함. 가드 내부 구현 명칭(`SkipSelfOnly` 등)에 종속되지 않음.

### Q2. 신규 E2E 테스트 위치
- **결정: 기존 `be/test/user-scoped-paths.e2e-spec.ts` 내에 추가.**
- **근거**: 해당 파일이 이미 사용자 스코프 경로 인가 매트릭스의 SSOT 이며, 앱 부트스트랩 비용을 공유하여 가장 가볍고 안전하게 검증 가능함.

---

## 7. 변경 대상 파일

| 구분 | 파일 경로 | 역할 |
|---|---|---|
| `MODIFY` | [`be/src/common/auth/self-only.guard.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/common/auth/self-only.guard.ts) | `Reflector` 주입, `:userId` 부재 시 `true` 통과, `@AllowOtherUsers()` 조회 |
| `NEW` | [`be/src/common/auth/allow-other-users.decorator.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/common/auth/allow-other-users.decorator.ts) | 명시적 예외 데코레이터 선언 |
| `MODIFY` | [`be/src/app.module.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/app.module.ts) | `APP_GUARD` 로 `SelfOnlyGuard` 전역 등록 (`JwtAuthGuard` 뒤) |
| `MODIFY` | [`be/src/modules/users/users.controller.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/users/users.controller.ts) | `@UseGuards(SelfOnlyGuard)` 제거 및 주석 갱신 |
| `MODIFY` | [`be/src/modules/claims/my-claims.controller.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/claims/my-claims.controller.ts) | `@UseGuards(SelfOnlyGuard)` 제거 및 주석 갱신 |
| `MODIFY` | [`be/src/modules/point-transactions/my-point-transactions.controller.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/point-transactions/my-point-transactions.controller.ts) | `@UseGuards(SelfOnlyGuard)` 제거 및 주석 갱신 |
| `MODIFY` | [`be/src/modules/point-transactions/my-withdrawals.controller.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/point-transactions/my-withdrawals.controller.ts) | `@UseGuards(SelfOnlyGuard)` 제거 및 주석 갱신 |
| `MODIFY` | [`be/src/modules/raffle-events/my-raffle-entries.controller.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/raffle-events/my-raffle-entries.controller.ts) | `@UseGuards(SelfOnlyGuard)` 제거 및 주석 갱신 |
| `MODIFY` | [`be/src/common/auth/self-only.guard.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/common/auth/self-only.guard.spec.ts) | 생성자 인자 변경 반영, `:userId` 부재 시 `true` 및 예외 데코레이터 단위 테스트 |
| `MODIFY` | [`be/test/user-scoped-paths.e2e-spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/test/user-scoped-paths.e2e-spec.ts) | 미부착 프로브 컨트롤러를 통한 완료 기준(BOLA 차단 403) E2E 검증 추가 |
| `NEW` | [`docs/result/backend/S15P21A503-480-ownership-guard-default.md`](file:///c:/Users/SSAFY/ssafy/S15P21A503/docs/result/backend/S15P21A503-480-ownership-guard-default.md) | 결과 문서 (구현 완료 후 작성) |

---

## 8. 커밋 계획

`codex-work-rule` 에 따라 구현 완료 및 검증 통과 후 사용자 허락을 받고 아래와 같이 커밋한다.

- **커밋 메시지**: `feat: [S15P21A503-480] 사용자 소유권 검사를 기본 적용으로 전환`
- **스테이징 파일 목록**:
  ```bash
  git add be/src/common/auth/self-only.guard.ts
  git add be/src/common/auth/allow-other-users.decorator.ts
  git add be/src/app.module.ts
  git add be/src/modules/users/users.controller.ts
  git add be/src/modules/claims/my-claims.controller.ts
  git add be/src/modules/point-transactions/my-point-transactions.controller.ts
  git add be/src/modules/point-transactions/my-withdrawals.controller.ts
  git add be/src/modules/raffle-events/my-raffle-entries.controller.ts
  git add be/src/common/auth/self-only.guard.spec.ts
  git add be/test/user-scoped-paths.e2e-spec.ts
  git add docs/plan/backend/S15P21A503-480-ownership-guard-default.md
  git add docs/result/backend/S15P21A503-480-ownership-guard-default.md
  ```
