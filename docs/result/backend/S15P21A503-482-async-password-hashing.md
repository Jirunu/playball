# S15P21A503-482 결과 — 비밀번호 해싱의 이벤트 루프 동기 블로킹 제거

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-482](https://ssafy.atlassian.net/browse/S15P21A503-482) |
| 브랜치 | `fix/S15P21A503-482-async-password-hashing` (base `develop` = `767920c`) |
| 계획서 | [`docs/plan/backend/S15P21A503-482-async-password-hashing.md`](../../plan/backend/S15P21A503-482-async-password-hashing.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 해소 | `AUTH-02` 🟠 |

**한 줄 결과**
> 로그인 한 건이 **서버 전체를 33ms 멈추고** 있었다. 동시 100건이면 3.3초다. 저장 포맷은 한 글자도 안 바꿨다.

---

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| **scrypt** | 비밀번호 해싱 함수. **의도적으로 느리고 메모리를 많이 쓴다** — 무차별 대입을 비싸게 만드는 것이 목적이다. |
| **이벤트 루프 블로킹** | Node 는 단일 스레드로 요청을 처리한다. 동기 CPU 연산이 도는 동안 **다른 모든 요청이 대기**한다. |
| **libuv 스레드풀** | Node 가 비동기 CPU/파일 작업을 던지는 별도 스레드 묶음. 기본 **4개**. |
| **저장 포맷** | `scrypt$N$r$p$salt$hash`. 기존 계정의 `passwordHash` 가 전부 이 형식이다. |

---

## 1. 무엇이 문제였나

### 1-1. 33ms — 실측했다

```
scryptSync x5: 165 ms  => 1회 약 33.0 ms
```

그 33ms 동안 Node 이벤트 루프가 **완전히 멈춘다.**

| 동시 로그인 | 서버 전체 정지 |
|---|---|
| 10 | 0.33초 |
| 30 | **1초** |
| 100 | **3.3초** |

헬스체크도, 조회도, 인덱서 틱의 DB 콜백도 하나도 못 돈다.

### 1-2. 공개 경로이고 레이트리밋이 없다

`POST /auth/log-in` · `POST /auth/sign-up` 은 `@Public()` 이다. **483(레이트리밋)이 아직 없어 요청을 몰아넣는 것을 막는 것이 아무것도 없다.**

### 1-3. 🔴 없는 계정으로도 33ms 를 태울 수 있다

```ts
if (user === null) {
  verifyPassword(request.password, DUMMY_PASSWORD_HASH);   // ← 계정이 없어도 해싱
  throw this.invalidCredentials();
}
```

계정 열거를 막으려는 **의도된 설계**다(있는 계정과 없는 계정의 응답 시간을 같게 만든다). 그런데 그 말은 **공격자가 유효한 계정을 알 필요조차 없다**는 뜻이다.

---

## 2. 구조

```text
be/src/modules/auth/
├── password.ts              ← scryptSync → promisify(scrypt)
├── password.spec.ts         ← 이벤트 루프 3건 + 호환 2건 추가
├── auth.service.ts          ← await 3곳 + DUMMY 해시를 지연 캐시로
└── auth.service.spec.ts     ← 해시 픽스처를 고정값으로

be/prisma/seed.ts            ← await 3곳
be/test/                     ← 23개 스펙에 await (기계적)
└── auth-concurrency.e2e-spec.ts  ← 신규: 실왕복 응답성
```

### 2-1. 동기 버전을 남기지 않았다

`hashPasswordAsync` 를 새로 만들고 동기 버전을 남기는 선택지가 있었다. **하지 않았다** — 남기면 다음 사람이 요청 경로에서 동기 버전을 부를 수 있고, **그때 아무 신호도 없다.**

이름을 그대로 두면 **타입이 강제한다.** 실제로 `pnpm typecheck` 한 번이 고쳐야 할 자리 36곳을 전부 찍어 줬다.

> ⚠️ 다만 그 기대가 **모든 자리에서 성립하지는 않았다** — §5-1.

---

## 3. 코드

### 3-1. `password.ts` — `promisify` 와 타입

```ts
const scryptAsync = promisify(scrypt) as (
  password: BinaryLike,
  salt: BinaryLike,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>;
```

**타입을 손으로 적어야 했다.** `scrypt` 는 오버로드가 둘(`options` 있음/없음)인데 `promisify` 가 **첫 번째만** 집어 가, 옵션을 넘기면 *"인자 3개인데 4개를 줬다"* 로 컴파일이 깨진다. `N`·`r`·`p` 를 넘기는 것이 이 파일의 존재 이유라 그 오버로드가 필요하다.

**저장 포맷·파라미터는 한 글자도 안 바꿨다.** 바꾸면 전원이 로그인하지 못하고, 해시는 되돌릴 수 없어 복구 수단이 없다.

### 3-2. `DUMMY_PASSWORD_HASH` — 모듈 상수에서 지연 캐시로

```ts
let dummyPasswordHash: Promise<string> | null = null;

function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= hashPassword(randomBytes(32).toString('base64'));
  return dummyPasswordHash;
}
```

예전에는 모듈 최상위 `const` 라 import 시점에 계산됐다 — **모듈 로드를 33ms 막았을 뿐**이다. 프로미스를 캐시하면 첫 *"없는 계정"* 로그인만 한 번 더 계산하고 그 뒤로는 없다.

**계정 열거 방어가 약해지지 않는다.** 그 방어가 노리는 것은 *"있는 계정 vs 없는 계정"* 의 시간 차이지 *"첫 요청 vs 나중 요청"* 이 아니다.

### 3-3. 🔴 `await` 를 빠뜨리면 방어가 무력해지는 자리

```ts
await verifyPassword(request.password, await getDummyPasswordHash());
```

여기서 `await` 를 빠뜨려도 **컴파일은 통과한다**(반환값을 안 쓰므로). 그런데 안 기다리면 해싱 비용이 응답 시간에 반영되지 않아 **없는 계정만 즉시 돌아오고 계정 열거 방어가 그대로 무력해진다.** 코드에 주석으로 박아 뒀다.

---

## 4. 검증 결과

### 4-1. 결함을 먼저 재현했다 — 틱이 정확히 0

해싱 전에 `setInterval(1ms)` 을 걸고 **몇 번 깨어나는지** 센다. 동기면 0, 비동기면 여러 번이라 경계가 뚜렷하다.

```
● 🔴 해싱이 도는 동안 타이머가 돈다
    Expected: > 0
    Received:   0
● 🔴 검증이 도는 동안에도 타이머가 돈다 — 로그인 경로다
    Received:   0
● 🔴 동시 10건이 도는 동안에도 타이머가 돈다
    Received:   0
Tests: 3 failed, 17 passed
```

### 4-2. 🔴 호환은 **고치기 전 코드가 만든 해시**로 증명했다

*"새 코드로 만들고 새 코드로 검증"* 은 증명이 되지 않는다 — 양쪽이 같이 틀려도 통과한다. 그래서 **작업 시작 전에** 동기 코드로 실제 해시를 뽑아 상수로 박았다.

```ts
const LEGACY_HASH =
  'scrypt$16384$8$1$niQjtlOGNLYEwzBHSGE+ZA==$mrRllgMlQv5eL/...';
```

시드와 기존 사용자 계정이 이 형식이므로, 이 단정이 곧 *"기존 저장값 호환"* 이다. 스펙에 **다시 만들지 말라**고 적어 뒀다 — 다시 만드는 순간 증명이 사라진다.

### 4-3. 완료 기준 — 실왕복

`be/test/auth-concurrency.e2e-spec.ts` 가 로그인 20건을 동시에 던져 두고 `/health` 를 부른다. 동기였다면 최소 660ms 를 기다려야 했다.

| 시나리오 | 결과 |
|---|---|
| 정상 로그인 20건 중 `/health` | **400ms 이내 200** |
| **없는 계정** 로그인 20건 중 `/health` | **400ms 이내 200** (§1-3 경로) |

### 4-4. 변이 실측 2건

| # | 되돌린 것 | 결과 |
|---|---|---|
| A | `scryptAsync` 를 동기 구현으로 | **3 failed / 20** — 이벤트 루프 3건만. 호환·포맷은 살아남았다 |
| B | 저장 포맷의 `N`·`r` 순서 교체 | **2 failed / 20** — 포맷·왕복만. 이벤트 루프는 살아남았다 |

**죽는 집합이 겹치지 않는다.** 두 성질(루프를 안 막는다 / 포맷이 그대로다)이 각각 독립적으로 잠겨 있다는 뜻이다.

### 4-5. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **58 passed** |
| `be` 단위 | **1169 passed** (60 suites) — +44 |
| `be` e2e·통합 | **772 passed** · 29 skipped · 6 todo — +17 |

### 4-6. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | **0** — prettier 1건을 `eslint --fix` 로 정리 |
| `pnpm typecheck` | **0** (shared · contracts · be · fe) |
| `pnpm depcruise` | **violations 0** (326 modules / 1,342 deps) |

---

## 5. 도중에 겪은 것

### 5-1. 🔴 타입 검사가 한 자리를 못 잡았다

*"이름을 그대로 두면 타입이 강제한다"* 가 이 티켓의 설계 근거였는데, **한 곳에서 성립하지 않았다.**

```ts
function storedUser(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    passwordHash: hashPassword(PASSWORD),   // ← Promise<string> 이 unknown 에 그냥 들어감
```

객체 리터럴이 `Record<string, unknown>` 으로 느슨해 `Promise<string>` 이 통과했고, **`tsc` 가 0을 냈는데 로그인 스펙 6건이 런타임에 깨졌다.**

고정 해시 상수로 바꿨다(픽스처라 매번 만들 이유가 없고 테스트도 빨라진다). 그리고 **그 사실을 코드 주석에 남겼다** — `await` 누락을 타입이 잡아 준다는 기대가 모든 자리에서 성립하지는 않는다.

> 교훈: **타입체크 0 은 "고칠 곳을 다 찾았다" 가 아니다.** 이 티켓에서 테스트를 돌려 보지 않았다면 로그인이 깨진 채 머지될 뻔했다.

### 5-2. `it.each` 표에는 `await` 를 쓸 수 없다

표의 값은 **수집 시점**에 만들어진다. `hashPassword(PLAIN)` 을 쓰던 두 줄을 `LEGACY_HASH` 로 바꿨다 — 진짜 해시이고 값이 고정이라 오히려 낫다.

### 5-3. `pnpm test` 는 여전히 환경 때문에 안 돈다

456·455 에서 확인한 그대로다. 로컬 Node 가 **v26.4.0** 인데 `engines` 가 `>=22 <23` 이라 `ERR_PNPM_UNSUPPORTED_ENGINE` 으로 끊긴다. **내 변경과 무관하고 깨끗한 트리에서도 재현된다.** 세 스위트를 개별 실행해 검증했다.

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. 🔴 이 티켓은 DoS 를 **없애지 않는다** — 483 과 한 쌍이다

Node 의 비동기 `scrypt` 는 **libuv 스레드풀**에서 돈다. 기본 크기가 **4** 다.

| | |
|---|---|
| ✅ | 이벤트 루프가 안 막힌다 — **다른 엔드포인트가 응답한다** |
| ❌ | **해싱이 싸지지 않는다.** 동시 요청이 몰리면 스레드풀 4개가 포화되고 그 뒤는 큐에서 기다린다 |
| ⚠️ | 스레드풀을 함께 쓰는 다른 작업(`fs`·`dns`·`zlib`)도 같이 느려진다 |

**즉 482 는 "서버가 죽은 것처럼 보이는 것"을 막고, "CPU 를 태우는 것"은 483(레이트리밋)이 막는다.** 티켓 설명도 둘을 한 쌍으로 적고 있다.

`UV_THREADPOOL_SIZE` 는 건드리지 않았다 — 코어 수에 맞춰야 하는 배포 환경 설정이고, 올리면 CPU 경합이 커져 오히려 나빠질 수 있다.

### 6-2. 🟡 e2e 타이밍 단정은 CI 부하에 흔들릴 수 있다

`auth-concurrency.e2e-spec.ts` 가 `/health` 응답을 400ms 안쪽으로 단정한다. 동기 시절이면 660ms 이상이라 **"수백 ms 대 수 초"의 차이**를 보는 것이지 정밀 측정이 아니다. 그래도 느린 러너에서 흔들리면 주 단정(타이머 틱)만 남기고 이쪽을 완화하는 것이 맞다.

**주 단정은 `password.spec.ts` 의 틱 계측이다** — *"0 이냐 아니냐"* 라 시계에 덜 민감하다.

### 6-3. 🔵 scrypt 파라미터는 그대로다

`N=16384, r=8, p=1` 을 안 바꿨다. 바꾸면 기존 해시 검증은 유지되지만(파라미터를 저장 문자열에서 읽는다) **비용이 달라져 이 티켓의 측정이 흐려진다.** 강도 조정은 별개 판단이다.

### 6-4. 🔵 기존 해시를 재해싱하지 않는다

포맷이 같으므로 마이그레이션이 필요 없다. 로그인 시 파라미터를 저장 문자열에서 읽으므로, 나중에 강도를 올려도 기존 계정이 그대로 로그인된다.

### 6-5. T1 진행 상황

```
482 ✅  scryptSync 이벤트 루프 블로킹      ← 여기
483     공개 엔드포인트 레이트리밋 (팀 합의 선행)
478     마감 응모 역방향 잠금 (SP 1)
```

**483 이 바로 다음이어야 한다** — §6-1 이 그 이유다.
