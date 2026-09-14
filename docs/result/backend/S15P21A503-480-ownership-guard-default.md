# S15P21A503-480 결과 — 소유권 검사를 기본 적용으로 전환

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-480](https://ssafy.atlassian.net/browse/S15P21A503-480) |
| 제목 | [BE] 사용자 소유권 검사를 기본 적용으로 전환 |
| 브랜치 | `feature/S15P21A503-480-ownership-guard-default` (base `develop` = `19bd88c`) |
| 계획서 | [S15P21A503-480-ownership-guard-default.md](../../plan/backend/S15P21A503-480-ownership-guard-default.md) |
| 해소 | `CMN-01` (감사 §6-3) |

**한 줄 결과** — `SelfOnlyGuard` 를 전역 가드로 올렸다. 이제 경로에 `:userId` 가 있으면 **아무것도 붙이지 않아도** 소유권 검사가 걸리고, 예외는 `@AllowOtherUsers()` 로 명시해야 한다.

---

## 0. 개념

| 말 | 뜻 |
|---|---|
| **BOLA** | Broken Object Level Authorization. 남의 식별자를 넣어 남의 자원을 읽는 것 |
| **기본 잠금** | 전역으로 막고, 여는 쪽이 데코레이터로 자기 이름을 밝히는 방식 |
| **opt-in** | 반대. 거는 쪽이 매번 손으로 붙이는 방식 — **빠뜨리면 조용히 열린다** |

---

## 1. 무엇이 문제였나

인증은 이미 **기본 잠금**이다. `JwtAuthGuard` 가 전역이고 열려면 `@Public()` 을 명시한다.

**인가만 방향이 반대였다.** `SelfOnlyGuard` 를 컨트롤러 다섯 곳에 `@UseGuards` 로 손으로 붙였다. 다섯 곳 전부 붙어 있어 구멍은 없었지만, **여섯 번째를 만들며 한 줄을 빠뜨리면 컴파일도 되고 단위 테스트도 통과하고 200 이 나갔다.**

기존 e2e 가 그 위험을 이미 문서로 적어 두었다.

> `@UseGuards` 를 한 컨트롤러에서 빠뜨려도 유닛은 전부 통과한다

그 스펙은 **오늘 존재하는 경로**를 표로 돌아 막고 있었다. 즉 마지막 방어선이 *"새 경로를 만들 때 그 표에도 줄을 더하는 것을 잊지 않는다"* 라는 사람의 기억력이었고, **잊는 것이 정확히 이 티켓이 막으려는 사고**였다.

---

## 2. 구조

```
be/src/common/auth/
├── self-only.guard.ts               ← 전역용으로 변경 (Reflector 주입 · 부재 시 통과)
└── allow-other-users.decorator.ts   ← 신설. 명시적 예외

be/src/app.module.ts                 ← APP_GUARD 등록 (JwtAuthGuard 뒤)

be/src/modules/…/                    ← 컨트롤러 5개에서 @UseGuards 제거 + 주석 갱신
├── users/users.controller.ts
├── claims/my-claims.controller.ts
├── point-transactions/my-point-transactions.controller.ts
├── point-transactions/my-withdrawals.controller.ts
└── raffle-events/my-raffle-entries.controller.ts

be/test/user-scoped-paths.e2e-spec.ts   ← 프로브 컨트롤러 + 완료 기준 4건
be/src/common/auth/self-only.guard.spec.ts
```

### 2-1. 전후 비교

| | 전 | 후 |
|---|---|---|
| 거는 방법 | 컨트롤러마다 `@UseGuards(SelfOnlyGuard)` | 없음 (전역) |
| 빠뜨리면 | **조용히 열린다** | 열 수 없다 |
| 예외 | 가드를 안 붙이면 됨 (= 사고와 구분 불가) | `@AllowOtherUsers()` 명시 |
| `:userId` 없는 경로 | 붙이면 `Error` | 통과 |

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 🔴 부재 시 `throw` 를 `return true` 로 바꿨다

```ts
// 전 — 수동 부착 시절
if (pathUserId === undefined) {
  throw new Error('SelfOnlyGuard 는 경로에 :userId 가 있는 라우트에서만 …');
}

// 후 — 전역
if (pathUserId === undefined) return true;
```

옛 동작은 옳았다. *"붙일 곳을 잘못 골랐다"* 를 개발 실수로 잡아 주는 장치였다. **전역이 되면 로그인·경기 목록·헬스체크까지 전부 500 이 된다** (§4-3 변이 B 가 실측한다).

잃는 것은 *"엉뚱한 곳에 붙였다"* 검출인데, **붙이는 행위 자체가 사라졌으므로 잡아 줄 실수도 없다.**

### 3-2. 🔴 `JwtAuthGuard` **뒤에** 등록한다

```ts
{ provide: APP_GUARD, useClass: JwtAuthGuard },
{ provide: APP_GUARD, useClass: SelfOnlyGuard },   // 🔴 순서가 정확성이다
```

이 가드는 앞의 가드가 채운 `request.user` 를 읽는다. 앞에 두면 `undefined` 라 모든 요청이 403 이 된다 — 그리고 **401 판정까지 잡아먹는다**(§4-3 변이 A).

### 3-3. `@AllowOtherUsers()` — 오늘 사용처 0

`CLAUDE.md` 2-2 는 *"요청받지 않은 유연성을 만들지 않는다"* 지만, 완료 기준이 *"예외를 두려면 명시해야 한다"* 를 요구하고, **수단이 없으면 미래의 정당한 라우트가 전역 가드를 지우는 것 말고 방법이 없어진다** — 그 순간 기본값이 통째로 무너진다.

데코레이터 주석에 두 가지를 적어 두었다.

- **소유권만 사라지고 인증은 남는다.** 비로그인까지 열려면 `@Public()` 을 함께 붙여야 하고, 그 조합은 *"누구나 아무 `userId` 로 부를 수 있다"* 는 뜻이다.
- 🔴 **형식 검사(400)도 함께 사라진다.** 붙인 라우트는 `userId` 를 스스로 검증해야 한다 (§4-2 의 단위 테스트가 이 성질을 잠근다).

### 3-4. 프로브 컨트롤러는 스펙 파일 안에만 있다

완료 기준이 *"검사를 붙이지 않은 새 라우트를 만들어"* 를 요구한다. 프로덕션에 테스트용 라우트를 남기지 않으려고 스펙 안에서 선언하고 테스트 모듈에 얹었다.

```ts
Test.createTestingModule({
  imports: [AppModule],
  controllers: [ProbeDefaultGuardController],   // AppModule 의 전역 가드가 그대로 적용된다
})
```

---

## 4. 검증 결과

### 4-1. 재현 — 전역화 전에는 그냥 열려 있었다

프로브 컨트롤러를 얹고 **전역 등록 전에** 돌렸다.

```
● 🔴 남의 userId 로 접근하면 403 이다 — 가드를 붙이지 않았는데도
    expected 403 "Forbidden", got 200 "OK"
● 형식이 틀린 ID 는 403 이 아니라 400 이다 — 가드가 파이프보다 먼저 돈다
    expected 400 "Bad Request", got 200 "OK"
```

**남의 자원이 200 으로 나갔다.** 이것이 여섯 번째 컨트롤러에서 한 줄을 빠뜨렸을 때의 모습이다.

### 4-2. 전역화 후 — 계획서 2-3 의 미지수도 함께 풀렸다

전역 가드에서 `request.params.userId` 가 채워지는지가 이 설계의 전제였다. **채워진다** — 위 두 건이 각각 403·400 으로 바뀌었고, 기존 다섯 경로의 매트릭스도 그대로 통과했다.

| 케이스 | 결과 |
|---|---|
| 본인 ID | 200 |
| 남의 ID (가드 미부착 라우트) | **403 FORBIDDEN** |
| 형식 오류 | **400 VALIDATION_FAILED** (파이프보다 먼저) |
| `@AllowOtherUsers()` + 남의 ID | 200 |

### 4-3. 변이 실측

| # | 변이 | 결과 |
|---|---|---|
| **A** | `APP_GUARD` 순서를 뒤집어 `SelfOnlyGuard` 를 인증 앞으로 | **다수 실패** — 정상 요청뿐 아니라 *"토큰이 없으면 401"* 까지 깨진다. 인가가 인증을 앞질러 **401 이 403 으로 바뀐다** |
| **B** | 부재 시 `return true` 를 `throw` 로 되돌림 | **다수 실패** — 헬스체크·로그인 등 `:userId` 없는 경로가 전부 죽는다 |

변이 A 가 드러낸 것이 특히 중요하다. 순서를 잘못 두면 **에러 코드의 의미까지 바뀐다** — 클라이언트는 *"로그인이 필요하다(401)"* 대신 *"권한이 없다(403)"* 를 받는다.

### 4-4. 전체 스위트

```
shared            58 passed / 58
be 단위         1214 passed / 1214   (+3: 가드 단위 분기)
e2e · 통합       797 passed · 29 skipped · 6 todo / 832   (+4: 완료 기준)
```

### 4-5. 정적 검사

```
pnpm lint       0
pnpm typecheck  0
pnpm depcruise  0   (333 modules, 1383 dependencies)
```

---

## 5. 아직 안 끝난 것 · 남은 위험

### 🟡 `:userId` 라는 **이름**에 의존한다

가드는 `request.params.userId` 를 본다. 누가 `:memberId` 나 `:id` 로 사용자 식별자를 받는 라우트를 만들면 **이 기본값이 적용되지 않는다.** 오늘은 다섯 경로 모두 `:userId` 로 통일돼 있고(전수 확인) 그것을 강제하는 장치는 없다.

`api_convention` 에 *"사용자 범주 경로 파라미터는 `:userId`"* 를 적어 두는 것이 다음 방어선이 될 수 있다 — 이 티켓 범위 밖이라 하지 않았다.

### 🟡 `@AllowOtherUsers()` 는 형식 검사까지 끈다

예외 데코레이터를 붙이면 소유권(403)과 **형식(400)이 함께** 사라진다. 가드가 그 둘을 한 자리에서 하기 때문이다. 주석과 단위 테스트에 적어 두었지만, 쓰는 사람이 읽지 않으면 `userId` 가 검증되지 않은 채 서비스로 들어간다.

나눌 수도 있었지만(형식은 항상, 소유권만 예외) **오늘 사용처가 0 이라 필요를 확인할 수 없어** 단순한 쪽을 골랐다. 첫 사용처가 생길 때 다시 본다.

### 🔵 관리자 예외는 여전히 없다

가드 주석이 *"관리자도 남의 자원을 볼 수 없다. 타인 열람이 필요해지면 그때가 서비스 시그니처를 여는 시점"* 이라고 정해 두었고, 이번에도 그대로 뒀다. 이제 그 시점이 오면 `@AllowOtherUsers()` + 역할 검사를 조합하면 된다.

### 🔵 프로브 컨트롤러는 e2e 에서만 산다

`user-scoped-paths.e2e-spec.ts` 안에서만 선언된다. 다른 e2e 파일은 `AppModule` 만 올리므로 그 라우트가 존재하지 않는다 — 프로덕션 라우팅에도 없다.
