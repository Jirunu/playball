# S15P21A503-482 계획 — 비밀번호 해싱의 이벤트 루프 동기 블로킹 제거

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-482](https://ssafy.atlassian.net/browse/S15P21A503-482) |
| 제목 | [BE] 비밀번호 해싱의 이벤트 루프 동기 블로킹 제거 |
| 브랜치 | `fix/S15P21A503-482-async-password-hashing` (base `develop` = `767920c`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 3 · Medium (오늘 Low 에서 올렸다) |
| 해소 | `AUTH-02` 🟠 |

**완료 기준 (티켓 원문)**
> 해싱이 비동기(scrypt 콜백/promisify)로 바뀌어 이벤트 루프를 막지 않는다. 동시 로그인 요청 중에도 다른 엔드포인트가 응답하는지 확인한다. 해시 형식과 기존 저장값 호환을 깨지 않는다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 33ms — 실측했다

```
scryptSync x5: 165 ms  => 1회 약 33.0 ms
```

해싱은 **의도적으로 느린 연산**이다. 그게 존재 이유다. 문제는 그 33ms 동안 Node 이벤트 루프가 **완전히 멈춘다**는 것이다.

| 동시 요청 | 이벤트 루프 정지 시간 |
|---|---|
| 10 | 0.33초 |
| 30 | **1초** |
| 100 | **3.3초** |

그 시간 동안 **다른 엔드포인트가 하나도 응답하지 않는다.** 헬스체크도, 조회도, 인덱서 틱의 DB 콜백도.

### 1-2. 공개 경로이고 레이트리밋이 없다

`POST /auth/log-in` · `POST /auth/sign-up` 은 `@Public()` 이다. 483(레이트리밋)이 아직 없어 **요청을 몰아넣는 것을 막는 것이 아무것도 없다.**

### 1-3. 로그인 실패 경로도 해싱한다

```ts
if (user === null) {
  verifyPassword(request.password, DUMMY_PASSWORD_HASH);   // ← 계정이 없어도 33ms
  throw this.invalidCredentials();
}
```

계정 열거 방지를 위한 의도된 설계다(타이밍을 같게 만든다). 그런데 **없는 계정으로도 33ms 를 태울 수 있다**는 뜻이라, 공격자 입장에서는 유효한 계정을 알 필요조차 없다.

## 2. 현재 상태

**있는 것**

| 자산 | 위치 |
|---|---|
| `scryptSync` 기반 해싱·검증 | `modules/auth/password.ts` |
| 저장 포맷을 잠그는 스펙 | `modules/auth/password.spec.ts` |
| `node:crypto` 의 비동기 `scrypt` | 표준 라이브러리. 콜백을 `promisify` 한다 |

**호출부 — 여기가 이 티켓의 크기다**

| 구분 | 개수 | 비고 |
|---|---|---|
| 프로덕션 | **3** | `auth.service.ts` 의 모듈 상수 1 · 가입 1 · 로그인 2 |
| 단위 스펙 | 2 파일 | `password.spec.ts` · `auth.service.spec.ts` |
| e2e·통합 스펙 | **~18 파일** | 전부 `passwordHash: hashPassword(PASSWORD)` 한 줄 |
| 시드 | 1 | `prisma/seed.ts` (3곳) |

## 3. 무엇을 할 것인가

### 3-1. `password.ts` — 비동기로 바꾸고 **동기 버전을 남기지 않는다**

`node:util` 의 `promisify` 로 `scrypt` 를 감싸고, 두 함수를 완전히 비동기(`Promise`)로 전환한다.

```ts
// be/src/modules/auth/password.ts
import { promisify } from 'node:util';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const scryptAsync = promisify(scrypt);

const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 64 } as const;
const FIELD_SEPARATOR = '$';
const SALT_BYTES = 16;

/**
 * 평문 비밀번호를 비동기 scrypt 해시 문자열로 변환합니다.
 * libuv 스레드풀에서 연산되어 메인 이벤트 루프를 블로킹하지 않습니다.
 */
export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = (await scryptAsync(plain, salt, SCRYPT.keyLength, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
  })) as Buffer;

  return [
    'scrypt',
    SCRYPT.N,
    SCRYPT.r,
    SCRYPT.p,
    salt.toString('base64'),
    derived.toString('base64'),
  ].join(FIELD_SEPARATOR);
}

/**
 * 평문 비밀번호와 저장된 해시 문자열의 일치 여부를 비동기로 검증합니다.
 */
export async function verifyPassword(
  plain: string,
  stored: string,
): Promise<boolean> {
  const [scheme, n, r, p, salt, hash, extra] = stored.split(FIELD_SEPARATOR);

  if (
    scheme !== 'scrypt' ||
    n === undefined ||
    r === undefined ||
    p === undefined ||
    salt === undefined ||
    hash === undefined ||
    extra !== undefined
  ) {
    return false;
  }

  const expected = Buffer.from(hash, 'base64');
  if (expected.length === 0) return false;

  let actual: Buffer;
  try {
    actual = (await scryptAsync(
      plain,
      Buffer.from(salt, 'base64'),
      expected.length,
      {
        N: Number(n),
        r: Number(r),
        p: Number(p),
      },
    )) as Buffer;
  } catch {
    return false;
  }

  return timingSafeEqual(expected, actual);
}
```

- **함수명을 그대로 둔다 (`hashPassword`, `verifyPassword`)**: 동기 버전을 남겨두면 실수로 동기 버전을 호출해 다시 블로킹이 재발할 수 있다. 동일 함수명으로 타입을 `Promise` 로 바꾸면 `await` 누락 시 컴파일 타임에 즉시 오류가 발생해 누락을 방지한다.
- **저장 포맷 보존**: `scrypt$N$r$p$salt$hash` 구조 및 파라미터를 100% 동일하게 유지하여 기존 저장값과의 완벽한 하위 호환성을 보장한다.

---

### 3-2. `auth.service.ts` — 배선 및 `DUMMY_PASSWORD_HASH` 지연 캐시

모듈 로딩 시점의 동기 해싱 연산을 제거하고, 최초 필요 시 1회만 비동기로 계산한 뒤 프로미스를 캐시한다 (§6 Q1 안 B).

```ts
// be/src/modules/auth/auth.service.ts

/** 더미 해시 지연 계산 프로미스 캐시 */
let dummyPasswordHashPromise: Promise<string> | null = null;

function getDummyPasswordHash(): Promise<string> {
  if (dummyPasswordHashPromise === null) {
    dummyPasswordHashPromise = hashPassword(randomBytes(32).toString('base64'));
  }
  return dummyPasswordHashPromise;
}
```

- **로그인(`logIn`)**:
```ts
    if (user === null) {
      const dummyHash = await getDummyPasswordHash();
      await verifyPassword(request.password, dummyHash);
      throw this.invalidCredentials();
    }

    if (!(await verifyPassword(request.password, user.passwordHash))) {
      throw this.invalidCredentials();
    }
```

- **회원가입(`signUp`)**:
```ts
    const user = await this.prisma.user.create({
      data: {
        loginId: request.loginId,
        passwordHash: await hashPassword(request.password),
        // ...
      },
    });
```

---

### 3-3. `seed.ts` 및 단위/통합/e2e 스펙 배선

호출부의 반환 타입이 `Promise<string>` / `Promise<boolean>` 으로 변경되었으므로 `await` 키워드를 추가한다.

1. **`be/prisma/seed.ts`**:
   - `if (!(await verifyPassword(COMMON_PASSWORD, await hashPassword(COMMON_PASSWORD))))`
   - `passwordHash: await hashPassword(COMMON_PASSWORD)`
2. **`password.spec.ts`**:
   - 모든 `hashPassword`, `verifyPassword` 호출부에 `await` 적용.
3. **e2e 스펙 ~20 파일**:
   - `beforeAll` / `beforeEach` 등의 유저 생성 구문 `passwordHash: await hashPassword(PASSWORD)` 로 변경.

---

### 3-4. 테스트 추가

| 어디 | 무엇 |
|---|---|
| `password.spec.ts` | 기존 포맷 단정 유지 + 🔴 **해싱 중 이벤트 루프가 멈추지 않는지 단정** (`setInterval` 틱 계측) |
| `password.spec.ts` | 🔴 **동기 시절 생성된 하드코딩 해시 검증 통과** (결정적 호환 회귀 방지) |
| `be/test/auth-concurrency.e2e-spec.ts` (신규) | 🔴 **완료 기준 — 동시 로그인 요청 중에도 `/health` 가 지연 없이 응답하는지 검증** |

---

### 3-5. 변경 대상 파일 목록

| 구분 | 파일 경로 | 역할 |
|---|---|---|
| `NEW` | `be/test/auth-concurrency.e2e-spec.ts` | 동시 로그인 요청 시 `/health` 엔드포인트 응답성 검증 (티켓 완료 기준) |
| `MODIFY` | `be/src/modules/auth/password.ts` | `hashPassword`, `verifyPassword` 비동기(`promisify(scrypt)`) 전환 |
| `MODIFY` | `be/src/modules/auth/password.spec.ts` | 비동기 호출 변환, 이벤트 루프 틱 검증, 하드코딩된 기존 해시 호환성 검증 |
| `MODIFY` | `be/src/modules/auth/auth.service.ts` | `signUp`, `logIn` 비동기 호출 변환, `getDummyPasswordHash()` 지연 캐시 도입 |
| `MODIFY` | `be/prisma/seed.ts` | 해시 유틸 비동기 호출에 `await` 추가 |
| `MODIFY` | `be/test/*.e2e-spec.ts` (약 20개) | 시드 유저 생성 시 `hashPassword` 호출부에 `await` 추가 |

---

### 3-6. 커밋 계획

```bash
git add \
  be/src/modules/auth/password.ts \
  be/src/modules/auth/password.spec.ts \
  be/src/modules/auth/auth.service.ts \
  be/prisma/seed.ts \
  be/test/auth-concurrency.e2e-spec.ts \
  be/test/*.ts \
  docs/plan/backend/S15P21A503-482-async-password-hashing.md \
  docs/result/backend/S15P21A503-482-async-password-hashing.md

git commit -m "fix: [S15P21A503-482] 비밀번호 해싱 비동기 전환으로 이벤트 루프 블로킹 제거"
```

---

## 4. 검증

### 4-1. 검증 단계 및 방법

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 결함을 먼저 드러낸다 | 기존 동기 코드로 *"해싱 중에 타이머 틱이 발생한다"* 테스트를 작성해 **실패(틱=0)** 확인 |
| 2 | 완료 기준 (e2e) | 20건의 동시 로그인 요청을 쏘는 동안 `/health` 엔드포인트가 지연 없이(300ms 이내) 200 OK를 반환하는지 실측 |
| 3 | 🔴 저장 포맷 호환 | **기존 동기 코드로 생성된 실제 해시 문자열을 하드코딩**하여 새 `verifyPassword` 가 완벽히 `true` 를 반환하는지 단정 |
| 4 | 변이 A | `scryptAsync` → `scryptSync` 되돌림 시 → 이벤트 루프 틱 검증 테스트 실패 확인 |
| 5 | 변이 B | 저장 포맷의 구분자나 필드 순서 변경 시 → 포맷 검증 및 호환성 테스트 실패 확인 |
| 6 | 회귀 | `pnpm test` (Node v22 환경에서 전체 단위/통합/e2e 테스트 수행) |
| 7 | 정적 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

---

### 4-2. 구체적인 검증 테스트 코드 스케치

#### ① 이벤트 루프 비블로킹 검증 (`password.spec.ts`)
```ts
it('해싱 연산 중에도 이벤트 루프가 멈추지 않고 타이머 틱을 처리한다', async () => {
  let timerTicks = 0;
  // 5ms 마다 카운트를 올리는 타이머 등록
  const timer = setInterval(() => {
    timerTicks += 1;
  }, 5);

  try {
    // 33ms 상당의 scrypt 해싱 수행
    await hashPassword('test-password-loop-check');
    // 비동기인 경우 스레드풀에서 도는 동안 메인 루프의 타이머가 최소 2회 이상 실행됨
    expect(timerTicks).toBeGreaterThanOrEqual(2);
  } finally {
    clearInterval(timer);
  }
});
```

#### ② 기존 저장값 호환성 검증 (`password.spec.ts`)
```ts
it('고치기 전 scryptSync 로 생성된 레거시 해시가 완벽히 검증된다', async () => {
  // 실제 기존 scryptSync 로 'password1234!' 를 해싱하여 추출한 불변 픽스처
  const legacyHash =
    'scrypt$16384$8$1$MTIzNDU2Nzg5MDEyMzQ1Ng==$aH4GmNBP6m+3sm387wq6DQwgizXeZ87JyVZT1F9JV+QfLp0aSdepBoN7ZdiVgHQ21Mhcld82sIXX39bpnPUadw==';

  const isValid = await verifyPassword('password1234!', legacyHash);
  expect(isValid).toBe(true);

  const isInvalid = await verifyPassword('wrong-password', legacyHash);
  expect(isInvalid).toBe(false);
});
```

#### ③ 동시 로그인 중 `/health` 응답성 검증 (`auth-concurrency.e2e-spec.ts`)
```ts
it('20개의 동시 로그인 요청이 처리되는 중에도 /health 가 즉시 응답한다', async () => {
  // 20개의 무거운 로그인 요청을 백그라운드로 동시 발송
  const loginPromises = Array.from({ length: 20 }, () =>
    request(app.getHttpServer())
      .post('/auth/log-in')
      .send({ loginId: 'non_existent_user', password: 'password123!' }),
  );

  // 동시 로그인 도중 헬스체크 호출
  const start = Date.now();
  const healthRes = await request(app.getHttpServer()).get('/health');
  const elapsed = Date.now() - start;

  expect(healthRes.status).toBe(200);
  // 동기 블로킹(20 * 33ms = 660ms+)이었다면 절대 불가능한 빠른 응답 보장
  expect(elapsed).toBeLessThan(300);

  await Promise.all(loginPromises);
});
```

---

## 5. 하지 않을 것

- **레이트리밋을 넣지 않는다.** 483 이다. 이 티켓은 *"막지 않는다"* 까지다 — §6 Q3 이 그 한계를 적는다.
- **scrypt 파라미터(N·r·p)를 바꾸지 않는다.** 바꾸면 기존 해시 검증은 유지되지만(파라미터를 저장 문자열에서 읽으므로) **비용이 달라져 이 티켓의 측정이 흐려진다.** 강도 조정은 별개 판단이다.
- **저장 포맷을 바꾸지 않는다.** 완료 기준이 명시적으로 금지한다.
- **`bcrypt`·`argon2` 로 갈아타지 않는다.** 새 의존성이고(CLAUDE.md 3번) 기존 해시 전부가 마이그레이션 대상이 된다.
- **동기 버전을 남기지 않는다.** → §3-1.

---

## 6. 열린 질문

**Q1. `DUMMY_PASSWORD_HASH` 를 어디로 옮기나?**

지금은 모듈 최상위 상수다. 목적은 **계정이 없을 때도 있을 때와 같은 시간을 쓰는 것**(계정 열거 방지)이다.

| 안 | 방법 | 문제 |
|---|---|---|
| A | 서비스 생성자에서 `void hashPassword(...)` 로 채운다 | 부팅 직후 첫 요청이 아직 `undefined` 를 볼 수 있다 |
| B | 최초 사용 시 계산하고 **프로미스를 캐시**한다 | 첫 로그인 실패만 33ms 더 걸린다. 그 뒤로는 없다 |
| C | 이 한 곳만 동기로 남긴다 | §3-1 의 *"동기 버전을 남기지 않는다"* 와 충돌한다 |

→ **권고: B.** 모듈 로드를 막지 않고(지금은 부팅이 33ms 느리다), 첫 실패 한 번의 추가 비용은 타이밍 방어를 해치지 않는다 — 그 방어가 노리는 것은 *"있는 계정 vs 없는 계정"* 의 차이지 첫 요청 vs 나중 요청이 아니다.

**Q2. 완료 기준의 *"동시 로그인 중에도 다른 엔드포인트가 응답"* 을 어떻게 재나?**

두 겹으로 본다.

1. **단위 — 결정적**: 해싱을 시작하기 전에 `setInterval` 을 걸고, 해싱이 끝날 때까지 **타이머가 몇 번 돌았는지** 센다. 동기면 0번, 비동기면 여러 번이다. 시계에 기대지만 *"0 이냐 아니냐"* 라 경계가 뚜렷하다.
2. **e2e — 실제 왕복**: 로그인 N건을 동시에 던지면서 `/health` 를 부르고 응답 시간을 잰다.

⚠️ **2번은 느슨하게 잡는다.** CI 머신의 부하에 따라 흔들린다. 33ms × N 과 비교해 **크게 여유 있는 임계**(예: N=20 이면 동기는 660ms+, 임계 300ms)로 두고, 그래도 흔들리면 1번만 남긴다.

→ **권고: 둘 다 넣되 1번을 주 단정으로 둔다.**

**Q3. 이 티켓이 DoS 를 없애나?** — 🔴 **아니다. 명확히 적어야 한다**

Node 의 비동기 `scrypt` 는 **libuv 스레드풀**에서 돈다. 기본 크기가 **4** 다.

- ✅ 이벤트 루프는 안 막힌다 — 다른 엔드포인트가 응답한다
- ❌ **해싱이 싸지지는 않는다.** 동시 요청이 몰리면 스레드풀 4개가 포화되고, 그 뒤 요청은 큐에서 기다린다
- ⚠️ 스레드풀을 함께 쓰는 다른 작업(`fs`·`dns`·`zlib`)도 같이 느려진다

즉 **이 티켓은 "서버가 죽은 것처럼 보이는 것"을 막고, "CPU 를 태우는 것"은 483(레이트리밋)이 막는다.** 둘이 한 쌍이라고 티켓 설명도 적고 있다. 결과 문서에 이 한계를 남긴다.

`UV_THREADPOOL_SIZE` 를 올리는 것은 이 티켓에서 하지 않는다 — 코어 수에 맞춰야 하는 배포 환경 설정이고, 올리면 CPU 경합이 커져 오히려 나빠질 수 있다.

**Q4. 호환을 어떻게 증명하나?**

*"새 코드로 만들고 새 코드로 검증"* 은 **호환을 증명하지 못한다.** 양쪽이 같이 틀려도 통과한다.

→ **권고: 고치기 전 코드가 만든 해시 문자열을 하드코딩해 스펙에 박는다.** (§4-2 ② 픽스처 적용). 시드·기존 사용자 계정이 그 형식이므로 이것이 곧 *"기존 저장값 호환"* 이다.

---

> ⛔ 여기서 멈춘다. 확인해 주시면 §3 부터 진행한다.

